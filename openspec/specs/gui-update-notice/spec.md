# gui-update-notice Specification

## Purpose

The GUI update notice capability helps AxioDB Control users discover a newer
desktop release and open its official GitHub release page without interrupting
normal database management.

## Requirements

### Requirement: Check for updates once at startup

AxioDB Control SHALL perform one non-blocking update check during each
application launch using the latest `electron/package.json` from the AxioDB
`main` branch.

#### Scenario: Application starts with network access

- **WHEN** AxioDB Control finishes starting
- **THEN** it requests the remote Electron package metadata once and continues
  rendering the GUI without waiting for the request to complete

#### Scenario: Application remains open

- **WHEN** the user keeps AxioDB Control open after the startup check
- **THEN** the application does not start a periodic timer or repeat the check

### Requirement: Detect a newer GUI version

The GUI SHALL compare the remote package version with the running AxioDB
Control version using semantic version ordering.

#### Scenario: Remote version is newer

- **WHEN** the remote version is greater than the running version
- **THEN** the GUI marks an update as available and exposes the update action

#### Scenario: Remote version is equal or older

- **WHEN** the remote version is equal to or less than the running version
- **THEN** the GUI does not expose an update action

### Requirement: Open the matching release

The update action SHALL open the official GitHub release URL whose tag is
`axiodb-v<remote-version>` in the user’s default browser.

#### Scenario: User selects the update action

- **WHEN** an update is available and the user clicks the update button
- **THEN** AxioDB Control opens
  `https://github.com/nexoral/AxioDB/releases/tag/axiodb-v<remote-version>`

### Requirement: Handle unavailable update metadata safely

The GUI SHALL treat network failures, malformed responses, and invalid version
values as an unavailable update without blocking or disrupting the GUI.

#### Scenario: GitHub cannot be reached

- **WHEN** the metadata request fails or times out
- **THEN** the GUI continues normally and does not show the update action

#### Scenario: Metadata has no valid version

- **WHEN** the response cannot be parsed as package metadata with a valid
  version
- **THEN** the GUI continues normally and does not show the update action

### Requirement: Present the update action clearly

When an update is available, AxioDB Control SHALL present an accessible action
in the title bar using the application’s professional Apple-like visual style.

#### Scenario: Update becomes available

- **WHEN** the startup check detects a newer version
- **THEN** an update button appears in the title bar beside the application and
  connection context, with a clear label, visible keyboard focus, and an
  accessible name

#### Scenario: User points to or presses the update button

- **WHEN** the user hovers over or activates the update button
- **THEN** it provides a subtle color, elevation, and press response without
  shifting the surrounding layout

#### Scenario: Reduced motion is preferred

- **WHEN** the operating system or user prefers reduced motion
- **THEN** the update button avoids entrance and interaction motion while
  retaining its visual state and accessibility
