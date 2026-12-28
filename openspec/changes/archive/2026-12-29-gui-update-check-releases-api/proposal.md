# Proposal

## Why

AxioDB Control currently checks for updates by reading `electron/package.json`
from the GitHub `main` branch. That can notify users about a version bump before
a GitHub release is actually published, sending them to a missing release page.
The repository only retains the current and previous GitHub releases (present
and `-1`), so querying the GitHub Releases API directly ensures the update
notice reflects real, published releases.

## What Changes

- Replace the raw `main/electron/package.json` lookup with a single
  launch-time request to the GitHub Releases API
  (`https://api.github.com/repos/nexoral/AxioDB/releases?per_page=10`).
- Filter the returned list to published releases (ignoring drafts and
  prereleases) whose `tag_name` matches `axiodb-v<semver>`.
- Compare all valid published release versions against `app.getVersion()` using
  semantic version ordering and select the highest version, rather than relying
  on GitHub's display order (which can list an older release such as
  `axiodb-v29.60.9` above `axiodb-v29.60.10`).
- Show the update button only when the highest published release is newer than
  the running version, and open its official GitHub release page (`html_url`
  validated to the repository's HTTPS releases path, or the canonical tag URL).
- Keep the existing once-per-launch cached promise behavior, timeout,
  non-blocking startup, and silent failure handling.
- Add no release-retention automation or server/CLI/MCP/Docker changes.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `gui-update-notice`: Change the update metadata source from
  `main/electron/package.json` to published GitHub releases from the AxioDB
  Releases API, selecting the highest semantic version among the returned
  releases and handling API/rate-limit/empty-list failures safely.

## Impact

- Electron main process only: `electron/main/main.cts` (URL, response size cap,
  release-list filtering, highest-semver selection, and validated release URL).
- Renderer (`electron/src/App.jsx`, `electron/src/layout/Titlebar.jsx`) and
  preload bridge (`electron/main/preload.cts`) keep the exact same
  `UpdateCheckResult` contract.
- Unauthenticated GitHub Releases API is subject to per-IP rate limits (60
  requests/hour); failures are already non-fatal and silent.
- No server API, TCP protocol, MCP, CLI, Docker, Document site, or database
  behavior changes.
