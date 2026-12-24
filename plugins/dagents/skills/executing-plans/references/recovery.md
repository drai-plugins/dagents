# Recovery and plan state

**Recovery.** For task N, take the last line in file order among its
`Task <N>:` lines, stepping over `minor (deferred)`, `parked`, `waiting`,
`Task <N>: Ruling:` and bare `Ruling:` lines. A `waiting` line that ends the
ledger is a question never answered: ask it again before you resume the task.
Read the current amended task brief with `scripts/task-brief PLAN_FILE N`.
For a native inline task, an effective `**Evaluation:**` with `risk=3` on
the task or any active part requires the session review loop. This applies to
every route below that would verify and complete a task, including a passing
fix round. Resume from the implementation commit when it exists. Before
appending completion, verify the native judge report covers the current
implementation head and meets §5 of [delegated-task.md](../../../reference/delegated-task.md).
If the report is missing or stale, dispatch the judge for that head.


| Last line | Action |
|---|---|
| `complete` | Done; never redo |
| `BLOCKED` | Terminal. It is a stop of the fourth class for any task that depends on it; name it in your final message |
| `escalated inline -> subagent` | This plan has left inline mode: use dagents:subagent-driven-development |
| `fix round R/3 (…; passing)` | Re-run the task's verifications; if they pass, commit anything uncommitted except the carried paths (`scripts/auto-run carried`) and write the complete line, else treat as `still failing` |
| `fix round R/3 (…; still failing)`, R < 3 | Resume the loop at round R+1 |
| `fix round 3/3 (…; still failing)` | Send the task to the ruling seat as a `breaker` item (in an auto run, the pending list) |
| `implementer inline (assigned; base <sha7>[; executor <id> unavailable - <reason> \| executor <id> HANDBACK - <reason>])` | A task requiring review by its Evaluation or `**Review:** per-task — risk 3` marker, or an executor fallback, resumes the session review loop at its first step not yet done. Otherwise: if `git log <base>..HEAD` is non-empty, re-run the task's verifications and finish it from where those commits leave it; otherwise start the task |
| `fix round R/2` whose last slot is `session` or `HANDBACK to inline`, whatever the assigned line names (an executor task's agent-named line included); this row wins over the next | The session review loop ([delegated-task.md](../../../reference/delegated-task.md) §The session review loop): R < 2 resumes it at round R+1; `2/2` goes to the breaker |
| An agent-named `implementer <agent> (assigned …)` line, or any other `fix round R/2` line that follows one (a Codex plan's `fix round R/5`) | A delegated task: apply [delegated-task.md](../../../reference/delegated-task.md) §Recovery |
| none | Not started |

**Plan state.** Whatever the task lines say, a ledger that holds an
`Early CI: dispatched run <id> at <sha7>` line with no later
`Early CI: green run <id>`, `Early CI: red run <id>` or
`Early CI: skipped — run <id>` line for that run is resumed first, by applying
[delegated-task.md](../../../reference/delegated-task.md) §Early CI's recovery
sentence; a ledger with no `Early CI:` line whose `**Early CI:**` point is
already complete runs that section now. Neither ends the turn. Then, whatever the per-task lines say: if the ledger holds a
`Task <N>: escalated inline -> subagent` line with no later
`implementer inline (assigned` line after it, this plan has left inline mode -
use dagents:subagent-driven-development, exactly as `scripts/next-step`
reads the same ledger. Otherwise: every task complete and no `Final review:`
line: go to Final Review. A `Final review: clean` line: go to
dagents:finishing-a-development-branch.
