---
name: codex-cockpit
description: Use on Codex when the user wants the native statusline cockpit, workflow progress, pending-question counts, or to select the plan displayed in the footer
---

# Codex statusline cockpit

The cockpit is a native MCP statusline provider. It renders directly in Codex's
terminal footer and refreshes automatically. There is no Markdown cockpit or
file-sidebar fallback. Resolve the plugin root from this skill's location.

1. Use the installed plugin's bundled `dagents-statusline` MCP server. Its provider
   is named **dagents cockpit**. If it is missing, check that the installed plugin
   includes `.codex-plugin/mcp.json` and start a new conversation after updating.
   For source development, the reference gives an explicit manual registration.
2. On CLI 0.175, enable **Custom status line** in `/experimental`, restart the TUI,
   then use `/statusline` → **Choose a status line provider** → **dagents cockpit**.
   These are client controls; do not claim to have selected the provider through
   a shell command. Newer versions may enable custom providers by default.
3. When the user or conversation identifies the plan, run
   `bash <plugin-root>/scripts/codex-statusline --select-plan FILE` in its checkout.
   Quote FILE as one argument. This binds the plan to `CODEX_THREAD_ID` (or
   `CODEX_SESSION_ID`). If native identity is unavailable, use `--thread ID` only
   with a verified displayed-thread ID. Never guess a plan or thread.
4. To remove a plan binding, run `--clear-plan` in that checkout and thread.
   `--json [--plan FILE]` inspects workflow data without changing the selection.
   Normal footer reads never write files or resolve questions. Do not invoke
   the no-argument server from a foreground shell; it waits for MCP requests.
5. Keep full question text and review details in the conversation when asked.
   The footer reports counts and states; it has no answer or approval controls.

Use the plugin the user invoked. Do not enable both workflow plugins merely to
show both providers. Selection and layout belong to the Codex client. Only claim
activation after client-side confirmation or a captured footer. A protocol test
proves the provider response, not native rendering.

The provider must run where it can read the displayed workspace. On a remote
or cloud host without those files it shows Workflow unavailable; do not fall
back to the provider's launch directory or create a Markdown view.

See [the cockpit reference](../../reference/codex-cockpit.md) for installation,
display fields, limits and validation.
