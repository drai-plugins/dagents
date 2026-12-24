---
name: using-git-worktrees
description: Use when starting feature work that needs isolation from current workspace or before executing implementation plans - ensures an isolated workspace exists, made from the commit the work stands on
---

# Using Git Worktrees

## Overview

Ensure work happens in an isolated workspace: a worktree made with git from the commit the work stands on, entered with your platform's own tool.

**Core principle:** Detect existing isolation first. Then make the worktree from a named commit. Never fight the harness.

**Announce at start:** "I'm using the using-git-worktrees skill to set up an isolated workspace."

## Step 0: Detect Existing Isolation

**Before creating anything, check if you are already in an isolated workspace.**

**In a feature workspace or lane** (`bash <plugin-root>/scripts/workspace status` exits 0): create no worktree and ask no worktree question, whatever the `worktree` setting, a plan line or a handoff note says; the workspace is the isolation, and an auto run there is `in-place`.
In the workspace, a plan gets its own branch with `bash <plugin-root>/scripts/plan-worktree cut plan/<plan slug> --plan PLAN_FILE` (`auto/<plan slug>` in an auto run, through the auto-run bullets below), the slug being the plan filename without `.md` and its `YYYY-MM-DD-` prefix; in a lane, work on the lane's branch; cut nothing. Then go to Step 2.

**A plan of a workspace's programme, met elsewhere:** when `bash <plugin-root>/scripts/workspace find --plan PLAN_FILE` exits 0 outside that workspace and its lanes, stop and name the workspace it prints: the plan runs there (`task-step start`, `handoff claim` and `auto-run start` refuse here). In an auto run, run `scripts/auto-run stop --reason "PLAN_FILE belongs to the feature workspace <top>"` and end as auto-run.md §Stopping says.

Otherwise:

```bash
bash <plugin-root>/scripts/plan-worktree check
```

**Exit 4** (`linked worktree <path> on <branch>`, or `on detached <sha7>`): you are already in a linked worktree. Skip to Step 2 (Project Setup). Do NOT create another worktree: inside a linked worktree no plan line, handoff note or project rule creates another, and a rule that gives each project its own worktree is met by the one the session is in. A run that needs its own branch here runs `bash <plugin-root>/scripts/plan-worktree cut <branch> --plan PLAN_FILE` (no `--plan` for work without a plan) when the worktree is on the base or detached, so finishing returns the worktree to where it was; a worktree that already has a record (`plan-worktree owned` exits 0) uses `git switch -c <branch>`. On another branch, work on that branch, with no record.

Report with branch state:
- On a branch: "Already in isolated workspace at `<path>` on branch `<name>`."
- Detached HEAD: "Already in isolated workspace at `<path>` (detached HEAD, externally managed). Branch creation needed at finish time."

**Exit 0:** you are in a normal repo checkout (a submodule counts as one).

**In an auto run** (`scripts/auto-run status` exits 0, [auto-run.md](../../reference/auto-run.md)), read the auto-run state (`scripts/auto-run status`), not the `worktree` setting, and do it before the linked-worktree check above, in any checkout: the run's `isolation` was settled when it started, and it never commits to its base branch.

- When the status names `branch <name>`, switch to that branch if HEAD is elsewhere (`git switch <name>`), then go to Step 2.
- With no branch recorded, when HEAD is the run's base (the status's `base`) or detached, and the run is `isolation in-place` or this is a linked worktree under either isolation: run `git switch -c auto/<plan slug>`, the slug being the plan filename without `.md` and its `YYYY-MM-DD-` prefix, suffixed `-2`, `-3`, … until `git show-ref --verify --quiet refs/heads/<name>` fails. In a linked worktree with no record, that call is `bash <plugin-root>/scripts/plan-worktree cut <name> --plan PLAN_FILE`, and each rollback below that runs `git checkout -` and `git branch -d <name>` runs `bash <plugin-root>/scripts/plan-worktree close . --branch <name> --base <the status's base> --discard` in their place, which also drops the record. Unstaged and untracked changes come along. Then run `scripts/auto-run setup-branch <name>`, which records the branch and every uncommitted path as carried: the run never commits those. When it refuses with `staged changes in this checkout: <paths>`, run `git checkout -` and `git branch -d <name>`, so HEAD is back where it was, then `scripts/auto-run stop --reason "staged changes in this checkout: <paths>"` and end as auto-run.md §Stopping says. Exit 4 `the run's branch is already recorded: <b>`: go to the first bullet (switch to `<b>`), then run `git branch -d <name>`. Exit 4 `<name> is the run's base branch`: run `git checkout -` and `git branch -d <name>`, then `scripts/auto-run stop --reason "<the refusal text>"` and end as auto-run.md §Stopping says. Exit 4 `HEAD is not on <name>` means the switch did not happen, so HEAD has not moved: run `scripts/auto-run stop --reason "<the refusal text>"` alone and end as auto-run.md §Stopping says. Then go to Step 2.
- With no branch recorded and HEAD on a branch other than the run's base: under `isolation worktree` in a linked worktree, that branch is the run's own (Step 1 created it, and the run's branch guard accepts it), so go to Step 2. Otherwise run `scripts/auto-run stop --reason "HEAD is on <branch>, not the run's base, and the run has no branch"` and end as auto-run.md §Stopping says.
- Under `isolation worktree` in the primary checkout, create the worktree without asking (Step 1).

Outside an auto run:

Has the user already indicated their worktree preference in your instructions? If not, the `worktree` setting decides (read it from the session-start line `dagents settings in force (…)`, or run `scripts/dagents-config workflow` when no such line is in context): `worktree=always` creates the worktree without asking, `worktree=never` works in place and skips to Step 2, and `ask`, the default and the value when the line does not name the key, asks for consent before creating a worktree:

> "Should Claude set up an isolated worktree? It protects your current branch from changes."

Honor any existing declared preference without asking. If the user declines consent, work in place and skip to Step 2. In place, a plan still gets its own branch: on the default branch run `git switch -c plan/<plan slug> --track <default branch>` before the first edit, without asking.

## Step 1: Create Isolated Workspace

**Make it with git (Step 1b), then enter it** with your platform's tool when it takes a path (`EnterWorktree` with `path`), so the session's folder is the worktree. A platform's tool that creates one by itself may start from the remote's default branch (`EnterWorktree` does unless the `worktree.baseRef` setting is `head`), where a commit that is not pushed, such as the plan's, is missing.

**Right after a worktree is created**, by git or by a native tool, run `bash <plugin-root>/scripts/plan-worktree mark --plan PLAN_FILE` inside it (`mark` alone for work without a plan). Finishing removes only a worktree with that record. `mark` also copies in the ignored files that the project's `.worktreeinclude` names, and exits 5 when the worktree lacks the plan's last commit: do what its line says, then mark again.

### 1a. A native tool creates it

Only when the project has a `WorktreeCreate` hook, or git cannot make one here. Use the tool, run `mark` as above, and skip to Step 2.

For a worktree run started in the primary (an auto run under `isolation worktree`), create it under the finish lock: `bash <plugin-root>/scripts/finish-lock take --wait 540` in a Bash call whose `timeout` is 600000, then the native tool, then `bash <plugin-root>/scripts/finish-lock release`, whether the tool succeeded or not. The wait and its bound are the commit's in Step 1b: on exit 4 repeat the take until `DAGENTS_FINISH_WAIT` seconds (default 3600) have passed since the first, then stop the run with `--reason "the primary is on <branch>, held by <holder>"`.

### 1b. Git creates it

#### Directory Selection

Follow this priority order. Explicit user preference always beats observed filesystem state.

1. **Check your instructions for a declared worktree directory preference.** If the user has already specified one, use it without asking.

2. **Check for an existing project-local worktree directory:**
   ```bash
   ls -d .worktrees 2>/dev/null     # Preferred (hidden)
   ls -d worktrees 2>/dev/null      # Alternative
   ```
   If found, use it. If both exist, `.worktrees` wins.

3. **If there is no other guidance available**, default to `.worktrees/` at the project root.

#### Safety Verification (project-local directories only)

**MUST verify the chosen directory is ignored before creating worktree** —
the one `$LOCATION` names, not any of the candidates. The trailing slash lets
a directory pattern such as `.worktrees/` match before the directory exists:

```bash
git check-ignore -q "$LOCATION/" 2>/dev/null
```

**If NOT ignored:** Add to .gitignore, commit the change, then proceed. The
commit names its path and stages and commits it in one command, under the
finish lock, in a Bash call whose `timeout` is 600000:
`bash <plugin-root>/scripts/finish-lock with --wait 540 -- bash -c 'git add -- .gitignore && git commit -m "<message>" -- .gitignore'`.
The `git commit` and its message stay in the text of the Bash call, where the
attribution guard reads them; the message holds no backtick, `$`, `"` or `\`, which the inner shell would expand, and an apostrophe in it is written `'\''`
inside the single-quoted script, never moved to a `-F` file. In a linked
worktree `with` runs it at once. On exit 4 repeat the call until
`DAGENTS_FINISH_WAIT` seconds (default 3600) have passed since the first;
after that commit without the lock only while the primary's HEAD is on the
branch the commit goes to (a run's `base`), an auto run recording
`bash <plugin-root>/scripts/auto-run ruling add "commit: did not wait further for the finish lock"`;
otherwise an auto run stops with
`--reason "the primary is on <branch>, held by <holder>"`. Attended, say what
holds the lock at the first exit 4, and ask at the bound.

**Why critical:** Prevents accidentally committing worktree contents to repository.

#### Create the Worktree

```bash
# Determine path based on chosen location
worktree_path="$LOCATION/$BRANCH_NAME"

# HEAD, or the commit the work stands on: always named, never left to a default
git worktree add "$worktree_path" -b "$BRANCH_NAME" HEAD
cd "$worktree_path"
```

Right after the worktree is created, run
`bash <plugin-root>/scripts/plan-worktree mark --plan PLAN_FILE` inside it
(`mark` alone for work without a plan). When a native tool exists, enter the
worktree with that tool's `path` rather than `cd`.

For a worktree run started in the primary (an auto run under
`isolation worktree`), name the start point and create the worktree under
the finish lock, so it never starts from a branch a finish has switched the
primary to, in a Bash call whose `timeout` is 600000:

```bash
bash <plugin-root>/scripts/finish-lock with --wait 540 -- git worktree add "$worktree_path" -b "$BRANCH_NAME" <the run's base>
```

`<the run's base>` is the `base` that `scripts/auto-run status` names, `HEAD`
when the run has none. The wait and its bound are the commit's above: on
exit 4 repeat the call until `DAGENTS_FINISH_WAIT` seconds have passed since
the first, then stop the run with
`--reason "the primary is on <branch>, held by <holder>"`.

**Sandbox fallback:** If `git worktree add` fails with a permission error (sandbox denial), tell the user the sandbox blocked worktree creation and you're working in the current directory instead. Then run setup and baseline tests in place. In an auto run under `isolation worktree`, do not work in place: run `scripts/auto-run stop --reason "the sandbox refused the execution worktree"` and end as [auto-run.md](../../reference/auto-run.md) §Stopping says.

## Step 2: Project Setup

A plan's `**Worktree setup:**` command, or the setup the repository's README,
`CLAUDE.md` or `AGENTS.md` names, wins over detection. A `**Worktree setup:**`
command that runs `git worktree add` is not run: report it as a failed setup
naming the line. Otherwise detect from
the lockfile, which names the tool the project actually uses; a manifest alone
does not:

- Node: `packageManager` in `package.json` (such as `pnpm@9.12.0`) names the
  tool and its version, and wins over the lockfile. Use the declared npm,
  pnpm, Yarn or Bun at that version, and never create a second lockfile. A
  pinned pnpm or Yarn is supplied by Corepack, so run `corepack enable` first
  (`npm install -g corepack` when the Node install lacks it).

```bash
# Node.js
pm=$(sed -n 's/.*"packageManager"[[:space:]]*:[[:space:]]*"\([a-z]*\)@.*/\1/p' package.json 2>/dev/null)
ver=$(sed -n 's/.*"packageManager"[[:space:]]*:[[:space:]]*"[a-z]*@\([^+"]*\).*/\1/p' package.json 2>/dev/null)
if [ -n "$pm" ]; then
  case "$pm" in
    pnpm|yarn) corepack enable; "$pm" install ;;
    *) if [ "$("$pm" --version 2>/dev/null)" = "$ver" ]; then "$pm" install
       elif command -v npx >/dev/null 2>&1; then npx --yes "$pm@$ver" install
       else echo "no npx to run $pm@$ver; using the installed $pm" >&2; "$pm" install; fi ;;
  esac
elif [ -f pnpm-lock.yaml ]; then pnpm install
elif [ -f yarn.lock ]; then yarn install
elif [ -f bun.lock ] || [ -f bun.lockb ]; then bun install
elif [ -f package.json ]; then npm install; fi

# Rust
if [ -f Cargo.toml ]; then cargo build; fi

# Python
if [ -f poetry.lock ]; then poetry install
elif [ -f uv.lock ]; then uv sync
elif [ -f requirements.txt ]; then pip install -r requirements.txt; fi

# Go
if [ -f go.mod ]; then go mod download; fi
```

A `pyproject.toml` with none of those files names no tool: read its
`[build-system]` and the README rather than guessing.

## Step 3: Verify Clean Baseline

Run the project's test command (`npm test`, `cargo test`, `pytest`,
`go test ./...`) in the heavy-run slot, so it waits its turn with other
checkouts' full suites and can reuse a clean pass the primary checkout
recorded at the same tree:

```bash
bash <plugin-root>/scripts/suite-run --tier heavy --from <primary checkout> -- bash -c '<command>'
```

Start it in the background, in a Bash call whose `timeout` is
(`heavyRunWait` + 3600 + 120) × 1000 ms (`scripts/dagents-config get heavyRunWait`).

**If it exits 75, 124 or 130, or 2 with a `suite-run:` line on stderr,** the
baseline did not run (75: no heavy-run slot came free within `heavyRunWait`;
124: timed out; 130: interrupted; 2: no GNU `timeout` on PATH, or not a
checkout). These are not red tests: report `baseline not run — <reason>` and
continue. In an auto run, run `scripts/auto-run ruling add "Setup: baseline not run — <reason>"`.

**If tests fail:** Report failures, ask whether to proceed or investigate. In an auto run, ask nothing: run `scripts/auto-run ruling add "Setup: baseline tests red — <failing summary>"` and continue; the final review and finishing's first step run the suite again.

**If tests pass:** Report ready.

### Report

```
Worktree ready at <full-path>
Baseline: <suite-run's summary line, e.g. "suite: pass (exit 0)"> | baseline not run — <reason>
Ready to implement <feature-name>
```

To run more than one plan of a programme at once, see
[workspaces.md](../../reference/workspaces.md) (feature workspaces and lanes).

### Work without a plan

When no plan drives this work (it goes straight from the chat to
dagents:finishing-a-development-branch), ask the finish preference now,
before the first change: what finishing should do once the work is done. See
[finish-preference.md](../../reference/finish-preference.md).
A plan's execution skill asks it itself.

## Quick Reference

| Situation | Action |
|-----------|--------|
| Already in linked worktree | Skip creation (Step 0) |
| In a submodule | Treat as normal repo (Step 0 guard) |
| No worktree yet | Git makes it from a named commit (Step 1b), then enter it |
| The project has a `WorktreeCreate` hook | The native tool makes it (Step 1a) |
| `mark` exits 5 | The plan's commit is missing: do what its line says |
| `.worktrees/` exists | Use it (verify ignored) |
| `worktrees/` exists | Use it (verify ignored) |
| Both exist | Use `.worktrees/` |
| Neither exists | Check instruction file, then default `.worktrees/` |
| Directory not ignored | Add to .gitignore + commit |
| Permission error on create | Sandbox fallback, work in place |
| Tests fail during baseline | Report failures + ask |
| No package.json/Cargo.toml | Skip dependency install |

## Common Rationalizations

| Excuse | Reality |
|--------|---------|
| "I'm obviously not in a worktree — no need to check" | Run Step 0. Harness-created isolation and submodules both fool eyeballing; the detection commands settle it. |
| "The native tool makes a worktree in one step" | It may start from the remote's default branch, without the commits you have not pushed. Name the commit, then enter the worktree with the tool. |
| "The worktree directory is surely ignored already" | Run `git check-ignore`. An unignored worktree directory commits the whole tree into the repo. |
| "Any directory name works" | Explicit instructions beat an existing project-local directory, which beats the `.worktrees/` default. |
| "The workspace is fresh — baseline tests can wait" | A dirty baseline makes every later failure ambiguous. Run the tests now; proceeding past failures is your human partner's call. |
