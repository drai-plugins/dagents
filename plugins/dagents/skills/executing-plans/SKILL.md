---
name: executing-plans
description: Use when a plan's Execution line names inline mode - the session implements every task it does not delegate, with the whole-branch final review as its gate
---

# Executing Plans

## After compaction

If this session was compacted - a compaction snapshot or summary sits above -
your memory of the run is gone, and only the start of this file may have come
back. Before anything else:

0. In an auto run, when `scripts/auto-run status` says setup is due, or when
   no ledger names this plan, no task has started: skip the rest of this
   section and follow Setup from its first step.
1. Run `scripts/sdd-workspace PLAN_FILE` (see using-dagents §Session Budget),
   and read `progress.md` and `handoff.md` in `<ledger dir>`.
2. Trust the ledger and `git log` over the summary. For each task the last
   ledger line decides; see the Recovery table in [recovery.md](references/recovery.md).
3. When every task has its `complete` line, run `scripts/context-size --final`
   and go on to the final review or finishing whatever it prints: the final
   phase never hands off. In an auto run it also moves the run to the final
   phase.
   Otherwise run `scripts/context-size`; on exit 5, finish the task in
   flight, then invoke dagents:handoff. In an auto run the handoff ends as
   [auto-run.md](../../reference/auto-run.md) §Clears says.
4. Re-read this skill in full before the next task. If a task's last ledger
   line is an agent-named assigned line or `fix round R/2`, also re-read
   [delegated-task.md](../../reference/delegated-task.md) before continuing.

## Auto run

When `scripts/auto-run status` exits 0, this run is unattended
([auto-run.md](../../reference/auto-run.md)); read that file once per session.
What changes here:

- **A compaction changes nothing for the run:** the cockpit counts it, and
  the After compaction steps above carry on from step 0. No command settles
  it and no prompt follows it.
- **Setup:** skip the finish-preference question; run `scripts/auto-run phase execute`
  from the execution workspace once dagents:using-git-worktrees Step 0 has prepared it.
  Exit 4 means the workspace step was skipped:
  follow dagents:using-git-worktrees Step 0 for the run, then run the command again.
  Its workspace exit 4s: auto-run.md §Starting.
- **Nothing stops for your human partner.** A ruling-seat or exhausted
  `BLOCKED` goes on the pending list and one Fable batch runs at once. An
  irreversible, security-sensitive or outside-the-worktree action is never
  performed (the finish action and the consented Early CI push and dispatch
  are the exceptions).
  A task Fable gives no ruling for, or whose action is never performed, is
  deferred, and every task that depends on it (its `**Depends on:**` line
  names the task; in a plan without those lines, its `Consumes:` line cites
  a Contracts entry the deferred task's `Produces:` line cites): write
  the `Task <N>: complete (deferred by the auto run)` line auto-run.md §Rulings
  gives, and a deferred register row for each. Other tasks keep running.
- **Each task:** right after its `Task N: complete` line, run
  `scripts/auto-run task-complete`; on `handoff` from its budget line, hand
  off as auto-run.md §Clears says. After each task, run the Fable batch when
  `scripts/auto-run decision list` prints anything. When that line leaves every
  task with its `complete` line, run `scripts/auto-run phase final` next, before any budget check and
  before the turn ends.
  A `task-complete` exit 5 means the run stopped (a task was completed
  on the run base, off its branch or in the primary checkout, or a carried path was committed):
  end as auto-run.md §Stopping says. An exit 4 naming another run's workspace: stop instead (auto-run.md §Starting).
- **The budget line** is the attended one, with the tail rule as §Session
  Budget gives it. On `handoff`, finish the task in flight, then invoke
  dagents:handoff, run `scripts/auto-run clear` and end the turn with
  `Auto run: clearing` as its last line (auto-run.md §Clears). On `unknown`,
  carry on and record it with `scripts/auto-run ruling add`.
- **Final review:** run `scripts/auto-run phase final`; on exit 4 (here or after the last task),
  run `scripts/auto-run stop --reason "<path> is a carried path and was committed"` (no path: `--reason "git could not check the carried paths"`) and end as auto-run.md §Stopping says (another run's workspace: stop with that reason). With pending items,
  run the Fable batch first; the review's findings take the
  same ladder.
- **A turn ends** only on `Auto run: clearing` as its last line, or after
  `scripts/auto-run stop --reason "<why>"` when the run must stop.

## Select the host first

On Codex, the ruling seat is a native judge at Astra high or above
([native-codex.md](../../reference/native-codex.md)), and the budget line
carries a measured number but no verdict: hand off after every 3 completed
tasks, or after any task that needed 3 or more fix rounds. Everything else
here is host-neutral - inline mode
dispatches nothing but the ruling seat, delegated tasks, risk-3 task reviews
and the final review.

## Lookups

Put independent lookups in one turn (parallel tool calls, or one Bash call
with several patterns) and read line ranges, not whole files.

## Overview

Execute a plan yourself, task by task, with the whole-branch final review as
the gate.

**Announce at start:** "I'm using the executing-plans skill to implement this plan."

**Why this mode.** An `inline` line (`executionMode=inline`, or on request)
runs here; the default is subagent mode. The session reads each task's files
through its brief and keeps them, where a subagent would rebuild them; an auto
run starts in a cleared session. You implement every task that
carries no `**Executor:**` line, heavy tasks included.
The `**Execution:**` line's model and effort cover the hardest task you
implement, at least high effort when a task has risk 3 or the plan offloads one.
The line decides, not subagent availability, and only your human partner
overrides it.

**Delegated tasks.** A delegated task is one carrying an `**Executor:**` line:
it runs on its executor's wrapper, not in this session. Its brief's second line
is `**Dispatch:** delegated — total <t>, risk <r>`, and `plan-header.md` carries
`**Dispatch:** delegated — Task <a> (executor)`. Run
[delegated-task.md](../../reference/delegated-task.md) for it: the executor's
wrapper, the review seat `scripts/review-route` prints, fix rounds up to 2 and
a reviewed complete line. Read that file the first time a delegated task comes
up, not before. Delegated tasks are never batched.

**Risk-3 tasks.** A brief whose second line is `**Review:** per-task — risk 3`
is yours to implement, and a judge reviews it before its complete line: run
[delegated-task.md](../../reference/delegated-task.md) §The session review
loop for it. On a Codex host the marker comes from an effective
`**Evaluation:**` line reading `risk=3` on the task or any active part.

**Why no per-task review of your own tasks.** Risk 3 is the exception. The rest
is caught by the plan's verification steps, your self-review of each diff and
one broad review of the branch.

**Continuous execution.** Do not pause between tasks to check in or summarize
progress: you were asked to execute the plan.

Read [ruling-seat.md](references/ruling-seat.md) for when to rule on a mechanical problem yourself.

**Surgical execution.** Change only what the task names. Note adjacent problems
in the ledger as `Task <N>: minor (deferred): <one-liner>` instead of fixing
them.

Four things stop you, and only these: an irreversible or destructive operation;
a security-sensitive action; a side effect outside the execution workspace that norms say
you ask about first (a merge, a push to a shared branch, a publish); and a
ruling-seat `BLOCKED` verdict. For those, stop and ask — except in an auto run,
which asks nothing (see Auto run). Asking does not end the session: run
`scripts/ask PLAN_FILE N "<question>"`, end on the question with no next-step
block, and continue once your partner answers.

**Every session ends with the next step.** When this session ends before the
plan is finished (a context-budget handoff, or your partner asks you to stop),
run dagents:handoff steps 0-5: they reconcile live children, write the State,
Gotchas and Do-not notes, and end on the block
`scripts/next-step --notes <notes> PLAN_FILE` prints. When the plan finishes,
dagents:finishing-a-development-branch runs it instead.

## Setup

Read [setup.md](references/setup.md) before you set up the workspace, the ledger and the plan header.

## The Ledger

This skill and dagents:subagent-driven-development share one grammar, so
a plan that changes mode mid-run leaves one readable record. The lines this
mode writes:

```
# SDD ledger — plan: <path>
Task <N>: implementer inline (assigned; base <sha7>)
Task <N>: fix round R/3 (<what failed>; commits a..b; passing | still failing)
Task <N>: minor (deferred): <one-liner>
Task <N>: parked — <finding> — Ruling: <why the code stands>
Task <N>: Ruling: <finding> — <what was decided and why>
Task <N>: Ruling: (unseated) <item> — <decision> — <cost if wrong>
Task <N>: Ruling: amendment A<k> — <reason> — <cost if wrong>
Ruling: amendment A<k> (Header) — <reason> — <cost if wrong>
Task <N>: BLOCKED — ruling seat — <what a human must decide>
Task <N>: waiting — <question> (written by scripts/ask)
Task <N>: complete (commits a..b, unreviewed | K parked) — done: …; verified: <command → result>; remaining: none | <parked>; discovered: none | …; assumptions: none | …
Ruling: <what> — <why> — <cost if wrong>
Review depth: <light|standard|full> (<reason>)
Acceptance QA: dispatched (base <sha7>)
Acceptance QA: complete — <p> pass, <f> fail, <k> flaky, <c> cannot-test, <d> demo
Acceptance QA: skipped (depth light)
Final review: clean (commits <merge-base7>..<head7>[, K parked])
```

- `Acceptance QA:` lines are written by
  [final-review.md](../../reference/final-review.md) step 0.5. On recovery:
  a `complete` line skips step 0.5; a `dispatched` line with no `complete`
  line and `<workspace>/acceptance-report.md` present means read the report
  and write `complete`; with no report, re-dispatch QA once with `[MODE]`
  `rerun`. Step 0.5 holds the rest of the procedure.
- `Acceptance QA: skipped (depth light)` counts as `complete` on recovery.
  `Review depth: <light|standard|full> (<reason>)` is written once, before
  step 0 of the final review, and is read on recovery, never recomputed; it is
  not a `Final review:` line, which recovery keys on.
- At each `complete` line, record the task's durable facts
  ([project-state.md](../../reference/project-state.md) §Durable facts).
- `implementer inline` is this mode's assigned line. You are the implementer,
  so the agent slot says so, and `base` is `git rev-parse --short HEAD` taken
  before you change anything.
- `unreviewed` is where subagent mode writes `review clean`. No judge scored
  this task, and saying so is what keeps the two modes' complete lines honest.
  The branch's review is the `Final review:` line.
- There is no scores clause. A scores clause appears only when a judge scored
  the task.
- The fix cap is 3 for a task you implement, not subagent mode's 5; a delegated task keeps 5. You are fixing your own work, so a
  fourth round is not a better round. A fix-round line is written after the
  round, with its outcome, exactly as subagent mode writes its own: `passing`
  when the task's verifications now pass, `still failing` otherwise.
  After `fix round 3/3`, the task goes to the ruling seat as a `breaker` item.
  In an auto run it goes on the pending list, as an exhausted ladder does.
- This mode writes an escalation line only on an owner request
  ([setup.md](references/setup.md)); an older ledger may hold one from a
  failed task. recovery.md and `scripts/next-step` read either as a switch.
- A ruling-seat `BLOCKED` that belongs to no task (a Header amendment) is
  logged against the lowest-numbered task without a complete line, so
  recovery reads it as that task's terminal line.
- The checkpoint after the `—` is yours to write, and the final review reads it
  as a claim to check rather than a finding. `done` is a one-line summary of
  the deliverable, `verified` the covering command and its result, `remaining`
  the parked findings, `discovered` the problems you found and did not fix, and
  `assumptions` what you assumed where the plan was silent.
- Write each line in the same message as your other bookkeeping, never later.
- A delegated task writes subagent mode's per-task lines instead:
  the agent-named assigned line, `fix round R/2`, `HANDBACK`, `parked`,
  dispatch `Ruling:` lines, `BLOCKED — <agent> exhausted`, and the complete line
  with `review clean` or `K parked` and its scores clause
  (dagents:subagent-driven-development §The Ledger).
- A risk-3 task writes `fix round R/2` lines ending `; session)` and a
  reviewed complete line (delegated-task.md §The session review loop).

Read [recovery.md](references/recovery.md) before you resume a task from its last ledger line.

## Session Budget

`scripts/task-brief` ends its output with the budget line
([session-budget.md](../../reference/session-budget.md)), so you check the
budget before every task at no extra request:

    budget: 312k of 465k (67%) — ok — source: record

- `ok` or `unknown`: carry on, however high the percentage. Only the verdict
  stops you.
- `handoff`: finish the task in flight through its `Task N: complete` line,
  then invoke dagents:handoff. Never hand off in the middle of a task,
  delegated ones included. The budget holds one task's worst growth.

The plan's last two tasks never hand off in strict mode: their brief prints
`budget (last 2 tasks)` or `budget (last task)` and says `ok` past the budget. Run `scripts/context-size --final` after the last
task's `Task <N>: complete` line for the record: it never says `handoff`.
After every earlier task, the next brief's budget line is the check.
Finishing is never budget-checked. In an auto run `--final` also moves the
run to the final phase.

The last task completing is never a stop: the final review, its fix wave and
finishing run in this session whatever `context-size --final` prints, and a
`review-package` budget line saying `handoff` does not stop them. If the
context fills, Claude Code's own compaction is the backstop.

## The Task Loop

For each task, in order:

1. **Read the brief.** Run `scripts/task-brief PLAN_FILE N` and read the
   file it prints. It carries the task text with every
   amendment applied, the header's Global Constraints and Contracts, and the
   budget line. You never read task text any other way: reading the plan file
   directly skips the amendments. If the brief's second line is
   `**Dispatch:** delegated`, run
   [delegated-task.md](../../reference/delegated-task.md) for this task instead
   of steps 2 to 7, then go to step 8. If it is
   `**Review:** per-task — risk 3`, or a native task or active part has
   `risk=3` in its Evaluation, run that file's §The session review loop
   instead of steps 2 to 7, then go to step 8.
2. **Open the task.** Take the base commit (`git rev-parse --short HEAD`) and
   append `Task <N>: implementer inline (assigned; base <sha7>)`.
3. **Implement exactly what the task names.** Follow its steps in order. Where
   the task says to write a test first, use
   dagents:test-driven-development. Touch only the files and lines the
   task names; a change the task did not ask for is a deferred minor, not a
   bonus.
4. **Run the verifications as written.** A step that says `Expected: PASS` is
   not done until you have seen it pass. Run the focused test while you work
   and the task check once before committing, in place of the full suite.
   The task check is the plan header's `**Task check:**` line, read with
   `scripts/task-brief --header PLAN_FILE`: a command, or for `selected` each
   `Tier: task` gate of `<docs>/gates.md` whose `Paths` fit the task's files.
   Run each as `scripts/suite-run --tier task -- bash -c '<command>'`. With
   `none`, the step's verifications stand; the integration check is never one.
5. **Self-review your own diff** against the brief before you commit. This is
   the only per-task gate this mode has, so it is not a formality: read
   `git diff`, and check that every step is done, that nothing outside the
   named files changed, and that no test you wrote would pass against an
   unimplemented function. A test that passes with `return <constant>` is not
   a test.
6. **Commit** as the task's commit step specifies.
7. **Close the task.** A native risk-3 task requires its current-head judge
   report and the reviewed completion line from the session review loop. For
   an ordinary inline task, append the complete line with its checkpoint, in the
   same message as your other bookkeeping: that ticks the task. In an
   auto run, run `scripts/auto-run task-complete`, then the Fable batch when
   `scripts/auto-run decision list` prints anything. Then
   run [delegated-task.md](../../reference/delegated-task.md) §Early CI when
   the header's `**Early CI:**` line names this task.
8. **Check the budget after the last task.** Run
   `scripts/context-size --final` (§Session Budget). After any other task, go
   to the next task's step 1: its brief prints the same budget line.

**When a verification will not pass.** Fix, re-run, then append the
`fix round R/3` line with the round's outcome; §The Ledger gives the cap and
the `breaker` item after `3/3`, never a complete line.

**When the plan is silent** - it does not say which of two reasonable things to
do - rule, log it, and carry on.

**When the plan is wrong** - its steps contradict each other, the output it
expects cannot be produced, a name it mandates does not exist - send a
`blocked-plan` item to the ruling seat. Improvising here is the one failure
this mode cannot review its way out of, because the final review reads the
branch against the spec, not against what you meant.

## The Ruling Seat

Read [ruling-seat.md](references/ruling-seat.md) before you send the ruling seat an item or carry out its verdict.

## Final Review

Every task is complete, so the branch gets one broad review: follow
[final-review.md](../../reference/final-review.md), the procedure both
execution skills share; its reviewer is the seat
`scripts/review-route PLAN_FILE --final` prints, and its fix wave is your own
pass. In this mode it runs in this session: the final phase never hands off.
List any
`(unseated)` rulings for the reviewer alongside the ledger's parked and
deferred-minor lines.

## Finish

When the final review is clean, its fixes are committed and the heavy run has
passed (final-review.md, **The heavy run**, which also says how to resume on
a `Heavy run: pushed` line), append
`Final review: clean (commits <merge-base7>..<head7>[, K parked])` to the
ledger, never earlier. Do not delete the workspace: finishing removes it once
the work is merged or discarded, and a later session resumes from it.

**Finishing is a Skill tool call in this same turn.** Call the Skill tool
with `dagents:finishing-a-development-branch` right after the ledger
line. Naming it in a message does not invoke it, and a turn that ends on a
summary leaves your human partner no integration menu and no next step. Write
no wrap-up of your own: finishing's message is the final one, and it leads
with the acceptance statements Acceptance QA verified (and the UI proof), then
one line for the heavy run and the check-time line of `scripts/usage-report`.

Read [finish-rulings.md](references/finish-rulings.md) before you invoke finishing.

## Common Rationalizations

Read [rationalizations.md](references/rationalizations.md) before you skip a step of the task loop.
