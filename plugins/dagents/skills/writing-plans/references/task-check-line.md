## Write the Task check and Integration check lines

`**Integration check:**` is on every plan, not only on a waves plan: the
`Setup && Command` of the gate in `<docs>/gates.md` with `Tier: branch` that
runs the project's tests, when there is one, else the full suite command. It
is the Full suite tier's command, and it is never a task check.

Choose the first that applies for `**Task check:**`:

1. `selected — gates.md task gates by path`, when `<docs>/gates.md` has a gate
   with `Tier: task`: for each task, `scripts/task-step start` records the
   task gates whose `Paths` match the task's files and those with no `Paths`
   as the task's suite, and `scripts/wave check-due` selects the same way for
   a wave that has no Wave check;
2. an impact-selection command for the runner the project uses, from
   [test-tiers.md](../../../reference/test-tiers.md) (examples:
   `npx jest --changedSince=main`, `pytest --testmon`, `vitest --changed main`);
3. `none — the task's own tests`, when neither applies.

Rules 1 and 3 write the line word for word. Rule 2 writes the command as one
code span and ends the line with `— <why>`, for example
`— jest selects the tests of changed files`. `scripts/plan-lint` warns on a
missing line, on a command equal to the integration check's and on the
retired every-third-task form, and fails any other malformed line. A waves
plan without an `**Integration check:**` line fails.
