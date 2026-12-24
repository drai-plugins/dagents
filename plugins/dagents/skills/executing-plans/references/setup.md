# Setup

Ensure the work happens in an isolated workspace: use
dagents:using-git-worktrees to create one or verify the existing one.
**The plan's branch comes before the first edit.** On the default branch run
`git switch -c plan/<plan slug> --track <default branch>`, ask nothing, and
name the branch in your last message; the slug is the plan filename without
`.md` and its `YYYY-MM-DD-` prefix, and `--track` writes the base down for
finishing. In a linked worktree with no record it is
`scripts/plan-worktree cut plan/<plan slug> --plan PLAN_FILE`. "Go ahead" is no
word to commit on the default branch: only when your human partner says so in
those words, log
`Ruling: work on the default branch <name> — your human partner said so — none`
and stay on it. `scripts/task-step start` refuses there without that line.

**In a feature workspace or lane** (`scripts/workspace status` exits 0), the
workspace is the isolation: skip the worktree step (dagents:using-git-worktrees
Step 0 cuts the plan's branch in the workspace, or keeps the lane's) and skip
the finish question below, because `scripts/finish-choice next` decides the
finish there: a plan merges into the workspace branch. Workspaces and lanes:
[workspaces.md](../../../reference/workspaces.md).

**An in-place auto run** (`scripts/auto-run status` prints `isolation in-place`)
works beside the user's uncommitted changes, the carried paths
(`scripts/auto-run carried`). Every task, fix round and QA commit must
stage the paths it changed by name, never `git add -A` or `git add .`, so no carried path is committed.
A change the task needs to a carried path stops the run:
`scripts/auto-run stop --reason "<task> needs carried path <path>"`, then end
as auto-run.md §Stopping says.

**Ask the finish preference first.** Before this run writes anything to its
ledger, follow [finish-preference.md](../../../reference/finish-preference.md):
ask what finishing should do once the final review is clean, record the
answer, and start work in the same turn. Skip it when
`scripts/finish-choice get --plan PLAN_FILE` already prints a choice (it does
so unasked when the `finishAction` setting names an action), or when this
plan's ledger already exists (a resumed run does not stop to ask), or in a
feature workspace or lane (above). When
the spec's `## Decisions` holds a `Finish: <action>` line, run
`scripts/finish-choice set <action> --plan PLAN_FILE` instead of asking. It is
the run's one question; nothing else waits on your human partner.

Conversation memory does not survive compaction. Track progress in a ledger
file: the complete line it gets for each task is the tick.

- Each plan owns a workspace: run `scripts/sdd-workspace PLAN_FILE`
  (see using-dagents §Session Budget), and it prints the plan's git-ignored directory
  (`<repo-root>/<state>/sdd/<plan-basename>/`), home to every artifact for
  THIS plan except its ledger and handoff note, which live in `<ledger dir>`.
  Another plan's directory is never yours to read or write.
- This plan's ledger is `<ledger dir>/progress.md`. If its first line names your
  plan file, recover each task's state with the Recovery table in
  [recovery.md](recovery.md). A ledger whose first line names a different
  plan - or a stray ledger at the old flat path `<state>/sdd/progress.md` - is
  another plan's progress: leave it in place and start your own, fresh.
- Create the ledger with its identity as the first line:
  `# SDD ledger — plan: <plan name>` — `bash <plugin-root>/scripts/dagents-path name PLAN_FILE`,
  so the ledger names the plan in either store.
- When a register covers this plan's spec, mark the rows this plan carries as
  in flight once, at the start of the run, skipping any row already at `verify`
  or `done`: `scripts/register set <register> <id> doing`. The register is read by
  `next-step`, `repo-audit` and dagents:project-status, so a run that
  never says it started reads as unscheduled work everywhere else.
- Create `<ledger dir>/handoff.md` from the template in dagents:handoff
  if it does not exist. Update it in the same message as a ledger write
  whenever an owner constraint, gotcha, prohibition or open question changes.
- Read `<docs>/distilled/constraints.md` when the project has one. Its
  entries bind like the owner constraints in `handoff.md` and yield to them
  wherever both speak; an absent file is not an error. See
  [project-state.md](../../../reference/project-state.md).
- `git clean -fdx` will destroy the workspace (it is git-ignored scratch); if
  that happens, recover from `git log`.

Read the plan's header, never the whole plan: run
`scripts/task-brief --header PLAN_FILE` (see using-dagents §Session Budget), and read the
file it prints (`<workspace>/plan-header.md`). Note the Execution line, the
Global Constraints, the Contracts and the Task index. A
plan of an older form may have no Task index: then run
`scripts/task-brief PLAN_FILE N` for N = 1, 2, … until it exits 3, and take
each task's title from its brief's first line. You never read the spec: the
ruling seat and the final review do. If the plan's `**Spec:**` path is
unreachable, note it in the ledger and say so in every ruling-seat dispatch;
the seat marks its rulings provisional.

**Check the Execution line.** It must name `inline`.

- It names `subagent`: log `Ruling: routed to subagent mode — the plan's
  Execution line names it — none` and use
  dagents:subagent-driven-development instead.
- Your human partner asks for subagent mode, at the start or mid-run: append
  `Task <N>: escalated inline -> subagent — owner request`, where `<N>` is the
  next task not yet started, log `Ruling: routed to subagent mode — owner
  request — none`, and use dagents:subagent-driven-development. Do not edit the
  plan: `**Execution:**` is a line `scripts/plan-amend` refuses to touch, and
  a resumed session reads the switch from the ledger. Only their explicit
  instruction moves the plan back; the next `implementer inline (assigned`
  line records the return.
- The plan has no Execution line, because it has an older form: log
  `Ruling: inline by invocation — plan predates the Execution line — if wrong,
  a task that will not converge goes to the breaker` and continue.

A `**Parallelism:** waves` line is read only by subagent mode. When your human
partner has put a waves plan in this mode, run its tasks in index order and
ignore the waves: a waves plan's index order is always a correct sequential
order ([parallel-waves.md](../../../reference/parallel-waves.md)).

Never re-score the tasks. `scripts/plan-lint` enforced the eligibility rule
when the plan was saved, and a plan whose Execution line says `inline` has
passed it.

A task whose brief's second line marks it delegated carries an `**Executor:**`
line: it is offloaded, never implemented here, and that line is read by
[delegated-task.md](../../../reference/delegated-task.md) §1, which runs that
executor's wrapper. `**Implementer:**` lines are inert for the tasks you
implement, heavy ones included.

**Preflight.** The `preflight` item runs when `plan-header.md` ends with a `**Heavy:**` line.
Send it to the ruling seat before Task 1 and carry out its verdicts. A plan
with no heavy task
has no pre-flight scan, even when it offloads tasks: it is one
whole-plan judge dispatch, and a plan of small tasks is low-coupling by
construction. A plan defect that surfaces while you work goes to the seat as a
`blocked-plan` item.
