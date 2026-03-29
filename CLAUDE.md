# Webex Cowork Agent Notes

This file is for future AI agents working in this repository. It captures the project layout, runtime conventions, where to look for logs, and the fastest way to verify changes safely.

## What This Project Is

`Webex Cowork` is a local Electron desktop AI cowork app inspired by Claude/Codex style agent workflows.

Core product shape:
- left thread list with `New Thread`
- center chat/message area with markdown rendering and inline runtime state
- bottom composer with compact `Effort` and `Timeout`
- minimal header menu with `Settings`, `Sign out`, and `Quit`
- first-run setup flow for API key, proxy, and model
- local JSON persistence instead of a database
- no persistent product name label in the left sidebar

## Key Runtime Paths

User data root:
- Dev default: `D:\workspace\webex-cowork\user-data`
- Test override: `WEBEX_COWORK_DATA_DIR`
- Packaged default: Electron `app.getPath('userData')`

Important persisted files:
- `settings.json`: app-level API key, proxy URL, model
- `policies.json`: global auto-allow command rules
- `threads/<thread-id>.json`: each thread, messages, runtime state, soul, per-thread rules
- `browser-profile/`: persistent Playwright browser profile
- `cowork.log`: main application log file

## Logging

Primary log file:
- `cowork.log` in the active data directory

Log format:
- `ISO_TIMESTAMP [LEVEL] [PREFIX] message {optional meta}`

Current important prefixes:
- `[MAIN]`: Electron lifecycle, app startup, window creation
- `[WINDOW]`: splash/main window lifecycle and load issues
- `[IPC]`: important renderer-to-main actions such as send, sign out, quit, approval
- `[AGENT]`: run lifecycle, provider creation, model responses, failures
- `[TOOL]`: tool dispatch, approval, command execution, tool completion/failure
- `[RENDERER]`: renderer-side console/error forwarding
- `[PROCESS]`: uncaught exceptions and unhandled promise rejections
- `[CONSOLE]`: main-process console interception

Where logging is wired:
- `src/logger.js`
- `main.js`
- `src/agent-service.js`
- `src/tool-runner.js`
- `preload.js`

Important behavior:
- `Sign out` clears local app/session state but does not intentionally manage `cowork.log`
- use the current data directory from `app:getInfo` or startup config when locating the active log file

## Top-Level Code Structure

Main process and app shell:
- `main.js`: Electron app boot, BrowserWindows, IPC handlers, logger setup, sign out / quit, splash logic
- `preload.js`: safe renderer bridge and renderer error forwarding

Renderer:
- `renderer/index.html`: main layout
- `renderer/app.js`: client state, rendering, runtime cards, settings, approvals, steer, thread list virtualization
- `renderer/app.css`: full app styling
- `renderer/splash.html`: in-app splash for non-packaged or non-Windows cases
- `renderer/bridge-w.svg`: app icon source asset

UI conventions worth preserving:
- the left sidebar stays visually minimal and does not show a permanent `Webex Cowork` title
- the composer does not show a persistent keyboard-hint line
- sidebar thread titles are single-line and truncate with ellipsis when long

Core backend logic:
- `src/file-store.js`: JSON persistence, threads, settings, runtime state, local reset
- `src/agent-service.js`: run loop, steer behavior, provider calls, tool chaining, runtime updates
- `src/tool-runner.js`: built-in local tools
- `src/browser-session.js`: persistent Playwright browser context and browser tools
- `src/skill-catalog.js`: default skill instructions injected into the model prompt
- `src/proxy-utils.js`: local proxy detection helpers used for OpenAI connectivity fallback
- `src/utils.js`: utility helpers
- `src/logger.js`: file logger for `cowork.log`

Providers:
- `src/providers/openai-provider.js`: real OpenAI Responses API provider
- `src/providers/fake-provider.js`: deterministic test provider used by UI automation
- `src/providers/error-provider.js`: intentional failure provider for network/error UI tests

Packaging / launcher:
- `launcher/WebexCoworkLauncher.cs`: Windows native launcher with splash
- `scripts/build-launcher.js`: compile launcher
- `scripts/install-launcher.js`: swap launcher into packaged output
- `scripts/after-pack.js`: post-pack integration
- `build/icon.png`: packaged app icon

Docs:
- `README.md`: user-facing overview and run/build notes
- `docs/browser-extension-plan.md`: fallback browser-extension plan when direct browser control is not enough

## Tooling Model

The app intentionally uses a compact local toolchain.

Defined in `src/tool-runner.js`:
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

Notes:
- `exec_command` always goes through approval unless a matching auto-allow rule exists
- high-risk commands never become auto-allow rules
- browser tools use a persistent Playwright profile under `browser-profile/`

## Thread / Run Model

Each thread JSON record stores:
- metadata: `id`, `title`, timestamps
- `status`
- `lastResponseId`
- `soul`
- `steer` and `steerMessageId`
- per-thread `settings`
- `runtime`
- `messages`
- `activity`
- `autoApproveRules`

Runtime state is surfaced inline in the message area. When debugging a stuck run, inspect both:
- the thread JSON in `threads/<thread-id>.json`
- `cowork.log`

## First Places To Look For Common Problems

If startup/setup is broken:
- `main.js`
- `preload.js`
- `renderer/app.js`
- `cowork.log` lines with `[MAIN]`, `[WINDOW]`, `[RENDERER]`

If a run gets stuck or steer behaves oddly:
- `src/agent-service.js`
- `renderer/app.js`
- `cowork.log` lines with `[AGENT]`

If approvals or shell commands misbehave:
- `src/tool-runner.js`
- `src/file-store.js`
- `cowork.log` lines with `[IPC]` and `[TOOL]`

If browser automation breaks:
- `src/browser-session.js`
- `src/tool-runner.js`
- `docs/browser-extension-plan.md`

If packaging/launcher breaks:
- `scripts/build-launcher.js`
- `scripts/install-launcher.js`
- `scripts/after-pack.js`
- `launcher/WebexCoworkLauncher.cs`
- `tests/package.spec.js`

## Test Suite

Main test files:
- `tests/e2e.spec.js`: Electron UI tests
- `tests/capabilities.spec.js`: 50 capability/tool tests
- `tests/toolchain.spec.js`: coding/browser toolchain tests
- `tests/package.spec.js`: build/launcher/docs/package conventions
- `tests/live-openai-smoke.js`: real OpenAI smoke test

Useful commands:

```powershell
$env:Path='C:\Program Files\nodejs;' + $env:Path
& 'C:\Program Files\nodejs\npm.cmd' run test:ui
```

```powershell
$env:Path='C:\Program Files\nodejs;' + $env:Path
& 'C:\Program Files\nodejs\npm.cmd' test
```

```powershell
$env:Path='C:\Program Files\nodejs;' + $env:Path
& 'C:\Program Files\nodejs\npm.cmd' run test:live
```

## Packaging

Common entrypoints:
- `run-webex-cowork.cmd`
- `start-webex-cowork.ps1`
- `build-webex-cowork.cmd`
- `build-webex-cowork.ps1`

Build outputs:
- Windows portable EXE: `dist/Webex-Cowork-<version>-x64.exe`
- Windows MSI: `dist/Webex-Cowork-<version>-x64.msi`
- macOS DMG: built on macOS through `npm run dist:mac`

Packaged Windows app shape:
- `Webex Cowork.exe`: launcher entry
- `Webex Cowork Core.exe`: Electron executable

## Environment Variables

Useful environment variables:
- `WEBEX_COWORK_PROVIDER`
- `OPENAI_API_KEY`
- `WEBEX_COWORK_OPENAI_API_KEY`
- `WEBEX_COWORK_MODEL`
- `WEBEX_COWORK_PROXY_URL`
- `WEBEX_COWORK_BASE_URL`
- `WEBEX_COWORK_DATA_DIR`
- `WEBEX_COWORK_BROWSER_HEADLESS`
- `WEBEX_COWORK_OPENAI_TIMEOUT_MS`

Common local testing mode:
- set `WEBEX_COWORK_PROVIDER=fake`

OpenAI proxy behavior:
- explicit proxy order is saved setting, then `WEBEX_COWORK_PROXY_URL`, then standard `HTTP_PROXY` / `HTTPS_PROXY`
- if none is configured, the app probes common local proxy ports and can auto-use `127.0.0.1:7890` or `127.0.0.1:7897`
- if OpenAI requests fail on a machine in China or a restricted network, check both `settings.json` and `cowork.log`

## Working Style For Future Agents

When changing behavior:
- keep the app local-first and complexity-controlled
- prefer targeted edits over broad refactors
- preserve the minimal menu and main-thread UX
- keep approval behavior explicit and safe
- update tests when behavior changes

Before handing off:
- run at least the affected test slice
- prefer full `npm test` when changes touch runtime, UI, or packaging conventions
- if debugging a regression, mention the exact `cowork.log` path you inspected
