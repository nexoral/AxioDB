# Proposal

## Why

AxioDB Control currently gives users no clear indication when a newer desktop
release is available. Users must discover releases themselves, which makes it
easy to keep running an outdated GUI. A launch-time check can surface a simple
update action while leaving the current installation and database workflows
unchanged.

## What Changes

- Add a GUI-only update availability check during AxioDB Control startup.
- Read the latest Electron GUI version from the `main` branch
  `electron/package.json` on the AxioDB GitHub repository and compare it with
  the running application version using semantic version ordering.
- Show an update button only when the remote version is newer than the running
  version.
- Place the action in the title bar where it is reachable from every GUI screen,
  with a professional Apple-like visual treatment and restrained animation.
- Open the matching GitHub release at
  `https://github.com/nexoral/AxioDB/releases/tag/axiodb-v<version>` when the
  user clicks the button.
- Keep update checks non-blocking and fail silently when GitHub is unavailable
  or returns an invalid version.
- Perform one check per application launch; do not add a background timer or
  automatic download/install behavior.

## Capabilities

### New Capabilities

- `gui-update-notice`: Detect a newer AxioDB Control release at startup and give
  the user a direct action to open its GitHub release page.

### Modified Capabilities

- None.

## Impact

- Electron renderer startup and update-notice UI.
- Electron main-process external-link handling or an existing safe equivalent.
- A small network request to the machine-readable `electron/package.json` on the
  AxioDB `main` branch. The GitHub `blob` URL remains the human-facing source;
  the corresponding `raw.githubusercontent.com` URL should be used for JSON.
- No AxioDB server API, TCP protocol, MCP behavior, CLI behavior, database data,
  or automatic package installation changes.
