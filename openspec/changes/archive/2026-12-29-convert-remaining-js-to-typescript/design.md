# Design

## Context

See `proposal.md` — Why for motivation and exact byte breakdown.

### Current Setup per Folder

1. **`benchmark/`**:
   - `benchmark/run.js` (798 lines, CommonJS) requires `../lib/config/DB.js` (auto-running `npm run build` if missing) and is invoked by root `package.json`:
     - `"benchmark": "node -e ... && node ./benchmark/run.js"`
     - `"bun-benchmark": "bun ./benchmark/run.js"`
2. **`Email/`**:
   - Standalone ESM package (`"type": "module"`, only dep `postal-mime`), deployed to Cloudflare Workers via `wrangler.toml` (`main = "index.js"`, `compatibility_date = "2024-02-28"`).
   - No `typescript` or `@cloudflare/workers-types` currently in `Email/package.json`.
   - 12 JS files: `index.js`, `src/config/{constants,index,prompts}.js`, `src/rag/{knowledgeBase,vectorlessRag}.js`, `src/triage/decisionEngine.js`, `src/utils/{counter,emailSender,resend}.js`, `src/writer/{jsonParser,modelExtractor}.js`.
3. **`Document/`**:
   - Already TypeScript + ESM with `tsx@^4.23.0` and `typescript@^5.5.3` installed in `Document/package.json`.
   - `scripts/generate-seo-files.ts` and `scripts/generate-markdown.ts` already run via `tsx`.
   - `scripts/inline-css.mjs` runs via `node` in `"postbuild"`.
   - `scripts/audit-crawler-access.mjs` is a standalone CLI audit script.
   - `functions/_middleware.js` is a Cloudflare Pages Function middleware.
   - `tailwind.config.js` and `postcss.config.js` are build tool configs (explicitly kept JS).

## Goals / Non-Goals

**Goals:**
- Convert all 16 safe files (`benchmark/run.js`, 12 `Email/` files, 3 `Document/` files) to strict TypeScript with zero `any`.
- Preserve 100% of existing runtime behavior, CLI flags, email triage/fallback logic, quota enforcement, and Pages middleware behavior.
- Add zero new runtime dependencies.

**Non-Goals:**
- Converting `Document/tailwind.config.js`, `Document/postcss.config.js`, `Docker/{runner,healthcheck}.js`, or `eslint.config.mjs`.
- Changing `Email/` Worker logic, AI prompts, KV keys, or Resend integration.
- Changing `benchmark/` metrics, default doc count, or output formatting.

## Decisions

### 1. `benchmark/`: Compile-then-run into `.benchmark-dist/`

- Mirror the proven `Test/` pattern: `benchmark/tsconfig.json` with `rootDir: "."`, `outDir: "../.benchmark-dist"`, `module: "CommonJS"`, `target: "ES2022"`, `strict: true`, `noEmitOnError: true`, `types: ["node"]`.
- Because `.benchmark-dist/run.js` is at the exact same directory depth (1 level below repo root) as `benchmark/run.js`, `../lib/config/DB.js` and `path.resolve(__dirname, '..')` stay identical.
- Note: `DEFAULT_BENCHMARK_DIR` should resolve to `path.resolve(process.cwd(), 'benchmark/Benchmark_TempData')` (matching `.gitignore`'s `benchmark/Benchmark_TempData/`) instead of `__dirname` so temp data is not written inside `.benchmark-dist/`.
- Root `package.json`:
  ```json
  "build:benchmark": "tsc -p benchmark/tsconfig.json",
  "benchmark": "npm run build:benchmark && node ./.benchmark-dist/run.js",
  "bun-benchmark": "bun run build:benchmark && bun ./.benchmark-dist/run.js",
  ```
- **Alternative considered**: Running `benchmark/run.ts` via `tsx` or native Node type-stripping. Rejected to stay zero-new-deps and compatible with Node 22.0–22.5.

### 2. `Email/`: Native Wrangler TS + Local Ambient Worker Types

- Cloudflare Wrangler natively bundles TypeScript (`main = "index.ts"`) using esbuild without needing a separate build step.
- Convert all 12 files in-place from `.js` to `.ts`, updating relative ESM imports (note: keep `.ts` or extensionless imports compatible with both Wrangler esbuild and `tsc`).
- Add `Email/tsconfig.json` (`noEmit: true`, `strict: true`, `module: "ESNext"`, `moduleResolution: "bundler"`, `target: "ES2022"`) and `Email/src/types/env.d.ts` defining minimal types for Cloudflare Worker bindings (`Env`, `ForwardableEmailMessage`, `ExecutionContext`, `KVNamespace`, `AiBinding`) — avoids installing `@cloudflare/workers-types` just for typechecking.
- Update `Email/wrangler.toml`: `main = "index.ts"` and `Email/package.json`: `"main": "index.ts"`.
- **Risk**: `Email/` does not have `typescript` in its own `node_modules`. Typecheck can run using the repo root's `tsc`: `npx tsc -p Email/tsconfig.json --noEmit`.

### 3. `Document/`: Use Existing `tsx` + Native Pages Functions TS

- `Document/scripts/inline-css.mjs` → `.ts`; update `Document/package.json`: `"postbuild": "tsx scripts/generate-markdown.ts && tsx scripts/inline-css.ts"`.
- `Document/scripts/audit-crawler-access.mjs` → `.ts` (invoked with `npx tsx scripts/audit-crawler-access.ts [baseUrl]`).
- `Document/functions/_middleware.js` → `.ts` with minimal local Pages `EventContext` / `PagesFunction` interface (zero new deps; Cloudflare Pages natively compiles `.ts` functions).
- Keep `Document/tailwind.config.js` and `Document/postcss.config.js` untouched.

### 4. Sub-agent Delegation Plan (Optional)

If approved, 3 independent non-overlapping sub-agents can execute in parallel:
- **Sub-agent 1**: `benchmark/` (1 file + `benchmark/tsconfig.json` + `.gitignore` + `package.json`)
- **Sub-agent 2**: `Email/` (12 files + `Email/tsconfig.json` + `Email/src/types/env.d.ts` + `wrangler.toml` + `Email/package.json` + `Email/AGENTS.md`)
- **Sub-agent 3**: `Document/` (3 files + `Document/package.json` + `Document/AGENTS.md` + comment refs in `generate-markdown.ts` / `App.tsx`)

## Risks / Trade-offs

- **[Risk] `benchmark/run.js` writing `Benchmark_TempData` inside `.benchmark-dist/`** → **Mitigation**: Use `path.resolve(process.cwd(), 'benchmark/Benchmark_TempData')` (with fallback to `../benchmark/Benchmark_TempData` relative to `__dirname`).
- **[Risk] Cloudflare Wrangler deploy failing on `.ts` relative import extensions** → **Mitigation**: Verify imports resolve cleanly with `tsc -p Email/tsconfig.json --noEmit` AND run `npx wrangler deploy --dry-run` (if Wrangler CLI is available; otherwise instruct user to run it before deploying).
- **[Risk] `Email/` or `Document/functions/_middleware.ts` ambient Worker types drifting slightly from Cloudflare runtime** → **Mitigation**: Model only the exact properties actually used by the code (`message.from`, `message.to`, `message.raw`, `message.forward`, `message.setReject`, `env.AI.run`, `env.EMAIL_KV.get/put`, `context.next`, `context.request`, `context.env.ASSETS.fetch`).
- **[Risk] `Document/postbuild` running slightly slower via `tsx` (~150ms overhead)** → **Mitigation**: Negligible compared to full SSG Vite build.

## Migration Plan

1. Convert `benchmark/`, `Email/`, and `Document/` (sequentially or via 3 parallel sub-agents).
2. Typecheck all three (`npm run build:benchmark`, `npx tsc -p Email/tsconfig.json --noEmit`, `cd Document && npx tsc --noEmit`).
3. Verify `Document/` build (`cd Document && npm run build`) and smoke-test `benchmark/` with a tiny run (`npm run benchmark -- --docs=50 --batch=25 --queries=5 --dim=0`) — only after asking user permission for execution checks if desired.
4. Check `Email/` with `npx wrangler deploy --dry-run` if available.
5. Update `Email/AGENTS.md` and `Document/AGENTS.md`.
6. **Rollback**: Pure refactor; reverting the commit restores all original `.js`/`.mjs` files and configs immediately.
