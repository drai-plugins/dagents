# Native Codex statusline cockpit

The Codex cockpit renders directly in the terminal footer through an MCP
statusline provider. It does not generate Markdown or open a sidebar document.
Codex refreshes the resource automatically; the provider reads workflow state
without model calls, transcript scraping, or writes during refresh.

## Enable

The Codex manifest bundles `.codex-plugin/mcp.json`, which launches Node from
the plugin root. No npm dependencies are required. Update/reload the installed
plugin and start a new conversation so Codex discovers `dagents-statusline`.

On Codex CLI 0.175.0:

1. Enable **Custom status line** in `/experimental` and restart the TUI.
2. Open `/statusline`, then **Choose a status line provider**.
3. Select **dagents cockpit**.

If developing directly from a source checkout, register the provider on the
connected app-server host (replace the example with an absolute local path):

```bash
codex mcp add dagents-statusline -- node /absolute/plugin/root/scripts/lib/codex-statusline.mjs
```

Use either the bundled provider or manual registration to avoid duplicate
entries. A host must have Node and access to the displayed workspace. Registering
an MCP server or passing protocol tests does not prove the client selected it.
The provider supports the 0.175 UI contract; older or unknown client versions
receive a plain-text native footer, never a generated document.

## Select a plan

Run in the plan's execution checkout:

```bash
bash <plugin-root>/scripts/codex-statusline --select-plan docs/dagents/plans/example.md
bash <plugin-root>/scripts/codex-statusline --clear-plan
bash <plugin-root>/scripts/codex-statusline --json --plan docs/dagents/plans/example.md
```

Selection uses `CODEX_THREAD_ID`, then `CODEX_SESSION_ID`; outside a native
session, pass `--thread VERIFIED_THREAD_ID`. A small JSON binding lives in the
checkout's ignored `.dagents/statusline/` directory. It persists across provider
restarts and never changes plan or ledger files. Other threads have independent
bindings. The default is No plan selected; file timestamps never choose a plan.
`--json` inspects data without writes. No arguments (or `--stdio`) starts MCP.

## UI/UX contract

- UI-1: Two compact, wrapping footer rows identify the plugin and selected plan,
  completed-task count, latest active task state, question count and report count.
  Reports are counted, never treated as proof that review passed.
- UI-2: Native model, agent state, context usage and up to two rate-limit entries
  come only from the displayed thread's supplied snapshot. Missing values remain
  unavailable. Repository branch and changed-file count come from that workspace.
- UX-1: Waiting, blocked and review states have explicit text and themed badges;
  color is supplementary. This is a display, not an answer or approval control.
- UX-2: No selected plan, unreadable workspace, invalid selection and partial data
  have explicit states. A failed read never retains another thread's progress.
- OP-1: Refresh reads only. Explicit plan selection writes only an ignored,
  untracked JSON binding; symlink output paths are refused. Selected plans must
  belong to the current checkout or its configured document mirror.
- OP-2: Text is bounded and control characters are removed. JSON parser errors
  cannot disclose private controller data. Each workflow read runs in an isolated
  process with a 2.2-second deadline; the UI response is bounded.

Without a selected plan, question counts cover recorded handoffs and controller
runs in the displayed checkout. With a plan, records are scoped to that plan.
These are recorded workflow questions, not a count of every question in chat.
For a selected plan, both execution and durable handoff notes are read; duplicate
question text is counted once. Ledger waits clear after the next lifecycle transition. A controller's explicit
empty open-question list stays resolved. Missing, conflicting or malformed ledgers cannot
supply task status, reports or handoffs. The store resolver supports configured
mirrors. Controller tokens, responses and commands never enter the footer.

The MCP provider uses the workspace and thread ID in each `resources/read`
snapshot, not its startup directory or environment's thread. The workflow child
process resets Git/store caches between reads. Slow, unavailable or remote-only
workspaces show Workflow unavailable while native metrics remain visible.
Codex controls polling (normally one second after the previous successful read)
and error recovery; reselect a failed provider through `/statusline`.

## Verification

`node scripts/suites.mjs codex-statusline`, in the repository, exercises MCP discovery and
resource reads, native UI trees and text fallback, thread switching, restart,
refresh, selected-plan identity, optional metrics and malformed records. Native
rendering still requires a Codex TUI with the provider enabled and selected.
The Claude cockpit mod is a separate host integration.

Protocol reference: [Codex 0.175 statusline guide](https://github.com/openai/codex/blob/rust-v0.175.0/codex-rs/skills/src/assets/samples/create-statusline/SKILL.md).

Dagents has no native run controller; ledger and handoff questions remain available.
