# electron/ — AxioDB Control Desktop App (Agent Instructions)

<subsystem_role>
Global rules live in [../AGENTS.md](../AGENTS.md). This file only adds `electron/` specifics — read the root first.

**Role** — the native desktop app **"AxioDB Control"** (`appId: com.axiodb.control`). Renderer is a React UI that connects to any AxioDB server; main process is TypeScript compiled to CJS. Packaged with `electron-builder` for Linux (`.deb`/`.AppImage`), Windows (NSIS `.exe`), macOS (`.zip`).

## Stack

Electron 34 · electron-builder 25 · Vite 6 + `@vitejs/plugin-react-swc` (renderer) · React 19 · Tailwind v4 · Zustand · Axios · Recharts · `concurrently` + `wait-on` for dev.
</subsystem_role>

<directory_map>
## Directory Map

* **`main/`** — Electron main process (TypeScript compiled to CJS)
  * `main.cts` (entrypoint), `preload.cts` (secure IPC context bridge) $\rightarrow$ compiled to `dist-electron/`
* **`src/`** — React renderer process (TypeScript, Vite 6, React 19, Tailwind v4, Zustand)
  * `api/` — API clients (`client.ts`, `authApi.ts`) connecting to AxioDB HTTP / TCP bridge (includes `vectorSearch`, `insertManyDocuments`)
  * `layout/` — Shell layout components (`Sidebar.tsx`, `StatusBar.tsx`, `Titlebar.tsx`)
  * `pages/`, `components/` (includes `VectorSearchTab.tsx`, `InsertDocumentModal.tsx` with JSON file bulk upload), `store/`, `utils/`, `config/key.ts`, `types/electron.d.ts`
* **`resources/`** — App icons and assets bundled into packaging (`extraResources`)
* **`electron-builder.json`** — Multi-platform packaging configuration (`.deb`, `.AppImage`, `.exe`, `.zip`)
* **`vite.config.ts`** — Renderer build configuration outputting to `dist/`
* **`tsconfig.renderer.json`** — Strict renderer TypeScript check config (`noEmit: true`)
</directory_map>

<commands>
## Commands

```bash
cd electron
npm install
npm run dev            # build:main + vite + electron together (waits on tcp:5173)
npm run typecheck      # tsc renderer (noEmit) + main (noEmit)
npm run build:renderer # typecheck:renderer + vite build → dist/
npm run build:main     # tsc -p tsconfig.json → dist-electron/
npm run pack           # electron-builder --dir (unpacked, for smoke testing)
npm run dist:linux     # deb + AppImage
npm run dist:win       # nsis
npm run dist:mac       # zip
npm run dist           # linux only; `npm run build` does all three + pack
```
</commands>

<hard_rules>
## Hard rules

* Package `main` is `dist-electron/main.cjs` — the main-process TS (`main.cts`) compiles to CJS via `tsconfig.json` (`module: NodeNext`, `rootDir: main`, `outDir: dist-electron`). Don't change the extension or output path without updating `package.json`.
* Only `dist/**`, `dist-electron/**`, `resources/**`, `package.json` ship (see `electron-builder.json` `files`). New runtime assets must be added there or reachable from `resources/`.
* Keep the renderer talking to the server through `src/api` + `src/config/key.ts`; no hardcoded hosts in components.
* `dist/`, `dist-electron/`, `release/`, `node_modules/`, `.vite/` are gitignored — never commit them.
* Rendering/CI cross-compiles with Wine for Windows — don't assume a Windows host.
</hard_rules>

<version_sync>
## Version sync (this folder)

* `electron/package.json` → `"version"`
* `src/layout/StatusBar.tsx` → displayed `AxioDB Control v<version>`

Both are rewritten by `Scripts/versionController.sh`.
</version_sync>

<done_checklist>
## Done for this folder

- [ ] `npm run build:renderer` + `npm run build:main` pass
- [ ] `npm run pack` launches and connects to a running server
- [ ] New assets registered in `electron-builder.json` `files`/`extraResources`
- [ ] `electron/package.json` + `StatusBar.tsx` versions match root when releasing
</done_checklist>
