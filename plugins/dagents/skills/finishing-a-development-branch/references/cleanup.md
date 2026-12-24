# Step 6: Cleanup Workspace

**Runs for Option 1 and confirmed discards.** Options 2 and 3 always
preserve the worktree. Both callers have already changed directory to the
main repo root — worktree removal must run from outside the worktree —
and use the `GIT_DIR`/`GIT_COMMON`/`WORKTREE_PATH` values captured in
Step 2, from before that directory change.

**In a feature workspace or lane** the main repo root above is the workspace
(the `workspace` line of `scripts/workspace status`): a lane's
`plan-worktree close` runs from the workspace and removes the lane, and a plan
cut in place closes in the workspace, returning it to the workspace branch.
`plan-worktree close` refuses the workspace itself and its branch; only
`scripts/workspace remove`, run from the primary after the feature's own
finish, removes them and parks their state.

**Save the usage report first (work from a plan).** In an auto run, or
whenever the primary checkout's `<state>/sdd/usage-markers.tsv` has a row
naming the plan, save the plan's usage report before anything below removes
its worktree, workspace or ledger:

```bash
bash <plugin-root>/scripts/usage-report --plan PLAN_FILE --save
```

It writes `<state>/sdd/usage-report-<plan>.json` in the primary checkout
(`<plan>` the ledger directory's name) and prints nothing. A later
`usage-report` with the ledger and workspace gone reports the plan's quality
fields from it, as of finishing. A non-zero exit writes no file and does not
stop the cleanup: say in the final message that the report was not saved.
When it cannot make the report (no Node, no marker row for the plan, or no
transcript the rows name) it exits 0, saves nothing and prints
`usage summary missing: <reason>` on stderr: the final message shows that
line.

A plan's workspace (`<state>/sdd/<plan>/`: briefs, reports, and the ledger
and `handoff.md` while progress is local) is git-ignored and lives in the
worktree, so it goes with it — `git worktree remove` deletes ignored files
without `--force`. Options 2 and 3 keep it for the next session.

**Carry the worktree's handoffs (Option 1 from a linked worktree, work
without a plan file).** Each checkout keeps its own handoffs, they leave with
the worktree, and the next session starts in the main repo root, so before
removing or leaving the worktree, read the worktree's handoffs
(`bash <plugin-root>/scripts/handoff list --checkout "$WORKTREE_PATH"` lists
them). An open item in their notes counts as something that follows in
Step 7, beside a register row this work left open and a finding awaiting a
ruling. When there is one, write a notes file carrying every open item
(handoff step 3) in the main repo root, for the key `scripts/next-step
--target --adhoc --phase <design|build> --next "<what follows>"` prints
there; Step 7's `--adhoc` call passes it with `--notes`. Work from a plan file carries nothing here:
its ledger and register hold what follows, and Step 7 runs `--complete`.

**Close the worktree** with one call, run from the primary, for a normal
repository too (`WORKTREE_PATH` is then the primary itself):

```bash
bash <plugin-root>/scripts/plan-worktree close "$WORKTREE_PATH" --branch <branch> --base <base> --plan PLAN_FILE
```

It removes a worktree made for the plan (its ignored state moves to
`<primary>/<state>/removed-worktrees/` first), returns a borrowed one to the
branch it was cut from, leaves one with no record in place (the host owns
it), deletes the merged branch and deletes the plan's workspace in that
checkout. Leave out `--plan` for work without a plan file; a confirmed
discard adds `--discard`. The final message always quotes the line `close`
printed.

**Exit 5** (`uncommitted files in <path>:` and the files): the worktree holds
files that exist nowhere else — uncommitted plans, notes, or scratch work.
Never `--force` on your own initiative. In an auto run, stop as a refused
removal does. Attended, show your human partner what is at stake and ask:

```
Worktree removal refused — these files were never committed:

<file list>

1. Commit them to <branch> before cleanup
2. Move them into <main repo root>
3. Delete them (unrecoverable)

Which?
```

Carry out the choice, then run `close` again.

When exit 5 says `work of its own in <path>:`, it names a repository or a
worktree inside this one, whose commits git would delete unasked. Handle it
the same way: in an auto run stop, attended show it and ask whether to move it
out or delete it.

**Exits 2, 4 and 6:** nothing was removed. Quote the line in the final
message and go on. On a folder a program still runs in (Windows), exit 6
prints `run later from <primary>: …`; that command removes the folder once
the program has ended.

On exit 0, a line `left on disk: <file>` means git let go of the worktree but
that file stayed: quote it, and leave the folder to your human partner.

When `close` left the worktree in place and your platform provides a
workspace-exit tool, use it.
