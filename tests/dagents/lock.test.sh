#!/usr/bin/env bash
# lib/lock.sh: a reclaim removes only the lock instance it judged.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/../../plugins/dagents/scripts/lib/lock.sh"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
LOCK="$TMP/x.lockd"

# The owner a reclaim read releases and exits while the reclaim checks it, and
# a new holder takes the lock in between: the reclaim must leave that lock be.
sleep 0 & gone=$!
wait "$gone"
mkdir "$LOCK"
printf '%s\n' "$gone" > "$LOCK/pid"
uname -n > "$LOCK/host"
kill() {
  if [ "$1" = -0 ] && [ "${2:-}" = "$gone" ]; then
    rm -f -- "$LOCK/pid" "$LOCK/host" && rmdir -- "$LOCK"
    mkdir "$LOCK" && : > "$LOCK/claim" && uname -n > "$LOCK/host" && printf '%s\n' "$$" > "$LOCK/pid"
  fi
  command kill "$@"
}
dr_lock_reclaim "$LOCK"; status=$?
unset -f kill
check "a lock taken during the reclaim: not reclaimed" "$status" "1"
check "a lock taken during the reclaim: its holder keeps it" "$(cat "$LOCK/pid" 2>/dev/null)" "$$"
check "a lock taken during the reclaim: its claim stays" "$([ -e "$LOCK/claim" ] && echo yes || echo no)" "yes"
dr_lock_release "$LOCK"

# A dead owner's lock is still reclaimed.
mkdir "$LOCK"
printf '%s\n' "$gone" > "$LOCK/pid"
uname -n > "$LOCK/host"
dr_lock_reclaim "$LOCK"; status=$?
check "a dead owner's lock: reclaimed" "$status:$([ -e "$LOCK" ] && echo left || echo gone)" "0:gone"

# Where mkdir is not exclusive (uutils), a second reclaimer's mkdir of the
# guard answers 0 while another holds it: only the guard's claim decides.
mkdir "$LOCK"
printf '%s\n' "$gone" > "$LOCK/pid"
uname -n > "$LOCK/host"
mkdir "$LOCK.reclaim"
: > "$LOCK.reclaim/claim"
mkdir() {
  if [ "${2:-}" = "$LOCK.reclaim" ] && [ -d "$LOCK.reclaim" ]; then return 0; fi
  command mkdir "$@"
}
err="$(dr_lock_reclaim "$LOCK" 2>&1)"; status=$?
unset -f mkdir
check "a guard held by another reclaimer: not reclaimed" "$status:$([ -e "$LOCK" ] && echo left || echo gone)" "1:left"
check "a guard held by another reclaimer: its claim stays" "$([ -e "$LOCK.reclaim/claim" ] && echo yes || echo no)" "yes"
check "a guard held by another reclaimer: nothing printed" "$err" ""
rm -rf -- "$LOCK" "$LOCK.reclaim"

# A guard left claimed by a reclaimer killed inside it is reclaimed once old.
mkdir "$LOCK"
printf '%s\n' "$gone" > "$LOCK/pid"
uname -n > "$LOCK/host"
mkdir "$LOCK.reclaim"
: > "$LOCK.reclaim/claim"
err="$(DAGENTS_LOCK_STALE_SECONDS=-1 dr_lock_reclaim "$LOCK" 2>&1)"; status=$?
check "a stale claimed guard: the lock is reclaimed" "$status:$([ -e "$LOCK" ] && echo left || echo gone)" "0:gone"
check "a stale claimed guard: no guard is left" "$(ls -d "$LOCK".reclaim* 2>/dev/null | grep -c .)" "0"
check "a stale claimed guard: nothing printed" "$err" ""

# An owner kill -0 cannot signal (EPERM: another user's process) is alive.
sleep 30 & live=$!
mkdir "$LOCK"
printf '%s\n' "$live" > "$LOCK/pid"
uname -n > "$LOCK/host"
kill() {
  if [ "$1" = -0 ] && [ "${2:-}" = "$live" ]; then return 1; fi
  command kill "$@"
}
dr_lock_reclaim "$LOCK"; status=$?
unset -f kill
check "an owner kill -0 cannot signal: not reclaimed" "$status:$([ -e "$LOCK" ] && echo left || echo gone)" "1:left"
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null
rm -rf -- "$LOCK"

# dr_lock_reclaimable DIR judges as dr_lock_reclaim would, and creates and
# writes nothing.
listing() {
  local p
  find "$TMP" | sort | while IFS= read -r p; do
    printf '%s %s %s\n' "$p" "$(stat -c %Y -- "$p" 2>/dev/null || stat -f %m -- "$p")" \
      "$([ -f "$p" ] && cksum < "$p")"
  done
}
judge() { # judge <name> <want status>
  local before after status
  before="$(listing)"
  dr_lock_reclaimable "$LOCK"; status=$?
  after="$(listing)"
  check "dr_lock_reclaimable: $1" "$status" "$2"
  check "dr_lock_reclaimable: $1: nothing created or written" "$after" "$before"
}
owned() { # owned <pid> <host> [start]
  rm -rf -- "$LOCK"; mkdir "$LOCK"
  printf '%s\n' "$1" > "$LOCK/pid"
  printf '%s\n' "$2" > "$LOCK/host"
  [ $# -lt 3 ] || printf '%s\n' "$3" > "$LOCK/start"
}
sleep 30 & live=$!
owned "$gone" "$(uname -n)"
judge "this host, its process gone" 0
owned "$live" "$(uname -n)" "$(dr_proc_start "$live")"
judge "this host, live process with its start" 1
owned "$live" "$(uname -n)" "not-the-start"
judge "this host, live pid started at another time" 0
owned "$gone" "another-host.invalid"
judge "another host" 1
rm -rf -- "$LOCK"; mkdir "$LOCK"; touch -t 200001010000 "$LOCK"
judge "no pid, older than DR_LOCK_STALE_SECONDS" 0
rm -rf -- "$LOCK"; mkdir "$LOCK"
judge "no pid, fresh" 1
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null
rm -rf -- "$LOCK"

# A background child of the locked command must not inherit the flock
# descriptor, or the lock is held until that child exits.
if command -v flock >/dev/null 2>&1; then
  dr_locked "$TMP/b" bash -c 'sleep 30 >/dev/null 2>&1 & echo $! > "$0"' "$TMP/bg.pid"; first=$?
  check "a background child of the locked command: the first call ran" "$first:$([ -s "$TMP/bg.pid" ] && echo pid)" "0:pid"
  out=$(DAGENTS_LOCK_TENTHS=10 dr_locked "$TMP/b" true 2>&1); status=$?
  check "a background child of the locked command does not keep the lock" "$status:$out" "0:"
  bg=$(cat "$TMP/bg.pid" 2>/dev/null)
  [ -z "$bg" ] || kill "$bg" 2>/dev/null
else
  printf 'skip - a background child of the locked command does not keep the lock: no flock\n'
fi

if command -v flock >/dev/null 2>&1; then
  # The command's own 75 is its status, not a busy flock.
  err=$(dr_locked "$TMP/s" bash -c 'exit 75' 2>&1); status=$?
  check "under flock: a command exiting 75 returns 75, quietly" "$status:$err" "75:"
  # A busy marker a killed holder left is cleared by the next holder.
  : > "$TMP/m.flock-busy"
  err=$(dr_locked "$TMP/m" touch "$TMP/m-ran" 2>&1); status=$?
  check "under flock: a stale busy marker does not stop the lock" \
    "$status:$err:$([ -e "$TMP/m-ran" ] && echo ran):$([ -e "$TMP/m.flock-busy" ] && echo marker || echo none)" "0::ran:none"
  # A lock file that cannot be opened fails, runs nothing and frees the directory.
  mkdir "$TMP/d.lock"
  err=$(dr_locked "$TMP/d" touch "$TMP/d-ran" 2>&1); status=$?
  check "under flock: a lock file that cannot be opened fails with its reason" \
    "$status:$(grep -c 'd.lock: Is a directory' <<<"$err")" "1:1"
  check "under flock: a lock file that cannot be opened runs nothing and frees the directory" \
    "$([ -e "$TMP/d-ran" ] && echo ran || echo no):$([ -e "$TMP/d.lockd" ] && echo held || echo free)" "no:free"
else
  printf 'skip - under flock: a command exiting 75, a stale busy marker, an unopenable lock file: no flock\n'
fi

# A25: nine writers racing at the default wait all get the lock in turn.
printf '0\n' > "$TMP/c"
pids=()
for _ in 1 2 3 4 5 6 7 8 9; do
  dr_locked "$TMP/nine" bash -c 'n=$(cat "$0"); echo $((n + 1)) > "$0"' "$TMP/c" & pids+=($!)
done
statuses=""
for p in "${pids[@]}"; do wait "$p"; statuses="$statuses$?"; done
check "nine concurrent writers all get the lock" "$(cat "$TMP/c"):$statuses" "9:000000000"

# A missing parent directory fails at once with its reason, running nothing.
t0=$SECONDS
err=$(dr_locked "$TMP/no-such-dir/x" touch "$TMP/ran" 2>&1 >/dev/null); status=$?
check "a missing parent directory: fails with its reason" "$status:$err" "1:$TMP/no-such-dir/x.lockd: No such file or directory"
check "a missing parent directory: fails at once" "$((SECONDS - t0 < 2))" "1"
check "a missing parent directory: the command does not run" "$([ -e "$TMP/ran" ] && echo ran || echo no)" "no"

now_ms() { node -e 'process.stdout.write(String(Date.now()))'; }
msys=0
[[ ${OSTYPE-} != msys* && ${OSTYPE-} != cygwin* ]] || msys=1
# hold <lockd> <pid> [start] — a lock directory owned by <pid> on this host.
hold() {
  rm -rf -- "$1"; mkdir "$1"
  if [ $# -ge 3 ]; then printf '%s\n' "$3" > "$1/start"; else dr_proc_start "$2" > "$1/start"; fi
  dr_host_id > "$1/host"
  printf '%s\n' "$2" > "$1/pid"
}

# A20: the wait is slept time, on the schedule, its last sleep clipped.
cat > "$TMP/sleeplog" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$1" >> "$SLEEP_LOG"
EOF
chmod +x "$TMP/sleeplog"
export SLEEP_LOG="$TMP/sleeps"
sleep 30 & live=$!
hold "$TMP/w.lockd" "$live"
schedule() { # schedule <tenths> — the wait's status
  : > "$SLEEP_LOG"
  DAGENTS_LOCK_SLEEP="$TMP/sleeplog" DAGENTS_LOCK_TENTHS=$1 dr_locked "$TMP/w" true 2>/dev/null
}
slept_ms() { awk '{ t += $1 * 1000 } END { printf "%d\n", t + 0.5 }' "$SLEEP_LOG"; }
# Entries before the last outside the schedule: 0.010-0.019 s, or 0.1 s on MSYS.
off_schedule() {
  MSYS=$msys awk 'NR > 1 { if (ENVIRON["MSYS"] == 1 ? p != 0.1 : (p < 0.010 || p > 0.019)) bad++ }
    { p = $1 } END { print bad + 0 }' "$SLEEP_LOG"
}
schedule 0; status=$?
check "no wait: busy at once, no sleep" "$status:$(wc -l < "$SLEEP_LOG" | tr -d ' ')" "1:0"
schedule 1; status=$?
check "a 0.1 s wait sleeps exactly 0.1 s on the schedule" "$status:$(slept_ms):$(off_schedule)" "1:100:0"
check "a 0.1 s wait: the last sleep is clipped" \
  "$(MSYS=$msys awk '{ p = $1 } END { print (ENVIRON["MSYS"] == 1 ? p <= 0.1 : p <= 0.019) ? "yes" : "no" }' "$SLEEP_LOG")" "yes"
schedule 10; status=$?
check "a 1 s wait sleeps exactly 1 s" "$status:$(slept_ms)" "1:1000"
schedule 20; status=$?
check "a 2 s wait sleeps exactly 2 s" "$status:$(slept_ms)" "1:2000"
# Before the last entry: on the schedule until 1000 ms are slept, then 0.1 s.
check "a 2 s wait sleeps 0.1 s once 1 s is slept" \
  "$(MSYS=$msys awk '{ s[NR] = $1 } END {
    for (i = 1; i < NR; i++) {
      if (t >= 1000) { if (s[i] != 0.1) bad++ }
      else if (ENVIRON["MSYS"] == 1 ? s[i] != 0.1 : (s[i] < 0.010 || s[i] > 0.019)) bad++
      t += int(s[i] * 1000 + 0.5)
      if (s[i] == 0.1) late++
    }
    print bad + 0, (late > 0) }' "$SLEEP_LOG")" "0 1"
if [ "$msys" -eq 1 ]; then
  check "on MSYS every sleep is 0.1 s" "$(awk '$1 != 0.1' "$SLEEP_LOG" | grep -c .)" "0"
fi
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null
rm -rf -- "$TMP/w.lockd"

# A21: a start read from /proc is the bytes sed and awk print, whatever the
# command name holds.
if [ -r /proc/self/stat ]; then
  # A copy of bash waiting in a builtin read: a multi-call coreutils (uutils)
  # dispatches on the file run, so a renamed sleep would not start. The
  # process name comes from the file run.
  cp "$BASH" "$TMP/x) y z"
  mkfifo "$TMP/odd.fifo"
  "$TMP/x) y z" -c 'read -r -t 30 _ <> "$1"' odd "$TMP/odd.fifo" & odd=$!
  line=
  for _ in $(seq 1 50); do
    IFS= read -r line < "/proc/$odd/stat" 2>/dev/null
    case $line in *"(x) y z)"*) break ;; esac
    sleep 0.05
  done
  check "the command name holds ') ' and a space" "$(case $line in *"(x) y z)"*) echo yes ;; *) echo no ;; esac)" "yes"
  want=$(sed 's/^.*) //' "/proc/$odd/stat" | awk '{print $20}')
  check "dr_proc_start prints what sed and awk print" "$(dr_proc_start "$odd")" "$want"
  hold "$TMP/o.lockd" "$odd" "$want"
  err=$(DAGENTS_LOCK_TENTHS=5 dr_locked "$TMP/o" true 2>&1); status=$?
  check "an old start record reads live" \
    "$status:$(grep -c "pid $odd on" <<<"$err"):$([ -d "$TMP/o.lockd" ] && echo left || echo gone)" "1:1:left"
  kill "$odd" 2>/dev/null; wait "$odd" 2>/dev/null
  rm -rf -- "$TMP/o.lockd"
else
  printf 'skip - A21: an old start record reads live: no /proc\n'
fi

# A22: the host id is uname -n's value, whatever HOSTNAME says.
if [[ ${OSTYPE-} != darwin* ]]; then
  want=$(uname -n)
  check "host id equals uname -n" "$(dr_host_id)" "$want"
  check "host id under HOSTNAME=other-host" "$(export HOSTNAME=other-host; unset _DR_HOST_ID; dr_host_id)" "$want"
  check "host id under an empty HOSTNAME" "$(export HOSTNAME=; unset _DR_HOST_ID; dr_host_id)" "$want"
  x=$(unset _DR_HOST_ID; dr_host_id)
  check "host id in a command substitution" "$x" "$want"
else
  printf 'skip - A22: host id equals uname -n: macOS\n'
fi

# A23: a start rewritten while the holder lives is caught by the periodic
# check, not by the next poll.
sleep 30 & live=$!
hold "$TMP/r.lockd" "$live"
( sleep 0.3; printf '0\n' > "$TMP/r.lockd/start"; now_ms > "$TMP/r.at" ) &
rewriter=$!
DAGENTS_LOCK_TENTHS=60 dr_locked "$TMP/r" bash -c 'node -e "process.stdout.write(String(Date.now()))" > "$0"' "$TMP/r.got"; status=$?
wait "$rewriter"
gap=$(( $(cat "$TMP/r.got" 2>/dev/null || echo 0) - $(cat "$TMP/r.at" 2>/dev/null || echo 0) ))
upper=3000; [ "$msys" -eq 0 ] || upper=6000
check "a rewritten start is caught by the periodic check" \
  "$status:$([ "$gap" -ge 500 ] && [ "$gap" -le "$upper" ] && echo in-window || echo "gap $gap ms")" "0:in-window"
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null

# A24: no lock function changes the caller's noclobber.
noclobber() { [[ $- == *C* ]] && echo on || echo off; }
sleep 0 & gone=$!; wait "$gone"
sleep 30 & live=$!
for mode in +C -C; do
  set $mode; prior=$(noclobber)
  dr_locked "$TMP/n" true
  check "$mode: a taken lock" "$(noclobber)" "$prior"
  hold "$TMP/n.lockd" "$live"
  DAGENTS_LOCK_TENTHS=0 dr_locked "$TMP/n" true 2>/dev/null
  check "$mode: a busy lock" "$(noclobber)" "$prior"
  hold "$TMP/n.lockd" "$gone"
  dr_locked "$TMP/n" true
  check "$mode: a reclaimed lock" "$(noclobber):$([ -e "$TMP/n.lockd" ] && echo left || echo gone)" "$prior:gone"
  dr_lock_take "$TMP/n2.lockd"
  check "$mode: dr_lock_take alone" "$(noclobber)" "$prior"
  rm -rf -- "$TMP/n2.lockd"
  set +C
done
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null

# A11: a busy flock releases the directory before its busy line, writes no
# marker, and a release leaves another host's record alone.
if command -v flock >/dev/null 2>&1; then
  export FLOCK_LOG="$TMP/flock.log" FLOCK_BASE="$TMP/f"
  cat > "$TMP/flock75" <<'EOF'
#!/usr/bin/env bash
ls -d "$FLOCK_BASE".* >> "$FLOCK_LOG" 2>&1
exit 75
EOF
  chmod +x "$TMP/flock75"
  eval "$(declare -f dr_lock_release | sed 1s/dr_lock_release/_orig_release/)"
  dr_lock_release() {
    local rc
    echo release >> "$FLOCK_LOG"; ls -d "$FLOCK_BASE".* >> "$FLOCK_LOG" 2>&1
    _orig_release "$@"; rc=$?
    if [ -d "$FLOCK_BASE.lockd" ]; then echo present; else echo absent; fi >> "$FLOCK_LOG"
    return "$rc"
  }
  rm() { case " $* " in *flock-busy*) echo "rm $*" >> "$FLOCK_LOG" ;; esac; command rm "$@"; }
  : > "$FLOCK_LOG"
  DAGENTS_FLOCK="$TMP/flock75" dr_locked "$TMP/f" true 2>> "$FLOCK_LOG"; status=$?
  unset -f rm
  eval "$(declare -f _orig_release | sed 1s/_orig_release/dr_lock_release/)"
  unset -f _orig_release
  check "a busy flock returns 1" "$status" "1"
  check "the directory is gone before the busy line" \
    "$(grep -v "^$TMP/f\." "$FLOCK_LOG" | sed -n '1,3p' | tr '\n' '|')" \
    "release|absent|dagents: $TMP/f is locked by another process (flock)|"
  check "the busy line prints once" "$(grep -c '(flock)' "$FLOCK_LOG")" "1"
  check "no busy marker is written" "$(grep -c 'flock-busy' "$FLOCK_LOG"):$(ls -d "$TMP"/f.flock-busy 2>/dev/null | grep -c .)" "0:0"
  mkdir "$TMP/h.lockd"; printf '%s\n' "$$" > "$TMP/h.lockd/pid"; printf 'other-host\n' > "$TMP/h.lockd/host"
  dr_lock_release "$TMP/h.lockd"
  check "another host's record survives a release" "$([ -d "$TMP/h.lockd" ] && echo left || echo gone)" "left"
  rm -rf -- "$TMP/h.lockd"
else
  printf 'skip - A11: flock busy releases first: no flock\n'
fi

# A8: a holder that exited, or a live pid started at another time, is
# reclaimed in time.
sleep 0 & gone=$!; wait "$gone"
hold "$TMP/e.lockd" "$gone"
t0=$(now_ms)
DAGENTS_LOCK_TENTHS=60 dr_locked "$TMP/e" true; status=$?
took=$(( $(now_ms) - t0 ))
limit=1500; [ "$msys" -eq 0 ] || limit=3000
check "an exited holder is reclaimed in time" "$status:$([ "$took" -le "$limit" ] && echo in-time || echo "$took ms")" "0:in-time"
sleep 30 & live=$!
hold "$TMP/e.lockd" "$live" "not-the-start"
t0=$(now_ms)
DAGENTS_LOCK_TENTHS=60 dr_locked "$TMP/e" true; status=$?
took=$(( $(now_ms) - t0 ))
limit=2000; [ "$msys" -eq 0 ] || limit=4000
check "a live pid started at another time is reclaimed in time" "$status:$([ "$took" -le "$limit" ] && echo in-time || echo "$took ms")" "0:in-time"
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null

# A9: a held lock's wait ends on time, naming its holder.
sleep 30 & live=$!
hold "$TMP/t.lockd" "$live"
t0=$(now_ms)
err=$(DAGENTS_LOCK_TENTHS=10 dr_locked "$TMP/t" true 2>&1); status=$?
took=$(( $(now_ms) - t0 ))
limit=2500; [ "$msys" -eq 0 ] || limit=6000
check "the wait ends on time" "$status:$([ "$took" -ge 900 ] && [ "$took" -le "$limit" ] && echo on-time || echo "$took ms")" "1:on-time"
check "the busy line names the holder" "$(grep -c "pid $live on $(dr_host_id);" <<<"$err")" "1"
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null
rm -rf -- "$TMP/t.lockd"

# A7: a complete record of another host is busy, and no poll, the first
# included, runs the reclaim check.
sleep 30 & live=$!
hold "$TMP/g.lockd" "$live"
printf 'other-host\n' > "$TMP/g.lockd/host"
eval "$(declare -f dr_lock_reclaim | sed 1s/dr_lock_reclaim/_orig_reclaim/)"
reclaims=0
dr_lock_reclaim() { reclaims=$((reclaims + 1)); _orig_reclaim "$@"; }
err=$(DAGENTS_LOCK_TENTHS=2 dr_locked "$TMP/g" true 2>&1; echo "status $? reclaims $reclaims")
eval "$(declare -f _orig_reclaim | sed 1s/_orig_reclaim/dr_lock_reclaim/)"
unset -f _orig_reclaim
check "another host's record is busy without a reclaim" \
  "$(grep -c "on other-host;" <<<"$err"):$(tail -1 <<<"$err"):$([ -d "$TMP/g.lockd" ] && echo left || echo gone)" "1:status 1 reclaims 0:left"
kill "$live" 2>/dev/null; wait "$live" 2>/dev/null
rm -rf -- "$TMP/g.lockd"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
