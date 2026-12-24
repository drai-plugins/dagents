**Documentation:**

- Write the validated design (spec) to `<docs>/specs/YYYY-MM-DD-<topic>-design.md`
  - (User preferences for spec location override this default)
- Every architectural spec carries a `**Depth:**` line directly below its
  `**Execution strategy:**` line: `**Depth:** <light|standard|full> — <reason ids>`,
  the `depth=` and `reason=` that `scripts/depth-route --spec-triggers`
  printed for the Process line's triggers, or `**Depth:** <d> — owner` when
  your human partner set it. `## Decisions` sits below it. A spec without the
  line routes at `full`.
- Every spec has an `## Acceptance` section holding the statements settled in
  Drafting acceptance, one per line in the form
  `A<n>. [<test|demo>[, neg], <high|confirmed>] <statement>`. Cover the main
  path, the errors and edge cases, and at least one thing that must not happen
  (`neg`). State observable behaviour, not the implementation, and give a word
  like "fast" its number. When a register covers the spec, a row's Acceptance
  cell can cite these numbers.
- Every spec has a `## Riskiest assumption` section: the one assumption that,
  if wrong, sinks the design, with its evidence (a command and the date it ran,
  a `file:line`, or a documentation URL). Without evidence, find out before the
  plan, as cheaply as correctness allows, and record what you found. When only
  code the plan builds can tell, write
  `unverified — the plan's first task verifies it`, so a wrong design fails
  before the rest is built on it.
- Use elements-of-style:writing-clearly-and-concisely skill if available
- Commit the design document to git.
  The commit names its paths and stages and commits them in one command,
  under the finish lock, in a Bash call whose `timeout` is 600000:
  `bash <plugin-root>/scripts/finish-lock with --wait 540 -- bash -c 'git add -- <paths> && git commit -m "<message>" -- <paths>'`.
  The `git commit` and its message stay in the text of the Bash call, where
  the attribution guard reads them; the message holds no backtick, `$`, `"` or `\`, which the inner shell would expand, and an apostrophe in it is written
  `'\''` inside the single-quoted script, never moved to a `-F` file. In a
  linked worktree `with` runs it at once. On exit 4 repeat the call until
  `DAGENTS_FINISH_WAIT` seconds (default 3600) have passed since the first;
  after that commit without the lock only while the primary's HEAD is on the
  branch the commit goes to (a run's `base`), an auto run recording
  `bash <plugin-root>/scripts/auto-run ruling add "commit: did not wait further for the finish lock"`;
  otherwise an auto run stops with
  `--reason "the primary is on <branch>, held by <holder>"`. Attended, say
  what holds the lock at the first exit 4, and ask at the bound.
