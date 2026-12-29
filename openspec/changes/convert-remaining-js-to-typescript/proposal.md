# Proposal

## Why

After the Electron and `Test/` TypeScript migrations, only **87,436 bytes (2.99%)** of tracked JavaScript remain in the repository. **92.3%** of that remaining JS sits in three folders: `benchmark/` (38.0 KB, 43.5%), `Email/` (27.5 KB, 31.5%), and `Document/` (15.1 KB, 17.3%). Converting the safe runtime/script files in these three folders brings strict TypeScript consistency across the repo while keeping config files that are better left as JS.

## What Changes

- **`benchmark/` (1 file — 38,039 B, SAFE)**:
  - Convert `benchmark/run.js` → `benchmark/run.ts` with `benchmark/tsconfig.json` emitting to gitignored `.benchmark-dist/run.js` (same compile-then-run pattern as `Test/`).
  - Update root `package.json` scripts (`build:benchmark`, `benchmark`, `bun-benchmark`) and `.gitignore`.
- **`Email/` (12 files — 27,546 B, SAFE with minimal Worker type definitions)**:
  - Convert `Email/index.js` and all 11 files under `Email/src/` to `.ts`.
  - Update `Email/wrangler.toml` (`main = "index.ts"`) and `Email/package.json` (`"main": "index.ts"`). Cloudflare Wrangler compiles TypeScript entry points natively via esbuild.
  - Add `Email/tsconfig.json` + local Worker binding types (`Email/src/types/env.d.ts`) so `tsc --noEmit` verifies types with **zero new runtime dependencies**.
- **`Document/` (3 of 5 files — 13,658 B, SAFE; 2 config files kept JS)**:
  - Convert `Document/scripts/audit-crawler-access.mjs` → `.ts` (run via already-installed `tsx`).
  - Convert `Document/scripts/inline-css.mjs` → `.ts` and update `Document/package.json` `"postbuild"` to run `tsx scripts/inline-css.ts` (matching `generate-seo-files.ts` and `generate-markdown.ts`).
  - Convert `Document/functions/_middleware.js` → `_middleware.ts` (Cloudflare Pages Functions supports `.ts` natively).
  - **Keep JS**: `Document/tailwind.config.js` (1.4 KB) and `Document/postcss.config.js` (78 B) — PostCSS/Tailwind tool config files with negligible size and no benefit from TS compilation.

### Scope Boundaries

- **In scope**: `benchmark/run.js`, all 12 files in `Email/`, 3 script/function files in `Document/`, `benchmark/tsconfig.json`, `Email/tsconfig.json`, `Email/src/types/env.d.ts`, `package.json`, `Document/package.json`, `Email/wrangler.toml`, `Email/package.json`, `.gitignore`, and doc references (`Document/AGENTS.md`, `Email/AGENTS.md`).
- **Out of scope**: `Document/tailwind.config.js`, `Document/postcss.config.js`, `Docker/` (`runner.js`, `healthcheck.js` — runtime container files invoked directly by Node), `eslint.config.mjs`, and core `source/` behavior.

## Capabilities

### New Capabilities

None — pure tooling/language migration with `skip_specs: true` in `.openspec.yaml`.

### Modified Capabilities

None — no AxioDB database behavior, HTTP/TCP/MCP contracts, or user-facing documentation behavior changes.

## Impact

- **Affected code**: 16 converted files across `benchmark/` (1), `Email/` (12), and `Document/` (3).
- **Affected surfaces**: Benchmark CLI (`npm run benchmark` / `npm run bun-benchmark`), Cloudflare Email Worker (`axiodb-email-agent`), and `Document/` build scripts + Pages middleware. Core engine (`source/`), npm package (`axiodb.js`), Go CLI, Electron Control, and Docker are untouched.
- **Compatibility**:
  - Zero new runtime dependencies.
  - `benchmark/` works on every Node `>=22.0.0` and Bun version via compile-then-run `.benchmark-dist/run.js`.
  - `Email/` deploys via Cloudflare Wrangler's native TypeScript/esbuild bundler (dry-run verified with `npx wrangler deploy --dry-run` if Wrangler is installed).
  - `Document/` uses already-installed `tsx` for scripts and native Cloudflare Pages Functions TS support for `_middleware.ts`.
  - Tracked JS drops from **2.99% (87 KB)** to **~0.28% (~8.2 KB)** (`Docker/` + 2 Document configs + `eslint.config.mjs`).
