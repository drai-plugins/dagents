# Feature workspaces and lanes

## Feature workspace

A feature workspace is one linked worktree that a programme (a roadmap or an
epic register) owns for its whole life. Every plan of the programme branches,
executes, hands off and finishes inside it, and merges into the workspace
branch rather than into main. `scripts/workspace create` makes one;
`scripts/workspace status` exits 0 inside a workspace or a lane, and that exit
is what setup, dagents:using-git-worktrees Step 0 and finishing test.

A new workspace or lane gets the ignored files that the project's
`.worktreeinclude` names, such as a local `.env`. `scripts/workspace remove`
refuses (exit 4) while a folder inside the workspace is a Git repository or a
worktree of its own, because its commits would go with it: move that folder
out or delete it first.

## Lane

A workspace runs one plan at a time. A lane is a second linked worktree cut
beside the workspace for one more plan of the same programme, so two plans run
in parallel without sharing a checkout. A lane holds exactly one plan and its
own session: one writer per ledger, one session per checkout.

## When routing names a lane

`scripts/next-step` never routes a plan into a busy checkout. When the
programme's workspace is busy (a plan other than the target holds its ledger,
branch or auto run there), the next step reads:

    Open a lane for `<plan>`: run `scripts/workspace lane open --plan <plan> --launch` in <workspace>.

## Opening a lane

Run in the workspace, never in the lane or the primary checkout:

    bash <plugin-root>/scripts/workspace lane open --plan <plan> [--launch]

It cuts the lane (or reuses one whose owner is gone), writes the lane's
handoff with next-step, and prints `lane`, `branch` and `handoff` lines. With
`--launch` it starts the lane's session in tmux; without tmux on PATH it exits
5, and you start the session by hand from the handoff's launch block. It exits
4 when the plan is not committed on the workspace branch, when the plan already
has a live owner, or when background work is still running.

## Splitting work across lanes

Parallel plans should split on file boundaries: two lanes that edit the same
files meet as merge conflicts at finishing. Keep each plan's files its own,
and put shared groundwork in an earlier plan that merges into the workspace
first.

## Finishing a lane

A lane finishes through dagents:finishing-a-development-branch, section "In a
feature workspace or lane": off the workspace branch, Option 1 runs
`scripts/workspace merge --plan <plan>` in the workspace, which merges the
lane's branch into the workspace branch. Exit 6 means the workspace or another
lane is busy: the merge is refused and the lane is kept, so finish again once
it is idle. `scripts/workspace list` shows every lane with its plan, owner and
ledger.
