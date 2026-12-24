# External executor lane

This reference holds the Claude-hosted external executor lanes. Everything
below is written for an executor id `<id>`, which the task's `**Executor:**`
line names as its first token. Resolve that executor's scripts and policy
through `scripts/executors`: its gate is `bash "$(executors path <id> gate)"`,
its wrapper `bash "$(executors path <id> wrapper)"`, and its ladder blocks are
named by `executors get <id> blocks.assignment`, `blocks.successor` and
`blocks.timeout`. Where an executor needs something this file cannot say
generically, its own section at the foot of this file says it.
dagents:writing-plans reads Planning; dagents:subagent-driven-development
reads everything else. A native Codex host never uses these lanes: it follows
[native-codex.md](native-codex.md), and a Claude `**Executor:**` line never
starts recursive CLI offload in a Codex host.

The lane is a gate in front of the Claude assignment table, never a rung on the
escalation ladder. [ladder.md](ladder.md) explains why, and holds the blocks the registry entry
names (`gate`, assignment, successor, timeout) that are read below, plus the
`codex-judge` block, which is Codex's review seats'.

## Planning

Run this once per plan, after scoring every task and before writing any
assignment line. Run the session gate of each registered executor in `executors ranked` order:

```bash
bash "$(bash "<plugin-root>/scripts/executors" path <id> gate)"
```

Say a gate's line aloud when it ends `source=probe`. A gate that does not print `lane=true` drops only its own executor:
say `<id> off — <reason>` in one line, `<reason>` being the gate's `reason`
(`untrusted` when it printed `usable=true`). Unless at least one gate prints `lane=true`, stop here:
ask nothing, run no roster, and write the plan Claude-only. Otherwise run the roster:

```bash
bash "<plugin-root>/scripts/detect-executors.sh"
```

Read `<docs>/distilled/constraints.md` first, when the project has
one. If a constraint there declares an executor's lane on and the roster reports
that executor `usable`, tick it without asking and say so in one line; the
question below then covers only the other executors. An absent file is not an
error.

An executor is offerable when its gate printed `lane=true` and the roster
reports it `usable`. Offer every offerable executor through the timed question
below, naming every other detected executor with its `reason` in prose. **If no
executor is offerable, ask nothing** and write the plan Claude-only - an empty
offer is a worse answer than no question.

### Timed lane question

The question waits at most 15 minutes, then defaults to Claude-only, so an
unattended or pre-queued session keeps moving. A blocking question tool has no
timeout, so never ask this one through it:

1. Start the timer as a background Bash call and keep its task id:
   `sleep 900; echo lane-question-timeout`. A background call re-invokes the
   session when it exits. On Codex, where the timer is a plain background
   shell, start it as `sleep 900 & echo $!` and keep the pid it prints.
2. Ask in plain text: the offerable ids, one prose line for the rest, and
   `Reply with the ids to use, or "none". No answer in 15 minutes means
   Claude-only.` Then end the turn.
3. **A reply arrives first:** stop the timer: `TaskStop` with its task id on
   Claude Code; on Codex, `kill` the pid. The ids it names from the offer
   are ticked. Any other reply - `none`, `Claude only`, or a message unrelated
   to the question, such as a prompt queued in advance - means Claude-only:
   finish the plan, then act on that message as its own instruction.
4. **The timer fires first:** say `<ids> not selected - no answer in 15
   minutes; Claude-only` in one line and continue the plan without waiting.
   A timer that fires after the question was answered is ignored. A timer
   still running when the session would end is stopped first, as
   dagents:handoff step 0 says: until it fires or is stopped it is a
   launch that has not reported back, and it would wake a handed-off session
   with `lane-question-timeout`.

Claude-only writes no header line. Record a tick as one appended blockquote
line in the plan header:

```markdown
> **External executors:** agy, codex
```

The line lists the ticked ids comma-separated, in `executors ranked` order.

Then apply each ticked executor's lane gate to each task: the [ladder.md](ladder.md)
block its registry entry names (`executors get <id> blocks.gate`).
Each task goes to the first ticked executor, in priority order, whose gate block admits it.
All five conditions must hold:

- the executor was ticked,
- the task cleared Rule S without a human override,
- `total >= min_score`,
- `total <= max_score`,
- `risk <= max_risk`.

With both agy and codex ticked, totals 0-8 at risk 2 or below go to agy and
Codex receives nothing; with agy unticked or off, Codex's routing is unchanged.
The task's `**Executor:**` line names that executor's rung from its assignment
block.

A task that passes the gate takes its model and effort from that executor's
assignment block (`executors get <id> blocks.assignment`) and gains one extra
line. A task that fails it is assigned from the Claude table exactly as before
and gains nothing.

**The `**Implementer:**` line still names the Claude agent for the score.** The
executor is an override on a second line, never a replacement on the first:

```markdown
**Implementer:** dagents:impl-sonnet-low
**Executor:** <id> <model> / <effort>
**Evaluation:** files 0 - spec 1 - coupling 1 - risk 0 = 2
```

**Batched tasks stay on the Claude lane.** A batch is one dispatch covering
several tasks, which a per-task `**Executor:**` line and per-task thread id
cannot represent. Do not write an `**Executor:**` line on a batched task.

**No Codex line for piped Node spawns.** A task whose tests spawn Node child
processes with piped stdio (`spawnSync`, `execSync`, `execFileSync`) gets no
Codex `**Executor:**` line; it may still go to `agy`. `## Per-executor: codex`
says why.

## Dispatch

A task carrying an `**Executor:**` line runs on that CLI instead of its
`**Implementer:**` agent. Everything downstream - the review seat, the fix loop,
the ledger, the two-round cap - is unchanged, because the contract the loop
enforces is files and commits, not a particular runtime.

**The fallback is the plan's own mode.** Wherever this file says a task falls
back - its gate is closed, its CLI is unusable, the per-plan breaker has
tripped, a run or a fix round hands back - dagents:subagent-driven-development,
the default mode, dispatches the task's `**Implementer:**` agent, with that
agent in the assigned line's agent slot. On an inline plan
dagents:executing-plans implements the task itself under
[delegated-task.md](delegated-task.md) §The session review loop, never closing
it `unreviewed`, and its assigned line's agent slot reads `inline`. A task
that falls back there before any run joins that loop at its implement step
after the plain `task-step start` the executor path already ran (never
`--inline`, which refuses an executor task); a handback mid-loop joins it at
the round it was in.

**There is no driver subagent.** Run the wrapper yourself as a background Bash
call. It prints one status line and writes everything else to files.

**Background is not a preference here, it is the only shape that works.** The
Bash tool's `timeout` caps at 600000 ms - ten minutes - and every rung in
an executor's timeout block is longer than that, from 900 seconds. There is no
foreground timeout you can pass that outlasts even the cheapest rung, so a
foreground call is cut mid-run and a controller reading that as an executor
failure has misdiagnosed its own harness.

A background call is bounded too: its `timeout` defaults to 1800000 ms (30
minutes) and caps at 7200000 ms (two hours), and the host kills the shell when
it expires. A killed wrapper never prints its status line, so it looks like
the exit 2 row below. So
pass `timeout` = (rung bound + 120) × 1000 ms, capped at 7200000, and wait for
the completion notification: 1020000 for a 900-second rung, 2520000 for 2400.
When you raise `--timeout`, compute it from the raised value; a bound above
7080 seconds cannot fit and is not a retry to make. The client's own deadline
is the rung's bound, with an outer `timeout` of that plus 60 seconds as a
backstop, so the wrapper prints its status line inside the call's limit; that
status line is the guarantee that makes waiting safe.

If you have a reason to run one in the foreground anyway, the ceiling is raised
by the `BASH_MAX_TIMEOUT_MS` environment variable, which your human partner sets
before the session starts. You cannot raise it from inside one.

**Reserve an exclusive linked worktree.** Refuse the primary checkout: there,
as in an in-place auto run, run `task-step start` as the executor path does (it needs no linked worktree),
then neither the gate nor the wrapper, and fall back to the session review loop
as the unavailable-executor fallback describes, recording
`Task <N>: implementer inline (assigned; base <sha7>; executor <id> unavailable - no linked worktree)`.
Stop other
controller-owned writing agents/watchers there before offload; require manual
editing to cease in that worktree.
In a worktree run the user can continue in the primary checkout. Fingerprints detect drift, not who wrote it. Never remove a blocked or
unreconciled worktree. Read [external-task-recovery.md](external-task-recovery.md)
for ownership, artifacts, approved write sets, and recovery operations.

**The per-plan breaker (agy only).** Before step 1 for a task whose
`**Executor:**` line names `agy`, run
`bash "<plugin-root>/scripts/lane-breaker" PLAN_FILE agy`. On `state=tripped`
run neither the gate, the roster nor the wrapper: fall back to the session,
say `agy off — unreliable (2 handbacks)` aloud, and record the assigned line
`Task <N>: implementer inline (assigned; base <sha7>; executor agy unavailable - off for this plan: unreliable (2 handbacks))`.
The breaker counts a task as handed back when one of its lines names
`executor agy ` and an implementer or fix-round line records the handback in
one of two forms, `executor <id> HANDBACK - <reason>` or `; HANDBACK to
<agent>`; the word anywhere else is free text and does not count. A
review-loop handback already does, on its `HANDBACK to inline` fix-round
line. A run that fails before review (a refusal, a second failed run, a gate
closed after `--refresh`, a preflight exit 2, a git-guard block once recovered) hands back on the
fallback's assigned line, in its substitution slot:

```
Task <N>: implementer inline (assigned; base <sha7>; executor <id> HANDBACK - <reason>)
```

After the line recording any agy task's handback is written, run the breaker
again; when it prints `state=tripped` and the ledger holds no
`Plan: executor agy off - unreliable` line, say the same sentence aloud and
append `Plan: executor agy off - unreliable (2 handbacks)`. The breaker is
additive to the per-task rules below, which still decide each task's own
retries and handback; `agyLane` stays the manual switch. A resumed controller
needs nothing more, because every dispatch reads the ledger through the
breaker.

The breaker answers `state=open handbacks=0` whenever it reads no ledger, which
is also the answer for a plan not yet started. When a `progress.md` exists but
does not name this plan, it adds a stderr line ending `does not name this plan;
no handback was counted`. That line, or `handbacks=0` right after you recorded
an agy handback, means the breaker read nothing: find out why before the next
agy dispatch.

1. **Gate, then guard the roster.** Run `bash "$(bash "<plugin-root>/scripts/executors" path <id> gate)"`
   first, saying its line aloud when it ends `source=probe`.
   Unless it prints `lane=true`, run neither the roster nor the wrapper:
   fall back to the session, say the substitution aloud, and record it with
   the line below, quoting the gate's `reason` (`untrusted` when it printed
   `usable=true`). The substitution always goes to the session,
   never to the next ranked executor. The wrapper reads the
   gate again and exits 2 with `<id> lane is off for this session (<reason>)`
   when the lane has closed since. Otherwise run
   `bash "<plugin-root>/scripts/detect-executors.sh"` and read the entry
   for the named executor. **Never trust the plan's copy** - it records what was
   available when the plan was written.

   If `usable` is false, fall back to the session instead, say the
   substitution aloud, and record it, quoting the entry's `reason` field:

   ```
   Task <N>: implementer inline (assigned; base <sha7>; executor <id> unavailable - <reason>)
   ```

   Never fall back silently. A silent fallback makes the whole lane invisible.

2. **Run the wrapper**, using the brief path `task-brief` printed and the
   worktree's repository root:

   ```bash
   bash "$(bash "<plugin-root>/scripts/executors" path <id> wrapper)" \
     --brief <brief> --report <workspace>/task-<N>-report.md \
     --cwd <worktree-root> --task-id <stable-task-id> --write-set <approved-paths.json> --model <model> --effort <effort>
   ```

   `--cwd` is the linked worktree root. Use the same task ID for initial runs,
   retries, and fix resumes, independently of the report filename. Derive the
   JSON write set from the plan's explicit create/modify/delete paths. The wrapper
   requires a clean initial index and worktree, stores authoritative artifacts
   under that worktree's Git directory, and stages only its verified scoped diff.
   Human-readable reports belong outside the checkout or in its ignored
   `<state>` workspace. An unignored report path is rejected.
   The `**Executor:**` line writes the rung as `<id> <model> / <effort>`; the
   wrapper takes the two as separate flags. The timeout comes from that
   executor's timeout block in [ladder.md](ladder.md), keyed by
   `<model>/<effort>`; do not pass `--timeout` unless you are deliberately
   overriding it.

   Record BASE before the run. The wrapper's status line reports the same range
   as `commits=<a7>..<b7>` once the run finishes.

3. **Record the assignment** before the wrapper launches, as a provisional
   line with the thread still pending:

   ```
   Task <N>: implementer impl-sonnet-low (assigned; base <sha7>; executor <id> <model>/<effort>, thread pending)
   ```

   When the wrapper's status line arrives, append the same line again with the
   thread id read from its `thread=` field:

   ```
   Task <N>: implementer impl-sonnet-low (assigned; base <sha7>; executor <id> <model>/<effort>, thread 01a0...)
   ```

   The provisional line is what a compaction or a handoff sees while the
   wrapper runs. Without it the ledger's last line is the previous task's
   `complete` line, and a resumed controller would take the task in flight for
   finished. A `thread pending` line is never a resume point
   (dagents:handoff step 0).

   The thread id must reach the ledger. It also lands in the report file. If it
   lived only in your context, a compaction would turn fix round 1 into a fresh
   dispatch wearing a resume's name.

4. **Review with the routed seat.** Run `scripts/review-route PLAN_FILE --task <N>`
   and review with the seat it prints. A task carrying an `**Executor:**` line
   always routes to a Claude judge, so Codex never reviews its own work. Do not
   tell the judge which lane produced the diff: a judge that knows the author
   scores the author, and nothing in its inputs needs to change to keep it
   unaware.

The wrapper's report carries `## Discovered issues (not fixed)` and
`## Assumptions made` exactly as a Claude implementer's report does, so the
task's complete line takes its checkpoint fields from it the same way.

## When a run fails

A failed *run* is not a failed *review*, and they take different paths. The
wrapper's exit code says which case you are in:

| Exit | Meaning |
|------|---------|
| 0 | `status=DONE`. Proceed to review, unless the report carries the empty-diff note below |
| 1 | The executor ran and did not reach DONE. Read the `status=` field on the same line |
| 2 | No status line was printed. Read the wrapper's own stderr before doing anything - see below |

**Refresh the gate first.** After any run whose status is not `DONE`, run
`bash "$(bash "<plugin-root>/scripts/executors" path <id> gate)" --refresh` before the next use of that executor of
any kind - a retry, a successor rung, a resume or a review seat - so a quota or
login failure turns that executor off for the rest of the session. When the refreshed
line no longer says `lane=true`, the response is `HANDBACK` whatever the tables
below say; record it with the gate's `reason`.

**This section covers an initial run.** A resume round that fails takes a
different path, because two of the responses below are unavailable to it - see
When the resume itself fails.

A run failure is exit 1 with `status=BLOCKED`, or exit 0 with an empty diff.

An empty diff is the report's `- note: DONE with an empty diff; nothing was
committed` line, not `base==head` alone. Identical shas with that note mean
nothing was produced: this is the empty-diff capability failure below, so take
the successor rung.

Identical shas *without* the note cannot happen alongside a status line. A
`DONE` turn that changed files but returned an unusable `commit_subject` does
not leave work sitting in the tree for you to stage: `dr_task_stage` blocks it
with `invalid commit subject` and the wrapper exits 2 before printing anything.
That is a post-execution exit 2, so read the durable record and follow
[external-task-recovery.md](external-task-recovery.md); never stage the tree by
hand, which would bypass the scoped staging the write set exists to enforce.

| Failure | Response |
|---------|----------|
| `note=writer-unconfirmed`, whenever the wrapper lacks evidence that the writer stopped | The turn was not confirmed stopped, so the task is `blocked`. Do not retry or hand back: confirm the executor's turn ended, then follow [external-task-recovery.md](external-task-recovery.md) |
| Git guard - the report's `- note:` line says `agy changed git refs: <ref>` or `agy changed the git index`, and the task is `blocked` | Do not retry, take the successor rung or resume: the wrapper refuses a `blocked` task, and `--handback` accepts only a `pending` or `complete` one. Compare `refs-before.txt` with `refs-after.txt` beside the task's `state.json` to see what moved. Undo agy's own git writes, or judge the change a concurrent writer's and leave it, with the index clean either way; then follow [external-task-recovery.md](external-task-recovery.md): `--accept-baseline`, with the user's approval, returns the task to `pending`, and `--handback` follows. Record the handback on the assigned line, `executor agy HANDBACK - git guard: <ref or index>`, so the per-plan breaker counts it |
| Transient - network, rate limit, quota, 5xx, named in the report's `## <Id> error` section, without `note=writer-unconfirmed` | Retry once at the same rung. An `agy` quota the wrapper marked (`marked=lane` or `marked=fallback` under `reason=quota`) is not retried: read `agy-gate --refresh`, then `HANDBACK` now. A lane quota records `executor agy HANDBACK - quota`, plus ` until <iso>` taking `<iso>` from that line's `resets_at` when it is not `-`; a fallback quota records `executor agy HANDBACK - fallback quota until <iso>`, taking `<iso>` from its `fallback_resets_at` (`until session end` when it is `-`). A `marked=none` quota keeps the one retry |
| Timeout - `note=timed-out` on the status line, `exit=124` or `timedOut=true` in the error section, without `note=writer-unconfirmed` | Retry once at the same rung with `--timeout` raised. Do not take the successor rung: it is a slower model and would time out too |
| Refusal - a refusal marker in the report's `## <Id> error` section (`refusal=true` for Codex, `reason=unknown-model` for agy) | `HANDBACK` now. The account does not offer that model or effort, so a retry would be refused too. A successor is no answer either: Codex's successor rungs are the same model, and an agy refusal means the ladder names a model the account lacks, which needs a ladder fix rather than a second paid run |
| Capability - empty diff, or `status=BLOCKED` with no transient cause | Move one rung via that executor's successor block (`executors get <id> blocks.successor`) and run once. For `agy`, read `agy-gate --refresh` first: when the successor is a `claude-` rung and the line says `fallback=off`, `HANDBACK` now and record `executor agy HANDBACK - fallback quota until <iso>`, taking `<iso>` from `fallback_resets_at` (`until session end` when it is `-`). The hand-back counts toward the per-plan breaker |
| `status=NEEDS_CONTEXT` | Answer the questions the report lists, then resume (below). Not a failure and not a retry, even though it also exits 1 |
| Any failure a second time | `HANDBACK` |

**Read `## <Id> error` in the report, not `<report>.stderr`.** The executor's
client classifies a failed turn - quota, refusal, timeout, a plugin fault - in
the one result object it returns, which the wrapper keeps beside the report.
The wrapper copies that object's `reason=`, `timedOut=true` and the
executor-specific marker (`refusal=true` and `quota=true` for Codex) and the
error text into that section for you.
`<report>.stderr` holds only the client process's own complaints, and the
report still tails it underneath.

`status` alone cannot tell you which failure you have, because it is forced to
`BLOCKED` on any non-zero exit. Two other fields separate the cases:

- **`exit=`** on the status line, and `- exit:` in the report, is the wrapper's
  normalized code for the turn, not the CLI's own: any executor's wrapper sets 0
  when the client reports success, 1 when it does not, and 124 on a deadline. It is
  never 2, because a wrapper that exits 2 dies before printing a status line at
  all - which is why the exit table above reads exit 2 as "no status line was
  printed" and sends you to stderr. Do not read this field as a CLI exit code.
  `exit=1` with a `## <Id> error` section is a failed run. Codex also
  returns 1 when its final message does not satisfy the task report schema.
  A valid report can explicitly return `status=BLOCKED` on a successful turn.
- **`note=timed-out`**, with `exit=124`, means the deadline expired.
  Codex requests an interrupt and attempts to stop its private broker. An
  interrupt acknowledgement can arrive while the turn is still running, and the
  official client can retry on a direct connection. The task wrapper requires
  the final client call to settle with evidence that the root turn ended before
  allowing another writer. A terminal notification or terminal start response
  supplies that evidence. When it is missing, including after inferred success,
  a signal, or a lost response, the wrapper records `blocked` and prints
  `note=writer-unconfirmed`. Reconcile the turn before retry or handback.

A second `NEEDS_CONTEXT` on the same task is a capability failure: take the
successor rung or hand back. A one-shot agent that could not resolve the brief
after one clarification will not resolve it after two.

At most two executor runs may *fail* per task before Claude takes over. Fix-round
resumes are not failures and do not count against that budget. `HANDBACK` is an
action, not a rung: the task falls back to the session, which finishes it in
the session review loop. Record it inside the line the
loop is already writing, never as a line of its own.

**Exit 2 requires inspecting durable state before retry.** It can mean preflight,
state persistence, staging, or commit failure. Read the task record's phase and
error; never infer that the executor did not run from the exit code alone. Follow
[external-task-recovery.md](external-task-recovery.md). A failed commit can be
recovered without a model call. Never recover through whole-tree staging or
infer ownership from an old report. Scope changes and manual repairs need a
recorded approved amendment or baseline before automatic work continues.

## Resuming an executor task

Fix round 1 resumes that executor's own session, as a Claude
implementer's round 1 does, to preserve its model, effort, and context. The resume-or-re-dispatch
cache rule ([delegated-task.md](delegated-task.md) §4, Round 1) does not apply here: the session runs on a separate
subscription, so there is no Claude cache cost to protect. Write the open
findings verbatim into a file and pass that file as the brief - the wrapper
appends the task contract to every run, resume included:

```bash
bash "$(bash "<plugin-root>/scripts/executors" path <id> wrapper)" \
  --brief <feedback-file> --report <workspace>/task-<N>-report-r<K>.md \
  --cwd <worktree-root> --task-id <stable-task-id> --write-set <approved-paths.json> --model <model> --effort <effort> --resume <thread-id> --review-round <K>
```

Give each round its own report path. The wrapper replaces the human report that
`--report` names, so reusing one path erases the earlier round that the loop
expects the fix reports to accumulate in. Hand the re-reviewer the round's own
report.

Keep every round's report inside the workspace directory `sdd-workspace` prints -
that directory is git-ignored. If that workspace is not ignored, write reports
outside the checkout, because the wrapper only un-stages the artefacts of the
report path it was given.

**Round 2 is `HANDBACK`.** It goes to the session. The session inherits the
working tree, the commits, and the report, and makes round 2's fix itself in
the session review loop.

The change of model family is the capability change round 2 exists to buy.
Say the handback aloud when it happens. A finding still open after round 2
goes to the breaker ([delegated-task.md](delegated-task.md) §4).

## When the resume itself fails

When a fix round *runs* and produces a bad diff, the fix loop handles it: that is
what the rounds are for. This section is about the other case - the round never
produced a diff to review, because the resume run failed the way an initial run
can fail. When a run fails is written for initial runs and does not apply here
unchanged, because two of its responses are unavailable to a fix round.

**The successor column is never consulted.** That executor's successor block
(`executors get <id> blocks.successor`) is read only by a failed initial run -
[ladder.md](ladder.md) says so, and the reason is that
changing rung mid-fix-loop discards the session context those rounds exist to
preserve. A fix round that cannot proceed leaves the lane by `HANDBACK` instead,
which is where round 2 was taking it anyway.

**The two-failure budget is not consulted either.** That budget counts failed
*initial* runs, and fix-round resumes do not count against it. These rounds are
bounded by their own rule below and by the two-round cap.

| Resume outcome | Response |
|----------------|----------|
| Transient - the report's `## <Id> error` names a rate limit, quota, network, or 5xx | Retry the same resume once, same rung, same thread. An `agy` quota the wrapper marked is not retried: `HANDBACK` now, recorded as in When a run fails |
| `note=timed-out` with `exit=124`, without `note=writer-unconfirmed` | Retry the same resume once with `--timeout` raised |
| `note=writer-unconfirmed` | As for an initial run: confirm the turn ended, then follow [external-task-recovery.md](external-task-recovery.md) |
| `exit=2` whose stderr says `the agy Claude fallback is off until …` | `HANDBACK` now, recorded on the fix-round line as `executor agy HANDBACK - fallback quota until <iso>` (`until session end` when the message says the end of the session). Re-issuing the resume would be refused again |
| `exit=2` | **Read the durable record's `phase` first: exit 2 does not prove nothing ran.** The wrapper also exits 2 after the turn, on thread-persistence, reap-persistence, scope-validation, staging, commit or report-copy failure. On a preflight phase, nothing ran and the thread is untouched: fix what you passed and re-issue the same resume, which does not count as a failed round. On any later phase, follow [external-task-recovery.md](external-task-recovery.md) before re-issuing anything |
| `status=BLOCKED`, or `exit=0` with no verdict, and no transient cause | `HANDBACK` now, rather than at round 2: the session takes this round |
| A second failure of any kind in the same round | `HANDBACK` |

**An empty diff means something different here.** When a run fails calls
`exit 0` with an empty diff a capability failure, that is a statement about an
initial run, where producing nothing means the agent could not start. A fix round
that returns `DONE` with an empty diff has read the findings and elected to
change nothing, which is a position, not a failure. Read the report's summary:
if it argues the findings are already addressed or wrong, send that claim to
the ruling seat as an `executor-empty-diff` item (subagent-driven-development, The
Ruling Seat) and carry out its verdict. Do not re-dispatch the round to force a diff.
Round 2 is the `HANDBACK` unless the seat's verdict closes the findings.

Record any of this inside the fix-round line the loop is already writing, never
as a line of its own:

```
Task <N>: fix round 1/2 (0 addressed, 2 open - executor quota exhausted, retried once then handed back; commits a7f..a7f; HANDBACK to inline)
```

A handback from a failed resume is still a handback: say it aloud, and the
session finishes the task in the session review loop.

## Codex task review seats

These seats open only when the `codexReview` setting is on; it is off by
default, and the gate then names Claude seats only. While it is on,
`scripts/review-route PLAN_FILE --task <N>` names a Codex seat for every task
without an `**Executor:**` line: `codex:light` for every total at risk 2 or
below, and `codex:heavy+judge-opus` at risk 3. A task carrying
an `**Executor:**` line routes to a Claude judge, so these seats never review
Codex's own work - a property the final-review Codex round does not share.
Batched tasks never carry one, and route on the batch's highest total and risk.

The controller runs `scripts/codex-gate` before `review-route`, which names no
Codex seat while the gate has not opened the review surface. The runner runs the
gate again before its roster and reports `FAILED` with
`run-codex-review: codex is off for this session (<reason>)` unless it says
`usable=true`; a quota error during a run turns Codex off for the rest of the
session. It then establishes usability from the roster itself and never trusts the
plan's copy, passes the `codex-judge` row's bound to the client as a deadline, and
reports `FAILED` with the roster's own `reason` when Codex is not usable. Run it
as a background Bash call: a foreground `timeout` caps at ten minutes and the
rung's bound is longer. Pass `timeout` = (row bound + 120) × 1000 ms: 2520000
for `--tier light`, and 5520000 for `--tier heavy`, which runs the first row.
A refusal falls back within that limit, since a refused turn ends at once.

```bash
bash "<plugin-root>/scripts/run-codex-review.sh" --kind task --tier <light|heavy> \
  --cwd <worktree-root> --out <workspace>/task-<N>-review-codex.json \
  --prompt <workspace>/task-<N>-review-codex-prompt.md
```

`codex:light` passes `--tier light`, which runs the `codex-judge` block's last
row and never falls back. `codex:heavy+judge-opus` passes
`--tier heavy`: the runner takes the block's first row, and falls back once to
the last row on a refusal. There is no catalog to consult first - the codex
plugin advertises no model list, and reading Codex's own cache would cross the
boundary the session gate exists to hold. The runner prints one status line:

```
codex-judge <model>/<effort> status=OK|FALLBACK|TIMEOUT|FAILED exit=<n> out=<path> evidence=none
```

`evidence=none` is constant. This plugin reads no model catalog, so there is no
date to quote; the field is kept only because skills and suites read the line's
shape.

Read that line and nothing else. `OK` and `FALLBACK` are a seat that reviewed;
`FALLBACK` additionally means the preferred rung refused the run, so say the
substitution aloud and record it in the task's ledger line with the reason the
runner prints in its own `refused (...)` message. That reason comes from the
client's own result rather than from a log file: a refusal is classified from
the turn's error field, so which stream carried it no longer matters.

`TIMEOUT` or `FAILED` is a seat that produced no review. Dispatch the route's
`fallback` seat with the ordinary task-reviewer prompt and say so. Never read an
absent or malformed report as a clean review: the runner has already
distinguished a report that is missing from one that is merely unfavourable.

**The prompt** is
[task-reviewer-prompt.md](../skills/subagent-driven-development/references/task-reviewer-prompt.md)
with its criteria block, with three changes. Send only the `prompt:` body,
without the `Subagent ([JUDGE]):` and `description:` lines. Leave out the Second
Pass section: that pass is the Claude judge's. And **replace the Output Format section and
the criteria block's output-format paragraph with the schema, rather than
appending to them.** The shipped schema, `criteria/codex-review-schema.json`,
carries the four criterion names, the 1 to 20 range, and the spec and quality
verdicts, and the final message is JSON rather than a markdown report file. Send the criteria themselves - where to look,
what scores high, what to ignore - and let the schema state the shape. Sent
unedited, the prompt would order markdown while `--output-schema` forbids it.

Task and plan kinds send this plugin's own output schema, never Codex's review
report shape: a seat must return the criteria the Claude judges return. The
schema is a plugin file, outside every worktree, so it can never land in a
task's commit.

**At risk 3** this review is the first of two steps: the controller then
dispatches `judge-opus` with the Second Pass section naming this seat's
`--out` path, per [delegated-task.md](delegated-task.md) §3 Review the task.
The judge's verdicts and scores are the task's.

## Final-review Codex round

The final whole-branch review adds this round when the `codexReview` setting
is on (it is off by default). Run the session gate first:

```bash
bash "$(bash "<plugin-root>/scripts/executors" path <id> gate)"
```

Say its line aloud when it ends `source=probe`.
Unless it prints `review=true`, skip the round: say `<id> off — <reason>`,
`<reason>` being the gate's `reason` (when it printed `usable=true`:
`untrusted`, or `no session id` when `CLAUDE_CODE_SESSION_ID` is unset — the
gate stores its answer per session, so without that id it opens no surface),
and report the Claude review alone. Otherwise the runner decides
whether Codex is usable:

```bash
bash "<plugin-root>/scripts/run-codex-review.sh" --kind final \
  --cwd <worktree-root> --out <workspace>/final-review-codex.md \
  --base <base-branch>
```

`<base-branch>` is the branch this one forked from, not the review package's
`MERGE_BASE` sha: whether `--base` resolves a sha is unverified, and a branch
name is what this round has always passed. The runner owns the model, the
effort, the bound and the outcome, and prints one status line:

```
codex-judge <model>/<effort> status=OK|FALLBACK|TIMEOUT|FAILED exit=<n> out=<path> evidence=none
```

`OK` and `FALLBACK` are a round that produced findings; on `FALLBACK` say the
substitution aloud, because the round was judged by the fallback rung rather
than the preferred one. `TIMEOUT` and `FAILED` mean this round produced
nothing: skip it, say so, and report the Claude review alone, exactly as a
missing Codex has always been reported.

The final-review kind runs read-only by nature and takes no sandbox flag. Run
the runner as a background Bash call: a foreground `timeout` caps at ten
minutes while a whole-branch round needs more. Pass
`timeout` = (row bound + 120) × 1000 ms for the first row, 5520000 today. The
bound is the `codex-judge` row's third field, which the runner passes to the
client as a deadline; the client interrupts the turn and reaps the broker when
it expires.

The runner composes that round's prompt itself: `criteria/codex-final-review.md`
followed by `git diff <base>...HEAD`. It does not use the Codex plugin's own
review call, which reads only the model, the thread name and a target branch and
answers in Codex's report shape — a seat's criteria and its schema would both be
discarded. `--kind final` still takes no `--prompt`, and the round still returns
a markdown findings list, which is what [final-review.md](final-review.md) step 3
deduplicates.

The runner establishes usability itself from the session's `codex-gate`
answer, so this round needs no separate guard; a Codex that is not usable comes
back as `status=FAILED` with the gate's reason on stderr.

Unlike the task seats, this round is **not** self-review-free. The branch
contains whatever the executor lane produced, so Codex is reviewing some of its
own commits. That is why a finding is never acted on unchecked: with two lists a
judge that wrote none of the code verifies every finding, and with one list the
fixer triages each against the code and a Claude re-review that wrote none of it
rules on every rejection ([final-review.md](final-review.md)).

## Failure rows

| Situation | Response |
|-----------|----------|
| Task has an `**Executor:**` line and that executor's gate does not print `lane=true` | Fall back to the session, say the substitution aloud, record the gate's `reason` in the assigned line |
| Task has an `**Executor:**` line, the gate prints `lane=true`, and the CLI is usable | Run the wrapper; do not dispatch a subagent for it |
| Task has an `**Executor:**` line and the CLI is missing, unauthenticated, or not batch-capable | Fall back to the session, say the substitution aloud, record the roster's `reason` in the assigned line |
| The `**Executor:**` line names a model outside the executor's assignment block (for `agy`, outside its assignment and successor blocks), an effort its wrapper does not admit, or a pair with no row in its timeout block | Ruling: fall back to the session (`HANDBACK`), say it aloud. The wrapper refuses all three with exit 2 anyway |
| Wrapper exits 2 during staging or commit | Read the durable record; use commit recovery after exact snapshot validation, or explicit reconciliation. Never rerun the model merely to retry a commit |
| Wrapper exits 2 on an initial run with any other message | Read the durable record's `phase` before ruling: only a preflight phase means it refused before launching the executor, and that is a validation error rather than a run failure, so the ruling is `HANDBACK` to the session and never a retry unchanged. A later phase is a post-execution failure and takes the recovery row above |
| Two executor runs have failed | `HANDBACK` to the session, which finishes the task in the session review loop |
| A fix-round resume failed to run at all | See When the resume itself fails. Never take the successor rung: that executor's successor block (`executors get <id> blocks.successor`) is read only by a failed initial run |
| A fix round returned DONE with an empty diff | The executor read the findings and changed nothing on purpose. Send the report's argument to the ruling seat as an `executor-empty-diff` item rather than re-dispatching; round 2 is the `HANDBACK` |
| A review seat's status line says `FALLBACK` | The preferred judge rung refused the run and the runner already used the fallback once. Not a failure: record the substitution and its reason in the ledger line you are already writing |

Every ruling above is logged as `Ruling: <what> — <why> — <cost if wrong>` and
said aloud. None of them stops the run.

## The executor registry

One JSON entry per executor lives in `reference/executors/<id>.json`, and
`scripts/executors` is the only reader of it. An entry is valid when it parses
as JSON, carries every required field, its `id` matches `^[a-z][a-z0-9-]*$`,
and its `id` equals its filename stem; an invalid entry is skipped by
`executors list` with one diagnostic line on stderr.

| Field | Required | What it names |
|---|---|---|
| `id` | yes | The executor id, the first token of an `**Executor:**` line |
| `locator` | yes | The script that reports presence, version and install root |
| `probe.command`, `probe.op` | yes | The Node probe and the operation that answers `.authed` |
| `wrapper` | yes | The task wrapper the dispatch step runs |
| `session_dir` | yes | The per-session state directory under `$HOME/.claude/dagents/` |
| `surfaces` | yes | The surfaces this executor staffs, for example `lane` and `review` |
| `blocks.gate` | yes | The [ladder.md](ladder.md) block holding `min_score`, `max_score` and `max_risk` |
| `gate` | no | The executor's own gate script |
| `reference` | no | A reference file for this executor |
| `session_dir_env` | no | An environment variable that replaces `session_dir` |
| `priority` | no | A non-negative integer; lower ranks first in `executors ranked`; an entry without one ranks after every entry with one |
| `blocks.assignment`, `blocks.successor`, `blocks.timeout`, `blocks.judge` | no | The executor's other ladder blocks |
| `reasons.not_enabled`, `reasons.not_installed`, `reasons.missing`, `reasons.logged_out`, `reasons.probe_failed` | no | The roster message for each unusable state |

`executors ranked` prints every valid id by ascending `priority`, then id: the
order planning and dispatch try the executors in. `${DAGENTS_EXECUTORS_DIR}` replaces
the registry directory when set; it does not add to it. Adding an executor is an
entry here, a wrapper, and its ladder blocks.

## Per-executor: codex

Everything above applies to Codex with `<id>` read as `codex`. What is
specific to it:

- **Review seats.** Codex is the only executor with a `review` surface, so the
  seats described above — `codex:light` and
  `codex:heavy+judge-opus` — and the final-review round are Codex's alone.
  `scripts/run-codex-review.sh` is not registry-aware and takes its model from
  the `codex-judge` block directly. An executor whose registry entry does not
  list `review` in `surfaces` staffs no seat.
- **The locator and the gate.** Codex is reached only through the official
  `codex@openai-codex` plugin, which owns the binary. `scripts/codex-plugin`
  locates it and `scripts/codex-gate` reads login, plan and quota through the
  plugin's own client. A free ChatGPT plan is off (`reason=free-plan`): it
  logs in and reports quota, but refuses the lane's models at the first turn.
  Another executor's gate answers whatever question its own authentication
  poses.
- **Quota.** Codex reports a reset time, which the gate caches, so a quota
  answer is re-probed once that time has passed. An executor whose provider
  publishes no reset time marks itself off for the session instead.
- **Effort values.** `low`, `medium`, `high` and `xhigh`; `minimal` and
  `ultra` are rejected. Another executor's efforts are whatever its assignment block
  names, and its wrapper validates them.
- **Tasks whose tests spawn piped Node child processes stay on the Claude lane.**
  This applies to Codex only. Codex runs every task turn in its `workspace-write`
  sandbox, where Node's `spawnSync`, `execSync` and `execFileSync` with piped
  stdio fail with `EPERM`: the child runs but its output never arrives, so such a
  test cannot pass there and the task ends in a handback. Bash pipes, and child
  processes with stdio `inherit` or `ignore`, are unaffected. Do not write a
  Codex `**Executor:**` line on such a task. `agy` has no sandbox, so such a
  task is not barred from it.

### When the client itself wedges

The wrapper bounds its client with `timeout $((timeout_s + 60))`, which fires
only when the client fails to honour its own deadline. That run reports
`exit=1 status=BLOCKED` with no error section, and on Windows a grandchild may
outlive it.

Read the durable task record's `phase` and `reaped` as **evidence, not proof**.
`reaped: false` can mean the client correctly left a pre-existing broker alone
rather than that a process survived, and a reap can report success while
teardown failed. Where the evidence is inconclusive — `reaped: false` with no
recorded pre-existing broker, or a client that never answered — reconcile
process ownership before retrying, resuming or handing back. A retry into an
unreconciled worktree puts two runs in one tree, which is the hazard the old
survivor note gestured at without ever being able to fire.

## Per-executor: agy

Everything above applies to Antigravity with `<id>` read as `agy`. What is
specific to it:

- **Surfaces.** `agy` staffs the `lane` surface only, so no review seat exists
  for it: a Claude judge reviews its work, as for any executor-lane task. Its
  gate is `scripts/agy-gate` and its wrapper `scripts/run-agy-task.sh`; the
  `agyLane` setting (`Agy tasks`) is the manual switch.
- **Reach.** `agy` runs unsandboxed, with the reach of a native Claude
  implementer subagent: it can write anywhere the user can, including other
  worktrees, the primary checkout and the home directory. The owner accepted
  this, so a recovery reader must know that the fingerprints cover only the
  linked worktree and its refs: a write outside them leaves no trace the
  wrapper can see. Tasks whose tests spawn piped Node child processes are fine
  on this lane.
- **The brief.** The brief reaches `agy` as a file under `$DAGENTS_TASK_DIR/prompt/`,
  never as an argument, and `--add-dir` names only that directory. The `-p`
  argument is a fixed pointer sentence naming that file, so a long brief never
  meets an argument-length limit or a shell quoting rule.
- **Git.** The task contract forbids every git command that writes. Before
  staging, the wrapper compares `git for-each-ref` output, the stash entries,
  the symbolic `HEAD` and the staged index with their state before the run.
  Refs are shared with every other worktree, so it blocks only on what this
  worktree owns or what can lose work: `HEAD`, the index, the worktree's own
  branch, `refs/bisect` and `refs/worktree`, a stash entry made on its branch
  (any new one when `HEAD` is detached), a deleted ref or stash entry, any tag
  change, and a branch moved to a commit that does not descend from where it
  was. The block names the ref (`agy changed git refs: <ref>`), `HEAD`
  (`agy changed git refs: HEAD`) or the index (`agy changed the git index`).
  `refs/remotes` is ignored. Any other change - a sibling worktree's commit in
  a parallel wave, a new branch, a stash made elsewhere - does not block; the
  report lists it in `- note: refs outside this worktree changed during the
  run: <refs>`, and the reviewer judges whether `agy` made it. The Git guard
  row of When a run fails says how to recover and record a block.
- **Timeout.** A print timeout exits 0 with `finished_reason: "print_timeout"`.
  The wrapper classifies it as `exit=124`, `reason=timeout`, as it does the outer
  `timeout` firing.
- **Quota.** Antigravity counts Claude and Gemini against separate limits,
  and its error names the reset: `RESOURCE_EXHAUSTED (code 429): Individual
  quota reached. Please upgrade your subscription to increase your limits.
  Resets in 4h47m34s.` The wrapper reads `Resets in <n>d<n>h<n>m<n>s` into a
  reset counted from when `agy` exits. A quota on a Gemini run marks the lane
  off until then, and `agy-gate --refresh` keeps a cached `reason=quota`
  instead of re-probing it until the reset passes, printing it as
  `resets_at=`. A quota on a `claude-` run marks only the Claude fallback,
  which the gate prints as
  `fallback=off` with `fallback_resets_at=`, and the wrapper refuses `claude-`
  models at preflight while it holds. A quota with no reset time keeps its
  mark for the session. Only `agy`'s own `.error` text or non-JSON stdout
  marks anything: a quota word found only in stderr, which can carry the
  output of commands the model ran, gives `reason=quota` with `marked=none`.
  Readers of the session file, such as `plan-lint`, see a mark lift only after
  the next gate call rewrites the file.
- **Error reasons.** The `## Agy error` section's `reason=` is one of `quota`,
  `timeout`, `unknown-model` and `error`. `unknown-model` is the refusal marker:
  the account does not offer that model, so the response is `HANDBACK` now.
- **Efforts.** The wrapper accepts efforts `low`, `medium` and `high`; the
  assignment block names which of them each total uses.
- **The breaker.** After two handbacks in a plan the lane is off for that plan:
  `scripts/lane-breaker PLAN_FILE agy` reports it, and Dispatch says when to
  run it.
