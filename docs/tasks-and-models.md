# Tasks and models

How dagents scores the tasks of a plan, which agent builds which task, and what the plan looks like.
[Back to the front page](../README.md)

## The score

The session that read your code writes the plan and gives each task 0 to 3 points on four axes:

| Axis | 0 | 1 | 2 | 3 |
| --- | --- | --- | --- | --- |
| `files` | one file | two or three | four to six | seven or more, or not known |
| `spec` | the plan holds the complete code | code with small gaps | a description and exact signatures | the approach is not decided |
| `coupling` | uses nothing of another task | uses one interface of an earlier task | crosses a layer, or makes interfaces that others use | changes an interface that is shared |
| `risk` | adds something, easy to take back | changes behaviour in one place | shared code or the shape of data | security, loss of data, migration or concurrency |

Files made from one template count as one. The exact rules are in [ladder.md](../plugins/dagents/reference/ladder.md).

**Large or open tasks are split, not given to a larger model.** `files`, `spec` and `coupling` measure
how the task was drawn, not how hard the change is. On Claude Code a task with 6 or more points on
those three, or with `spec` at 3, goes back to be split or decided. On Codex the limit is 4. That is
why no sum on Claude Code is above 8.

## Who builds what on Claude Code

| Sum | Agent | Model and effort |
| --- | --- | --- |
| 0 to 2 | `impl-sonnet-low` | Sonnet 5.5, low |
| 3 and 4 | `impl-sonnet-medium` | Sonnet 5.5, medium |
| 5 | `impl-sonnet-high` | Sonnet 5.5, high |
| 6 to 8 | `impl-opus-high` | Opus 5.5, high |

Codex has a table of its own: see [dagents in Codex](codex.md#who-builds-what).

**When a task does not work out.** The first round of fixes goes to the same agent. The second goes
to a stronger one: from Sonnet to Opus at the same effort, then to more effort on Opus. When
`impl-opus-high` cannot do a task either, the task is split once. Only a part that fails after that
split goes to the reserve: Opus with `xhigh` and `max` effort, then Fable. If the reserve fails too,
the task is reported as blocked. A task gets at most two rounds of fixes; what is still open then goes
to a judge who rules on it. See [Reviews](reviews.md#rounds-of-fixes).

## The agents

dagents brings 19 agents.

- **Seven builders for everyday work:** Sonnet and Opus at `low`, `medium` and `high` effort, and
  Haiku 4.5. No score picks `impl-haiku`, `impl-opus-low` or `impl-opus-medium`: the two on Opus come
  in when a weaker agent fails, and Haiku only when you name it.
- **Nine builders in reserve:** the `xhigh` and `max` efforts of Sonnet and Opus, and Fable 5.1 at
  every effort.
- **Three judges:** `judge-sonnet-high`, `judge-opus` (at medium effort) and `judge-fable`. They have
  no tool to edit files, to run commands or to start agents. A judge writes one file, its report, and
  dagents checks after a task review that no tracked file changed.

A builder keeps its other tools, browser and device servers too. It cannot start agents, load skills
or use tools of the main session such as plan mode, schedules and messages: their descriptions would
be read again on every call and cost tokens.

## What a plan looks like

A plan is a Markdown file in `docs/dagents/plans/`. It opens with the goal, the spec, how it is
executed, constraints that hold for every task, a list of each name that one task makes and another
uses, assumptions with their evidence, and an index of the tasks. A script, `plan-lint`, checks the
form before a judge reads it. Then the tasks:

```markdown
### Task 4: Wire the export pipeline

**Files:**
- Create: `src/export/pipeline.ts`

**Interfaces:**
- Consumes: `formatRow(row: Row): string` from Task 2
- Produces: `runExport(cfg: Config): Promise<Report>`

**Implementer:** dagents:impl-sonnet-high
**Evaluation:** files 1 - spec 2 - coupling 1 - risk 1 = 5
**Approach:** inline - skip 2: follows the existing exporter pattern
```

A task holds the complete code of its tests. It gives other code only for configuration values,
constants that the spec names and commands for migrations or generated files; the agent writes the
rest. Each agent gets its own task, the constraints and the list of names, not the whole plan.

**To pick another agent,** change the `**Implementer:**` line and add a line
`**Override:** <reason>` below `**Evaluation:**`. Without the second line `plan-lint` reports an
error. dagents obeys the line and does not work the choice out again.

**Keep the form `### Task 4: <name>`** when you edit a plan by hand. The scripts find a task by a
heading that begins with `Task` and its number. A heading such as `### Wire the export (Task 4)`
gives that task an empty brief, and its text is added to the brief of the task before it.

**During the work the plan file is not edited.** Corrections go to a file of their own beside the
progress notes, and each brief is made from the plan with its corrections.

## Agents or one session

A new plan names the mode in its `**Execution:**` line, and a session does not change it by itself.

| Mode | Who builds | Reviews |
| --- | --- | --- |
| `subagent`, the default | One agent for each task. The main session only coordinates, on Sonnet at high effort. | Each task, alone or in a group, and the branch at the end |
| `inline` | The main session, except tasks for [other programs](executors.md) | Tasks with risk 3 and those of other programs, and the branch at the end |

Set `executionMode` to `inline`, or ask for it, when you want the session that read the code to build.
The line then names a model and an effort that cover the hardest task, at least high effort when a
task has risk 3. A task that does not work out after three rounds of fixes goes to a judge.

## When an approach is open

Most open decisions are settled in the session, with the reason written down. A decision that later
tasks rest on, or that is expensive to take back, gets a second look: the session chooses, and one
judge is asked whether the choice is wrong for this repository. A bug whose cause has not been found
is never decided this way. Its cause is found first.
