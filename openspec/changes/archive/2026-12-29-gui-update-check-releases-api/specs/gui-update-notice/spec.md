# Spec Delta

## MODIFIED Requirements

### Requirement: Check for updates once at startup

AxioDB Control SHALL perform one non-blocking update check per application
launch using the AxioDB GitHub Releases API
(`https://api.github.com/repos/nexoral/AxioDB/releases?per_page=10`), and
SHALL reuse that first check's result across any subsequent windows opened in
the same launch.

#### Scenario: Application starts with network access

- **WHEN** AxioDB Control finishes starting
- **THEN** it requests the published GitHub releases list once and continues
  rendering the GUI without waiting for the request to complete

#### Scenario: Application remains open

- **WHEN** the user keeps AxioDB Control open or closes and reopens a window on
  macOS during the same application launch
- **THEN** the application does not start a periodic timer or issue another
  GitHub Releases API request

### Requirement: Detect a newer GUI version

The GUI SHALL filter the returned GitHub releases to published releases
(excluding drafts and prereleases) whose `tag_name` matches `axiodb-v<semver>`,
select the highest version using semantic version ordering, and compare it with
the running AxioDB Control version.

#### Scenario: Remote version is newer

- **WHEN** at least one published non-draft, non-prerelease `axiodb-v<semver>`
  release has a semantic version greater than the running version
- **THEN** the GUI marks an update as available for the highest such version
  and exposes the update action

#### Scenario: Remote version is equal or older

- **WHEN** all published releases have a version equal to or less than the
  running version, or only drafts/prereleases are newer
- **THEN** the GUI does not expose an update action

#### Scenario: Newer release is listed below an older release

- **WHEN** the Releases API returns an older release (for example
  `axiodb-v29.60.9`) before a newer release (for example `axiodb-v29.60.10`)
- **THEN** the GUI compares semantic versions across all eligible releases and
  selects `29.60.10`

### Requirement: Handle unavailable update metadata safely

The GUI SHALL treat network failures, timeouts, HTTP errors (including GitHub
rate limits), malformed JSON, empty release lists, and releases without valid
`axiodb-v<semver>` tags as an unavailable update without blocking or disrupting
the GUI.

#### Scenario: GitHub cannot be reached

- **WHEN** the API request fails, times out, or returns a non-2xx status code
  such as HTTP 403 or 429
- **THEN** the GUI continues normally and does not show the update action

#### Scenario: Metadata has no valid version

- **WHEN** the response is not an array, is empty, or contains only drafts,
  prereleases, or tags that do not match `axiodb-v<semver>`
- **THEN** the GUI continues normally and does not show the update action
