# Reviews

Who reviews what, and when. [Back to the front page](../README.md)

This page is about Claude Code. What differs on Codex is in [dagents in Codex](codex.md#reviews).

## How deep a change is reviewed

dagents picks one of three depths by risk, not by the length of the plan:

- **`full`** for a new subsystem, or when security, loss of data, a migration or concurrency is
  involved, or a task has risk 3.
- **`standard`** when an interface changes that something else depends on, or a task has risk 2.
- **`light`** for everything else, however many tasks there are.

The spec records the depth in a `**Depth:**` line. You can set it yourself: write
`**Depth:** light` followed by a dash and `owner`. When the plan is written, the scores of its tasks
can raise a depth that dagents chose, never lower it and never change yours. A spec without the line
is treated as `full`.

| Step | `light` | `standard` | `full` |
| --- | --- | --- | --- |
| The session checks its own spec | yes | yes | yes |
| A judge looks for gaps in the design | no | yes | yes |
| A judge reviews the plan | one round | one round | up to two rounds |
| The checks that your project declares ([gates](project-files.md#gates)) | yes | yes | yes |
| Proof that a changed UI works | yes | yes | yes |
| An agent tests the statements of the spec | no | yes | yes |
| A judge reviews the whole branch | yes | yes | yes |
| Specialist reviews | security only | up to two, and test quality | up to four |

At `light` nobody tests the statements of the spec that need a test. The last message lists them as
`not verified (depth light)`.

With `autoRun` at `on`, the default, Fable reviews the spec at `standard` and `full` before you see
it. Otherwise the design is looked at by Opus alone.

**A judge weaker than your session is left out or replaced.** When the main session runs on Fable,
the reviews of the plan and of the design by Opus are skipped, because Opus would find little that
Fable missed. Reviews that cannot be left out go to a judge on the session's model.

## The review of a task

When an agent reports that a task is done, a judge compares its commits with the task.

| Task | Judge |
| --- | --- |
| Sum 0 to 5 | `judge-sonnet-high` |
| Sum 6 to 8, or risk 3 | `judge-opus` |

- **Small tasks share a review.** Up to four tasks with risk 0 or 1 and a sum under 5 are read
  together in one call.
- **What a judge scores.** Does the code do what the task says, does it change only that, was it
  checked, and is it well made: 1 to 20 points each, beside a verdict. The verdict decides whether
  the task goes back; the points do not.
- **Reports are files.** A judge writes its report to `.dagents/` and answers in at most ten lines,
  so the main session does not fill up.

An agent that says it is done must have written a report that says what it ran, what it found beside
the task and what it assumed. If the report is missing or a part of it is, a hook sends the agent
back to complete it. It does not do so for ever: after two such answers a third one passes.

## Rounds of fixes

What the judge finds goes back to be fixed, at most twice for each task. If something is still open,
another judge rules on it, once:

| Ruling | What follows |
| --- | --- |
| `CONFIRMED-GAP` | It has to be fixed |
| `PARK` | It may stay as it is, and the reason is written down |
| `AMEND` | The plan was wrong; it gets a correction, and the plan file stays as it is |
| `BLOCKED` | Only you can decide. An [auto run](sessions.md#auto-run) puts the task off instead |

The same judge rules when the plan contradicts itself or something cannot be checked. The session
decides only mechanical conflicts by itself, and it writes each ruling down.

## The review of the branch

After the last task, in this order:

1. The quick checks that your project declares run. A red one stops the review; in an auto run it is
   the first thing to be fixed.
2. If screens changed, the proof in the running UI must hold.
3. An agent tests the statements of the spec against the program.
4. `judge-opus` reads the whole branch. Specialists for security, silent failures, test quality, the
   language, type design and documentation read it too, when the change calls for them. `lensCap` sets
   how many at most, `0` none. In a plan of fewer than 20 tasks they report only what is critical or
   important; `lensMinorFrom` moves that line.
5. One agent fixes what was found, and the fixes are reviewed again.
6. The full test suite and the project's slower checks run once, on the last commit. With `heavyRun` at `ci`, the default, dagents
   may push the work branch and let your CI run it. See [Sessions](sessions.md#the-long-test-run).

**A test that already failed before the branch** is not counted against it.

## Reviews by Codex

Off by default. With the Codex plugin for Claude Code installed and `codexReview` set to `true`,
OpenAI's models review as well:

- `gpt-6.2-sol` reviews the tasks below risk 3 in place of a Claude judge.
- `gpt-6.2-astra` reads tasks with risk 3 first; then `judge-opus` confirms or rejects each finding.
- `gpt-6.2-astra` takes the first round on a plan, and at depth `full` a round on the branch.

Codex never reviews a task that another program built, so it does not judge its own work. When Codex
cannot be used, a Claude judge takes its place. For a single review, run `/codex:review` instead.

## Proof for screens

For a change of a screen, the spec gets numbered statements about how it looks, how it is used and
what it promises. Each task names the ones it builds. At the end Claude walks through the running
program (web, Windows, Linux desktop, Android or terminal) and takes pictures, and a judge reads them.
The branch review and the finish wait until that proof covers the files as they are now.

Programs for macOS and iOS cannot be proven this way. Their statements pass only when you say that you
accept them unproven, and an auto run stops there and waits for you.

In a project that has a file `docs/dagents/ui-ux/profile.md`, a hook also holds a session once when
it stops with changed screens and no proof. A last line `UI proof: pending` with a reason lets it go.

## What reviews cannot do

Judges are models too, and they miss things. Read the branch before you release it.
