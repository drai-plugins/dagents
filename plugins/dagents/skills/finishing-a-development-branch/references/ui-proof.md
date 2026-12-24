# Step 1b: Prove the UI

Run `ui-proof check --base MERGE_BASE --spec <the plan's Spec>` under
`bash <plugin-root>/scripts/with-timeout 120 <command>`, where MERGE_BASE is
`git merge-base HEAD <base branch>` and `<base branch>` is the branch this one was created from (Step 3 explains how
to find it; determine it now). In a feature workspace or lane it is the
workspace branch (the `base` line of `scripts/finish-choice next`), so
MERGE_BASE is the workspace branch's merge base, not the primary's:

```bash
bash <plugin-root>/scripts/with-timeout 120 bash <plugin-root>/scripts/ui-proof check --base "$(git merge-base HEAD <base branch>)" --spec <the plan's Spec>
```

Drop `--spec` when there is no plan. **Exit 0** (it also prints `ok` when the
gate is off or no UI file changed): continue to Step 2. Any other status (2
for a bad base or spec, 124 for the timeout, 125 when no timeout command,
`timeout` or `gtimeout`, is installed) means the check never ran: treat
it as exit 1, with its output as the FAIL lines.

**Exit 1:** the UI is unproven, and integrating it is blocked. In an auto
run, first run the dagents:ui-ux Prove phase and check again; only that second
exit 1 counts, and when it comes only from `unverifiable` rows, run
`scripts/auto-run stop --reason "ui proof needs the user"` first. Run
`scripts/finish-choice next [--plan PLAN_FILE]` now. When it prints `merge`
or `pr`, record
`scripts/finish-choice answer keep --blocked ui-proof "<its first FAIL line>" [--plan PLAN_FILE]`
and continue to Step 2: Step 4 finds the blocked record, says the UI is
unproven and keeps the branch. When it prints `keep`, or an auto run is
bound, continue to Step 2. On `menu`, present only these two options:

```
The UI is unproven (ui-proof check):
<its FAIL lines>

1. Prove it first — run the dagents:ui-ux Prove phase, then return to Step 1b
2. Keep the branch as-is (I'll handle it later)

Which option?
```

On option 2, run `scripts/finish-choice answer keep [--plan PLAN_FILE]`, skip
Steps 2 to 4, and carry out Step 5's Option 3 (Keep As-Is) and the steps after
it.
