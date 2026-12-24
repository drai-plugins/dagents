---
name: doctor
description: Use when something in the workspace is broken, the pane warns (a stale auto run, a setting problem, an older layout), or the owner asks for a checkup - previews every fix with a dry run, asks once, then applies them and reports what is left
---

# Doctor

**Announce at start:** "I'm using the doctor skill to check this workspace and fix what it finds."

`scripts/doctor` finds and fixes what goes wrong between sessions: auto
runs whose owner session is gone, retired or invalid settings, stale
worktree records, locks left by dead sessions, an unsettled finish lock and
an older layout. Each session start already runs its safe part
(`doctor --auto`). This skill runs the rest, after one confirmation. Call it
as `bash <plugin-root>/scripts/doctor` from inside the project (see
using-dagents §Session Budget).

## Steps

1. **Preview.** Run `bash <plugin-root>/scripts/doctor --dry-run`. It changes
   nothing and prints `would fix:` and `left:` lines, then a closing
   `doctor:` line. Exit 1 means a `left:` line was printed, not that the
   doctor failed; exit 0 means nothing is left, and exit 2 is a usage error.
2. **Nothing to fix.** When no line starts `would fix:`, report the `left:`
   lines as printed (or that the doctor found nothing) and stop. Ask nothing.
3. **Ask once.** Otherwise ask one single-select question with
   AskUserQuestion. Put every `would fix:` line in the `preview` field of the
   Yes option. Say that a pruned
   worktree record cannot be restored, and that a stopped run can be resumed
   (`↻ Resume run` in the pane, or `scripts/auto-run resume --run <id>`).
   On Codex, ask in plain text and wait for the answer. On no, change
   nothing: report the preview's `left:` lines and stop.
4. **Apply.** On yes, run `bash <plugin-root>/scripts/doctor`. Add one
   `--stop-stale <id>` for each `would fix: stop auto run <id> (…)` line of
   the preview. Then a run that went stale after the preview is not stopped.
   The confirmation covers the whole preview. Worktree records and settings
   that changed between the preview and the run are acted on as found, and
   the `fixed:` lines and the settings backup are the record.
5. **Report.** Show the doctor's `fixed:` and `left:` lines as printed, with
   its closing line. Do not retry a `left:` line on your own: each names
   what resolves it.
6. **Offer the migration.** When a `left:` line ends `— run /dagents:migrate`,
   offer dagents:migrate. Run it only if your human partner accepts.

## Red Flags

| Thought | Reality |
|---|---|
| "The preview is obvious, I'll just apply" | A pruned worktree record cannot be restored. Ask first. |
| "Stop every stale run I can see" | Stop only the runs the preview named, with `--stop-stale`. |
| "I'll edit config.json to clear the left line" | The doctor and `dagents-config repair` own the settings and keep a backup. Report the line. |
| "Resume the stopped runs while I'm here" | A stopped run is resumed only when its owner asks. |
