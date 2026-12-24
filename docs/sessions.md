# Sessions

How dagents passes work from one session to the next, what holds a session, and how the auto run works.
[Back to the front page](../README.md)

## Why work moves to a new session

Every request reads the whole conversation again, so a long session costs more with each step. When it
gets too full, Claude Code compacts it, and a summary can lose findings and decisions. dagents ends the
session before that and goes on in a fresh one, from notes on disk.

This happens when:

- **The plan is saved.** Exception: a plan of one to three tasks at depth
  [`light`](reviews.md#how-deep-a-change-is-reviewed) goes on in the same session when there is room.
- **The session reaches its budget** (see below). The task in hand is finished first.
- **You ask for it**, or press **Hand off** in the [cockpit](cockpit.md).

The last two tasks of a plan, the review of the branch and the finish stay in one session, even past
the budget: starting afresh would cost more than it saves.

## Going on in a new session

The last message ends with a block under the heading `Next session`. It holds:

- the command that starts the next session, with the model for it, and the folder to start it in,
- the text to paste as the first message.

The same block and the notes stand in `.dagents/handoff/`, one file for each piece of work. In the
cockpit, **Resume** sends the text for you when the notes are under three days old.

The new session first takes the notes for itself, so that no second session works on the same thing,
and asks you the questions that are still open. If it says that another session holds them, go on there or
end that one first. Then it checks the branch and the worktree and goes on
with the first task that is not done.

Do not write the first message yourself: the block is worked out from the plan and the record of
finished tasks. To get it again, or when you do not know where a project stands, ask
`Where does this project stand?`; the skill `dagents:project-status` answers and names one next step.

## The budget

The budget is the point where Claude Code compacts, minus room for one large task. It follows
`autoCompactWindow`, a setting of Claude Code, and the size of the model's context:

| Window | Budget |
| --- | --- |
| 650,000 tokens | about 465,000 |
| 200,000 tokens | about 46,000 |

It is 93% of the window minus 140,000 tokens, and never below a fifth of the window. **With a window of
200,000 the budget is so small that sessions change often:** set `handoffTokens` to a higher number
before a larger plan.

**Claude Code may compact before the budget is reached.** Without `autoCompactWindow` dagents counts with
the model's whole window, and Claude Code can compact a large one much sooner. The section **Context** of
the [cockpit](cockpit.md#the-sections) shows both: `┃` is the budget, `┊` where Claude Code compacts. If
`┊` comes first, set `autoCompactWindow`, for example to 650,000. Both follow it from the next session.

- `handoffTokens` sets your own number. The variable `DAGENTS_BUDGET` wins over it.
- `handoffMode` at `relaxed` hands off only at 85% of the window. Fewer sessions, but a long round of
  fixes may then be compacted.
- When Claude Code does compact, dagents adds what is needed to go on: the plan, the task in hand and
  the last decisions. To shape the summary too, copy the block `Compact Instructions` from
  [session-budget.md](../plugins/dagents/reference/session-budget.md) into your project's `CLAUDE.md`.

## Fast mode

Before a change or a bug fix dagents asks whether you want fast mode for this request, fast mode for
the whole session, or the full flow. In fast mode Claude works as it does without dagents: no spec, no
plan, no review, no question about a worktree or the finish. Your own instructions still hold.

Set `fastMode` to `always` to take it without a question, or to `off` to never be asked.

For a small change the full flow is short too: a design of a few lines in the chat, which Claude builds
after your yes.

## Where to work and how to finish

dagents asks both once and early, so that a finished branch does not wait for you:

- **Where:** in a [worktree](parallel.md#the-worktree-of-a-plan) or in your folder on a new branch.
- **How to finish:** merge on your machine, push and open a pull request, keep the branch, or decide
  then. A merge also pulls the base branch first and deletes the work branch afterwards.

With the default `autoRun` they come together with the spec, otherwise before the first task. Set
`worktree` and `finishAction` to answer them for good. The finish stops and asks when tests fail, when
the push is refused or when a worktree cannot be removed.

## The long test run

After the review of the branch the full test suite runs once. With `heavyRun` at `ci`, the default,
dagents may push the work branch and let GitHub Actions run it, which uses your CI minutes. It needs a
remote named `origin`, the program `gh` and a workflow that the plan names. It never forces a push and
never pushes a base branch. If CI gives no answer, the tests run on your machine.

**With the normal stops it pushes without asking.** Set `heavyRun` to `local` to prevent that. In an
auto run it pushes only if you allowed it with the spec.

On your machine only one such run happens at a time, across all projects, so that several sessions do
not slow each other down. `heavyRunSlots` allows more, and `heavyRunWait` says how long to wait.

## Auto run

*Claude Code only, on by default.* After you approve the spec, dagents plans, builds, reviews and
finishes without you.

**You are asked once, with the spec:** what is still open in it, whether tests may be pushed to your CI
early (only when CI tests a system that you do not have here), how to finish, and where to work. Then
choose **Approve and run unattended**, **Approve, keep the normal stops** or **Changes needed**.

**What it does by itself**

- It clears the conversation after the plan, whenever the budget is reached and before the finish, and
  goes on from its notes. So leave the session open.
- When it is unsure, it asks judges: first Opus, then Fable with all open questions at once. If they
  cannot settle a design choice, it takes the option it would recommend and says so. A task they cannot
  settle is put off, with those that need it. A merge then waits for you; a pull request is still
  opened.
- A question that reaches you all the same is answered after 30 minutes with the recommended option,
  or the first one if none is recommended.
  `autoRunAnswerAfter` changes the time; `0` waits for you.

**What it does not do**

- It does not push, publish or merge before the finish, except to your CI if you allowed that.
- It does nothing that cannot be undone and nothing that touches security. Such a task is put off.
- It does not get around permission prompts. A command that needs your permission waits for you.

**Leave the folder alone when it works in place.** It makes a branch `auto/<plan>` and takes your
uncommitted changes along without committing them. Changes that are staged stop it.

**Stopping and going on**

- **Stop auto** in the pane ends it. **Resume run** takes a stopped run up again.
- It stops by itself when it makes no progress: the third fresh start in a row without a finished task,
  or a turn that ends in the wrong way three times in a row. With [Discord](cockpit.md#discord) set up
  you get a message with the reason.
- If the session was closed in the middle, the next one in the project usually ends that run and says
  what it had not decided. If the run stays, `bash <plugin-root>/scripts/auto-run stop --stale` ends it.
  Then resume it. `<plugin-root>` is the folder where the plugin is installed.

`autoRun` at `ask` offers a run after you approved the design; at `off` there is never one. More in
[auto-run.md](../plugins/dagents/reference/auto-run.md).

## What holds a session

On Claude Code, dagents checks a few things when Claude stops. It can send Claude back to work with a
note that says why. Claude Code shows this as `Stop hook error`: that is the check at work, not a fault.

| It holds | How often |
| --- | --- |
| A turn that moved a plan on and ends without the next step, the finish or a question | once |
| A message that ends the session while a command or an agent of it still runs | once |
| A turn that ends after the budget is reached without handing over | once in each turn |
| A turn of an auto run that ends in the wrong way | three times, then the run stops |
| Changed screens without [proof](reviews.md#proof-for-screens) | once |
| An agent that says it is done without a complete report | until it is complete, or twice |

These checks need `jq` and Node.js. If one of them is missing, most of them are off.
