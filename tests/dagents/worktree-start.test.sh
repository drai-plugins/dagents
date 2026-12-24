#!/usr/bin/env bash
# A new worktree holds what the work needs: `plan-worktree mark` refuses one
# that lacks the plan's last commit, as one made from the remote's default
# branch does, and every script that makes a worktree brings the ignored files
# the project names in .worktreeinclude.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../plugins/dagents/scripts"
. "$HERE/fixtures/workspace.sh"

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

mark() { # mark DIR PLAN: sets out and rc
  out=$(cd "$1" && bash "$SCRIPTS/plan-worktree" mark --plan "$2" 2>&1); rc=$?
}
recorded() { [ -e "$1/.dagents/sdd/worktree.json" ] && echo recorded || echo none; }

# --- the plan's last commit ---
git init -q --bare -b main "$TMP/far.git"
git clone -q "$TMP/far.git" "$TMP/p" 2>/dev/null
P=$(git -C "$TMP/p" rev-parse --show-toplevel | tr -d '\r')
cd "$P" && git switch -q -c main 2>/dev/null
printf 'one\n' > a.txt && git add a.txt && git commit -qm init && git push -q -u origin main
mkdir -p docs/plans && printf '# Plan\n' > docs/plans/x.md && git add docs && git commit -qm plan
plan_sha=$(git rev-parse --short=7 HEAD)
git worktree add -q ../far -b far origin/main 2>/dev/null
mark ../far docs/plans/x.md
check "mark: a worktree without the plan's commit is refused and not recorded" "$rc:$(recorded ../far)" "5:none"
has "mark: names the commit" "$out" "does not hold $plan_sha"
has "mark: names the command that brings it" "$out" "git merge --ff-only $plan_sha"
(cd ../far && git merge -q --ff-only "$plan_sha")
mark ../far docs/plans/x.md
check "mark: passes once the commit is there" "$rc:$(recorded ../far)" "0:recorded"
git worktree add -q ../near -b near
mark ../near "$P/docs/plans/x.md"
check "mark: a worktree made from the local commit passes" "$rc" "0"

git switch -q -c away HEAD~1 && printf 'two\n' > b.txt && git add b.txt && git commit -qm two && git switch -q main
git worktree add -q ../apart away
mark ../apart docs/plans/x.md
check "mark: a worktree that has left the local branch is refused" "$rc:$(recorded ../apart)" "5:none"
has "mark: says to make it again" "$out" "make the worktree again from $plan_sha"
git worktree add -q ../late -b late
printf 'work\n' > ../late/w.txt && git -C ../late add w.txt && git -C ../late commit -qm work
printf '# Plan, later\n' > docs/plans/x.md && git commit -qam 'plan later'
mark ../late docs/plans/x.md
check "mark: a branch with work of its own and an older plan passes" "$rc:$(recorded ../late)" "0:recorded"
printf '# New\n' > docs/plans/new.md
git worktree add -q ../loose -b loose
mark ../loose docs/plans/new.md
check "mark: a plan that is not committed is no reason to refuse" "$rc" "0"

# --- the ignored files the project names ---
R="$TMP/inc"
git init -q -b main "$R" && cd "$R" || exit 1
printf '.env\nconfig/local.json\nsecret.key\n.dagents/\n' > .gitignore
printf '.env\nconfig/local.json\nnotes.txt\n' > .worktreeinclude
git add -A && git commit -qm init
mkdir -p config && printf 'KEY=1\n' > .env && printf '{}\n' > config/local.json && printf 'k\n' > secret.key && printf 'n\n' > notes.txt
git worktree add -q ../inc-wt -b w
printf 'KEY=own\n' > ../inc-wt/.env
mark ../inc-wt p.md
check "mark: brings the named ignored files, and no other" \
  "$rc:$(cat ../inc-wt/config/local.json 2>/dev/null):$(ls ../inc-wt/secret.key ../inc-wt/notes.txt 2>/dev/null | wc -l | tr -d ' ')" "0:{}:0"
check "mark: a file that is there already stays" "$(cat ../inc-wt/.env)" "KEY=own"
has "mark: says what it brought" "$out" "copied from the primary: config/local.json"

ws_repo "$TMP/ws/p"
cd "$TMP/ws/p" || exit 1
printf '.env\n' > .worktreeinclude && printf '.env\n.dagents/\n' > .gitignore
git add -A && git commit -qm include
printf 'KEY=1\n' > .env
bash "$SCRIPTS/workspace" create --programme docs/dagents/registers/2026-11-28-data-programme.md --path "$TMP/ws/w" >/dev/null 2>&1
check "workspace create brings them" "$(cat "$TMP/ws/w/.env" 2>/dev/null)" "KEY=1"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
