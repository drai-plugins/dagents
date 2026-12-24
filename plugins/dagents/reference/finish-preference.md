# Finish Preference

A run ends while its human is away more often than not, and a finishing menu
nobody answers leaves the finished branch unintegrated. So the finish action
is asked once, before the first task, and
dagents:finishing-a-development-branch carries it out as soon as the final
review is clean, with no menu and no wait. Choosing "Decide then" keeps the
menu.

`scripts/finish-choice` keeps the choice (see using-dagents §Session
Budget). Pass `--plan PLAN_FILE` in a plan run; leave it out for work done
without a plan.

## Auto run

An auto run ([auto-run.md](auto-run.md)) never asks the question below. Under
`autoRun=on` the spec review asks it when `finishAction` is `ask`, and the
answer is recorded with `scripts/finish-choice set <action> --plan PLAN_FILE`
once the plan is attached. Finishing reads `scripts/finish-choice next` as
below and carries `menu` out as Keep As-Is, with no menu; a blocked case ends
the run as the table's last column says.

## The setting

`finishAction` (`scripts/dagents-config`, or the cockpit's Finish tab): `ask`,
the default, keeps the question below. With `merge`, `pr`, `keep` or `wait`,
`scripts/finish-choice get` records and prints that action whenever nothing is
chosen yet, so the question is never asked: the "skip the question when `get`
prints a choice" rule already covers it. A choice recorded this way has no base
branch (`base` is null): finishing finds it as its Step 4 says.

## When to ask

- **A plan run** (dagents:subagent-driven-development or
  dagents:executing-plans): at Setup, before the pre-flight and Task 1.
  Skip the question when `scripts/finish-choice get --plan PLAN_FILE` already
  prints a choice, or when the plan's ledger already exists: a resumed run
  never stops to ask: finishing carries out the choice recorded at its
  start, or shows its menu when there is none. `get` prints a choice when
  the plan's spec carries a `Finish: <merge|pr|keep>` line in `## Decisions`,
  the spec review's answer: it reads and records that line itself, so the
  question asked there is never asked again.
- **Work without a plan** that you will finish with
  finishing-a-development-branch (implementation on its own branch or
  worktree, straight from the chat): before the first change, once
  dagents:using-git-worktrees has the workspace ready.
- Never in the middle of a run, and never again once answered.

## The question

Determine the base branch first, as finishing Step 3 would (the plan, the
conversation, the branch's upstream), so the merge option names it. Then ask
exactly this, as the last thing in the message:

```
Before Claude starts: when the implementation is done and its final review is
clean, what should Claude do?

1. Merge back to <base-branch> locally
2. Push and create a Pull Request
3. Keep the branch as-is
4. Decide then: show the finish menu and wait for your answer

Which option?
```

From a detached HEAD the merge option does not exist: offer "Push as new
branch and create a Pull Request", "Keep as-is" and "Decide then: show the
finish menu and wait for your answer".

Ask before this run writes anything to its ledger: the stop hook holds a turn
that wrote a ledger and ends on anything but the next step. Record the answer,
with the base branch the merge option named, and start work in the same turn
("Decide then" records `wait`):

```bash
bash <plugin-root>/scripts/finish-choice set <merge|pr|keep|wait> --base <base-branch> [--plan PLAN_FILE]
```

An answer that is not one of the options (a question, a change of plan) is
handled first; ask again only if it left the choice open. Asking is the only
pause this adds: a run never stops again for it.

## At finishing

finishing-a-development-branch Step 4 reads
`scripts/finish-choice next [--plan PLAN_FILE]` after its in-flight check, and
nothing else, to decide between carrying a choice out and showing the menu.
Its first line is `merge`, `pr`, `keep` or `menu`; a `base <branch>` line
names the recorded base, and a `blocked <case> <reason>` line resumes a
blocked choice. A non-zero exit (no jq, outside a repository) reads as `menu`.

**Precedence.** A recorded `merge` or `pr` is the owner's instruction for
this plan. A project's general rule about what to do at the end of a plan does
not change it, and the blocked cases below are the only ones in which it is
not carried out at once. Failing tests at Step 1 stop before Step 4 and leave
the record unanswered, so the next run of finishing carries the choice out.

An explicit instruction from your human partner in the session (keep it, open
a pull request instead) replaces the recorded action: record it with a plain
`scripts/finish-choice answer <action>` and carry it out.

**In a feature workspace or lane** (`scripts/workspace status` exits 0),
with HEAD off the workspace branch and the record neither answered nor
blocked, `next` prints `merge` and `base <workspace branch>` over a recorded
`pr` or `keep`, the spec's `Finish:` line and `finishAction`: a plan of the
programme always merges into the workspace branch, and `next` records that
merge (`source: workspace`). An answered record still prints `menu`, a
blocked one repeats its case, and on the workspace branch itself, the
feature's own finish, `next` reads the record as anywhere else.

**A chosen keep.** A recorded `keep`, whether from the question, the spec's
`Finish:` line, the setting or a project rule, is carried out as Keep As-Is
and answered with a plain `answer keep`. A later finishing run gets `menu`,
since no integration choice exists.

## Another session's record

Without `--plan` the record names the session that wrote it. While that is
another session than this one and still live (its beat fresh or unreadable),
`set`, `get`, `answer` and `clear` change nothing and exit 4, and `next`
prints `menu`, then `owner <id>`:

- Before the first change of unplanned work, exit 4 from `get` or `set`: ask
  nothing; say that this checkout's no-plan record belongs to live session
  `<id>` and that the finish menu will be shown when the work is done.
- At finishing, `owner <id>` from `next`: show the menu, carry out the
  answer, and skip `answer` and `clear`.
- A blocked finish whose `answer --blocked` exits 4: say what blocked it and
  that it was not recorded.

## Blocked cases

When a case applies, record it with
`scripts/finish-choice answer <action> --blocked <case> "<reason>" [--plan PLAN_FILE]`,
say what blocked it, and end on the next-step block
(`scripts/next-step --kept PLAN_FILE`). Show no menu: the choice stands. The
refused-worktree-removal question is a different question and stays. The
first four are tested in an auto run only, and the three waivable ones block
a `merge` only.

| Case | When | Kind | An auto run ends |
|---|---|---|---|
| `deferred-task` | the ledger holds a `Task <N>: complete (deferred by the auto run)` line | waivable | finished, with its ruling |
| `cannot-test` | the `Acceptance QA: complete` line reports a nonzero `cannot-test` count (a `skipped (depth light)` line carries none) | waivable | finished, with its ruling |
| `deferred-rows` | the run added a deferred row whose Item begins `A<n>:` or whose Note is `critic Blocker unresolved` or `final review residual` (a row deferred at the spec review counts) | waivable | finished, with its ruling |
| `ui-proof` | Step 1b's `ui-proof check` is red after the Prove re-run | rechecked | finished, with its ruling |
| `lock` | the finish lock's wait ran out, or the base holds a failed merge (exit 5) | rechecked | finished, with its ruling |
| `no-base` | no base branch is known, or HEAD is detached, for a `merge` | rechecked | finished, with its ruling |
| `staged` | the primary's index holds staged changes | rechecked | stopped, with the reason |
| `merged-red` | the merged result failed its tests | rechecked | stopped, with the reason |
| `git` | a checkout, pull, merge or push was refused | rechecked | stopped, with the reason |
| `workspace-busy` | `scripts/workspace merge` exited 6: the workspace is busy with other work, so a lane's plan waits | rechecked | finished, with its ruling |

The next session reads `finish-choice next` and gets the recorded action.

- **Rechecked.** The step that found the case tests it again. Still true:
  record it again and end on the same block, with no merge. No longer true:
  run a plain `answer <action>` and carry the action out with no menu.
  `no-base` cannot clear by itself: an attended session asks Step 3's base
  question once through `scripts/ask`, then merges; on a detached HEAD the
  block says a branch is needed.
- **Waivable.** A person has to look at it, and nothing in the repository
  clears it, so the blocked prompt ends with `I have looked at: <reason>.`
  When the session's launching prompt carries that sentence, write
  `Ruling: owner accepted <case> — <reason>` on the ledger, run a plain
  `answer <action>` and carry the action out with no menu. Without it
  (finishing started some other way), ask that one yes-or-no question through
  `scripts/ask`; never show the menu and never merge unasked.

**Work without a plan.** Its record is `<state>/sdd/finish.json`. A blocked
one survives `next-step --adhoc`, `--kept` and `--complete` and
`finish-choice clear`, and `next` reads it only on the branch it names. Step
7's `--adhoc` call for a blocked finish passes the blocked prompt's carry-out
sentence (`carry out the recorded <action> into <base>; the run kept the
branch because <reason>.`, then for a waivable case `I have looked at:
<reason>.`) as its `--next` text.

## When your human partner answers the menu

Run `scripts/finish-choice answer <merge|pr|keep|discard> [--plan PLAN_FILE]`
before acting on the answer, then carry it out.
