# Design

## Context

See [proposal.md](./proposal.md) for motivation and scope. Current state in `electron/`:

- `electron/package.json` uses `"type": "module"` and `"main": "dist-electron/main.cjs"`.
- `electron/main/main.cts` and `electron/main/preload.cts` are already strict TypeScript compiled via `electron/tsconfig.json` (`module: NodeNext`, `rootDir: main`, `outDir: dist-electron`).
- `electron/vite.config.js` configures Vite 6 with `@vitejs/plugin-react-swc` and `@tailwindcss/vite`, `root: "./src"`, `base: "./"`, `outDir: "../dist"`, and path alias `"@" → "./src"`.
- `electron/src/index.html` mounts `/main.jsx`.
- All 62 files in `electron/src/` are `.js` (10 files) or `.jsx` (52 files), totaling ~10,192 lines.
- `Scripts/versionController.sh` hardcodes `electron/src/layout/StatusBar.jsx` for automated release version bumping.
- `electron/src/api/client.js` calls `axios.defaults.adapter(config)` as a non-Electron fallback, while `electron/src/main.jsx` overwrites `axios.defaults.adapter = customIpcAdapter` — an infinite recursion when running in a browser outside Electron.

## Goals / Non-Goals

**Goals:**
- Convert all 63 JS/JSX source files (`vite.config.js` + 62 files in `src/`) to `.ts`/`.tsx` with zero remaining `.js`/`.jsx` source files.
- Enforce `strict: true` TypeScript checking with zero `any` types across both main and renderer.
- Keep `npm run dev` working seamlessly and ensure `dist-electron/` is freshly built before Electron launches.
- Keep all `build` / `dist*` / `pack` scripts type-checked and packaging output identical (`dist/`, `dist-electron/`, `resources/`, `package.json`).
- Fix real bugs surfaced during conversion without changing existing UI/feature behavior.
- Keep `Scripts/versionController.sh` in sync with `StatusBar.tsx`.

**Non-Goals:**
- No UI redesign, state management refactor, or changes to Electron IPC channel names/payloads.
- No changes to `source/`, HTTP/TCP/MCP servers, Go CLI, Docker, Email worker, or `Document/`.
- No new runtime dependencies (all needed tooling is already in `electron/package.json` `devDependencies`).
- Do not modify `electron/tsconfig.json` output paths or module format (`dist-electron/main.cjs` / `preload.cjs`).

## Decisions

### 1. Separate `tsconfig.renderer.json` instead of merging into `tsconfig.json`
- **Choice**: Keep `electron/tsconfig.json` strictly for `main/*.cts` (`module: NodeNext`, emitting CJS to `dist-electron/`). Add `electron/tsconfig.renderer.json` for `src/` and `vite.config.ts` (`module: ESNext`, `moduleResolution: bundler`, `jsx: react-jsx`, `noEmit: true`, `strict: true`).
- **Rationale**: Main process targets Node/CJS runtime with `tsc` emit; renderer targets DOM/ESM with Vite/SWC emit. Merging them into one config would require project references or compromise strictness and `rootDir`.
- **Alternative considered**: Single `tsconfig.json` with `noEmit: true` — rejected because `build:main` relies on `tsc -p tsconfig.json` emitting `dist-electron/*.cjs`.

### 2. Ambient declarations in `src/types/electron.d.ts` and `src/vite-env.d.ts`
- **Choice**: Mirror the exact IPC contract from `electron/main/preload.cts` in `electron/src/types/electron.d.ts` (declaring `Window.electronAPI` and exported domain interfaces: `SavedConnection`, `QuerySnippet`, `QueryHistoryEntry`, `AuditLogEntry`, `PerformanceSample`, `PinnedCollection`, `RequestConfig`, `NetworkResponse`, `UpdateCheckResult`). Add `src/vite-env.d.ts` with `/// <reference types="vite/client" />`.
- **Rationale**: Avoids importing across `main/` and `src/` which have incompatible module systems (`NodeNext`/`.cts` vs `bundler`/ESM) and keeps `tsconfig.json` `rootDir: "main"` intact.
- **Alternative considered**: Shared `types/` folder outside both `main/` and `src/` — rejected as unnecessary indirection; `preload.cts` is only 99 lines and stable.

### 3. ESM-safe `vite.config.ts`
- **Choice**: Rename `electron/vite.config.js` → `electron/vite.config.ts` and resolve the `@` alias using `path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./src")` instead of `__dirname`.
- **Rationale**: `electron/package.json` declares `"type": "module"`. Avoiding `__dirname` keeps `vite.config.ts` strictly valid under both Vite and `tsc -p tsconfig.renderer.json`.

### 4. Bottom-up conversion order
- **Choice**: Convert in strict dependency layers so each layer compiles cleanly against already-typed imports:
  1. Config, ambient types, and `vite.config.ts` (`tsconfig.renderer.json`, `vite-env.d.ts`, `types/electron.d.ts`, `config/key.ts`, `utils/*.ts`)
  2. Stores and API layer (`store/*.ts`, `api/*.ts` — including fixing the recursive `axios.defaults.adapter` fallback)
  3. UI primitives (`components/ui/*.tsx`)
  4. Feature components (`components/{audit,auth,collection,dashboard,database,document,query}/*.{ts,tsx}`)
  5. Layout, pages, entrypoint (`layout/*.tsx`, `pages/*.tsx`, `App.tsx`, `main.tsx`, `index.html`)
  6. External references (`Scripts/versionController.sh`, `Scripts/AGENTS.md`, `electron/AGENTS.md`)
- **Rationale**: Eliminates cascading type errors and minimizes rework.

### 5. `package.json` dev and build script wiring
- **Choice**:
  ```json
  "dev": "npm run build:main && concurrently -k \"vite\" \"wait-on tcp:5173 && electron . --dev\"",
  "typecheck:renderer": "tsc -p tsconfig.renderer.json",
  "typecheck": "npm run typecheck:renderer && tsc -p tsconfig.json --noEmit",
  "build:renderer": "npm run typecheck:renderer && vite build",
  "build:main": "tsc -p tsconfig.json"
  ```
- **Rationale**:
  - `npm run dev` guarantees `dist-electron/main.cjs` and `preload.cjs` exist and match `main/*.cts` before Electron starts.
  - `npm run build:renderer` fails fast on any renderer TS error before bundling with Vite (note: `@vitejs/plugin-react-swc` strips types without type-checking).
  - All existing `build`, `dist`, `dist:linux`, `dist:win`, `dist:mac`, `dist:rpm`, `dist:all`, and `pack` scripts already chain `build:renderer && build:main && electron-builder ...`, so they automatically gain full TS verification with no changes needed to `electron-builder.json`.
- **Alternative considered**: Running `tsc -w` inside `concurrently` during `dev` — rejected because `main/*.cts` rarely changes and a one-shot `build:main` keeps dev startup simpler and cleaner (users can restart `dev` if editing `main/`).

### 6. Fix browser-dev Axios adapter recursion in `src/api/client.ts`
- **Choice**: Capture the original default adapter via `const fallbackAdapter = axios.getAdapter(axios.defaults.adapter)` at module initialization in `src/api/client.ts` (before `main.tsx` assigns `axios.defaults.adapter = customIpcAdapter`), and delegate to `fallbackAdapter(config)` when `window.electronAPI?.request` is unavailable.
- **Rationale**: Directly prevents infinite recursion when running Vite renderer without Electron; minimal 2-line fix.

## Risks / Trade-offs

- **[Risk] Silent release version-sync breakage (`StatusBar.jsx` → `StatusBar.tsx`)** → Mitigation: Update `Scripts/versionController.sh` and `Scripts/AGENTS.md` in the same change and verify the exact path with `grep`.
- **[Risk] `any` creep during large 63-file conversion** → Mitigation: Enable `strict: true` in `tsconfig.renderer.json` and grep `electron/src` for `:\s*any\b|as\s+any\b` after conversion.
- **[Risk] Third-party library typing friction (`recharts`, `@heroicons/react` v1, `axios` adapter types)** → Mitigation: Type component wrappers narrowly using the packages' exported types or minimal local interfaces — avoid `any` or `@ts-ignore`.
- **[Risk] Subtle runtime regression in complex pages (`Documents.tsx`, `ConnectionHub.tsx`, `Sidebar.tsx`, `queryLanguage.ts`)** → Mitigation: Preserve exact runtime logic while adding types, verify `npm run typecheck`, `npm run build:renderer`, `npm run build:main`, and `npm run pack` succeed, and note any untested runtime flows explicitly.
- **[Trade-off] Shared `electron.d.ts` duplicates interface definitions from `preload.cts`** → Acceptable because `preload.cts` is small and stable; both configs stay cleanly decoupled.

## Migration Plan

1. Add `tsconfig.renderer.json`, `vite-env.d.ts`, `src/types/electron.d.ts`, and convert `vite.config.js` → `vite.config.ts`.
2. Convert all 62 files under `electron/src/` bottom-up (deleting each `.js`/`.jsx` file as its `.ts`/`.tsx` replacement is written).
3. Update `electron/src/index.html`, `electron/package.json`, `Scripts/versionController.sh`, `Scripts/AGENTS.md`, and `electron/AGENTS.md`.
4. Run `npm run typecheck`, `npm run build:renderer`, `npm run build:main`, verify zero `.js`/`.jsx` files remain in `electron/` (excluding build outputs and `node_modules/`), and run `npm run pack` to confirm packaging.
5. **Rollback**: Standard `git revert` restores all JS/JSX files and config cleanly because no data format, IPC channel, or disk schema changes.
