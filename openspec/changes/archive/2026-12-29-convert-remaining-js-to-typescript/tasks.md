# Tasks

## 1. Benchmark (`benchmark/` — 1 file)

- [x] 1.1 Create `benchmark/tsconfig.json` (`strict: true`, `module: "CommonJS"`, `target: "ES2022"`, `rootDir: "."`, `outDir: "../.benchmark-dist"`, `noEmitOnError: true`, `types: ["node"]`) and add `.benchmark-dist/` to `.gitignore`; verify valid JSON.
- [x] 1.2 Convert `benchmark/run.js` → `benchmark/run.ts` (zero `any`, keep `DEFAULT_BENCHMARK_DIR` pointing at `benchmark/Benchmark_TempData`, preserve all CLI flags and output formatting) and delete `benchmark/run.js`; verify `tsc -p benchmark/tsconfig.json` exits 0.
- [x] 1.3 Update root `package.json` scripts (`build:benchmark`, `benchmark`, `bun-benchmark`) to compile via `build:benchmark` and execute `./.benchmark-dist/run.js`; verify `npm run build:benchmark` succeeds.

## 2. Email Worker (`Email/` — 12 files)

- [x] 2.1 Create `Email/tsconfig.json` (`noEmit: true`, `strict: true`, `module: "ESNext"`, `moduleResolution: "bundler"`, `target: "ES2022"`) and `Email/src/types/env.d.ts` (minimal Cloudflare Worker binding types, zero new deps).
- [x] 2.2 Convert `Email/index.js` and all 11 `Email/src/**/*.js` files to strict `.ts` (zero `any`, preserve triage `DROP`/`FORWARD`/`REPLY`, KV quota checks, and Resend fallback forwarding verbatim) and delete the `.js` originals; verify `npx tsc -p Email/tsconfig.json --noEmit` exits 0.
- [x] 2.3 Update `Email/wrangler.toml` (`main = "index.ts"`), `Email/package.json` (`"main": "index.ts"`), and `Email/AGENTS.md` to reference `.ts` entry points; verify with `npx wrangler deploy --dry-run` if Wrangler is installed (otherwise flag for user check).

## 3. Document Scripts & Middleware (`Document/` — 3 files; keep 2 configs JS)

- [x] 3.1 Convert `Document/scripts/inline-css.mjs` → `.ts` and `Document/scripts/audit-crawler-access.mjs` → `.ts` (zero `any`), delete the `.mjs` originals, and update `Document/package.json` `"postbuild"` to invoke `tsx scripts/inline-css.ts`; verify `cd Document && npx tsc --noEmit`.
- [x] 3.2 Convert `Document/functions/_middleware.js` → `_middleware.ts` (strict local Pages Function types, zero `any`), delete `_middleware.js`, and keep `tailwind.config.js` & `postcss.config.js` untouched; verify `cd Document && npx tsc --noEmit` and comment refs updated in `Document/AGENTS.md`, `Document/scripts/generate-markdown.ts`, and `Document/src/App.tsx`.

## 4. Verification

- [x] 4.1 Verify zero `.js`/`.mjs` files remain in `benchmark/` and `Email/`, only `tailwind.config.js` and `postcss.config.js` remain in `Document/`, and zero `any` types were introduced across converted files.
- [x] 4.2 Run `npm run build`, `npm run build:benchmark`, `npx tsc -p Email/tsconfig.json --noEmit`, and `cd Document && npm run build` (ask before running benchmark runtime smoke check or Wrangler deploy).
- [x] 4.3 Run `github-linguist` (or ask user to run it after commit) to confirm tracked JS drops to `~0.28%` (~8.2 KB).

## Workflow follow-up

- Ask user before `git commit` or `git push`.
- Archive with `/openspec-archive-change` once verification passes.
