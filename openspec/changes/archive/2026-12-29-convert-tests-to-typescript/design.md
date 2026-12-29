# Design

## Context

See `proposal.md` — Why for motivation.

### Current Call Chain

1. `package.json`:
   - `"node-test": "node ./Test/node/run.js"`
   - `"bun-test": "bun ./Test/bun/run.js"`
   - `"test": "npm run node-test --"`
2. `Test/{node,bun}/run.js`:
   - Maps 14 suite names (`crud`, `transaction`, `read`, `aggregation`, `auth`, `http-api`, `tcp-auth`, `tcp-noauth`, `tcp-transaction`, `tcp-tls`, `crash-recovery`, `mcp-confirm`, `mcp-functional`, `cache-options`) to `./modules/*.test.js`.
   - Resolves `absModulePath = path.resolve(__dirname, modulePath)` and spawns an isolated child process (`node -e` or `bun -e`) with `cwd` at the repo root (singleton constraint: `new AxioDB()` twice throws).
3. Inside each test suite:
   - Imports local helpers (`../helpers/TestRunner`, `../helpers/assertions`, `../helpers/fixtures`).
   - Imports compiled core artifacts from repo root (`../../../axiodb.js` and `../../../lib/...`).
   - Inline child scripts in `crud.test.js` and `cache-options.test.js` spawn `node`/`bun -e` with `cwd` at repo root and `require('./axiodb.js')`.
4. `Test/node/` and `Test/bun/` parity:
   - **13 of 18 files are byte-for-byte identical** between `Test/node/` and `Test/bun/`.
   - Only **5 files differ**:
     1. `run.js` (runtime selection + `NO_PROXY` env for Bun + usage banner)
     2. `modules/cache-options.test.js` (fallback runtime `'node'` vs `'bun'`)
     3. `modules/crash-recovery.test.js` (spawns `'node'` vs `runtime` variable)
     4. `modules/http-api.test.js` (`Test/node/` has extra `os`/`PackageInfo.helper.js` Go CLI layout tests)
     5. `modules/read.test.js` (`100,000` docs / 5000ms limit on Node vs `10,000` docs / 2000ms limit on Bun)
5. Existing root `tsconfig.json` has `"rootDir": "./source"` and `"outDir": "./lib"`, and `eslint.config.mjs` ignores `Test/**`.
6. CI workflows (`.github/workflows/Push.yml`, `.github/workflows/auto_ci.yml`) invoke `npm run node-test <suite>` and `bun run bun-test <suite>`.

## Goals / Non-Goals

**Goals:**
- Convert all 36 `.js` files in `Test/node/` and `Test/bun/` to strict TypeScript (`.ts`) with zero `any`.
- Preserve 100% of existing test logic, assertions, timeouts, dataset sizes, and Node vs Bun differences.
- Keep `npm run node-test [suite]` and `npm run bun-test [suite]` / `bun run bun-test [suite]` working on every Node `>=22.0.0` and Bun version with zero new dependencies.
- Keep `../../../axiodb.js` and `../../../lib/...` import paths valid without rewriting them.
- Keep the repo root `npm run build` and npm package contents (`axiodb.js`, `axiodb.d.ts`) completely untouched.

**Non-Goals:**
- Refactoring or deduplicating the 13 identical files between `Test/node/` and `Test/bun/` (separate future task).
- Changing `source/`, `benchmark/`, `Email/`, `Document/`, `Docker/`, or `eslint.config.mjs` scope.
- Adding Jest/Vitest/ts-node/tsx dependencies.
- Rewriting test suites to ESM (`module: "CommonJS"` matches the compiled `axiodb.js` and `lib/` output).

## Decisions

### 1. Compile-then-run via `tsc -p Test/tsconfig.json` (not native type-stripping)

- **Decision**: Compile `Test/**/*.ts` with the already-installed `typescript@6.0.3` compiler to `.test-dist/` before running `node` or `bun`.
- **Rationale**:
  - `package.json` supports `node >=22.0.0`. Node 22.0–22.5 has no `--experimental-strip-types` flag at all, and newer Node's erasable-only type stripping rejects CommonJS `export =` / `import = require(...)` patterns.
  - Compile-then-run also catches type regressions at compile time with `strict: true` and `noEmitOnError: true`, even when running a single suite.
  - Works identically on Node 22+, Node 26, and all Bun versions in CI.
- **Alternative considered**: Native `node --experimental-strip-types` + Bun native TS. Rejected due to Node 22.0–22.5 incompatibility and CJS interop restrictions.

### 2. Output directory `.test-dist/` at repo root

- **Decision**: Set `Test/tsconfig.json` to `"rootDir": "."` and `"outDir": "../.test-dist"`.
- **Rationale**:
  - `Test/node/modules/crud.test.ts` compiles to `.test-dist/node/modules/crud.test.js`.
  - Directory depth relative to repo root is **identical** (`3` levels deep), so every `require('../../../axiodb.js')`, `require('../../../lib/...')`, and `path.resolve(__dirname, '../../..')` works unchanged.
  - Putting output at `.test-dist/` (gitignored) avoids polluting `Test/` and is ignored by `github-linguist`.
- **Alternative considered**: `"outDir": "./.dist"` inside `Test/`. Rejected because it adds an extra directory level, breaking all `../../../` paths and `__dirname` resolutions.

### 3. `package.json` Scripts

```json
"build:test": "tsc -p Test/tsconfig.json",
"node-test": "tsc -p Test/tsconfig.json && node ./.test-dist/node/run.js",
"bun-test": "tsc -p Test/tsconfig.json && bun ./.test-dist/bun/run.js",
```

- `npm run node-test crud` passes `crud` as `argv[2]` to `node ./.test-dist/node/run.js crud` — works identically.
- `bun run bun-test crud` passes `crud` to `bun ./.test-dist/bun/run.js crud` — works identically.
- Note: `tsc -p Test/tsconfig.json` finishes in ~1–2s and ensures stale `.js` files are never executed.
- In `run.ts`, `testModules` entries point to `./modules/*.test.js` (the compiled JS files inside `.test-dist/{node,bun}/modules/`).

### 4. `Test/tsconfig.json` Configuration

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "CommonJS",
    "moduleResolution": "node",
    "rootDir": ".",
    "outDir": "../.test-dist",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "noEmitOnError": true,
    "types": ["node"]
  },
  "include": ["./node/**/*.ts", "./bun/**/*.ts"],
  "exclude": ["../node_modules", "../.test-dist"]
}
```

- Zero impact on root `tsconfig.json` (`npm run build` still compiles only `source/` into `lib/`).
- No `any` anywhere: use `unknown` + type guards, `Record<string, unknown>`, and proper interfaces for `TestRunner`, `AssertionError`, `Fixture*`, and `AxioDB` responses (importing types from `../../../axiodb` or `../../../lib/...` with `import type` where helpful).

### 5. Sub-agent Delegation Plan (Compliant with `AGENTS.md`)

Because `Test/` has 36 files (20,664 lines), converting in parallel batches saves time while staying safe. Per `AGENTS.md` governance:
- **Ask user approval before launching any sub-agents.**
- **Every sub-agent prompt must include**:
  1. Mandate to read `Test/AGENTS.md` before starting work.
  2. Root DOs & DON'Ts summary (no `any`, no `eval`/`setTimeout` hacks, preserve all logic/cleanup/error handling, minimal changes).
  3. Pointer to `ARCHITECTURE.md`.
  4. Scope boundary: sub-agents may only convert their assigned files and run `npx tsc -p Test/tsconfig.json --noEmit` (or `npm run build:test`) to check compilation — they must **NOT** run any test suites (especially heavy `read` 100k suite). Parent runs targeted verification tests after all batches finish.

Suggested **4 non-overlapping batches** (after parent completes Foundation: `Test/tsconfig.json`, `.gitignore`, `package.json`, helpers, and `run.ts` for both `node/` and `bun/`):
- **Batch A (Node — Core & Data, 5 suites)**: `crud`, `transaction`, `read`, `aggregation`, `cache-options`
- **Batch B (Node — Servers & Security, 5 suites)**: `auth`, `http-api`, `tcp-auth`, `tcp-noauth`, `tcp-transaction`
- **Batch C (Node — TLS, Recovery & MCP, 4 suites)**: `tcp-tls`, `crash-recovery`, `mcp-confirm`, `mcp-functional`
- **Batch D (Bun — All 14 suites)**: Mirror the converted `Test/node/modules/*.test.ts` cleanly into `Test/bun/modules/*.test.ts`, explicitly preserving the 4 Bun-specific diffs (`cache-options`, `crash-recovery`, `http-api`, `read`). *(Runs after A/B/C finish so identical files are simply copied + verified, avoiding double work and drift.)*

### 6. Docs & Config References

Update `.js` → `.ts` references for `Test/` files in:
- `Test/AGENTS.md`
- `AGENTS.md`
- `source/AGENTS.md`
- `CONTRIBUTING.md`
- `.github/copilot/settings.json`

Note: Leave historical entries in `Document/src/data/changelog.ts`, `Document/public/feed.xml`, and `Document/public/llms-full.txt` alone (or update only live docs).

## Risks / Trade-offs

- **[Risk] Subtle runtime error when converting CommonJS `module.exports = ClassName` to `export = ClassName` or `export default`** → **Mitigation**: Use `export = TestClass` (matches `const TestClass = require(absModulePath); new TestClass();` inside `run.ts` child `-e` script) across all 28 suites and `TestRunner.ts`. Verify `run.ts` spawns cleanly under both Node and Bun.
- **[Risk] `selfsigned` or internal `lib/` modules lacking exact types** → **Mitigation**: Import types via `import type` from `../../../axiodb` / `../../../lib/...` where exported; for untyped JSON/dynamic payloads use `unknown` + narrowing helper (never `any`). Keep existing `require(...)` only where dynamic runtime interception requires it (e.g., `mcp-functional.test.ts` `Module` hook).
- **[Risk] Inline `node -e` / `bun -e` strings inside `crud.test.ts`, `cache-options.test.ts`, `crash-recovery.test.ts` failing if paths change** → **Mitigation**: Because `.test-dist/` preserves repo-root depth and `cwd` is always repo root, inline scripts continue calling `require('./axiodb.js')` verbatim.
- **[Risk] Forgetting one of the 5 Node-vs-Bun diffs** → **Mitigation**: Batch D explicitly checks and preserves the exact 5 diffs documented above; parent runs `diff` review before running targeted tests.
- **[Risk] `git` showing stale `.js` files alongside `.ts` files** → **Mitigation**: Each batch deletes the replaced `.js` file as part of its conversion and verifies `find Test -name '*.js'` returns zero files.

## Migration Plan

1. Parent creates Foundation (`Test/tsconfig.json`, `.gitignore`, `package.json` scripts, `Test/{node,bun}/helpers/*.ts`, `Test/{node,bun}/run.ts`) and deletes the corresponding 8 `.js` files.
2. Parent asks user approval for sub-agent batches A/B/C (or runs directly if user prefers no sub-agents).
3. Convert all 14 `Test/node/modules/*.test.ts` suites (deleting `.js` originals).
4. Convert all 14 `Test/bun/modules/*.test.ts` suites preserving the 4 Bun-specific diffs (deleting `.js` originals).
5. Parent runs `npm run build && npm run build:test` (must pass with zero TS errors).
6. Parent verifies zero `.js` files remain under `Test/`.
7. Parent runs light targeted suites (`npm run node-test crud`, `npm run node-test mcp-confirm`, `bun run bun-test crud`, `bun run bun-test mcp-confirm`) and asks user permission before running full 14/14 Node/Bun suites or heavy `read` 100k suite.
8. Update `Test/AGENTS.md` and related doc references.
9. **Rollback**: Pure `Test/` + script change; reverting the commit restores all original `.js` files and scripts immediately.
