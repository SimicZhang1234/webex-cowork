# Browser Extension Fallback Plan

If direct Playwright-based browser automation is not enough for a real Grafana or enterprise dashboard setup, the next practical upgrade is a Chrome extension bridge.

## Why use an extension

- reuse the user's already-authenticated Chrome session
- access tabs that were not launched by the agent
- interact with complex SPAs from inside the page context
- expose page state without relying on screenshots

## Minimal architecture

1. Chrome extension content script
2. background service worker
3. local WebSocket or native messaging bridge to `Webex Cowork`
4. agent tools that call the bridge instead of Playwright for selected pages

## Suggested tool surface

- `extension_list_tabs`
- `extension_attach_tab`
- `extension_snapshot_dom`
- `extension_click`
- `extension_type`
- `extension_eval`
- `extension_observe_network`

## Grafana-specific value

This approach is especially useful when:

- the dashboard requires SSO in an existing browser profile
- the agent must update panels already open in a live operator tab
- the page uses heavy client-side state that is easier to inspect in-page than through a fresh automation context

## Recommended rollout

1. Keep the existing Playwright browser tools as the default path.
2. Add an extension bridge only for authenticated or already-open Chrome tabs.
3. Route Grafana-like domains to the extension path when the user enables it.
4. Reuse the same tool names in the agent layer so the model prompt does not need a separate mental model.
