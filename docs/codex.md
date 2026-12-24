# dagents in Codex

What is different when you work in Codex. [Back to the front page](../README.md)

Specs, plans, scores, agents, reviews, handoffs and the files are the same as on Claude Code. These
things are missing, because dagents brings no hooks for Codex:

| Missing | What to do instead |
| --- | --- |
| The [auto run](sessions.md#auto-run) | You approve the design in parts, then the spec, and answer where to work and how to finish before the first task |
| The [cockpit](cockpit.md) and its settings view | Turn on the [status line](#a-status-line) and edit `~/.dagents/config.json` |
| Discord messages | nothing |
| The guard against AI attribution in Git | Tell Codex in your `AGENTS.md` |
| The [checks when a session stops](sessions.md#what-holds-a-session) | If Codex stops inside a plan without a next step, ask for it |
| Tasks side by side in waves | Tasks run one after the other |
| [Other programs](executors.md) as builders | nothing |

## Start

In the first message of a request, name the skill: `Use dagents:brainstorming.` Then say what you
want. Nothing loads dagents by itself in a new Codex session, so do the same when you go on with a
plan: the block at the end of the last session names the skill.

You need Codex with agents. Current versions have them without a setting; if dagents says that it
cannot start an agent, update Codex. Versions and models are in
[Requirements](requirements.md#for-codex).

## Who builds what

Risk counts twice on Codex: the score is `files` + `spec` + `coupling` + 2 x `risk`. A task whose first
three come to 4 or more is split, so the highest score is 9.

| Score | Model | Effort |
| --- | --- | --- |
| 0, 1, 2 | `gpt-6-luna` | low, medium, high |
| 3, 4, 5, 6 | `gpt-6.2-sol` | low, medium, high, xhigh |
| 7, 8, 9 | `gpt-6.2-astra` | medium, high, xhigh |

These steps are a choice, not the result of a measurement. The main session
coordinates on `gpt-6.2-sol` at high effort.

dagents names a model for each agent it starts. For any other agent, set a default in
`~/.codex/config.toml`; without one it runs on the model of your session, which may be the most expensive:

```toml
[agents]
default_subagent_model = "gpt-6.2-sol"
default_subagent_reasoning_effort = "medium"
```

## Reviews

- Every task has a review of its own; small ones do not share it. A task with risk 3 is judged three
  times, each time by a new agent.
- Judges run on `gpt-6.2-astra` at high effort or more. The one that reviews a task never sees the
  conversation of the agent that built it.
- A task gets up to five rounds of fixes.
- **A judge may be kept from writing only by its instructions.** Where Codex cannot forbid it, dagents
  tells you, compares the files before and after and drops the review if anything changed.

## Sessions

dagents hands over to a new session after every three finished tasks, or after a task that needed
three or more rounds of fixes. It shows how full the conversation is but does not decide by that.

A plan is written for one of the two programs. To build a plan from Claude Code in Codex, ask dagents
to convert it: it shows the new scores and agents, and changes nothing before you agree.

## A status line

dagents brings a line for Codex's footer: the plan, how many tasks are done, what the current one is
doing, open questions, and what Codex says about model, context and limits. It reads files on disk and
costs no tokens.

1. Turn on **Custom status line** in `/experimental` and restart Codex. Newer versions may have it on.
2. Open `/statusline`, then **Choose a status line provider**, then **dagents cockpit**.
3. Tell Codex which plan to show: `Show the plan docs/dagents/plans/<file> in the status line.`

It needs Codex 0.175 or newer. Older versions show the same as plain text at most. More in
[codex-cockpit.md](../plugins/dagents/reference/codex-cockpit.md).

## dforge and dagents together

On Codex dagents looks for the other workflow plugin only when one of its skills loads, and stops if
both are on. See [One workflow plugin at a time](requirements.md#one-workflow-plugin-at-a-time).
