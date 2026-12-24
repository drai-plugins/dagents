# Test tiers

The three tiers split one project's test cost between three places. The Task
check tier runs in the controller's per-task loop. The Full suite tier is the
full run. The Sweep tier runs in CI.

## The three tiers

| Tier | Command source | Runs |
|---|---|---|
| Task check | the `Tier: task` gates of `<docs>/gates.md`, then the plan header's `**Task check:**` command | the suite `task-step start` selects for the task's files, beside every task review and fix round; inline before every task commit; at a wave's close when it has no Wave check |
| Full suite | the plan header's `**Integration check:**` line | once, at the final head, after the fix wave; on CI first |
| Sweep | the project's CI | after the push |

## Impact selection

| Tool | Selects |
|---|---|
| pytest-testmon | tests whose recorded coverage touches changed code |
| `jest --changedSince=<base>` / `--onlyChanged` | tests importing changed files |
| `vitest --changed <base>` | the same, for Vitest |
| `nx affected -t test` | projects downstream of the change |
| bazel-diff, target-determinator | Bazel targets downstream of the change |
| `go test` on changed packages and their importers | `go list -deps` gives the graph |
| Gradle build cache with `--continue` | skips tasks whose inputs did not change |

Selection serves the Task check tier only. The Full suite and Sweep tiers
still run what they declare, which is what catches a dependency the selector
missed.
