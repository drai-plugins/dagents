# Auto run

The default on Claude Code (`autoRun=on`): once your human partner approves the
written spec at the spec review, dagents writes the plan, executes, reviews and
finishes without asking anything. Under `autoRun=ask` it is offered once the
design is approved and starts before the spec is written; `autoRun=off` never
starts one. This file is the contract the skills cite. Every
`scripts/…` command runs as `bash <plugin-root>/scripts/<name>`.

Claude Code only: the cockpit mod switches and clears the session.
No run starts on Codex, where `autoRun=on` behaves as `off`.

## Starting

Under `autoRun=on`, dagents:brainstorming starts it once your human partner
approves the spec at the spec review (dagents:brainstorming §Auto by default).
Under `autoRun=ask` it offers it once, after the last design section is
approved and before the spec is written, and starts it on yes. Either way,
from the checkout the design was made in:

    scripts/auto-run start --spec <spec path> --isolation <worktree|in-place> [--register <register path>]

`--isolation` is the spec review's `Worktree:` answer, or the offer's choice,
under `worktree=ask`; `worktree` under `always`; `in-place` under `never`. A
preference your human partner's instructions name outranks the setting.
In a feature workspace or lane (`scripts/workspace status` exits 0), the
workspace is the isolation: `start` records `in-place` whatever
`--isolation` says, printing `auto-run: <top> is a feature
workspace; isolation in-place` once on stderr, and in a lane `start` records
the workspace branch as the run's base.

`--register` names the item register when one is open; without it the script
creates `<docs>/registers/<date>-<slug>-auto.md` in this checkout and prints
its path. The branch checked out here becomes the run's base, the branch the
finish merges into. Exit 4 names what is in the way: this session's own run,
another live run's workspace, a run writing its spec or plan in the primary,
a finish holding the primary, or a primary a failed finish left on another
branch. Exit 2 means this session cannot be bound. After **Approve and run
unattended**, show the refusal as printed and ask: **Try the start again** or
**Continue with the normal stops**.

Each run has its own file, `<state>/sdd/auto-run/<run id>.json` in the
primary checkout, so several runs can work in one repository; the old
`<state>/sdd/auto-run.json` is read as a run until it ends. A session's run
is its active one, else the one it started last. A run's workspace is the
checkout its tasks are committed in, and a checkout takes one live run.
`scripts/auto-run list` prints one line per run: `<id> — <active|stopped|finished>
— phase <phase> — isolation <isolation> — session <id8> <live|gone> —
workspace <path|none> — spec <spec>`.

`phase execute` exits 4 with `auto-run: the run's workspace is <path>; run
phase execute there`: run it again from `<path>`. With `auto-run: <W> is the
workspace of auto run <id> (<spec>)` it means this checkout already belongs
to another run: follow dagents:using-git-worktrees Step 0 to create this run's
own worktree, then run `phase execute` from it. When `task-complete` or
`phase final` exits 4 after printing that same line, run
`scripts/auto-run stop --reason "<W> is the workspace of auto run <id>"` and
end as Stopping says.

## While a run is bound to this session

`scripts/auto-run status` exits 0 and names the phase, the pending action,
the compactions and resumes counted over the run (the self-resume cap keeps
its own count), the plan, the base and the register.
Every `scripts/auto-run` command
exits 0 when done, 1 when it failed (no handoff file to read, or `jq` or
`mktemp` failed), 2 on bad usage, 3 when no run is bound to this session, 4
when refused and 5 when the run stopped. Then:

- **Ask nothing.** No clarifying question, approval or menu. What you would
  have asked goes to the ladder under Rulings. A dialog asked anyway that is
  still unanswered after `autoRunAnswerAfter` minutes (30 by default) is
  answered by the cockpit with each question's "(Recommended)" option, or its
  first; record that pick as an assumption.
- **Skipped questions:** the spec review stop,
  the worktree consent (asked at the spec review under `worktree=ask`),
  the finish-preference question, and the execution stops under Rulings.
- **Phases:** `scripts/auto-run phase plan` when writing-plans starts,
  `scripts/auto-run attach --plan <plan>` once the plan is reviewed, then
  `scripts/auto-run switch` (see The switch),
  `scripts/auto-run phase execute` when execution starts,
  `scripts/auto-run phase final` before the final review and
  `scripts/auto-run phase finish` when finishing starts.
- **Each completed task:** `scripts/auto-run task-complete` right after its
  `Task N: complete` ledger line.
- **A message from your human partner** does not stop the run: answer it and
  continue, unless it asks you to stop (see Stopping).

## The spec

Under `autoRun=on` the critic and the Fable review run before the run starts,
at the spec's depth (below), as dagents:brainstorming §Auto by default says:
what Fable leaves undecided is
asked at the spec review instead of deferred, and its rulings are imported
after `start` with `scripts/auto-run ruling add`. The rest of this section is
the spec phase of a run started under `autoRun=ask`.

The spec's `**Depth:**` line sizes this phase. At `light` the self-review
round is the whole of it: dispatch no critic and no Fable review, record no
spec ruling, and go on to the plan. Under `autoRun=ask`, a light run started
from the offer therefore reaches execution with no reader of the written spec:
every design section and acceptance statement was approved by hand before the
run started, and that is the review light keeps. At `standard` the critic is
folded into one Fable round with no second round; at `full` the separate
critic runs first and Fable for one or two rounds. The depth decides, not the
trigger list. What follows is the phase at `standard` and `full`.

After your own self-review round and the architecture critic
(dagents:brainstorming §Architecture critic, which folds the critic into
Fable's first round at depth standard), dispatch
`dagents:judge-fable` on
the spec against the approved design: the design sections as approved,
verbatim, and the spec's path, naming its report file as dagents:brainstorming's
The spec review's report says (`<state>/spec-review-<spec name>-<r>-report.md`):
it is told to write nothing else, and reply in at most 10 lines. Apply what it rules, and record each ruling
with
`scripts/auto-run ruling add "Fable, spec: <item> — <ruling>"`. Add each item
it leaves undecided or without a suggestion to the run's register, except a
critic Blocker, which takes the note below:

    scripts/register add <register> "<item>" --state deferred --note "Fable: <its words>"

Fable runs one round. A second runs only when round 1 leaves a Blocker or High
finding open at depth `full`, and checks only those answers; at depth
`standard` no second round runs. At either depth, anything still open after
the last round, a Blocker or High finding of Fable's included, is deferred the
same way. Then write
the plan in this session: `scripts/context-size --plan` does not run in an
auto run.

**Acceptance statements and critic findings in the spec phase:**

- A statement added or changed while writing the spec and rated below `high`
  is never asked: it goes up the ladder under Rulings. A seat ruling raises it
  to `high`; record the ruling with `scripts/auto-run ruling add`.
- Give Fable the spec's `## Critic findings` section with the spec; it checks
  each answer to a Blocker or High finding. A Blocker it leaves undecided after
  its rounds is added with
  `scripts/register add <register> "<the finding>" --state deferred --note "critic Blocker unresolved"`
  and marked `unresolved — row <id>` in `## Critic findings`. The run
  continues, and finishing keeps the branch.

## Rulings

The ladder for anything you would have asked:

1. **Opus.** During execution, the ruling seat (`dagents:judge-opus`) as the
   execution skills dispatch it; CONFIRMED-GAP, PARK and AMEND are carried out
   as always. Before execution (a spec or planning choice), dispatch
   the seat `scripts/seat-floor --kind ruling dagents:judge-opus` names
   yourself with the question, its options with your
   recommendation first, the spec's path and the plan's path when one exists,
   asking for `ruling: <choice> — <reason>` or `no ruling`, naming the report
   file `<state>/rulings-preexec-<run id>-<k>-report.md` (the run id is the
   first field of the run's `scripts/auto-run list` line, `<k>` the next
   unused number) and telling it to write nothing else, and reply in at most 10 lines; the
   report opens with `## Verdict` holding `ruling: <choice> — <reason>` or
   `no ruling`.
2. **The pending list.** An Opus `BLOCKED` or `no ruling`, a task the session
   implements still open at its fix cap, or an implementer that exhausted the
   ladder, is added:

       scripts/auto-run decision add --id <id> --question "<q>" --options "<recommended | other>" --opus-reason "<why Opus did not rule>" [--task <N>]

3. **Fable, in one batch.** Dispatch `dagents:judge-fable` once with every
   line of `scripts/auto-run decision list`, asking for each item
   `ruling: <choice> — <reason>` or `no ruling`, naming the report file
   `<state>/rulings-fable-<run id>-<k>-report.md` (the run id as above) and telling it to
   write nothing else, and reply in at most 10 lines; its `## Verdict` section holds one
   `### Item <id>` block per item with `ruling: <choice> — <reason>` or
   `no ruling`. Read only that section. Carry out each ruling as a
   ruling-seat verdict. Record it as a `Ruling:` ledger line when the plan's
   ledger exists (`Task <N>: Ruling: …` for a task's item), and with
   `scripts/auto-run ruling add` before it does. Then
   `scripts/auto-run decision clear`.

**When Fable gives no ruling:**

- **A task's item:** the task is deferred. Write its terminal ledger line,
  and the same line for every task that depends on it: a task whose
  `**Depends on:**` line names it, or, in a plan without those lines, a later
  task whose `Consumes:` line cites a Contracts entry the deferred task's
  `Produces:` line cites:

      Task <N>: complete (deferred by the auto run) — done: nothing; verified: not run; remaining: <the item>[; partial commits <a7>..<b7>, kept for the final review | ; unmerged task ref <ref>]; discovered: none; assumptions: none; Ruling: <why> — <cost if wrong>

  Add one deferred register row per such task. Recovery, `scripts/next-step`
  and the final review count the line as complete, so the run moves on. In a
  wave, a deferred task's branch is not merged, so its commits lie outside the
  final review's range: its line takes `unmerged task ref <ref>`, the ref
  `scripts/wave ref PLAN_FILE <N>` prints, in place of the partial-commits
  clause, and its register row's note names the same ref. Only outside a wave
  are partial commits kept for the final review.
- **A spec or planning choice:** take the option listed first, record
  `scripts/auto-run ruling add "unconfirmed: <choice> — Fable gave no ruling"`,
  and add a deferred register row naming the choice.
- **An acceptance statement in the spec phase:** the statement is deferred, not
  guessed:
  `scripts/register add <register> "A<n>: <statement>" --state deferred --note "Fable gave no ruling"`,
  and its spec line becomes `A<n>. deferred — register row <id>`. It is the one
  spec choice that does not take the option listed first.
- **A QA `acceptance-ambiguous` item:** PARK it, as
  [final-review.md](final-review.md) step 0.5 says, and the final review
  continues.
- **A `final-residual` item** (a final-review finding that belongs to no open
  task): park it and add it to the run's register with
  `scripts/register add <run register> "<the finding>" --state deferred --note "final review residual"`.
  Such a row keeps a `merge` finish (§Finishing).

A batch runs at once for a blocked task and for a QA `acceptance-ambiguous`
item, and otherwise whenever the list is
not empty at a boundary: after the spec, after the plan is reviewed, after each
wave (each task in sequential mode) and before the final review. Tasks that do
not depend on a deferred task keep running.

**Never performed in an auto run,** whatever a ruling says: an irreversible or
destructive operation, a security-sensitive action, or a side effect
outside the execution workspace (a push, a publish, a merge before finishing). Defer the task, as
above, with a register row naming the operation. The finish action is the
first exception. The second is the `**Early CI:**` push and workflow dispatch,
and the final review's heavy-run push (`ci-run push`), performed only when the
header line carries `— consented <YYYY-MM-DD>`; without it the final review
runs every heavy command on this machine.

## The budget line

While a run is bound to this session, every budget line is the one an
attended session gets for the same kind, size, window and settings
([session-budget.md](session-budget.md)): the same label, limit and verdict,
`ok`, `handoff` or `unknown`, and `scripts/context-size` exits 0, 5 or 3.

    budget: 312k of 465k (67%) — ok — source: record
    budget: 470k of 465k (101%) — handoff — source: record
    budget (wave of 3): 190k of 185k (103%) — handoff — source: record
    budget (last task): 512k of 465k (110%) — ok — source: record

- `ok`: carry on, however high the percentage.
- `unknown`: carry on, and record it with `scripts/auto-run ruling add`.
- `handoff` (exit 5): finish the step in hand, then follow Clears. In the
  wave loop, lower the width while `--wave` says `handoff`
  ([parallel-waves.md](parallel-waves.md) §Auto run); at width 1, hand off.

The run changes one thing, the kind of its own line. A line asked for by kind
(`--final`, `--tail R`, `--plan`, `--wave W`, or none) keeps that kind. The
line `scripts/auto-run task-complete` prints last, with exit 0 whatever the
verdict, takes the kind of the run's phase: `plan` in `spec` and `plan`,
`final` in `final` and `finish`, and in `execute` the kind the attached plan's
remaining tasks give (none, `tail R` in the last two tasks, `final` once every
task is complete). So it never says `handoff` where the brief of the same
task says `ok`. `scripts/auto-run phase` and `ruling add` print no budget
line.

There is no early boundary and no hard limit. In strict mode the lines of a
plan's last two tasks and of its final phase never say `handoff`, so a run
there does not hand off, and a plain line saying `handoff` inside the final
phase does not stop it ([session-budget.md](session-budget.md) §Stops):
Claude Code's own compaction is the backstop, and the run carries on from
the compaction snapshot (§After a compaction). In
relaxed mode a tail task past the final-phase limit hands off, as it does in
an attended session. Finishing is never measured.

The limits are the attended ones, so they shrink with the window: a 200,000
window, or an `autoCompactWindow` of that size, gives a task budget of 46k
([session-budget.md](session-budget.md)). A session already past its line's
limit when it resumes hands off before it completes a task, and the third
such clear stops the run at the self-resume cap (§Clears). Before starting a
run at a small window, raise the budget with the `handoffTokens` setting or
`DAGENTS_BUDGET`.

A budget line reads the run only to learn that one is bound and its phase,
and writes nothing to it. The one exception is `--final`, which moves a run
in `execute` to `final` when a caller asks for it
(`scripts/context-size --final` after the last task); the run's own line
never moves the phase.

The cockpit measures each main response as well. At the limit of the line
the run's phase prints, it appends one note, in any mode, fast mode included,
and no second one until the size has been below that limit again:

    dagents: budget: 470k of 465k — handoff. Finish the step in hand, record it, then hand off as reference/auto-run.md §Clears says.

In strict mode a plan's last two tasks, the final phase and finishing get no
note, and in relaxed mode the final phase and finishing get none, since
their lines never say `handoff`. In `spec` and `plan` the note uses the plan
line's limit, so it never asks for a handoff while every line says `ok`.

A step is in hand until its durable record is current: a task through its
`Task N: complete` line (a wave through its merge); a final-review step
through its ledger line; a plan draft or review round through the saved
file; a finishing step through its commit or ledger line. No note asks for a
handoff in the middle of a step.

## Ending a turn

A run's turn ends only with one of two lines as the last line of the message:

- `Auto run: clearing` after `scripts/auto-run clear` exits 0;
- `Auto run: switching` after `scripts/auto-run switch` exits 0.

One more ending carries no sentinel line: a plain end of turn that waits for
the notification of a background call this session started and must read,
such as a `task-step verdict` or suite run of a task's review, the final
review's Codex runner, `scripts/ci-mirror` or the integration check. It
carries no next-step block either. The Stop hook lets a plain stop through
while that work is listed (`scripts/in-flight`).

`scripts/auto-run pending` prints `clear`, `resume`, `switch` or `none`: the
stage the cockpit performs next. A budget line sets none of them, and a run
file an older version left with another value reads as `none`.

Apart from the wait for a background call above, nothing you started may
still run in the background. The Stop hook holds any other ending, its retries included, up to three times in a row; the fourth
stops the run (`the turn ended 3 times in a row without its sentinel line`)
and is held once more to end as Stopping says. After a sentinel line the
cockpit clears the session, binds the new one and submits the next prompt
itself.

## After a compaction

A compaction changes nothing for the run. Claude Code may compact a run's
session on its own, a person may type `/compact`, and the pane keeps its
`⇣ Compact` button; in each case the cockpit calls
`scripts/auto-run compacted [--seconds N]`, which adds one to the run's
`compactions` and N to its compaction seconds. It sets nothing pending,
resets nothing and has no cap, and the cockpit submits no prompt after it.
Carry on from the compaction snapshot: in `plan`, resume
dagents:writing-plans from the spec and the plan file on disk (before
`attach`, the newest file in the plans directory whose `**Spec:**` line names
the spec); in `execute` and `final`, follow the After compaction steps of the
execution skill the plan's Execution line names, for the plan
`scripts/auto-run status` names. Its workspace, ledger and `git log` are the
authority; a handoff in this checkout can predate the run, so do not resume
from it. The next budget line measures the smaller session against the same
limit. A run that compacts again and again shows in `scripts/auto-run counters`.
A `/compact` sent while a turn is running ends that turn, as an interrupt
does, and the cockpit still submits nothing after the compaction. The session
then counts as idle, not as held by an Esc: after three minutes with no turn
the cockpit books a `stalled` row and prompts the run on, as it does for a
turn that ended without its sentinel line. An Esc still holds the run until
its owner prompts it, a `/compact` typed more than five seconds after it
included.

## The switch

Once the plan is reviewed and attached, the run moves to execution in a
cleared session; dagents:handoff does not end the run. In order:

1. When the spec's `## Decisions` holds a `Finish: <action>` line,
   `scripts/finish-choice set <action> --plan PLAN_FILE`.
2. dagents:handoff steps 0-3: reconcile background agents and shells, commit
   the plan and the spec, and write the handoff's notes file. Do not end the
   session.
3. `scripts/next-step --notes <notes> PLAN_FILE`, `<notes>` being the file
   step 2 wrote. Exit 5 means background work is still
   listed: run `scripts/in-flight`, wait for or stop each launch it lists, and
   run the same `scripts/next-step --notes <notes> PLAN_FILE` again; a second exit 5 runs
   `scripts/auto-run stop --reason "background work still running at the switch: <next-step's message>"`
   and ends as Stopping says. Any other nonzero exit means the handoff was
   not written: run `scripts/auto-run stop --reason "the handoff file could
   not be written"` and end as Stopping says.
4. `scripts/auto-run switch`, which also sets the phase to `execute`. It exits
   4 without an attached plan, or when the first prompt in the plan's handoff
   names another plan; on exit 4 or any other nonzero exit except 5, stop the
   run the same way. Exit 5 means another live session holds the plan's
   handoff and the run has already stopped: report the holder and end as
   Stopping says. On exit 0, end the turn with
   `Auto run: switching` as its last line.

The cockpit then runs `scripts/auto-run clear --phase`, clears the session and
binds the new one, sends that session's requests on the model and effort of
the plan's launch command without changing the user's settings, and submits
the plan's first prompt. Follow it in the new session. No ledger exists yet, so the
execution skill starts at its Setup, workspace first: `scripts/auto-run status`
says setup is due until `phase execute` runs from the execution workspace. A
switch is a phase transition: it never counts as a self-resume. A failure in
either stage is retried once in that stage; the second stops the run.

## Clears

In every phase a `handoff` budget line, or the cockpit's note, means the
same: finish the step in hand through its durable record (§The budget line),
run dagents:handoff, then `scripts/auto-run clear`, and end the turn on `Auto run: clearing`.
No phase holds the session. The step that hands off
owns the clear; dagents:handoff itself never runs it. A clearing or switching
message asks nothing: an undecided item goes up the ruling ladder (§Rulings)
or onto the register first.

- **`execute`, `final` and `finish`:** the handoff is the attached plan's,
  written by `scripts/next-step --notes <notes> PLAN_FILE`; its first prompt
  names dagents:resume-execution and the Next line. The lines of `final` and
  `finish` never say `handoff` (§The budget line); a clear from them works
  the same way.
- **`spec` and `plan`, before `attach`:** dagents:handoff writes a draft
  handoff, whose draft is the plan file once one is saved and the spec before
  that, and whose next action names the run:

      scripts/next-step --notes <notes> --draft DRAFT_FILE --next 'Continue dagents:writing-plans for the auto run `scripts/auto-run status` names'

  In `spec` the step in hand is the review round: its rulings recorded, its
  undecided items on the register and the spec saved, so a handoff never
  skips the rest of the spec review.
- **`plan`, after `attach`:** the switch follows at once and answers the
  `handoff` line (§The switch).

`scripts/auto-run clear` reads the first prompt and launch command
`scripts/next-step` wrote to the attached plan's handoff, the file
`scripts/next-step --target` names: the checkout the next session works in,
its first prompt naming that checkout. With no plan attached it reads the
newest handoff whose marker names this run's session.

A clear is one of four:

- **A handoff:** `scripts/auto-run clear`, a plain clear. It counts as a
  self-resume.
- **A plan that left inline mode before this change** (a ledger dagents:executing-plans' recovery.md sends to dagents:subagent-driven-development): `scripts/auto-run clear --phase`.
- **The switch** (§The switch): the cockpit runs `scripts/auto-run clear --phase` itself.
- **Finishing** (§Finishing): `scripts/auto-run clear --phase`.

The last three are phase transitions and never count.

**The self-resume cap** is the run's only loop guard. In `execute` the third
plain clear in a row without a completed task stops the run
(`3 self-resumes without a completed task`). In `spec`, `plan`, `final` and
`finish` no task completes, so a plain clear counts only when nothing
progressed since the previous one: no new ledger line, no new commit and no
newer saved draft. The third such clear stops the run
(`3 self-resumes in <phase> without progress`). A handoff's own writes count
as progress, so the sixth plain clear in one of those phases stops the run
whatever progressed (`6 self-resumes in <phase>`). Both counts restart when
the phase changes.

After the clear the cockpit binds the new session to the run the cleared one
owned: `scripts/auto-run rebind --to <new session> --run <run id>`; without
`--run` the command is a usage error (exit 2).

A saved plan moves through §The switch, where the cockpit runs the phase clear. A run
started under `autoRun=ask` also writes its plan in the session that wrote the
spec.

If `scripts/next-step` exits 4, do not run `scripts/auto-run clear`: the
handoff it would read is an older one. Run `scripts/auto-run stop
--reason "the handoff file could not be written"` and end as Stopping says.

If it exits 5, background work is still listed and nothing was written: run
`scripts/in-flight`, wait for or stop each launch it lists, and run the same
`scripts/next-step` command again, as §The switch step 3 does. A second
exit 5 runs
`scripts/auto-run stop --reason "background work still running at the clear: <next-step's message>"`
and ends as Stopping says; do not run `scripts/auto-run clear`.

When `scripts/auto-run clear` exits 0, end the turn with `Auto run: clearing`
as the last line, below the next-step block. The cleared session runs on the
launch command's model and effort: the cockpit sends its main-loop requests on
them and never writes them to the user settings. On exit 5 the run has stopped
at the self-resume cap: end with the next-step block alone, as Stopping says.

## Stopping

`scripts/auto-run stop --reason "<why>"` ends the run; without a reason it
ends as finished. Run it, then end as the attended flow would, when:

- your human partner asks you to stop;
- dagents:resume-execution would stop to ask (a worktree whose branch is
  gone, or the run's branch is gone);
- finishing hits one of its unattended stops (failing tests at its first
  step or on the merged result, a rejected push, a refused worktree removal);
- `scripts/next-step` exits 4 during a clear (see Clears).
- `scripts/next-step` exits 5 a second time during a clear (see Clears).

When `scripts/auto-run clear` exits 5, or the cockpit's prompt says the run
stopped, it has already stopped: end with the next-step block. A handoff
another live session holds stops the run the same way: `scripts/handoff claim`
(exit 3) and `scripts/next-step` (exit 7) run `scripts/auto-run stop --reason
"handoff <key> is held by <id8>"` themselves, so report the holder and ask. The cockpit
sends one Discord `blocked` notice when a run stops with a reason.

`scripts/auto-run stop --stale` stops every active run of the repository
whose owner session is gone, never the calling session's own, printing for each
one whole block before it settles the run's finish lock:
`auto-run: stopped <id> (<spec>) — owner session <session> is gone (<why>)`, a
`pending decision: <decision as compact JSON>` line per decision, a
`ruling: <ruling>` line per ruling with every
run of control characters made one space, and `auto-run: end of stop <id>`, the id left out
when it is not 1 to 64 of `A-Z a-z 0-9 . _ -`. A run file's decisions or rulings
that cannot be read still print the first and last lines, and decisions that
cannot be read add `auto-run: decisions unreadable` before the last. The listing it works from
makes every run of control characters in a run's session, id or spec one space, and
leaves out a run whose file path holds a line break or U+001F. Exit 3 with
`auto-run: no auto run has a gone owner` when there is none. The run's
`stopped` reason is `owner session <session> is gone (<why>; stopped by session <id8>)`,
or `(<why>)` with no calling session, and `stoppedBy` holds the calling
session's id; `auto-run resume` deletes `stoppedBy`. Its flags:

- `--dead` stops only a run whose owner is surely dead (`session_dead`:
  no session, ended, beat 30 minutes old, transcript idle, or an orphan run file); a gone
  run it leaves is printed `auto-run: gone, not dead: <id> (<spec>) — owner session <session>, <why>`.
- `--run ID`, repeatable, considers only the runs named; a named run whose
  beat is unreadable stays active, printed as a `gone, not dead` line, and an
  ID that names no run prints `auto-run: no auto run <id> here` on stderr.
- `--dry-run` prints `auto-run: would stop <id> (<spec>) — owner session <session> is gone (<why>)`
  for each run it would stop and changes nothing.

`auto-run cd-prefix [--dir DIR]` prints `cd '<dir>' && ` when DIR (default:
the run's checkout) is outside the directory the session started in, and
nothing otherwise. With `--dir` it needs no run: the pane's `↻ Resume run`
asks it for a stopped run's workspace. The checkout must be the top level of
the main checkout or of a linked worktree of the working directory's
repository, in both forms; anything else, a subdirectory or a directory that
only poses as a git dir included, is refused with exit 4 and no cd. The cd
names git's own top level, so a symlinked spelling is never printed.

The cockpit's closed-session notice shows only in a session with no active run of its own.

## Resuming

`scripts/auto-run resume [--run ID]` reactivates a stopped run and binds it to the
calling session, which needs a live cockpit, as `start` does. It keeps the
phase, base branch, plan, register, isolation, branch and run totals, sets the
stall, resume, failure and API-error counts to 0, starts the self-resume
cap again, clears the pending stage, and moves the stop to `stopHistory`
(`{reason, at, resumedAt}`). It records the resuming plugin's version and root
and prints the status line. Without `--run` it takes the one stopped run
this checkout can resume; with none here or several, it exits 4 with
`auto-run: pass --run <id> to choose the run to resume:` followed by the
candidates as `scripts/auto-run list` lines, and with no stopped run at all
it says `auto-run: there is no auto run to resume`.

It refuses with exit 4, naming why, when:

- the run is active, or it finished (stopped with no reason);
- the stop was a workspace guard or a carried path (`stoppedKind` `guard` or
  `carried`; for an older run, the reason `task-complete` wrote);
- a carried path was committed since the run's branch began, in any phase;
- in the execute phase once Setup is done, or in the final phase, a task step
  here would trip the guard (resume from the run's workspace), or the work is
  gone: an in-place run's branch, or a worktree run's plan worktree.

Exit 2 means this session has no live cockpit.

## Finishing

Finishing runs in a session of its own. At the entry of
dagents:finishing-a-development-branch, a run whose phase is not `finish` runs,
in order, `scripts/auto-run phase finish`, dagents:handoff steps 0-3 (do not
end the session), `scripts/next-step --notes <notes> PLAN_FILE` with the
notes file handoff step 3 wrote, and
`scripts/auto-run clear --phase`, and ends the turn with `Auto run: clearing`.
A commit in handoff step 2 moves HEAD and costs one suite run at finishing's
first step. `next-step`'s exits 4 and 5 are handled as §Clears says; a nonzero
`clear --phase` stops the run as §Stopping says. The cleared session arrives
through dagents:resume-execution with phase `finish`, and has no conversation
behind it: what the final review left open is in the ledger's parked and
`Ruling:` lines, the `final review residual` register rows, and the
workspace's `final-fix-report.md` and `final-rereview-report.md`, which exist
only when a fix wave or a scoped re-review wrote them, and its
`final-review-report.md`, `final-dedupe-report.md` and `lens-<id>-report.md`.
Read those that exist for Step 5b's findings and for the review's report.

Finishing reads `scripts/finish-choice next --plan PLAN_FILE` as its Step 4
does, into the base `scripts/auto-run status` names, and carries out `merge`,
`pr` or `keep` by name; `menu` keeps the branch, as `ask` and `wait` do. Where
a blocked case of [finish-preference.md](finish-preference.md) §Blocked cases
applies, it records the case with `--blocked` and ends as that table's last
column says: finished, with its ruling (`deferred-task`, `cannot-test`,
`deferred-rows`, `ui-proof`, `lock`, `no-base`, `workspace-busy`), or stopped,
with the reason (`staged`, `merged-red`, `git`). In a feature workspace or
lane the base is the workspace branch and the merge is `scripts/workspace
merge` in the workspace; a lane's run whose merge exits 6 is kept
`workspace-busy`, with the ruling `finish: kept the lane — <its message>`,
and ends finished: routing names the lane's merge once the workspace is idle. The `lock` case's ruling is `finish: kept the
branch — the primary was held by <holder>` or `finish: kept the branch — the
base holds a failed merge of <plan>`, the final message naming the holder.
The `Acceptance QA` line's `fail` and `flaky` counts are not read: they are
taken before the fix wave, a failure that survives it is a deferred `A<n>:`
row or a red test at finishing's first step, and one the fix wave fixed does
not keep the branch. A `pr` with base `none` opens its request against the
code host's default branch. No
menu. Its final message leads with the acceptance statements Acceptance QA
verified (and the UI proof), then one line for the heavy run (the ledger's
last `Heavy run:` line, any `skipped:` jobs a verdict named, and after a
`none` why the commands ran on this machine) and the check-time line
`scripts/usage-report` prints. It then lists every `Ruling:` ledger line, every line of
`scripts/auto-run ruling list`, every deferred row the run added,
every `demo` statement of the spec, every lens
named by a `final review lens-skipped <id> reason=<reason>` line in the ledger,
whatever its reason (final-review.md step 4 writes them; do not run
`scripts/lens-route --final` here, since after a merge its base..HEAD range is
empty), and, when the ledger's `Review depth:` line says `light`, every `test`
statement of the spec under `not verified (depth light)`.
Then the final message prints `scripts/auto-run counters` verbatim, then
the plan's usage summary from `<state>/sdd/usage-report-<plan>.json` in the
primary checkout (run `scripts/usage-report --plan PLAN_FILE --save` first when
the cleanup did not save it): the cost per completed task beside the
segment-only figure, and per task its turns, lookups, context growth and
seconds waiting on background work. When the save printed
`usage summary missing: <reason>` or wrote no file, print that line, or
`usage summary missing: not saved`, instead. Last comes the owner follow-up:
`Follow-up: update each repository's CLAUDE.md Compact Instructions to match
reference/session-budget.md §Compact Instructions for CLAUDE.md.` It runs
`scripts/auto-run stop` with no `--reason` before the next-step block: a
reason marks the run as stopped and sends a `blocked` notice.

## The finish lock

`scripts/finish-lock` serialises the writes several runs make in the primary
checkout. Every commit of a spec, register, plan or `.gitignore` names its
paths and stages and commits them in one command under
`bash <plugin-root>/scripts/finish-lock with --wait 540 -- bash -c 'git add -- <paths> && git commit -m "<message>" -- <paths>'`,
its message holding no backtick, `$`, `"` or `\` (the inner shell expands
them) and each apostrophe written `'\''`, in a Bash call whose `timeout`
is 600000, repeated on exit 4 until
`DAGENTS_FINISH_WAIT` seconds (default 3600) have passed. A local merge (Option
1 of finishing) takes the lock before the checkout of the base and releases
it once the merged result is green and the primary is back on its branch, or
fails it on a red result; the steps are in
[execute-choice.md](../skills/finishing-a-development-branch/references/execute-choice.md).
`scripts/finish-lock status` says who holds it, and `finish-lock clear`
frees a failed lock once a person has looked at the base.
