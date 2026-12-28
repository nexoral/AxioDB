# Proposal

## Why

The `electron/` desktop app (**AxioDB Control**) is currently split between TypeScript in the main process (`main/*.cts`) and untyped JavaScript/JSX across the entire renderer (`src/` — 62 files, ~10,192 lines) and Vite config (`vite.config.js`). Converting every remaining `.js`/`.jsx` file to `.ts`/`.tsx` gives the desktop app full end-to-end type safety against the IPC preload contract (`window.electronAPI`), eliminates silent runtime mismatches, and aligns `electron/` with the TypeScript standard used by the rest of AxioDB (`source/`).

## Feasibility Assessment

**Yes — full conversion is completely feasible** with the existing toolchain and zero new runtime dependencies:

- `electron/package.json` already ships `typescript` (`^5.8.0`), `@types/node` (`^22.13.0`), `@types/react` (`^19.1.2`), `@types/react-dom` (`^19.1.2`), `vite` (`^6.3.5`), and `@vitejs/plugin-react-swc` (`^3.9.0`).
- Vite 6 + `@vitejs/plugin-react-swc` natively compiles `.ts`/`.tsx` and loads `vite.config.ts` out of the box.
- The renderer only has 62 `.js`/`.jsx` files (~10.2k lines) plus `vite.config.js` (63 files total), with well-defined boundaries: `config/`, `utils/`, `api/`, `store/`, `components/`, `layout/`, `pages/`, `App`, and `main`.
- Only minor tooling updates are needed: a dedicated renderer `tsconfig.renderer.json` (plus a shared `src/types/electron.d.ts` ambient declaration for `window.electronAPI` and `vite/client`), updating `src/index.html` from `/main.jsx` to `/main.tsx`, and wiring `tsc --noEmit` into `package.json` build/check scripts so type errors fail builds cleanly.
- Existing `npm run dev` will continue to work identically (and can compile `main/` on startup before launching Electron so stale `dist-electron/` is never used).

## What Changes

- Convert all **63 remaining JS/JSX files** in `electron/` to TypeScript:
  - `electron/vite.config.js` → `electron/vite.config.ts`
  - All 10 pure `.js` modules under `electron/src/` → `.ts` (`api/`, `config/`, `store/`, `utils/`, `components/query/queryLanguage.js`)
  - All 52 `.jsx` modules under `electron/src/` → `.tsx` (`main.jsx`, `App.jsx`, `layout/`, `pages/`, `components/`)
- Add renderer TypeScript configuration (`electron/tsconfig.renderer.json`) and shared type declarations (`electron/src/types/electron.d.ts`, `electron/src/vite-env.d.ts`) typed directly against the existing IPC contract in `electron/main/preload.cts`.
- Update `electron/src/index.html` to load `/main.tsx`.
- Update `electron/package.json` scripts so:
  - `npm run dev` compiles `main/` cleanly before launching Electron alongside Vite (`vite` + `wait-on tcp:5173 && electron . --dev`), avoiding stale `dist-electron/*.cjs`.
  - `npm run typecheck` (or `typecheck:renderer` + `build:main`) validates both renderer and main TypeScript with zero errors.
  - `npm run build:renderer` runs renderer typecheck + `vite build`, and all `build` / `dist*` / `pack` scripts stay consistent and fail on TS errors.
- Fix any real bugs uncovered by TypeScript checking (including the recursive fallback `axios.defaults.adapter(config)` in `src/api/client.js` when running outside Electron in browser dev).
- Update external references to renamed `electron/src/layout/StatusBar.jsx` → `StatusBar.tsx`:
  - `Scripts/versionController.sh` (version sync target)
  - `Scripts/AGENTS.md`, `electron/AGENTS.md`, and `Document/AGENTS.md` (if referenced)
- No existing `.js` or `.jsx` source files remain in `electron/` (outside `node_modules/`, `dist/`, `dist-electron/`, `release/`).

## Capabilities

### New Capabilities
<!-- None: pure JS-to-TS language migration and build/dev script hardening; no runtime product behavior changes. -->

### Modified Capabilities
<!-- None: existing `gui-update-notice` and all other desktop features remain behaviorally identical. `skip_specs: true` is set in `.openspec.yaml`. -->

## Impact

- **Affected surface**: Electron Control (`electron/`) only for application code; `Scripts/versionController.sh` for the `StatusBar.tsx` version-bump path; documentation in `electron/AGENTS.md` and `Scripts/AGENTS.md`.
- **Untouched surfaces**: Core engine (`source/`), HTTP API (27018), TCP (27019), MCP (27020), Go CLI (`cli/`), Docker (`Docker/`), Email worker (`Email/`), and `Document/` site code.
- **Dependencies**: No new runtime dependencies required. (Optionally verify whether `@types/node` covers `vite.config.ts` path usage — it is already in `devDependencies`.)
- **Packaging compatibility**: Linux (`.deb`, `.AppImage`, `.rpm`), Windows (NSIS `.exe`), and macOS (`.zip`) packaging in `electron/electron-builder.json` continue to ship `dist/**/*`, `dist-electron/**/*`, `resources/**/*`, and `package.json` unchanged.
- **Compatibility risk**: Low-to-moderate. Main risk is missing the `StatusBar.jsx` → `StatusBar.tsx` rename in `Scripts/versionController.sh` (which would silently skip version syncing on release) and any implicit `any`/untyped prop mismatches introduced during bulk conversion.
