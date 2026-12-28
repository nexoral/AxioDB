# Design

## Context

`electron/main/main.cts` already owns the startup update check via
`checkForControlUpdate()`, caches the promise in `updateCheckPromise` via
`getControlUpdateCheck()`, and exposes it to the renderer through
`preload.cts` (`window.electronAPI.checkForUpdate()`). `App.jsx` and
`Titlebar.jsx` consume `{ available, currentVersion, latestVersion, releaseUrl }`
and do not know or care where the metadata came from.

Currently `readLatestControlPackage()` fetches
`https://raw.githubusercontent.com/nexoral/AxioDB/main/electron/package.json`
with a 5 s timeout and 64 KB response cap. See `proposal.md` for why this is
changing to the GitHub Releases API.

## Goals / Non-Goals

**Goals:**

- Verify that an advertised update corresponds to a real published GitHub
  release, not just a bumped `package.json` on `main`.
- Handle the repository's small release list (present and `-1`) accurately,
  even if GitHub returns releases out of semantic version order.
- Preserve the existing IPC contract (`UpdateCheckResult`), once-per-launch
  promise cache, non-blocking startup, and silent failure behavior.
- Keep `main.cts` minimal with zero new dependencies.

**Non-Goals:**

- No GitHub authentication tokens or OAuth flows.
- No automatic asset download or installer execution.
- No changes to `preload.cts`, `App.jsx`, `Titlebar.jsx`, or any non-Electron
  surface.
- No automatic deletion/pruning of GitHub releases.

## Decisions

### 1. Query `/repos/nexoral/AxioDB/releases?per_page=10` instead of `/releases/latest`

`/releases/latest` returns only the single release GitHub marks as latest,
which can lag behind when an older tag is published or re-saved later (as seen
with `axiodb-v29.60.9` appearing above `axiodb-v29.60.10`). Querying
`/releases?per_page=10` with `Accept: application/vnd.github+json` returns all
recent published releases (covering present and `-1` plus headroom), allowing
local semantic version comparison to always pick the true highest version.

### 2. Filter strictly to published `axiodb-v<semver>` tags

For each entry in the returned JSON array:
- Require a plain object (not null/array).
- Skip if `draft === true` or `prerelease === true`.
- Require `tag_name` to be a string starting with `axiodb-v` followed by a
  strict semver string matching the existing `SEMVER_PATTERN`.
- Keep the entry with the highest parsed `[major, minor, patch]` tuple using
  the existing `isNewerVersion()` helper.

### 3. Construct the release URL from the validated tag

Keep building the canonical release URL from the validated version:
`https://github.com/nexoral/AxioDB/releases/tag/axiodb-v${latestVersion}`.
Because the tag came directly from the published release object and passed
strict semver validation, the URL is guaranteed to stay on the official HTTPS
repository releases path without trusting arbitrary external `html_url` values.

### 4. Raise the response size cap from 64 KB to 256 KB

GitHub release JSON objects include full release notes (`body`) and asset
metadata. For 2–10 releases, 64 KB can occasionally be too tight; raising the
cap to `256 * 1024` bytes avoids false truncation while still bounding memory.

### 5. Keep timeout and once-per-launch caching unchanged

Keep `UPDATE_CHECK_TIMEOUT_MS = 5000` and the existing `updateCheckPromise`
singleton in `getControlUpdateCheck()` so every window in one app launch shares
the single API request and its result.

## Risks / Trade-offs

- [Unauthenticated GitHub API rate limit (60 req/hr/IP)] → Handled silently by
  the existing non-2xx rejection path; the check runs only once per launch.
- [Large release notes exceeding 256 KB with 10 releases] → Acceptable since
  the repo only retains present and `-1` releases (2 releases typically stay
  well under 30 KB); truncation fails silently without breaking the GUI.
- [Pre-release or draft tags accidentally published] → Filtered out via
  `draft !== true && prerelease !== true`.
- [No `electron` version divergence vs repo tag] → Release tags follow
  `axiodb-v<version>`, matching the repo's 15-target version sync.
