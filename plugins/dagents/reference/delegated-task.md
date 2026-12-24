# The delegated task loop

One task's dispatch, review, fix loop and complete line.
dagents:subagent-driven-development runs it for every task, and
dagents:executing-plans runs it for each task whose brief carries
`**Dispatch:** delegated`: a task carrying an `**Executor:**` line, which runs
on that executor's wrapper. A task the session implements itself and a judge
reviews runs §The session review loop instead.

## Contract

- **The caller holds** the plan workspace, the ledger, a brief file from
  `scripts/task-brief` (one task's, or in subagent mode a batch's), and a ruling
  seat it can dispatch, per its own The Ruling Seat section.
- **The loop writes** only lines of the shared ledger grammar
  ([subagent-driven-development](../skills/subagent-driven-development/SKILL.md)
  §The Ledger).
- **The loop returns** on the task's `complete` line or on a `BLOCKED` line. A
  budget `handoff` waits for the `complete` line.

## Seats

| Seat | Agent | Model argument |
|---|---|---|
| Implementer | The task's `**Implementer:**` agent, as `subagent_type` | None |
| External implementer | The task's `**Executor:**` line, via [executor-lane.md](executor-lane.md) | Set by the wrapper |
| Task reviewer | The seat `scripts/review-route PLAN_FILE --task <N>` prints (§3); its `fallback` when a Codex seat's status line is `TIMEOUT` or `FAILED`; say every substitution aloud. On a Codex host, a native judge at Astra high or above ([native-codex.md](native-codex.md)) | None |
| Scoped re-review | `dagents:judge-sonnet-high`; `dagents:judge-opus` for a subtle concurrency fix | None |

**Fleet agents take no `model` or `effort` argument.** The Agent tool's `model`
argument overrides the agent file's pinned model while `effort` keeps its
frontmatter value, and its `effort` argument (Claude Code 2.1.292 and later)
overrides the pinned effort while the model stays; either runs the agent at a
tier the ledger does not record.

General-purpose seats always take an explicit model:
[subagent-driven-development](../skills/subagent-driven-development/SKILL.md) §Seats.

**Turn count beats token price.** Wall-clock and context cost scale with how
many turns a subagent takes, and the cheapest models routinely take 2-3× the
turns on multi-step work. Use a mid-tier model as the floor for reviewers.

## 1. Dispatch the implementer

**Read the task's `**Executor:**` line first.** A task carrying one runs on
that CLI — follow [executor-lane.md](executor-lane.md)
§Dispatch — and the steps here are its fallback. A task without one takes
these steps directly.

For an `agy` task the dispatch first runs `scripts/lane-breaker`
([executor-lane.md](executor-lane.md) §Dispatch).

**Open the task with one call:**
`bash <plugin-root>/scripts/task-step start PLAN_FILE N` (a batch passes every
task number, `N M …`; a wave task adds `--wave K`; `start` records the
task's selected suite itself, below). It runs `task-brief`,
records BASE in `<workspace>/task-<N>-step.json`, writes the
assigned line (below), and writes `<workspace>/task-<N>-dispatch.md`:
[implementer-prompt.md](../skills/subagent-driven-development/references/implementer-prompt.md)
with the brief path, the report path and the plugin root filled in. It prints
at most 15 lines: the `subagent_type`, the dispatch file's path, the state it
recorded and the budget line (see the caller's Session Budget section). Every
later step reads that state file, so you never carry a SHA. Calling `start`
again for a task whose state file exists — a task resumed after a restart, a
dispatch repeated — keeps the recorded BASE, round and review head and writes
no second assigned line, so the review still packages every commit made since
the first dispatch; pass `--reset` only to discard the state and start over,
and say why on the ledger. A task with an
`**Executor:**` line prints `executor <id>: follow executor-lane.md
§Dispatch` and writes no dispatch file. Exit 3 means the plan has no such
task; exit 2 on a `Host: codex` plan sends you to *The steps by hand* below.

- **Choose the agent.** Read the task's `**Implementer:**` line. A name from
  the reserve table of [ladder.md](ladder.md) — any `xhigh` or
  `max` agent, or any Fable tier — is a human ruling: dispatch it as written
  and note `reserve tier`. See [escalation.md](../skills/subagent-driven-development/references/escalation.md).
- **Task checks and the suite.** `task-step start` selects the task's checks
  and records them as the step file's `suite`: the command text of each
  `Tier: task` gate of `<docs>/gates.md` that applies to the files the task
  names (a batch: the files of all its tasks), in manifest order, then the
  plan header's own `**Task check:**` command, joined with ` && `. A gate no
  script can run and judge (a `Repo`, a `Teardown`, or an `Evidence` other
  than `exit`) is left out: dagents:running-gates runs it before the final
  review. With nothing selected, `start` records no suite. The integration
  check is never a task check and no task number schedules it: the full
  suite runs once, at the final head.
  - Run that one joined command, character for character, as a single
    `bash <plugin-root>/scripts/suite-run --tier task -- bash -c '<selected suite>'`
    call beside the task review (§2): `verdict` finds its row by the joined
    key. The implementer runs only the focused tests that cover its change.
  - `task-step start --suite '<command>'` overrides the selection with a
    command you name, which a later `start` of the task keeps without the
    flag, and the first such call on a plan logs
    `Task <N>: Ruling: suite command — <command> — none`. `task-step review`
    and `task-step review --group` take `--suite <command>` with
    `--suite-base <sha>` the same way; `review --group` records them on the
    group's last member. `review` exits 2 when `--suite` comes without
    `--suite-base`, and when `--suite-base` is not the task's base or an
    ancestor of it. Normally `suites.tsv` already holds a row at the suite's
    base, so the comparison costs nothing, but when it has none, `verdict`
    runs the suite once there (for example after a fix round), bounded at
    3600 seconds (`TASK_STEP_BASE_TIMEOUT`). A fix round runs a suite only
    when the review of its task did.
  - A wave task's selected suite runs per task in its worktree. A wave's
    grouped tasks get none, because the check `wave check-due` names is
    theirs (§2).
- **Task brief:** `task-step start` extracted it to
  `<workspace>/task-<N>-brief.md` (see using-dagents §Session Budget). The
  brief stays the single source of requirements: the dispatch file tells the
  implementer to read it first, with the exact values to use verbatim, and it
  ends with the plan's Global Constraints and Contracts. Your Agent prompt
  holds only what the dispatch file cannot know: (1) one line on where this
  task fits in the project; (2) "your complete instructions are in
  `<dispatch file>`: read it first and follow it"; (3) interfaces and
  decisions from earlier tasks that the brief cannot know; (4) the
  ruling-seat verdicts in the ledger that bear on this task, copied verbatim
  (an ambiguity you notice in the brief goes to the seat as a `plan-conflict`
  item before you dispatch). Exact values (numbers, magic strings,
  signatures, test cases) appear only in the brief. Never make a subagent
  read the whole plan file. A brief whose task the seat split into
  `#### Part` units is dispatched one part at a time, in order, the prompt
  naming the part; its assigned line carries `; part <X>`.
- **Report file:** the dispatch file names it after the brief (brief
  `…/task-N-brief.md` → report `…/task-N-report.md`). The implementer writes
  the full report there and returns only status, commits, a one-line test
  summary, and concerns.
- **UI tasks:** a brief that carries `## UI/UX contract items` is a UI task
  (dagents:ui-ux). Say in the Agent prompt that the implementer renders the result
  through the project UI profile's harness before reporting, and that the
  report maps each cited ID to a screenshot path or a test name; a cited ID
  with no evidence is a spec ❌ at review.
- A dispatch prompt describes one task, not the session's history. Do not
  paste accumulated prior-task summaries ("state after Tasks 1-3") into
  later dispatches — a real session's dispatch hit 42k chars of which 99%
  was pasted history. A fresh subagent needs its brief, which already
  carries its task, the Contracts and the Global Constraints. Nothing else.
- The dispatch carries the no-subagents contract (it is in the
  implementer template): the implementer never dispatches subagents —
  not helpers, and never a reviewer. Review arrives from you, after the
  report.
- If an earlier task parked a finding in the area this task touches, carry
  a pointer to that ledger entry in the dispatch. If an earlier task's breaker
  carried a CONFIRMED-GAP to this task, the dispatch names the gap and the
  ruling's smallest unblocking change as part of this task's work, and its
  review checks that change.
- Dispatch the printed `subagent_type` with no `model` or `effort` argument
  and the prompt above. Never dispatch a `fork` implementer: it would inherit
  your whole context.
- Record the implementer's agent identity from the dispatch result — fix
  round 1 may resume it. `start` already wrote
  `Task <N>: implementer <agent> (assigned; base <sha7>)`, ending
  `; wave <k>)` for a wave task. When what you dispatch differs from that
  line, or needs a note it cannot know — an agent scored at dispatch, a
  substitute for an unavailable model, a reserve tier, a `#### Part` — append
  a new assigned line for it with the note (`; scored at dispatch`,
  `; reserve tier`, `; part <X>`), as an escalation does: the last assigned
  line decides.
- Never dispatch multiple implementation subagents in parallel (conflicts),
  except the tasks of one parallel wave, each in its own worktree
  ([parallel-waves.md](parallel-waves.md)).

**Dispatch problems are rulings.** Each is said aloud and logged as a
`Ruling:` line; none falls back silently and none stops the run:

| Problem | Ruling |
|---|---|
| No `**Implementer:**` line | Score the task with the rubric in [ladder.md](ladder.md), dispatch that agent, and note `scored at dispatch` on the assigned line |
| A name in none of [ladder.md](ladder.md)'s assignment, escalation or reserve tables (`impl-haiku`, `impl-opus-low` and `impl-opus-medium` appear only in the escalation table, and a human `**Override:**` may pin them) | Score at dispatch and dispatch the scored agent |
| The implementer's model is unavailable on this account | Same effort one model down; where none exists, the ladder successor — see [escalation.md](../skills/subagent-driven-development/references/escalation.md) |
| Fable unavailable inside a reserve chain entered automatically | `Task <N>: BLOCKED` with the reason — the Opus rungs below it already failed |
| An `**Executor:**` line the wrapper cannot run | `HANDBACK` to the `**Implementer:**` agent — see [executor-lane.md](executor-lane.md) §Failure rows |

## 2. Handle the report

Implementer subagents report one of four statuses, or none. Handle each appropriately:

**DONE:** In subagent mode, hold the task first:
`bash <plugin-root>/scripts/task-step hold PLAN_FILE N` (a wave task adds
`--head <task ref> --cwd <worktree>`, so the group review's tracked-file
check reads the task's worktree, where no sibling's merge moves HEAD). Exit 0 holds the task for its group review (§3a) and
writes its `awaiting group review` line; exit 4 means the task is reviewed alone: review it (step 3).
On a `Host: codex` plan no task is held: every task is reviewed alone (§3).
Inline mode never holds a task: it reviews every
task it delegates alone, including an `**Executor:**` task that
`review-route` grades `review=group`, so it goes straight to step 3, as a
batch does. `task-step review` packages the
diff and records `t0`, the time the cache rule in step 4 needs.

**DONE_WITH_CONCERNS:** The implementer completed the work but flagged doubts. Read the concerns before proceeding. If the concerns are about correctness or scope, pass them to the task reviewer with its other inputs; the review loop decides them. If they're observations (e.g., "this file is getting large"), note them and proceed to review: in subagent mode hold the task first, as DONE says, so a task `review-route` grades `review=group` waits for its group review. A correctness or scope concern takes a grouped task out of its group (below).

**The suite runs beside the review.** A task reviewed alone (`hold` exited 4,
every task inline mode delegates, a batch) starts its suite as soon as its
DONE or DONE_WITH_CONCERNS report is in. Run
`bash <plugin-root>/scripts/suite-run --tier task -- bash -c '<suite command>'` as a
background Bash command from the checkout's top level (a wave task: from its
`--cwd` worktree), at the task's head, and in the same turn run
`task-step review` and dispatch its seat (§3). `<suite command>` is the one
`task-step start` recorded as the step file's `suite` (§1: the selected task
checks joined with ` && `, or the `--suite` you passed), character for
character: `verdict` finds
the run by the quoted form `suite-run` records for that command, so a command
typed differently, or run from a subdirectory, is never found. A command that
holds a single quote writes each `'` as `'\''` inside `bash -c '…'`: the shell
hands `bash -c` the original text, so the recorded key is unchanged. Every
`bash -c '<command>'` form in dagents follows this rule. The report's
`## Verified` section lists the focused tests the implementer ran; this run is
the task's selected suite. The last `## Verified` section of the report is the current
evidence: a fix round appends its own. End the turn when only waiting remains,
and run `task-step verdict` only once both the seat's report and the suite's
completion notification are in. A suite still running at a handoff shows in
`scripts/in-flight`, and the next session starts it again. A held task starts
no suite now: its group's suite starts with the group review (§3a), and a
wave's grouped tasks get none, because the wave's merged check is their suite.
On a `Host: codex` plan `task-step` does not run: *The steps by hand* §2 starts
the suite.

A task whose step file records no suite (nothing was selected and no
`--suite` was passed) starts none.

**NEEDS_CONTEXT:** The implementer needs information that wasn't provided.
If the answer is mechanical - a path, a name, a value that the header, an
earlier task's report or the ledger already holds - supply it and re-dispatch
the same agent, and log `Task <N>: Ruling: supplied <what> — <where it came
from> — none`. Anything else is a question about what the plan means: send it
to the ruling seat as a `blocked-plan` item and re-dispatch with the verdict.
You never answer a requirements question from your own reading of one brief.

**BLOCKED:** The implementer cannot complete the task. Assess the blocker:
1. If it's a context problem, provide more context and re-dispatch the same agent
2. If the task requires more reasoning, re-dispatch on the successor rung and write a new assigned line — see [escalation.md](../skills/subagent-driven-development/references/escalation.md)
3. If the task is too large, send a `blocked-plan` item; a split is the seat's CONFIRMED-GAP naming it, logged as a `Ruling:` line
4. If the plan itself is wrong, send a `blocked-plan` item to the ruling seat and carry out its verdict; an AMEND re-dispatches from a fresh brief

**A grouped task that does not report a plain DONE:** a task `review-route`
grades `review=group` that reports BLOCKED, NEEDS_CONTEXT, or
DONE_WITH_CONCERNS with a correctness or scope concern leaves the group and is reviewed alone (step 3), even when it later reports DONE. The group reviews
once its remaining members are held.

**Still listed after its report:** on Claude Code, an implementer that left a
shell or agent of its own running stays listed after it reports, whatever its
status, and its notification says it "stopped with background work of its own
still running". Once you have acted on the report, stop it with `TaskStop`
(its report stands) so nothing it left keeps running into a handoff or the
finishing menu. `scripts/in-flight` lists any you missed.

**No status line:** the reply carries no `**Status:**` line, usually because
the implementer ended its turn on a progress note that announces a next step
instead of taking it. A reply without a status is not DONE, whatever it says
was finished. If the report file carries a status, act on that one. Otherwise,
while your harness can send another message to the live agent and its id is
still in your context, send it one message naming what is still open - the
brief's unfinished steps and whatever the reply said comes next - telling it to
continue, or to report BLOCKED with what blocks it; say the continuation aloud.
If the reply says a command or subagent it started is still running, let that
finish first: wait as subagent-driven-development's Waiting on dispatched
subagents says (on Claude Code, end the turn; on Codex, bounded `wait_agent`
stretches), and stop it with `TaskStop` if it outlives the rung's bound.
After two continuations with no status, handle the task as
BLOCKED with the reason `no report after two continuations`. When you cannot
message the agent, dispatch the same agent fresh with the brief path, the
report-file path and `git log <base>..HEAD` as what the earlier run committed.

**Never** ignore an escalation or force the same model to retry without changes. If the implementer said it's stuck, something needs to change.

## 3. Review the task

Per-task reviews are task-scoped gates. The broad review happens once, at the
final whole-branch review. Never skip the task review, and never accept a
report missing either verdict — spec compliance AND task quality are both
required. Implementer self-review never replaces the task review; both are
needed.

- **One call does the plumbing:**
  `bash <plugin-root>/scripts/task-step review PLAN_FILE N` (all of a batch's
  task numbers for a batch; a wave task adds `--head <task ref>` and
  `--cwd <worktree>`, see [parallel-waves.md](parallel-waves.md)). It packages the diff from the base
  `start` recorded to HEAD — never `HEAD~1`, which silently truncates
  multi-commit tasks — and records the review head and `t0`. It runs
  `scripts/codex-gate`, `scripts/review-route PLAN_FILE --task <N>` and
  `scripts/lens-route PLAN_FILE --task <N>`, and writes
  `<workspace>/task-<N>-review-prompt.md`:
  [task-reviewer-prompt.md](../skills/subagent-driven-development/references/task-reviewer-prompt.md)
  with every placeholder filled in, the diff file, the plugin directory and
  each lens's `criteria=` path among them (a task with no lens has no lens
  section). It runs the mechanical checks below, and for a Codex seat also
  writes the Codex prompt. It prints at most 15 lines: the seat and its prompt
  file, for a Codex seat the runner command and its timeout, the check lines,
  the state it recorded and the budget line. The diff never enters your own
  context, and a reviewer is never dispatched without it.
- **The seat:** dispatch the `seat:` line's `subagent_type`, with no `model`
  or `effort` argument, and the prompt "your complete instructions are in
  `<prompt file>`: read it first and follow it". When a judge seat returns
  and the suite's notification is in (§2), run
  `bash <plugin-root>/scripts/task-step verdict PLAN_FILE N` with the
  review's task numbers, and act on its digest. Always start `verdict` as a
  background Bash command and end the turn until its notification arrives: it
  may run the suite once at the base commit after a red suite (up to an hour),
  and it runs every `baseline` cannot-verify item (up to ten minutes each);
  each run takes as long again for a **Worktree setup:** command in the plan
  header.
  You never read the report, so you cannot tell beforehand that a `baseline`
  item is there, and a foreground `verdict` that the Bash tool times out writes
  no fix file and no digest.
  Never Read the report file yourself: the digest carries the verdicts, the
  scores, one line per Critical or Important finding and the cannot-verify
  items, and verdict has already written the fix file and logged the Minor
  findings. A `codex:light` seat that reviewed writes no report: read its JSON
  as Codex seats below says. A Codex seat's line names
  both prompt files, `seat: codex:light prompt: <Codex prompt> fallback:
  <judge> prompt: <judge prompt>` or `seat: codex:heavy+judge-opus prompt:
  <Codex prompt> then: dagents:judge-opus prompt: <judge prompt>`: run the
  Codex seat as below, with the judge after `fallback:` as the seat when it
  fails and the judge after `then:` as the risk 3 second pass. Both judge
  prompts are already written, so you never run `review-route` again for
  them. Run `scripts/codex-gate --refresh` before `task-step review` when
  Codex may have come back since an earlier off answer, such as after a
  login, because an off answer is kept for the session. A `gate:` line right
  after the digest's first line carries the gate's answer when the route was
  `reason=codex-off` or the gate answered `source=probe`; say it aloud when
  it ends `source=probe`. A task without an `**Executor:**` line
  whose `seat:` line names a judge was routed with `reason=codex-off`: the
  review surface is off for this session, no Codex seat runs, and the seat
  clause records `(codex off — <reason>)` with the `reason` on the `gate:`
  line (`untrusted` when it printed `usable=true`). When the `seat:` line
  ends `(review-route exited <N>: …)`, `review-route` failed but
  `task-step review` still wrote the complete judge prompt: dispatch the
  `dagents:judge-opus` seat it names as printed, and say why, quoting that
  note. If `task-step review` itself exits 2 (a `lens-route` failure, a bad
  `--base`, `--head` or `--cwd`, an unexpanded placeholder, or a checkout
  whose tracked files it cannot record for the verdict check), it printed
  no digest and left its state file unchanged; any prompt file it left is
  stale: take *The steps by hand*. Exit 6 with `has no commit since its base`
  means the implementer's work is not at the reviewed head: find it (another
  branch, another worktree, uncommitted) and bring it there. A task that
  rightly changes no file has nothing to review: write `unreviewed` where its
  complete line says `review clean`, and why.
  Codex hosts are the exception: `review-route --task` exits 2 on every `Host: codex`
  plan, and the seat is a native judge at Astra high or above
  ([native-codex.md](native-codex.md)).
- **Lenses:** the prompt file already carries each `lens-route` line's
  `criteria=` path. A Codex seat gets no lens files: on a risk-3 task the
  Claude judge beside it reads them. On a `Host: codex` plan `lens-route`
  exits 2; choose the lenses as [native-codex.md](native-codex.md) says.
- **Reviewer inputs:** the brief file (it ends with the plan's Global
  Constraints and Contracts — the reviewer's attention lens), the
  implementer's report file, and the diff file, all named in the prompt file. Never tell the
  reviewer which lane produced the diff: a judge that knows the author scores
  the author.
- Do not add open-ended directives like "check all uses" or "run race tests
  if useful" without a concrete, task-specific reason
- Do not ask a reviewer to re-run tests the implementer already ran on the
  same code — the implementer's report carries the test evidence, and the
  suite run of §2 covers the rest
- Do not pre-judge findings for the reviewer — never instruct a reviewer to
  ignore or not flag a specific issue. If you believe a finding would be a
  false positive, let the reviewer raise it; the review loop and, at the
  cap, the ruling seat decide it. If the prompt you are writing contains "do not flag," "don't treat X
  as a defect," "at most Minor," or "the plan chose" — stop: you are
  pre-judging, usually to spare yourself a review loop.

**Scores are additive.** The verdict digest carries the spec and quality
verdicts and the four scores — spec, scope, verification, quality — each 1 to 20 against
[task-review.md](../criteria/task-review.md). Read them as bands: **1-8
fails**, and the reviewer names its cause in a Critical or Important finding,
which starts the loop; a 1-8 score with no such finding is recorded on the
complete line, as a borderline one is, for the final review to triage;
**9-13** is borderline, recorded on
the complete line for the final review to triage, never settled by you;
**14-20 passes**. The verdicts still drive the loop; a report that drops a
verdict line is malformed: `task-step verdict` exits 5 on it (When
`task-step verdict` fails).

**Mechanical checks.** `task-step review` also checks the commits from the
base to the review head and prints `check identity:` and `check attribution:`
lines, each `clean` or the short SHA and what it found: an author or committer
that differs from `git config user.name` and `user.email`, or a
`Co-Authored-By:` or `Claude-Session:` trailer, or a line beginning
`Generated with`. A check that
found something is a finding for the fix loop. A reviewer's cannot-verify item
that a `clean` line answers is settled without a seat (subagent-driven-development,
The Ruling Seat).

**The suite line.** When the step file records a suite command, the verdict
digest carries exactly one `suite:` line, read from the run §2 started:

- `suite: pass (clean|dirty)`: nothing more to do. A `dirty` run counts: your
  own ledger lines leave the tree dirty, and the tracked-file check already
  guards the reviewed state.
- `suite: red (<k> failing, <b> baseline)`: each failing line that the base
  commit does not also fail is an Important finding,
  `suite: <failing line> fails at <head7>`, in the fix file, and `fix:` names
  that file. Only a base failure excuses a failing line. `verdict` reuses, in
  order, a `suites.tsv` row at the base commit in the checkout's state, then
  `<workspace>/task-<N>-base-failures.txt`, and only then runs the suite once
  at the base commit in a temporary worktree (after the header's
  `**Worktree setup:**`, bounded at 3600 seconds, or
  `TASK_STEP_BASE_TIMEOUT`), keeping that file and
  `<workspace>/task-<N>-base.log`. A base run that times out leaves
  `<workspace>/task-<N>-base-timeout`: later calls do not run it again, and
  every failure counts as new. A base that fails with no recognised test line
  counts as the one line `command exit <code>`, as the head does. A task held
  in a sequential group is compared with the group's first member's base,
  because each later member starts at the previous member's head. With `k` at 0
  every failure is a base failure, and the task may complete. A suite run that
  was cut short (exit 124, or 126 and up) adds the finding
  `suite: suite did not finish (exit <code>) at <head7>` whatever its partial
  log shows.
  Every failing line that is not a base failure is in the fix file, however
  many; the digest shows the first 20 and then
  `suite: <k> more failing lines in <fix file>`.
  Past round 2 `verdict` writes no fix file, and that line reads
  `suite: <k> more failing lines in the suite log <log>`: the log holds every
  failing line, base failures included.
- `suite: not run (<command>)`: no run was recorded at the review head, and
  `verdict` exits 7 with no fix file. Run the suite (§2) at the review head
  and call `verdict` again.
- `suite: none recorded`: no task check was selected for the task and no
  `--suite` was passed. `verdict` exits 0, and the task may complete.

The reviewer's
`cannot-verify: exists <path|symbol> at <base|head>, expect <present|absent> — <why>`
and `cannot-verify: baseline <command>, expect <pass|fail> — <why>` items are
answered by `verdict` itself: `exists` by `git cat-file -e` (a path) or
`git grep -nwF` (a symbol) at the named commit, `baseline` by running the
command at the task's base commit as the suite is run there (log
`<workspace>/task-<N>-baseline-<k>.log` for the k-th). A file at the
repository root is written `./<name>`, so it is read as a path and not as a
symbol. A `baseline` command runs only when the plan names it: the step file's
suite command, the plan header's `**Integration check:**` command, or the first
code span of one of the task's `Run:` or `**Check:**` lines, byte for byte
after trimming. `verdict` runs the plan's copy of the command, never the seat's
text. A plan-named command still runs on the controller host, unsandboxed and
with your rights, as the suite is run there. Any other `baseline` command is
not run: it stays for the ruling seat, its digest line ending
` (command not named in the plan)`. Review seats can write only their report
files, the `-report.md` path under `.dagents` that the dispatch names or that
the "Write your full report to" line of its prompt file names (the cockpit
refuses any other write), so a seat cannot add a command to
the plan, its amendments or the step file. An item whose check could not
run (an unknown commit, a git error, a command that timed out or was not
found) stays for the ruling seat. An answer that matches
`expect` is logged
`Task <N>: Ruling: cannot-verify — settled by task-step check <exists|baseline> — <evidence>`
and the item does not appear in the digest, so no seat sees it. An answer
that does not match is an Important finding, file `cannot-verify`, line 0,
`<check>, expect <answer> — got <evidence>`, in the fix file, and `fix:`
names that file as for a reviewer finding. An item without `expect`, in any
other form, or whose check could not run, stays a `cannot-verify:` line for
the ruling seat.

**When `task-step verdict` fails.** Exit 5 means the seat wrote no report,
or one outside the grammar (a line under Findings or Cannot verify that is
neither a bullet nor its indented detail nor, under Findings, the
`(<k> more Minor left out)` line; a finding line under any other heading;
or a `spec: fail`,
`quality: changes` or `fix round: open` with no Critical or Important
finding), and stderr says which; exit 6 means a tracked
file in the reviewed checkout changed during the review, or HEAD moved, and
stderr names the files and the checkout. On exit 6 a mismatch proves drift,
not authorship: a review seat can write only its report, so a change is
usually another writer's. Read `git -C <checkout> diff -- <file>` for each
named file and run a file's `restore:` command only when the review seat made
that change, and nothing broader. Keep every other change as it is and name it
to your human partner (in an auto run, on the pending list). The verdict
compares the checkout with the snapshot the review step recorded, so a kept
change, or a moved HEAD, fails every later verdict until that snapshot is
taken again: once the checkout is quiet, run `task-step review PLAN_FILE N`
again before the re-dispatch. It records the checkout as it now is and removes
the old report, its prompt file is the one to re-dispatch, and the verdict
after it is a plain `verdict`, without `--rereview`, at any round. A file that
was already dirty at review time
holds uncommitted edits HEAD lacks, so `git checkout --` would discard them.
Then, either way, log `Task <N>: Ruling: review seat <seat> <wrote no
report | wrote a malformed report | changed <files>> —
restored the seat's changes and re-dispatched once
— none`, delete the report file, and re-dispatch the same seat once with the
same prompt file.
A second failure dispatches the route's fallback judge:
the judge after `fallback:` on the `seat:` line when it names one, otherwise
`dagents:judge-opus`, a fresh dispatch even when the failed seat was
judge-opus; say so. A third failure is `Task <N>: BLOCKED — review seat —
no usable report after three dispatches`. Exit 6 with
`run task-step review … first` means the review step never ran: run it.
Exit 7 is not a seat failure: it means the suite has no record at the review
head, so write no `Ruling:` line and re-dispatch no seat; run the suite and
call `verdict` again. Exits 5 and 6 are checked before 7.

**Codex seats.** `task-step review` wrote the task-reviewer prompt for Codex,
as [executor-lane.md](executor-lane.md) §Codex task review
seats describes, to `<workspace>/task-<N>-review-codex-prompt.md`, and printed
the runner command and its `timeout` (the command's `--cwd` is your checkout's
top level, or the `--cwd DIR` you passed to `task-step review`). Run that
command as a background Bash
call with `timeout` = (row bound + 120) × 1000 ms: 2520000
for `--tier light`, 5520000 for `--tier heavy`; its shape is:

```bash
bash "<plugin-root>/scripts/run-codex-review.sh" --kind task --tier <light|heavy> \
  --cwd <worktree-root> --out <workspace>/task-<N>-review-codex.json \
  --prompt <workspace>/task-<N>-review-codex-prompt.md
```

`codex:light` is `--tier light`; `codex:heavy+judge-opus` is `--tier heavy`. Read the runner's status line and take its word: `OK` and
`FALLBACK` are a seat that reviewed — on `FALLBACK`, or a `--tier heavy` line
naming `gpt-6.2-sol/xhigh` with `status=OK`, say the substitution aloud — and
`TIMEOUT or FAILED` is a seat that did not: dispatch the route's `fallback`
seat (the judge after `fallback:` on the `seat:` line `task-step review` printed) with the judge
prompt file, say so with the runner's reason, and
never re-dispatch the Codex seat. The runner has already applied its own one-shot
fallback, so a second attempt here would turn one refused run into two. A
`FAILED` whose reason reads `codex is off for this session` is the same case:
the runner's own gate refused, or a quota error turned Codex off for the rest of
the session, so the next task's `review-route` names Claude seats. Read a
Codex review from its JSON — `spec_verdict` (`compliant` or `issues`),
`task_quality` (`approved` or `needs_fixes`), the four scores, `findings` and
`cannot_verify` — and apply the bands, the cannot-verify route and the fix loop to it
exactly as to a judge's report.

**Risk 3.** On `primary=codex:heavy+judge-opus`, run the Codex seat
first, then dispatch `dagents:judge-opus` with the judge prompt file, whose
Second Pass section already names the Codex seat's `--out` path. The task's
verdicts and scores are the judge's. Its findings,
plus every Codex finding it marks CONFIRMED, drive the fix loop; each CONFIRMED
cannot-verify item goes to the ruling seat as a `cannot-verify` item.
A report whose `## Codex findings` section is not its last formed its own
review after reading Codex's; `task-step verdict` exits 5 on it. If the Codex seat produced nothing, dispatch the judge with the
same prompt file and one added line, "No Codex review file exists: skip the
Second Pass section", and say so. This replaces the three-seat average earlier
versions used for risk 3.

The digest's `cannot-verify:` lines are requirements
that live in unchanged code or span tasks. These do not block the rest of the
review, but each goes to the ruling seat as a `cannot-verify` item before
the task completes, unless a mechanical check settles it: the seat holds
the plan and cross-task context the reviewer lacks. A CONFIRMED-GAP is a
failed spec review — it enters the fix loop with the other findings.

## 3a. Review a group

A task held in §2 is reviewed with other held tasks in one judge dispatch. In
sequential mode held tasks accumulate, and the group review runs
when 4 tasks are held, before you dispatch a task `review-route` reviews alone, and after the plan's last task.
Run `review-route PLAN_FILE --task <next>` to read the next task's tier before
dispatching it. A parallel wave reviews its grouped tasks as
[parallel-waves.md](parallel-waves.md) §3 says. Once the group review is
triggered, no new task is dispatched until the group is clean, and
fixes inside a group run one task at a time.
On a `Host: codex` plan no task is held: every task is reviewed alone (§3).

- **One call does the plumbing:**
  `bash <plugin-root>/scripts/task-step review --group PLAN_FILE N M …`,
  naming every held task. It packages each member's diff from its base to its
  held head, one section per task, writes the prompt from
  [group-reviewer-prompt.md](../skills/subagent-driven-development/references/group-reviewer-prompt.md),
  runs the mechanical checks for every member, and prints the `seat:` line,
  the check lines, the state it recorded and the budget line. Dispatch the
  `seat:` line's judge as §3 says for a judge, with the prompt "your complete
  instructions are in `<prompt file>`: read it first and follow it". In
  sequential mode start the group's suite (§2) once, in that same turn, at the
  last held member's head: it is the suite the last member's step file
  records, and a group whose last member records none starts none; a wave's
  group gets none. When the
  group's seat returns and that suite's notification is in, run
  `bash <plugin-root>/scripts/task-step verdict PLAN_FILE N M … --group`
  with every member's number and act on its digest: it reads
  `group-<list>-review-report.md`, prints one verdict line per member
  (`Task <N>: spec …; quality …; scores …`), writes one fix file per member with a
  Critical or Important finding, and logs each member's Minor findings. A
  member's fix round is read alone with
  `task-step verdict PLAN_FILE N --rereview <R>`. A group never gets a Codex
  seat.
- **The report** holds one block per task. Apply §3's verdicts, score bands,
  cannot-verify route and plan-conflict route to each task on its own, and §4's Minor
  rule (`Task <N>: minor (deferred): …`).
- **Fix rounds.** A member with findings enters §4's fix loop with the fix
  message `<workspace>/task-<N>-fix-<R>.md`, and is re-reviewed with
  `bash <plugin-root>/scripts/task-step rereview PLAN_FILE N` and no `--base`:
  `review --group` recorded the group head as its review head, and
  each member's re-review moves that head on, so a fix diff holds only that
  member's fix. A group runs at most two fix rounds. After each round append
  the group line (subagent-driven-development §The Ledger): one clause per
  member, and in its `commits` clause one `<a7>..<b7> (Task <N>)` range per
  member fixed in that round, in sequential and wave mode alike. Findings
  still open after round 2 go to the breaker as §4 says. Members write no
  `Task <N>: fix round` lines: the `Group` line is their round record. A group
  with a round line is never reviewed again: `review --group` refuses its
  members (exit 4), and its later rounds are member re-reviews.
- **Completion:** each member gets its own `complete` line once the group is clean, or once the breaker has ruled on its open findings (§5).

## 4. The fix loop

The loop triggers when the digest shows `spec: fail`, any Critical or Important
finding line, or a cannot-verify item the ruling seat confirmed as a gap.

Before the loop starts, two routes leave it immediately:

- `task-step verdict` records Minor findings in the progress ledger
  (`Task <N>: minor (deferred): <file>:<line> — <one-liner>`); point the final
  whole-branch review at that list so it can triage which must be fixed
  before merge. A roll-up nobody reads is a silent discard. Minor findings
  never enter the loop.
- A finding labeled plan-mandated (its digest line's one-liner begins
  `plan-mandated:`) — or any finding that conflicts with
  what the plan's text requires — goes to the ruling seat as a
  `plan-conflict` item before you act on it; delete its bullet from the fix
  file before the fix dispatch. Do not dismiss the finding
  because the plan mandates it, and do not dispatch a fix that contradicts
  the plan without the seat's verdict in the ledger.

Everything else enters the loop. A fix round is one fix dispatch plus one
scoped re-review. Two rounds at most per task:

**Round 1 — resume or re-dispatch by cache state.** Resuming keeps the
implementer's context, but a cold resume re-writes that whole context into the
cache. Resume only when all of these hold:

- your harness can send another message to the live agent, and its agent id is
  still in your context (compaction loses it — then the answer is always fresh);
- and either `t1 − t0 < 300` seconds, or the implementer's context is under
  about 100k tokens.

`t0` is the one on the latest `state:` line a `task-step` digest printed; `t1`
is `date +%s` from a dedicated Bash call immediately before you decide.
The context figure is the token total the Agent tool reported when the
implementer finished; if no such figure was reported, the time test decides
alone. Otherwise dispatch a fresh copy of the same agent carrying the brief
path, the report-file path, and the findings — the report file is the
persistent memory either way — and note `fresh (<why>)` on the fix-round line.
That is not an escalation.
A task on an external executor resumes that executor's own session instead
— see [executor-lane.md](executor-lane.md) §Resuming an executor task.

**Round 2 — a fresh dispatch on the successor rung.** For a dispatched
implementer (the session review loop has its own rounds), dispatch a fresh
implementer on the successor rung from [ladder.md](ladder.md)'s escalation
table, with the brief path, the report-file path, the open findings, and this
framing: "A prior implementer attempted this task [N] times; you own it now.
Read the report file for what was tried." A finding round 1 did not close
usually means the implementer cannot see its own problem — fresh eyes and a
capability bump in one move.
When the successor is `SPLIT`, round 2 is a fresh dispatch of the same rung (`impl-opus-high`):
a split is reached only through the breaker's AMEND (below).
A reserve-tier task takes its reserve successor from ladder.md's reserve
table; `impl-fable-max`, whose successor is `BLOCKED`, writes
`Task <N>: BLOCKED — impl-fable-max exhausted — <what a human must decide>`
instead of a round 2. An external task's round 2 is a `HANDBACK` to its
`**Implementer:**` agent ([executor-lane.md](executor-lane.md)).

**Split and reserve.** A split follows a tripped breaker: a finding still
open after round 2 on `impl-opus-high` goes to the breaker, whose AMEND may
rewrite the task's body into `#### Part A` / `#### Part B` units under the
same number, which you apply with `scripts/plan-amend` and dispatch in order,
one part per dispatch. A task is split once: a part on `impl-opus-high` takes
its reserve successor `impl-opus-xhigh` at round 2, said aloud. Both splits
and reserve entries are `Ruling:` lines. The details are in
[escalation.md](../skills/subagent-driven-development/references/escalation.md).
On a Codex host the rungs are not these: escalation, the single split and the
reserve chain all come from the `codex-v5` selector
([native-codex.md](native-codex.md) §Selector contract), which the caller runs
through `scripts/select-native-tier.sh`. A Codex host keeps its five-round cap (`review_cap: 5`) from [codex-routing.json](codex-routing.json).

On a `Host: codex` plan the loop keeps five rounds: rounds 1-3 resume the recorded implementer by Round 1's cache rule, rounds 4 and 5 are fresh dispatches of the pair the selector returns for an `escalate` request, the Codex ledger line is `Task <N>: fix round <R>/5 (…)` with the fields above, and the breaker trips when round 5's re-review still leaves findings open; neither host reads a progress reading.

**Every round, either way:** the implementer fixes, re-runs the tests
covering the amended code, appends its fix report to the same report file,
and returns the short contract. Before re-dispatching the reviewer, confirm
the fix report contains the covering tests, the command run, and the
output; dispatch the re-review once all three are present. Name the
covering test files in the fix message — a one-line fix does not need the
whole suite. The task's suite is yours: when the fix is committed, start it at
the new head as §2 says (only when the step file records one) and run
`rereview` in the same turn, so the fix head
has its own suite run beside its re-review.

**The fix message** is the file `<workspace>/task-<N>-fix-<R>.md`, `R` being
the round you are starting (1 for the first). Its first lines are one bullet
per open finding, `- <file>: <finding one-liner>`, then a blank line, then
what the implementer needs: the finding's detail, the ruling's smallest fix,
the covering test files. Send the implementer, resumed or fresh, the file's
path rather than its text.
`task-step verdict` writes its bullets from the report, each `<file>`
carrying the finding's `:<line>`, with the severity lines after the blank
line; append the ruling's smallest fix and the covering test files below
them. Write the file yourself only for findings no report holds: a
mechanical check's finding, a CONFIRMED-GAP from the ruling seat, or a
Codex seat's JSON review. `task-step rereview` reads the bullets for the
findings list and the skip rule, so write the file before you call it.

**The re-review is scoped.** Run
`bash <plugin-root>/scripts/task-step rereview PLAN_FILE N` (with `--covered`
under the skip rule below). It packages the fix diff from the review head it
recorded last to HEAD, records the new review head, adds one to the
recorded round, and writes
`<workspace>/task-<N>-rereview-<R>-prompt.md`:
[re-review-prompt.md](../skills/subagent-driven-development/references/re-review-prompt.md)
with the findings from your fix message, the brief, the report file and the
diff path filled in. It prints the seat and that file; dispatch the seat with
the prompt "your complete instructions are in `<prompt file>`: read it first
and follow it". It prints `dagents:judge-sonnet-high`; for a subtle
concurrency fix dispatch `dagents:judge-opus` with the same file and say so.
The task review and the re-review keep the seats the route and `rereview`
print whatever the session's model: `scripts/seat-floor` is not run for them.
When the seat returns, run
`bash <plugin-root>/scripts/task-step verdict PLAN_FILE N --rereview <R>`.
Its `fix round:` line says whether the round closed; its finding lines are
every finding still open, new breakage in the fix diff included, and it has
written them to the next round's fix file. After round 2 it writes no fix
file and its `fix:` line reads `breaker (round 2 of 2; …)`: send those
findings to the breaker. The re-reviewer's out-of-scope
issues reach the ledger as deferred Minor findings and never extend the loop.

**The skip rule.** Pass `--covered` only after confirming that the fix report
names the covering tests, the command and passing output. With it,
`rereview` skips the re-review when exactly one finding is open, the fix
changes at most 3 lines (added plus deleted, test files included) and touches
that finding's file, and the task is not risk 3. It prints
`re-review: skipped (<n> changed lines, 1 finding, <file>)` and writes no
prompt: count the finding addressed, dispatch no seat, and write the fix-round
line with `re-review skipped (<n> lines)`. A skipped re-review still counts
as its round. Without `--covered`, or in any other case, the re-review runs.
When the step file records a suite, `--covered` also needs the suite run at
the fix head to have finished: pass it only after that run's notification is
in. `rereview` then skips only when the fix head's suite passes or fails with
base failures only; otherwise it prints
`re-review: not skipped (suite <red|not run>)` and writes the prompt as it
does without `--covered`. A red fix-head suite can make `--covered` run the
suite once at the base commit, which takes up to an hour
(`TASK_STEP_BASE_TIMEOUT`), and as long again for a **Worktree setup:**
command in the plan header: start `rereview --covered` as a background
command and end the turn.

**After each round,** append to the ledger:
`Task <N>: fix round <R>/2 (<X> addressed, <Y> open — <finding one-liners>; commits <a7>..<b7>[; re-review skipped (<n> lines)]; resumed | fresh (<why>) | escalated <old> -> <new> | HANDBACK to <agent>)`

Never fix a dispatched implementer's findings yourself in the controller
session — your context stays clean for coordination, and controller fixes skip
review. In the session review loop the fixes are the session's own.

**The breaker.** When round 2's re-review still leaves findings open, stop
dispatching and send every open finding to the ruling seat in one `breaker`
dispatch. The seat parks a finding that is wrong, contestable, or real but
built on by nothing downstream; returns CONFIRMED-GAP with the smallest
unblocking change for one a later task builds on; AMEND for a plan defect;
and BLOCKED when every path forward is a guess. Carry out each verdict (see
the caller's The Ruling Seat section). Parking a structural failure silently lets every dependent
task build on it, which is why the seat, not you, decides.

Send findings to the breaker only at the cap. Ending a loop earlier is
pre-judging with a different name. Every verdict is a ledger entry — a silent
discard is forbidden.

## 5. Complete the task

A task is marked complete only after `task-step verdict` passes: its digest
shows `fix: none` and a `suite:` line that is `pass`, `red` with 0 failing
or `none recorded`. A `suite: not run` (exit 7) or a `red`
with failing lines leaves the task open, and the fix loop (§4) or a suite run
(§2) comes first.

When the review comes back clean — or every open finding is parked, or
confirmed and carried into a later task, with a ruling at the cap — append the
completion line to the ledger in the same message as your other bookkeeping.
A confirmed gap goes to the next task that depends on this one; with none, to
the next task in plan order; after the last task, to the final review, written
`carried to final review`, where it is a confirmed finding:

- `Task <N>: complete (commits <base7>..<head7>, review clean; scores spec 17 / scope 18 / verification 15 / quality 16, seat <seat>) — done: …; verified: …; remaining: none; discovered: …; assumptions: …`
- `Task <N>: complete (commits <base7>..<head7>, <K> parked, <C> carried to Task <M>; scores …, seat <seat>) — …; remaining: <parked and carried one-liners>; …` after a tripped breaker; drop the `carried` clause when nothing was
- end the scores clause with `, seat <seat>`: `codex gpt-6.2-sol/xhigh`,
  `codex gpt-6.2-astra/xhigh+judge-opus`, or the judge's short name, followed by
  ` (codex <STATUS> — <reason>)` when it replaced a Codex seat, or by
  ` (codex off — <reason>)` when §3's `gate:` and `seat:` lines say Codex is off
- a group member's complete line (§3a) takes its `commits` range from its
  `awaiting group review` line and ends its scores clause
  `, seat <judge> (group <list>)`

In an auto run, run `scripts/auto-run task-complete`, then the Fable batch when
`scripts/auto-run decision list` prints anything.

**Release the worktree when the task is complete.** A task that ran on an
external executor and reached a reviewed complete line no longer owns its
worktree:

```bash
bash "$(bash "<plugin-root>/scripts/executors" path <id> wrapper)" \
  --cwd <worktree-root> --task-id <stable-task-id> --release
```

`<id>` is the first token of the task's `**Executor:**` line.
`scripts/lib/task-state.sh` keeps an `owner.json` per worktree and refuses a
different task id in it, so an unreleased worktree fails the next offload's
preflight. An inline plan offloads several tasks into one worktree in
sequence, which makes this the ordinary case rather than a recovery step.

**After a `HANDBACK`, reconcile rather than release.** The Claude implementer
inherits the worktree, its commits and its report, so ownership passes to a
task that is still in flight. Follow
[external-task-recovery.md](external-task-recovery.md) before the
implementer is dispatched; a bare `--release` there would drop the record the
recovery procedure reads. Once that implementer's task reaches its reviewed
complete line with a clean worktree, release the handed-back task with the
same `--release` command, or every later offload into that worktree fails
preflight.

The complete line ticks the task: move on. Never move to the next task while
the review has open Critical/Important issues that are neither fixed nor
parked or carried with a ruling at the cap.

## Early CI

An `**Early CI:**` line in the plan header names one point, `after task <n>`
or `after wave <k>`, and the date your human partner consented to an early
push. With no `**Early CI:**` line in the plan header, nothing in this loop
pushes the branch or starts CI before finishing. Push only when the line
carries `— consented <YYYY-MM-DD>`. For `after task <n>`, run these steps
right after the `Task <n>: complete` line. For `after wave <k>`, run them
right after the `Wave <k>: integrated` or `Wave <k>: merged` line.

1. **Push.** Check the branch first: when HEAD is detached, or `<branch>` is
   `main`, `master`, the remote's default branch
   (`git symbolic-ref --short refs/remotes/origin/HEAD`) or the branch this
   one was created from, push nothing and write
   `Early CI: skipped — <branch> is not a feature branch`. Push the branch
   with `git push origin <branch>`, without `-u`: the branch's upstream may
   name its base, and finishing reads it.
2. **Start CI.** Start CI with `gh workflow run <workflow> --ref <branch>`
   only when the workflow file declares `workflow_dispatch`; otherwise print
   one line saying so and skip the early run. `<workflow>` is the first
   workflow file the plan's `**CI:**` line names that declares
   `workflow_dispatch`. Never open a pull request to start CI.
3. **Find the run.** `<file>` below is the `<workflow>` of step 2. Find the
   run with `gh run list --workflow <file> --branch <branch> --limit 1 --json databaseId,headSha`,
   retrying for up to 60 seconds until `headSha` is the pushed commit. Write
   `Early CI: dispatched run <id> at <sha7>` once the run is found. When none
   appears, write `Early CI: skipped — no run for <sha7> within 60 s`.
4. **Watch it in the background.** Run `gh run watch <id>` as a background
   Bash command, with the call's `timeout` set to (90 × 60 + 120) × 1000 ms,
   and keep working.

When the watch ends, read `gh run view <id> --json conclusion,jobs` and write
`Early CI: green run <id>`, or
`Early CI: red run <id> — <job>/<step>[, <job>/<step> ...]` naming each
failed job and its failed step. Any other conclusion (`cancelled`,
`timed_out`) with no failed step writes `Early CI: red run <id> — <conclusion>`.
A watch that ends with no conclusion, the run still going at 90 minutes,
writes `Early CI: skipped — run <id> still running at 90 min`. Any failure of
`git push` or `gh` prints one line, writes `Early CI: skipped — <reason>`, and
never stops the run. A `**CI:**` line that names no workflow declaring
`workflow_dispatch` writes the same `skipped` line. A red run is a bullet you
write into the next task's fix file, as §4 does for a mechanical check's
finding. Inline mode writes no fix files: there, debug a red run with
dagents:systematic-debugging before the next task's first step. With no task
left, a red run is a final-review finding, debugged with
dagents:systematic-debugging. On recovery, a `dispatched` line with no
`green`, `red` or `skipped` line after it gets
`gh run view <id> --json status,conclusion` once, and a new background watch
when the run is still going.

## The session review loop

dagents:executing-plans runs this loop for a task the session implements and a
judge reviews: a task whose brief's second line is
`**Review:** per-task — risk 3`. Nothing is dispatched to implement it; §3's
review, §4's verdicts and re-reviews and §5's complete line run as written,
with the session in the implementer's place.

1. **Start.** Run `bash <plugin-root>/scripts/task-step start PLAN_FILE <N> --inline`.
   It records BASE and the suite in `<workspace>/task-<N>-step.json` and
   writes no dispatch file and no task line. Append
   `Task <N>: implementer inline (assigned; base <sha7>)` yourself.
2. **Implement and report.** Implement, verify, self-review and commit as
   dagents:executing-plans §The Task Loop steps 3 to 6 say. Then write
   `<workspace>/task-<N>-report.md` in the implementer report shape
   ([implementer-prompt.md](../skills/subagent-driven-development/references/implementer-prompt.md)
   §Report Format): status, commits, `## Verified`,
   `## Discovered issues (not fixed)` and `## Assumptions made`. The reviewer
   prompt names that file.
3. **Review.** Start the suite as §2's *The suite runs beside the review*
   says, run `bash <plugin-root>/scripts/task-step review PLAN_FILE <N>`,
   dispatch the seat it prints, and run `task-step verdict` once both are in
   (§3).
4. **Fix rounds, two at most.** Each round is your own fix, its covering
   tests appended to the report file under a new `## Verified` section, and
   the scoped `task-step rereview` (§4, its skip rule included). After each
   round append
   `Task <N>: fix round <R>/2 (<X> addressed, <Y> open — <finding one-liners>; commits <a7>..<b7>[; re-review skipped (<n> lines)]; session)`.
   Minor and plan-mandated findings leave the loop as §4 says.
5. **Close.** A clean verdict writes §5's reviewed complete line, its scores
   clause ending `, seat <seat>`. After `2/2` with findings still open, send
   them to the ruling seat as one `breaker` item and carry out its verdicts
   (§4 The breaker); in an auto run the item goes on the pending list. Then
   run §Early CI when the header's `**Early CI:**` line names this task.

**Executor fallback.** An executor task whose executor is unavailable or
refuses it is implemented by the session, never by its `**Implementer:**`
agent: start it with plain `task-step start PLAN_FILE <N>` (an executor task
writes state and no assigned line), append
`Task <N>: implementer inline (assigned; base <sha7>; executor <id> unavailable - <reason>)`,
and join the loop at step 2. A handback mid-loop writes `HANDBACK to inline`
as its fix-round line's last slot, and the session finishes the task in this
loop from the round it was in, never closing it `unreviewed`.
[executor-lane.md](executor-lane.md)'s "Never fall back silently" still holds.

**Codex host.** A native task or active part with `risk=3` in its amended
`**Evaluation:**` enters this loop, including on recovery.
Use §The steps by hand §3 and §4 with a native judge at Astra high or above
([native-codex.md](native-codex.md)). Include the reviewed commit range and
judge pair in the dispatch and require the judge to return them with its
verdict. Check the range against the implementation head and
apply §5's verdict and finding rules before appending a reviewed complete line.
A missing or stale report requires review at the current head.

## The steps by hand

`task-step` exits 2 on a `Host: codex` plan, and `task-step review` exits 2,
writing nothing, when `lens-route` does. Then run the mechanics yourself:

- **§1.** Record BASE (`git rev-parse HEAD`) before dispatching. Run
  `scripts/task-brief PLAN_FILE N` (see using-dagents §Session Budget): it
  prints `wrote <path>: <N> lines`, then the budget line; read the path out of
  the first line and never pipe the output into a prompt as if it were a
  filename. Dispatch with
  [implementer-prompt.md](../skills/subagent-driven-development/references/implementer-prompt.md),
  its placeholders filled in, the brief path introduced as "read this first —
  it is your requirements, with the exact values to use verbatim, and it ends
  with the plan's Global Constraints and Contracts" and the report-file path
  named after the brief. Write the assigned line
  `Task <N>: implementer <agent> (assigned; base <sha7>)`.
- **§2.** On a DONE report, run
  `bash <plugin-root>/scripts/suite-run --tier task -- bash -c '<suite command>'`
  yourself in the background at the task's head (suite-run takes
  `COMMAND [ARG ...]`, so an unwrapped `a && b` runs `b` unbounded and
  unrecorded) and treat a non-baseline failure as §3's
  Important finding. `<suite command>` is the task's selected suite as §1's
  Task checks bullet defines it, worked out by hand here: the task gates of
  `<docs>/gates.md` that apply to the task's files, then the header's
  `**Task check:**` command, joined with ` && `. With nothing selected, run
  no suite.
  A failing line that the task's base commit also fails is baseline: run the
  suite once there, in a temporary worktree, and compare the failing lines as
  [parallel-waves.md](parallel-waves.md) §1 does.
- **§3.** Run `scripts/review-package PLAN_FILE BASE HEAD` (or, without bash:
  `git log --oneline`, `git diff --stat` and `git diff -U10` for the range,
  redirected to one uniquely named file) and pass the reviewer the path it
  prints; run `date +%s` in the same Bash call and keep the value as `t0`. Fill
  [task-reviewer-prompt.md](../skills/subagent-driven-development/references/task-reviewer-prompt.md)
  yourself, `[PLUGIN_ROOT]` expanded to this plugin's resolved directory and
  `[LENS_FILES]` set to each `criteria=` path `scripts/lens-route PLAN_FILE --task <N>`
  prints (with none, delete that section),
  `[IMPLEMENTER_REPORT_FILE]` set to the implementer's report and `[REPORT_FILE]` to `<workspace>/task-<N>-review-report.md`.
  Check the commits' identity and
  attribution yourself, as the mechanical checks above describe.
  `task-step verdict` exits 2 on a `Host: codex` plan, so read the report's
  `## Verdict` section and its finding lines yourself and write the fix file
  from them.
- **§4.** Run `scripts/review-package PLAN_FILE FIX_BASE HEAD` where FIX_BASE
  is the head the previous review saw, with `date +%s` in the same call as the
  next round's `t0`, and fill the re-review prompt's placeholders yourself;
  its `[REPORT_FILE]` is `<workspace>/task-<N>-rereview-<R>-report.md`.

## Recovery

For a task whose last ledger line, read by the caller's Recovery rule, is:

| Last line | Action |
|---|---|
| `implementer <agent> (assigned …)`, the agent not `inline` | If the report file has a status and `git log <base>..HEAD` is non-empty, review it (§3); otherwise dispatch the same agent fresh (§1) |
| `fix round R/5` on a `Host: codex` plan | Codex: R < 5 resumes the loop at round R+1 by the five-round schedule (§4); `fix round 5/5` goes to the breaker (§4) |
| `fix round 1/2` whose last slot is `session` or `HANDBACK to inline` | The session finishes it: §The session review loop, from round 2 |
| `fix round 1/2`, or `fix round 1/5` from an older run | Resume the loop at round 2 — a fresh dispatch on the successor rung (§4) |
| `fix round 2/2`, or `fix round R/5` with R >= 2 from an older run | Go to the breaker (§4) |
| `awaiting group review (commits …)` | Held: never re-dispatch its implementer. It is reviewed by the next group dispatch (§3a), which the trigger above starts |
| `review round 1/2` on a group review's `Group` line | Run round 2 (§3a) for each member whose clause is open, one member at a time — after compaction the agent ids are gone, so each is a fresh dispatch |
| `review round 2/2` on a group review's `Group` line | Send each member's open findings to the breaker (§4) |

On a Codex plan the Codex row wins; the `older run` mappings apply to a Claude plan only.

Members read `awaiting group review` until round 1's `Group` line is
written. When `<workspace>/group-<list>-step.json` already exists for them,
the group review ran: never run `review --group` again, which would re-review
the members' old diffs and leave any fix committed since unreviewed. Without
`group-<list>-review-report.md`, dispatch the seat again with the prompt file
`review --group` wrote; with it, run `task-step verdict … --group` before any
fix commit, and once a member's fix is committed, re-review that member with
`task-step rereview` from its fix file (§3a).
