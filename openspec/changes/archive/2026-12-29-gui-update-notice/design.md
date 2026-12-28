# Design

## Context

AxioDB Control already exposes the running Electron version and a validated
`shell:openExternal` IPC method through the preload bridge. The renderer starts
from `App.jsx`, while the Electron main process owns native network and shell
operations. The update metadata is hosted by GitHub, and the browser-facing
`blob` URL is HTML, so the implementation needs the equivalent raw JSON URL.

## Goals / Non-Goals

**Goals:**

- Keep the check limited to AxioDB Control startup.
- Keep network work outside the renderer’s normal server connection flow.
- Validate the remote package shape and version before displaying an action.
- Use the title bar so the update action is reachable from every GUI screen.
- Use a professional Apple-like button treatment with restrained motion and
  reduced-motion support.
- Open the official release page through the existing safe external-link path.

**Non-Goals:**

- No automatic download, installation, restart, or updater framework.
- No server, CLI, MCP, Docker, or Document site update checks.
- No periodic polling, release caching, telemetry, or update history.
- No change to the application’s version source or release packaging.

## Decisions

### 1. Check metadata in the Electron main process

Add a dedicated IPC operation that fetches the fixed raw GitHub package URL,
validates the JSON object and version, compares it with `app.getVersion()`, and
returns either update details or an unavailable result. This keeps external
network access out of React components and avoids the renderer CSP/server API
boundary. Reusing the generic server request path was considered, but it can
mix update traffic with database cookies and connection behavior.

### 2. Use the raw GitHub URL for machine-readable metadata

Fetch `https://raw.githubusercontent.com/nexoral/AxioDB/main/electron/package.json`
because the requested GitHub `blob` URL returns an HTML page. Build the release
URL from the validated version using the repository’s `axiodb-v<version>` tag
format.

### 3. Compare normalized semantic versions

Use a small local parser for numeric major, minor, and patch components and
reject malformed values. This avoids adding a dependency for one comparison and
prevents lexical comparisons such as `29.10.0` being treated as older than
`29.9.0`.

### 4. Render the action in the title bar

Keep update state in the top-level app shell and pass the available update to
`Titlebar`, where a compact, accessible button can sit beside the application
identity and connection status and open the generated release URL. Use the
existing design tokens with a blue accent, soft border, rounded shape, clear
label, tooltip, focus ring, and an icon that remains understandable without
color. The button is absent when the check fails or no newer version exists.

### 5. Animate without distracting from the workspace

Animate the button’s appearance with a short fade and small rise when an update
is first detected. Use a restrained hover emphasis and pressed scale response,
without moving neighboring title-bar content. Honor the existing reduced-motion
setting so users who prefer reduced motion receive state changes without
entrance or interaction animation.

### 6. Make failures non-fatal

Use a short request timeout and catch all expected network, parsing, and version
errors. Return an unavailable result and leave the existing loading, connection,
and database flows untouched.

## Risks / Trade-offs

- [GitHub availability] → Hide the action and continue normally on timeout or
  service failure.
- [Untrusted remote metadata] → Accept only a valid package object and strict
  semantic version; construct the release URL from that validated value and use
  the existing HTTPS-only external-link guard.
- [Remote `main` changes before a release exists] → The button opens the official
  tag URL and does not claim that a download succeeded.
- [Startup request overhead] → Run exactly once, asynchronously, with a short
  timeout and no retry loop.

## Migration Plan

1. Add the main-process update check and preload bridge method.
2. Add the renderer startup state and title-bar action.
3. Build the renderer and main process, then verify the no-update, newer-version,
   malformed-response, and network-failure paths.
4. Roll back by removing the update IPC and title-bar state; no persisted data or
   database migration is involved.
