# Proposal

## Why

Following the Electron TypeScript migration, `Test/` (`node/` + `bun/`) accounts for **90.8%** of the remaining JavaScript in the repository (**859,810 bytes** across **36 files**, **25.92%** of the whole repo per `github-linguist`). Converting these test runners, helpers, and 14 integration suites to strict TypeScript brings compile-time type safety to the entire test surface (catching broken core contracts before suites run) and completes the core repo's move away from untyped JavaScript.

## What Changes

- Convert all **36** `.js` files in `Test/node/` (18 files) and `Test/bun/` (18 files) to `.ts` with zero changes to test logic, assertions, or coverage:
  - 2 runners: `Test/node/run.ts`, `Test/bun/run.ts`
  - 6 helpers: `TestRunner.ts`, `assertions.ts`, `fixtures.ts` under both `Test/node/helpers/` and `Test/bun/helpers/`
  - 28 test modules: all 14 `*.test.ts` suites under both `Test/node/modules/` and `Test/bun/modules/`
- Add `Test/tsconfig.json` compiling `Test/**/*.ts` to gitignored `.test-dist/` (CommonJS, `strict: true`, root-level output directory so existing `../../../axiodb.js` and `../../../lib/...` relative import depths remain unchanged).
- Update `.gitignore` to ignore `.test-dist/`.
- Update `package.json` scripts so existing CLI commands continue to work unchanged across all Node `>=22.0.0` and Bun versions:
  - `"build:test": "tsc -p Test/tsconfig.json"`
  - `"node-test": "tsc -p Test/tsconfig.json && node ./.test-dist/node/run.js"`
  - `"bun-test": "tsc -p Test/tsconfig.json && bun ./.test-dist/bun/run.js"`
- Update `Test/AGENTS.md`, `AGENTS.md`, `source/AGENTS.md`, `CONTRIBUTING.md`, and `.github/copilot/settings.json` references from `.js` to `.ts` where they name `Test/` files.
- Preserve existing `npm run node-test [suite]` and `npm run bun-test [suite]` / `bun run bun-test [suite]` CLI contracts so `.github/workflows/Push.yml` and `.github/workflows/auto_ci.yml` work without modification.

### Scope Boundaries

- **In scope**: `Test/node/**`, `Test/bun/**`, `Test/tsconfig.json`, `package.json` test scripts, `.gitignore`, and docs/agent guides referencing `Test/` `.js` filenames.
- **Out of scope**: `benchmark/`, `Email/`, `Document/`, `Docker/`, `eslint.config.mjs`, core `source/` behavior, and deduplicating the 13 identical files between `Test/node/` and `Test/bun/` (kept separate to avoid changing test structure during a mechanical migration).

## Capabilities

### New Capabilities

None — pure tooling/language migration with `skip_specs: true` in `.openspec.yaml`.

### Modified Capabilities

None — no AxioDB runtime behavior, database API, or public contract changes.

## Impact

- **Affected code**: All 36 files in `Test/node/` and `Test/bun/`, new `Test/tsconfig.json`, `package.json`, `.gitignore`.
- **Affected surfaces**: Test harness only. Core engine (`source/`), HTTP (27018), TCP (27019), MCP (27020), Go CLI, Electron Control, Docker, and npm published package (`files` whitelist in `package.json`) are unaffected.
- **Compatibility**:
  - Works on every supported Node.js version (`>=22.0.0`, including 22.0–22.5 which lack `--experimental-strip-types`) and every Bun version in CI because tests compile via `tsc` before execution.
  - Zero new runtime or dev dependencies (`typescript` 6.0.3 and `@types/node` are already installed).
  - Existing CI commands (`npm run node-test <suite>`, `bun run bun-test <suite>`) remain fully backward-compatible.
  - Gitignored `.test-dist/` is excluded from git and `github-linguist`, dropping tracked repo JS from ~28.56% to ~2.6%.
