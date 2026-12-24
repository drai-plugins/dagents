#!/usr/bin/env bash
# scripts/workspace and scripts/lib/workspace.sh: a feature workspace, the
# programme it serves and the lanes cut from it.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIB="$HERE/../../plugins/dagents/scripts/lib/workspace.sh"
WS="$HERE/../../plugins/dagents/scripts/workspace"
# shellcheck source=fixtures/workspace.sh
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
lacks() { # lacks <name> <haystack> <needle>
  if ! grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       unexpected: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
ws() { bash "$WS" "$@"; }
# A checkout or lane a failed create never made names a path under $TMP that
# does not exist: an empty one sends `git -C ""` to the caller's repository
# and "$X/file" to the filesystem root.
top() { git -C "$1" rev-parse --show-toplevel 2>/dev/null | tr -d '\r' | grep . || printf '%s/missing\n' "$TMP"; }
eval "_fixture_$(declare -f ws_lane_hand)"
ws_lane_hand() {
  _fixture_ws_lane_hand "$@" && return
  echo "fixture: ws_lane_hand $* failed" >&2
  printf '%s/missing\n' "$TMP"
}
windows() { case $(uname -s) in MINGW*|MSYS*|CYGWIN*) return 0 ;; esac; return 1; }
skip_tmux() { printf 'skip - %s (no tmux on Windows)\n' "$1"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export TMPDIR="$TMP"
export HOME="$TMP/home"
mkdir -p "$HOME"
cd "$TMP" || exit 1
export GIT_CONFIG_NOSYSTEM=1 TZ=UTC
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
# shellcheck source=../../plugins/dagents/scripts/lib/workspace.sh
. "$LIB"

# --- ws_slug ---
check "ws_slug: strips .md and the date prefix" \
  "$(ws_slug docs/dagents/registers/2026-11-28-data-programme.md) $(ws_slug plans/aot-matrix.md)" \
  "data-programme aot-matrix"

# --- ws_launch ---
prompt="Start in \`$TMP/l\`; it's P"$'\n'"and \$HOME stays literal"
name="ws_launch: tmux argv carries name and folder; a POSIX sh gets the config dir and the whole prompt"
if windows; then skip_tmux "$name"; else
  stub_tmux "$TMP/t"
  mkdir -p "$TMP/l"
  out=$(PATH="$TMP/t/bin:$PATH" CLAUDE_CONFIG_DIR=/x/cfg ws_launch lane-a "$TMP/l" "printf %s" "$prompt"); rc=$?
  argv=$(cat "$TMP/t/tmux.argv")
  cmd=$(sed -n '7,$p' <<<"$argv")
  check "$name — argv" "$rc:$out:$(sed -n 1,6p <<<"$argv" | tr '\n' ' ')" \
    "0:attach: tmux attach -t lane-a:new-session -d -s lane-a -c $TMP/l "
  check "$name — env" "${cmd%% printf *}" "env CLAUDE_CONFIG_DIR=/x/cfg"
  check "$name — prompt through sh" "$(cd "$TMP/l" && sh -c "${cmd#env CLAUDE_CONFIG_DIR=/x/cfg }")" "$prompt"
fi

name="ws_launch: no env prefix without CLAUDE_CONFIG_DIR"
if windows; then skip_tmux "$name"; else
  stub_tmux "$TMP/t2"
  out=$(unset CLAUDE_CONFIG_DIR; PATH="$TMP/t2/bin:$PATH" ws_launch lane-a "$TMP/l" "claude" "$prompt"); rc=$?
  argv=$(cat "$TMP/t2/tmux.argv")
  check "$name" "$rc:$(grep -c -x -- -e <<<"$argv"):$(sed -n 6p <<<"$argv"):$(sed -n 7p <<<"$argv" | cut -c1-7)" "0:0:$TMP/l:claude "
fi

name="ws_launch: the prompt file is private, outside the folder, and gone once the command reads it"
if windows; then skip_tmux "$name"; else
  stub_tmux "$TMP/t4"
  mkdir -p "$TMP/l4"
  PATH="$TMP/t4/bin:$PATH" ws_launch lane-a "$TMP/l4" "printf %s" "$prompt" >/dev/null; rc=$?
  cmd=$(sed -n '7,$p' "$TMP/t4/tmux.argv")
  pf=$(sed -E 's/.*\$\(cat ([^ ]+) &&.*/\1/' <<<"$cmd")
  mode=$(stat -c %a "$pf" 2>/dev/null || stat -f %Lp "$pf")
  got=$(cd "$TMP/l4" && sh -c "$cmd")
  check "$name" "$rc:$mode:$(case $pf in "$TMP/l4"/*) echo inside ;; *) echo outside ;; esac):$([ "$got" = "$prompt" ] && echo read):$([ -e "$pf" ] && echo kept || echo gone)" \
    "0:600:outside:read:gone"
fi

name="ws_launch: no tmux returns 5 and starts nothing"
if windows; then skip_tmux "$name"; else
  stub_tmux "$TMP/t3"
  mkdir -p "$TMP/nobin"
  out=$(PATH="$TMP/nobin" ws_launch lane-a "$TMP/l" "claude" "$prompt"); rc=$?
  check "$name" "$rc:$out:$([ -e "$TMP/t3/tmux.argv" ] && echo argv || echo none)" "5::none"
fi

# --- status ---
# ws_group NAME — a primary at $TMP/NAME and its workspace for the data
# programme at $TMP/NAME-data-programme; sets WT to the workspace's top.
ws_group() {
  ws_repo "$TMP/$1"
  git -C "$TMP/$1" worktree add -q "../$1-data-programme" -b feat/data-programme
  ws_hand "$TMP/$1-data-programme" docs/dagents/registers/2026-11-28-data-programme.md
  WT=$(ws_native "$(top "$TMP/$1-data-programme")")
}
ws_group p
want_head=$(printf '%s\n' "workspace $WT" "programme docs/dagents/registers/2026-11-28-data-programme.md" \
  "branch feat/data-programme" "featureBase main")
out=$(cd "$WT" && ws status); rc=$?
check "status: a workspace prints its record and busy no" "$rc:$out" "0:$want_head
busy no"

git -C "$WT" switch -q -c plan/x
check "status: busy reasons — off the workspace branch" "$(cd "$WT" && ws status | tail -n 1)" \
  "busy yes — off the workspace branch (on plan/x)"
git -C "$WT" switch -q feat/data-programme
mkdir -p "$WT/docs/dagents/plans"
printf '# X\n\n### Task 1: x\n' > "$WT/docs/dagents/plans/2026-11-29-x.md"
ws_ledger "$WT" docs/dagents/plans/2026-11-29-x.md "Task 1: assigned"
check "status: busy reasons — an unfinished ledger" "$(cd "$WT" && ws status | tail -n 1)" \
  "busy yes — plan docs/dagents/plans/2026-11-29-x.md has an unfinished ledger"
ws_ledger "$WT" docs/dagents/plans/2026-11-29-x.md "Task 1: assigned" "Task 1: complete (commits a..b, unreviewed)"
check "status: busy reasons — a finished ledger is idle" "$(cd "$WT" && ws status | tail -n 1)" "busy no"
mkdir -p "$TMP/p/.dagents/sdd/auto-run"
jq -n --arg ws "$WT" '{runId: "r-busy", active: true, session: "s-busy-000001", isolation: "in-place",
  startCheckout: $ws, workspace: $ws, phase: "execute"}' > "$TMP/p/.dagents/sdd/auto-run/r-busy.json"
ws_beat s-busy-000001 0
check "status: busy reasons — an active auto run" "$(cd "$WT" && ws status | tail -n 1)" \
  "busy yes — auto run r-busy is active here"
rm -f "$TMP/p/.dagents/sdd/auto-run/r-busy.json"

lane=$(ws_lane_hand "$WT" docs/dagents/plans/2026-11-29-y.md)
out=$(cd "$lane" && ws status); rc=$?
check "status: a lane prints lane <plan>" "$rc:$out" "0:$want_head
busy no
lane docs/dagents/plans/2026-11-29-y.md"

git -C "$TMP/p" worktree add -q ../p-plain -b plain
out=$(cd "$TMP/p" && ws status 2>/dev/null); rc=$?
out2=$(cd "$TMP/p-plain" && ws status 2>/dev/null); rc2=$?
check "status: exit 3 outside a workspace" "$rc:$out:$rc2:$out2" "3::3:"

# --- ws_default_branch ---
git init -q -b main "$TMP/db1" && git -C "$TMP/db1" commit -q --allow-empty -m init
git -C "$TMP/db1" update-ref refs/remotes/origin/trunk HEAD
git -C "$TMP/db1" symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk
check "default branch: origin/HEAD names it" "$(cd "$TMP/db1" && ws_default_branch)" "trunk"
git init -q -b main "$TMP/db2" && git -C "$TMP/db2" commit -q --allow-empty -m init
check "default branch: only main" "$(cd "$TMP/db2" && ws_default_branch)" "main"
git -C "$TMP/db2" branch master
out=$(cd "$TMP/db2" && ws_default_branch); rc=$?
check "default branch: main and master with no origin" "$rc:$out" "1:"

# --- ws_log ---
ws_group lg
ws_log "$WT" "sync" ok
ws_log "$WT" "sync" ok
(cd "$WT" && ws status >/dev/null)
log=$(cat "$WT/.dagents/workspace.log")
check "log: ws_log appends one tab-separated line" \
  "$(wc -l <<<"$log" | tr -d ' '):$(awk -F'\t' 'NF != 4 || $4 != "ok"' <<<"$log" | wc -l | tr -d ' ')" "3:0"

# --- find and list ---
ws_group fd
FDP="$TMP/fd"
GATES=docs/dagents/plans/2026-11-29-data-gates.md
DATA=docs/dagents/registers/2026-11-28-data-programme.md
mkdir -p "$WT/docs/dagents/plans"
printf '%s\n' '# Gates' '' '**Spec:** docs/dagents/specs/data-gates-design.md' '' '### Task 1: gates' > "$WT/$GATES"
git -C "$WT" add "$GATES" && git -C "$WT" commit -q -m plan
LANE=$(ws_lane_hand "$WT" "$GATES")
for row in "--spec docs/dagents/specs/data-gates-design.md" "--register $DATA" "--plan $GATES" "--programme $DATA"; do
  # shellcheck disable=SC2086
  out=$(cd "$FDP" && ws find $row); rc=$?
  check "find: spec, register, plan and programme name the workspace ($row)" "$rc:$out" "0:$WT"
done
out=$(cd "$FDP" && ws find --spec docs/dagents/specs/other.md 2>/dev/null); rc=$?
check "find: spec, register, plan and programme name the workspace (no owner)" "$rc:$out" "3:"

out=$(cd "$FDP" && ws list); rc=$?
check "list: workspace and lane lines" "$rc:$out" "0:workspace $WT — programme $DATA — branch feat/data-programme — busy no — open 3
  lane $LANE — plan $GATES — owner none — tmux - — ledger none — waiting"
out=$(cd "$FDP" && WORKSPACE_NOW=1760000060 ws list); rc=$?
check "list: a lane with no ledger waits only from half an hour after it was made" "$rc:$(tail -n 1 <<<"$out")" \
  "0:  lane $LANE — plan $GATES — owner none — tmux - — ledger none"

ws_claim "$FDP" 2026-11-29-data-gates s-lane-000001
ws_beat s-lane-000001 0
rec="$LANE/.dagents/sdd/worktree.json"
jq '.tmux = "p-data-programme--data-gates"' < "$rec" > "$rec.tmp" && mv "$rec.tmp" "$rec"
ws_ledger "$LANE" "$GATES" "Task 1: assigned"
mt=$(stat -c %Y "$LANE/.dagents/sdd/2026-11-29-data-gates/progress.md" 2>/dev/null || stat -f %m "$LANE/.dagents/sdd/2026-11-29-data-gates/progress.md")
out=$(cd "$FDP" && WORKSPACE_NOW=$((mt + 60)) ws list | tail -n 1)
check "list: owner, tmux, ledger age and waiting — live" "$out" \
  "  lane $LANE — plan $GATES — owner live — tmux p-data-programme--data-gates — ledger Task 1: assigned (1m)"
out=$(cd "$FDP" && WORKSPACE_NOW=$((mt + 1800)) ws list | tail -n 1)
has "list: owner, tmux, ledger age and waiting — waiting" "$out" "ledger Task 1: assigned (30m) — waiting"
ws_beat s-lane-000001 200
out=$(cd "$FDP" && WORKSPACE_NOW=$((mt + 60)) ws list | tail -n 1)
has "list: owner, tmux, ledger age and waiting — gone" "$out" "— owner gone —"

out=$(cd "$FDP" && ws_outside plan "$GATES"); rc=$?
check "ws_outside: refused outside, silent inside — the primary" "$rc:$out" \
  "0:$GATES belongs to the programme of workspace $WT ($DATA); run this there"
out=$(cd "$WT" && ws_outside plan "$GATES"); rc=$?
out2=$(cd "$LANE" && ws_outside plan "$GATES"); rc2=$?
check "ws_outside: refused outside, silent inside — the workspace and its lane" "$rc:$out:$rc2:$out2" "1::1:"
mv "$WT/.dagents/sdd/workspace.json" "$TMP/fd-workspace.json"
out=$(cd "$FDP" && ws_outside plan "$GATES"); rc=$?
check "ws_outside: refused outside, silent inside — no record" "$rc:$out" "1:"
mv "$TMP/fd-workspace.json" "$WT/.dagents/sdd/workspace.json"

# --- create ---
# created DIR — "<worktrees> <feat/ branches>" of the repository at DIR.
created() { printf '%s %s' "$(git -C "$1" worktree list --porcelain | grep -c '^worktree ')" "$(git -C "$1" branch --list 'feat/*' | grep -c .)"; }
# refused NAME DIR WANT_MESSAGE WANT_CREATED ARGS… — create in DIR exits 4
# with the message on stderr and leaves the repository as WANT_CREATED.
refused() {
  local name=$1 dir=$2 msg=$3 want=$4 err rc
  shift 4
  err=$(cd "$dir" && ws create "$@" 2>&1 >/dev/null); rc=$?
  check "create refuses and creates nothing — $name" "$rc:$err:$(created "$(cd "$dir" && git rev-parse --show-toplevel)")" "4:workspace: $msg:$want"
}
ws_repo "$TMP/c1"
out=$(cd "$TMP/c1" && ws --session s-ws-00000001 create --programme "$DATA"); rc=$?
C1W=$(ws_native "$TMP/c1-data-programme")
check "create --programme: worktree, branch and record — output" "$rc:$out" \
  "0:workspace $C1W
branch feat/data-programme
base main"
check "create --programme: worktree, branch and record — listed on its branch" \
  "$(git -C "$TMP/c1" worktree list --porcelain | grep -A2 "^worktree $C1W$" | sed -n 's/^branch //p')" \
  "refs/heads/feat/data-programme"
check "create --programme: worktree, branch and record — record" \
  "$(jq -r '[.programme, .branch, .featureBase, .primary] | join(" ")' < "$TMP/c1-data-programme/.dagents/sdd/workspace.json")" \
  "$DATA feat/data-programme main $(ws_native "$TMP/c1")"
log=$(cat "$TMP/c1-data-programme/.dagents/workspace.log")
check "create --programme: worktree, branch and record — one log line" \
  "$(grep -c . <<<"$log"):$(awk -F'\t' '{ print $3 " " $4 }' <<<"$log")" "1:s-ws-00000001 ok"
check "create --programme: worktree, branch and record — status idle" \
  "$(cd "$TMP/c1-data-programme" && ws status | tail -n 1)" "busy no"

refused "inside a linked worktree" "$TMP/c1-data-programme" "run create in the primary checkout $(ws_native "$TMP/c1")" "2 1" --programme "$DATA"
refused "a second create" "$TMP/c1" "$DATA already has workspace $C1W" "2 1" --programme "$DATA"
ws_repo "$TMP/c3"
printf '# New\n' > "$TMP/c3/docs/dagents/registers/new.md"
refused "an untracked programme" "$TMP/c3" \
  "docs/dagents/registers/new.md is not tracked at main; git add -f docs/dagents/registers/new.md and commit it on main" "1 0" \
  --programme docs/dagents/registers/new.md
ws_repo "$TMP/c5"
git -C "$TMP/c5" worktree add -q ../c5-other -b other
mkdir -p "$TMP/c5-other/docs/dagents/plans"
printf '%s\n' '# Gates' '' '**Spec:** docs/dagents/specs/data-gates-design.md' '' '### Task 1: gates' > "$TMP/c5-other/$GATES"
ws_ledger "$TMP/c5-other" "$GATES" "Task 1: assigned"
refused "an unfinished plan of the programme" "$TMP/c5" \
  "plan $GATES is unfinished in $(ws_native "$TMP/c5-other"); finish it there, then run create again" "2 0" --programme "$DATA"
ws_repo "$TMP/c6"
mkdir -p "$TMP/c6/docs/dagents/plans"
printf '%s\n' '# Gates' '' '**Spec:** docs/dagents/specs/data-gates-design.md' '' '### Task 1: gates' > "$TMP/c6/$GATES"
ws_claim "$TMP/c6" 2026-11-29-data-gates abcdef12-live-claim
ws_beat abcdef12-live-claim 0
refused "a live claim of a plan of the programme" "$TMP/c6" \
  "plan $GATES is claimed by live session abcdef12; finish it there, then run create again" "1 0" --programme "$DATA"
ws_repo "$TMP/c7"
git -C "$TMP/c7" branch master
refused "no default branch" "$TMP/c7" "no default branch; pass --base" "1 0" --programme "$DATA"
ws_repo "$TMP/c8"
git -C "$TMP/c8" switch -q -c topic
refused "the primary off the default branch" "$TMP/c8" \
  "the primary is on topic, not the default branch main; pass --base" "1 0" --programme "$DATA"
ws_repo "$TMP/c9"
printf '* text=auto\n' > "$TMP/c9/.gitattributes"
git -C "$TMP/c9" commit -q -am 'other attributes'
refused "no merge=union attribute" "$TMP/c9" \
  "docs/dagents/plans/completed.md has no merge=union attribute in .gitattributes" "1 0" --programme "$DATA"

out=$(cd "$TMP/c8" && ws create --programme "$DATA" --base topic); rc=$?
check "create --base on another branch" "$rc:$(tail -n 1 <<<"$out")" "0:base topic"

ws_repo "$TMP/c10"
(cd "$TMP/c10" && ws create --new media --kind roadmap >/dev/null && ws create --new data --kind register >/dev/null)
check "create --new: kinds name the programme to write" \
  "$(jq -r .programme < "$TMP/c10-media/.dagents/sdd/workspace.json") $(jq -r .programme < "$TMP/c10-data/.dagents/sdd/workspace.json")" \
  "docs/dagents/roadmaps/media.md docs/dagents/registers/$(date +%Y-%m-%d)-data.md"
check "create --new: kinds name the programme to write — no file written" \
  "$(ls "$TMP/c10-media/docs/dagents/roadmaps" 2>/dev/null | grep -c .):$(ls "$TMP/c10/docs/dagents/roadmaps" 2>/dev/null | grep -c .)" "0:0"

git init -q -b main "$TMP/c11"
out=$(cd "$TMP/c11" && ws create --new data --kind register); rc=$?
check "create --new in a repository with no commit" \
  "$rc:$(git -C "$TMP/c11" log --oneline main | grep -c .):$(git -C "$TMP/c11" show main:.gitattributes):$(git -C "$TMP/c11-data" branch --show-current)" \
  "0:1:docs/dagents/plans/completed.md merge=union:feat/data"

git init -q -b main "$TMP/c12"
printf 'x\n' > "$TMP/c12/a.txt" && git -C "$TMP/c12" add a.txt && git -C "$TMP/c12" commit -q -m init
out=$(cd "$TMP/c12" && ws create --new data --kind register); rc=$?
check "create --new adds the attribute on the feature base" \
  "$rc:$(git -C "$TMP/c12" show --name-only --format= main):$(git -C "$TMP/c12" show main:.gitattributes)" \
  "0:.gitattributes:docs/dagents/plans/completed.md merge=union"
git init -q -b main "$TMP/c13"
mkdir -p "$TMP/c13/docs/dagents/registers" && cp "$TMP/c1/$DATA" "$TMP/c13/$DATA"
git -C "$TMP/c13" add -A && git -C "$TMP/c13" commit -q -m init
refused "--programme with no attribute" "$TMP/c13" \
  "docs/dagents/plans/completed.md has no merge=union attribute in .gitattributes" "1 0" --programme "$DATA"

git init -q -b main "$TMP/c14"
printf 'x\n' > "$TMP/c14/a.txt" && git -C "$TMP/c14" add a.txt && git -C "$TMP/c14" commit -q -m init
printf 'y\n' > "$TMP/c14/x.txt" && git -C "$TMP/c14" add x.txt
out=$(cd "$TMP/c14" && ws create --new data --kind register); rc=$?
check "create --new leaves staged files out of the attribute commit" \
  "$rc:$(git -C "$TMP/c14" show --name-only --format= main):$(git -C "$TMP/c14" diff --cached --name-only)" "0:.gitattributes:x.txt"

# --- outside guards: plans, specs and handoffs ---
SCRIPTS="$HERE/../../plugins/dagents/scripts"
GP="$TMP/gd"
GUARD=docs/dagents/plans/2026-11-29-guard.md
GSPEC=docs/dagents/specs/data-gates-design.md
ws_repo "$GP"
mkdir -p "$GP/docs/dagents/plans"
printf '%s\n' '# Guard' '' "**Spec:** $GSPEC" '' '### Task 1: guard' '' '- [ ] **Step 1: guard**' > "$GP/$GUARD"
git -C "$GP" add "$GUARD" && git -C "$GP" commit -q -m plan
git -C "$GP" worktree add -q ../gd-data-programme -b feat/data-programme
ws_hand "$TMP/gd-data-programme" "$DATA"
GWS=$(ws_native "$(top "$TMP/gd-data-programme")")
GL=$(ws_lane_hand "$GWS" "$GUARD")
gline="$GUARD belongs to the programme of workspace $GWS ($DATA); run this there"
# run_in DIR CMD… — CMD in DIR as no session; stderr goes to $TMP/err.
run_in() { local dir=$1; shift; (cd "$dir" && env -u CLAUDE_CODE_SESSION_ID -u AR_SESSION "$@" 2>"$TMP/err"); }

# dagents opens a task with task-step start (it has no task-brief --open).
run_in "$GP" bash "$SCRIPTS/task-step" start "$GUARD" 1 --inline >/dev/null; rc=$?
check "task-step start is refused outside the workspace — the primary" \
  "$rc:$(cat "$TMP/err"):$([ -e "$GP/.dagents/sdd/2026-11-29-guard/task-1-step.json" ] && echo state || echo none)" \
  "4:task-step: $gline:none"
run_in "$GL" bash "$SCRIPTS/task-step" start "$GUARD" 1 --inline >/dev/null; rc=$?
check "task-step start is refused outside the workspace — the lane" \
  "$rc:$([ -e "$GL/.dagents/sdd/2026-11-29-guard/task-1-step.json" ] && echo state || echo none)" "0:state"

hmark="<!-- next-step: kind=plan key=2026-11-29-guard session=- done=0 closed=0 subject=$GUARD at=1 -->"
mkdir -p "$GP/.dagents/handoff" "$GWS/.dagents/handoff"
printf '# Handoff\n%s\n' "$hmark" > "$GP/.dagents/handoff/2026-11-29-guard.md"
printf '# Handoff\n%s\n' "$hmark" > "$GWS/.dagents/handoff/2026-11-29-guard.md"
run_in "$GP" env CLAUDE_CODE_SESSION_ID=s-claim-000001 bash "$SCRIPTS/handoff" claim "$GP/.dagents/handoff/2026-11-29-guard.md" >/dev/null; rc=$?
check "handoff claim is refused outside the workspace — the primary" \
  "$rc:$(cat "$TMP/err"):$([ -e "$GP/.dagents/handoff/claims/2026-11-29-guard" ] && echo claim || echo none)" \
  "4:handoff: $gline:none"
out=$(run_in "$GWS" env CLAUDE_CODE_SESSION_ID=s-claim-000001 bash "$SCRIPTS/handoff" claim "$GWS/.dagents/handoff/2026-11-29-guard.md"); rc=$?
check "handoff claim is refused outside the workspace — the workspace" \
  "$rc:$out:$(sed -n 1p "$GP/.dagents/handoff/claims/2026-11-29-guard" 2>/dev/null)" "0:claimed 2026-11-29-guard:session=s-claim-000001"

ws_beat s-guard-000001 0
run_in "$GP" bash "$SCRIPTS/auto-run" --session s-guard-000001 start --spec "$GSPEC" --isolation in-place >/dev/null; rc=$?
check "auto-run start is refused outside the workspace — the primary" \
  "$rc:$(cat "$TMP/err"):$(find "$GP/.dagents/sdd/auto-run" -name '*.json' 2>/dev/null | grep -c .)" \
  "4:auto-run: $GSPEC belongs to the programme of workspace $GWS ($DATA); run this there:0"
run_in "$GWS" bash "$SCRIPTS/auto-run" --session s-guard-000001 start --spec "$GSPEC" --isolation in-place >/dev/null; rc=$?
check "auto-run start is refused outside the workspace — the workspace" \
  "$rc:$(find "$GP/.dagents/sdd/auto-run" -name '*.json' 2>/dev/null | grep -c .)" "0:1"

rm "$GWS/.dagents/sdd/workspace.json"
run_in "$GP" bash "$SCRIPTS/task-step" start "$GUARD" 1 --inline --on-default-branch >/dev/null; rc=$?
check "the refusal lifts once the record is gone" \
  "$rc:$([ -e "$GP/.dagents/sdd/2026-11-29-guard/task-1-step.json" ] && echo state || echo none)" "0:state"

# --- merge ---
MPLAN=docs/dagents/plans/2026-11-29-p.md
MQ=docs/dagents/plans/2026-11-29-q.md
LOCKFL="$SCRIPTS/finish-lock"
# mg_group NAME [conflict] — a primary at $TMP/NAME with a created data
# workspace MW on feat/data-programme, a lane ML of plan Q with one commit, and
# plan P cut in place in MW as plan/p with one commit; MAIN is main's head.
# With conflict, plan/p and feat/data-programme change the same register line.
mg_group() {
  MP="$TMP/$1"
  ws_repo "$MP"
  mkdir -p "$MP/docs/dagents/plans"
  printf '%s\n' '# P' '' "**Spec:** $GSPEC" '' '### Task 1: p' > "$MP/$MPLAN"
  printf '%s\n' '# Q' '' "**Spec:** $GSPEC" '' '### Task 1: q' > "$MP/$MQ"
  git -C "$MP" add -A && git -C "$MP" commit -q -m plans
  MAIN=$(git -C "$MP" rev-parse main)
  (cd "$MP" && ws --session s-m-00000001 create --programme "$DATA" >/dev/null)
  MW=$(ws_native "$(top "$MP-data-programme")")
  ML=$(ws_lane_hand "$MW" "$MQ")
  printf 'q\n' > "$ML/q.txt" && git -C "$ML" add q.txt && git -C "$ML" commit -q -m q
  local start
  start=$(git -C "$MW" rev-parse HEAD)
  if [ "${2:-}" = conflict ]; then
    sed -i 's/| data gates | \(.*\) | open | - |/| data gates | \1 | open | workspace |/' "$MW/$DATA"
    git -C "$MW" commit -q -am 'workspace edit'
  fi
  (cd "$MW" && bash "$SCRIPTS/plan-worktree" cut plan/p "$start" --plan "$MPLAN" >/dev/null)
  if [ "${2:-}" = conflict ]; then
    sed -i 's/| data gates | \(.*\) | open | - |/| data gates | \1 | open | plan |/' "$MW/$DATA"
    git -C "$MW" commit -q -am 'plan edit'
  else
    printf 'p\n' > "$MW/p.txt" && git -C "$MW" add p.txt && git -C "$MW" commit -q -m p
  fi
}
lock_state() { jq -r '[.state, .checkout] | join(" ")' < "$MP/.dagents/sdd/finish-lock.json" 2>/dev/null; }
lock_status() { (cd "$MP" && bash "$LOCKFL" status 2>&1); }
ws_beat s-m-00000001 0

mg_group m1
out=$(cd "$MW" && ws --session s-m-00000001 merge --plan "$MPLAN"); rc=$?
check "merge: a plan cut in place merges into the workspace branch — output" "$rc:$out" \
  "0:merged plan/p into feat/data-programme at $(git -C "$MW" rev-parse --short=7 HEAD)"
check "merge: a plan cut in place merges into the workspace branch — branch and history" \
  "$(git -C "$MW" branch --show-current):$(git -C "$MW" merge-base --is-ancestor plan/p feat/data-programme && echo contains)" \
  "feat/data-programme:contains"
check "merge: a plan cut in place merges into the workspace branch — the lock stays held" "$(lock_state)" "held $MW"
(cd "$MP" && bash "$LOCKFL" --session s-m-00000001 release >/dev/null 2>&1)
check "merge: a plan cut in place merges into the workspace branch — released, main untouched" \
  "$(lock_status):$(git -C "$MP" rev-parse main)" "finish-lock: free:$MAIN"

out=$(cd "$MW" && ws --session s-m-00000001 merge --plan "$MQ"); rc=$?
check "merge: a lane plan merges from its lane branch" \
  "$rc:$out:$(git -C "$MW" merge-base --is-ancestor feat/data-programme--q feat/data-programme && echo contains)" \
  "0:merged feat/data-programme--q into feat/data-programme at $(git -C "$MW" rev-parse --short=7 HEAD):contains"
(cd "$MP" && bash "$LOCKFL" --session s-m-00000001 release >/dev/null 2>&1)

printf 'q2\n' > "$ML/q.txt" && git -C "$ML" commit -q -am q2
ws_beat s-hold-0000001 0
(cd "$MP" && bash "$LOCKFL" --session s-hold-0000001 take >/dev/null 2>&1)
head_before=$(git -C "$MW" rev-parse feat/data-programme)
err=$(cd "$MW" && WORKSPACE_LOCK_WAIT=0 ws --session s-m-00000001 merge --plan "$MQ" 2>&1 >/dev/null); rc=$?
check "merge: refused while another checkout holds the finish lock" \
  "$rc:$(grep -c 's-hold-0' <<<"$err"):$(git -C "$MW" rev-parse feat/data-programme)" "4:1:$head_before"
(cd "$MP" && bash "$LOCKFL" --session s-hold-0000001 release >/dev/null 2>&1)

mg_group m2
mkdir -p "$MP/.dagents/sdd/auto-run"
own_run() { jq -n --arg ws "$MW" --arg plan "$1" '{runId: "r-own", active: true, session: "s-ar-00000001", isolation: "in-place",
  startCheckout: $ws, workspace: $ws, plan: $plan, phase: "execute"}' > "$MP/.dagents/sdd/auto-run/r-own.json"; }
own_run "$MPLAN"
ws_beat s-ar-00000001 0
out=$(cd "$MW" && ws --session s-m-00000001 merge --plan "$MPLAN" 2>&1); rc=$?
check "merge: the plan's own auto run does not make the workspace busy — its own plan" "$rc:${out%% at *}" \
  "0:merged plan/p into feat/data-programme"
(cd "$MP" && bash "$LOCKFL" --session s-m-00000001 release >/dev/null 2>&1)
own_run docs/dagents/plans/2026-11-29-other.md
err=$(cd "$MW" && ws --session s-m-00000001 merge --plan "$MPLAN" 2>&1 >/dev/null); rc=$?
check "merge: the plan's own auto run does not make the workspace busy — another plan" "$rc:$err" \
  "6:workspace: $MW is busy: auto run r-own is active here"
rm -f "$MP/.dagents/sdd/auto-run/r-own.json"

mg_group m3 conflict
heads=$(git -C "$MW" rev-parse plan/p feat/data-programme)
err=$(cd "$MW" && ws --session s-m-00000001 merge --plan "$MPLAN" 2>&1 >/dev/null); rc=$?
check "merge: a conflict aborts and lists the paths — exit and paths" "$rc:$err" \
  "4:workspace: merging plan/p into feat/data-programme conflicts in:
$DATA"
check "merge: a conflict aborts and lists the paths — heads, branch, no merge, lock free" \
  "$(git -C "$MW" rev-parse plan/p feat/data-programme | tr '\n' ' '):$(git -C "$MW" branch --show-current):$(git -C "$MW" rev-parse -q --verify MERGE_HEAD || echo none):$(lock_status)" \
  "$(tr '\n' ' ' <<<"$heads"):plan/p:none:finish-lock: free"

git -C "$MW" switch -q feat/data-programme
ws_ledger "$MW" "$MPLAN"
err=$(cd "$MW" && ws --session s-m-00000001 merge --plan "$MQ" 2>&1 >/dev/null); rc=$?
check "merge: refused while the workspace is busy with another plan" "$rc:$err" \
  "6:workspace: $MW is busy: plan $MPLAN has an unfinished ledger"

mg_group m4
mkdir -p "$TMP/gw"
printf '#!/usr/bin/env bash\n[ "${1:-}" != pull ] || echo pull >> %q\nexec %q "$@"\n' "$TMP/gw/pulls" "$(command -v git)" > "$TMP/gw/git"
chmod +x "$TMP/gw/git"
out=$(cd "$MW" && PATH="$TMP/gw:$PATH" ws --session s-m-00000001 merge --plan "$MPLAN"); rc=$?
check "merge: pulls only with an upstream — no upstream" "$rc:${out%% at *}:$(cat "$TMP/gw/pulls" 2>/dev/null | grep -c pull)" \
  "0:merged plan/p into feat/data-programme:0"
(cd "$MP" && bash "$LOCKFL" --session s-m-00000001 release >/dev/null 2>&1)
git init -q --bare "$TMP/m4-origin.git"
git -C "$MW" remote add origin "$TMP/m4-origin.git"
git -C "$MW" push -q -u origin feat/data-programme 2>/dev/null
git clone -q -b feat/data-programme "$TMP/m4-origin.git" "$TMP/m4-clone" 2>/dev/null
printf 'up\n' > "$TMP/m4-clone/up.txt" && git -C "$TMP/m4-clone" add up.txt && git -C "$TMP/m4-clone" commit -q -m up
git -C "$TMP/m4-clone" push -q origin feat/data-programme 2>/dev/null
up=$(git -C "$TMP/m4-clone" rev-parse HEAD)
git -C "$MW" fetch -q origin
out=$(cd "$MW" && PATH="$TMP/gw:$PATH" ws --session s-m-00000001 merge --plan "$MQ"); rc=$?
check "merge: pulls only with an upstream — the upstream's commit" \
  "$rc:${out%% at *}:$(git -C "$MW" merge-base --is-ancestor "$up" feat/data-programme && echo contains):$(grep -c pull "$TMP/gw/pulls")" \
  "0:merged feat/data-programme--q into feat/data-programme:contains:1"
(cd "$MP" && bash "$LOCKFL" --session s-m-00000001 release >/dev/null 2>&1)

# --- lane open ---
LQ=docs/dagents/plans/2026-11-29-q.md
# ln_group NAME — a primary at $TMP/NAME holding plan Q of the data programme
# and its created workspace LW.
ln_group() {
  LP="$TMP/$1"
  ws_repo "$LP"
  mkdir -p "$LP/docs/dagents/plans"
  printf '%s\n' '# Q' '' "**Spec:** $GSPEC" '' '**Execution:** inline — `claude --model opus --effort high` — one task' '' \
    '### Task 1: q' '' '- [ ] **Step 1: q**' > "$LP/$LQ"
  git -C "$LP" add -A && git -C "$LP" commit -q -m plan
  (cd "$LP" && ws --session s-l-00000001 create --programme "$DATA" >/dev/null)
  LW=$(ws_native "$(top "$LP-data-programme")")
}
wtcount() { git -C "$1" worktree list --porcelain | grep -c '^worktree '; }
lrec() { jq -r '[.kind, .madeFor, .workspace, (.tmux | tostring)] | join(" ")' < "$1/.dagents/sdd/worktree.json"; }
ws_beat s-l-00000001 0
stub_tmux "$TMP/lt"

ln_group l1
LLANE="$(dirname "$LW")/$(basename "$LW")--q"
out=$(cd "$LW" && PATH="$TMP/lt/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ"); rc=$?
LH="$LLANE/.dagents/handoff/2026-11-29-q.md"
check "lane open makes a made worktree off the workspace branch — the lines" "$rc:$(sed -n 1,3p <<<"$out")" \
  "0:lane $LLANE
branch feat/data-programme--q
handoff $LH"
check "lane open makes a made worktree off the workspace branch — the launch block" \
  "$(grep -c '^Launch in ' <<<"$out"):$(grep -c '^Paste as the first prompt:$' <<<"$out")" "1:1"
check "lane open makes a made worktree off the workspace branch — branch start and record" \
  "$(git -C "$LW" rev-parse feat/data-programme--q):$(lrec "$LLANE")" \
  "$(git -C "$LW" rev-parse feat/data-programme):made 2026-11-29-q $LW null"
check "lane open makes a made worktree off the workspace branch — the handoff names Q" \
  "$([ -f "$LH" ] && echo file):$(tr -d '\r' < "$LH" 2>/dev/null | awk 'f == 0 && /^Paste as the first prompt:/ { f = 1; next } f == 1 && /^```/ { f = 2; next } f == 2 && /^```/ { exit } f == 2' | grep -c "$LQ")" "file:1"

name="--launch with tmux starts a session named after the lane"
if windows; then skip_tmux "$name"; else
  out=$(cd "$LW" && PATH="$TMP/lt/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch); rc=$?
  argv=$(cat "$TMP/lt/tmux.argv")
  lprompt=$(tr -d '\r' < "$LH" | awk 'f == 0 && /^Paste as the first prompt:/ { f = 1; next } f == 1 && /^```/ { f = 2; next } f == 2 && /^```/ { exit } f == 2')
  pf=$(tail -n 1 <<<"$argv" | sed -E 's/.*\$\(cat ([^ ]+) &&.*/\1/')
  check "$name — attach line and record" "$rc:$(tail -n 1 <<<"$out"):$(lrec "$LLANE")" \
    "0:attach: tmux attach -t l1-data-programme--q:made 2026-11-29-q $LW l1-data-programme--q"
  check "$name — argv" "$(grep -A1 -x -- -s <<<"$argv" | tail -n 1):$(grep -A1 -x -- -c <<<"$argv" | tail -n 1):$(tail -n 1 <<<"$argv")" \
    "l1-data-programme--q:$LLANE:claude --model opus --effort high \"\$(cat $pf && rm -f $pf)\""
  check "$name — the prompt file holds the handoff's first prompt" "$(cat "$pf")" "$lprompt"
fi

name="--launch without tmux exits 5 and prints the launch block"
if windows; then skip_tmux "$name"; else
  ln_group l2
  mkdir -p "$TMP/notmux"
  IFS=: read -ra pdirs <<<"$PATH"
  for d in "${pdirs[@]}"; do [ -d "$d" ] && ln -s "$d"/* "$TMP/notmux/" 2>/dev/null; done
  rm -f "$TMP/notmux/tmux"
  out=$(cd "$LW" && PATH="$TMP/notmux" ws --session s-l-00000001 lane open --plan "$LQ" --launch); rc=$?
  check "$name" "$rc:$(grep -c '^Launch in ' <<<"$out"):$(grep -c '^Paste as the first prompt:$' <<<"$out"):$(lrec "$(dirname "$LW")/$(basename "$LW")--q")" \
    "5:1:1:made 2026-11-29-q $LW null"
fi

name="--launch refuses a launch command that is not a plain claude or codex launch"
if windows; then skip_tmux "$name"; else
  ln_group l5
  sed -i 's/`claude --model opus --effort high`/`claude --model opus;touch${IFS}INJECTED --effort high`/' "$LW/$LQ"
  git -C "$LW" commit -q -am 'odd execution line'
  stub_tmux "$TMP/lt5"
  err=$(cd "$LW" && PATH="$TMP/lt5/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch 2>&1 >/dev/null); rc=$?
  check "$name" "$rc:$(grep -c 'is not a plain claude or codex launch' <<<"$err"):$([ -e "$TMP/lt5/tmux.argv" ] && echo argv || echo none)" "4:1:none"
fi

ln_group l3
ws_claim "$LP" 2026-11-29-q s-own-0000001
ws_beat s-own-0000001 0
n=$(wtcount "$LP")
err=$(cd "$LW" && PATH="$TMP/lt/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" 2>&1 >/dev/null); rc=$?
check "refused while Q has a live owner" "$rc:$err:$(wtcount "$LP")" \
  "4:workspace: plan $LQ has a live owner (session s-own-00):$n"

name="a lane whose claim is gone is reused"
if windows; then skip_tmux "$name"; else
  ln_group l4
  stub_tmux "$TMP/lt4"
  (cd "$LW" && PATH="$TMP/lt4/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch >/dev/null)
  ws_claim "$LP" 2026-11-29-q s-gone-000001
  ws_beat s-gone-000001 200
  n=$(wtcount "$LP")
  out=$(cd "$LW" && PATH="$TMP/lt4/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch); rc=$?
  check "$name" "$rc:$(wtcount "$LP"):$(grep -cx new-session "$TMP/lt4/tmux.argv")" "0:$n:2"
fi

# --- sync ---
# sy_group NAME — a primary at $TMP/NAME and its created data workspace SW;
# main then gains one commit, MAINC.
sy_group() {
  SP="$TMP/$1"
  ws_repo "$SP"
  (cd "$SP" && ws --session s-s-00000001 create --programme "$DATA" >/dev/null)
  SW=$(ws_native "$(top "$SP-data-programme")")
  printf 'main\n' > "$SP/main.txt" && git -C "$SP" add main.txt && git -C "$SP" commit -q -m 'main moves'
  MAINC=$(git -C "$SP" rev-parse main)
}
ws_beat s-s-00000001 0
mkdir -p "$TMP/sg"
printf '#!/usr/bin/env bash\necho "$*" >> %q\nexec %q "$@"\n' "$TMP/sg/calls" "$(command -v git)" > "$TMP/sg/git"
chmod +x "$TMP/sg/git"

sy_group s1
out=$(cd "$SW" && PATH="$TMP/sg:$PATH" ws --session s-s-00000001 sync); rc=$?
check "sync merges the local feature base without fetching — merged" \
  "$rc:$out:$(git -C "$SW" merge-base --is-ancestor "$MAINC" feat/data-programme && echo contains):$(grep -cE '^merge ' "$TMP/sg/calls" | sed 's/^[1-9][0-9]*$/merged/'):$(grep -cwE 'fetch|pull' "$TMP/sg/calls")" \
  "0:synced main into feat/data-programme at $(git -C "$SW" rev-parse --short=7 HEAD):contains:merged:0"
out=$(cd "$SW" && ws --session s-s-00000001 sync); rc=$?
check "sync merges the local feature base without fetching — again" "$rc:$out:$(cd "$SP" && bash "$LOCKFL" status)" \
  "0:already up to date:finish-lock: free"

sy_group s2
sed -i 's/| data gates | \(.*\) | open | - |/| data gates | \1 | open | main |/' "$SP/$DATA" && git -C "$SP" commit -q -am 'main edit'
sed -i 's/| data gates | \(.*\) | open | - |/| data gates | \1 | open | workspace |/' "$SW/$DATA" && git -C "$SW" commit -q -am 'workspace edit'
head_before=$(git -C "$SW" rev-parse HEAD)
err=$(cd "$SW" && ws --session s-s-00000001 sync 2>&1 >/dev/null); rc=$?
check "a conflicting sync is aborted" \
  "$rc:$err:$(git -C "$SW" rev-parse HEAD):$(git -C "$SW" rev-parse -q --verify MERGE_HEAD || echo none):$(cd "$SP" && bash "$LOCKFL" status)" \
  "4:workspace: merging main into feat/data-programme conflicts in:
$DATA:$head_before:none:finish-lock: free"

sy_group s3
head_before=$(git -C "$SW" rev-parse feat/data-programme)
git -C "$SW" switch -q -c plan/p
err=$(cd "$SW" && ws --session s-s-00000001 sync 2>&1 >/dev/null); rc=$?
check "sync is refused while the workspace or a lane is busy — off the branch" \
  "$rc:$err:$(git -C "$SW" rev-parse feat/data-programme)" "6:workspace: sync refused: off the workspace branch (on plan/p):$head_before"
git -C "$SW" switch -q feat/data-programme
ws_ledger "$SW" "$MPLAN"
err=$(cd "$SW" && ws --session s-s-00000001 sync 2>&1 >/dev/null); rc=$?
check "sync is refused while the workspace or a lane is busy — a ledger" \
  "$rc:$err:$(git -C "$SW" rev-parse feat/data-programme)" "6:workspace: sync refused: plan $MPLAN has an unfinished ledger:$head_before"
rm -rf "$SW/.dagents/sdd/2026-11-29-p"
SL=$(ws_lane_hand "$SW" "$MQ")
ws_ledger "$SL" "$MQ"
err=$(cd "$SW" && ws --session s-s-00000001 sync 2>&1 >/dev/null); rc=$?
check "sync is refused while the workspace or a lane is busy — a lane" \
  "$rc:$err:$(git -C "$SW" rev-parse feat/data-programme)" "6:workspace: sync refused: lane $SL: plan $MQ has an unfinished ledger:$head_before"

# --- check-finish and remove ---
# fr_group NAME — a primary FP at $TMP/NAME and its created data workspace FW.
fr_group() {
  FP=$(ws_native "$(mkdir -p "$TMP/$1" && cd "$TMP/$1" && pwd)")
  ws_repo "$FP"
  (cd "$FP" && ws --session s-f-00000001 create --programme "$DATA" >/dev/null)
  FW=$(ws_native "$(top "$FP-data-programme")")
}
# kept DIR — the workspace's worktree, branch and record are all still there.
kept() {
  printf '%s %s %s' "$([ -d "$1" ] && echo tree || echo no-tree)" \
    "$(git -C "$FP" show-ref -q --verify refs/heads/feat/data-programme && echo branch || echo no-branch)" \
    "$([ -f "$1/.dagents/sdd/workspace.json" ] && echo record || echo no-record)"
}
ws_beat s-f-00000001 0

fr_group f1
out=$(cd "$FW" && ws --session s-f-00000001 check-finish); rc=$?
check "check-finish prints branch and base when idle" "$rc:$out" "0:branch feat/data-programme
base main"

FL=$(ws_lane_hand "$FW" "$MQ")
err=$(cd "$FW" && ws --session s-f-00000001 check-finish 2>&1 >/dev/null); rc=$?
check "check-finish names its blocker — a lane" "$rc:$err" "4:workspace: check-finish: lane $FL is open (plan $MQ)"
fr_group f2
git -C "$FW" switch -q -c plan/p
err=$(cd "$FW" && ws --session s-f-00000001 check-finish 2>&1 >/dev/null); rc=$?
check "check-finish names its blocker — busy" "$rc:$err" \
  "4:workspace: check-finish: busy — off the workspace branch (on plan/p)"

fr_group f3
printf 'w\n' > "$FW/w.txt" && git -C "$FW" add w.txt && git -C "$FW" commit -q -m w
git -C "$FP" merge -q --no-edit feat/data-programme
mkdir -p "$FW/.dagents/sdd/notes" && printf 'x\n' > "$FW/.dagents/sdd/notes/x"
PARKED="$FP/.dagents/removed-worktrees/$(basename "$FW")"
out=$(cd "$FP" && ws --session s-f-00000001 remove); rc=$?
check "remove after the merge deletes the workspace and parks its state — output" "$rc:$out" \
  "0:removed $FW
state moved to $PARKED (3 files)"
check "remove after the merge deletes the workspace and parks its state — gone" \
  "$(kept "$FW"):$(git -C "$FP" worktree list --porcelain | grep -c '^worktree ')" "no-tree no-branch no-record:1"
check "remove after the merge deletes the workspace and parks its state — parked" \
  "$(cd "$PARKED" && find . -type f | sort | tr '\n' ' '):$(jq -r .branch < "$PARKED/sdd/workspace.json"):$(tail -n 1 "$PARKED/workspace.log" | cut -f 2,4)" \
  "./sdd/notes/x ./sdd/workspace.json ./workspace.log :feat/data-programme:remove	ok"

fr_group f3r
printf 'w\n' > "$FW/w.txt" && git -C "$FW" add w.txt && git -C "$FW" commit -q -m w
git -C "$FP" merge -q --no-edit feat/data-programme
mkdir -p "$FW/.dagents/sdd/notes" && printf 'x\n' > "$FW/.dagents/sdd/notes/x"
git -C "$FP" worktree lock "$FW"
err=$(cd "$FP" && ws --session s-f-00000001 remove 2>&1 >/dev/null); rc=$?
check "remove: a removal git refuses moves the parked state back" \
  "$rc:$(grep -c '^workspace: cannot remove ' <<<"$err"):$(kept "$FW"):$(cat "$FW/.dagents/sdd/notes/x" 2>/dev/null):$([ -e "$FP/.dagents/removed-worktrees/$(basename "$FW")" ] && echo parked || echo none):$(tail -n 1 "$FW/.dagents/workspace.log" | cut -f 4 | cut -c 1-7)" \
  "4:1:tree branch record:x:none:exit 4:"
git -C "$FP" worktree unlock "$FW"

fr_group f4
printf 'w\n' > "$FW/w.txt" && git -C "$FW" add w.txt && git -C "$FW" commit -q -m w
err=$(cd "$FP" && ws --session s-f-00000001 remove 2>&1 >/dev/null); rc=$?
check "remove is refused until the branch is merged" \
  "$rc:$err:$(kept "$FW"):$([ -e "$FP/.dagents/removed-worktrees" ] && echo parked || echo none)" \
  "4:workspace: feat/data-programme is not merged into main; finish the feature first, or pass --discard to delete feat/data-programme and its 1 unmerged commits:tree branch record:none"

out=$(cd "$FP" && ws --session s-f-00000001 remove --discard "$FW"); rc=$?
check "--discard removes and parks an unmerged workspace" \
  "$rc:$out:$(kept "$FW"):$(jq -r .programme < "$FP/.dagents/removed-worktrees/$(basename "$FW")/sdd/workspace.json")" \
  "0:removed $FW
state moved to $FP/.dagents/removed-worktrees/$(basename "$FW") (2 files):no-tree no-branch no-record:$DATA"

fr_group f5
FL=$(ws_lane_hand "$FW" "$MQ")
err=$(cd "$FP" && ws --session s-f-00000001 remove 2>&1 >/dev/null); rc=$?
check "remove: refused with a lane open or uncommitted files — a lane" "$rc:$err:$(kept "$FW"):$([ -d "$FL" ] && echo lane)" \
  "4:workspace: lane $FL of $FW is open (plan $MQ); finish its plan first, then run remove again:tree branch record:lane"
fr_group f6
printf 'u\n' > "$FW/u.txt"
err=$(cd "$FP" && ws --session s-f-00000001 remove 2>&1 >/dev/null); rc=$?
check "remove: refused with a lane open or uncommitted files — uncommitted" "$rc:$err:$(kept "$FW"):$([ -f "$FW/u.txt" ] && echo file)" \
  "4:workspace: uncommitted files in $FW; commit or delete them, then run remove again:
?? u.txt:tree branch record:file"

# --- final review: refusals, failure paths and guards ---
fr_group r1
(cd "$FP" && ws --session s-f-00000001 create --new other --kind register >/dev/null)
err=$(cd "$FP" && ws remove 2>&1 >/dev/null); rc=$?
check "remove: two workspaces and no path — exit 2, both kept" "$rc:$(head -n 1 <<<"$err"):$(kept "$FW")" \
  "2:workspace: 2 workspaces; pass the one to remove::tree branch record"
err=$(cd "$FP" && ws remove "$TMP" 2>&1 >/dev/null); rc=$?
check "remove: a path that is not a workspace — exit 3, kept" "$rc:$err:$(kept "$FW")" \
  "3:workspace: $TMP is not a workspace of $FP:tree branch record"
err=$(cd "$FW" && ws remove 2>&1 >/dev/null); rc=$?
check "remove: run from a workspace — exit 4, kept" "$rc:$err:$(kept "$FW")" \
  "4:workspace: run remove in the primary checkout $FP:tree branch record"
ws_repo "$TMP/z0"
err=$(cd "$TMP/z0" && ws remove 2>&1 >/dev/null); rc=$?
check "remove: no workspace — exit 3" "$rc:$err" "3:workspace: no workspace in $(ws_native "$TMP/z0")"

fr_group r2
mkdir -p "$FP/.dagents/sdd/auto-run"
jq -n --arg ws "$FW" '{runId: "r-busy", active: true, session: "s-ar-00000002", isolation: "in-place",
  startCheckout: $ws, workspace: $ws, plan: "docs/dagents/plans/x.md", phase: "execute"}' > "$FP/.dagents/sdd/auto-run/r-busy.json"
ws_beat s-ar-00000002 0
err=$(cd "$FP" && ws remove --discard 2>&1 >/dev/null); rc=$?
check "remove --discard: refused while a live auto run uses the workspace" "$rc:$err:$(kept "$FW")" \
  "4:workspace: $FW is busy: auto run r-busy is active here; let that work end, then run remove again:tree branch record"
check "ws_busy: the plans it is told to except do not count" \
  "$(ws_busy "$FW" docs/dagents/plans/y.md docs/dagents/plans/x.md >/dev/null && echo busy || echo idle):$(ws_busy "$FW" docs/dagents/plans/y.md)" \
  "idle:auto run r-busy is active here"
rm -f "$FP/.dagents/sdd/auto-run/r-busy.json"

mg_group m9
git init -q --bare "$TMP/m9.git"
git -C "$MW" remote add origin "$TMP/m9.git"
git -C "$MW" push -q -u origin feat/data-programme 2>/dev/null
git clone -q -b feat/data-programme "$TMP/m9.git" "$TMP/m9-other" 2>/dev/null
commit_r() { printf '%s\n' "$2" > "$1/$2.txt" && git -C "$1" add "$2.txt" && git -C "$1" commit -q -m "$2"; }
commit_r "$TMP/m9-other" remote && git -C "$TMP/m9-other" push -q 2>/dev/null
git -C "$MW" update-ref refs/heads/feat/data-programme \
  "$(git -C "$MW" commit-tree -p feat/data-programme -m local 'feat/data-programme^{tree}')"
err=$(cd "$MW" && ws --session s-m-00000001 merge --plan "$MPLAN" 2>&1 >/dev/null); rc=$?
check "merge: a diverged upstream refuses the pull, returns to the branch and frees the lock" \
  "$rc:$(grep -c 'git pull --ff-only of feat/data-programme failed' <<<"$err"):$(git -C "$MW" branch --show-current):$(lock_status)" \
  "4:1:plan/p:finish-lock: free"

fr_group m10
git -C "$FW" branch b10
printf 'dirty\n' >> "$FW/$DATA"
before=$(git -C "$FW" rev-parse HEAD)
err=$(cd "$FW" && ws --session s-f-00000001 merge --plan docs/dagents/plans/2026-11-29-p.md --branch b10 2>&1 >/dev/null); rc=$?
check "merge: uncommitted tracked changes refuse it, head unchanged" "$rc:$err:$(git -C "$FW" rev-parse HEAD)" \
  "4:workspace: $FW has uncommitted tracked changes; commit or stash them, then run merge again:$before"
err=$(cd "$FW" && ws --session s-f-00000001 sync 2>&1 >/dev/null); rc=$?
check "sync: uncommitted tracked changes refuse it, head unchanged" "$rc:$(grep -c 'has uncommitted tracked changes' <<<"$err"):$(git -C "$FW" rev-parse HEAD)" \
  "4:1:$before"
git -C "$FW" checkout -q -- "$DATA"

fr_group g1
out=$(cd "$FP" && ws_outside register "$FW/$DATA"); rc=$?
check "ws_outside: an absolute path into the workspace is still owned" "$rc:$(grep -c "belongs to the programme of workspace $FW" <<<"$out")" "0:1"
cp "$FW/.dagents/sdd/workspace.json" "$TMP/g1.json"
printf '{not json' > "$FW/.dagents/sdd/workspace.json"
out=$(cd "$FP" && ws_outside register "$DATA"); rc=$?
check "ws_outside: an unreadable workspace record refuses, naming it" "$rc:$(grep -c "cannot read the record of workspace $FW" <<<"$out")" "0:1"
cp "$TMP/g1.json" "$FW/.dagents/sdd/workspace.json"
rm "$FP/$DATA"
err=$(cd "$FP" && bash "$SCRIPTS/register" set "$DATA" 1 done --note x 2>&1 >/dev/null); rc=$?
check "register set: the workspace refusal comes before the file check" "$rc:$(grep -c 'belongs to the programme' <<<"$err")" "4:1"
err=$(cd "$FP" && bash "$SCRIPTS/register" add "$DATA" "another row" 2>&1 >/dev/null); rc=$?
check "register add: the workspace refusal comes before the file check" "$rc:$(grep -c 'belongs to the programme' <<<"$err")" "4:1"
git -C "$FP" checkout -q -- "$DATA"
out=$(cd "$FW" && bash "$SCRIPTS/roadmap" status --line); rc=$?
check "roadmap status --line: no roadmap in an epic-register workspace prints nothing" "$rc:$out" "0:"

ws_repo "$TMP/g2"
mkdir -p "$TMP/g2/.dagents/sdd"
printf '{"programme":"x","branch":"evil"}\n' > "$TMP/g2/.dagents/sdd/workspace.json"
git -C "$TMP/g2" add -f .dagents/sdd/workspace.json && git -C "$TMP/g2" commit -q -m tracked
check "ws_top: a workspace record the repository tracks is no workspace" "$(ws_top "$TMP/g2" && echo ws || echo none)" "none"

ws_repo "$TMP/z9"
err=$(cd "$TMP/z9" && ws create --new ../x --kind roadmap 2>&1); rc=$?
check "create --new: a NAME with a path separator is refused, nothing created" "$rc:$(grep -c 'takes letters, digits' <<<"$err"):$(created "$TMP/z9")" "2:1:1 0"
printf 'docs/dagents/plans/completed.md merge=union -text\n' > "$TMP/z9/.gitattributes"
git -C "$TMP/z9" commit -q -am 'attribute with another flag'
out=$(cd "$TMP/z9" && ws --session s-z-00000009 create --programme "$DATA" 2>&1); rc=$?
check "create: an equivalent merge=union line is accepted and not appended again" \
  "$rc:$(grep -c merge=union "$TMP/z9/.gitattributes"):$(created "$TMP/z9")" "0:1:2 1"
ws_repo "$TMP/z10"
printf '#!/usr/bin/env bash\ncase " $* " in *" --arg programme "*) exit 1 ;; esac\nexec jq "$@"\n' > "$TMP/jq-fail"
chmod +x "$TMP/jq-fail"
err=$(cd "$TMP/z10" && DAGENTS_JQ="$TMP/jq-fail" ws --session s-z-00000010 create --programme "$DATA" 2>&1); rc=$?
check "create: a record it cannot write removes the worktree and branch it made" \
  "$rc:$(grep -c 'cannot write' <<<"$err"):$(created "$TMP/z10")" "1:1:1 0"

mg_group m11
own_lock() { (cd "$MP" && bash "$LOCKFL" --session s-hold-0000001 take >/dev/null 2>&1); }
ws_beat s-hold-0000001 0
own_lock
err=$(cd "$MW" && WORKSPACE_LOCK_WAIT=1 ws --session s-m-00000001 merge --plan "$MPLAN" 2>&1 >/dev/null); rc=$?
check "merge: a held lock is waited for aloud, then refused" "$rc:$(grep -c '^workspace: waiting up to 1s for the finish lock' <<<"$err")" "4:1"

# --- final review: lane open, create and sync refusals; parking and finish records ---
name="lane open --launch: a relaunch stops the stuck session it recorded and names the trust prompt"
if windows; then skip_tmux "$name"; else
  ln_group l7
  stub_tmux "$TMP/lt7"
  (cd "$LW" && PATH="$TMP/lt7/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch >/dev/null)
  out=$(cd "$LW" && PATH="$TMP/lt7/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch); rc=$?
  check "$name" "$rc:$(grep -c -x kill-session "$TMP/lt7/tmux.argv"):$(grep -c '^launch: Claude Code asks whether to trust a new folder' <<<"$out"):$(grep -c . "$TMP/lt7/tmux.sessions")" \
    "0:1:1:1"
fi
name="lane open --launch: a tmux that cannot start the session refuses it"
if windows; then skip_tmux "$name"; else
  ln_group l8
  mkdir -p "$TMP/lt8/bin"
  printf '#!/usr/bin/env bash\n[ "${1:-}" != new-session ] || exit 3\nexit 1\n' > "$TMP/lt8/bin/tmux"
  chmod +x "$TMP/lt8/bin/tmux"
  mkdir -p "$TMP/lt8tmp"
  err=$(cd "$LW" && TMPDIR="$TMP/lt8tmp" PATH="$TMP/lt8/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch 2>&1 >/dev/null); rc=$?
  check "$name" "$rc:$(grep -c 'tmux could not start session l8-data-programme--q (exit 3)' <<<"$err"):$(ls -A "$TMP/lt8tmp" | grep -c 'lane-prompt\.')" "4:1:0"
fi
name="lane open --launch: a codex Execution line launches"
if windows; then skip_tmux "$name"; else
  ln_group l9
  sed -i 's/`claude --model opus --effort high`/codex gpt-5.5 \/ high/' "$LW/$LQ"
  git -C "$LW" commit -q -am 'codex execution line'
  stub_tmux "$TMP/lt9"
  out=$(cd "$LW" && PATH="$TMP/lt9/bin:$PATH" ws --session s-l-00000001 lane open --plan "$LQ" --launch 2>&1); rc=$?
  check "$name" "$rc:$(tail -n 1 "$TMP/lt9/tmux.argv" | cut -d' ' -f1-4)" "0:codex -m gpt-5.5 -c"
  lacks "$name — no Claude Code trust notice" "$out" "launch: Claude Code"
fi
ln_group l10
err=$(cd "$LW" && ws --session s-l-00000001 lane open --plan docs/dagents/plans/2026-11-29-none.md 2>&1 >/dev/null); rc=$?
check "lane open: a plan not committed on the workspace branch is refused" "$rc:$err" \
  "4:workspace: no plan docs/dagents/plans/2026-11-29-none.md in $LW; commit it on feat/data-programme first"
LN=$(ws_lane_hand "$LW" "$LQ")
for verb in "merge --plan $LQ" sync "lane open --plan $LQ" check-finish; do
  err=$(cd "$LN" && ws --session s-l-00000001 $verb 2>&1 >/dev/null); rc=$?
  check "${verb%% *} from a lane is refused, naming the workspace" "$rc:$err" \
    "4:workspace: run ${verb%% --*} in the workspace $LW, not in $LN"
done

ws_repo "$TMP/z12"
out=$(cd "$TMP/z12" && ws --session s-z-00000012 create --programme "$DATA" --branch feat/given --path "$TMP/z12-given"); rc=$?
check "create: --branch and --path are the workspace's branch and folder" \
  "$rc:$(git -C "$TMP/z12-given" branch --show-current 2>/dev/null):$(jq -r .branch < "$TMP/z12-given/.dagents/sdd/workspace.json" 2>/dev/null)" "0:feat/given:feat/given"
ws_repo "$TMP/z13"
printf 'other\n' > "$TMP/z13/.gitattributes" && git -C "$TMP/z13" commit -q -am 'no union line'
git -C "$TMP/z13" switch -q -c side
err=$(cd "$TMP/z13" && ws --session s-z-00000013 create --new p13 --kind roadmap --base main 2>&1); rc=$?
check "create --new: a base without the union line that is not checked out is refused" "$rc:$(grep -c 'is not checked out here' <<<"$err"):$(created "$TMP/z13")" "4:1:1 0"
ws_repo "$TMP/z14"
ws_beat s-hold-0000002 0
(cd "$TMP/z14" && bash "$LOCKFL" --session s-hold-0000002 take >/dev/null 2>&1)
err=$(cd "$TMP/z14" && WORKSPACE_LOCK_WAIT=1 ws --session s-z-00000014 create --programme "$DATA" 2>&1 >/dev/null); rc=$?
check "create: a held lock is waited for aloud, then nothing is created" \
  "$rc:$(grep -c '^workspace: waiting up to 1s for the finish lock' <<<"$err"):$(grep -c 'the finish lock stayed held; nothing created' <<<"$err"):$(created "$TMP/z14")" "4:1:1:1 0"
sy_group s9
jq '.featureBase = "gone"' < "$SW/.dagents/sdd/workspace.json" > "$TMP/s9.json" && mv "$TMP/s9.json" "$SW/.dagents/sdd/workspace.json"
err=$(cd "$SW" && ws --session s-s-00000001 sync 2>&1 >/dev/null); rc=$?
check "sync: a feature base with no local branch is refused" "$rc:$err" "4:workspace: no local branch gone, the feature base of $SW"

fr_group p1
mkdir -p "$FW/.dagents/sdd/notes" && printf 'x\n' > "$FW/.dagents/sdd/notes/x"
mkdir -p "$TMP/nofind"
printf '#!/usr/bin/env bash\nexit 1\n' > "$TMP/nofind/find" && chmod +x "$TMP/nofind/find"
out=$(. "$HERE/../../plugins/dagents/scripts/lib/worktree-park.sh"; PATH="$TMP/nofind:$PATH" wp_park "$FW" "$FP"); rc=$?
check "wp_park: a find that fails parks nothing and says so" "$rc:$(grep -c 'cannot list the state files' <<<"$out"):$([ -f "$FW/.dagents/sdd/notes/x" ] && echo kept)" "1:1:kept"
mkdir -p "$TMP/wr-parked/sdd/notes"
printf 'partial\n' > "$TMP/wr-parked/sdd/notes/x" && printf 'y\n' > "$TMP/wr-parked/sdd/notes/y"
out=$(. "$HERE/../../plugins/dagents/scripts/lib/worktree-park.sh"; wp_restore "$FW" "$TMP/wr-parked"); rc=$?
check "wp_restore: a parked copy never replaces an original still in place" \
  "$rc:$(cat "$FW/.dagents/sdd/notes/x"):$(cat "$FW/.dagents/sdd/notes/y" 2>/dev/null):$(cat "$TMP/wr-parked/sdd/notes/x" 2>/dev/null)" "1:x:y:partial"
rm -rf "$TMP/wr-parked" "$FW/.dagents/sdd/notes/y"

mg_group m12
fdir="$MW/.dagents/sdd/2026-11-29-p"
mkdir -p "$fdir" && printf '{"action": "merge", "answer": "ke' > "$fdir/finish.json"
(cd "$MW" && bash "$SCRIPTS/finish-choice" next --plan "$MPLAN" >/dev/null 2>&1)
check "finish-choice: a finish record it cannot read is kept, not replaced by the workspace merge" \
  "$(cat "$fdir/finish.json")" '{"action": "merge", "answer": "ke'

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
