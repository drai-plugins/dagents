# The final whole-branch review

Both execution skills end here. It is the broad review the per-task loop cannot
be: one reading of the whole branch against the spec, by reviewers that saw none
of the work being done.

## Who runs it, and when

- **Either execution mode:** the session that completed the last task: the
  final phase never hands off. The final phase - this review, its one fix wave
  and finishing - is measured against the handoff budget in strict mode and
  the final-phase limit in relaxed mode, and its `budget (final)` lines say
  `ok` past either; a plain budget line saying `handoff` here does not stop it.
  Once the review is clean, finishing follows with no budget check.
  In an auto run finishing clears the session first (auto-run.md §Finishing).
- **In an auto run** ([auto-run.md](auto-run.md)) the budget line is the
  same `budget (final)` line, which never says `handoff`: the run does not
  hand off here, whatever a plain budget line says. A compaction changes
  nothing: the cockpit counts it, and the review resumes from the ledger as
  the execution skill's After compaction section says.
- **Either mode:** point the reviewer at the ledger's deferred-minor and
  parked lines, the complete lines' `discovered:` fields, every borderline
  (9-13) score, and every `(unseated)` ruling, so it can triage what must be
  fixed before merge. Give it the ledger's path and name those line kinds;
  never paste the lines into the prompt, which on a long plan runs to hundreds
  of lines the reviewer reads before the diff. A gap a complete line carried
  to the final review is a confirmed finding already:
  it goes on the fix list without triage.

## The review

**Depth.** Before step 0 run `scripts/depth-route PLAN_FILE` and append
`Review depth: <depth> (<reason>)` to the ledger, `<depth>` and `<reason>`
being the values of its `depth=` and `reason=` fields. When the ledger already
holds a `Review depth:` line, as it does after a compaction, read that line
and run no new route, so every step of one review reads the same depth. When
the route exits 2, log `Review depth: full (depth-route failed)` and run every
step. The prefix keeps the line apart from `Final review:`, which recovery
keys on. The depth sizes the steps below:

| Step | light | standard | full |
|---|---|---|---|
| 0 Task gates | runs | runs | runs |
| 0.2 UI proof | runs | runs | runs |
| 0.5 Acceptance QA | skipped | runs | runs |
| 1 Claude review | runs | runs | runs |
| 1 Lenses | `security` only, when it applies | at most 2, plus `test-quality` when it applies, within `lensCap` | up to `lensCap` |
| 2 Codex round | skipped | skipped | as today |
| 3 Dedupe judge | never (one list) | never (one list) | with two lists |

The fix wave, its scoped re-review and the heavy run after them run at every
depth.

MERGE_BASE is the commit the branch started from, for example
`git merge-base main HEAD`. After the depth line, step 0 runs first, then
step 0.2. Step 0.5 dispatches QA in the background and goes straight on to
step 1: QA runs alongside the Claude review, the lenses and the Codex round,
and the fix wave waits for it (step 3).
Serializing them added QA's whole run, often a quarter of an hour, to every
final review. Because QA commits while the reviewers read, HEAD in steps 1 and
2 is the SHA recorded in the `Acceptance QA: dispatched (base <sha7>)` line,
passed as that SHA, never as the word `HEAD`; with no such line (QA skipped),
it is the branch head. QA's own tests reach an independent reader in the scoped
re-review instead (Fixing what it finds). While QA runs, make no commit of
your own: QA commits on this branch. On a `Host: codex` plan whose judge
restrictions are instruction-only ([native-codex.md](native-codex.md)
§Dispatch and review), step 0.5 dispatches QA only after step 1's review and
lens seats, and step 2's round when it runs, have finished and their
after-snapshot is taken, since those reviews need no concurrent writer; steps
1 and 2 then read the branch head.

0. **Task gates.** When the project declares `<docs>/gates.md`, run every
   `Tier: task` gate of it, whatever its paths, through
   dagents:running-gates before dispatching any reviewer: they take seconds.
   A red task gate stops the review, and so does a manifest defect: reviewing
   a branch that does not build spends both reviewer seats on findings the
   gate already made. Nothing heavier runs here or beside the reviewers: the
   `branch` gates, the plan's `**Integration check:**` and its `**CI:**`
   commands run once, after the fix wave (**The heavy run**, under Fixing
   what it finds). When the
   project has no manifest, say so in one line and go to step 0.2. In an auto
   run ([auto-run.md](auto-run.md)), a red task gate does not stop the review:
   the review runs, the red gate is the first finding on the one fix wave's
   list, and the task gates run again after that wave; a gate still red then runs
   `scripts/auto-run stop --reason "gate <name> red"` and ends as auto-run.md
   §Stopping says; a manifest defect does the same with the reason
   `"gates manifest defect"`.

- 0.2 **UI proof.** Run
  `bash <plugin-root>/scripts/ui-proof check --base MERGE_BASE --spec <the plan's Spec>`
  under `bash <plugin-root>/scripts/with-timeout 120 <command>`. Exit 0 goes
  on (it also prints `ok` when the project has no UI profile and the spec no
  UI/UX contract, or when no UI file changed). Any other status (2 for a bad
  base or spec, 124 for the timeout, 125 when no timeout command, `timeout` or
  `gtimeout`, is installed) means the check never ran: treat it as exit 1.
  Exit 1 stops the review like a red gate: the UI is unproven, and
  reviewing it spends the seats on what the proof would have found. Attended,
  report the failed steps and stop. In an auto run, run the dagents:ui-ux Prove
  phase, then check again, and go on when it passes; when the second exit 1
  comes only from `unverifiable` rows, which need the user's words, run
  `scripts/auto-run stop --reason "ui proof needs the user"` and end as
  auto-run.md §Stopping says; any other second exit 1 is the first finding on
  the fix wave's list.

- 0.5 **Acceptance QA.** At depth light, skip this step: append
  `Acceptance QA: skipped (depth light)` to the ledger, once, and go on to
  step 1. Recovery reads that line as `Acceptance QA: complete`, so the step
  never reopens. At any other depth, skip this step, saying so in one line,
  when the plan's spec has no `A<n>` statement tagged `test`, or when
  the ledger already holds `Acceptance QA: complete`. When the ledger holds
  `Acceptance QA: dispatched` with no `complete` line, QA was cut off. First,
  when `<workspace>/qa-status-before.txt` exists, run
  `bash <plugin-root>/scripts/qa-files clean <workspace>` as (b) does when its
  timer finishes first, name the paths of its `qa-files: left` lines in your
  final-review message, and log
  `Ruling: QA cut off — its listed files were removed; left: <paths> — none`
  (`left: none` when it printed no `left` line); without that file, remove
  nothing. Then, when
  `<workspace>/acceptance-report.md` exists, read it, complete it yourself
  with `cannot-test: timeout` for every `test` statement it does not cover,
  and go to (c) below; otherwise re-dispatch once with `[MODE]` `rerun`, under
  (b)'s timer, then continue at (c); it counts as this review's one
  re-dispatch. When the re-dispatch `Ruling:` line below is already in the
  ledger, that re-dispatch
  is spent: write `<workspace>/acceptance-report.md` yourself, with
  `cannot-test: timeout` for every `test` statement, and continue at (c).
  Otherwise:

  (a) Append `Acceptance QA: dispatched (base <sha7>)` (the HEAD you hand QA).

  (b) Dispatch `dagents:impl-sonnet-high` (on a Codex host, the native
      implementer `gpt-6.2-sol / high`) with
      [acceptance-qa.md](acceptance-qa.md) and its placeholders: the spec,
      its `test` statements verbatim, MERGE_BASE, HEAD, the test command
      `gates.md` declares or `none`, the workspace, and `[MODE]` `first`.
      When the plan has a `**Worktree setup:**` line, give QA that command
      too, for its mutation worktree. A `**Worktree setup:**` command that
      runs `git worktree add` is not run: report it as a failed setup naming
      the line. Before every dispatch, the `rerun`
      and `reword` re-dispatches included and after any cut-off cleanup
      above, run `bash <plugin-root>/scripts/qa-files begin <workspace>`:
      it saves `git status` to `<workspace>/qa-status-before.txt` and
      empties `<workspace>/qa-touched.txt`, the list QA appends each path it
      writes to. Dispatch it in the background and, in the same message,
      start a background timer, `sleep <s>` with `<s>` = 600 + 180 × the number of
      `test` statements, at least 1200 and at most 3600 (20 to 60 minutes),
      as [executor-lane.md](executor-lane.md) arms its timers, with the Bash
      call's `timeout` set to (`<s>` + 120) × 1000 ms: a background call's
      limit defaults to 30 minutes, and a timer killed there fires early.
      Then go on to step 1 without waiting; (c) to (e) run when QA returns
      or its timer finishes, before step 3's fix wave. When the
      timer finishes first, stop the QA agent: TaskStop on Claude Code; on
      Codex, `close_agent` where your tools offer it. V2 has none: send the
      child a `followup_task` telling it to stop and return now, then wait for
      it in bounded `wait_agent` stretches until `list_agents` shows it
      finished, for 10 minutes at most in all.
      Clean up only once it has stopped, since removing files a live writer
      still owns races it. If it cannot be stopped, leave its files in place
      and report the blocked cleanup.
      Once it has stopped, run
      `bash <plugin-root>/scripts/qa-files clean <workspace>`. It restores
      or deletes only the paths QA listed that turned dirty after `begin`,
      never a carried path (`scripts/auto-run carried`), and prints a
      `qa-files: left <path>` line for every other new dirty path, which
      may be your human partner's work, and for a listed path that was
      already dirty, where QA's edits are mixed into theirs. Name those paths in your
      final-review message, and log
      `Ruling: QA timed out — its listed files were removed; left: <paths> — none`
      (`left: none` when it printed no `left` line).
      Then write or complete `<workspace>/acceptance-report.md` yourself,
      with `cannot-test: timeout` for every statement it does not cover.
      When QA finishes first, stop the timer.

  (c) When it returns, or on recovery, run `git worktree list`. A QA worktree
      still listed is removed with
      `git worktree remove --force <workspace>/qa-mutation` and
      `git worktree prune`, and logged as
      `Ruling: QA worktree removed — it held only the throwaway break — none`.

  (d) Read the report and act on each row:
    - In an auto run, a `fail` or `flaky` row whose statement needs work that
      a `Task <N>: complete (deferred by the auto run)` line lists under
      `remaining:` is no finding: the fix wave never does a deferred task's
      work, nor anything [auto-run.md](auto-run.md) §Rulings says is never
      performed. Handle its test as Fixing what it finds §Acceptance tests
      says, with the note `deferred task <N>`.
    - Any other `fail`, `flaky`, mutation `green`, or
      `cannot-test: no-surface`: a finding added to the Claude list (step 1),
      written `[qa] A<n>: <result> — <test>`.
    - `cannot-test: ambiguous`: an item for
      `scripts/review-route PLAN_FILE --ruling acceptance-ambiguous`, sent
      with
      [ruling-prompt.md](../skills/subagent-driven-development/references/ruling-prompt.md).
      `REWORD`: replace the statement's text in the spec with the
      `New statement:` line, commit the spec, and re-dispatch QA with
      `[MODE]` `reword A<n>[, A<m>]`; every ambiguous statement of one
      report shares that single re-dispatch. `PARK`: run
      `scripts/register add <register> "A<n>: <statement>" --state deferred --note "<the ruling>"`
      and change the spec line to `A<n>. deferred — register row <id>`.
      `<register>` is the register whose `**Covers:**` names the spec; when
      none does (an attended single-item spec), open one as
      dagents:brainstorming §Opening an item register says, its Covers set to
      the spec, and commit it with the spec edit.
      In an auto run a missing ruling follows
      [auto-run.md](auto-run.md) §Rulings.
    - `cannot-test: timeout`: no finding; it is reported, and it keeps the
      branch at an auto run's finish.

  (e) Append
      `Acceptance QA: complete — <p> pass, <f> fail, <k> flaky, <c> cannot-test, <d> demo`,
      counted from the final report, except `<d>`: the number of the spec's
      statements tagged `demo`, which QA is not given and finishing lists. A
      report you completed or wrote yourself keeps acceptance-qa.md's shape,
      its `## Verdict` counts included.

  QA is re-dispatched at most once per final review, the recovery
  re-dispatch included. Before that re-dispatch, append
  `Ruling: Acceptance QA re-dispatched (<rerun | reword A<n>[, A<m>]>) — <why> — none`;
  on recovery, that line means the re-dispatch is spent. When it is spent,
  carry out a `REWORD` verdict as `PARK`.

1. **Claude review.** Run `scripts/review-package PLAN_FILE MERGE_BASE HEAD`
   and include the printed path in each dispatch below, so a reviewer reads
   one file instead of re-deriving the branch diff with git commands.

   **Lenses.** Run `scripts/lens-route PLAN_FILE --final MERGE_BASE HEAD`. In
   the same message as the Claude review, dispatch each printed `seat` with
   the prompt below, so they run in parallel; on a Codex host, a native judge
   at rank 8 or above, and
   each lens seat writes its report to `<workspace>/lens-<id>-report.md`:
   the Claude list for step 3 is the Claude review's findings plus every
   `[qa]` finding from step 0.5 and every lens finding, tagged `[lens:<id>]`,
   and the dedupe judge and the fixer receive the lens file paths.
   `lens-skipped` lines and `lenses off` dispatch nothing; step 4 names them
   and writes each `lens-skipped` line to the ledger. A lens seat writes
   only its own report file, so a recovery may dispatch it again. A
   `lens-floor important` line means the plan is below the `lensMinorFrom`
   setting: add the bracketed sentence to every lens prompt. With one list,
   every lens finding enters the fix wave, and on a short plan the Minor tail
   costs the fixer more triage than it yields fixes. `lens-route` reads the
   depth itself: at light it prints a `lens` line only for `security`, and
   only when its Applies clause matches; at standard it prints at most two
   lenses besides `test-quality`, which it adds whenever its Applies clause
   matches, and never more than `lensCap` in all. A lens it drops prints
   `lens-skipped <id> reason=depth` (light) or `reason=cap`.

   ```
   You are a specialist reviewer. Read the lens at <criteria path>: its
   criteria are defect patterns, not a rubric, so do not score them. Review
   the branch diff in <package path> against the spec <spec path> and the
   plan <plan path>. Write your full report to
   <workspace>/lens-<id>-report.md,
   write nothing else, and reply in at most 10 lines: the counts by
   severity and the report path. The report opens with `## Verdict` holding
   `findings: <c> Critical, <i> Important, <m> Minor`, then lists each hit
   under `## Findings`, most severe first, as
   `- [Critical|Important|Minor] <file>:<line> — [lens:<id>] <one-liner>`
   followed by at most three lines indented by two spaces: what fails and
   the fix. Report at most ten
   findings. [Report Critical and Important findings only; leave Minor ones
   out.] With none, leave Findings empty.
   ```

   Then run `scripts/review-route PLAN_FILE --final` and dispatch
   the `primary` it prints: `dagents:judge-opus`, with `reason=intricate`
   for a plan with a task at risk 3 or totalling 6. Use
   dagents:requesting-code-review's
   [code-reviewer.md](../skills/requesting-code-review/references/code-reviewer.md)
   with `[REPORT_FILE]` set to `<workspace>/final-review-report.md`,
   `[DIFF_FILE]` set to the package path, `[PLAN_OR_REQUIREMENTS]` to the
   spec and plan paths, and the SHAs to `MERGE_BASE` and `HEAD`. Dispatch the
   `primary` as `subagent_type`, in place of the template's seat line. A
   Codex-host plan takes its final-review seat from
   [native-codex.md](native-codex.md) instead.
2. **Codex round.** At depth light or standard, skip it: say
   `codex round skipped (depth <d>)` in one line and go to step 3 with the
   Claude review alone. At depth full, run the round in
   [executor-lane.md](executor-lane.md) §Final-review Codex round. Its
   runner reports one of four outcomes: `OK` and `FALLBACK` produce findings
   for step 3, and `FALLBACK` also means the preferred judge rung refused the
   run — say so. `TIMEOUT` and `FAILED` produce nothing: skip the round, say
   which, and go to step 3 with the Claude review alone. An absent or empty
   report is never a clean round.
3. **Wait for QA.** When step 0.5 dispatched QA, nothing below runs until its
   (c) to (e) are done and its `[qa]` findings have joined the Claude list.

   **Wait for the round's status line first.** When step 2 launched the
   runner, there is no step 3 until it has printed `OK`, `FALLBACK`,
   `TIMEOUT` or `FAILED`: end the turn and resume on its notification. An
   absent report from a launched runner is a round still running, never a
   one-list case. When step 2 skipped the round without launching one
   (`codexReview` off, the gate did not print `review=true`,
   or depth light or standard), there is
   nothing to wait for: go straight to the one-list case.

   **Dedupe and verify, only with two lists.** When the Claude review and the
   Codex round each produced at least one finding, dispatch a fresh
   `dagents:judge-opus` once, given both lists' report paths
   (the Claude review's and the lens reports, and the Codex round's JSON),
   with the report file `<workspace>/final-dedupe-report.md`: tell it to
   write its full report there, write nothing else, and reply in at most 10 lines.
   The report opens with `## Verdict` holding `confirmed: <k>` and
   `rejected: <k>`, and lists each merged finding under `## Findings` as
   `- [<severity>] <file>:<line> — [CONFIRMED|REJECTED] [claude|codex|both] <one-liner>`,
   its evidence on indented lines. It merges findings that
   name the same defect in the same place (not merely the same file), tags each
   `claude`, `codex`, or `both`, and keeps each lens finding's `[lens:<id>]`
   tag, and marks each `CONFIRMED` or `REJECTED` with its evidence in that report. The verifier is a
   third seat that wrote neither list, so neither reviewer grades its own work.
   A `[qa]` finding is not given to the verifier: it enters the fix wave as
   confirmed, because only the scoped re-review decides a `REJECTED: A<n>`
   dispute (Fixing what it finds).

   **With one list** — Codex off or the round skipped, `TIMEOUT`, `FAILED`, or either reviewer
   returning no findings — there is no step-3 seat. Every finding in the list
   enters the fix wave unverified, and the fixer triages it (Fixing what it
   finds).
4. **Report.** Name the lenses that ran, each `lens-skipped` lens (or
   `lenses off`), whether a `lens-floor` line held them to Critical and
   Important, and the `Acceptance QA:` line (its counts, or `skipped (depth
   light)`). Append each
   `lens-skipped <id> reason=<reason>` line step 1 printed to the ledger as
   `final review lens-skipped <id> reason=<reason>`, whatever its reason
   (`cap` or `depth`; a lens seat that leaves no report is ledgered as
   `reason=failed` under Retained lines), one line per lens, unless the
   ledger already holds it: finishing lists them from there, because after a
   merge `scripts/lens-route` has no diff left to read. With two lists:
   confirmed findings ranked most severe first, then the rejected ones with
   the reason each was rejected; a finding both reviewers raised and the judge
   confirmed is the strongest signal available in this loop, so say so. With
   one list: the findings ranked most severe first, then, after the fix wave,
   which were fixed and which the fixer rejected, with the re-review's verdict
   on each rejection. The report is not where the turn ends: after the fix
   wave and the Retained lines (below), the execution skill's Finish section
   goes straight on to
   dagents:finishing-a-development-branch, and the report sits above its menu.

## Fixing what it finds

A confirmed finding gates the handoff whichever reviewer raised it; a rejected
one never does. With one list, every finding gates the handoff until the fixer
fixes it or rejects it with evidence the re-review upholds. A finding whose
one-liner begins `deferred: test-simplifier — ` gates nothing on either list
(**Redundant tests.** below).

If confirmed findings remain, fix them in ONE wave with the complete list,
given as report paths, never pasted: with two lists, the dedupe report plus
every `[qa]` finding, which the verifier never sees and
which enters as confirmed; with one list, the Claude review's and lens reports
plus those same findings. A `[suite]` or `[ci]` finding comes later, from
the heavy run, and is fixed there (**The heavy run** below). Fix them in subagent mode with one fix
subagent, in inline mode in one pass of your own. Never one fixer per
finding: per-finding fixers each rebuild context and re-run suites,
and a real session's final-review fix wave cost more than all its tasks
combined. In an auto run a deferred task's acceptance failures are not on that
list (step 0.5 (d)).

The fix wave edits UI files and so stales the UI proof: after the wave, run
step 0.2's `ui-proof check` again. Exit 1 then means, attended, a stop that
reports the failed steps. In an auto run it means going on to finishing,
whose Step 1b runs the dagents:ui-ux Prove phase once and keeps the branch
when the check still fails; do not run the Prove phase here.

**The fix subagent** (subagent mode). Run
`scripts/review-route PLAN_FILE --final-fix <file> [<file> ...]` with every
repository-relative path the findings name. It prints the highest implementer
tier among the tasks whose `**Files:**` blocks name those paths, as the ledger
last recorded each (an escalation counts, and an `inline` implementer counts as
the Execution line's rung), raised to `impl-sonnet-high` and capped at
`impl-opus-high`; no matched task gives `reason=floor`. Append
`Final fix: implementer <agent> (assigned; base <sha7>)` to the ledger, then
dispatch the printed `primary` as `subagent_type`, with no `model` or `effort`
argument. On a Codex-host plan it prints `primary=native:<model>/<effort>`,
which [native-codex.md](native-codex.md) says how to record and dispatch.

Whoever fixes writes `<workspace>/final-fix-report.md`: what changed per
finding, the covering tests, the command and its output. With one list the
fixer first checks each finding against the code under
dagents:receiving-code-review, fixes the real ones, and records each one
it rejects under `REJECTED: <finding>` with its evidence. The fixer skips a
finding whose one-liner begins `deferred: test-simplifier — ` and lists it
under `DEFERRED: <finding>`; the session leaves each `DEFERRED:` finding out
of the findings the scoped re-review verifies. Each per-finding
entry and each `REJECTED:` line keeps the finding's `[lens:<id>]` tag, and the
scoped re-review quotes that tag in its verdict on each rejection. In subagent
mode the fix subagent writes it as its report file, and its prompt names
`<plugin-root>/skills/receiving-code-review/SKILL.md` to read, since an
implementer has no Skill tool, and states the `DEFERRED:` skip rule above,
which no file the subagent reads carries; in inline mode you write it before
the re-review. Then run exactly one scoped re-review of the fix wave
(`scripts/review-package PLAN_FILE FIX_BASE HEAD` over the fix range, with
[re-review-prompt.md](../skills/subagent-driven-development/references/re-review-prompt.md),
its `[IMPLEMENTER_REPORT_FILE]` being that file, its `[REPORT_FILE]`
being `<workspace>/final-rereview-report.md`, its `[BRIEF_FILE]` the spec's
path, whose Acceptance statements are what QA's tests answer, and its
`[FINDINGS]` the confirmed findings the fix wave took from those reports, one
line each, leaving out the dedupe report's rejected findings and every
`DEFERRED:` finding). When QA committed tests, FIX_BASE is the
review's HEAD (the `Acceptance QA: dispatched` SHA), so the range holds QA's
commits too: the final reviewers never saw them. When no confirmed finding
needs a fix wave but QA committed tests, still run that one scoped re-review
over the same range, with `<workspace>/acceptance-report.md` as
`[IMPLEMENTER_REPORT_FILE]` and the line
`none: verify QA's acceptance tests against the spec's statements` as
`[FINDINGS]`.
Send any residual findings — `NOT ADDRESSED`, and `REJECTION DISPUTED` in the
one-list case — to the ruling seat as `final-residual` items and carry out its
verdicts. The scoped re-review is a Claude seat that wrote none of the code, so
a list from Codex alone, which may cover Codex's own executor-lane commits,
still gets an independent reader.

**Acceptance tests.** The fixer never weakens a test whose name starts with
`A<n>:`, or with `a<n>_` where the framework forbids a colon in a test name
([acceptance-qa.md](acceptance-qa.md)), or which the QA report identifies as an
acceptance test; to dispute one it records `REJECTED: A<n> — <evidence>`, and the
scoped re-review decides. The fix wave's verification runs the acceptance files
again. A `fail` or `flaky` acceptance test that survives the fix wave (the
rejection upheld, or the ruling seat parking it), or one step 0.5 left to a
deferred task, is the one edit allowed on an acceptance test. First run
`scripts/register add <register> "A<n>: <statement>" --state deferred --note "<the upheld rejection>"`,
`<register>` chosen or opened as step 0.5's `PARK` says; then mark that test
skipped with a reason naming the new row's id (`add` prints nothing: it is
the register's last row); then commit both.
Finishing's test run is then green and the statement is not lost.

**Redundant tests.** A `[lens:test-quality]` finding on a redundant test goes
to the fix wave, which merges the tests into a row of one table or deletes the
redundant one. The fix wave may delete only a test added on the branch, a test
that does not exist at MERGE_BASE, under the REFACTOR rule in
dagents:test-driven-development, and never a regression test that names a fixed
bug; a test that exists at MERGE_BASE is left for dagents:test-simplifier. The
commit body names the faults the covering test catches. A finding whose
one-liner begins `deferred: test-simplifier — ` reaches the fixer, which skips
it and lists it under `DEFERRED:` (**The fix subagent** above). The
session records it with
`scripts/register add <register> "<old test> is covered by <new test>" --state deferred --note "final review: for dagents:test-simplifier"`
in the register that covers the plan's spec, or names it in the final message
when no register covers it, and counts it in its lens line's Important count
only, neither fixed nor rejected.

**The heavy run.** The heavy tier runs once: after the fix wave, its scoped
re-review and the ruling seat's verdicts on any residual findings, at the
last commit they left (the branch head when no fix wave ran), on a clean
tree. Nothing heavy runs earlier in the review. The heavy commands are the
plan's `**Integration check:**` command, the command text of each `branch`
gate of `<docs>/gates.md` that applies to the change, and the `local:`
commands of the plan's `**CI:**` line. Each one that runs on this machine
goes through `bash <plugin-root>/scripts/suite-run -- bash -c '<command>'`
(suite-run takes `COMMAND [ARG ...]`, so an unwrapped `a && b` runs `b`
unbounded and unrecorded; a single quote is escaped as
[delegated-task.md](delegated-task.md) §2 says), which waits for the
machine's heavy-run slot, records the tree it ran at and prints a digest in
place of the output. A Bash call that starts a heavy run in the background
sets its `timeout` to (`heavyRunWait` + the command's timeout + 120) × 1000 ms
(`scripts/dagents-config get heavyRunWait`; suite-run bounds a command at
3600 seconds unless `--timeout` says otherwise): the default tool timeout
would end the call while it waits for the slot.

- (a) **Push.** Run `bash <plugin-root>/scripts/ci-run push PLAN_FILE`. For
  each `ci: run <id> (<workflow>)` line it prints, append
  `Heavy run: pushed <sha7>, run <id> (<workflow>)` to the ledger, `<sha7>`
  from its `ci: pushed <sha7> to origin/<branch>` line. When it prints
  `ci: none — <reason>` instead, append `Heavy run: none — <reason>`, the
  reason copied as printed, and go to **With no CI run** below. In an auto
  run, `ci: none — auto run without Early CI consent` (the plan has no
  consented `**Early CI:**` line) and `ci: none — auto-run state unreadable
  (exit <n>)` are two such lines, and go there like any other.
- (b) **Watch, and run what the runs do not cover.** Watch each run in the
  background (`gh run watch <id>`, the call's `timeout` set to
  (90 × 60 + 120) × 1000 ms, as [delegated-task.md](delegated-task.md)
  §Early CI bounds its watch). Meanwhile run, under the slot, every command
  the push printed as `local:`, and only those: the integration check
  through `suite-run` as above; the applying `branch` gates through
  dagents:running-gates, naming to it each gate whose command the push
  printed as `covered:`, with the run id, so that it reports
  `gate <n> (<title>): covered by CI run <id>` and does not run it; and the
  `**CI:**` line's commands through
  `bash <plugin-root>/scripts/ci-mirror PLAN_FILE` when the push printed
  every one of them as `local:`, else each `local:` one through `suite-run`
  itself. A command named twice runs once. No command printed as `covered:`
  starts locally before `ci-run verdict` has printed.
- (c) **Verdict.** When every watch has ended, run
  `bash <plugin-root>/scripts/ci-run verdict PLAN_FILE` and read its exit
  code. Exit 0: append `Heavy run: green`; each `suite: pass (CI run <id>)`
  line is a recorded pass of a covered command, and a
  `; skipped: <jobs>` suffix goes into the final message. Exit 1: append
  `Heavy run: red`; each `[ci] <workflow>/<job> — <first failing line>` line
  is a finding. Exit 3: append `Heavy run: none — <reason>`, the text after
  `ci: none — ` copied as printed, then run the covered commands locally as
  (b) runs the others, and say why in the final message.

**With no CI run.** When `ci-run push` printed `ci: none`, no `covered:` or
`local:` line follows it and every heavy command is local: the integration
check through `suite-run`, dagents:running-gates for every applying `branch`
gate, and `bash <plugin-root>/scripts/ci-mirror PLAN_FILE`. Its exit 2 means
the plan has no usable `**CI:**` line: say so in one line and go on.

**Busy.** `suite: busy` from `suite-run` (from `ci-mirror`,
`ci: <command> — busy` and exit 3) means another heavy run holds the
machine: run the same call again. After three in a row say so and ask; in an
auto run, run `scripts/auto-run stop --reason "the heavy-run slot stayed busy"`
and end as auto-run.md §Stopping says.

**A red heavy run.** A heavy command that fails on this machine is compared
with MERGE_BASE as [parallel-waves.md](parallel-waves.md) §1 does: one run of the
failed command there, in a temporary detached worktree, through `suite-run`.
A run cut short (`suite-run` exit 124, or 126 and up) is never baseline: it
adds `[suite] suite did not finish (exit <code>) at <head7>` whatever its
partial log shows, and a base run cut short makes every head failure new. A
failing line the base does not share is a finding, written
`[suite] <failing line>`, or `[ci] <command> — FAIL (exit <code>)` for a
`ci-mirror` line. A `[ci]` line from `ci-run verdict` enters confirmed, with
no baseline comparison. Fix each finding in the session with
dagents:systematic-debugging, rerunning only the command that failed: for a
finding from a CI run, the local command that run covered, and when that
passes locally (a failure on a runner this host lacks) the confirming CI run
is the only rerun. The fix is committed and gets the scoped re-review a
fix-wave commit gets, over the fix's own range. One full heavy run, (a) to
(c) again, then confirms the new head; a second `ci-run push` cancels the
runs the first recorded. Three fix rounds that leave it red end as
dagents:finishing-a-development-branch Step 1 ends on failing tests: a
handoff attended, a stop in an auto run.

**Finding the task.** When the failing lines do not name their cause, bisect
the plan's task commits (the head of each `Task <N>: complete (commits
<a>..<b>, …)` ledger line) with the failed command in a temporary detached
worktree, since the checkout holds the work
(`git worktree add --detach <workspace>/bisect <sha>`, then the header's
`**Worktree setup:**` command), each step through `suite-run`, in at most
log2(tasks) + 1 runs. Remove the worktree with `git worktree remove --force`.
A bisect that spends its bound without an answer counts as one fix round.

**After it passes.** The heavy run has passed when every heavy command has a
pass at this head: from the CI run (`Heavy run: green`) or from its own run
on this machine. Only then does the execution skill append
`Final review: clean`; a `[suite]` or `[ci]` finding gates the handoff to
finishing as any confirmed finding does.
dagents:finishing-a-development-branch Step 1 reuses these passes at the
unchanged tree and runs nothing again.

**Resuming.** A session that resumes on a `Heavy run: pushed` ledger line
with no result line after it runs `gh run view <id> --json status,conclusion`
once for each such run and starts a new watch for one still running. When
the watches have ended it runs `scripts/ci-run verdict PLAN_FILE` as (c)
says, and (b)'s commands again, which `suite-run` answers from its record
where they already passed at this tree.

There is no second fix wave: a heavy-run fix round fixes only what the
heavy run found. Residual load-bearing findings surface to your
human partner when dagents:finishing-a-development-branch presents the options.
Only the four stops dagents:executing-plans §Overview lists stop you here (an
irreversible or destructive operation, a security-sensitive action, a side
effect outside the workspace, a ruling-seat `BLOCKED`), plus the attended
`ui-proof check` exit 1 after the fix wave.

## Retained lines

After the fix wave, its scoped re-review and the ruling seat's verdicts on
any residual findings, or straight after step 4 when no fix wave ran, append
these lines to the ledger, each unless the ledger already holds a line with
its prefix (`final review lens <id> —`, `final review lens-skipped <id>`,
`final review lenses off`, `Test ratio:`), before the execution skill appends `Final review: clean`.
dagents:finishing-a-development-branch copies them into the plan's review
record, because cleanup deletes the ledger.

- One line per lens that ran:
  `final review lens <id> — <c> Critical, <i> Important, <m> Minor; fixed <f>, rejected <r>`.
  The raised counts come from that lens report's `## Verdict`. `fixed` and
  `rejected` come from `final-fix-report.md` and `final-rereview-report.md`,
  and with two lists from the dedupe report's `REJECTED` marks, counted by
  each finding's `[lens:<id>]` tag. `rejected` counts a judge's rejection
  and a fixer's rejection the re-review upheld. A parked finding is in the
  raised counts only. A lens with no findings still gets its line. A lens
  whose seat left no report, or a report with no readable `## Verdict`, is
  ledgered as `final review lens-skipped <id> reason=failed`, never as a
  zero-count line.
- `final review lenses off`, once, when `lensCap` is 0: step 1 printed
  `lenses off`, or, on a Codex host, `scripts/dagents-config get lensCap`
  prints `0`.
- The test ratio: run `bash <plugin-root>/scripts/review-record ratio <MERGE_BASE> HEAD`
  and append the line it prints. On exit 2 append nothing; the review
  still ends clean.

Name the `Test ratio:` line in the report above the finishing menu. No gate,
route or finish decision reads these lines.
