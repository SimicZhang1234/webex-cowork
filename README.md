# Webex Cowork

`Webex Cowork` is a local Electron AI agent with a Claude Cowork style layout:

- left thread list with `New Thread`
- center message area with its own scrollbar and inline runtime state
- right panel for connection settings and tool activity, with `Soul Edit` opened in a popup
- local JSON persistence with no thread limit

## Current toolchain

The app now supports a multi-step local agent workflow instead of only two tools.

- `list_files`
- `search_files`
- `read_file`
- `write_file`
- `apply_patch`
- `exec_command`
- `browser_open`
- `browser_snapshot`
- `browser_click`
- `browser_type`
- `browser_press`
- `browser_wait_for`
- `browser_eval`
- `browser_close`

This is enough for:

- coding and patching files
- reading logs and debugging crashes
- git and GitHub CLI workflows through `exec_command`
- opening folders or local apps
- browser automation for dashboards such as Grafana-style pages

## Built-in local skills

The agent prompt ships with a default skill catalog for:

- coding
- debugging
- git and GitHub
- browser operation
- ops and logs

The `Soul` and `Steer` fields still layer on top of those defaults.

## Run

One-click startup:

```cmd
run-webex-cowork.cmd
```

PowerShell startup:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-webex-cowork.ps1
```

Fake provider startup for UI-only testing:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-webex-cowork.ps1 -Fake
```

The startup script:

- auto-generates the app icon if missing
- keeps token entry in the UI and stores it in local JSON after first run
- probes the local `127.0.0.1:7890` proxy before enabling it

## First-time setup

The app supports first-run token entry in the UI:

- OpenAI API key
- proxy URL
- model name

These values are saved in local JSON storage and reused on the next launch.

## Keyboard behavior

- `Enter`: send message
- `Shift+Enter`: insert newline
- `Esc`: cancel the active run or close thread title editing

## Browser automation

Browser tools use a persistent Chrome or Chromium session.

- Default preference: local Chrome channel if available
- Fallback: Chromium engine
- Session profile: stored under the app data directory

This lets the agent keep browser state across steps, which is important for dashboard work.

There is also a fallback architecture note in [docs/browser-extension-plan.md](D:/workspace/webex-cowork/docs/browser-extension-plan.md) for a Chrome extension approach when direct browser automation is not enough.

## Tests

Run the full automation suite:

```powershell
$env:Path='C:\Program Files\nodejs;' + $env:Path
& 'C:\Program Files\nodejs\npm.cmd' test
```

Test coverage currently includes:

- 50 capability tests for the original shell/file workflow
- packaging and launcher configuration tests
- browser toolchain tests against a mock Grafana-style dashboard
- branded loading and splash readiness tests
- Electron UI tests for:
  - first-run token input
  - markdown rendering
  - rename and persistence
  - inline approval
  - cancel with `Esc`
  - open folder
  - virtualization for thousands of threads

## Build and distribution

Generate the app icon:

```powershell
& 'C:\Program Files\nodejs\npm.cmd' run generate:icon
```

Build Windows MSI locally:

```powershell
build-webex-cowork.cmd
```

Or:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-webex-cowork.ps1 -Target win
```

The verified Windows artifact path is:

`dist\Webex-Cowork-0.1.0-x64.msi`

The packaged app installs a small native launcher as the public entry point:

- `Webex Cowork.exe`: launcher and splash entry
- `Webex Cowork Core.exe`: the Electron runtime executable

Build macOS DMG on a Mac:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\build-webex-cowork.ps1 -Target mac
```

The repo also includes a GitHub Actions workflow that builds:

- Windows MSI on `windows-latest`
- macOS DMG on `macos-latest`

Workflow file:
[.github/workflows/build-release.yml](D:/workspace/webex-cowork/.github/workflows/build-release.yml)

## Environment

- `OPENAI_API_KEY`: real model access
- `WEBEX_COWORK_PROVIDER=fake`: deterministic provider for UI tests
- `WEBEX_COWORK_MODEL`: defaults to `gpt-5.4`
- `WEBEX_COWORK_PROXY_URL`: optional proxy for OpenAI requests
- `WEBEX_COWORK_DATA_DIR`: override local state storage
- `WEBEX_COWORK_BROWSER_HEADLESS=1`: run browser tools headlessly
