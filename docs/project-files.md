# Project files

What dagents writes, where, and what of it goes into Git. [Back to the front page](../README.md)

dagents keeps its files on your computer and sends them to no server of its own. What can still leave
it: a [push to your CI](sessions.md#the-long-test-run), [other programs](executors.md) and
[Discord](cockpit.md#discord).

## In the project

| Place | What | In Git |
| --- | --- | --- |
| `docs/dagents/specs/` | Specs | yes |
| `docs/dagents/plans/` | Plans, and `completed.md`, the list of merged ones | yes |
| `docs/dagents/registers/` | [Lists of items](#lists-of-items) | yes |
| `docs/dagents/reviews/` | For each finished plan, what its reviews found and decided | yes |
| `docs/dagents/roadmaps/` | [Roadmaps](#roadmap) | yes |
| `docs/dagents/gates.md` | Your project's [checks](#gates) | yes |
| `docs/dagents/distilled/` | [What was learned](#what-was-learned) | yes |
| `docs/dagents/ui-ux/` | How the project's screens should look and be tested | yes |
| `.dagents/` | Progress, reports of agents and judges, handoff notes, locks | no, the folder ignores itself |
| `.worktrees/` | Worktrees of plans | no |

The spec is committed to the branch you are on, even if that is `main`. Gates, lists,
roadmaps and what was learned are optional: a project without them works as usual.

**During a plan** its folder `.dagents/sdd/<plan>/` holds `progress.md`, one line for each step. A new
session goes on from there. dagents removes the folder when the work is merged or thrown away.

## Outside the project

| Place | What |
| --- | --- |
| `~/.dagents/config.json` | Your settings |
| `~/.claude/dagents/` | Which session works where, so that budgets can be measured. Records are deleted after 30 days |
| `~/.darkraise/heavy-run/` | A lock, so that long test runs take turns |

Claude Code keeps the Discord address in the plugin's own store. If you set `autoCompactWindow` or
`autoCompactEnabled` in the cockpit, Claude Code's own settings file changes.

## Gates

`docs/dagents/gates.md` says what proves that a change works in your project. Ask dagents to write it:
the skill `dagents:running-gates` proposes one from your scripts and your CI. Each gate is a heading
with a few fields:

```markdown
## 1. Unit tests
Command: `npm test`
Green: 0 failed
```

- They run in order, and the first red one stops the run.
- `Evidence` says what counts as proof. The default is the text after `Green` in the output of this
  run. With `image` somebody has to open the picture; numbers about it do not count.
- `Tier: task` marks a quick check for each task. Without it a gate runs once for the branch.
  `Tier: sweep` leaves it to your CI.
- `Paths` limits a gate to changes of certain files.

All fields are in the skill's [SKILL.md](../plugins/dagents/skills/running-gates/SKILL.md).

## Lists of items

When you ask for two things or more, for example with the findings of a review, dagents writes them
into a list with one row for each, in your words. A row is `open`, `planned`, `doing`, `verify`, `done`,
`deferred` or `n/a`. `verify` means that it is built and waits for your word. `verify`, `deferred` and
`n/a` need a note, because they are decisions.

As long as a row is open, dagents does not call the work finished. Change rows through dagents, not by
hand: a script writes them, so that no row loses its state.

## Roadmap

For a new product, or a request with several large parts, the skill `dagents:planning-a-product` first
asks what it is for and then writes a roadmap. It has milestones with conditions for their end, and
each milestone has a list of its larger parts. Each part gets its own spec and plans.

How far a milestone is, is worked out from these lists. It is closed only when no row is open, no
earlier milestone is open, a judge has found proof for each row, and you agree. Each new session gets
one line that says where the roadmap stands.

## What was learned

After longer work, the skill `dagents:distilling-docs` turns notes into four short files in
`docs/dagents/distilled/`: `constraints.md` (rules for later work), `gotchas.md` (traps and ways around
them), `reference.md` (measured facts) and `rejected.md` (what was tried and did not work). It deletes
a note only when a judge has found every fact of it in the new files, and only one that Git tracks,
that has no open changes and that nothing links to.

## Tests that got slow

The skill `dagents:test-simplifier` makes a slow test suite faster: first without deleting anything,
then by running less of it for each step, and only at the end by joining or deleting tests. A test goes
only when it is shown that the others still find the same faults. Coverage alone is no proof.

## Files of an older layout

If a session names a folder of an older layout, run `/dagents:migrate`. It shows what would be moved,
asks once, and offers to commit the result.
