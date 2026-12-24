# Assignment, escalation, and reserve tables

The raw axis definitions are shared across hosts; Rule S's threshold is set by
host below. The unweighted totals, agent tables, and external CLI lane here
apply to Claude. Native Codex uses [native-codex.md](native-codex.md) and its
weighted `codex-v5` score.
The fenced blocks below are parsed by `tests/dagents/ladder.test.sh` in the repository; keep them machine-readable.

## Scoring rubric

Score each task on four axes, 0 to 3 each, and sum them to a total.

| Axis | 0 | 1 | 2 | 3 |
|------|---|---|---|---|
| Files | one file | two or three | four to six | seven or more, or not enumerable |
| Spec completeness | complete code given verbatim | code given with small gaps | prose plus exact signatures | prose only, approach undecided |
| Coupling | self-contained, consumes nothing | consumes one interface from an earlier task | crosses a layer, or produces interfaces others depend on | changes a shared interface |
| Risk | additive, trivially revertible | localized behavior change | shared code path or data shape | security, data loss, migration, or concurrency |

**Count file shapes, not file instances.** Sixteen files generated from one
template are one shape and score 0 on Files. The axis measures how many distinct
decisions the task carries, and repeating one decision sixteen times is still
one decision. A task that creates one config file and one test file carries two
shapes.

## Three axes are reducible, one is not

| Reducible - fix by splitting | Irreducible |
|------------------------------|-------------|
| Files, Spec completeness, Coupling | Risk |

Files, spec completeness, and coupling are facts about how the plan was drawn.
Risk is a fact about the change itself. Answering a reducible axis with a more
capable model pays to keep a decomposition defect.

## Rule S - the split gate

Let `reducible = files + spec + coupling`.

**If `reducible >= 6`, or if `spec = 3`, the task must be split or re-designed.
Do not assign a larger model.** That is the gate on a Claude plan, whose code
tasks carry their tests and interfaces but not their implementation and so
score 2 on spec completeness.

A `Host: codex` plan keeps `reducible >= 4` as its gate:
[native-codex.md](native-codex.md) derives its weighted 0-9 score from
`reducible <= 3`, and `codex-routing.json` ranks stop at 9. `scripts/plan-lint`
applies the gate by host.

`spec = 3` means prose only with the approach undecided. That is not a
model-selection problem; it is a design decision nobody made. Route it to
dagents:selecting-approaches, settle the approach, rewrite the
task with the decision in it, and re-score. The task will then score 0, 1, or 2
on that axis like every other compliant task.

Rule S caps a compliant Claude total: `reducible <= 5` and `spec <= 2`, so
`total <= 5 + risk(3) = 8`. **The assignment table's ceiling is a consequence
of Rule S, not a separate choice.**
A computed total of 9 or more means the gate was skipped, not that a higher
tier is needed.

### The one legacy floor

When a human overrides Rule S and keeps an undecided-approach task (`spec = 3`)
as written, it is assigned no lower than `impl-opus-low`. The floor raises; it
never lowers.

### Plans written against an older table

A plan whose Implementer line names an agent the table below no longer gives
for its total fails `plan-lint` as a table mismatch. Change it to the agent the
table names, or keep the old agent with a human `**Override:**` line below the
Evaluation line, which turns the finding into a warning. An inline Execution
line must still meet the effort check, which reads the current table: an
`opus low` line with a self-implemented total 4 task must rise to
`--effort medium`.

## Assignment table

The total indexes this table directly. Two planners scoring a task identically
always reach the same agent.

```assignment
0 impl-sonnet-low
1 impl-sonnet-low
2 impl-sonnet-low
3 impl-sonnet-medium
4 impl-sonnet-medium
5 impl-sonnet-high
6 impl-opus-high
7 impl-opus-high
8 impl-opus-high
```

## Escalation table

Escalation changes model before it changes effort, because an implementer that
is stuck usually needs more capability rather than marginally more thinking.

```escalation
impl-haiku impl-sonnet-medium
impl-sonnet-low impl-opus-low
impl-sonnet-medium impl-opus-medium
impl-sonnet-high impl-opus-high
impl-opus-low impl-opus-medium
impl-opus-medium impl-opus-high
impl-opus-high SPLIT
```

### The terminal rung is an action

`SPLIT` is not an agent. A task that exhausts `impl-opus-high` has its remaining
work broken into smaller tasks, each scored fresh against Rule S and dispatched
on its own. This is the ladder's answer to a task that is genuinely too large,
and it is the same answer Rule S gives at planning time.

**A task may be split-escalated once.** If a split half also exhausts
`impl-opus-high`, the task has resisted both capability and decomposition. That
is the one situation the reserve table below exists for, and the only one in
which it is entered automatically.

### Why this terminates

Rank each agent as `model_rank * 10 + effort_rank`, where Haiku ranks 0, Sonnet
1, Opus 2, and Fable 3, and effort ranks 0 through 4 from `low` to `max`. That
puts Haiku at 0, Sonnet at 10 to 14, Opus at 20 to 24, and Fable at 30 to 34.
Every successor in this table and in the reserve table has a strictly higher
rank, so both graphs are acyclic and every walk reaches a terminal: `SPLIT`
here, `BLOCKED` there. `tests/dagents/ladder.test.sh` in the repository asserts the ranking and both walks
rather than trusting this argument.

Judges are not on the ladder. They are not implementers, so they are
never an escalation source or target.

## Reserve table

Nine implementers exist that neither the assignment table nor the escalation
table reaches: the `xhigh` and `max` efforts, and every Fable tier. They are the
reserve. No row of the assignment table names one, and no row of the escalation
table points at one.

Two things reach them:

1. **A human ruling.** A hand-edited `**Implementer:**` line naming a reserve
   agent is dispatched as written. A human ruling has always beaten the rubric;
   the reserve is what gives that ruling somewhere above `impl-opus-high` to go.
2. **A task that has run out of splits.** A task that exhausts
   `impl-opus-high`, is split once, and exhausts `impl-opus-high` again in one
   of its halves has resisted both capability and decomposition. That is the
   only case the reserve is entered automatically.

```reserve
impl-sonnet-xhigh impl-sonnet-max
impl-sonnet-max impl-opus-high
impl-opus-high impl-opus-xhigh
impl-opus-xhigh impl-opus-max
impl-opus-max impl-fable-high
impl-fable-low impl-fable-medium
impl-fable-medium impl-fable-high
impl-fable-high impl-fable-xhigh
impl-fable-xhigh impl-fable-max
impl-fable-max BLOCKED
```

`impl-opus-high` is a source in both tables, and the difference between them is
whether the split has been spent. Its escalation successor is `SPLIT` the first
time it is exhausted; its reserve successor, `impl-opus-xhigh`, applies only
after that split has happened and failed. That condition is the whole of the
guard: no ordinary task reaches Fable without a split standing between it and
the reserve.

The Sonnet reserve rungs point back at the execution ladder rather than upward
into Fable. A human who hand-assigns `impl-sonnet-max` and watches it stall gets
`impl-opus-high`, and with it the split, before anything reaches the top of the
reserve.

Every reserve agent is a source exactly once, so a hand-assigned
`impl-fable-low` has somewhere to escalate. `BLOCKED` is the terminal and is not
an agent: a task that exhausts `impl-fable-max` is logged
`Task <N>: BLOCKED — impl-fable-max exhausted — <what a human must decide>`.
There is no rung above it and no second split.

Ranking Fable above Opus puts `impl-fable-low` above `impl-opus-max` in the walk
order. That is a statement about how the chain is traversed, not a claim that
Fable at low effort out-thinks Opus at max: `impl-fable-low` is reachable only
by a human naming it, and the automatic path enters Fable at `impl-fable-high`.

## What the range actually reaches

A Claude plan written to dagents:writing-plans gives each code task its tests
and interfaces but not its implementation, so a code task scores 2 on spec
completeness and is drawn as a feature slice up to `reducible <= 5`.
Sonnet takes totals 0 to 5; Opus takes 6 to 8, and is otherwise reached by escalation.
A Codex plan still carries the code, so its tasks score 0 or 1 there.
`impl-haiku` stays in the fleet for a human `**Implementer:**` override, with
its escalation row. The escalation table stays the backstop.

That is the intended outcome. Do not inflate an axis to land on a tier that feels
right; if a task feels harder than its score, the plan text is probably hiding
something, and the fix is a better task description or a smaller task.

## The external lane

An external executor is not a rung on the escalation ladder above. Offload
selects downward at the cheap end while the ladder only moves upward, and one
total order cannot express both. Each registered executor has its own gate
block, named in its registry entry, and planning consults executors in
`executors ranked` order. The Claude ladder remains the sole backstop, so
its termination proof is unchanged by anything in this section.

### The Codex lane gate

```gate
min_score 2
max_score 4
max_risk 1
require_rule_s_clean true
require_external_enabled true
```

All five conditions must hold. `require_rule_s_clean` excludes a task whose
`spec = 3` was kept by a human override under the legacy floor: such a task can
score `0 + 3 + 0 + 0 = 3` and would otherwise pass, sending a task whose approach
nobody decided to a one-shot external agent.

`min_score 2` and `max_score 4` bound the eligible totals to 2, 3 and 4, the
rows `codex-assignment` has. On a Claude plan Rule S admits `reducible` up to
5, so `max_risk 1` alone would admit a total of 5 or 6 at risk 0 or 1;
`max_score 4` keeps them on the Claude ladder. Without the floor the gate
would reduce to a risk test and capture nearly every task by count. It would
also offload where offload is worthless: a score-0 task displaces
`impl-sonnet-low`, which costs less to run than the wrapper costs to
orchestrate.

### Codex assignment

```codex-assignment
2 gpt-6.2-sol low
3 gpt-6.2-sol medium
4 gpt-6.2-sol high
```

Only `gpt-6.2-sol` appears in this external CLI *execution* policy; the review
seats take their rows from the `codex-judge` block below.

This CLI policy allows `low`, `medium`, `high`, and `xhigh`, and rejects
`minimal` and `ultra`: no row assigns or succeeds to `ultra`, and no bound has
been measured for it. Verify advertised capabilities for the actual CLI/account before use;
do not infer them from the native model list or make paid capability probes.

### Codex successor

```codex-successor
gpt-6.2-sol/low gpt-6.2-sol/medium
gpt-6.2-sol/medium gpt-6.2-sol/high
gpt-6.2-sol/high gpt-6.2-sol/xhigh
gpt-6.2-sol/xhigh HANDBACK
```

This is a single-successor column consulted at most once per task, not a
walkable chain. Only a failed *initial run* consults it: the fix loop resumes the same session on round 1 and hands back on round 2, so no fix round ever
reads it. It is named `successor` rather than `escalation` for that reason.
A refused initial run never reads it either: the account refused the model, and
every row names that same model, so a refusal goes straight to `HANDBACK`.

A fix round whose resume fails to run at all is the case that looks closest to a
run failure, and it is still excluded. Changing rung mid-loop would discard the
session context those rounds exist to preserve, so such a round leaves the lane
by `HANDBACK` instead - the exit it was already heading for at round 2.

`HANDBACK` is an action, not an executor - the same shape as `SPLIT` at the top
of the escalation table. It resolves to the Claude assignment-table row for the
task's score, after which the ordinary ladder governs.

Ranking a rung as `model_rank * 10 + effort_rank`, where `gpt-6.2-sol` ranks 0,
gives every successor a strictly higher rank than its source, so the column is
acyclic and every walk reaches `HANDBACK`. With one model the rank is the
effort's alone; the formula stays so a second model can join the column.

### Codex timeout

```codex-timeout
gpt-6.2-sol/low 900
gpt-6.2-sol/medium 1200
gpt-6.2-sol/high 1800
gpt-6.2-sol/xhigh 2400
```

Seconds. One constant cannot serve both a `medium` and an `xhigh` run.

### Codex judge rung

Every Claude-hosted Codex review seat — the task seats, plan-review round 1,
and the final-review round — takes its model from this block, not from
`codex-assignment`. The first row is preferred; the last row is the fallback.
`--tier light` runs the last row directly, for tasks totalling 0 to 8 below
risk 3; every other seat (risk 3, plan review, the final round) uses the first
row with its fallback.

```codex-judge
gpt-6.2-astra xhigh 5400
gpt-6.2-sol xhigh 2400
```

The effort and the bound move together. Raising the effort without raising
the bound would only buy more `TIMEOUT` rows, because more thinking takes more
wall clock on exactly the plans that already ran out of it.

The two rows carry different bounds on purpose. `gpt-6.2-astra/xhigh` appears
only here, so its 5400 is free to be set for review work. `gpt-6.2-sol/xhigh`
also appears in `codex-timeout`, where 2400 bounds *task execution*, and
`tests/dagents/lanes.test.sh` in the repository requires the two blocks to agree on any pair they share
— a constant in two places drifts otherwise. Widening the judge row would mean
widening execution too, which is a different decision about how long a wedged
task may hang, so the shared pair keeps the execution constant.

It is a separate block for two mechanical reasons. `scripts/run-codex-task.sh`
validates `--model` against `codex-assignment`, so a judge model there would
widen execution admission. And `tests/dagents/lanes.test.sh` in the repository ranks only the execution
models, so a judge row in `codex-successor` would fail the termination proof.
Judges are excluded from the implementer ladder anyway: nothing escalates into
a review seat.

`gpt-6.2-astra` is the rung `reference/codex-routing.json` already floors native
judges at, so both hosts now judge at the same tier. This plugin reads no model
catalog: `scripts/run-codex-review.sh` attempts the first row and falls back
once to the last row on a refusal, which is the only evidence of entitlement
that has ever been reliable.

The judge bounds are provisional operational budgets, not derived figures.
Revise them when real runs warrant it.

### The agy lane gate

```agy-lane-gate
min_score 0
max_score 8
max_risk 2
require_rule_s_clean true
require_external_enabled true
```

All five conditions must hold. `max_score 8` is Rule S's own ceiling,
`reducible` 5 plus risk 3, so the gate adds no cap beyond it. `max_risk 2`
keeps risk-3 tasks on the Claude ladder.

`agy-lane-gate` has a floor of 0 because the lane exists for a different reason.
Codex's floor of 2 exists because a score-0 offload costs more to orchestrate
than `impl-sonnet-low` costs to run, whereas `agy`'s purpose is to move work
onto another quota, so even a score-0 task it takes is Claude quota saved.

### Agy assignment

```agy-assignment
0 gemini-4-hydrogen medium
1 gemini-4-hydrogen medium
2 gemini-4-hydrogen medium
3 gemini-4-carbon low
4 gemini-4-carbon low
5 gemini-4-carbon high
6 gemini-4-carbon high
7 gemini-4-carbon high
8 gemini-4-carbon high
```

The rows are an owner ruling of 2026-12-07 and are not measured. The replayed
calibrations of 2026-11-02 and 2026-11-03 chose `gemini-3.8-flash` at `medium`
for totals 0-2 and `gemini-4-argon` at `low` for 3-4 and at `high` for 5-8;
`agy` no longer lists either model, so Hydrogen takes the Flash band and Carbon
the Argon bands, each at the effort its band had. The models are those
`agy models` lists.

No row starts on Claude. The Claude quota on Antigravity is small (the
calibration drained it after about 500k tokens), so it is spent only on the
single retry after a Gemini run fails.

### Agy successor

```agy-successor
gemini-4-hydrogen/medium claude-sonnet-5-5/medium
gemini-4-carbon/low claude-sonnet-5-5/medium
gemini-4-carbon/high claude-sonnet-5-5/high
claude-sonnet-5-5/medium HANDBACK
claude-sonnet-5-5/high HANDBACK
```

This is a single-successor column consulted at most once per task, not a
walkable chain, the same shape as `codex-successor`. A failed Gemini run moves
to Claude rather than to a higher Gemini effort, because the second attempt
should differ in model family. Every row is a Gemini source with a Claude
target, or a Claude source with `HANDBACK`, and no row names `claude-opus-5-5`.

`HANDBACK` is an action, not an executor. It resolves to the Claude
assignment-table row for the task's score, after which the ordinary ladder
governs.

Ranking a rung as `model_rank * 10 + effort_rank`, where every `gemini-` model
ranks 0, `claude-sonnet-5-5` 1 and `claude-opus-5-5` 2, and efforts rank `low`
0, `medium` 1 and `high` 2, gives every successor a strictly higher rank than
its source, so the column is acyclic and every walk reaches `HANDBACK`.

### Agy timeout

```agy-timeout
gemini-4-hydrogen/medium 900
gemini-4-carbon/low 900
gemini-4-carbon/high 1500
claude-sonnet-5-5/medium 1200
claude-sonnet-5-5/high 1800
```

The values are seconds. The Gemini rows keep the bounds of the rows they
replace, which followed the 2026-11-02 rule, the larger of 900 and three times
the slowest passing run rounded up to a multiple of 300: Argon at `low`,
3 × 137 s = 411 s, so 900; at `high`, 3 × 426 s = 1278 s, so 1500. No run of
Hydrogen or Carbon has been timed.
The Claude rows keep their values.
