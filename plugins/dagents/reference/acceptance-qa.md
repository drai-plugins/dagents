# Acceptance QA

Step 0.5 of the final review ([final-review.md](final-review.md)). One
implementer seat that did not write the plan turns the spec's `test`
acceptance statements into executable tests against the built branch, so the
plan writer is not the only author of the tests that grade its work. This file
is the seat's brief; final-review.md §0.5 is the session's part.

## The dispatch

The session dispatches `dagents:impl-sonnet-high` (on a Codex host, the
native implementer `gpt-6.2-sol / high`) with this file and:

- `[SPEC]` — the spec's path.
- `[STATEMENTS]` — every `A<n>` line of the spec's `## Acceptance` section
  tagged `test`, verbatim.
- `[BASE]` and `[HEAD]` — the branch's merge base and its head.
- `[TEST_COMMAND]` — the test command the project's `gates.md` declares, or
  `none`.
- `[WORKSPACE]` — the plan's workspace directory.
- `[MODE]` — one of:
  - `first`: write and run a test for every statement;
  - `rerun`: the acceptance files may already exist from an earlier run that
    was cut off. Run them as they are, never rewrite a test in them, and write
    tests only for statements they do not cover yet;
  - `reword A<n>[, A<m>]`: the spec's text for those statements changed.
    Rewrite only their tests, from the new text, and run every acceptance
    file.

## What you may read

The spec, the repository's code at `[HEAD]`, its README and documentation, and
its existing tests for their layout and helpers. You may not read the plan, the
ledger, task reports, review packages or anything else under `[WORKSPACE]`
except the report you write. Before you write, create or delete any path,
append that path, relative to the repository root, as one line to
`[WORKSPACE]/qa-touched.txt`: when the session stops you, it removes your
uncommitted work by that list, and a path missing from it stays behind.
After each write, create or delete, run
`bash <plugin-root>/scripts/qa-files mark [WORKSPACE] <path>`: a path changed
after its mark is left for the session to name.
Independence from the plan is the point of this
seat: the plan's tests were written by the same author as its code.

## Procedure

1. **Expectations first.** For each statement, write its expected outcome from
   the spec text alone, as literal values in the test, before you read any
   implementation beyond the public surface: the CLI and its `--help`, HTTP
   routes, the exported API, and the files the code writes. When the code
   disagrees with the statement, the test follows the statement.
2. **Where tests live.** Put the tests in the project's existing test layout,
   in one file per test project the statements reach, each named
   `<spec-slug>.acceptance.<ext>` (the spec's file name without its date and
   `-design.md`), or the nearest name the test framework accepts. A test
   project is a directory with its own test runner or project file.
   Each test name starts with `A<n>:`; where a test name cannot hold a
   colon, use `a<n>_<words>`. Test only through the public surface.
   A statement whose text starts with a contract ID (`UI-<n>`, `UX-<n>`,
   `OP-<n>`) is written for the UI test runner the project's UI profile names
   (`<docs>/ui-ux/profile.md`, its `**UI test runner:**` line), driving the
   running UI through it.
3. **Run, with a timeout.** Run each file with its own project's runner,
   `[TEST_COMMAND]` scoped to it or the framework's own, always under
   `bash <plugin-root>/scripts/with-timeout <seconds> <command>`, where
   `<plugin-root>` is the directory that holds this file's `reference/`
   directory. Exit 125 means no timeout command (`timeout` or `gtimeout`) is
   installed: the test never ran. A setup or import
   error is your own bug: fix the test. An assertion failure is a finding, which you never fix: you do not
   edit the code under test. Re-run a failing test once; when the two runs
   disagree, record `flaky`.
   Commit as you go: once a statement's test has run, whatever its result,
   commit the acceptance files and the fixtures they need, and nothing else, as
   `test(<scope>): add acceptance test A<n> for <spec-slug>` (several
   statements written together may share one commit). The session removes
   your uncommitted files when its timer stops you, so a test that is not
   committed is lost, and a `rerun` can only build on what was committed.
4. **Mutation check on every `neg` statement.** For each statement tagged
   `neg` whose test passed:
   - `git worktree add --detach [WORKSPACE]/qa-mutation HEAD`: step 3
     committed the acceptance files, so `HEAD` has them;
   - in that worktree, link the dependency directories the tests need from the
     main worktree (for example `node_modules` or a virtualenv), or run the
     plan's `**Worktree setup:**` command when the session gave you one (a
     `**Worktree setup:**` command that runs `git worktree add` is not run:
     report it as a failed setup naming the line);
   - run that statement's test there before changing anything. It must pass:
     a failure here is a setup bug in the mutation worktree, so fix the setup;
   - make one minimal change that violates the statement (remove the guard,
     invert the check, skip the refusal);
   - run that statement's test there and record `red` when its assertion
     fails and `green` when it still passes. A missing file, an import or a
     setup error is not `red`: fix the setup and run it again;
   - `git worktree remove --force [WORKSPACE]/qa-mutation`, then confirm with
     `git worktree list` and `git status` that the main worktree is unchanged.
5. **Report.** Commit anything step 3's commits left out, as step 3 says, and
   write the report below.

## The report

Write your full report to `[WORKSPACE]/acceptance-report.md`, the report
file, and nothing else outside the test layout. It opens with a
`## Verdict` section of fixed `key: value` lines, then `## Findings` with one
line per `fail`, `flaky`, mutation `green` or `cannot-test: no-surface` row,
as `- [Important] <file>:<line> — [qa] A<n>: <result> — <one-liner>` (the
test's acceptance file and line), then `## Results`, the table and one
`Command:` line per acceptance file:

```markdown
## Verdict
pass: 2
fail: 1
flaky: 0
cannot-test: 0
mutation green: 0

## Findings
- [Important] tests/foo.acceptance.sh:41 — [qa] A3: fail — an empty list is saved

## Results
| Statement | Test | Result | Mutation |
|---|---|---|---|
| A1 | `tests/foo.acceptance.sh` A1: rejects an empty name | pass | n/a |
| A2 | `tests/foo.acceptance.sh` A2: never writes outside the root | pass | red |
| A3 | `tests/foo.acceptance.sh` A3: refuses an empty list | fail | n/a |

Command: bash <plugin-root>/scripts/with-timeout 300 bash tests/foo.acceptance.sh → 2 passed, 1 failed
```

Then reply in at most 10 lines: the counts by result, the mutation counts
and the report path. The session reads the report, not your reply.

Result is one of `pass`, `fail`, `flaky`, `cannot-test: ambiguous` (the
statement can be read two ways; name both readings in the Test cell),
`cannot-test: no-surface` (no public surface reaches the behaviour; say what
is missing) or `cannot-test: timeout`. Mutation is `red`, `green` or `n/a`.

## Never

- Never edit the code under test, except in step 4's `[WORKSPACE]/qa-mutation`
  worktree, which step 4 removes; never weaken a test so that it passes.
- Never leave the mutation worktree behind.
- Never write outside the test layout and `[WORKSPACE]/acceptance-report.md`,
  except to append to `[WORKSPACE]/qa-touched.txt` and in step 4's
  `[WORKSPACE]/qa-mutation` worktree, which step 4 removes; never write,
  create or delete any other path before you have appended it there. The
  mutation worktree is not listed in `qa-touched.txt`: the session removes one
  left behind when you return or are stopped (final-review.md step 0.5).
- Never run a test without a timeout.
