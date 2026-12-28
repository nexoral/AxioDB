# Tasks

## 1. TypeScript Configuration & Ambient Types

- [x] 1.1 Create `electron/tsconfig.renderer.json` (`strict: true`, `noEmit: true`, `module: ESNext`, `moduleResolution: bundler`, `jsx: react-jsx`, `paths: { "@/*": ["./src/*"] }`, `include: ["src", "vite.config.ts"]`) and verify `tsc -p tsconfig.renderer.json` parses cleanly.
- [x] 1.2 Create `electron/src/vite-env.d.ts` (`/// <reference types="vite/client" />`) and `electron/src/types/electron.d.ts` mirroring every method and interface exposed in `electron/main/preload.cts` (`Window.electronAPI`, `RequestConfig`, `NetworkResponse`, `UpdateCheckResult`, and `store.*` types); verify with `tsc -p tsconfig.renderer.json`.
- [x] 1.3 Convert `electron/vite.config.js` → `electron/vite.config.ts` using ESM-safe `fileURLToPath(import.meta.url)` for the `@` alias, delete `vite.config.js`, and verify `vite build` still resolves config cleanly.

## 2. Config, Utils, Stores & API Layer (9 `.ts` files)

- [x] 2.1 Convert `electron/src/config/key.js` → `key.ts`, `electron/src/utils/format.js` → `format.ts`, and `electron/src/utils/permissionLabels.js` → `permissionLabels.ts` (remove `.js` originals); verify zero TS errors in these files with `tsc -p tsconfig.renderer.json`.
- [x] 2.2 Convert all 4 Zustand stores (`store.ts`, `authStore.ts`, `connectionStore.ts`, `dbStore.ts`) with explicit state/action interfaces (remove `.js` originals); verify zero TS errors in `src/store/` with `tsc -p tsconfig.renderer.json`.
- [x] 2.3 Convert `electron/src/api/client.js` → `client.ts` (fixing the recursive browser-dev `axios.defaults.adapter(config)` fallback by capturing `fallbackAdapter = axios.getAdapter(axios.defaults.adapter)` before override) and `electron/src/api/authApi.js` → `authApi.ts` (remove `.js` originals); verify zero TS errors in `src/api/` with `tsc -p tsconfig.renderer.json`.

## 3. UI Primitives & Domain Components (41 `.tsx` + 1 `.ts` files)

- [x] 3.1 Convert all 8 UI primitives in `electron/src/components/ui/` (`Button`, `Card`, `ErrorBoundary`, `Feedback`, `Field`, `MetricCard`, `Modal`, `Page`) from `.jsx` to `.tsx` with typed props (remove `.jsx` originals); verify zero TS errors in `src/components/ui/`.
- [x] 3.2 Convert `audit/` (`AuditLogModal.tsx`), `database/` (`CreateDatabaseModal.tsx`, `DeleteDatabaseModal.tsx`), `collection/` (`CreateCollectionModal.tsx`, `DeleteCollectionModal.tsx`, `SchemaViewModal.tsx`), and `document/` (`DeleteDocumentModal.tsx`, `DocumentCard.tsx`, `InsertDocumentModal.tsx`, `UpdateDocumentModal.tsx`) from `.jsx` to `.tsx` (remove `.jsx` originals); verify zero TS errors in those folders.
- [x] 3.3 Convert `auth/` (`CreateRoleModal.tsx`, `CreateUserModal.tsx`, `ForcePasswordChangeModal.tsx`, `ProtectedRoute.tsx`, `ResetPasswordModal.tsx`, `UserAvatarMenu.tsx`) from `.jsx` to `.tsx` (remove `.jsx` originals); verify zero TS errors in `src/components/auth/`.
- [x] 3.4 Convert `dashboard/` (`CollectionsChart`, `DatabaseTreeView`, `InMemoryCacheCard`, `PerformanceTrendsChart`, `RuntimeDiagnostics`, `StorageDonut`, `StorageUsageCard`, `TotalCollectionsCard`, `TotalDatabasesCard`, `TotalDocumentsCard`) from `.jsx` to `.tsx` (remove `.jsx` originals); verify zero TS errors in `src/components/dashboard/`.
- [x] 3.5 Convert `query/` (`queryLanguage.js` → `queryLanguage.ts`, plus `CodeEditor`, `ObjectEditor`, `ObjectView`, `QueryEditor`, `QueryHistoryModal`, `SavedQueriesModal`, `VectorSearchTab` → `.tsx`) (remove originals); verify zero TS errors in `src/components/query/`.

## 4. Layout, Pages & Entrypoint (11 `.tsx` files + `index.html`)

- [x] 4.1 Convert `electron/src/layout/` (`Sidebar.tsx`, `StatusBar.tsx`, `Titlebar.tsx`) from `.jsx` to `.tsx` preserving the exact `AxioDB Control v<version>` string in `StatusBar.tsx` (remove `.jsx` originals); verify zero TS errors in `src/layout/`.
- [x] 4.2 Convert `electron/src/pages/` (`Welcome.tsx`, `ConnectionHub.tsx`, `Dashboard.tsx`, `Documents.tsx`, `Import.tsx`, `UserManagement.tsx`) from `.jsx` to `.tsx` (remove `.jsx` originals); verify zero TS errors in `src/pages/`.
- [x] 4.3 Convert `electron/src/App.jsx` → `App.tsx`, `electron/src/main.jsx` → `main.tsx`, and update `electron/src/index.html` script tag from `/main.jsx` to `/main.tsx` (remove `.jsx` originals); verify zero TS errors across all of `electron/`.

## 5. Package Scripts, External References & Documentation

- [x] 5.1 Update `electron/package.json` scripts: add `typecheck:renderer` and `typecheck`, prefix `dev` with `npm run build:main &&`, and prefix `build:renderer` with `npm run typecheck:renderer &&`; verify `npm run typecheck` succeeds.
- [x] 5.2 Update `Scripts/versionController.sh`, `Scripts/AGENTS.md`, and `electron/AGENTS.md` to reference `StatusBar.tsx`, `vite.config.ts`, `tsconfig.renderer.json`, and `.ts`/`.tsx` filenames instead of `.js`/`.jsx`; verify with `grep -rn "StatusBar\.jsx\|vite\.config\.js" Scripts/ electron/AGENTS.md`.

## 6. Final Verification

- [x] 6.1 Confirm zero `.js`/`.jsx` source files remain in `electron/` outside `node_modules/`, `dist/`, `dist-electron/`, and `release/` using `find`, and confirm zero explicit `any` types (`:\s*any\b|as\s+any\b`) were introduced in `electron/src/`.
- [ ] 6.2 Run `npm run typecheck`, `npm run build:renderer`, `npm run build:main`, and `npm run pack` inside `electron/`; verify all exit 0 and `dist/` + `dist-electron/` contain the expected outputs. (`typecheck`, `build:renderer`, `build:main` passed; `electron-builder --dir` blocked by sandbox network download of Electron binaries — run outside sandbox to complete.)
- [x] 6.3 Smoke-test `npm run dev` startup inside `electron/` (verify `build:main` completes and Vite serves on port 5173 without import/module errors; stop cleanly afterward).

## Workflow follow-up

- Archive the change after implementation and review pass.
- Verify the archived result.
