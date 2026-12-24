#!/usr/bin/env bash
# Auto runs follow the worktree setting, looked at a second time and through scripts/auto-run alone, in
# throwaway repositories. ONLY="A3 A4" runs just those parts.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/run-state.sh"
PLUGIN="$HERE/../../plugins/dagents"
AR="$PLUGIN/scripts/auto-run"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
want() { [ -z "${ONLY:-}" ] && return 0; case " $ONLY " in *" $1 "*) return 0 ;; esac; return 1; }

TMP="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1 DAGENTS_NO_SETTINGS=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
unset DAGENTS_BUDGET DAGENTS_JQ DAGENTS_FLOCK DR_SUPERPOWERS_BUDGET DR_SUPERPOWERS_JQ CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR

SPEC=docs/dagents/specs/2026-10-13-widget-design.md
REPO="" CWD="" STATE_REPO=""

beat() { # the heartbeat a live cockpit writes
  local f="$HOME/.claude/dagents/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' "$(date +%s)" > "$f"
}
ar() { beat s-1; (cd "$CWD" && bash "$AR" --session s-1 "$@"); }
gi() { git -C "$CWD" "$@"; }
fld() { jq -r --arg f "$1" '.[$f] | tostring' "$(run_state_file "$STATE_REPO")" | tr -d '\r'; }
snap() { jq -c '[.branch, .branchBase, .carried, .isolation, .phase, .base]' "$(run_state_file "$STATE_REPO")" | tr -d '\r'; }

newrepo() { # newrepo <name>: a repository on main with tracked files
  REPO="$TMP/$1" CWD="$TMP/$1" STATE_REPO="$TMP/$1"
  git init -q -b main "$REPO"
  mkdir -p "$REPO/tracked" "$REPO/docs"
  local f
  for f in tracked/a.txt tracked/b.txt tracked/c.txt docs/notes.md rename-me.txt; do
    printf 'base %s\n' "$f" > "$REPO/$f"
  done
  git -C "$REPO" add .
  git -C "$REPO" commit -q -m base
}
startrun() { # startrun [start flags]: start a run in CWD, commit its register, attach a plan
  ar start --spec "$SPEC" --register docs/r.md "$@" >/dev/null
  git -C "$CWD" add -A -- docs
  git -C "$CWD" diff --cached --quiet || git -C "$CWD" commit -q -m register
  ar attach --plan docs/plan.md
}
inplace_branch() { # what Setup does: the run's branch, then setup-branch
  gi switch -q -c auto/widget
  ar setup-branch auto/widget
}
dirty() { # dirty [plain]: a modified file, untracked files, an unstaged rename (intent-to-add unless plain: git cannot merge past one)
  printf 'changed\n' >> "$CWD/tracked/a.txt"
  printf 'new\n' > "$CWD/loose.txt"
  mkdir -p "$CWD/newdir/deep"
  printf 'x\n' > "$CWD/newdir/x.txt"
  printf 'y\n' > "$CWD/newdir/deep/y.txt"
  mv "$CWD/rename-me.txt" "$CWD/renamed.txt"
  [ "${1:-}" = plain ] || gi add -N renamed.txt
}
DIRTY_WANT=$(printf '%s\n' loose.txt newdir/deep/y.txt newdir/x.txt rename-me.txt renamed.txt tracked/a.txt | LC_ALL=C sort)
fingerprint() { # the content of every dirty path and the full status
  local p
  while IFS= read -r p; do
    if [ -e "$CWD/$p" ]; then printf '%s %s\n' "$(cksum < "$CWD/$p")" "$p"; else printf 'absent %s\n' "$p"; fi
  done <<<"$DIRTY_WANT"
  git -C "$CWD" status --porcelain=v1 -z --untracked-files=all | tr '\0' '|'
}

t_A1() {
  newrepo a1; startrun --isolation in-place
  check "start --isolation in-place records isolation \"in-place\"" "$(jq -c '.isolation' "$(run_state_file "$STATE_REPO")" | tr -d '\r')" '"in-place"'
  check "status prints isolation in-place" "$(ar status | grep -c 'isolation in-place')" "1"
  newrepo a1w; startrun --isolation worktree
  check "start --isolation worktree records isolation \"worktree\"" "$(jq -c '.isolation' "$(run_state_file "$STATE_REPO")" | tr -d '\r')" '"worktree"'
}

t_A2() {
  newrepo a2; startrun
  check "a start without --isolation reads as isolation worktree" "$(ar status | grep -c 'isolation worktree')" "1"
  jq 'del(.isolation)' "$(run_state_file "$STATE_REPO")" > "$(run_state_file "$STATE_REPO").new" && mv "$(run_state_file "$STATE_REPO").new" "$(run_state_file "$STATE_REPO")"
  check "the old state file has no isolation field" "$(jq 'has("isolation")' "$(run_state_file "$STATE_REPO")" | tr -d '\r')" "false"
  check "a state file without isolation reads as isolation worktree" "$(ar status | grep -c 'isolation worktree')" "1"
  gi switch -q -c feature
  ar phase execute >/dev/null 2>&1; local status=$?
  check "an old run behaves as a worktree run: the primary checkout on another branch is refused" "$status:$(fld phase)" "4:spec"
  gi switch -q main
  gi worktree add -q -b side "$TMP/a2-side"
  CWD="$TMP/a2-side" ar phase execute >/dev/null 2>&1; status=$?
  check "an old run behaves as a worktree run: a linked worktree passes" "$status:$(fld phase)" "0:execute"
  CWD=$REPO
}

t_A3() {
  newrepo a3
  local v out status
  for v in elsewhere In-Place inplace worktrees ''; do
    out=$(ar start --spec "$SPEC" --register docs/r.md --isolation "$v" 2>&1); status=$?
    check "--isolation '$v' exits 2" "$status" "2"
    check "--isolation '$v' writes no state file" "$([ -e "$(run_state_file "$STATE_REPO")" ] && echo exists || echo none)" "none"
  done
  newrepo a3b; startrun --isolation in-place
  local before; before=$(cksum < "$(run_state_file "$STATE_REPO")")
  ar start --spec "$SPEC" --register docs/r.md --isolation elsewhere --force >/dev/null 2>&1; status=$?
  check "a bad value over a live run exits 2" "$status" "2"
  check "a bad value over a live run leaves its state alone" "$(cksum < "$(run_state_file "$STATE_REPO")")" "$before"
}

t_A4() {
  local iso status p0
  for iso in in-place worktree; do
    newrepo "a4-$iso"; startrun --isolation "$iso"
    p0=$(fld phase)
    ar phase execute >/dev/null 2>&1; status=$?
    check "$iso run, primary checkout on its base: exit 4, phase unchanged" "$status:$(fld phase)" "4:$p0"

    newrepo "a4s-$iso"
    gi worktree add -q -b side "$TMP/a4s-$iso-side"
    CWD="$TMP/a4s-$iso-side"; startrun --isolation "$iso"
    p0=$(fld phase)
    check "$iso run started in a linked worktree has that branch as its base" "$(fld base)" "side"
    ar phase execute >/dev/null 2>&1; status=$?
    check "$iso run, linked worktree on its base: exit 4, phase unchanged" "$status:$(fld phase)" "4:$p0"
  done
}

t_A5() {
  newrepo a5; startrun --isolation in-place
  inplace_branch >/dev/null 2>&1; local status=$?
  check "setup-branch on the new branch exits 0" "$status" "0"
  ar phase execute >/dev/null 2>&1; status=$?
  check "in-place run, primary checkout, recorded branch: phase execute exits 0" "$status:$(fld phase)" "0:execute"
}

t_A6() {
  local where status p0
  for where in main other; do
    newrepo "a6p-$where"; startrun --isolation in-place
    gi branch other
    inplace_branch >/dev/null 2>&1
    gi switch -q "$where"
    p0=$(fld phase)
    ar phase execute >/dev/null 2>&1; status=$?
    check "in-place run, HEAD on $where: phase execute exits 4, phase unchanged" "$status:$(fld phase)" "4:$p0"

    newrepo "a6t-$where"; startrun --isolation in-place
    gi branch other
    inplace_branch >/dev/null 2>&1
    ar phase execute >/dev/null 2>&1
    check "precondition: execute phase on the recorded branch" "$(fld phase)" "execute"
    gi switch -q "$where"
    ar task-complete >/dev/null 2>&1; status=$?
    check "in-place run, HEAD on $where: task-complete exits 5, run stopped" "$status:$(fld active)" "5:false"
  done
}

t_A7() {
  local status p0 flag
  for flag in "--isolation worktree" ""; do
    newrepo a7; startrun $flag
    gi switch -q -c feature
    p0=$(fld phase)
    ar phase execute >/dev/null 2>&1; status=$?
    check "worktree run (${flag:-no flag}), primary checkout on a non-base branch: exit 4, phase unchanged" "$status:$(fld phase)" "4:$p0"
    rm -rf "$REPO"
  done
}

t_A8() {
  local iso status p0
  for iso in in-place worktree; do
    newrepo "a8-$iso"
    gi checkout -q --detach
    startrun --isolation "$iso"
    check "$iso run started on a detached HEAD has no base" "$(fld base)" "null"
    p0=$(fld phase)
    ar phase execute >/dev/null 2>&1; status=$?
    check "$iso run, detached HEAD in the primary checkout: exit 4, phase unchanged" "$status:$(fld phase)" "4:$p0"
  done
  newrepo a8b
  gi checkout -q --detach
  startrun --isolation in-place
  gi switch -q -c auto/widget
  ar setup-branch auto/widget >/dev/null 2>&1; status=$?
  check "setup-branch on the new branch exits 0 with no base" "$status" "0"
  ar phase execute >/dev/null 2>&1; status=$?
  check "no base, on the recorded branch: phase execute exits 0" "$status:$(fld phase)" "0:execute"
}

t_A9() {
  local status head0
  newrepo a9; startrun --isolation in-place; dirty
  head0=$(gi rev-parse HEAD)
  gi switch -q -c auto/widget
  ar setup-branch auto/widget >/dev/null 2>&1; status=$?
  check "setup-branch exits 0 on a dirty checkout" "$status" "0"
  check "records the branch" "$(fld branch)" "auto/widget"
  check "records branchBase, the commit the branch was created at" "$(fld branchBase)" "$head0"
  check "carried holds every modified and untracked path, both sides of the rename, each file of an untracked directory" \
    "$(jq -r '.carried[]' "$(run_state_file "$STATE_REPO")" | tr -d '\r' | LC_ALL=C sort)" "$DIRTY_WANT"
  check "carried lists them one per line" "$(ar carried | LC_ALL=C sort)" "$DIRTY_WANT"
  check "status names the branch" "$(ar status | grep -c 'branch auto/widget')" "1"

  newrepo a9r; startrun --isolation in-place; dirty
  gi switch -q -c auto/widget
  local before; before=$(snap)
  ar setup-branch auto/other >/dev/null 2>&1; status=$?
  check "HEAD not on <name>: exit 4" "$status" "4"
  check "HEAD not on <name>: nothing recorded" "$(snap)" "$before"
  check "HEAD not on <name>: no branch, branchBase or carried" "$(fld branch):$(fld branchBase):$(fld carried)" "null:null:null"
  gi switch -q main
  before=$(snap)
  ar setup-branch main >/dev/null 2>&1; status=$?
  check "<name> is the run's base: exit 4" "$status" "4"
  check "<name> is the run's base: nothing recorded" "$(snap)" "$before"
  check "<name> is the run's base: no branch, branchBase or carried" "$(fld branch):$(fld branchBase):$(fld carried)" "null:null:null"
}

# A run with a carried a.txt and u.txt, on its recorded branch, in the execute phase.
carried_run() {
  newrepo "$1"; startrun --isolation in-place
  printf 'changed\n' >> "$CWD/tracked/a.txt"
  printf 'untracked\n' > "$CWD/u.txt"
  inplace_branch >/dev/null 2>&1
  ar phase execute >/dev/null 2>&1
}

t_A10() {
  local status
  carried_run a10ok
  printf 'task\n' >> "$CWD/tracked/b.txt"
  gi add tracked/b.txt; gi commit -q -m task
  ar task-complete >/dev/null 2>&1; status=$?
  check "a commit touching only other paths: task-complete exits 0, run goes on" "$status:$(fld active)" "0:true"

  carried_run a10mod
  printf 'task\n' >> "$CWD/tracked/b.txt"
  gi add tracked/a.txt tracked/b.txt; gi commit -q -m task
  ar task-complete >/dev/null 2>&1; status=$?
  check "a commit including a carried modified file: task-complete exits 5" "$status:$(fld active)" "5:false"
  check "the stop reason names the path" "$(fld stopped | grep -c 'tracked/a.txt')" "1"

  carried_run a10new
  gi add u.txt; gi commit -q -m task
  ar task-complete >/dev/null 2>&1; status=$?
  check "a commit including a carried untracked file: task-complete exits 5" "$status:$(fld active)" "5:false"
  check "the stop reason names the path" "$(fld stopped | grep -c 'u.txt')" "1"

  carried_run a10two
  printf 'task\n' >> "$CWD/tracked/b.txt"
  gi add tracked/b.txt; gi commit -q -m first
  gi add tracked/a.txt; gi commit -q -m second
  ar task-complete >/dev/null 2>&1; status=$?
  check "a carried path in a later commit since branchBase: exit 5" "$status:$(fld active)" "5:false"
}

t_A11() {
  local status before after p head0 bad=0
  newrepo a11; startrun --isolation in-place; dirty plain
  before=$(fingerprint)
  head0=$(gi rev-parse HEAD)
  inplace_branch >/dev/null 2>&1; status=$?
  check "setup-branch exits 0" "$status" "0"
  ar phase execute >/dev/null 2>&1; status=$?
  check "phase execute exits 0" "$status" "0"
  printf 'task\n' >> "$CWD/tracked/b.txt"
  gi add tracked/b.txt; gi commit -q -m task
  ar task-complete >/dev/null 2>&1; status=$?
  check "task-complete after a non-carried commit exits 0" "$status:$(fld active)" "0:true"
  gi switch -q main
  gi merge -q --no-ff -m merge auto/widget >/dev/null 2>&1; status=$?
  check "the merge into the base succeeds" "$status" "0"
  gi branch -d auto/widget >/dev/null 2>&1; status=$?
  check "git branch -d succeeds" "$status" "0"
  after=$(fingerprint)
  check "every carried path and the status are byte for byte as before setup" "$after" "$before"
  while IFS= read -r p; do
    [ "$(gi log "$head0..main" --name-only --format= -- "$p" | wc -l | tr -d ' ')" = 0 ] || bad=1
  done <<<"$DIRTY_WANT"
  check "no carried path is in any commit the run added to the base" "$bad" "0"
  check "the task's file did land on the base" "$(gi show main:tracked/b.txt | tail -1)" "task"
}

t_A12() {
  local iso status
  for iso in worktree in-place; do
    newrepo "a12-$iso"
    gi worktree add -q -b side "$TMP/a12-$iso-side"
    CWD="$TMP/a12-$iso-side"; startrun --isolation "$iso"
    ar phase execute >/dev/null 2>&1; status=$?
    check "$iso run, linked worktree on its base: phase execute is refused first" "$status" "4"
    gi switch -q -c auto/widget
    ar setup-branch auto/widget >/dev/null 2>&1; status=$?
    check "$iso run: setup-branch exits 0 in the linked worktree" "$status" "0"
    ar phase execute >/dev/null 2>&1; status=$?
    check "$iso run: after Setup, phase execute exits 0" "$status:$(fld phase)" "0:execute"
  done
}

has() { # has <text> <literal>
  case "$1" in *"$2"*) echo yes ;; *) echo no ;; esac
}

# A final or finish phase after commits since branchBase.
t_A20() {
  local status out
  carried_run a20f
  printf 'task\n' >> "$CWD/tracked/b.txt"
  gi add tracked/a.txt tracked/b.txt; gi commit -q -m task
  out=$(ar phase final 2>&1); status=$?
  check "phase final after a carried path was committed: exit 4, phase unchanged" "$status:$(fld phase)" "4:execute"
  check "phase final names the path" "$(has "$out" 'tracked/a.txt')" "yes"

  carried_run a20u
  gi add u.txt; gi commit -q -m task
  out=$(ar phase final 2>&1); status=$?
  check "phase final after a carried untracked file was committed: exit 4, phase unchanged" "$status:$(fld phase)" "4:execute"
  check "phase final names the path" "$(has "$out" 'u.txt')" "yes"

  carried_run a20z
  printf 'task\n' >> "$CWD/tracked/b.txt"
  gi add tracked/b.txt; gi commit -q -m task
  ar phase final >/dev/null 2>&1
  gi add tracked/a.txt; gi commit -q -m late
  out=$(ar phase finish 2>&1); status=$?
  check "phase finish after a carried path was committed: exit 4, phase unchanged" "$status:$(fld phase)" "4:final"
  check "phase finish names the path" "$(has "$out" 'tracked/a.txt')" "yes"

  carried_run a20ok
  printf 'task\n' >> "$CWD/tracked/b.txt"
  gi add tracked/b.txt; gi commit -q -m task
  ar phase final >/dev/null 2>&1; status=$?
  check "phase final after commits touching only other paths: exit 0" "$status:$(fld phase)" "0:final"
  ar phase finish >/dev/null 2>&1; status=$?
  check "phase finish after commits touching only other paths: exit 0" "$status:$(fld phase)" "0:finish"
}

t_A21() {
  local status out before
  newrepo a21; startrun --isolation in-place; dirty
  printf 'staged\n' >> "$CWD/tracked/b.txt"
  gi add tracked/b.txt
  printf 'fresh\n' > "$CWD/fresh.txt"
  gi add fresh.txt
  gi switch -q -c auto/widget
  before=$(snap)
  out=$(ar setup-branch auto/widget 2>&1); status=$?
  check "setup-branch with staged changes exits 4" "$status" "4"
  check "records nothing" "$(snap)" "$before"
  check "no branch, branchBase or carried" "$(fld branch):$(fld branchBase):$(fld carried)" "null:null:null"
  check "prints the staged paths" "$(has "$out" 'tracked/b.txt')$(has "$out" 'fresh.txt')" "yesyes"

  newrepo a21m; startrun --isolation in-place
  printf 'staged\n' >> "$CWD/tracked/c.txt"
  gi add tracked/c.txt
  printf 'more\n' >> "$CWD/tracked/c.txt"
  gi switch -q -c auto/widget
  out=$(ar setup-branch auto/widget 2>&1); status=$?
  check "a path both staged and modified again: exit 4" "$status" "4"
  check "a path both staged and modified again: nothing recorded, path printed" "$(fld branch):$(has "$out" 'tracked/c.txt')" "null:yes"

  newrepo a21d; startrun --isolation in-place
  gi rm -q tracked/c.txt
  gi switch -q -c auto/widget
  out=$(ar setup-branch auto/widget 2>&1); status=$?
  check "a staged deletion: exit 4, nothing recorded, path printed" "$status:$(fld branch):$(has "$out" 'tracked/c.txt')" "4:null:yes"
}

for a in A1 A2 A3 A4 A5 A6 A7 A8 A9 A10 A11 A12 A20 A21; do
  want "$a" && "t_$a"
done

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" = 0 ]
