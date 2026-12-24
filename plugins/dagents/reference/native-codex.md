# Native Codex execution

This policy applies only when the active host exposes native Codex agent tools.
Identify the host from callable tool schemas, never from a `codex` executable.
If the host is ambiguous, required dagents skills are missing, or model and
effort capabilities are not advertised, stop with the missing prerequisite.
Shared skill invocation activates this path; no Claude `Skill` hook is needed.

## Scoring and assignment

Read the four raw axis definitions in [ladder.md](ladder.md). Each axis remains
an integer from 0 through 3. Apply Rule S first: files + spec + coupling must be
less than 4, and spec must be less than 3. Then calculate the native routing score:

`files + spec + coupling + 2 × risk`

The maximum is 9: the reducible subtotal contributes at most 3, weighted risk
at most 6. All scores 0–9 are reachable without weakening Rule S. Claude uses
the unweighted total in ladder.md; its assignment and external CLI tables do
not apply to native Codex.

New plans contain `Host: codex` and `Routing policy: codex-v5`. Every task contains
`Implementer`, `Evaluation`, and `Assignment source: rubric` or `Assignment source: human`.
Native assignments use `codex <model> / <effort>`. Evaluation preserves all four
raw axes and explicitly labels the weighted routing score, for example:

```text
**Implementer:** codex gpt-6.2-astra / medium
**Evaluation:** files=1, spec=1, coupling=1, risk=2; weighted routing score=7
**Assignment source:** rubric
```

The machine policy is [codex-routing.json](codex-routing.json):

| Score/rank | Model | Reasoning effort |
| --- | --- | --- |
| 0 | gpt-6-luna | low |
| 1 | gpt-6-luna | medium |
| 2 | gpt-6-luna | high |
| 3 | gpt-6.2-sol | low |
| 4 | gpt-6.2-sol | medium |
| 5 | gpt-6.2-sol | high |
| 6 | gpt-6.2-sol | xhigh |
| 7 | gpt-6.2-astra | medium |
| 8 | gpt-6.2-astra | high |
| 9 | gpt-6.2-astra | xhigh |

These tiers are policy choices, not benchmark results. codex-v4 (2026-10-07)
moved ranks 3 to 6 from `gpt-6-sol` to `gpt-6.1-sol`, Codex's default model
since 0.159.1, on OpenAI's description of it as near-Astra on software work.
codex-v5 (2026-11-28) moved ranks 3 to 6 to `gpt-6.2-sol` and ranks 7 to 9
and the reserve to `gpt-6.2-astra`, both released on 2026-11-17. On a ChatGPT
sign-in, Codex CLI 0.163.0 is refused both GPT-6.2 models and 0.172.0 serves
them; update the client first. No calibration replay was run for either move.
Only currently advertised and user-allowed model/effort pairs can run; API
model availability does not establish access through a native client or the
external CLI.

## Existing plans

Treat an existing assignment without a source as human-pinned. Keep original
assignments fixed; actual attempts, promotions, and substitutions go in the
ledger. `scripts/select-native-tier.sh` and `scripts/plan-lint` accept only `codex-v5`: they reject
codex-v1, codex-v2, codex-v3, codex-v4 and unknown policy versions with a
conversion-required error. Never reinterpret an older plan's scores or ranks as
v5.

For an old Codex or Claude plan, preview the preserved raw axes, original policy,
old total, new weighted score, and old/proposed assignments. Obtain approval
before recording the converted plan. Recalculate the total from existing axes;
do not change the underlying assessments to fit a preferred tier. If axes are
missing, obtain an explicit evaluation instead of inferring them from the total.
Keep original evaluations and assignments in the conversion record, preserve
human pins, and never automatically translate reserve overrides.

A codex-v2, codex-v3 or codex-v4 plan keeps its scores: v2 to v5 share the
weighted formula, so the preview states each score as unchanged. A rubric task's
proposed pair is the v5 execution tier at its score. The Execution line's pair
maps by rank: an older execution pair becomes the v5 pair at the same rank (v4
`gpt-6.1-sol / high`, rank 5, becomes `gpt-6.2-sol / high`; v3 `gpt-6-sol /
high`, rank 5, becomes `gpt-6.2-sol / high`; v2 `gpt-5.6-sol / high`, rank 7,
becomes `gpt-6.2-astra / medium`), and a reserve pair stays itself. A human
pin stays verbatim even when it names
an older pair, which still runs while it is advertised; the preview flags each
such pin so your human partner keeps or re-pins it explicitly.

The older ranks, kept here because the policy file no longer carries them.
codex-v4 differs from v5 at ranks 3 to 9 and the reserve; codex-v3 differs from
v4 only at ranks 3 to 6:

```text
rank  codex-v4 pair
0     gpt-6-luna / low
1     gpt-6-luna / medium
2     gpt-6-luna / high
3     gpt-6.1-sol / low
4     gpt-6.1-sol / medium
5     gpt-6.1-sol / high
6     gpt-6.1-sol / xhigh
7     gpt-6-astra / medium
8     gpt-6-astra / high
9     gpt-6-astra / xhigh
reserve  gpt-6-astra / max, then gpt-6-astra / ultra
```

```text
rank  codex-v3 pair
3     gpt-6-sol / low
4     gpt-6-sol / medium
5     gpt-6-sol / high
6     gpt-6-sol / xhigh
```

```text
rank  codex-v2 pair
0     gpt-5.6-luna / low
1     gpt-5.6-luna / medium
2     gpt-5.6-terra / low
3     gpt-5.6-terra / medium
4     gpt-5.6-terra / high
5     gpt-5.6-sol / low
6     gpt-5.6-sol / medium
7     gpt-5.6-sol / high
8     gpt-6-astra / high
9     gpt-6-astra / xhigh
reserve  gpt-6-astra / max, then gpt-6-astra / ultra
```

An unstarted plan, one with no ledger, is converted in place and committed:
its `Routing policy:` line becomes `codex-v5` in its existing bold or plain
form, the Execution line and every `Assignment source: rubric` Implementer line
take their v5 pairs, Evaluation lines stay untouched, and a conversion record
goes in the header immediately before `## Task index`, so no task's text
absorbs it:

```text
## Policy conversion

codex-v4 → codex-v5, approved <date>. Scores unchanged.

| Task | Axes (f/s/c/r) | Score | codex-v4 | codex-v5 | Source |
|---|---|---|---|---|---|
| 1 | 1/1/1/0 | 3 | gpt-6.1-sol / low | gpt-6.2-sol / low | rubric |
| 2 | 0/1/0/1 | 3 | gpt-6.1-sol / high | gpt-6.1-sol / high | human (kept) |
```

`scripts/plan-lint` must pass on the converted plan.

A plan with a ledger does not change: it is immutable during execution, and
`scripts/plan-amend` refuses `Routing policy:` lines. Convert active work only
at a reconciled task boundary, recording the approved preview as one ledger
line:

```text
Ruling: policy conversion codex-v4 -> codex-v5 — approved preview; Task 4 gpt-6.2-sol / low, Task 5 gpt-6.2-astra / medium — attempts above this line stay codex-v4
```

Later selector requests carry `"policy": "codex-v5"`. Preserve policy-tagged
attempt history and consumed split/review budgets; never relabel old attempts,
fabricate v5 ranks, or reset budgets to make a request pass. If v5 cannot
represent the active history, as for a task caught mid-escalation, stop for an
explicit handoff decision. A fresh unstarted v5 task can have empty local
history while retaining the prior task record.
A Claude `Executor: codex` line never starts recursive CLI offload in a Codex host.

## Execution modes and session ends

Both execution skills run on this host, and the plan's `**Execution:**` line
names the mode and the native pair. A Codex-host plan executes in subagent
mode by default, as on Claude: dagents:subagent-driven-development dispatches
each task to a native implementer under the protocol below. An inline Codex
plan (`executionMode=inline`, or your human partner asks) implements every task
in its session, heavy tasks included.
An inline Codex plan therefore carries no delegated task, and `scripts/task-brief`
marks any task or active part whose `**Evaluation:**` line reads `risk=3`
with `**Review:** per-task — risk 3`. That task is reviewed by hand with a native judge at Astra high or above
([delegated-task.md](delegated-task.md) §The session review loop); otherwise
dagents:executing-plans dispatches nothing here but its ruling seat and the
final review.

The Execution pair runs the main session, so it is sized to what that session
does, not to the judge floor. A subagent session coordinates and dispatches, and
names `gpt-6.2-sol / high`. An inline session implements every task it does not delegate, and
names the execution tier at its highest weighted routing score. `scripts/plan-lint`
warns on any other pair and errors on an inline pair below that score. Design
handoffs from `scripts/next-step` launch Sol high as well.

`scripts/review-route` exits 2 for a task, a ruling or the final review on
every `Host: codex` plan by design: seats come from this file, not from the
Claude roster. The task reviewer, the ruling seat and the final-review seat are
all native judges at rank 8 (Astra high) or above, dispatched as Dispatch and
review below describes. An exit 2 is never a reason to fall back to a Claude
agent name. Two routes do answer on a Codex plan, printing the seat as
`primary=native:<model>/<effort>`:

- `--plan-round <r>` prints the judge floor's pair and `cap=`, from each
  task's raw total (files+spec+coupling+risk, 0-6) under the bands of
  `review-route`'s `cap_for` (a highest total of 6 gives cap 3, 4 or 5 gives
  2, anything lower 1), never from the weighted routing score.
- `--final-fix <file> ...` prints the highest native rank the ledger recorded
  for the tasks whose `**Files:**` blocks name those paths (an escalation
  counts, and an `inline` implementer counts as the Execution pair), raised to
  rank 5 (`gpt-6.2-sol / high`) and capped at rank 9 (`gpt-6.2-astra / xhigh`).
  Append `Final fix: implementer codex <model> / <effort> (assigned; base <sha7>)`
  and dispatch that exact pair when it is advertised and allowed; otherwise
  ask your human partner, as an unavailable pin does.

Sessions end on the count rule rather than on a budget verdict: hand off after
every 3 completed tasks, or after any task that needed 3 or more fix rounds. The
budget line does measure this session —
`budget: 187k measured — unknown — source: rollout`, read from the Codex
rollout — but its verdict stays `unknown` because no Codex budget has been set
yet, so the count rule, not the number, decides when to hand off.
`scripts/next-step` takes `--host codex` on its `--draft` and `--adhoc` paths so
the resume block names the Codex client; for a plan it reads `Host: codex` from
the header itself.

## Selector contract

Intersect currently advertised model/effort pairs with applicable user policy at
planning and again immediately before dispatch. No paid capability probes. Read
[codex-routing.json](codex-routing.json), then run the bundled selector with jq:

```bash
bash <plugin-root>/scripts/select-native-tier.sh --request <request-file>
```

Provide exactly one JSON object with `policy`, `operation` (`assign` or `escalate`),
`role` (`implementer` or `judge`), `assignment_source`, `available_pairs`
objects with model/effort, `attempted_ranks`, `attempted_reserves` (effort names),
`split_consumed`, and `review_rounds`. Rubric requests require
`axes: {files,spec,coupling,risk}`. The selector enforces Rule S and calculates
the score; an optional `score` must be an integer 0–9 equal to that calculation.
The result includes the calculated score even when capability filtering promotes
the returned rank. Missing metadata is an error, not permission to inherit defaults.

This complete example dispatches Astra medium when that is the allowed advertised pair:

```json
{
  "policy": "codex-v5",
  "operation": "assign",
  "role": "implementer",
  "assignment_source": "rubric",
  "axes": {"files": 1, "spec": 1, "coupling": 1, "risk": 2},
  "available_pairs": [{"model": "gpt-6.2-astra", "effort": "medium"}],
  "attempted_ranks": [],
  "attempted_reserves": [],
  "split_consumed": false,
  "review_rounds": 0
}
```

Human requests use `assignment_source: human` and an explicit
`pinned_pair: {model,effort}`. Axes and score are not used for human selection;
preserve their evaluation in the plan. Human approval can override Rule S or
choose reserve directly, but cannot bypass capability filtering or the review cap.
An unavailable pin or any proposed escalation returns `approval` before substitution.

Initial `assign` requests must have empty attempt histories. Rubric `escalate`
requires prior execution attempts. Execution ranks must be unique and increasing;
reserve efforts follow max then ultra, with skipped unavailable efforts allowed.
Rubric reserve history requires an implementer whose split budget is consumed.
Transport retries reuse the prior dispatch directly; they are not fresh assignment
or capability escalation requests, and do not append duplicate ranks.

Obey the returned action: dispatch the exact pair, obtain approval, split once,
or stop blocked. Invalid requests exit 2 without a decision. Announce promotions
and record every attempt after selection and before launching the agent.

Execution advances monotonically through available higher ranks. After the one
split, reset execution rank history for the new child task while preserving its
parent history and consumed split budget. If that child exhausts execution,
reserve proceeds through Astra max, then ultra, then blocked; skip unavailable
pairs. Once reserve has begun, it takes precedence over newly available execution
tiers. Ultra exhaustion is terminal; neither execution tiers nor max can restart.
Transport retries reuse their exact recorded pair and do not reset rank history,
split budget, or the five-round cap.

An ultra implementer may run subagents in parallel inside its own task: that is
this plugin's policy, not a property of the ultra effort level, so the brief
says so explicitly. The task's approved write set, the before/after snapshot
and the review still apply to the task as a whole. Only implementers reach the
reserve, so the no-delegation instruction for judges is unaffected.

## Dispatch and review

Use the active native dispatch schema with an isolated context and explicit
model and reasoning effort. Never assume full-history forks accept overrides.
Include all of the following directly in each child's task message:

- Its implementer or judge role and the applicable role instructions.
- Task brief, approved files, repository instructions, and relevant criteria.
- The verification-before-completion instructions and required evidence.
- Its exact model/effort and the expected report format.
- For judges: no further delegation. Select the report contract from the restriction mode below and replace any conflicting file-write or short-reply instructions in the role template before dispatch. With an enforced report-file exception, the judge writes that file and returns its path; with read-only access or instruction-only restrictions, it writes nothing and returns the full report as text.

Claude agent frontmatter does not supply native restrictions or skill context.
Use enforced read-only restrictions when available. Allow only the designated
report file if the host can scope that write; otherwise the judge returns the
report as text and the controller writes it after verification.

When the host cannot enforce read-only access, disclose that restrictions are
instruction-only. The judge writes **no files**, including its report: it returns
the full report in its reply. Allow read-only file inspection commands, not tests
or other commands that can write. Ensure no concurrent writers (Acceptance QA
waits for review), and capture the checkout and protected workflow state before
dispatch:

```bash
source <plugin-root>/scripts/lib/task-state.sh
dr_review_snapshot <worktree> <snapshot-outside-protected-roots> <state-root> <docs-root> <progress-root> <handoff-root>
# Dispatch the read-only judge and receive its report as text.
dr_task_assert_snapshot <snapshot-outside-protected-roots>
# Only after a successful comparison, save the returned report.
```

Use a writable scratch directory outside the checkout and all protected roots.
The snapshot helper creates comparison files
beside the baseline, so a checkout-local `TMPDIR` does not affect the check.
If no suitable scratch directory is writable, use enforced read-only review or
report the missing capability before dispatch.

Resolve the protected directories from `dagents-path` and the active plan's
configured stores. Include external mirrored documents/progress/handoffs as well
as local ignored state; keep the snapshot outside all those roots. Missing roots
may be supplied so their creation is detected. A configured root may resolve through a symlink; changes to that resolution are
detected. Nested symlinks within protected state are refused: use enforced
read-only review for those layouts. Every file in the supplied roots
is protected, including other reports and ledgers; there are no report-output
exceptions. The ordinary `dr_snapshot` is for task recovery and omits ignored
files: it is insufficient for this review fallback.

Any HEAD, index, tracked-file, nonignored untracked-file, or protected-state
change invalidates the review. Preserve changes for inspection. Unrelated ignored
build/cache directories are not covered. These checks detect drift, not authorship.
If user/task policy requires enforced isolation, stop when the client cannot
provide it; instruction-only review is unavailable.

Resume the recorded implementer for fix rounds when supported, using the same
pair and task state. If resume is unsupported, report the lost context and use
a fresh isolated implementer with the complete fix package under the recorded
assignment; do not silently inherit the controller's model.

Judges start at rank 8 (Astra high) or above.
For rubric routing, evaluate the bounded review brief itself. An
implementer task with spec=3 must first receive approach work; do not submit its
unresolved implementation axes as a judge assignment or invent passing axes.
Every review uses a separate agent context with the full review package, never the implementer's
conversation. Preserve existing criteria scoring, advisor approach
selection, three independent evaluations for raw risk 3, and the five-round
review cap. Raw risk stays 0–3; its doubled score contribution is not a new risk
category. Ten execution tiers do not grant ten review rounds.
For native final branch review use independent native reviewer contexts; do not
invoke a Codex CLI round. Independence here does not guarantee cross-provider
review. Record the restriction mode and this limitation in the ledger.

The process roles take native seats too. The architecture critic and every review lens are native judges at rank 8 (Astra high) or above, with no
file writes beyond their report files. Acceptance QA is a native implementer at `gpt-6.2-sol / high`
(the `impl-sonnet-high` row), dispatched with
[acceptance-qa.md](acceptance-qa.md). `scripts/lens-route` exits 2 on a
`Host: codex` plan, as `review-route` does, so pick the lenses by hand. For
a risk-3 task review they are the ids on the task's `**Lenses:**` line,
uncapped. For the final review, read each `criteria/lenses/*.md` `Applies:`
line against the branch diff and run the matching lenses in priority order
(security, ui-ux, silent-failures, test-quality, the `lang-*` lenses
alphabetically, type-design, docs-comments), at most `lensCap` of them
(`scripts/dagents-config get lensCap`; `0` runs none), and name the rest as
skipped in the report. Ledger each lens you skip as
`final review lens-skipped <id> reason=cap`; with `lensCap` 0, write
`final review lenses off` instead of skipped lines. Then write the lines
final-review.md's Retained lines names. An `Applies: ui-paths` clause
matches a changed file that `scripts/ui-proof paths` lists, and only when the project has a UI
profile (`<docs>/ui-ux/profile.md`) or the plan's spec has a
`## UI/UX contract`.

## Claude plans

Claude plans carry no Host or Routing policy line: `scripts/plan-lint` reads a
plan without `Host: codex` as a Claude plan. Native-to-Claude conversion uses the explicit
preview/approval process above: preserve raw axes and previous assignments, and
explicitly recalculate Claude's unweighted total for its own policy.

## Other native review entry points

Standalone code review, milestone audits, documentation distillation and test
simplification use this same native judge protocol. On Codex, do not run
`seat-floor` to obtain a Claude role or pass `subagent_type`. Choose an advertised
native judge at rank 8 or above, supply an isolated context and explicit model
and effort, and include that skill's criteria and role brief in the task message.
Read-only file commands replace Claude-specific Read/Grep tools and no-shell
wording; test execution remains the controller's responsibility. Apply the
restriction and report-handling rules above to every such judge.
