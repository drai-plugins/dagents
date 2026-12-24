# Step 5: Execute Choice

**Whose choice it is.** When your human partner answers the menu, run
`scripts/finish-choice answer <merge|pr|keep|discard> [--plan PLAN_FILE]`
first, then carry out their answer. When Step 4 carries out a recorded
choice, it is theirs, made before the run. An immediate finish never asks:
where a step would ask (a refused worktree removal, a failing merged result,
a rejected push), it stops, leaves everything in place, reports what stopped
it and shows the menu; never pick a destructive answer for your human
partner. Where it meets a blocked case
([finish-preference.md](../../../reference/finish-preference.md) §Blocked
cases), it records the case there, ends as that section says and shows no
menu.

**The base of a recorded choice** is the `base` line `finish-choice next`
printed. With none, or `none`, take it from the plan, the conversation or the
branch's upstream, as Step 3 does, without asking or confirming. A name counts
only when it is a local branch other than this one, checked with
`git show-ref --verify --quiet refs/heads/<name>`. Drop a remote prefix
(`origin/main` is `main`) only when no local branch has the whole name and its
first segment is a configured remote (`git remote`), so a local `feature/x`
stays `feature/x`. When none of those names one, `merge` records `no-base` and
`pr` opens its request against the repository's default branch. On a detached
HEAD, `merge` records `no-base` and `pr` pushes a new branch
(`git push origin HEAD:refs/heads/<new-branch>`).

**The primary's commands.** The merge runs in the primary checkout. A session
whose start folder is elsewhere runs those commands as `cd '<primary>' && …`
in one Bash call. A session that entered its worktree with the platform's
entry tool first leaves it with the platform's exit tool, keeping the
worktree, because the harness refuses its git commands outside the worktree.
Where the exit does not lift the refusal, or there is no exit tool, record
`scripts/finish-choice answer <action> --blocked git "this session entered its worktree with the platform tool" [--plan PLAN_FILE]`;
the blocked prompt's launch line starts the next session in the worktree,
which it must not enter with the tool.

### Option 1: Merge Locally

A local merge runs under the finish lock (`bash <plugin-root>/scripts/finish-lock`),
attended or in an auto run, so one finish at a time merges in the primary
checkout and no other session's commit lands between the merge and the test
of its result:

1. **Take the lock** before `git checkout <base-branch>`, in a Bash call whose
   `timeout` is 600000:
   `bash <plugin-root>/scripts/finish-lock take --wait 540 --plan PLAN_FILE --base <base-branch>`.
   - In an auto run the take comes before `finish-choice answer`. Exit 4
     repeats the call until `DAGENTS_FINISH_WAIT` seconds (default 3600) have
     passed since the first. A wait that ran out, and exit 5, record
     `lock`: `finish-choice answer merge --blocked lock "the primary was held by <holder>"`
     or `… "the base holds a failed merge of <plan>"`, with the ruling
     `bash <plugin-root>/scripts/auto-run ruling add "finish: kept the branch — <the same reason>"`,
     Step 7 with `--kept`, the final message naming the holder, and the run
     ending as finished, not stopped.
   - Attended, say what holds the lock (the exit 4 line names it) and wait
     the same way; at the bound, or on exit 5, record `lock` the same way and
     end on Step 7's `--kept` block.
2. **A clean index.** When the primary's index differs from HEAD
   (`git diff --cached --quiet` fails), look again every 30 seconds for up to
   5 minutes, then run `bash <plugin-root>/scripts/finish-lock release`,
   record `staged` with the reason `the primary's index holds staged changes: <paths>`
   (`git diff --cached --name-only`), and stop with that reason.
3. **Merge and verify** as below. When the checkout, the pull or the merge is
   refused or conflicts: run `git merge --abort` when a merge is in progress
   (`git rev-parse -q --verify MERGE_HEAD`), put the primary back on the
   lock's `primaryBranch` (`bash <plugin-root>/scripts/finish-lock status`
   prints it) with `git checkout <primaryBranch>`, run
   `bash <plugin-root>/scripts/finish-lock release`, record `git` with git's
   first line as the reason, then stop as Step 5's "Whose choice it is" says. When HEAD is no longer the merged head after the
   suite, the final message names the commits that landed in between
   (`git log --oneline <merged head>..HEAD`).
4. **On a green result** make the finish's commits to the base (Step 5b; the
   lock's holder needs no `with`), then follow the Order in a local merge
   below. Then run `bash <plugin-root>/scripts/finish-lock release`, before
   Step 7's `scripts/auto-run stop`: a stop after the merge finds the base
   moved and leaves the run's lock `failed`, and the release then finds no
   lock of the caller's to free.
5. **On a red result,** when the lock's `primaryBranch` is neither the base
   nor the branch just merged, put the primary back on it; the merge stays on
   the base's ref for a person to look at. Then run
   `bash <plugin-root>/scripts/finish-lock fail`, record `merged-red`, and
   only then stop as below (`scripts/auto-run stop --reason …` in a run, after the `fail`
   whatever order the skill's list of stops gives).

A pull request, a kept branch, base `none` and a detached HEAD take no lock.

#### In a feature workspace or lane

When `scripts/finish-choice next` printed `base <workspace branch>` (a plan's
branch in a feature workspace or one of its lanes), the merge runs in the
workspace checkout (the `workspace` line of `scripts/workspace status`), never
in the primary, and `scripts/workspace merge` takes the place of steps 1 to 3
above and the git block below:

- Run `bash <plugin-root>/scripts/workspace merge --plan PLAN_FILE` in the
  workspace, in a Bash call whose `timeout` is 600000.
- **Exit 6** (the workspace is busy; a lane's plan): run
  `scripts/finish-choice answer keep --blocked workspace-busy "<its message>" --plan PLAN_FILE`,
  then end on Step 7's `--kept` block. The lane stays until the workspace is
  idle, and routing then names its merge.
- **Exit 4** (a conflict, uncommitted changes or a lock held elsewhere):
  report its message and every path it lists, and stop with both branches as
  they are (`merge` aborted any merge and released the lock).
- **Exit 0:** the finish lock `merge` took stays held. In the workspace run
  the merged-result suite (as below), make Step 5b's commits there, run Step
  6's `plan-worktree close` (a plan cut in place returns the workspace to its
  branch; a lane is removed, from the workspace), then
  `scripts/next-step --complete PLAN_FILE` in the workspace, and only then
  `bash <plugin-root>/scripts/finish-lock release`. On a red suite run
  `bash <plugin-root>/scripts/finish-lock fail`, record `merged-red`, and
  stop as step 5 says.

**The feature's own finish.** On the workspace branch itself, take the branch
and base from `bash <plugin-root>/scripts/workspace check-finish` (`branch` and
`base` lines; exit 4 names an open lane or the busy reason: report it and
stop), then merge, open the PR or keep it as Options 1 to 3 describe for any
branch. That finish names no PLAN_FILE: it writes no `completed.md` line, no
register row and no roadmap settle (Step 5b and its settle step are skipped,
because every plan resolved its rows inside the workspace, and the outside
guards refuse those writes in the primary while the workspace record exists).
After a local merge, run `bash <plugin-root>/scripts/workspace remove` from
the primary, which parks the workspace's state and deletes its worktree and
branch; after a PR, the workspace stays until the PR is merged, then run
`remove`.

```bash
# Get main repo root for CWD safety
MAIN_ROOT=$(git -C "$(git rev-parse --git-common-dir)/.." rev-parse --show-toplevel)
cd "$MAIN_ROOT"

# Merge first — verify success before removing anything
git checkout <base-branch>
git pull
PRE_MERGE=$(git rev-parse HEAD)
git merge <feature-branch>

echo "$PRE_MERGE"

# Verify the merged result: gates when the project declares a manifest
# (dagents:running-gates runs first, with the sha printed above as its base),
# then the full suite through suite-run in every case. --from names the
# checkout the branch was verified in, so a pass recorded there is reused and
# a command runs only when the merged tree differs from the verified tree.
bash <plugin-root>/scripts/suite-run --from <feature worktree> -- bash -c '<full suite command>'
```

The SHA on an Option 1 line is the base branch head after the merge, not the
merge commit's own hash — a commit cannot contain its own hash, and the merge
fast-forwards when it can, leaving no merge commit at all.

`<full suite command>` is the `**Integration check:**` command of the plan
being finished, else the project's test command. `bash -c` keeps the row's
key the one writing-plans, task-step and ci-mirror look up; a single quote in
the command is escaped as
[delegated-task.md](../../../reference/delegated-task.md) §2 says. The suite call is made
whether or not the project declares gates. suite-run reuses a pass recorded
at the same tree, in this checkout or in the one `--from` names
(`suite: reused pass at <sha7>`), so the command runs only when the merged
tree differs from the verified tree, as after a merge that was not a
fast-forward. Tell dagents:running-gates to add the same
`--from <feature worktree>` to each of its `suite-run` calls; leave `--from`
out when the branch was verified in this checkout. Either way the main
checkout gets one full-suite row for each merge head (a reuse appends a
`reused` row). dagents:closing-a-milestone reads these
rows.

Shell variables do not survive between Bash calls, so `$PRE_MERGE` is gone by
the time dagents:running-gates runs. Pass the base as the literal sha the
`echo` printed. A gates manifest whose `Repo` fields name several
repositories needs one base per repository: capture each repository's
pre-merge `git rev-parse HEAD` the same way, before that repository's merge,
and name each sha with its repository.

If tests fail on the merged result: run step 5 of the finish lock above, then
stop, leave the worktree and branch in place, and investigate — nothing has
been pushed, so the merge is local and recoverable.

Step 5b also writes the plan's review record before its commit (The review
record, below).

**Order in a local merge.** `next-step --complete` reads registers, the
roadmap and `completed.md` from the tree it runs in, so it runs in a checkout
that is on the base and holds Step 5b's commits. After those commits:

- Unless a borrowed worktree's `returnTo` is the base
  (`scripts/plan-worktree owned "$WORKTREE_PATH"`): with the primary still on
  the base, run Step 6 (`plan-worktree close`, which also deletes the merged
  branch), then Step 7 in the primary, as
  `scripts/next-step --complete --launch-in "$WORKTREE_PATH" PLAN_FILE` when
  `close` printed `kept`; then put the primary back on the lock's
  `primaryBranch` when that is neither the base nor the merged branch.
- When a borrowed worktree's `returnTo` is the base: put the primary back on
  its `primaryBranch` first, run Step 6, which returns the worktree to the
  base, and run Step 7's `scripts/next-step --complete PLAN_FILE` inside the
  worktree.

Then `finish-lock release`, before Step 7's `auto-run stop`.

After a local merge, nothing was pushed, so do not wait: print `gh run list --commit <merge sha>` and `gh run watch <id>` for your human partner to run after pushing, and never call the branch CI-green.

After a local merge, run `bash <plugin-root>/scripts/ci-run drop-branch PLAN_FILE` before Step 6 removes the workspace, which holds `ci-run.json`, and report the one line it prints (`ci: deleted origin/<branch>`, `ci: kept origin/<branch> — <reason>` or `ci: none — no pushed commit recorded`). It deletes the remote branch only when the final review's `ci-run push` created it and the remote head is still the pushed commit; it always exits 0. Run it before the Early CI delete below, which then finds no branch where `drop-branch` deleted it.

On a plan with an `**Early CI:**` line, delete the remote branch after the local merge when `git ls-remote --exit-code --heads origin <feature-branch>` finds it and the sha it prints is an ancestor of the merge (`git merge-base --is-ancestor <sha> HEAD`): `git push --force-with-lease=<feature-branch>:<sha> origin :<feature-branch>`. A remote branch holding a commit the merge lacks, such as one pushed by someone else, is kept with one line saying so; the lease keeps it too when that push lands between the check and the delete. A delete that fails prints one line and does not stop finishing.

### Option 2: Push and Create PR

Write the plan's review record before Step 5b's commit (The review record,
below) and commit it with the index line: first record the plan in the
completed index (Step 5b) and commit it on the branch, so the line travels
with the PR. Then:

```bash
git push -u origin <feature-branch>
# From a detached HEAD, name the new branch on the remote:
# git push origin HEAD:refs/heads/<new-branch>
```

Then create the pull/merge request against <base-branch> with the code host's
tooling — its CLI if one is available, or the creation URL most forges
print when you push — following the repo's PR template and conventions if
present, and report the URL to your human partner.

End the request's text with what is left open. People review there, and the
ledger never reaches them:

```markdown
## Left open

- <each open finding: a deferred Minor, a parked or discovered item, one the final review left>
- <each `Ruling:` line of the ledger, with what it costs if wrong>
```

The findings are those Step 5b carries and the rulings those Step 3 printed, a
line each; write `none` when there is neither. Read the whole text once before
you send it: no key, password, token or private path goes out.

Keep the worktree — your human partner iterates on PR feedback there.
A pull request keeps the pushed branch: do not run `ci-run drop-branch`.

A PR later closed unmerged undoes the record. In the kept worktree, remove the
plan's `via PR` line from `completed.md` and commit it, set each row Step 5b
resolved back to `open` with `--note "PR <url> closed unmerged"`, and run
finishing again.

Then wait for CI as `### Wait for CI` says, with `sha` being `git rev-parse HEAD` at the push.

### The review record

When the plan has a ledger, write its review record before Step 5b's commit:

```bash
bash <plugin-root>/scripts/review-record retain PLAN_FILE [--from <worktree path>]
```

On Option 1 from a linked worktree, pass the literal `WORKTREE_PATH` Step 2
captured as `--from`: Step 5b runs in the main checkout, and the ledger is
in the worktree. Option 2 runs where the ledger is and needs no `--from`.
Add the path the script prints to the commit that holds the index line.

- Exit 3: the ledger holds no review lines. Say so in one line and go on.
- Exit 4: no ledger was found, and the script printed where it looked. Do
  not go on to Step 6, which deletes the workspace, until you have found
  the ledger and rerun with `--from`. When it cannot be found, tell your
  human partner that the review record will be lost before Step 6 runs;
  in an auto run, name the loss in the final message.
- Any other non-zero exit: no record was written. Treat it as exit 4, and
  name the script's message.

Option 3 and a discard write no review record.

### Option 3: Keep As-Is

Report: "Keeping branch <name>. Worktree preserved at <path>."

With keep on such a plan, say that the remote branch `origin/<feature-branch>` exists. This applies only when `git ls-remote --exit-code --heads origin <feature-branch>` finds the branch, so a failed early push says nothing false.

### Wait for CI

Finishing waits for CI only when it pushed: Option 2, or an Early CI push whose head is the final head. An Early CI push whose head is the final head means the ledger's last `Early CI: dispatched run <id> at <sha7>` line names `git rev-parse --short HEAD`, and its run id is the one to watch. Only keep reaches that case, since Option 1 never waits and Option 2 pushes again: with keep, the skip below does not apply to such a push.

Run `gh run list --commit <sha>`, then `gh run watch <id>` as a background Bash command. When it lists several runs, add `--workflow <file>` for each workflow file the `**CI:**` line names and watch each run found, one background watch and one `CI:` line per run. Set the call's `timeout` to (90 × 60 + 120) × 1000 ms, because a background call otherwise stops at 30 minutes. In an auto run, end the turn and resume on the notification.

When no run for the commit appears within 60 seconds, print one line saying so and skip the wait; never call the branch CI-green.

Record `CI: <sha7> run <id> <green|red|still running at 90 min>` on the ledger. Read the result with `gh run view <id> --json conclusion,jobs`.

- Green completes the branch.
- Red reopens the branch through dagents:systematic-debugging, naming each failed job and step; push the fix and wait again.
- A run still going after 90 minutes is reported as not done, never as done.
- In an auto run, a run still going after 90 minutes runs `scripts/auto-run stop --reason "CI run <id> still running at 90 min"` before the final message.

With keep, no `gh` (`command -v gh` fails), `gh` not logged in (`gh auth status` exits non-zero), or a CI line of `none`, print why in one line and skip the wait; never call the branch CI-green. The CI line is the plan's `**CI:**` header line, read from the plan file finishing was given. A plan with no such line counts as `none`.

### If your human partner asks to discard the work

This path exists only as a response to an explicit request to throw the
work away. Confirm first:

```
This will permanently delete:
- Branch <name>
- All commits: <commit-list>
- Worktree at <path>

Type 'discard' to confirm.
```

Wait for that exact confirmation. When it arrives:

```bash
MAIN_ROOT=$(git -C "$(git rev-parse --git-common-dir)/.." rev-parse --show-toplevel)
cd "$MAIN_ROOT"
```

Run `bash <plugin-root>/scripts/ci-run drop-branch PLAN_FILE` first, while the
workspace still holds `ci-run.json`, and report the one line it prints: it
deletes the remote branch only when `ci-run push` created it and the remote
head is still the pushed commit.

Then clean up the worktree (Step 6) and force-delete the branch:

```bash
git branch -D <feature-branch>
```
