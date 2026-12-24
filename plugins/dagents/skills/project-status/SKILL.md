---
name: project-status
description: Use when asked what to do next, where the project stands, whether the work is done, or for a checkpoint - reports state and exactly one recommended next step, and writes nothing
---

# Project Status

**Announce at start:** "I'm using the project-status skill to report where this project stands."

One screen: where the repository stands, what is open, and the single next step.
This skill writes nothing — not a handoff, not a workspace, not a ledger;
only `scripts/repo-audit` removes finished handoffs. It
calls `scripts/next-step` only with `--print`, which writes nothing. See
[project-state.md](../../reference/project-state.md) for the files it reads.

## Steps

1. **Orient in one call.** Run `scripts/repo-audit`
   (see using-dagents §Session Budget). It gives branch and HEAD, worktrees, dirty files, plans with
   ledgers, every checkout's handoffs, and recent commits. Each piece of work
   has its own handoff: the audit recomputes this session's own (the newest
   it claimed or wrote) and lists every other with its age and claim state.
   List them all in the report as the audit prints them; the handoff you
   recommend from is the session's own.
2. **Route out if execution is live.** If a ledger has incomplete tasks and no
   task's last line is `BLOCKED`, name the plan and the task reached and route
   to dagents:resume-execution. Stop there: this skill orients a session
   with no thread to pick up, and never duplicates the resume path.
3. **Classify each plan.** A file under `<docs>/plans/` is a plan when
   it has at least one `Task N` heading outside a fenced block — what
   `plan_tasks` in `scripts/lib/plan.sh` extracts, and the test `scripts/next-step`
   applies when it fails with "no tasks".
   Do **not** use the `**Execution:**` header as the discriminator:
   `plan-lint` requires it, but plans of an older form have none, so it
   would hide most plans. Then, in order:
   - **In flight** — `<ledger dir>/progress.md` exists with incomplete tasks.
     Check it under every worktree the audit lists
     (`<worktree>/<state>/sdd/<basename minus .md>/progress.md`), because a
     ledger lives in the worktree executing it. Use `scripts/dagents-path ledger`
     or compute the path directly; never call `scripts/sdd-workspace`, which
     creates the directory.
     A plan whose tasks are all complete but which is not yet indexed as merged
     is also in flight — a review or an integration is still ahead of it.
   - **Complete** — listed in `<docs>/plans/completed.md`. That index
     answers whether the branch landed, not whether the work is finished: an
     item register answers that. A ledger showing every task complete is not a
     completion signal either — the work may be unmerged.
     Either prefix names the same document: `docs/superpowers/<rest>` in a
     ledger, a `completed.md` entry or a register cell matches `docs/dagents/<rest>`.
     A plan with a `via PR` line whose branch is unmerged is awaiting its PR:
     list it under In flight as `awaiting PR <branch>`; no rule recommends
     finishing for it.
   - **Not started** — neither, and only when `completed.md` exists. "No ledger"
     never means "never ran": dagents:finishing-a-development-branch
     deletes the workspace on integration.
4. **Match specs to plans.** A plan matches the spec its `**Spec:**` header
   names (either prefix, as step 3 says). Only a plan with no `**Spec:**` line
   falls back to the slug: a spec's slug is its filename without the leading
   `YYYY-MM-DD-` and the trailing `-design`, and such a plan matches when its
   filename without its own date prefix equals that slug; dates need not agree.
   A prefix match counts only when no other spec claims that plan exactly. A spec whose
   body decomposes a programme into sub-projects is a program design and is
   never unplanned — its plans belong to the sub-projects.
5. **Find unmerged work with no plan.** `git branch --no-merged <base>` plus the
   audit's worktrees. `<base>` is the integration branch —
   `git symbolic-ref refs/remotes/origin/HEAD`, else `main` — never a ledger's
   `base <sha7>`, which is one task's starting commit and would make both this
   check and rule 3 call every branch unmerged. Say which you used, since unlike
   finishing-a-development-branch you have no plan, conversation or upstream to
   derive it from. Inside a feature workspace or lane
   (`scripts/workspace status` exits 0), `<base>` is the workspace branch its
   `branch` line prints.
6. **Read the open constraints.** When `<docs>/distilled/constraints.md`
   exists, take the entries whose scope covers the current work.
7. **Read the item registers.** Every `<docs>/registers/*.md` the
   audit lists. Unresolved rows — `open`, `planned`, `doing`, `verify` — are
   open work whatever the plans say, and a register whose `**Covers:**` is `-`
   is a list that arrived before anything was designed, which is open work too.
   Never report work complete while a covering register has an unresolved row.
In a feature workspace, report only its programme and its lanes (`scripts/workspace list`); in the primary, list each workspace and leave its rows out of the counts.
8. **Read the roadmap.** Run `scripts/roadmap status`: it reads the
   checkout's roadmap (a roadmap workspace's programme, else
   `<docs>/roadmap.md`), and exit 2 means there is none. It is read-only. A milestone is finished only when
   it reads `closed`; never infer it from merged plans.
9. **Report** the shape below, then stop. There is no memory-store step: every
   line comes from the audit or the tree.

## Output

Seven sections, in this order, nothing else:

- **Repos** — the audit's branch, HEAD and worktree lines.
- **Milestones** — omit without a roadmap. Otherwise `roadmap status`'s lines,
  verbatim.
- **In flight** — one bullet per plan with an active ledger, tasks complete of
  total, and its last ledger line; plus each unmerged branch from step 5.
- **Not started** — one bullet per un-started plan and unplanned spec, with paths.
- **Owner-only items** — decisions and prohibitions waiting on your human
  partner, including every task whose last ledger line is `BLOCKED`.
- **Open items** — omit when no register holds an unresolved row. Otherwise per
  register, its unresolved rows as `#<id> <item> — <state>`. Rows at `verify` sit under a sub-heading reading awaiting your check:
  they are built, and only your human partner closes them.
- **Next step** — exactly one, naming the skill or command that starts it.

Unfinished work always appears. Finished work appears only when touched within
seven days: for an indexed plan that is the date on its `completed.md` line (a
merged plan's file date is when it was authored), for anything else
`git log -1 --format=%cs -- <path>`.

## The recommendation is ordered, not chosen

Two sessions on one repository must reach the same step. The first matching rule
wins, and the report names which one matched.

| # | Condition | Recommendation |
|---|---|---|
| 0 | A task's **last** ledger line is `Task N: BLOCKED` | No skill. The decision it names goes under Owner-only items |
| 1 | A ledger has incomplete tasks and no such line | dagents:resume-execution |
| 2 | Every task complete, no `Final review: clean` line | the final review, via dagents:executing-plans for `inline`, dagents:subagent-driven-development for `subagent` |
| 3 | Final review clean, branch unmerged (`git merge-base --is-ancestor <branch> <base>` exits non-zero), and `completed.md` has no line for the plan | dagents:finishing-a-development-branch |
| 4 | `completed.md` exists and a spec has no plan | dagents:writing-plans |
| 5 | `completed.md` exists and a plan is absent from it with no ledger | dagents:using-git-worktrees, then dagents:executing-plans for `inline`, dagents:subagent-driven-development for `subagent` |
| 6 | A register holds an unresolved row, or a roadmap milestone is not closed, and no rule above matched | Run `scripts/next-step --print --project` (with `--host codex` on Codex) and recommend what its `**Next:**` line names: a plan's execution skill, dagents:writing-plans, dagents:brainstorming, the milestone audit with dagents:closing-a-milestone, or the rows awaiting your check. When it reads `Nothing`, fall to rule 7 |
| 7 | A dirty tree with no plan in flight | name the files and ask whether they are live work |
| 8 | None of the above | say the project is between programmes, offer dagents:brainstorming |

`BLOCKED` outranks everything: `scripts/next-step` already treats it as terminal
and hands the decision to your human partner. Rule 0 reads each task's **last**
line, as both execution skills' recovery tables do, so a task that was blocked
and later ruled and completed no longer matches.

Rules 4 and 5 require `completed.md` to exist. Without it nothing can be shown to
have finished, and firing rule 5 would recommend re-executing merged work — skip
to rule 6 and continue from there, and say the index is absent. When several plans match one rule, take
the newest filename date and say so. When a rule matches in more than one
worktree, report each and recommend the one whose branch has the newest commit.

## Red Flags

| Thought | Reality |
|---------|---------|
| "I'll list every plan so nothing is missed" | A list of forty is a list of none. Unfinished, plus seven days. |
| "Three things look important" | Pick one by the table and say which rule matched. |
| "I know roughly where this stands" | Every line comes from the audit or the tree. Nothing from memory. |
| "Every plan in the phase merged, so the phase is done" | Only `closed` in `roadmap status` means done. Report what `roadmap open` lists. |
| "No ledger, so nobody ever ran it" | The workspace is deleted on merge. Check `completed.md` first. |
| "I should write the handoff while I'm here" | This skill writes nothing. Handoffs belong to dagents:handoff. |
