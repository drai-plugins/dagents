## First: one workflow plugin at a time

Before anything else in a Codex session, run
`node <plugin-root>/scripts/workflow-guard.mjs --host codex --self dagents` (the
plugin root is the parent of the `skills/` directory). Exit 3 means another
workflow plugin (dforge) is enabled beside dagents: show the user its output as
it is, then stop, and use no dagents skill, command or agent until only one of
them is enabled. Any other exit: carry on.

## Subagent dispatch

The tools that skills like `subagent-driven-development` use are on in
today's Codex, with nothing to set (seen in 0.179.0). When your tool list has
no `spawn_agent`, ask your human partner to update Codex. On Codex too a plan
executes in subagent mode by default; a plan whose Execution line names
`inline` runs under `executing-plans` instead.
Which tools you get depends on the multi-agent version your model
preset selects (current presets run V2; older ones run V1). Trust your
actual tool list over any table — including this one — when they
disagree.

- **Spawning:** give children a clean context with
  `spawn_agent {fork_turns: "none"}`; the default `"all"` copies your
  entire transcript into the child. On Codex 0.145+, role files under
  `~/.codex/agents/` attach to isolated forks via `agent_type`.
  Never assume a full-history fork accepts `model` and
  `reasoning_effort` overrides: whether it does is the active spawn
  schema's call, and it may inherit yours instead. Every routed dispatch
  sets both, so use an isolated fork for it
  ([native-codex.md](../../../reference/native-codex.md)).
- **Fix rounds:** resume the implementer with `followup_task` — it
  delivers your message, triggers a turn, and transparently reloads a
  child the harness evicted. Never dispatch a fresh implementer on the
  theory that a spawned agent cannot be messaged again; on V2 it
  always can.
- **Lifecycle:** V2 has no `close_agent`. Finished children are
  evicted automatically when slots are needed; leaving them unclosed
  costs nothing. Only V1 sessions have `close_agent` — there, close
  reviewers when their review returns, and close each implementer
  after its task's review passes.
- **Model names:** never copy a model name from a skill, table, or old
  session into `spawn_agent` without checking it against your current
  spawn allowlist — V2 accepts only V2-capable presets and hard-errors
  on the rest.

## Older layout check

dagents ships no hooks for Codex, so nothing reports a repository or home that
still uses an older layout. Run `scripts/repo-audit` once at the start of a
session; if it prints an `older layout` line, use the `dagents:migrate` skill
before any other work. When the first prompt names a handoff, claim it with
`scripts/handoff claim FILE`, read its notes and resolve its open questions
before choosing the next workflow action. A held claim stops the resume.

## Waiting on children

`wait_agent` is an event subscription, not a poll: a long wait wakes
the moment a child produces mailbox activity, with the same latency as
a short one. Short-timeout polling buys nothing and costs a tool call —
and a context rebill — per poll. In measured sessions, roughly
two-thirds of all wait calls were short polls that timed out.

- While you still have local work, do not wait at all. A completed
  child's final answer is pushed into your mailbox and arrives with
  your next turn.
- When you are genuinely idle with children outstanding, wait in
  bounded stretches: `wait_agent` with `timeout_ms` 300000-600000
  (5-10 minutes). After each stretch — wake or timeout — post one
  status line, run `list_agents`, and chase any child that finished
  without reporting. Never stack polls shorter than five minutes; the
  event subscription wakes a bounded stretch just as fast as a short
  one.
- Completion mail cannot wake an idle controller (it is delivered
  without triggering a turn); covering that idle window is
  `wait_agent`'s only job. A stretch that times out with no activity
  is your cue to reconcile, not to shorten the next stretch.

## Model routing on spawns

Every `spawn_agent` you issue — including when you are yourself a
spawned child running a fan-out — sets `model` AND `reasoning_effort`
explicitly, per the Model Selection rules of the skill you are
executing. Setting `model` alone is a trap: the child's effort
silently resets to that model's default, not to yours.

Ask your human partner to add a machine-level backstop to
`~/.codex/config.toml` so any spawn that slips through still routes to
a deliberate tier instead of silently inheriting the session's most
expensive model:

```toml
[agents]
default_subagent_model = "<a mid-tier model from your spawn allowlist>"
default_subagent_reasoning_effort = "medium"
```

## Environment Detection

Skills that create worktrees or finish branches should detect their
environment with read-only git commands before proceeding:

```bash
GIT_DIR=$(cd "$(git rev-parse --git-dir)" 2>/dev/null && pwd -P)
GIT_COMMON=$(cd "$(git rev-parse --git-common-dir)" 2>/dev/null && pwd -P)
BRANCH=$(git branch --show-current)
```

- `GIT_DIR != GIT_COMMON` → already in a linked worktree (skip creation)
- `BRANCH` empty → detached HEAD (cannot branch/push/PR from sandbox)

See `using-git-worktrees` Step 0 and `finishing-a-development-branch`
Step 1 for how each skill uses these signals.

## Ending on the next-step block

dagents ships no hooks for Codex, so nothing holds a turn that ends without the
next step. Run `scripts/next-step` at every step a skill says to end on its
block, not only on an early stop: a plan finishing, a milestone audit's stop or
close, a handoff. Add `--host codex` to a `--project`, `--draft` or `--adhoc`
call, and end the message with the block it prints, verbatim.

A native thread with `CODEX_THREAD_ID` or `CODEX_SESSION_ID` can claim its
handoff and has a stable unplanned-work key. A session resuming an `adhoc-`
handoff passes the previous key named in its first prompt. Without a native
identity, `handoff claim` reports open questions and exits 6. For unplanned
work, mint a key once with `--target` and pass that basename (without
`.md`) as `--key` on subsequent `--project` or `--adhoc` calls.

## Invoking a skill

Where a skill says to call the Skill tool with `dagents:<name>`, open
`<plugin-root>/skills/<name>/SKILL.md` and follow it in the same turn. Naming
the skill in a message is still not invoking it.

## Asking your human partner

`scripts/ask` with no plan argument exits 2 on Codex (no session
id), and it only releases a Claude Code Stop hook. Ask in chat and end
the turn on the question. This covers finishing-a-development-branch's
`scripts/ask "<question>"` and closing-a-milestone step 6.

## Codex App Finishing

When the sandbox blocks branch/push operations (detached HEAD in an
externally managed worktree), the agent commits all work and informs
the user to use the App's native controls:

- **"Create branch"** — names the branch, then commit/push/PR via App UI
- **"Hand off to local"** — transfers work to the user's local checkout

The agent can still run tests, stage files, and output suggested branch
names, commit messages, and PR descriptions for the user to copy.

## Finish preference

Ask the finish preference before a run and record it. Finishing carries out a
recorded choice at once, so it needs no scheduler
([finish-preference.md](../../../reference/finish-preference.md)).

## Native cockpit

Use [dagents:codex-cockpit](../../codex-cockpit/SKILL.md) for the native MCP statusline. It shows workflow progress and question counts alongside supplied Codex metrics, refreshing automatically. Select it through `/statusline`; bind the displayed plan with `scripts/codex-statusline --select-plan FILE`. There is no Markdown/sidebar fallback.
