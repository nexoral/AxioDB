# Tasks

## 1. Foundation & Build Configuration

- [x] 1.1 Create `Test/tsconfig.json` (`strict: true`, `module: "CommonJS"`, `target: "ES2022"`, `rootDir: "."`, `outDir: "../.test-dist"`, `noEmitOnError: true`, `types: ["node"]`) and add `.test-dist/` to `.gitignore`; verify JSON syntax is valid and `git status` shows no tracked build output.
- [x] 1.2 Update `package.json` scripts to add `"build:test": "tsc -p Test/tsconfig.json"`, update `"node-test"` to `"tsc -p Test/tsconfig.json && node ./.test-dist/node/run.js"`, and update `"bun-test"` to `"tsc -p Test/tsconfig.json && bun ./.test-dist/bun/run.js"`; verify `package.json` parses cleanly and existing `"test"` script delegates to `"node-test"`.
- [x] 1.3 Convert `Test/node/helpers/{TestRunner,assertions,fixtures}.js` to strict `.ts` (zero `any`, `export =` for `TestRunner` and `fixtures`, named exports for `assert`/`AssertionError`) and delete the `.js` originals; verify `npx tsc -p Test/tsconfig.json --noEmit` passes.
- [x] 1.4 Convert `Test/bun/helpers/{TestRunner,assertions,fixtures}.js` to `.ts` matching `Test/node/helpers/` (since all 3 helpers are identical) and delete the `.js` originals; verify `npx tsc -p Test/tsconfig.json --noEmit` passes.
- [x] 1.5 Convert `Test/node/run.js` and `Test/bun/run.js` to strict `.ts` (preserving `NO_PROXY` env and runtime fallback differences in `bun/run.ts`, keeping `testModules` entries pointing to `./modules/*.test.js` in `.test-dist/`) and delete the `.js` originals; verify `npx tsc -p Test/tsconfig.json --noEmit` passes.

## 2. Node Test Suites — Batch A (Core & Data)

> Sub-agent eligible (with user approval): read `Test/AGENTS.md` + `ARCHITECTURE.md`, edit assigned files only, compile-check only (no running suites).

- [x] 2.1 Convert `Test/node/modules/crud.test.js` to `.ts` (preserve inline child-process scripts verbatim, zero `any`, `export =`) and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 2.2 Convert `Test/node/modules/transaction.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 2.3 Convert `Test/node/modules/read.test.js` to `.ts` (preserve 100,000-doc dataset and 5000ms limit verbatim) and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 2.4 Convert `Test/node/modules/aggregation.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 2.5 Convert `Test/node/modules/cache-options.test.js` to `.ts` (preserve `'node'` fallback runtime and inline script) and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.

## 3. Node Test Suites — Batch B (Servers & Security)

> Sub-agent eligible (with user approval): read `Test/AGENTS.md` + `ARCHITECTURE.md`, edit assigned files only, compile-check only (no running suites).

- [x] 3.1 Convert `Test/node/modules/auth.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 3.2 Convert `Test/node/modules/http-api.test.js` to `.ts` (preserve `os` and `PackageInfo.helper.js` Go CLI layout tests verbatim) and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 3.3 Convert `Test/node/modules/tcp-auth.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 3.4 Convert `Test/node/modules/tcp-noauth.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 3.5 Convert `Test/node/modules/tcp-transaction.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.

## 4. Node Test Suites — Batch C (TLS, Crash Recovery & MCP)

> Sub-agent eligible (with user approval): read `Test/AGENTS.md` + `ARCHITECTURE.md`, edit assigned files only, compile-check only (no running suites).

- [x] 4.1 Convert `Test/node/modules/tcp-tls.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 4.2 Convert `Test/node/modules/crash-recovery.test.js` to `.ts` (preserve SIGKILL spawn behavior) and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 4.3 Convert `Test/node/modules/mcp-confirm.test.js` to `.ts` and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.
- [x] 4.4 Convert `Test/node/modules/mcp-functional.test.js` to `.ts` (preserve `Module` hook interception cleanly without `any`) and delete the `.js` original; verify `tsc -p Test/tsconfig.json --noEmit`.

## 5. Bun Test Suites — Batch D (Parity Mirror + 4 Diffs)

> Sub-agent eligible (with user approval) after Batches A–C finish: mirror converted `Test/node/modules/*.test.ts` and apply the 4 exact Bun-specific differences.

- [x] 5.1 Mirror the 10 identical suites (`aggregation`, `auth`, `crud`, `mcp-confirm`, `mcp-functional`, `tcp-auth`, `tcp-noauth`, `tcp-tls`, `tcp-transaction`, `transaction`) from `Test/node/modules/*.test.ts` to `Test/bun/modules/*.test.ts` and delete their `.js` originals; verify `diff` confirms parity with `Test/node/modules/`.
- [x] 5.2 Convert the 4 Bun-specific suites preserving their exact diffs (`cache-options.test.ts` `'bun'` fallback, `crash-recovery.test.ts` `runtime` variable, `http-api.test.ts` Bun-scoped test set, `read.test.ts` 10k docs / 2000ms limit) and delete their `.js` originals; verify `tsc -p Test/tsconfig.json --noEmit` passes.

## 6. Documentation & Config Sync

- [x] 6.1 Update `Test/` filename references (`.js` → `.ts`, plus `build:test` and `.test-dist/` runner note) in `Test/AGENTS.md`, `AGENTS.md`, `source/AGENTS.md`, `CONTRIBUTING.md`, and `.github/copilot/settings.json`; verify with `git grep` that no stale `Test/node/run.js`, `Test/bun/run.js`, or `*.test.js` instructions remain in active docs/guides.

## 7. Integration Verification

- [x] 7.1 Verify zero `.js` files remain under `Test/` (`find Test -name '*.js'`), zero `any` types were introduced (`grep -rn ': any\b\|as any\b' Test/`), and both `npm run build` and `npm run build:test` pass with exit code 0.
- [x] 7.2 Run light targeted test suites on both runtimes (`npm run node-test crud`, `npm run node-test mcp-confirm`, `bun run bun-test crud`, `bun run bun-test mcp-confirm`) and confirm all pass.
- [x] 7.3 Ask user permission before running full 14/14 `npm run node-test` and `bun run bun-test` (including heavy `read` 100k suite) and report results.
- [x] 7.4 Run `github-linguist` (or ask user to run it if outside sandbox) to confirm tracked JS drops from `28.56%` to `~2.6%`.

## Workflow follow-up

- Ask user before `git commit` or `git push`.
- Archive the change with `/openspec-archive-change` once verification passes.
