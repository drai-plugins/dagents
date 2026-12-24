# Executors

Other programs that can build tasks in place of a Claude agent. [Back to the front page](../README.md)

*Claude Code only.* They have accounts of their own, so they save your Claude limits and bring in a
model of another maker. You need none of them: every task also names a Claude agent, and that one
builds it whenever the other program cannot.

## The two programs

| | Google's Antigravity CLI (`agy`) | The Codex plugin for Claude Code |
| --- | --- | --- |
| Needs | `agy` 1.4.12 or a later 1.x on your `PATH`, signed in | the plugin `codex@openai-codex`, 1.0.3 or a later 1.x, logged in, not on a free ChatGPT plan |
| Takes | sum 0 to 8, risk up to 2 | sum 2 to 4, risk up to 1 |
| Models | `gemini-4-hydrogen` at medium effort for 0 to 2, `gemini-4-carbon` at low for 3 and 4 and at high for 5 to 8 | `gpt-6.2-sol` at low, medium and high effort for 2, 3 and 4 |
| When a run fails | one more try on Claude Sonnet, through `agy` | the task goes back to its Claude agent |
| Turn it off | `agyLane` to `false` | `codexLane` to `false` |

If both can take a task, `agy` gets it. The models were chosen from small trials or from their
makers' descriptions, not from a broad comparison.

Codex takes nothing below 2, because a task that small costs more to hand over than it saves.

**They may do what an agent may do.** `agy` runs without permission prompts and without a sandbox:
it can reach whatever your user can reach. dagents compares the work folder and its branches before
and after a run, and nothing outside them.

## When they are used

**You are asked while the plan is written.** dagents looks once in each session whether a program is
there, signed in and within its limits. If so, it asks whether it may build tasks. Without an answer
in 15 minutes, Claude builds everything.

**One file can answer for you.** If your project's `docs/dagents/distilled/constraints.md` allows a
program, dagents does not ask. An [auto run](sessions.md#auto-run) never asks: it uses only what that
file allows.

A task that gets another program carries a second line in the plan:

```markdown
**Implementer:** dagents:impl-sonnet-low
**Executor:** codex gpt-6.2-sol / low
```

Delete the `**Executor:**` line to give the task back to Claude. Plans from before these lines
existed can be brought up to date with the skill `dagents:revising-plans`. A plan whose line for `agy`
names a Claude model is refused by the check of the plan; the same skill mends it.

## How a task runs there

- **It needs a worktree of its own.** The program works in a second folder of the repository with
  nothing uncommitted in it. In a run that works in place, Claude builds all tasks.
- **It runs alone**, never beside other tasks, and has a time limit.
- **It does not commit.** Codex cannot write to `.git` in its sandbox. dagents makes the commit from
  its result, so what is recorded is what really changed.
- **It gets your project's rules.** Codex reads only `AGENTS.md` by itself, so dagents puts the text of
  your `CLAUDE.md` into each prompt.
- **A Claude judge reviews it**, and what is found goes back to the same program, at most twice.

**When it goes wrong.** After two tasks that a program had to give back, it gets no more tasks of that
plan. A limit of its account turns it off until the limit resets, or for the rest of the session when
no time is known. Claude's agents take over.

**After a crash.** A run leaves a record with the task, the folder and the files it was allowed to
change. dagents reads it before it goes on. Do not delete a worktree or a lock of such a run by hand:
the commits may exist only there. The rules are in
[external-task-recovery.md](../plugins/dagents/reference/external-task-recovery.md).

**Before you rely on it,** try it with one small task. Which models an account may use differs, and
dagents finds out only when a run is refused.
