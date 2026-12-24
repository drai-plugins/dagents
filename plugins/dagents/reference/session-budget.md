# Session budget

The numbers and rules behind dagents's handoffs.

The goal is a finished plan. The budget only keeps a session clear of
auto-compaction: a session stops for a `handoff` verdict or a hard stop below,
never earlier.

## Numbers

| Item | Value | Source |
|------|-------|--------|
| Handoff budget | The compaction point minus 140,000: min(`autoCompactWindow`, model window) × 93% − 140,000, so 465k at a 650,000 window, and never below a fifth of that window, so 20k at 100,000; `DAGENTS_BUDGET` overrides, then the `handoffTokens` setting | Owner ruling, 2026-09-19 |
| Final-phase limit | 85% of min(`autoCompactWindow`, model window): 553k at a 650,000 window, 680k at 800,000; `DAGENTS_BUDGET` does not move it. Only relaxed mode and the plan after the spec measure against it | Owner ruling, 2026-10-02; strict mode revised 2026-10-29 |
| Relaxed handoff | With the `handoffMode` setting at `relaxed`, a plain task and a wave are measured against the final-phase limit (a wave less 140,000 per extra task) and the line reads `budget (relaxed)`; the pinned budget then has no effect. A worst-case fix loop late in such a session may compact, and the compaction snapshot carries it on | Owner ruling, 2026-10-12 |
| Plan after the spec | 150% of the task budget (`DAGENTS_BUDGET` included), capped at the final-phase limit: 680k at an 800,000 window with the budget pinned at 465,000 | Owner ruling, 2026-10-10 |
| Tail | Strict: the last 2 tasks and the final phase are measured against the handoff budget and never hand off, so the plan finishes in the session past its budget. Relaxed: both are measured against the final-phase limit, and a tail task past it hands off. Finishing is never measured | Owner ruling, 2026-10-10; strict mode revised 2026-10-29 |
| Model window | 1,000,000 for Fable 5.1, Opus 5.5 and Sonnet 5.5; 200,000 for Haiku 4.5 | Claude API model table, cached 2026-06-24; Opus 5.5 from its launch notes; Sonnet 5.5 from the model table and a CLI probe, 2026-09-29 |
| `autoCompactWindow` | 800,000 with `DAGENTS_BUDGET` pinned at 465,000, in `~/.claude/settings.json` (650,000 before) | Set 2026-09-11; raised 2026-10-02 |
| Where auto-compaction fires | About 93-96% of the window: 467k, 467k and 479k observed at 500,000 | Inference from three transcripts |
| Hook output cap | 10,000 characters; longer output becomes a file reference | Claude Code hooks reference |
| Skill bodies after compaction | First 5,000 tokens per skill, 25,000 in total, oldest dropped | Claude Code context-window docs |
| Codex | Hand off every 3 tasks, or after a task that needed 3+ fix rounds | Program design R7; the measured line does not override it |

The budget sits below the point where compaction fires by one task's worst
growth — a controller adds about 140k across a long fix loop — so a task that
starts under budget always finishes before compaction.

The tail trades that margin for a session. A fresh session reloads its system
prompt, tools and the durable record before it does anything, which costs more
than finishing one or two tasks and the final phase here. So in strict mode the
last two tasks and the final phase keep the handoff budget as their limit but
never hand off: their lines say `ok` past it, and the plan finishes here. In
relaxed mode they measure against the final-phase limit instead. Either way, a
worst-case fix loop late in the plan may compact the session, and the
compaction snapshot below carries it on. `scripts/lib/context.sh`
reads `autoCompactWindow` from the user, then the project, then the local
`settings.json` (the last that sets it wins, as in Claude Code; project files
only when `CLAUDE_PROJECT_DIR` is set) and the model from the transcript, so
the budget follows either when they change, and agrees with the cockpit's.
The window comes from the cockpit's session state file
(`scripts/lib/session-state.sh` `ss_window`), else from the table above; a
model the table does not list, with no state file, has no window and its line
reads `<t>k measured — unknown — the model's window is unknown`.

## The budget line

```
budget: 312k of 465k (67%) — ok — source: record
budget: 470k of 465k (101%) — handoff — source: record
budget: unknown — unknown — no transcript found
budget: 300k measured — unknown — the model's window is unknown
budget (last task): 512k of 465k (110%) — ok — source: record
budget (relaxed): 512k of 680k (75%) — ok — source: record
```

On a Codex host the line reports a measured number and no verdict:

```
budget: 187k measured — unknown — source: rollout
budget: unknown — unknown — no usage entry in <path>
```

`source: rollout` is the session's own Codex rollout, found under
`${CODEX_HOME:-~/.codex}/sessions` by its recorded working directory. Only an
interactive rollout counts: an executor-lane run started by a Claude controller
records that controller's directory, so selecting it would replace a live Claude
session's verdict. Where a Claude transcript and a rollout both match, the more
recently written one is the live session.

The verdict stays `unknown` because no Codex budget has been set yet, so the
count rule below still decides when a Codex session hands off.
`DAGENTS_BUDGET` does not apply to a rollout measurement.

Each measurement, on a Codex or a Claude host, appends a row to
`<primary checkout>/<state>/sdd/budget-log.tsv`, and
`scripts/context-size --observations` prints it back as the growth between
consecutive task briefs within each session, followed by one `span` line per
session (`<session>  span  40k -> 31k`) — the data a later phase needs to set the
budget. A negative delta is a compaction, reported as `compacted` rather than a
number.

`source` is `record` (the SessionStart hook's session record, this session's
own when `CLAUDE_CODE_SESSION_ID` is set, else the directory's), `record?` (the
directory's record, and a newer transcript exists in the same directory or the
record names another session: two sessions may share it) or
`guessed` (no record; the newest transcript for the directory) or, on a Codex
host, `rollout` (the session's own rollout file). `unknown` is
never a reason to stop: carry on, as dagents:executing-plans and auto-run.md
§The budget line say. The session still ends at §Stops and, on Codex, on the
count rule.

`scripts/task-brief` and `scripts/review-package` print it as their last line,
so checking before every task and every review costs no extra request.
`scripts/context-size` prints it on demand (exit 0 ok, 5 handoff, 3 unknown);
`scripts/repo-audit` includes it. Only the verdict matters: a high percentage
under `ok` is not a reason to stop.

## Checkpoints

- **subagent-driven-development:** every `task-brief` and `review-package`
  until the last task completes; then `context-size --final` after the last
  `Task N: complete` line.
- **executing-plans:** the budget line on every `task-brief`; then
  `context-size --final` after the last `Task N: complete` line.
- **The tail:** every budget line printed for the plan's last two tasks
  (counted from the ledger's complete lines) — the brief, `review-package` and
  the `task-step` digests — reads `budget (last 2 tasks)` or
  `budget (last task)` (`context-size --tail R`). Once every task is complete
  they read `budget (final)`. In strict mode neither hands off.
- **Finishing:** never checked. Once the final review is clean, finishing
  runs in the same session. In an auto run it runs in a session of its own
  ([auto-run.md](auto-run.md) §Finishing).
- **Acting on `handoff`:** finish the task in flight through its
  `Task N: complete` line, then hand off. Start no new task.
- **brainstorming:** `context-size --plan` once, after the spec is committed.
  Below its limit the plan is written in the same session. In an auto run it
  does not run: the cockpit's note measures the `spec` and `plan` phases
  against that limit ([auto-run.md](auto-run.md) §The budget line).
- **Anywhere:** `context-size` when in doubt.

## Stops

- **Hard:** the plan is saved. It launches the execution model the Execution
  line names. writing-plans runs
  dagents:handoff once the plan is reviewed. A light plan of 1-3 tasks is no
  stop when `scripts/context-size` says `ok` after handoff steps 0-4: it
  continues in this session, as dagents:handoff says. A light plan of 4 or more
  tasks, or one whose budget is not `ok`, stops. In an auto run the plan saved
  is no stop: the cockpit clears the session and starts execution
  ([auto-run.md](auto-run.md) §The switch).
- **Never a stop:** the last task completing, in either mode. The final review
  and finishing follow in the same session whatever `context-size --final`
  prints: it never says `handoff`, and a task budget line saying `handoff`
  inside the final phase does not stop it. When the context fills there,
  Claude Code's own compaction is the backstop, and the execution skill's
  After compaction steps resume the final phase from the ledger.
  In an auto run finishing clears the session first.
- **Budget:** a `handoff` verdict at any checkpoint.
- **Red suite at finishing:** dagents:finishing-a-development-branch Step 1
  hands off with the repair as the next action.
- **Codex:** the count rule above.

Every stop runs dagents:handoff.

## A larger compaction window with the same task budget

To give the final phase more room without lengthening task sessions, raise
`autoCompactWindow` and pin the task budget, in the active `settings.json`:

```json
{
  "autoCompactWindow": 800000,
  "env": { "DAGENTS_BUDGET": "465000" }
}
```

Tasks then still hand off at 465k, the last tasks and the final phase run on
past it, and compaction fires at about 744k.

## Auto run

While an auto run is bound to the session ([auto-run.md](auto-run.md)), every
budget line is the attended one above: the same label, limit, verdict and
exit status for the same kind, a wave's included, in strict and in relaxed
mode. A run never compacts on its own account; on `handoff` it finishes the
step in hand and hands off. It has no early boundary and no hard limit: in
strict mode the last two tasks and the final phase never hand off, as above,
and Claude Code's own compaction is the backstop there. Two things are the
run's own:

- **The kind of its own line.** `auto-run task-complete` prints the budget
  line last, with the kind of the run's phase: `plan` in `spec` and `plan`,
  the attached plan's own kind in `execute`, `final` in `final` and `finish`.
- **The cockpit performs the clear and the resume.** After dagents:handoff,
  the session runs `scripts/auto-run clear` and ends on `Auto run: clearing`;
  the cockpit clears it and submits the handoff's first prompt
  (auto-run.md §Clears). The third such clear in a row without a completed
  task, or outside `execute` without progress, stops the run.

A compaction is counted and changes nothing else (auto-run.md §After a
compaction). Finishing runs in a session of its own.

## Idle

After more than an hour idle the one-hour prompt cache is cold: the next
request re-writes the whole context at twice the input price. Start a fresh
session from its handoff rather than continuing (Claude Code also offers
"Resume from summary" in that case), and hand off before a planned break.

## After compaction

The SessionStart hook appends a compaction snapshot (`scripts/lib/snapshot.sh`):
the handoff's next step, ledger tails and rulings, the files the session
edited, the owner's last three prompts and background agent and command ids.
Trust it, the ledger and `git log` over the summary. The long execution skills
open with an "After compaction" block because only their first 5,000 tokens
come back.

## Compact Instructions for CLAUDE.md

Claude Code re-reads the project-root CLAUDE.md after compaction and uses a
"Compact Instructions" section to shape the summary. Paste this into it:

```markdown
# Compact instructions

Preserve verbatim: the worktree path; the plan, ledger and handoff paths; the
current HEAD; every owner constraint and prohibition; every open question; and
`Ruling:` lines, keeping rulings only for the task in flight and plan-wide
rulings. Give one line per finished task, or point to the ledger. Name the
task in progress and its fix round. Keep the summary to at most 1,500 words.
```

`scripts/repo-audit` reports whether the section is present.
