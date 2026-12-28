# Tasks

## 1. Switch update check to GitHub Releases API

- [x] 1.1 Update the metadata URL and request headers in `electron/main/main.cts` to query `https://api.github.com/repos/nexoral/AxioDB/releases?per_page=10` with `Accept: application/vnd.github+json` and raise the response size limit from `64 * 1024` to `256 * 1024` bytes; verify the timeout and error rejection paths remain intact.
- [x] 1.2 Update `checkForControlUpdate()` in `electron/main/main.cts` to validate the response is an array, skip drafts, prereleases, and non-`axiodb-v<semver>` tags, select the highest semantic version using `isNewerVersion()`, and return `{ available: true, currentVersion, latestVersion, releaseUrl }` only when it is strictly newer than `app.getVersion()`; verify out-of-order releases (e.g., `axiodb-v29.60.9` before `axiodb-v29.60.10`) still select `29.60.10`.
- [x] 1.3 Keep the existing `updateCheckPromise` cache in `getControlUpdateCheck()` and verify the renderer contract in `electron/main/preload.cts`, `electron/src/App.jsx`, and `electron/src/layout/Titlebar.jsx` needs no changes.

## 2. Build and verify

- [x] 2.1 Build the Electron main process with `cd electron && npm run build:main`; verify TypeScript compilation succeeds with zero errors.
- [x] 2.2 Verify update detection against the real Releases API (or your manual test scenarios: newer published release, equal/older release, draft/prerelease ignored, rate limit/network failure) and confirm no server, CLI, MCP, Docker, or database behavior changed.

## Workflow follow-up

- Archive the change after implementation review and verification are complete.
