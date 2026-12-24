#!/usr/bin/env bash
# A plan never starts on the default branch by itself: task-step start refuses
# there and names the command that makes the plan's branch, which also writes
# down the branch it came from. A flag records the owner's word for it.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../plugins/dagents/scripts"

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
export GIT_CONFIG_NOSYSTEM=1 TZ=UTC
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
unset CLAUDE_CODE_SESSION_ID

PLAN=docs/dagents/plans/2026-12-01-demo.md
LEDGER=.dagents/sdd/2026-12-01-demo/progress.md
repo() { # repo NAME BRANCH: a repository on BRANCH with a two-task plan; enters it
  git init -q -b "$2" "$TMP/$1"
  cd "$TMP/$1" || exit 1
  mkdir -p docs/dagents/plans
  printf '# Demo Implementation Plan\n\n### Task 1: One\n\nBody.\n\n### Task 2: Two\n\nBody.\n' > "$PLAN"
  git add -A && git commit -qm plan
}
start() { out=$(bash "$SCRIPTS/task-step" start "$PLAN" "$@" 2>&1); rc=$?; }
command_in() { sed -n 's/^.*run `\([^`]*\)`.*$/\1/p' <<<"$out"; }

repo primary main
printf 'mine\n' > mine.txt
start 1
check "on the default branch start exits 4 and writes no brief" "$rc:$(find .dagents -name 'task-1*' 2>/dev/null | wc -l | tr -d ' ')" "4:0"
has "the refusal names the branch" "$out" "main is the default branch"
has "the refusal names the command" "$out" 'run `git switch -c plan/demo --track main`'
bash -c "$(command_in)" >/dev/null 2>&1
start 1
check "after that command start passes, uncommitted files kept" "$rc:$(git branch --show-current):$(cat mine.txt)" "0:plan/demo:mine"
check "the branch it came from is written down" "$(git rev-parse --abbrev-ref '@{upstream}')" "main"
git switch -q main
start 1
has "a branch that is there already is switched to" "$out" 'run `git switch plan/demo`'

repo word main
start 1 --inline --on-default-branch
check "the owner's word lets start through" "$rc:$(git branch --show-current)" "0:main"
check "and the ledger records it" "$(grep -c '^Ruling: work on the default branch main' "$LEDGER")" "1"
start 2 --inline
check "the next task needs no flag" "$rc:$(grep -c 'default branch' "$LEDGER")" "0:1"

repo trunk trunk
start 1
check "a branch that git does not know as the default passes" "$rc" "0"
git clone -q "$TMP/trunk" "$TMP/clone" && cd "$TMP/clone" || exit 1
start 1
has "the remote's default branch counts, whatever its name" "$rc $out" "4 task-step: trunk is the default branch"
git switch -q --detach
start 1
check "a detached HEAD passes" "$rc" "0"

cd "$TMP/primary" && git switch -q -c other && git worktree add -q ../linked main && cd ../linked || exit 1
start 1
has "a linked worktree gets the command that returns it later" "$out" "scripts/plan-worktree cut plan/demo-2 --plan $PLAN"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
