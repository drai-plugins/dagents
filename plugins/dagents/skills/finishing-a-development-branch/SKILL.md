---
name: finishing-a-development-branch
description: Use when implementation is complete, all tests pass, and you need to decide how to integrate the work
---

# Finishing a Development Branch

## Overview

**Core principle:** Verify tests → Detect environment → Carry out the choice
made before the run, or present options → Execute choice → Record the plan →
Clean up → Report the next step.

**Announce at start:** "I'm using the finishing-a-development-branch skill to
complete this work."

A question to your human partner other than this skill's own stops goes
through `scripts/ask "<question>"`; end on the question.

## Auto run

When `scripts/auto-run status` exits 0
([auto-run.md](../../reference/auto-run.md)) and its phase is not `finish`, run
`scripts/auto-run phase finish` (exit 4: `scripts/auto-run stop --reason "<path> is a carried path and was committed"` (no path: `--reason "git could not check the carried paths"`), and stop),
dagents:handoff steps 0-3, `scripts/next-step --notes <notes> PLAN_FILE` and `scripts/auto-run clear --phase`, and end on `Auto run: clearing`.
In phase `finish`, follow this skill with these changes:

- **Step 3** asks nothing: the base branch is
  the base `scripts/auto-run status` names.
- **Step 4 shows no menu.** Read `scripts/finish-choice next --plan PLAN_FILE`
  and carry it out as Step 4 says; `menu` is carried out as Keep As-Is. Never
  discard. A blocked case of finish-preference.md is recorded with
  `--blocked` and ends as [auto-run.md](../../reference/auto-run.md)
  §Finishing says.
- **Where an unattended finish stops** (failing tests at Step 1, a merged
  result failing its tests, a rejected push, a refused worktree removal,
  a refused checkout, pull or merge of the base, a staged primary index), run
  `scripts/auto-run stop --reason "<what stopped it>"` first, then stop as
  Step 1 or Step 5's "Whose choice it is" says. In place, list the carried paths (`scripts/auto-run carried`) with the failure.
- **In place,** `pr` and `keep` end with: This checkout is on `auto/<slug>`; your uncommitted changes are here.
- **The rulings** printed at Step 3 also include every line of
  `scripts/auto-run ruling list`, and Step 7's final message lists every
  deferred row the run added to its register (`scripts/auto-run status` names
  it; the `final review residual` rows among them),
  every `A<n>` statement tagged `test` under `not verified (depth light)`
  when the ledger's `Review depth:` line names light (no acceptance QA ran),
  every `demo` statement of the spec, every lens
  a `final review lens-skipped <id> reason=<reason>` ledger line names,
  whatever its reason (the final
  review wrote them; never run `scripts/lens-route` here, since after a merge
  base..HEAD is empty). Run
  `scripts/auto-run stop` with no `--reason` before printing the next-step block:
  a reason marks the run as stopped and sends a `blocked` notice.

## Step 1: Verify Tests

Run the heavy step only when no pass covers the tree. After a final review
`suite-run` answers `suite: reused pass` for the integration check and for
each applying gate, and nothing runs again; a plan with no final review, or
a tree changed since, runs what follows. `suite: busy` means another heavy
run holds the machine: run the call again, and after three in a row say so
and ask (in an auto run, stop with that reason).

When the project declares `<docs>/gates.md`, run
dagents:running-gates — it determines its own base, so it works here even
though Step 3 has not established one yet. Otherwise run the project's full test
suite (`npm test` / `cargo test` / `pytest` / `go test ./...`) through
`bash <plugin-root>/scripts/suite-run -- <test command>`, in the background
when it can outrun Bash's ten-minute cap. A plan with an
`**Integration check:**` line runs that command instead, as
`bash <plugin-root>/scripts/suite-run -- bash -c '<integration check>'`
(each `'` written `'\''`), the
form the final review recorded, so its pass is reused; a plan without one
keeps `suite-run -- <test command>`. It prints a digest, never the whole
output, and reuses a recorded pass (`suite: reused pass at <sha7>`) only at
the same tree, with a clean tree then and now, for the same command: the
final review's heavy run at this tree stands, a pass credited from a CI run
included, and any other tree runs the suite.
Its exit code is the verdict.

**If tests fail**, run `scripts/context-size --finish`. Unless it exits 5
(`handoff`), fix them in this session: dagents:systematic-debugging finds each
cause, dagents:test-driven-development makes each fix, then Step 1 runs again.
Hand off only when that budget line says `handoff`, or after three fix
attempts left the suite failing (name the failed attempts in `State`):
dagents:handoff steps 0-3 (`State` names the failing tests), then

```bash
scripts/next-step --notes <the notes file step 3 wrote> --adhoc --phase build --next "Fix the tests failing in State, then re-run dagents:finishing-a-development-branch."
```

never `next-step PLAN_FILE`, which leads straight back here. End with this,
then the block verbatim:

```
Tests failing (<N> failures). Must fix before completing:

[Show the digest's failing lines]
```

**If tests pass:** continue to Step 1b.

## Step 1b: Prove the UI

Read [ui-proof.md](references/ui-proof.md) before you prove the UI.

## Step 2: Detect Environment

```bash
GIT_DIR=$(cd "$(git rev-parse --git-dir)" 2>/dev/null && pwd -P)
GIT_COMMON=$(cd "$(git rev-parse --git-common-dir)" 2>/dev/null && pwd -P)
# Capture now, while still inside the workspace — Step 5 changes directory
# before cleanup (Step 6) needs this value
WORKTREE_PATH=$(git rev-parse --show-toplevel)
```

This determines which menu to show and how cleanup works:

| State | Menu | Cleanup |
|-------|------|---------|
| `GIT_DIR == GIT_COMMON` (normal repo) | Standard 3 options | No worktree to clean up |
| `GIT_DIR != GIT_COMMON`, named branch | Standard 3 options | Provenance-based (see Step 6) |
| `GIT_DIR != GIT_COMMON`, detached HEAD | Reduced 2 options (no merge) | Externally managed — leave in place |

## Step 3: Determine Base Branch

The base branch is whatever this work forked from — usually named in the
plan, the conversation, or the branch's upstream.
An upstream names the base only as Step 4 qualifies it: a local branch other
than this one, as `git switch -c <branch> --track <base>` sets it at the start
of a plan. A finish preference
recorded before the run (the `base` line of `scripts/finish-choice next`) names
the base your human partner confirmed then; use it. When Step 4 carries out
a recorded choice, never ask here: Step 5 says where its base comes from.
Otherwise, if it is not already known, ask: "This branch split from <your
best guess> - is that correct?" Confirm before merging: merging into the
wrong base is expensive to undo.

**Rulings first.** If this work came from a plan with a ledger
(`<ledger dir>/progress.md`) and this session
has not yet printed its "Rulings I made" and "Amendments made" lists, print
them now: under "Rulings I made", every ledger line containing `Ruling:`, in
order, each with what it costs if wrong, then every `BLOCKED` task; under
"Amendments made", every entry of `<ledger dir>/amendments.md` (beside
`progress.md`), in full. The execution skills leave these lists to this step, so they are
exhaustive here. Your human partner chooses how to integrate with those
decisions in view.

**Unverified at light depth.** When the ledger holds a `Review depth: light`
line, no acceptance QA checked the spec. Print every `A<n>` statement tagged
`test` under `not verified (depth light)` with the rulings, so your human
partner chooses how to integrate with them in view. Without that line (a plan
that ran at standard or full depth, or one older than depth routing), print
nothing here.

**Lenses skipped.** Print every `final review lens-skipped <id> reason=<reason>`
ledger line, whatever its reason, with the rulings. The final review wrote
them; never run `scripts/lens-route` here: a new route reads the branch after
the fix wave, not the range the final review saw.

## Step 4: Present Options

**Nothing still running.** "Implementation complete" is a claim about every
launch, not only the reports. Run `scripts/in-flight` first. Exit 1 lists
background shells and agents this session started that are still running,
including an agent that sent its report but left work of its own alive. Wait
for each, or stop it with `TaskStop` (a reported agent's report stands), as
dagents:handoff step 0 says, and run it again. Go on only on exit 0, or on
exit 3 after checking by hand.

**A choice recorded before the run.** Then run
`scripts/finish-choice next [--plan PLAN_FILE]`
([finish-preference.md](../../reference/finish-preference.md)):

- `merge`, `pr` or `keep`: show no menu. With a `blocked` line, that case's
  rule in finish-preference.md §Blocked cases comes first. Run
  `scripts/finish-choice answer <action> [--plan PLAN_FILE]`, then carry the
  option out from Step 5 by name, exactly as if your human partner had chosen
  it, into the base Step 5 names; never discard.
  Write no "After integration" line: Step 7's block says what follows. Open
  the final message with `Finished with <the option, as worded in the menu
  below>, as chosen before the run.`
- `menu`, or a non-zero exit: show the menu below and wait.
- `menu`, then `owner <id>`: another live session owns the no-plan record.
  Show the menu and carry out the answer, but run neither `answer` nor
  `clear`; an `answer --blocked` exiting 4 recorded nothing, so say what
  blocked the finish and that it was not recorded.

**In a feature workspace or lane** (`scripts/workspace status` exits 0): off
the workspace branch, `next` prints `merge` and `base <workspace branch>`, and
Option 1 runs `scripts/workspace merge` in the workspace. On the workspace
branch itself the finish is the feature's own: branch and base come from
`scripts/workspace check-finish`, no PLAN_FILE is named, Step 5b and its
settle step are skipped, and `scripts/workspace remove` clears the workspace
from the primary once the branch is merged. execute-choice.md §In a feature
workspace or lane holds both.

**Normal repo and named-branch worktree — present exactly these 3 options:**

```
Implementation complete. What would you like to do?

1. Merge back to <base-branch> locally
2. Push and create a Pull Request
3. Keep the branch as-is (I'll handle it later)

Which option?
```

**Detached HEAD — present exactly these 2 options:**

```
Implementation complete. You're on a detached HEAD (externally managed workspace).

1. Push as new branch and create a Pull Request
2. Keep as-is (I'll handle it later)

Which option?
```

Directly above the menu, write one line saying what follows the plan. Run
`scripts/register open --spec <the plan's Spec path>` first, and again with the
spec its `**Program:**` line names when that differs, because a programme's
register covers the programme design rather than each child's. Ignore every row
`scripts/register plan-rows PLAN_FILE` lists: Step 5b resolves those, so they
are not open after integration. While any other row remains,
the line is `After integration: <n> register rows are still open — #<id>
<item>`, whatever the Program line says.

Only when every covering register is fully resolved once those rows land does
the Program line answer, read as before:
`After integration: sub-project <k+1> (<title>) of <spec>` when it names
`next: <title>`, `After integration: the program is complete` when it is the
last sub-project, and `After integration: no follow-on work recorded` when
there is no Program line or no plan. Step 7 turns this into the launch block
once the choice is made.

Present the menu exactly as written — concise, with every option coming
from the list above. The menu is the last thing in your message: rulings,
findings and the summary go above it, never after, and never replace it with
a request in prose such as "tell me 'merge it'". Discarding the work happens
only in response to your human partner explicitly asking for it (see "If your
human partner asks to discard the work" below). Wait for their answer; the
integration decision is theirs.

## Step 5: Execute Choice

Read [execute-choice.md](references/execute-choice.md) before you carry out the chosen option.

## Step 5b: Record the plan as completed

A merged plan leaves no committed trace that it ran: its ledger lives in the
gitignored workspace that Step 6 deletes, and its branch is deleted with it.
Without a record, dagents:project-status cannot tell a merged plan from
one nobody ever started, and will recommend re-executing finished work.

So append one line to `<docs>/plans/completed.md` in the adopting
project. The write is bound to the **outcome**, not to Step 6 — Step 6 also runs
for a confirmed discard, and never runs for Options 2 and 3.

The two line forms:

```markdown
- 2026-09-12 `docs/dagents/plans/2026-09-12-example.md` — merged into `main` at 6a4619a
- 2026-09-12 `docs/dagents/plans/2026-09-12-example.md` — via PR
```

Either prefix names the same document: an entry spelled
`docs/superpowers/<rest>` already records the plan `docs/dagents/<rest>`, so
never add a second line for it.

| Path | When | Which form |
|---|---|---|
| Option 1, merge locally | On the base branch, as its own commit, after Step 5's merged-result verification passes | the `merged into` form |
| Option 2, push and PR | On the branch, before the push | the `via PR` form |
| Option 3, keep as-is | Never | — |
| Confirmed discard | Never | — |

Two branches each appending a last line conflict on integration. Adopting
projects add `<docs>/plans/completed.md merge=union` to
`.gitattributes` so those appends resolve without one; say so once if the file
is missing that line.

There is no index when a project adopted the plugin mid-programme. Create it
with this first line; do not backfill plans whose outcome you cannot verify.

The date is the date the plan landed, which is today's date when you write the
line — not the plan file's own date. Commit an Option 1 index line as
`docs(plans): complete <slug>`, which fits the 50-character subject limit where
a full basename would not.

**Carry open findings with it.** The ledger is the only record of what the run
left open, and Step 6 deletes it.

When a register covers this plan's spec, it is where open work lives, and the
prose note is not written. In the same commit as the index line:

- resolve every row `scripts/register plan-rows PLAN_FILE` lists — with
  `scripts/register set <register> <id> done`, or `verify --note <what is owed>`
  when the row's acceptance names a check only your human partner can perform;
  a row any task cites whose complete line reads
  `(deferred by the auto run)`, even when a completed task also cites it, is set with
  `scripts/register set <register> <id> deferred --note "deferred by the auto run: <the line's Ruling>[; partial commits <a7>..<b7> | ; unmerged task ref <ref>]"`
  instead, with the line's `partial commits` or `unmerged task ref` clause when it has one,
  whichever finish action runs this step, never `done` or `verify`, even over
  a `done`; any other `done` or `n/a` row is left as it is;
- add a row for every `minor (deferred)` line, every `parked` line, every
  complete line's `discovered:` field that is not `none`, and every final-review
  finding you left for your human partner, with
  `scripts/register add <register> "<item>"` — `--state deferred --note <the
  ruling>` only when a ruling already says no one will do it; plain `open`
  when it is work, or when it waits on your human partner's ruling. A
  `deferred` row is resolved, so `next-step` never routes to it; an open row
  with no assignment routes to a ruling session.

When `scripts/roadmap status` exits 0 (it reads this checkout's roadmap: a
roadmap workspace's own, none in an epic-register workspace), run
`scripts/roadmap settle --spec <the plan's Spec path>` after resolving those
rows, and again for its `**Program:**` spec if any; commit the changes with
them. Settle moves an epic row assigned to the spec to `verify` once every
row covering it is resolved or `verify`, never `done`: only
dagents:closing-a-milestone makes it done. Settle before Step 7, so
`next-step` routes to the next epic, not this one.

When no register covers the plan, write
`<docs>/notes/<slug>-followups.md` instead, listing those same
findings one bullet each with its task number. Write nothing when all of them
are empty. Either artifact travels with the same outcomes as the index line:
Options 1 and 2 only.

## Step 6: Cleanup Workspace

Read [cleanup.md](references/cleanup.md) before you remove the worktree. A
lane is closed from its workspace; only `scripts/workspace remove` removes a
workspace.

## Step 7: Report the Next Step

**Runs after Options 1, 2 and 3.** A discard ends at Step 6: the work is
gone, so nothing follows from it.

If this work came from a plan file, run `scripts/next-step --complete PLAN_FILE`
(see using-dagents §Session Budget; after Option 3, `--kept`: the branch is not
integrated), with the
working directory inside the repository — after Option 1 that is the main
repo root. It prints a `## Next session` block naming what follows the plan:
the next program sub-project or roadmap epic with its launch command and
first prompt, the milestone audit when the current milestone has nothing open,
or that the program or roadmap is complete, or that the plan records no
follow-on work. It
also rewrites the plan's `<handoff>` to match. On exit 4, say the handoff
file could not be written.

The last thing in your final message is that block, verbatim. Without a
plan file, when something follows (a register row this work left open, a
finding awaiting a ruling), run
`scripts/next-step --adhoc --phase <design|build> --next "<what follows>"`
(plus `--notes <file>` when Step 6 wrote one) —
`design` when what follows is rulings, a spec or a plan — and end with the
block it prints, verbatim. When nothing follows, run
`scripts/finish-choice clear` (the choice is used up) and end with: "No plan
file — no follow-on work recorded."

A session about to end on a block whose Next line starts `Nothing —` asks
each open question through `scripts/ask "<question>"` instead and ends on
the question, without the block, then runs the same `next-step` call again
once it is answered.

When the ledger holds a `CI:` line, the final message quotes it.

## Quick Reference

| Option | Merge | Push | Keep Worktree | Cleanup Branch |
|--------|-------|------|---------------|----------------|
| 1. Merge locally | yes | - | - | yes |
| 2. Create PR | - | yes | yes | - |
| 3. Keep as-is | - | - | yes | - |
| Discard (explicit request only) | - | - | - | yes (force) |

## Common Rationalizations

Read [rationalizations.md](references/rationalizations.md) before you skip a step of finishing.
