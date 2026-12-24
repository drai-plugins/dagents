#!/usr/bin/env bash
# An auto run follows the worktree setting, guards its own branch and never commits the changes it
# carried into an in-place run.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/run-state.sh"
P="$(cd "$HERE/../../plugins/dagents" && pwd)"
S="$P/scripts"
AR="$S/auto-run"
TMP="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export LC_ALL=C MSYS_NO_PATHCONV=1 DAGENTS_NO_SETTINGS=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
unset DAGENTS_BUDGET DAGENTS_JQ DAGENTS_FLOCK CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR
REPO="$TMP/repo"
STATE_REPO="$REPO"
SPEC=docs/dagents/specs/2026-11-08-widget-design.md

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
present() { # present <name> <file> <needle>
  if grep -qF -- "$3" "$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
beat() { # beat <session>: the heartbeat a live cockpit writes
  local f
  f="$HOME/.claude/dagents/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' "$(date +%s)" > "$f"
}
arun() { # arun <dir> <session> <args...>
  local dir=$1 s=$2
  shift 2
  beat "$s"
  (cd "$dir" && bash "$AR" --session "$s" "$@")
}
field() { jq -r --arg f "$1" '.[$f] | tostring' < "$(run_state_file "$STATE_REPO")" | tr -d '\r'; }
fresh() { # a new repository on main with two tracked files and no run
  rm -rf "$REPO" "$TMP/side"
  git init -q -b main "$REPO"
  printf 'one\n' > "$REPO/a.txt"
  printf 'two\n' > "$REPO/b.txt"
  git -C "$REPO" add a.txt b.txt
  git -C "$REPO" commit -qm init
}
inplace() { # inplace <session>: an in-place run on its recorded branch auto/widget
  fresh
  arun "$REPO" "$1" start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
  git -C "$REPO" switch -q -c auto/widget
  arun "$REPO" "$1" setup-branch auto/widget >/dev/null
}

# --- Task 1 ---
fresh
arun "$REPO" t1 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null; status=$?
check "start --isolation in-place exits 0" "$status" "0"
check "the state records in-place" "$(field isolation)" "in-place"
has "status prints the isolation" "$(arun "$REPO" t1 status)" "isolation in-place"
arun "$REPO" t1 start --spec "$SPEC" --register docs/r.md --force >/dev/null
has "a start without --isolation reads as worktree" "$(arun "$REPO" t1 status)" "isolation worktree"
jq 'del(.isolation)' < "$(run_state_file "$STATE_REPO")" > "$TMP/state.json" && mv "$TMP/state.json" "$(run_state_file "$STATE_REPO")"
has "a state file without the field reads as worktree" "$(arun "$REPO" t1 status)" "isolation worktree"
rm -f "$(run_state_file "$STATE_REPO")"
runs_before=$(ls "$REPO/.dagents/sdd/auto-run" 2>/dev/null | wc -l | tr -d ' ')
out=$(arun "$REPO" t1 start --spec "$SPEC" --register docs/r.md --isolation elsewhere 2>&1); status=$?
check "an unknown isolation exits 2" "$status" "2"
has "and says which values it takes" "$out" "auto-run: --isolation must be worktree or in-place"
check "and writes no state file" "$(ls "$REPO/.dagents/sdd/auto-run" 2>/dev/null | wc -l | tr -d ' ')" "$runs_before"

fresh
arun "$REPO" t1 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
arun "$REPO" t1 setup-branch main >/dev/null 2>&1; status=$?
check "setup-branch refuses the base as the run's branch" "$status:$(field branch)" "4:null"
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" t1 setup-branch auto/other >/dev/null 2>&1; status=$?
check "setup-branch refuses a branch HEAD is not on" "$status:$(field branch)" "4:null"
printf 'mine\n' >> "$REPO/a.txt"
mv "$REPO/b.txt" "$REPO/c.txt"
git -C "$REPO" add -N c.txt
mkdir -p "$REPO/notes"
printf 'x\n' > "$REPO/notes/n1.md"
printf 'y\n' > "$REPO/notes/n2.md"
arun "$REPO" t1 setup-branch auto/widget >/dev/null; status=$?
check "setup-branch on the run's branch exits 0" "$status" "0"
check "it records the branch" "$(field branch)" "auto/widget"
check "it records the branch's start commit" "$(field branchBase)" "$(git -C "$REPO" rev-parse HEAD)"
check "carried holds each modified, worktree-renamed (both sides) and untracked file" \
  "$(arun "$REPO" t1 carried | tr -d '\r' | sort | tr '\n' ' ')" "a.txt b.txt c.txt notes/n1.md notes/n2.md "
has "status names the branch" "$(arun "$REPO" t1 status)" "branch auto/widget"

fresh
arun "$REPO" t1 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c auto/widget
printf 'staged\n' >> "$REPO/a.txt"
git -C "$REPO" add a.txt
out=$(arun "$REPO" t1 setup-branch auto/widget 2>&1); status=$?
check "staged changes: exit 4, nothing recorded" "$status:$(field branch):$(field carried)" "4:null:null"
has "the refusal names the staged path" "$out" "auto-run: staged changes in this checkout: a.txt"

# --- Task 2 ---
fresh
arun "$REPO" t2 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
out=$(arun "$REPO" t2 phase execute 2>&1); status=$?
check "phase execute on the base in the primary checkout: exit 4, phase unchanged" "$status:$(field phase)" "4:spec"
has "the refusal points at Step 0" "$out" "follow dagents:using-git-worktrees Step 0 for the run"
git -C "$REPO" worktree add -q -b side "$TMP/side"
arun "$TMP/side" t2 start --spec "$SPEC" --register docs/r.md --isolation worktree --force >/dev/null
check "a run started in a linked worktree takes its branch as base" "$(field base)" "side"
arun "$TMP/side" t2 phase execute >/dev/null 2>&1; status=$?
check "phase execute on the base in a linked worktree: exit 4" "$status:$(field phase)" "4:spec"
git -C "$TMP/side" switch -q -c auto/widget
arun "$TMP/side" t2 setup-branch auto/widget >/dev/null
arun "$TMP/side" t2 phase execute; status=$?
check "a linked-worktree run reaches execute on its own branch" "$status:$(field phase)" "0:execute"

inplace t2
arun "$REPO" t2 phase execute; status=$?
check "in place on the recorded branch: exit 0" "$status:$(field phase)" "0:execute"
git -C "$REPO" switch -q main
arun "$REPO" t2 phase execute >/dev/null 2>&1; status=$?
check "phase execute on the base with a recorded branch: exit 4" "$status" "4"
git -C "$REPO" switch -q -c elsewhere
arun "$REPO" t2 phase execute >/dev/null 2>&1; status=$?
check "phase execute off the recorded branch: exit 4" "$status" "4"
out=$(arun "$REPO" t2 task-complete 2>&1); status=$?
check "task-complete off the recorded branch stops the run" "$status:$(field active)" "5:false"
has "and says why" "$out" "a task was completed off the run's branch"
inplace t2
arun "$REPO" t2 phase execute >/dev/null
git -C "$REPO" switch -q main
out=$(arun "$REPO" t2 task-complete 2>&1); status=$?
check "task-complete on the base with a recorded branch stops the run" "$status:$(field active)" "5:false"
has "and names the base" "$out" "a task was completed on the run's base branch"

fresh
arun "$REPO" t2 start --spec "$SPEC" --register docs/r.md --isolation worktree >/dev/null
git -C "$REPO" switch -q -c feature
out=$(arun "$REPO" t2 phase execute 2>&1); status=$?
check "a worktree run in the primary checkout: exit 4 off the base too" "$status:$(field phase)" "4:spec"
has "with today's message" "$out" "create the execution worktree first (dagents:using-git-worktrees)"

fresh
git -C "$REPO" switch -q --detach
arun "$REPO" t2 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
check "a detached start has no base" "$(field base)" "null"
arun "$REPO" t2 phase execute >/dev/null 2>&1; status=$?
check "detached in the primary checkout with no base: exit 4" "$status" "4"
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" t2 setup-branch auto/widget >/dev/null
arun "$REPO" t2 phase execute; status=$?
check "on the recorded branch: exit 0" "$status" "0"
fresh
git -C "$REPO" worktree add -q --detach "$TMP/side"
arun "$TMP/side" t2 start --spec "$SPEC" --register docs/r.md --isolation worktree >/dev/null
arun "$TMP/side" t2 phase execute >/dev/null 2>&1; status=$?
check "detached in a linked worktree with no base: exit 4" "$status:$(field phase)" "4:spec"
git -C "$TMP/side" switch -q -c auto/widget
arun "$TMP/side" t2 setup-branch auto/widget >/dev/null
arun "$TMP/side" t2 phase execute; status=$?
check "that worktree on the recorded branch: exit 0" "$status" "0"

fresh
printf 'mine\n' >> "$REPO/a.txt"
arun "$REPO" t2 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" t2 setup-branch auto/widget >/dev/null
arun "$REPO" t2 phase execute
printf 'task\n' > "$REPO/t.txt"
git -C "$REPO" add t.txt && git -C "$REPO" commit -qm task
arun "$REPO" t2 task-complete; status=$?
check "a commit of other paths: task-complete exits 0" "$status:$(field active)" "0:true"
arun "$REPO" t2 phase final; status=$?
check "phase final with no carried path committed: exit 0" "$status:$(field phase)" "0:final"
arun "$REPO" t2 phase finish; status=$?
check "phase finish with no carried path committed: exit 0" "$status:$(field phase)" "0:finish"
arun "$REPO" t2 phase final >/dev/null
git -C "$REPO" add a.txt && git -C "$REPO" commit -qm carried
out=$(arun "$REPO" t2 phase finish 2>&1); status=$?
check "phase finish after a carried path was committed: exit 4" "$status:$(field phase)" "4:final"
has "names the path" "$out" "auto-run: carried path a.txt was committed; stop the run"
out=$(arun "$REPO" t2 task-complete 2>&1); status=$?
check "task-complete after a carried path was committed stops the run" "$status:$(field active)" "5:false"
has "the stop reason names the path" "$out" "carried path a.txt was committed"

fresh
printf 'mine\n' >> "$REPO/a.txt"
arun "$REPO" t2 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" t2 setup-branch auto/widget >/dev/null
arun "$REPO" t2 phase execute
git -C "$REPO" add a.txt && git -C "$REPO" commit -qm carried
out=$(arun "$REPO" t2 phase final 2>&1); status=$?
check "phase final after a carried path was committed: exit 4" "$status:$(field phase)" "4:execute"

fresh
printf 'mine\n' >> "$REPO/a.txt"
printf 'draft\n' > "$REPO/draft.md"
before=$(cd "$REPO" && git hash-object a.txt draft.md | tr -d '\r' | tr '\n' ' ')
arun "$REPO" t2 start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" t2 setup-branch auto/widget >/dev/null
arun "$REPO" t2 phase execute
printf 'task\n' > "$REPO/t.txt"
git -C "$REPO" add t.txt && git -C "$REPO" commit -qm task
arun "$REPO" t2 task-complete; status=$?
git -C "$REPO" switch -q main
git -C "$REPO" merge -q --no-edit auto/widget
git -C "$REPO" branch -q -d auto/widget
check "the flow's task-complete passed" "$status" "0"
check "carried files are byte for byte unchanged" "$(cd "$REPO" && git hash-object a.txt draft.md | tr -d '\r' | tr '\n' ' ')" "$before"
check "and still uncommitted" "$(git -C "$REPO" status --porcelain | tr -d '\r' | sort | tr '\n' '|')" " M a.txt|?? draft.md|"
check "the task's commit reached main" "$(git -C "$REPO" log -1 --format=%s -- t.txt)" "task"
check "the run's branch is deleted" "$(git -C "$REPO" branch --list auto/widget)" ""

# --- Task 5 ---
present "schema: the worktree setting names auto runs" "$P/config/schema.mjs" 'an auto run asks at the spec review'

# --- Final review fixes ---
fresh
arun "$REPO" fx start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c feature
out=$(arun "$REPO" fx phase execute 2>&1); status=$?
check "an in-place run with no recorded branch: phase execute exits 4 off the base" "$status:$(field phase)" "4:spec"
has "and points at Step 0" "$out" "follow dagents:using-git-worktrees Step 0 for the run"

fresh
arun "$REPO" fx start --spec "$SPEC" --register docs/r.md --isolation worktree >/dev/null
jq 'del(.isolation)' < "$(run_state_file "$STATE_REPO")" > "$TMP/state.json" && mv "$TMP/state.json" "$(run_state_file "$STATE_REPO")"
git -C "$REPO" switch -q -c feature
out=$(arun "$REPO" fx phase execute 2>&1); status=$?
check "a state without isolation is guarded as worktree in the primary checkout" "$status:$(field phase)" "4:spec"
has "with the worktree message" "$out" "create the execution worktree first (dagents:using-git-worktrees)"

inplace fx
before=$(field branchBase)
printf 'task\n' > "$REPO/t.txt"
git -C "$REPO" add t.txt && git -C "$REPO" commit -qm task
out=$(arun "$REPO" fx setup-branch auto/widget 2>&1); status=$?
check "a second setup-branch exits 4 and keeps the branch's start commit" "$status:$(field branchBase)" "4:$before"
has "and names the recorded branch" "$out" "auto-run: the run's branch is already recorded: auto/widget"

fresh
mkdir -p "$REPO/docs"
printf 'reg\n' > "$REPO/docs/r.md"
printf 'mine\n' >> "$REPO/a.txt"
arun "$REPO" fx start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" fx setup-branch auto/widget >/dev/null
check "the run's own register is not carried" "$(arun "$REPO" fx carried | tr -d '\r' | tr '\n' ' ')" "a.txt "
for form in relative absolute; do
  fresh
  reg=./docs/r.md
  [ "$form" = absolute ] && reg="$(git -C "$REPO" rev-parse --show-toplevel | tr -d '\r')/docs/r.md"
  mkdir -p "$REPO/docs"
  printf 'reg\n' > "$REPO/docs/r.md"
  printf 'mine\n' >> "$REPO/a.txt"
  arun "$REPO" fx start --spec "$SPEC" --register "$reg" --isolation in-place >/dev/null
  git -C "$REPO" switch -q -c auto/widget
  arun "$REPO" fx setup-branch auto/widget >/dev/null
  check "the run's own register in $form form is not carried" "$(arun "$REPO" fx carried | tr -d '\r' | tr '\n' ' ')" "a.txt "
done

fresh
printf 'mine\n' >> "$REPO/b.txt"
arun "$REPO" fx start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" fx setup-branch auto/widget >/dev/null
arun "$REPO" fx phase execute
git -C "$REPO" mv b.txt z.txt
git -C "$REPO" commit -qm rename
out=$(arun "$REPO" fx phase final 2>&1); status=$?
check "a committed rename of a carried path: phase final exits 4" "$status:$(field phase)" "4:execute"
has "and names the carried path's old name" "$out" "auto-run: carried path b.txt was committed; stop the run"
out=$(arun "$REPO" fx task-complete 2>&1); status=$?
check "a committed rename of a carried path stops the run" "$status:$(field active)" "5:false"

fresh
printf 'mine\n' >> "$REPO/a.txt"
arun "$REPO" fx start --spec "$SPEC" --register docs/r.md --isolation in-place >/dev/null
git -C "$REPO" switch -q -c auto/widget
arun "$REPO" fx setup-branch auto/widget >/dev/null
arun "$REPO" fx phase execute
jq '.branchBase = "0000000000000000000000000000000000000001"' < "$(run_state_file "$STATE_REPO")" > "$TMP/state.json" && mv "$TMP/state.json" "$(run_state_file "$STATE_REPO")"
out=$(arun "$REPO" fx phase final 2>&1); status=$?
check "an unreadable branch base: phase final exits 4" "$status:$(field phase)" "4:execute"
has "and says git could not tell" "$out" "auto-run: git could not list the commits since the run's branch base; stop the run"
out=$(arun "$REPO" fx task-complete 2>&1); status=$?
check "an unreadable branch base stops the run at task-complete" "$status:$(field active)" "5:false"
has "with the reason" "$out" "git could not check the carried paths"

# --- summary ---
printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
