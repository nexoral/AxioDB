# Tasks

## 1. Update metadata bridge

- [x] 1.1 Add a fixed, timeout-bound main-process update metadata operation in `electron/main/main.cts` that reads the raw GitHub Electron package manifest, validates its shape and semantic version, compares it with `app.getVersion()`, and returns an unavailable result on network or parsing errors; verify the handler never throws into the renderer for expected failures.
- [x] 1.2 Expose the update check through `electron/main/preload.cts` with a narrow typed bridge method and reuse the existing HTTPS-only external-link handler for release navigation; verify the renderer can invoke both operations without direct Node or unrestricted shell access.

## 2. Startup state and user action

- [x] 2.1 Add one startup-only update check in `electron/src/App.jsx` and pass the resulting update details into the shell layout; verify the request runs once per launch and does not depend on server connection state.
- [x] 2.2 Add an accessible update button to `electron/src/layout/Titlebar.jsx` beside the application and connection context, showing it only for a validated newer version and opening the generated `axiodb-v<version>` GitHub release URL; verify equal, older, unavailable, and failed checks leave the existing title bar unchanged.
- [x] 2.3 Style the update action with the existing professional blue design tokens, rounded Apple-like treatment, clear label, tooltip, keyboard focus ring, and subtle entrance, hover, and press animations that honor reduced-motion preferences; verify it remains readable, reachable, and does not shift neighboring title-bar content.

## 3. Verification and documentation

- [x] 3.1 Build the renderer and main process with `cd electron && npm run build:renderer && npm run build:main`; verify both builds complete without errors.
- [x] 3.2 Exercise the update notice with a newer version, matching version, malformed metadata, and unavailable network response, and verify the GUI remains usable in every case.
- [x] 3.3 Review the Electron user-facing documentation or release notes location and document the launch-time update notice if the project’s existing documentation conventions require it; verify no server, CLI, MCP, Docker, or database behavior is changed.

## Workflow follow-up

- Archive the change after implementation review and verification are complete.
