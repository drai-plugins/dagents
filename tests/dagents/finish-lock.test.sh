#!/usr/bin/env bash
# One finish at a time in the primary checkout: scripts/finish-lock serialises
# local merges, spec and plan commits there, and the creation of a run's
# worktree.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AR="$HERE/../../plugins/dagents/scripts/auto-run"
FL="$HERE/../../plugins/dagents/scripts/finish-lock"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <text> <needle>
  case $2 in *"$3"*) check "$1" yes yes ;; *) check "$1" "$2" "contains: $3" ;; esac
}

TMP="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m -l "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1 DAGENTS_NO_SETTINGS=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
unset DAGENTS_BUDGET DAGENTS_JQ DAGENTS_FLOCK DR_SUPERPOWERS_BUDGET DR_SUPERPOWERS_JQ CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR
. "$HERE/fixtures/run-state.sh"

REPO="$TMP/repo"
git init -q -b main "$REPO"
git -C "$REPO" commit -q --allow-empty -m init
git -C "$REPO" worktree add -q -b wt "$TMP/wt"
SPEC=docs/dagents/specs/2026-11-29-widget-design.md
ar_in() { # ar_in <dir> [--session ID] ARGS…: auto-run in DIR, the session's cockpit live
  local dir=$1; shift
  [ "${1:-}" != --session ] || beat_aged "$2" 0
  (cd "$dir" && bash "$AR" "$@")
}
fl_in() { # fl_in <dir> [--session ID] ARGS…: finish-lock in DIR, the session's cockpit live
  local dir=$1; shift
  [ "${1:-}" != --session ] || beat_aged "$2" 0
  (cd "$dir" && bash "$FL" "$@")
}

# --- the beat fixture ---
beat_aged s-fixture-a 200
( . "$HERE/../../plugins/dagents/scripts/lib/session-live.sh"; session_gone s-fixture-a ); gone=$?
beat_aged s-fixture-a 0
( . "$HERE/../../plugins/dagents/scripts/lib/session-live.sh"; session_gone s-fixture-a ); live=$?
check "beat_aged: a 200-second-old beat reads as gone" "$gone|$live" "0|1"

LOCK="$REPO/.dagents/sdd/finish-lock.json"
lk() { jq -c "$1" < "$LOCK" | tr -d '\r'; }
sum() { cksum < "$LOCK" 2>/dev/null; }
head_of() { git -C "$REPO" rev-parse "$1"; }
free_lock() { rm -f "$LOCK"; }

# --- take, refusal, release, a gone holder ---
free_lock
fl_in "$REPO" --session s-lock-0001 take --plan docs/p1.md --base main; st=$?
check "the first take is granted" "$st|$(lk '[.state, .holder, .plan, .base, .baseHead, .primaryBranch]')" \
  "0|[\"held\",{\"kind\":\"session\",\"id\":\"s-lock-0001\"},\"docs/p1.md\",\"main\",\"$(head_of main)\",\"main\"]"
before=$(sum)
err=$(fl_in "$REPO" --session s-lock-0002 take --wait 0 --base other 2>&1 >/dev/null); st=$?
re='^finish-lock: held by session s-lock-0 \(plan docs/p1\.md, base main\) since [0-9T:Z-]+$'
m=no; [[ $err =~ $re ]] && m=yes
check "a second session's take is refused whatever base it names" "$st|$m|$(sum)" "4|yes|$before"
fl_in "$REPO" --session s-lock-0001 release; r1=$?
[ -f "$LOCK" ]; e1=$?
fl_in "$REPO" --session s-lock-0001 release; r2=$?
fl_in "$REPO" --session s-lock-0002 take; t1=$?
fl_in "$REPO" --session s-lock-0002 release
fl_in "$REPO" --session s-lock-0001 take --base main
beat_aged s-lock-0001 200
fl_in "$REPO" --session s-lock-0002 take; t2=$?
check "the second take is granted after a release, and over a gone holder" \
  "$r1|$e1|$r2|$t1|$t2|$(lk .holder.id)" "0|1|0|0|0|\"s-lock-0002\""
fl_in "$REPO" --session s-lock-0002 release

# --- a wait ends when the holder releases ---
free_lock
fl_in "$REPO" --session s-lock-0001 take --base main
( sleep 2; cd "$REPO" && bash "$FL" --session s-lock-0001 release ) &
bg=$!
t0=$SECONDS
fl_in "$REPO" --session s-lock-0002 take --wait 8; st=$?
took=$((SECONDS - t0))
wait "$bg"
in_time=no; [ "$took" -le 8 ] && in_time=yes
check "take --wait is granted when the holder releases meanwhile" "$st|$in_time|$(lk .holder.id)" "0|yes|\"s-lock-0002\""
fl_in "$REPO" --session s-lock-0002 release

# --- a failed lock ---
free_lock
fl_in "$REPO" --session s-lock-0001 take --plan docs/p1.md --base main
sha=$(head_of main)
fl_in "$REPO" --session s-lock-0001 fail --head "$sha"; f0=$?
state=$(lk '[.state, .failedHead, .primaryBranch]')
t0=$SECONDS
err=$(fl_in "$REPO" --session s-lock-0002 take --wait 8 2>&1 >/dev/null); t1=$?
took=$((SECONDS - t0))
# A refused take that waited would use its 8 s; a Windows runner needs over 2 s for the call alone.
quick=no; [ "$took" -lt 7 ] && quick=yes
err2=$(fl_in "$REPO" --session s-lock-0002 fail 2>&1 >/dev/null); f1=$?
fl_in "$REPO" --session s-lock-0003 clear; c1=$?
[ -f "$LOCK" ]; e1=$?
fl_in "$REPO" --session s-lock-0001 take --plan docs/p1.md --base main
err3=$(fl_in "$REPO" --session s-lock-0002 clear 2>&1 >/dev/null); c2=$?
check "a failed lock refuses every take until it is cleared" \
  "$f0|$state|$t1|$quick|$err|$f1|$err2|$c1|$e1|$c2|$err3" \
  "0|[\"failed\",\"$sha\",\"main\"]|5|yes|finish-lock: the base main holds a failed merge of docs/p1.md at $sha|4|finish-lock: this session holds no held lock|0|1|4|finish-lock: the lock is held by session s-lock-0; only a failed lock can be cleared"
fl_in "$REPO" --session s-lock-0001 release

# --- with ---
free_lock
fl_in "$REPO" --session s-lock-0001 take --base main
before=$(sum)
fl_in "$TMP/wt" --session s-lock-0002 with -- touch "$TMP/ran-wt"; w1=$?
[ -f "$TMP/ran-wt" ]; e1=$?
s1=$(sum)
fl_in "$REPO" --session s-lock-0001 with -- touch "$TMP/ran-holder"; w2=$?
[ -f "$TMP/ran-holder" ]; e2=$?
held=$(lk .state)
fl_in "$REPO" --session s-lock-0001 fail
fl_in "$REPO" --session s-lock-0002 with -- touch "$TMP/ran-failed"; w3=$?
[ -f "$TMP/ran-failed" ]; e3=$?
check "with runs at once in a linked worktree, on a failed lock and for the holder" \
  "$w1|$e1|$s1|$w2|$e2|$held|$w3|$e3" "0|0|$before|0|0|\"held\"|0|0"
fl_in "$REPO" --session s-lock-0002 clear

free_lock
fl_in "$REPO" --session s-lock-0001 take --base main
err=$(fl_in "$REPO" --session s-lock-0002 with --wait 2 -- touch "$TMP/ran-late" 2>&1 >/dev/null); st=$?
[ -f "$TMP/ran-late" ]; e1=$?
check "with waits in the primary and gives up without running" "$st|$err|$e1" \
  "4|finish-lock: held by session s-lock-0; COMMAND was not run|1"
fl_in "$REPO" --session s-lock-0001 release

free_lock
fl_in "$REPO" --session s-lock-0002 with -- sh -c 'cat "$1" > "$2"' _ "$LOCK" "$TMP/lock-copy"; w1=$?
copy=$(jq -c '[.plan, .base, (.with.pid | type)]' < "$TMP/lock-copy" | tr -d '\r')
[ -f "$LOCK" ]; e1=$?
fl_in "$REPO" --session s-lock-0002 with -- sh -c 'exit 7'; w2=$?
[ -f "$LOCK" ]; e2=$?
beat_aged s-lock-0002 0
rm -f "$TMP/sleep.pid"
(cd "$REPO" && exec bash "$FL" --session s-lock-0002 with -- sh -c 'echo $$ > "$1"; exec sleep 30' _ "$TMP/sleep.pid") &
flp=$!
for _ in $(seq 50); do [ -f "$LOCK" ] && [ -s "$TMP/sleep.pid" ] && break; sleep 0.1; done
sp=$(cat "$TMP/sleep.pid" 2>/dev/null)
started=$([ -f "$LOCK" ] && [ -n "$sp" ] && echo taken)
kill -TERM "$flp"
lock_left=yes child_left=yes
for _ in $(seq 30); do
  [ -f "$LOCK" ] || lock_left=no
  { [ -n "$sp" ] && kill -0 "$sp" 2>/dev/null; } || child_left=no
  [ "$lock_left$child_left" = nono ] && break
  sleep 0.1
done
wait "$flp" 2>/dev/null
sleep 0 & dead=$!
wait "$dead"
printf '{"state":"held","holder":{"kind":"session","id":"s-lock-0001"},"session":"s-lock-0001","plan":null,"base":null,"baseHead":null,"primaryBranch":"main","at":"2026-11-29T00:00:00Z","with":{"pid":%s,"host":"%s","start":null}}\n' \
  "$dead" "$(uname -n)" > "$LOCK"
beat_aged s-lock-0001 0
fl_in "$REPO" --session s-lock-0002 take; t1=$?
check "the TERM case took the lock and started its command" "$started" "taken"
check "with releases the lock it took and returns the command's status" \
  "$w1|$copy|$e1|$w2|$e2|$lock_left|$child_left|$t1|$(lk .holder.id)" \
  "0|[null,null,\"number\"]|1|7|1|no|no|0|\"s-lock-0002\""
fl_in "$REPO" --session s-lock-0002 release

free_lock
out=$(printf 'piped\n' | fl_in "$REPO" --session s-lock-0002 with -- cat); st=$?
check "with passes its stdin to the command when it takes the lock" "$st|$out" "0|piped"

free_lock
printf '{"state":"held","holder":{"kind":"session","id":"s-lock-0002"},"session":"s-lock-0002","plan":null,"base":null,"baseHead":null,"primaryBranch":"main","at":"2026-11-29T00:00:00Z","with":{"pid":%s,"host":"%s","start":null}}\n' \
  "$$" "$(uname -n)" > "$LOCK"
before=$(sum)
fl_in "$REPO" --session s-lock-0002 take --wait 0 2>/dev/null; t1=$?
fl_in "$REPO" --session s-lock-0002 with -- touch "$TMP/ran-same" 2>/dev/null; w1=$?
[ -f "$TMP/ran-same" ]; e1=$?
fl_in "$REPO" --session s-lock-0002 release
check "a live with lock of the caller's own session is another holder's" "$t1|$w1|$e1|$(sum)" "4|4|1|$before"
free_lock

# --- status ---
free_lock
s0=$(fl_in "$REPO" --session s-lock-0002 status)
fl_in "$REPO" --session s-lock-0001 take --plan docs/p1.md --base main
s1=$(fl_in "$REPO" --session s-lock-0002 status)
re='^finish-lock: held — holder session s-lock-0 live — plan docs/p1\.md — base main — primary branch main — since [0-9T:Z-]+ \([0-9]+ s\)$'
m1=no; [[ $s1 =~ $re ]] && m1=yes
beat_aged s-lock-0001 200
s2=$(fl_in "$REPO" --session s-lock-0002 status)
re='^finish-lock: held — holder session s-lock-0 gone — '
m2=no; [[ $s2 =~ $re ]] && m2=yes
fl_in "$REPO" --session s-lock-0001 fail
s3=$(fl_in "$REPO" --session s-lock-0002 status)
re='^finish-lock: failed — holder session s-lock-0 live — '
m3=no; [[ $s3 =~ $re ]] && m3=yes
check "status prints the holder, plan, base, branch, age and liveness" "$s0|$m1|$m2|$m3" "finish-lock: free|yes|yes|yes"
fl_in "$REPO" --session s-lock-0001 clear

# --- a take over a gone holder whose base moved, merged or left its branch ---
free_lock
fl_in "$REPO" --session s-lock-0001 take --plan docs/p1.md --base main
git -C "$REPO" commit -q --allow-empty -m a36-moved
moved=$(head_of main)
beat_aged s-lock-0001 200
fl_in "$REPO" --session s-lock-0002 take 2>/dev/null; t1=$?
r1="$t1|$(lk '[.state, .failedHead]')"
fl_in "$REPO" --session s-lock-0002 clear

free_lock
git -C "$REPO" switch -q -c a36-conflict
printf 'b\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt; git -C "$REPO" commit -q -m a36-b
git -C "$REPO" switch -q main
printf 'a\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt; git -C "$REPO" commit -q -m a36-a
fl_in "$REPO" --session s-lock-0001 take --plan docs/p1.md --base main
beat_aged s-lock-0001 200
git -C "$REPO" merge -q a36-conflict >/dev/null 2>&1
[ -f "$REPO/.git/MERGE_HEAD" ]; mh=$?
fl_in "$REPO" --session s-lock-0002 take 2>/dev/null; t2=$?
r2="$mh|$t2|$(lk .state)"
git -C "$REPO" merge --abort
fl_in "$REPO" --session s-lock-0002 clear

free_lock
fl_in "$REPO" --session s-lock-0001 take --plan docs/p1.md --base main
git -C "$REPO" switch -q -c a36-other
beat_aged s-lock-0001 200
fl_in "$REPO" --session s-lock-0002 take 2>/dev/null; t3=$?
r3="$t3|$(lk .state)"
git -C "$REPO" switch -q main
fl_in "$REPO" --session s-lock-0002 clear >/dev/null
check "a take over a gone holder whose base moved fails the lock" "$r1/$r2/$r3" \
  "5|[\"failed\",\"$moved\"]/0|5|\"failed\"/5|\"failed\""

# --- no session id ---
free_lock
(cd "$REPO" && bash "$FL" take); n1=$?
[ -f "$LOCK" ]; e1=$?
fl_in "$REPO" --session s-lock-0001 take --base main
(cd "$REPO" && bash "$FL" take 2>/dev/null); n2=$?
check "no session: another holder's lock is honoured and none is recorded" "$n1|$e1|$n2" "0|1|4"
fl_in "$REPO" --session s-lock-0001 release

# --- usage ---
err=$(fl_in "$REPO" bogus 2>&1); st=$?
has "usage: an unknown command exits 2" "$st|$err" \
  "2|usage: finish-lock [--session ID] take [--wait S] [--plan P] [--base B]
         [--checkout DIR] | release | fail [--head SHA] | clear | status
         | settle [--dry-run]"

# --- a live in-place run in the primary ---
free_lock
ar_in "$REPO" --session s-lock-0003 start --spec "$SPEC" --isolation in-place >/dev/null 2>&1
ar_in "$REPO" --session s-lock-0003 attach --plan docs/p3.md
RUN3=$(run_state_file "$REPO" s-lock-0003)
ID3=$(run_state_id "$REPO" s-lock-0003)
base3=$(jq -r .base < "$RUN3" | tr -d '\r')
err=$(fl_in "$REPO" --session s-lock-0002 take --wait 0 2>&1 >/dev/null); st=$?
fl_in "$REPO" --session s-lock-0003 take; t1=$?
check "take is refused while the primary is another live run's workspace" \
  "$st|$err|$t1|$(lk '[.holder, .plan, .base]')" \
  "4|finish-lock: the primary is the workspace of auto run $ID3 ($SPEC)|0|[{\"kind\":\"run\",\"id\":\"$ID3\"},\"docs/p3.md\",\"$base3\"]"

first=$(lk '[.baseHead, .primaryBranch]')
git -C "$REPO" commit -q --allow-empty -m a30-moved
git -C "$REPO" switch -q -c a30-side
jq '.session = "s-lock-0004"' < "$RUN3" > "$RUN3.tmp" && mv -f "$RUN3.tmp" "$RUN3"
fl_in "$REPO" --session s-lock-0004 take; t1=$?
after=$(lk '[.session, .baseHead, .primaryBranch]')
fl_in "$REPO" --session s-lock-0004 release
[ -f "$LOCK" ]; e1=$?
check "a run that was rebound still holds its lock" "$t1|$after|$e1" \
  "0|[\"s-lock-0004\",${first#[}|1"
git -C "$REPO" switch -q main
ar_in "$REPO" --session s-lock-0004 stop --reason "test done" >/dev/null 2>&1

# ===== the finish lock in start, stop and resume =====
fin_repo() { # fin_repo NAME — a fresh primary REPO with its LOCK; the runs and branches of earlier groups stay behind
  REPO="$TMP/$1"
  git init -q -b main "$REPO"
  git -C "$REPO" commit -q --allow-empty -m init
  LOCK="$REPO/.dagents/sdd/finish-lock.json"
}
run_in() { # run_in SESSION — an in-place run of SESSION started in the primary, plan docs/p.md; sets RID
  ar_in "$REPO" --session "$1" start --spec "$SPEC" --isolation in-place >/dev/null 2>&1
  ar_in "$REPO" --session "$1" attach --plan docs/p.md
  RID=$(run_state_id "$REPO" "$1")
}
REFUSE_D='auto-run: a finish is merging in the primary checkout (session s-fin-00); start again when it is done'

# --- stop frees the run's lock when nothing moved ---
fin_repo fin-a21
run_in s-fin-0001
fl_in "$REPO" --session s-fin-0001 take
held=$(lk '[.state, .holder.kind, .plan, .base]')
ar_in "$REPO" --session s-fin-0001 stop --reason test >/dev/null 2>&1
[ -f "$LOCK" ]; e1=$?
check "auto-run stop releases a held lock of its run whose base has not moved" \
  "$held|$e1|$(fl_in "$REPO" --session s-fin-0002 status)" "[\"held\",\"run\",\"docs/p.md\",\"main\"]|1|finish-lock: free"

# --- stop fails the lock when the base moved or a merge is in progress ---
fin_repo fin-a36
run_in s-fin-0001
fl_in "$REPO" --session s-fin-0001 take
git -C "$REPO" commit -q --allow-empty -m moved
moved=$(head_of main)
ar_in "$REPO" --session s-fin-0001 stop --reason test >/dev/null 2>&1
r1=$(lk '[.state, .failedHead]')
fl_in "$REPO" --session s-fin-0002 take 2>/dev/null; t1=$?
fl_in "$REPO" --session s-fin-0002 clear
git -C "$REPO" switch -q -c conflict
printf 'b\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt; git -C "$REPO" commit -q -m b
git -C "$REPO" switch -q main
printf 'a\n' > "$REPO/f.txt"; git -C "$REPO" add f.txt; git -C "$REPO" commit -q -m a
run_in s-fin-0001
fl_in "$REPO" --session s-fin-0001 take
git -C "$REPO" merge -q conflict >/dev/null 2>&1
ar_in "$REPO" --session s-fin-0001 stop --reason test >/dev/null 2>&1
r2=$(lk .state)
git -C "$REPO" merge --abort
check "auto-run stop leaves a lock whose base moved, or whose primary is mid-merge, failed" \
  "$r1|$t1|$r2" "[\"failed\",\"$moved\"]|5|\"failed\""

# --- a stop off the recorded branch strands the lock ---
fin_repo fin-a39
run_in s-fin-0001
fl_in "$REPO" --session s-fin-0001 take
git -C "$REPO" checkout -q -b elsewhere
ar_in "$REPO" --session s-fin-0001 stop --reason test >/dev/null 2>&1
state=$(lk .state)
want_e='auto-run: the primary is on elsewhere, left there by a failed finish of docs/p.md; it was on main'
got=""
for args in "--isolation in-place" "--isolation in-place --force" "--isolation worktree" "--isolation worktree --force"; do
  # shellcheck disable=SC2086
  err=$(ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" $args 2>&1 >/dev/null); st=$?
  got="$got$st:$([ "$err" = "$want_e" ] && echo same || echo "$err");"
done
err=$(fl_in "$REPO" --session s-fin-0002 with --wait 0 -- touch "$TMP/ran-e" 2>&1 >/dev/null); w1=$?
[ -f "$TMP/ran-e" ]; e1=$?
git -C "$REPO" checkout -q main
ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation in-place >/dev/null 2>&1; s1=$?
fl_in "$REPO" --session s-fin-0002 with --wait 0 -- touch "$TMP/ran-e"; w2=$?
[ -f "$TMP/ran-e" ]; e2=$?
check "a stop with the primary off its recorded branch strands the lock" \
  "$state|$got|$w1|$e1|$s1|$w2|$e2" "\"failed\"|4:same;4:same;4:same;4:same;|4|1|0|0|0"
ar_in "$REPO" --session s-fin-0002 stop --reason test >/dev/null 2>&1

# --- a stop leaves a failed lock as it is ---
fin_repo fin-a29
run_in s-fin-0001
fl_in "$REPO" --session s-fin-0001 take
fl_in "$REPO" --session s-fin-0001 fail
before=$(sum)
ar_in "$REPO" --session s-fin-0001 stop --reason test >/dev/null 2>&1
check "auto-run stop by the holder leaves a failed lock" "$(sum)" "$before"

# --- rule d refuses an in-place start in the primary ---
fin_repo fin-a28
fl_in "$REPO" --session s-fin-0003 take --plan docs/p.md --base main
e1=$(ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation in-place 2>&1 >/dev/null); s1=$?
e2=$(ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation in-place --force 2>&1 >/dev/null); s2=$?
ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation worktree >/dev/null 2>&1; s3=$?
check "an in-place start in the primary is refused while a finish holds the lock" "$s1|$e1|$s2|$e2|$s3" \
  "4|$REFUSE_D|4|$REFUSE_D|0"
ar_in "$REPO" --session s-fin-0002 stop --reason test >/dev/null 2>&1

fin_repo fin-a28h
fl_in "$REPO" --session s-fin-0003 take --plan docs/p.md --base main
ar_in "$REPO" --session s-fin-0003 start --spec "$SPEC" --isolation in-place >/dev/null 2>&1; st=$?
check "the lock's own holder starts an in-place run in the primary" "$st|$(lk .state)" "0|\"held\""
ar_in "$REPO" --session s-fin-0003 stop --reason test >/dev/null 2>&1

fin_repo fin-a28f
fl_in "$REPO" --session s-fin-0003 take --plan docs/p.md --base main
ar_in "$REPO" --session s-fin-0005 start --spec "$SPEC" --isolation worktree >/dev/null 2>&1
F5=$(run_state_file "$REPO" s-fin-0005)
before=$(cksum < "$F5")
err=$(ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation in-place --force 2>&1 >/dev/null); st=$?
check "a forced start that the finish lock refuses stops no run" "$st|$err|$(cksum < "$F5")" "4|$REFUSE_D|$before"
ar_in "$REPO" --session s-fin-0005 stop --reason test >/dev/null 2>&1

# --- the base of a start during a finish ---
fin_repo fin-a38
fl_in "$REPO" --session s-fin-0003 take --plan docs/p.md --base main
git -C "$REPO" checkout -q -b tmp-base
ar_in "$REPO" --session s-fin-0004 start --spec "$SPEC" --isolation worktree >/dev/null 2>&1; st=$?
check "a start during a finish records the branch the lock recorded" \
  "$st|$(jq -r .base < "$(run_state_file "$REPO" s-fin-0004)" | tr -d '\r')" "0|main"
git -C "$REPO" checkout -q main
ar_in "$REPO" --session s-fin-0004 stop --reason test >/dev/null 2>&1

# --- resume meets rule d ---
fin_repo fin-a35
run_in s-fin-0001
ar_in "$REPO" --session s-fin-0001 stop --reason paused >/dev/null 2>&1
fl_in "$REPO" --session s-fin-0003 take --plan docs/p.md --base main
err=$(ar_in "$REPO" --session s-fin-0001 resume --run "$RID" 2>&1 >/dev/null); st=$?
check "resume of an in-place run in the primary is refused while a finish holds the lock" "$st|$err" "4|$REFUSE_D"

# --- start settles a gone holder's lock first ---
fin_repo fin-settle
fl_in "$REPO" --session s-fin-0003 take --plan docs/p.md --base main
beat_aged s-fin-0003 200
ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation in-place >/dev/null 2>&1; s1=$?
[ -f "$LOCK" ]; e1=$?
ar_in "$REPO" --session s-fin-0002 stop --reason test >/dev/null 2>&1
fl_in "$REPO" --session s-fin-0003 take --plan docs/p.md --base main
git -C "$REPO" commit -q --allow-empty -m moved
moved=$(head_of main)
beat_aged s-fin-0003 200
err=$(ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation in-place 2>&1 >/dev/null); s2=$?
notice=no
case $err in *"auto-run: the base main holds a failed merge of docs/p.md at $moved"*) notice=yes ;; esac
check "start: a gone holder's lock is settled first" "$s1|$e1|$s2|$notice|$(lk .state)" "0|1|0|yes|\"failed\""
ar_in "$REPO" --session s-fin-0002 stop --reason test >/dev/null 2>&1

# --- an unreadable lock is failed, not stranded ---
fin_repo fin-unreadable
mkdir -p "$(dirname "$LOCK")"
printf '{\n' > "$LOCK"
err=$(ar_in "$REPO" --session s-fin-0002 start --spec "$SPEC" --isolation in-place 2>&1 >/dev/null); s1=$?
check "start: an unreadable lock gives the failed-merge notice, not rule e" "$s1|$err" \
  "0|auto-run: the base none holds a failed merge of none at unknown"
ar_in "$REPO" --session s-fin-0002 stop --reason test >/dev/null 2>&1
err=$(fl_in "$REPO" --session s-fin-0002 take --wait 0 2>&1 >/dev/null); t1=$?
fl_in "$REPO" --session s-fin-0002 clear >/dev/null 2>&1; c1=$?
[ -f "$LOCK" ]; e1=$?
check "take: an unreadable lock exits 5 naming the file, and clear removes it" "$t1|$err|$c1|$e1" \
  "5|finish-lock: $LOCK cannot be read; finish-lock clear removes it|0|1"

# --- a cap stop settles the run's lock ---
cap_stop() { # cap_stop SESSION — auto-run failure until it stops the run; prints its last status
  local st=0
  for _ in 1 2 3 4 5; do
    ar_in "$REPO" --session "$1" failure --reason test >/dev/null 2>&1; st=$?
    [ "$st" -ne 5 ] || break
  done
  echo "$st"
}
fin_repo fin-cap
run_in s-fin-0001
fl_in "$REPO" --session s-fin-0001 take
c1=$(cap_stop s-fin-0001)
[ -f "$LOCK" ]; e1=$?
run_in s-fin-0001
fl_in "$REPO" --session s-fin-0001 take
git -C "$REPO" commit -q --allow-empty -m moved
moved=$(head_of main)
c2=$(cap_stop s-fin-0001)
check "a cap stop settles a held lock of its run" "$c1|$e1|$c2|$(lk '[.state, .failedHead]')" \
  "5|1|5|[\"failed\",\"$moved\"]"

# --- stop --stale settles a held lock of each run it stops ---
fin_repo fin-stale
run_in s-fin-0004
fl_in "$REPO" --session s-fin-0004 take
beat_aged s-fin-0004 200
ar_in "$REPO" --session s-fin-0005 stop --stale >/dev/null 2>&1; s1=$?
[ -f "$LOCK" ]; e1=$?
check "stop --stale: a gone run's held lock with its base unmoved is freed" "$s1|$e1" "0|1"

# --- release leaves another holder's lock and says so ---
fin_repo fin-release
fl_in "$REPO" --session s-fin-0006 take
err=$(fl_in "$REPO" --session s-fin-0007 release 2>&1 >/dev/null); r1=$?
check "release: another holder's lock is left and said" "$r1|$err|$(lk .state)" \
  "0|finish-lock: nothing released: the lock is held by session s-fin-00|\"held\""

# --- a session's lock stays its own once it starts or resumes a run ---
fin_repo fin-session-run
fl_in "$REPO" --session s-fin-0013 take
run_in s-fin-0013
fl_in "$REPO" --session s-fin-0013 take --wait 0 >/dev/null 2>&1; t1=$?
holder=$(lk '[.state, .holder.kind, .holder.id]')
err=$(fl_in "$REPO" --session s-fin-0014 release 2>&1 >/dev/null)
check "session lock, then a run: another session still cannot release it" "$err|$(lk .state)" \
  "finish-lock: nothing released: the lock is held by session s-fin-00|\"held\""
err=$(fl_in "$REPO" --session s-fin-0013 release 2>&1); r1=$?
[ -f "$LOCK" ]; e1=$?
check "session lock, then a run: the session re-takes and releases it" "$t1|$holder|$r1|$err|$e1" \
  "0|[\"held\",\"session\",\"s-fin-0013\"]|0||1"
ar_in "$REPO" --session s-fin-0013 stop --reason test >/dev/null 2>&1
fl_in "$REPO" --session s-fin-0013 take
ar_in "$REPO" --session s-fin-0013 resume --run "$RID" >/dev/null 2>&1; s1=$?
err=$(fl_in "$REPO" --session s-fin-0013 release 2>&1); r1=$?
[ -f "$LOCK" ]; e1=$?
check "session lock, then a resumed run: the session releases it" "$s1|$r1|$err|$e1" "0|0||1"
ar_in "$REPO" --session s-fin-0013 stop --reason test >/dev/null 2>&1

# --- a holder whose run file cannot be parsed is not judged gone ---
fin_repo fin-unparsed
run_in s-fin-0008
fl_in "$REPO" --session s-fin-0008 take
printf 'not json\n' > "$REPO/.dagents/sdd/auto-run/$RID.json"
fl_in "$REPO" --session s-fin-0009 take --wait 0 >/dev/null 2>&1; t1=$?
check "take: a holder whose run file cannot be parsed keeps the lock" "$t1|$(lk '[.state, .holder.kind, .holder.id]')" \
  "4|[\"held\",\"run\",\"$RID\"]"

# --- resume makes checks c and e too; clear names a stranded primary ---
fin_repo fin-resume-ce
run_in s-fin-0010
ar_in "$REPO" --session s-fin-0010 stop --reason test >/dev/null 2>&1
ar_in "$REPO" --session s-fin-0011 start --spec "$SPEC" --isolation worktree >/dev/null 2>&1
err=$(ar_in "$REPO" --session s-fin-0010 resume 2>&1 >/dev/null); r1=$?
has "resume: refused by rule c beside a worktree run with no workspace yet" "$r1|$err" "4|auto-run: auto run "
has "resume: rule c's line names the spec or plan phase" "$err" "is writing its spec or plan in the primary checkout"
ar_in "$REPO" --session s-fin-0011 stop --reason test >/dev/null 2>&1
fl_in "$REPO" --session s-fin-0012 take --plan docs/p2.md --base main
git -C "$REPO" checkout -q -b off
beat_aged s-fin-0012 200
err=$(ar_in "$REPO" --session s-fin-0010 resume --run "$RID" 2>&1 >/dev/null); r2=$?
check "resume: refused by rule e while a failed finish left the primary off its branch" "$r2|$err" \
  "4|auto-run: the primary is on off, left there by a failed finish of docs/p2.md; it was on main"
out=$(fl_in "$REPO" --session s-fin-0012 clear 2>&1); c1=$?
[ -f "$LOCK" ]; e1=$?
check "clear: a stranded primary is named before the lock goes" "$c1|$out|$e1" \
  "0|finish-lock: the primary is still on off; it was on main|1"
git -C "$REPO" checkout -q main

# --- a TERM to with stops the children of a command that forks ---
if ! command -v pgrep >/dev/null 2>&1; then
  printf 'skip - with: a TERM stops the command'"'"'s own children: no pgrep on this host\n'
else
fin_repo fin-term-kids
rm -f "$TMP/kid.pid"
(cd "$REPO" && beat_aged s-fin-0013 0 && exec bash "$FL" --session s-fin-0013 with -- bash -c 'sleep 30 & echo $! > "$1"; wait' _ "$TMP/kid.pid") &
flp=$!
for _ in $(seq 50); do [ -f "$LOCK" ] && [ -s "$TMP/kid.pid" ] && break; sleep 0.1; done
kp=$(cat "$TMP/kid.pid" 2>/dev/null)
started=$([ -f "$LOCK" ] && [ -n "$kp" ] && echo taken)
kill -TERM "$flp"
wait "$flp" 2>/dev/null
kid_left=no
[ -n "$kp" ] && kill -0 "$kp" 2>/dev/null && kid_left=yes
[ -f "$LOCK" ]; e1=$?
check "with: a TERM stops the command's own children before the lock is given back" "$started|$kid_left|$e1" "taken|no|1"
[ "$kid_left" = no ] || kill "$kp" 2>/dev/null
fi

# --- the lock taken for a named checkout ---
# A repository of its own, so no run or lock of the sections above applies.
. "$HERE/fixtures/workspace.sh"
R2="$TMP/repo-ws"
git init -q -b main "$R2"
git -C "$R2" commit -q --allow-empty -m init
git -C "$R2" worktree add -q -b feat/w "$TMP/w"
W="$TMP/w"
ws_hand "$W" docs/dagents/registers/w.md
printf 'a\n' > "$W/c.txt" && git -C "$W" add c.txt && git -C "$W" commit -q -m 'c on feat/w'
git -C "$R2" branch cx main
git -C "$R2" worktree add -q "$TMP/cx" cx
printf 'b\n' > "$TMP/cx/c.txt" && git -C "$TMP/cx" add c.txt && git -C "$TMP/cx" commit -q -m 'c on cx'
git -C "$R2" branch cy main
git -C "$TMP/cx" switch -q cy
printf 'b\n' > "$TMP/cx/d.txt" && git -C "$TMP/cx" add d.txt && git -C "$TMP/cx" commit -q -m 'd on cy'
printf 'a\n' > "$R2/d.txt" && git -C "$R2" add d.txt && git -C "$R2" commit -q -m 'd on main'
L2="$R2/.dagents/sdd/finish-lock.json"
lk2() { jq -c "$1" < "$L2" | tr -d '\r'; }

fl_in "$W" --session s-fl-w0000001 take --checkout "$W" --plan P --base feat/w; st=$?
check "checkout: take records the checkout and its branch" "$st|$(lk2 '[.checkout, .checkoutBranch]')" "0|[\"$W\",\"feat/w\"]"

before=$(cksum < "$L2")
err=$(fl_in "$R2" --session s-fl-p0000001 take 2>&1 >/dev/null); st=$?
check "checkout: A32 a second take from another checkout is refused" \
  "$st|${err:0:36}|$(cksum < "$L2")" "4|finish-lock: held by session s-fl-w0|$before"

beat_aged s-fl-w0000001 200
git -C "$W" merge -q cx >/dev/null 2>&1
fl_in "$R2" --session s-fl-p0000001 take >/dev/null 2>&1; st=$?
check "checkout: a gone holder is judged in its checkout — a merge open there" "$st|$(lk2 .state)" "5|\"failed\""
git -C "$W" merge --abort
rm -f "$L2"
fl_in "$W" --session s-fl-w0000001 take --checkout "$W" --plan P --base feat/w
beat_aged s-fl-w0000001 200
git -C "$R2" merge -q cy >/dev/null 2>&1
held=$(lk2 .session 2>/dev/null)
fl_in "$R2" --session s-fl-p0000001 take; st=$?
check "checkout: a gone holder is judged in its checkout — a merge open in the primary" \
  "$held|$st|$(lk2 '[.state, .session]')" "\"s-fl-w0000001\"|0|[\"held\",\"s-fl-p0000001\"]"
git -C "$R2" merge --abort
fl_in "$R2" --session s-fl-p0000001 release >/dev/null

ar_in "$R2" --session s-fl-r0000001 start --spec "$SPEC" --isolation in-place >/dev/null 2>&1
fl_in "$W" --session s-fl-w0000002 take --checkout "$W"; t1=$?
fl_in "$W" --session s-fl-w0000002 release >/dev/null
err=$(fl_in "$R2" --session s-fl-w0000002 take 2>&1 >/dev/null); t2=$?
check "checkout: the primary-workspace refusal ignores a workspace checkout" \
  "$t1|$t2|${err:0:53}" "0|4|finish-lock: the primary is the workspace of auto run"
ar_in "$R2" --session s-fl-r0000001 stop --reason "test done" >/dev/null 2>&1

printf 'e\n' > "$W/e.txt" && git -C "$W" add e.txt && git -C "$W" commit -q -m 'e on feat/w'
fl_in "$W" --session s-fl-w0000001 take --checkout "$W" --plan P --base feat/w
fl_in "$W" --session s-fl-w0000001 fail; st=$?
whead=$(git -C "$W" rev-parse HEAD)
check "checkout: fail defaults to the checkout's head" \
  "$st|$(lk2 .failedHead)|$([ "$whead" != "$(git -C "$R2" rev-parse HEAD)" ] && echo differs)" "0|\"$whead\"|differs"
rm -f "$L2"

fl_in "$W" --session s-fl-w0000001 take --checkout "$W" --plan P --base feat/w
fl_in "$R2" --session s-fl-w0000001 take; st=$?
check "checkout: a holder's re-take naming no checkout keeps the lock's checkout" \
  "$st|$(lk2 '[.state, .checkout, .checkoutBranch]')" "0|[\"held\",\"$W\",\"feat/w\"]"
fl_in "$R2" --session s-fl-w0000001 take --checkout "$R2"; st=$?
check "checkout: a holder's re-take naming another checkout moves the lock there" \
  "$st|$(lk2 '[.state, .checkout, .checkoutBranch]')" "0|[\"held\",\"$R2\",\"main\"]"
rm -f "$L2"

mkdir -p "$TMP/not-a-checkout"
err=$(fl_in "$W" --session s-fl-w0000001 take --checkout "$TMP/not-a-checkout" 2>&1); st=$?
has "checkout: take --checkout outside the repository exits 2 and takes nothing" \
  "$st|$([ -f "$L2" ] && echo taken)|$err" "2||finish-lock: --checkout $TMP/not-a-checkout is not a checkout of"

# ===== settle: a dead holder's lock is freed or failed; a gone one is only reported =====
fin_repo settle
fl_in "$REPO" --session s-set-0001 take --base main
beat_aged s-set-0001 1860
before=$(sum)
out=$(fl_in "$REPO" settle --dry-run | tr -d '\r'); st=$?
check "settle e: --dry-run says what it would free and changes nothing" \
  "$st|$out|$([ "$(sum)" = "$before" ] && echo same)" "0|would fix: free the finish lock held by session s-set-00|same"
out=$(fl_in "$REPO" settle | tr -d '\r'); st=$?
check "settle a: a dead holder's lock is freed" \
  "$st|$out|$([ -f "$LOCK" ] && echo present || echo absent)" "0|fixed: freed the finish lock held by session s-set-00|absent"

fl_in "$REPO" --session s-set-0002 take --base main
beat_aged s-set-0002 1860
git -C "$REPO" commit -q --allow-empty -m 'main moved'
moved=$(head_of main)
out=$(fl_in "$REPO" settle | tr -d '\r'); st=$?
check "settle b: a dead holder's lock the base moved under is failed" \
  "$st|$out|$(lk '[.state, .failedHead]')" \
  "1|left: the finish lock failed at $moved — finish-lock clear after checking $REPO|[\"failed\",\"$moved\"]"
fl_in "$REPO" clear

fl_in "$REPO" --session s-set-0003 take --base main
beat_aged s-set-0003 181
before=$(sum)
out=$(fl_in "$REPO" settle | tr -d '\r'); st=$?
check "settle c: a gone holder that is not dead is reported, not settled" \
  "$st|$out|$([ "$(sum)" = "$before" ] && echo same)" \
  "1|left: the finish lock is held by session s-set-00, owner session is gone (beat 3m old), not dead — not settled|same"
beat_aged s-set-0003 0
out=$(fl_in "$REPO" settle | tr -d '\r'); st=$?
check "settle: a live holder and a free lock say nothing" \
  "$st|$out|$(fl_in "$REPO" --session s-set-0003 release; fl_in "$REPO" settle; echo $?)" "0||0"

mkdir -p "$(dirname "$LOCK")"
printf '{"state":"failed","holder":{"kind":"session","id":"s-set-0004"},"failedHead":"abc1234","checkout":"%s"}\n' "$TMP/wt" > "$LOCK"
out=$(fl_in "$REPO" settle | tr -d '\r'); st=$?
check "settle d: a failed lock names its recorded checkout" "$st|$out" "1|left: the finish lock failed at abc1234 — finish-lock clear after checking $TMP/wt"
printf '{"state":"failed","holder":{"kind":"session","id":"s-set-0004"},"failedHead":"abc1234"}\n' > "$LOCK"
out=$(fl_in "$REPO" settle | tr -d '\r')
check "settle d: an older failed lock names the primary" "$out" "left: the finish lock failed at abc1234 — finish-lock clear after checking $REPO"
printf 'not json\n' > "$LOCK"
out=$(fl_in "$REPO" settle | tr -d '\r'); st=$?
check "settle d: an unreadable lock" "$st|$out" "1|left: $LOCK cannot be read — finish-lock clear removes it"
rm -f "$LOCK"

# A run holder is judged by its owner with the run file: no beat, no
# transcript and a run file 25 hours old is an orphan, surely dead.
run_in s-set-run1
fl_in "$REPO" --session s-set-run1 take
rm -f "$HOME/.claude/dagents/sessions/cockpit/s-set-run1"
node -e 'const t = Date.now() / 1000 - 25 * 3600; require("fs").utimesSync(process.argv[1], t, t)' "$REPO/.dagents/sdd/auto-run/$RID.json"
out=$(fl_in "$REPO" settle | tr -d '\r'); st=$?
check "settle: a run holder whose owner left only an orphan run file is freed" \
  "$st|$out|$([ -f "$LOCK" ] && echo present || echo absent)" "0|fixed: freed the finish lock held by run $RID|absent"
ar_in "$REPO" --session s-set-run1 stop --reason "test done" >/dev/null 2>&1

# Exit 1 always comes with a left line, even when the run directory's lock cannot be taken.
fl_in "$REPO" --session s-set-0005 take --base main
beat_aged s-set-0005 1860
mv "$REPO/.dagents/sdd/auto-run" "$TMP/settle-runs"
printf 'x' > "$REPO/.dagents/sdd/auto-run"
out=$(fl_in "$REPO" settle 2>/dev/null | tr -d '\r'); st=$?
check "settle: a run directory that cannot be locked is said" "$st|$out" "1|left: finish lock could not run: the run directory's lock could not be taken"
rm -f "$REPO/.dagents/sdd/auto-run"
mv "$TMP/settle-runs" "$REPO/.dagents/sdd/auto-run"
rm -f "$LOCK"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
