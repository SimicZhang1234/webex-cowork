# Webex Cowork Agent Notes

This document is the handoff guide for future AI agents working on `Webex Cowork`.

Goal:
- help a new agent understand the product quickly
- preserve the current UX direction instead of accidentally regressing it
- point directly to the files that matter for each kind of change
- explain runtime, storage, proxy, logging, packaging, and test expectations

## Product Summary

`Webex Cowork` is a local-first Electron desktop AI cowork agent inspired by Claude/Codex style workflows.

Current product goals:
- keep the architecture simple enough for one developer to control
- prefer local JSON persistence over a database
- provide a minimal but useful toolchain for coding, debugging, shell work, and browser automation
- keep the UI calm and compact rather than adding a large control surface
- make risky local actions explicit through inline approval

Current provider model:
- default real provider: OpenAI `gpt-5.4` through the Responses API
- deterministic UI test provider: `fake`
- failure simulation provider: `broken`

## Current UX Requirements And Invariants

These are important and should not be casually changed.

### Layout

- Left sidebar:
  - no permanent `Webex Cowork` brand text at the top
  - only the `New Thread` button plus the thread list
  - thread rows are virtualized for large counts
  - thread title text is single-line and truncates with ellipsis

- Main center column:
  - top thread banner with:
    - thread title
    - rename icon
    - small state pill
    - lightweight state summary text
  - center message list has its own scrollbar
  - composer stays pinned at the bottom

- Right panel:
  - intentionally minimal
  - currently only the activity panel is visible
  - Soul and local session controls are in the settings modal, not permanently shown in the main layout

### Runtime / Thinking UI

- Runtime state should appear in only two places:
  - top thread banner summary
  - inline runtime card inside the message area

- Do not reintroduce extra duplicated status surfaces.
  - no extra run-state block above the thread
  - no persistent run hint in the composer
  - no extra side-panel runtime duplicate

- The inline runtime card is the primary detailed status surface.
  - it shows the animated live line
  - inline approval buttons
  - current command/tool info
  - lightweight substeps / temporary output

### Composer

- Input placeholder is intentionally short: `Ask`
- There is no persistent keyboard hint line such as `Enter sends...`
- `Effort` and `Timeout` controls are intentionally compact
- When a thread is idle, the button says `Send`
- When a thread is running, the button switches to `Steer`

### Steer Semantics

This is easy to break, so preserve it carefully.

- There is no separate steer text box
- A new message becomes steer only when the previous run is still active
- If the model is still in a model-thinking step, steer can interrupt and restart the request
- If a tool is already running, steer is queued for the next model step
- The steer message is stored as a user message with `isSteer: true`

### Setup / Session UX

- First-time use is a setup/login-style overlay
- The user must save a local API key before entering the normal app flow
- The setup overlay should still appear even if an environment API key exists but no local key is saved
- `Sign out` should clear local session state and return to setup
- `Quit` should exit the app

## High-Level Architecture

The app is intentionally split into a small number of local modules.

### Main Process

File:
- `main.js`

Responsibilities:
- Electron boot and single-instance lock
- create splash and main windows
- configure `userData`
- create the logger and route renderer logs back into `cowork.log`
- create `FileStore`
- create `AgentService`
- own IPC handlers
- own approval request lifecycle
- own sign-out / quit behavior

Important details:
- packaged Windows builds use the native launcher splash and avoid a second Electron splash window
- `app:getInfo` is async because it includes proxy auto-detection
- sign-out clears persisted local state through `FileStore.resetLocalState()`

### Preload

File:
- `preload.js`

Responsibilities:
- expose the safe `window.webexCowork` bridge
- forward renderer errors and unhandled promise rejections back to main logging

### Renderer

Files:
- `renderer/index.html`
- `renderer/app.js`
- `renderer/app.css`
- `renderer/splash.html`
- `renderer/bridge-w.svg`

Responsibilities:
- layout and UI structure
- app state in the renderer
- rendering threads/messages/runtime/activity
- thread list virtualization
- inline approvals
- settings modal
- setup overlay
- composer behavior
- runtime animations

Important renderer details:
- message list auto-scrolls during runtime updates
- runtime line animation is driven in the renderer
- long drafts auto-resize the textarea
- `Enter` sends, `Shift+Enter` inserts newline, `Esc` cancels an active run or closes rename/edit surfaces

### Persistence Layer

File:
- `src/file-store.js`

Responsibilities:
- create/read/update thread JSON files
- app settings persistence
- global auto-allow rules persistence
- thread runtime state persistence
- sign-out local reset

### Agent Loop

File:
- `src/agent-service.js`

Responsibilities:
- build model instructions
- pick provider
- manage one active run per thread
- steer behavior
- handle cancellation
- call tools
- maintain runtime state
- emit activities
- append assistant results

Important loop behavior:
- uses `previous_response_id` conversation continuation with the OpenAI Responses API
- `parallel_tool_calls` is intentionally disabled
- each run loops through at most a small bounded number of model/tool turns
- tool output is passed back as `function_call_output`

### Tool Layer

File:
- `src/tool-runner.js`

Responsibilities:
- validate and execute local tools
- approval gating for `exec_command`
- runtime updates during tool execution
- shell stdout/stderr streaming into runtime state
- browser tool wrappers

### Browser Layer

File:
- `src/browser-session.js`

Responsibilities:
- persistent Playwright browser context
- try local Chrome channel first, fall back to Chromium
- keep one active page per thread

### Providers

Files:
- `src/providers/openai-provider.js`
- `src/providers/fake-provider.js`
- `src/providers/error-provider.js`

Responsibilities:
- real OpenAI Responses API integration
- deterministic fake responses for automation
- intentional failure path for error UI testing

### Logging

File:
- `src/logger.js`

Responsibilities:
- file logging to `cowork.log`
- console capture
- process-level crash/rejection logging
- renderer message logging

### Utility / Support Files

Files:
- `src/utils.js`
- `src/proxy-utils.js`
- `src/skill-catalog.js`

Responsibilities:
- general helpers
- local proxy detection
- default skill instructions appended to the model prompt

## Storage Model

### Data Directory

User data root:
- dev default: `D:\workspace\webex-cowork\user-data`
- test override: `WEBEX_COWORK_DATA_DIR`
- packaged default: Electron `app.getPath('userData')`

### Important Persisted Files

- `settings.json`
  - app-level API key
  - proxy URL
  - model

- `policies.json`
  - global command auto-allow rules

- `threads/<thread-id>.json`
  - thread title
  - messages
  - soul
  - runtime
  - per-thread settings
  - activity
  - per-thread auto-allow rules

- `browser-profile/`
  - Playwright persistent browser session data

- `cowork.log`
  - application log file

### Thread Schema Summary

Each thread currently includes:
- `id`
- `title`
- `createdAt`
- `updatedAt`
- `status`
- `lastError`
- `lastResponseId`
- `soul`
- `steer`
- `steerMessageId`
- `settings`
- `runtime`
- `messages`
- `activity`
- `autoApproveRules`

### Default App Settings

Current defaults:
- `model = gpt-5.4`
- `reasoningEffort = medium`
- `commandTimeoutMs = 45000`

Current timeout presets in the UI:
- `short = 15000`
- `normal = 45000`
- `long = 120000`

## Model / Prompting Behavior

The model prompt is assembled in `src/agent-service.js`.

Important prompt rules already in code:
- prefer `list_files`, `search_files`, `read_file` before broad shell use
- prefer `write_file` / `apply_patch` for file edits instead of shell rewriting
- use browser tools for dashboards and websites
- show one short visible progress line before tool calls
- do not run destructive commands
- be concise and practical

The current prompt also injects:
- default skill catalog text from `src/skill-catalog.js`
- current Soul name/instructions
- allowed roots
- blocked command fragments

## Tooling Model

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

### Tool Safety Rules

Important current behavior:
- `exec_command` is approval-gated by default
- matching thread/global rules can auto-allow non-dangerous commands
- dangerous commands never become auto-allow rules
- soul blocked command fragments are enforced before execution
- `cwd` must stay within allowed roots

Current dangerous fragments include items like:
- `rm`
- `del`
- `Remove-Item`
- `Move-Item`
- `shutdown`
- `Restart-Computer`
- `git push`
- download/execution style fragments such as `curl` and `invoke-webrequest`

### Browser Notes

Current browser expectations:
- supports opening a browser page, reading it, clicking, typing, pressing keys, waiting, and evaluating script
- used for dashboard-style workflows such as Grafana
- if direct browser control becomes insufficient, the fallback plan is documented in:
  - `docs/browser-extension-plan.md`

## Approval Flow

Approval is owned by main-process state in `main.js`.

Flow:
1. tool runner requests approval for `exec_command`
2. main process broadcasts an approval event to the renderer
3. renderer shows inline approval buttons inside the runtime message card
4. user resolves approval
5. main process resumes the pending command promise

Approval UI currently supports:
- deny
- allow once
- auto allow for thread
- auto allow global

## Runtime State Model

Runtime state is persisted per thread.

Current runtime fields:
- `phase`
- `summary`
- `modelStep`
- `toolName`
- `commandLine`
- `progressText`
- `detailLines`
- `startedAt`
- `canCancel`
- `approvalRequest`

Phases used in practice include:
- `idle`
- `thinking`
- `awaiting_approval`
- `executing`
- `error`

Important UI rule:
- keep runtime duplication low
- top banner = lightweight summary
- message runtime card = detailed live view

## Logging

Primary log file:
- `cowork.log` in the active data directory

Current log line format:
- `ISO_TIMESTAMP [LEVEL] [PREFIX] message {optional meta}`

Important prefixes:
- `[MAIN]`
- `[WINDOW]`
- `[IPC]`
- `[AGENT]`
- `[TOOL]`
- `[RENDERER]`
- `[PROCESS]`
- `[CONSOLE]`

Where logging is wired:
- `src/logger.js`
- `main.js`
- `src/agent-service.js`
- `src/tool-runner.js`
- `preload.js`

Important behavior:
- sign-out clears local app/session state but does not intentionally delete `cowork.log`
- when debugging a user report, always inspect both:
  - the relevant thread JSON
  - the active `cowork.log`

## Proxy And Networking

This area matters for real-user reliability.

Current behavior:
- app settings proxy wins first
- then `WEBEX_COWORK_PROXY_URL`
- then standard `HTTP_PROXY` / `HTTPS_PROXY`
- if none is configured, the app auto-probes common local proxy ports

Current local auto-detection targets:
- `http://127.0.0.1:7890`
- `http://127.0.0.1:7897`

Code:
- `src/proxy-utils.js`
- `main.js`
- `src/agent-service.js`

Important real-world observation:
- some environments can reach a local proxy but cannot directly reach `api.openai.com:443`
- the app now tries to handle this automatically

When debugging OpenAI issues:
1. check `settings.json`
2. check `cowork.log`
3. check whether local proxy ports are open
4. run the live smoke test if needed

## Current UI Structure

### Sidebar

- file basis: `renderer/index.html`, `renderer/app.css`, `renderer/app.js`
- contains only:
  - `New Thread`
  - virtualized thread list

Important styling requirements:
- no permanent brand title at the top
- long thread names ellipsize
- thread rows stay compact enough for large histories

### Main Header

- thread title
- rename icon and edit controls
- light state pill
- light thread summary
- overflow menu with:
  - `Settings`
  - `Sign out`
  - `Quit`

### Message Area

- markdown-rendered user/assistant messages
- inline runtime card
- inline approval controls
- auto-scroll while the active run is updating

### Composer

- placeholder is short
- no static keyboard hint line
- compact effort / timeout controls
- `Send` changes to `Steer` while a run is active

### Settings Modal

Contains:
- connection/session settings
  - API key
  - proxy URL
  - model
- Soul fields
  - soul name
  - soul instructions
  - allowed roots
  - blocked command fragments

Important requirement:
- these settings are intentionally hidden behind the modal, not permanently visible

## Current Behavior Worth Preserving

- first user message auto-names a new thread
- thread rename is lightweight and inline
- thousands of threads should still work because the list is virtualized
- sign-out should return to setup
- runtime cancellation through `Esc` should work
- folder opening through `explorer.exe` should work
- browser toolchain should be able to update a Grafana-style page in tests
- long mixed sessions should remain responsive

## Tests

Current test suite size:
- 87 passing tests at the time of this document update

Main test files:
- `tests/e2e.spec.js`
- `tests/capabilities.spec.js`
- `tests/toolchain.spec.js`
- `tests/package.spec.js`
- `tests/proxy-utils.spec.js`
- `tests/live-openai-smoke.js`

### What Each Suite Covers

`tests/e2e.spec.js`
- first-run token flow
- sign-out
- loading overlay
- minimal sidebar
- markdown rendering
- steer behavior
- inline runtime behavior
- inline approvals
- open folder
- error UI
- long session resilience
- thread virtualization
- `cowork.log` creation

`tests/capabilities.spec.js`
- 50 lower-level tool capability checks
- file reading
- shell behavior
- timeouts
- cancellations
- auto-allow rules
- safety constraints

`tests/toolchain.spec.js`
- coding and browser toolchain workflows
- mock Grafana-style browser automation

`tests/package.spec.js`
- scripts
- launcher
- packaging expectations
- `CLAUDE.md` presence and documentation guardrails

`tests/proxy-utils.spec.js`
- local proxy detection

`tests/live-openai-smoke.js`
- real OpenAI function-calling smoke path

### Useful Commands

Run UI tests:

```powershell
$env:Path='C:\Program Files\nodejs;' + $env:Path
& 'C:\Program Files\nodejs\npm.cmd' run test:ui
```

Run full suite:

```powershell
$env:Path='C:\Program Files\nodejs;' + $env:Path
& 'C:\Program Files\nodejs\npm.cmd' test
```

Run live OpenAI smoke:

```powershell
$env:Path='C:\Program Files\nodejs;' + $env:Path
& 'C:\Program Files\nodejs\npm.cmd' run test:live
```

## Packaging And Distribution

Common scripts:
- `run-webex-cowork.cmd`
- `start-webex-cowork.ps1`
- `build-webex-cowork.cmd`
- `build-webex-cowork.ps1`
- `scripts/build-launcher.js`
- `scripts/install-launcher.js`
- `scripts/after-pack.js`

Current build outputs:
- Windows portable EXE: `dist/Webex-Cowork-<version>-x64.exe`
- Windows MSI: `dist/Webex-Cowork-<version>-x64.msi`
- macOS DMG: built on macOS through `npm run dist:mac`

Packaged Windows structure:
- `Webex Cowork.exe`: native launcher entry with splash
- `Webex Cowork Core.exe`: Electron runtime executable

GitHub Actions workflow:
- `.github/workflows/build-release.yml`

## Git / Repo Notes

Current default branch:
- `main`

Current GitHub remote used in this workspace:
- `origin -> https://github.com/SimicZhang1234/webex-cowork`

Repository rule of thumb:
- do not commit `dist/`
- keep generated large packaging artifacts out of source control

## Where To Look First For Bugs

If setup or saved connection flow breaks:
- `main.js`
- `preload.js`
- `renderer/app.js`
- `src/file-store.js`

If runtime UI duplicates or regressions appear:
- `renderer/index.html`
- `renderer/app.js`
- `renderer/app.css`

If steer is wrong:
- `src/agent-service.js`
- `renderer/app.js`
- `tests/e2e.spec.js`

If approvals or shell behavior break:
- `src/tool-runner.js`
- `main.js`
- `src/file-store.js`

If proxy/OpenAI issues happen:
- `src/proxy-utils.js`
- `src/providers/openai-provider.js`
- `src/agent-service.js`
- `cowork.log`

If browser automation breaks:
- `src/browser-session.js`
- `src/tool-runner.js`
- `tests/toolchain.spec.js`

If packaging/launcher breaks:
- `launcher/WebexCoworkLauncher.cs`
- `scripts/build-launcher.js`
- `scripts/install-launcher.js`
- `scripts/after-pack.js`
- `tests/package.spec.js`

## Guidance For Future Agents

When making changes:
- preserve the current minimal UI direction
- do not reintroduce top-left branding text in the sidebar
- do not reintroduce duplicated runtime surfaces
- do not reintroduce a persistent keyboard help line in the composer
- keep effort/timeout controls compact
- keep risky local actions approval-gated
- prefer targeted edits over broad rewrites
- update tests when changing behavior
- update this file when changing significant UX or architecture

Before handing off:
- run at least the affected test slice
- prefer full `npm test` when touching runtime, UI, tools, proxy behavior, or packaging
- mention exact files changed
- if debugging a live issue, mention which `cowork.log` path you inspected
