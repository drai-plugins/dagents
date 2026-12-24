## Auto run

When `scripts/auto-run status` exits 0, this plan is written unattended
([auto-run.md](../../../reference/auto-run.md)). Run `scripts/auto-run phase plan`
first. Then nothing in this skill waits on your human partner:

- **The execution strategy:** take the spec's `**Execution strategy:**` line;
  with none, write `sequential` unless the Execution line is `subagent`, where
  the `executionStrategy` setting decides as Parallel waves says (`sequential`
  when it is `ask`). In place, write `sequential` whatever the spec says when `scripts/auto-run status` prints `isolation in-place`:
  a wave's checkout must be clean, and the carried paths never are.
- **An approach or planning choice** you would ask about goes to
  the seat `scripts/seat-floor --kind ruling dagents:judge-opus` names first, then the ladder in auto-run.md §Rulings.
  dagents:selecting-approaches runs as usual otherwise.
- **The executor offer:** tick only what a constraint ticks without asking;
  start no timed question. In place, tick nothing when `scripts/auto-run status` prints `isolation in-place`.
- **A `handoff` budget line, or the cockpit's note:** finish the step in
  hand, the plan draft or the review round through its saved file, then hand
  off as auto-run.md §Clears says. Before `attach` that is dagents:handoff's
  draft handoff, whose draft is the plan file once one is saved and the spec
  before that, then `scripts/auto-run clear`; after `attach` the switch below
  follows at once and answers the line.
- **At the review cap,** a Critical finding or a score of 8 or below goes on
  the pending list, and the Fable batch rules on it with the rest.
- **Once the plan is reviewed:**
  `scripts/auto-run attach --plan PLAN_FILE`,
  the Fable batch when `scripts/auto-run decision list` prints anything, then
  the switch instead of Execution Handoff: when the spec's `## Decisions`
  holds a `Finish: <action>` line, `scripts/finish-choice set <action> --plan
  PLAN_FILE`; dagents:handoff steps 0-3 only; `scripts/next-step --notes <notes>
  PLAN_FILE`
  (on exit 5, wait for or stop what `scripts/in-flight` lists and run it
  again, as auto-run.md §The switch step 3 says);
  then `scripts/auto-run switch` and end the turn with `Auto run: switching`
  as its last line, as auto-run.md §The switch says.
- **One plan.** An auto run writes one plan for the whole spec and amends it
  in place through the ruling seat's AMEND path (`scripts/plan-amend`); it
  never writes a follow-up plan or a second plan version.
