## Auto by default (`autoRun=on`)

The default on Claude Code. Only the architectural path changes: a spike or a
bounded task runs as above, and on a Codex host `on` behaves as `off`. Steps 1-4
of the checklist run as written, and no execution-strategy question is asked.
Then:

1. **Write the spec directly.** Present no design section and ask no
   acceptance question first. One spec covers the whole request: no
   sub-project decomposition, no program spec, no `**Program:**` line. A new
   product still goes to dagents:planning-a-product.
   While writing the spec, read the CI configuration as
   [ci-parity.md](../../../reference/ci-parity.md) says, so the spec review
   can tell whether a platform is uncovered.
2. **Record the decisions.** Below its `**Execution strategy:**` and
   `**Depth:**` lines the spec carries a `## Decisions` section: every
   clarifying question and approach
   choice, with your human partner's answer quoted. The critic and Fable check
   the spec against it in place of approved design sections.
3. **Acceptance in the spec.** Draft and rate the statements as Drafting
   acceptance says, but ask nothing yet: a statement rated below `high` keeps
   its `Q:` until the spec review.
4. **Reviews before the stop,** by the spec's depth. At `light`, run the spec
   self-review round and nothing else: no critic, no Fable review, no
   `## Review rulings` section. At `standard`, run it, then one
   `dagents:judge-fable` round on the spec against its `## Decisions` with the
   critic folded into it (Architecture critic), and no second round. At
   `full`, run it, then the architecture critic, then `dagents:judge-fable` on
   the spec against its `## Decisions`: one round, and a second only when
   round 1 leaves a Blocker or High finding open, checking only those
   answers. Apply what Fable rules and list each ruling as one line in a
   `## Review rulings` section of the spec.
5. **The spec review**, the one stop: one message, its questions asked with the
   multiple-choice prompt, at most four per call:
   - the spec path, `Depth: <d> — <reasons>` (the `depth=` and `reason=` of
     `scripts/depth-route --spec-triggers`, or `owner`), the `Critic: …` counts
     (at `light`, `Critic: skipped (depth light)`; for a critic `seat-floor`
     skipped and Fable did not fold in,
     `Critic: skipped (below the session's model, <family>)`) and the number of Fable
     rulings;
   - every statement rated below `high`, asked as Drafting acceptance asks it;
     a deferral runs
     `scripts/register add <register> "A<n>: <statement>" --state deferred --note "Q: <question>"`;
     with no register open, first open `<docs>/registers/<date>-<spec-slug>.md`
     as Opening an item register says, and, since the spec is already written,
     sets the new register's `**Covers:**` line to the spec's
     repository-relative path at once;
   - every item Fable left undecided, and every critic Blocker it did not
     settle, with the recommended option first;
   - when the CI configuration has an uncovered platform, ask whether to run
     CI early on the pushed branch, with the options
     `No early run (Recommended)`, `After the first wave or task` and
     `Midway through the plan`; record the answer in `## Decisions` as
     `Early CI: none` or `Early CI: <first|midway> — consented <YYYY-MM-DD>`;
     the answer is the consent for the push and the workflow dispatch, and
     an early-run answer also lets the run's final review push the branch
     for its heavy run, where `No early run` keeps every heavy command of
     the run on this machine; with every platform covered there is no
     question, and the run runs every heavy command on this machine;
   - when `scripts/dagents-config get finishAction` prints `ask` (the
     settings line never carries this script-enforced key): merge into `<current branch>`, open a pull
     request, or keep the branch, recorded as its own paragraph (no list
     marker, nothing after the value) holding one
     `Finish: <merge|pr|keep>` line in `## Decisions`; when the owner's
     instructions (the request, `CLAUDE.md`, `AGENTS.md`) already name what to
     do at the end of a plan, record that as the `Finish:` line instead of
     asking;
   - when the `worktree` setting is `ask` (read as Settings says) and this
     checkout is no feature workspace or lane (`scripts/workspace status`
     exits 0 in one, which asks no worktree question), the worktree question, in the last call, beside the approval question, with the options
     **Isolated worktree (Recommended)** and
     **Work in place on a new branch — leave this checkout alone until the run finishes**,
     recorded as the `Finish:` line is: its own paragraph holding one
     `Worktree: <worktree|in-place>` line in `## Decisions`;
   - **Approve and run unattended**, **Approve, keep the normal stops**, or
     **Changes needed**.

   At `light`, the **Approve, keep the normal stops** option adds "(depth
   light: a plan of 1-3 tasks is not a stop; execution follows in this
   session)". Your
   human partner sets the depth by hand under **Changes needed**: write
   `**Depth:** <d> — owner` in the spec. The plan checkpoint can still raise
   it, and the ratchet never replaces an owner line.

   Apply the answers to the spec. **Changes needed** gets the revision and one
   new self-review round; the critic and Fable do not run again. Then present
   this step's message again, with the questions still open, until your human
   partner picks one of the two approvals.
   `specReview=false` does not skip this stop.
6. **Start the run.** On **Approve and run unattended**, commit the spec and
   the register under the finish lock, naming their paths and staging and
   committing them in one command, in a Bash call whose `timeout` is 600000:
   `bash <plugin-root>/scripts/finish-lock with --wait 540 -- bash -c 'git add -- <spec> <register> && git commit -m "<message>" -- <spec> <register>'`.
   The message stays in the call's text, where the attribution guard reads
   it; it holds no backtick, `$`, `"` or `\`, which the inner shell would
   expand, and an apostrophe is written `'\''`, never moved to a `-F` file. In a
   linked worktree `with` runs at once. On exit 4 repeat the call until
   `DAGENTS_FINISH_WAIT` seconds (default 3600) have passed since the first;
   then commit without the lock only while the primary's HEAD is on the
   branch the commit goes to, and otherwise say what holds the lock and go
   on as **Approve, keep the normal stops** (no run has started, so there is
   no run to stop or ruling to record). Then
   run `scripts/auto-run start --spec <spec>` (add
   `--register <path>` when a register is open, and always the register
   step 5's deferrals went to). The command
   passes `--isolation <worktree|in-place>`: the `Worktree:` line's value
   under `ask`, `worktree` under `always`, `in-place` under `never` and in a
   feature workspace or lane; a preference your human partner's instructions
   name outranks the setting, except in a workspace or lane.
   Then import each
   `## Review rulings` line with
   `scripts/auto-run ruling add "Fable, spec: <line>"` (none at depth light).
   Invoke dagents:writing-plans in this session: `scripts/context-size --plan`
   does not run. On exit 2 or 4 from `start`, show the refusal as printed
   and ask: **Try the start again** (run the same `start` once more) or
   **Continue with the normal stops** (continue as **Approve, keep the
   normal stops**).
7. **Approve, keep the normal stops** commits the spec and the register the
   same way, under the finish lock (attended: say what holds the lock at the
   first exit 4 and ask at the bound), and continues at Implementation
   below, with no run.

From step 6 on, [auto-run.md](../../../reference/auto-run.md) applies.
