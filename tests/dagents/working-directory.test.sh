#!/usr/bin/env bash
# Scripts find the repository from the working directory. A plan in another
# repository or worktree is refused before anything is written, so one plan's
# ledger, briefs and amendments never split across two checkouts.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
S="$HERE/../../plugins/dagents/scripts"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_PROJECT_DIR CLAUDE_CODE_SESSION_ID AR_SESSION
export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid

mkrepo() { # mkrepo <dir> — a repository with a committed one-task plan at docs/plan.md
  git init -q "$1"
  mkdir -p "$1/docs"
  printf '# Plan\n\n**Execution:** inline — `claude --model sonnet --effort low` — x\n\n## Task index\n\n1. Only\n\n### Task 1: Only\n\nBody.\n' > "$1/docs/plan.md"
  git -C "$1" add -A && git -C "$1" commit -qm plan
}
run() { # run <dir> <script> <args...>; sets out, err and status
  out=$(cd "$1" && bash "$S/$2" "${@:3}" 2>"$TMP/err"); status=$?
  err=$(cat "$TMP/err")
}
state() { # state <dir> — yes when a .dagents directory exists there
  if [ -d "$1/.dagents" ]; then echo yes; else echo no; fi
}

X="$TMP/x" Y="$TMP/y"
mkrepo "$X"
mkrepo "$Y"
XTOP=$(git -C "$X" rev-parse --show-toplevel)
YTOP=$(git -C "$Y" rev-parse --show-toplevel)
WANT="is in $XTOP, but the working directory is in $YTOP; run from inside the plan's worktree"

# --- a plan in another repository ---
run "$Y" sdd-workspace "$X/docs/plan.md"
check "sdd-workspace: another repository exits 2" "$status" "2"
check "sdd-workspace: names both top levels" "$err" "sdd-workspace: $X/docs/plan.md $WANT"
run "$Y" review-package "$X/docs/plan.md" HEAD HEAD
check "review-package: another repository exits 2" "$status" "2"
check "review-package: names both top levels" "$err" "review-package: $X/docs/plan.md $WANT"
run "$Y" task-brief "$X/docs/plan.md" 1
check "task-brief: inherits the refusal from sdd-workspace" "$status" "2"
run "$Y" next-step "$X/docs/plan.md"
check "next-step: another repository exits 2" "$status" "2"
has "next-step: names both top levels on stdout" "$out" "next-step: $X/docs/plan.md $WANT"
check "no state in the plan's repository" "$(state "$X")" "no"
check "no state in the working directory's repository" "$(state "$Y")" "no"

# --- a plan outside any repository, and a working directory outside one ---
printf '# Loose\n' > "$TMP/loose.md"
run "$X" sdd-workspace "$TMP/loose.md"
check "a plan outside any repository exits 2" "$status" "2"
check "a plan outside any repository is named" "$err" \
  "sdd-workspace: $TMP/loose.md is in no git repository, but the working directory is in $XTOP; run from inside the plan's worktree"
run "$TMP" sdd-workspace "$X/docs/plan.md"
check "a working directory outside any repository exits 2" "$status" "2"
check "a working directory outside any repository is named" "$err" "sdd-workspace: not inside a git repository"

# --- a linked worktree given its primary checkout's plan path ---
WT="$TMP/wt"
git -C "$X" worktree add -q -b wt "$WT"
WTTOP=$(git -C "$WT" rev-parse --show-toplevel)
run "$WT" sdd-workspace "$X/docs/plan.md"
check "worktree: the primary checkout's plan exits 2" "$status" "2"
check "worktree: names both top levels" "$err" \
  "sdd-workspace: $X/docs/plan.md is in $XTOP, but the working directory is in $WTTOP; run from inside the plan's worktree"
check "worktree: no state in the worktree" "$(state "$WT")" "no"
check "worktree: no state in the primary checkout" "$(state "$X")" "no"
run "$WT" sdd-workspace docs/plan.md
check "worktree: its own plan passes" "$status" "0"
has "worktree: the workspace is in the worktree" "$out" "/wt/.dagents/sdd/plan"
git -C "$X" worktree remove --force "$WT" >/dev/null 2>&1

# --- the same repository keeps working ---
run "$X" sdd-workspace docs/plan.md
check "same repository: sdd-workspace exits 0" "$status" "0"
run "$X/docs" sdd-workspace plan.md
check "a relative plan resolves against the working directory" "$status" "0"
run "$X" sdd-workspace "$X/docs/plan.md"
check "same repository: an absolute plan path passes" "$status" "0"
git -C "$X" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m next
run "$X" review-package docs/plan.md HEAD~1 HEAD
check "same repository: review-package exits 0" "$status" "0"
run "$X" next-step docs/plan.md
check "same repository: next-step exits 0" "$status" "0"

# --- a path with a space and a non-ASCII character ---
# The repository and the plan's directory hold both, and the plan goes through
# every script a run takes it through, from lint to the next-step block.
U="$TMP/r3 é x" UP="docs/a b/ñ/plan.md"
git init -q "$U"
mkdir -p "$U/docs/a b/ñ" "$U/docs/dagents/registers"
printf '# Spec\n' > "$U/docs/a b/ñ/spec.md"
printf '# Plan\n\n**Goal:** Demo.\n\n**Spec:** `docs/a b/ñ/spec.md`\n\n**Execution:** inline — `claude --model sonnet --effort low` — x\n\n## Global Constraints\n\n- Bash only.\n\n## Contracts\n\nNone\n\n## Assumptions (evidence)\n\n- None.\n\n## Task index\n\n1. Only\n\n### Task 1: Only\n\n**Files:**\n- Create: `a.sh`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\nPrint `hello NAME`.\n' > "$U/$UP"
printf '# R\n\n**Source:** s\n**Covers:** `docs/a b/ñ/spec.md`\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n| 1 | Spaced item | - | - | open | - |\n' > "$U/docs/dagents/registers/spaced.md"
git -C "$U" add -A && git -C "$U" commit -qm plan
run "$U" plan-lint "$UP" --no-probe
check "spaced path: plan-lint finds the spec" "$(grep '^ERROR' <<<"$out")" ""
printf '## A? — Task 1\nReason: r\nCost if wrong: c\n### Old\n````text\nPrint `hello NAME`.\n````\n### New\n````text\nPrint `hello, NAME`.\n````\n' > "$TMP/spaced-block.md"
run "$U" plan-amend "$UP" "$TMP/spaced-block.md"
check "spaced path: plan-amend applies" "$out" "amended: A1 Task 1"
run "$U" review-route "$UP" --task 1
has "spaced path: review-route routes the task" "$out" "review-seat task=1 primary="
run "$U" task-brief "$UP" 1 "$TMP/spaced-brief.md"
check "spaced path: task-brief exits 0" "$status" "0"
check "spaced path: the brief carries the amendment" "$(grep -c 'hello, NAME' "$TMP/spaced-brief.md")" "1"
run "$U" plan-revise "$UP"
has "spaced path: plan-revise reads the unit" "$out" "unit 1  score=1"
run "$U" plan-revise --survey "docs/a b/ñ"
has "spaced path: the survey lists the plan" "$out" "plan  plan.md  tasks=1"
run "$U" next-step "$UP"
has "spaced path: next-step names the plan" "$out" "Plan \`$UP\`: 0 of 1 tasks complete"
run "$U" next-step --complete "$UP"
has "spaced path: next-step reads the register its spec covers" "$out" "Register rows still open (1)"

P="$HERE/../../plugins/dagents"
check "the compaction snapshot names the contract" \
  "$(grep -cF 'plugin-root path, with the working directory inside the project;' "$P/scripts/lib/snapshot.sh")" "1"

# A script that execs a sibling depends on the executable bit, which a Windows
# checkout cannot carry: core.filemode is false there, so a new script lands as
# mode 100644 and only Linux rejects it, with exit 126.
check "no script execs a sibling instead of running it with bash" \
  "$(grep -rnE '(^|\$\(|&& |\|\| |; )"\$(HERE/|\(cd )' "$P/scripts" 2>/dev/null)" ""

# --- a plan in the docs root: found by name, accepted as this project's ---
SH="$TMP/stores-home"; mkdir -p "$SH"
SR="$TMP/stores-repo"
git init -q "$SR"
git -C "$SR" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m init
STOP=$(git -C "$SR" rev-parse --show-toplevel)
M="$STOP/docs"
mkdir -p "$M/dagents/plans"
printf '# Docs plan\n\n### Task 1: One\n' > "$M/dagents/plans/mp.md"
check "sdd-workspace: a docs plan by name gets its workspace" \
  "$(cd "$SR" && HOME=$SH bash "$P/scripts/sdd-workspace" docs/dagents/plans/mp.md)" "$STOP/.dagents/sdd/mp"
check "sdd-workspace: a docs plan by path" \
  "$(cd "$SR" && HOME=$SH bash "$P/scripts/sdd-workspace" "$M/dagents/plans/mp.md")" "$STOP/.dagents/sdd/mp"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
