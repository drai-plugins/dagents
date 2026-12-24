#!/usr/bin/env bash
# suite-run records a command's run per HEAD, reuses a clean pass of the same
# tree, and prints a digest that never reports a failure as silence. Every case
# works in a throwaway git repository; HOME points into the temporary directory.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUITE="$HERE/../../plugins/dagents/scripts/suite-run"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <text> <needle>
  case $2 in
    *"$3"*) printf 'ok   - %s\n' "$1"; pass=$((pass + 1)) ;;
    *) printf 'FAIL - %s\n       missing: [%s]\n       in:      [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)) ;;
  esac
}
lacks() { # lacks <name> <text> <needle>
  case $2 in
    *"$3"*) printf 'FAIL - %s\n       unexpected: [%s]\n' "$1" "$3"; fail=$((fail + 1)) ;;
    *) printf 'ok   - %s\n' "$1"; pass=$((pass + 1)) ;;
  esac
}

TMP=$(mktemp -d)
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
# A PATH entry takes the POSIX form: Git Bash splits a C:/ path at its colon.
path_entry() { if command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s' "$1"; fi; }
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1
# The cases down to the slot section test the record, not the slot: they run as
# the command of a holder does, so none of them reads a setting or takes a slot.
export DR_HEAVY_RUN_HELD=1

REPO="$TMP/repo"
git init -q -b main "$REPO"
git -C "$REPO" config user.name Tester
git -C "$REPO" config user.email tester@example.com
printf 'one\n' > "$REPO/a.txt"
git -C "$REPO" add a.txt
git -C "$REPO" commit -q -m one
commit() { printf '%s\n' "$1" >> "$REPO/a.txt"; git -C "$REPO" commit -q -am "$1"; }

# probe.sh stands in for a test suite: it counts its runs in $PROBE_RUNS, prints
# the file it is given and exits with the code it is given.
export PROBE_RUNS="$TMP/runs"
cat > "$TMP/probe.sh" <<'PROBE'
echo x >> "$PROBE_RUNS"
[ -z "${2:-}" ] || cat "$2"
exit "${1:-0}"
PROBE
runs() { if [ -f "$PROBE_RUNS" ]; then wc -l < "$PROBE_RUNS" | tr -d ' '; else echo 0; fi; }
probe() { run -- bash "$TMP/probe.sh" "$@"; }
run() { out=$(cd "$REPO" && bash "$SUITE" "$@" 2>&1); rc=$?; }
rows() { wc -l < "$REPO/.dagents/suites.tsv" | tr -d ' '; }
last_row() { tail -n 1 "$REPO/.dagents/suites.tsv" | tr -d '\r'; }
field() { last_row | cut -f"$1"; }

printf '# tests 3\n# pass 3\n# fail 0\n' > "$TMP/out-tap-pass"
printf 'ok 1 - a\nnot ok 2 - b broke\nnot ok 3 - c broke\n# pass 1\n# fail 2\n' > "$TMP/out-tap-fail"
printf 'boom: something broke\nsecond line\n' > "$TMP/out-opaque"
seq 1 40 | sed 's/^/line /' > "$TMP/out-long"
printf 'bun test\n(pass) a\n(fail) b > breaks [1.2ms]\n\n 1 pass\n 1 fail\n' > "$TMP/out-bun"
printf 'ok   - one\nFAIL - two\n       want: [a]\n\n3 passed, 1 failed\n' > "$TMP/out-fail-word"
i=0; : > "$TMP/out-many"
while [ "$i" -lt 25 ]; do i=$((i + 1)); printf 'not ok %s - case %s\n' "$i" "$i" >> "$TMP/out-many"; done

# --- a first run, a reuse, and what ends one -------------------------------
HEAD1=$(git -C "$REPO" rev-parse HEAD)
probe 0 "$TMP/out-tap-pass"
check "a passing run exits 0" "$rc" "0"
has "a pass prints its verdict" "$out" "suite: pass (exit 0)"
has "a pass prints the counts it read" "$out" "counts: 3 pass, 0 fail"
check "the digest ends with the log path" "$(printf '%s\n' "$out" | tail -n 1 | cut -c1-5)" "log: "
check "the command ran once" "$(runs)" "1"
check "a run row has eleven columns" "$(last_row | awk -F'\t' '{print NF}')" "11"
check "the row records the tree" "$(field 8)" "$(git -C "$REPO" rev-parse 'HEAD^{tree}')"
check "a run inside a held slot records its tier, no wait and its source" "$(last_row | cut -f9-11 | tr '\t' ' ')" "heavy 0 run"
check "the row records HEAD" "$(field 1)" "$HEAD1"
check "the row records a clean tree" "$(field 2)" "clean"
check "the row records the command" "$(field 3)" "bash $TMP/probe.sh 0 $TMP/out-tap-pass"
check "the row records the exit" "$(field 4)" "0"
check "the row records a whole-second duration" "$(field 7 | grep -cE '^[0-9]+$')" "1"
check "the logged output is kept" "$(cat "$(field 5)")" "$(cat "$TMP/out-tap-pass")"
check "the run leaves the tree clean" "$(git -C "$REPO" status --porcelain --untracked-files=all)" ""

probe 0 "$TMP/out-tap-pass"
check "a repeat at the same HEAD exits 0" "$rc" "0"
has "a repeat reuses the pass" "$out" "suite: reused pass at ${HEAD1:0:7} ("
check "a reuse does not run the command" "$(runs)" "1"
check "a reuse records a row of its own" "$(rows) $(field 11)" "2 reused"

probe 0 "$TMP/out-opaque"
check "another command runs" "$(runs)" "2"

commit two
probe 0 "$TMP/out-tap-pass"
check "a new HEAD runs again" "$(runs)" "3"
HEAD2=$(git -C "$REPO" rev-parse HEAD)
check "the new row records the new HEAD" "$(field 1)" "$HEAD2"

# --- a dirty tree never reuses and never records a reusable row --------------
printf 'x\n' > "$REPO/scratch.txt"
probe 0 "$TMP/out-tap-pass"
check "a dirty tree runs despite a clean pass at this HEAD" "$(runs)" "4"
check "the dirty run is recorded as dirty" "$(field 2)" "dirty"
probe 0 "$TMP/out-tap-pass"
check "a dirty tree never reuses its own row" "$(runs)" "5"
rm "$REPO/scratch.txt"
probe 0 "$TMP/out-tap-pass"
has "a clean tree reuses the earlier clean pass" "$out" "suite: reused pass at ${HEAD2:0:7} ("
check "the dirty rows did not run it again" "$(runs)" "5"

commit three
printf 'x\n' > "$REPO/scratch.txt"
probe 0 "$TMP/out-tap-pass"
rm "$REPO/scratch.txt"
probe 0 "$TMP/out-tap-pass"
check "a pass recorded dirty is not reused once the tree is clean" "$(runs)" "7"
check "the clean run is recorded clean" "$(field 2)" "clean"

printf 'tracked change\n' >> "$REPO/a.txt"
probe 0 "$TMP/out-tap-pass"
check "a modified tracked file counts as dirty" "$(field 2)" "dirty"
git -C "$REPO" checkout -q -- a.txt

# --- a command that dirties the tree is recorded dirty -------------------------
commit four
run -- bash -c 'echo made > made.txt'
check "a run that leaves a file behind records dirty" "$(field 2)" "dirty"
rm "$REPO/made.txt"

# --- failures ----------------------------------------------------------------
commit five
probe 1 "$TMP/out-tap-fail"
check "a failing run exits with the command's code" "$rc" "1"
has "a failure prints its verdict" "$out" "suite: FAIL (exit 1)"
has "a failure prints the counts" "$out" "counts: 1 pass, 2 fail"
has "a failure prints its failing lines" "$out" "not ok 2 - b broke"
has "a failure prints every failing line" "$out" "not ok 3 - c broke"
lacks "a matched failure does not print the log tail" "$out" "last 30 lines"
check "the failing exit is recorded" "$(field 4)" "1"
before=$(runs)
probe 1 "$TMP/out-tap-fail"
check "a failure is never reused" "$(runs)" "$((before + 1))"

probe 7 "$TMP/out-opaque"
check "an unmatched failure keeps its exit code" "$rc" "7"
has "an unmatched failure is still a FAIL" "$out" "suite: FAIL (exit 7)"
has "an unmatched failure prints the log tail" "$out" "last 30 lines of "
has "an unmatched failure prints the output" "$out" "boom: something broke"
has "an unmatched failure names the log" "$out" "log: "

probe 4 "$TMP/out-long"
has "the tail holds the last line" "$out" "line 40"
has "the tail holds the 30th line from the end" "$out" "line 11"
lacks "the tail stops at 30 lines" "$out" "line 10"$'\n'
lacks "the tail drops the early lines" "$out" "line 1"$'\n'

probe 5
check "a failure with no output exits non-zero" "$rc" "5"
has "a failure with no output is still reported" "$out" "suite: FAIL (exit 5)"
has "a failure with no output names the log tail" "$out" "last 30 lines of "

probe 1 "$TMP/out-bun"
has "a Bun failing line is matched" "$out" "(fail) b > breaks [1.2ms]"
has "Bun counts are read" "$out" "counts: 1 pass, 1 fail"
lacks "a Bun passing line is not a failing line" "$out" "(pass) a"

probe 1 "$TMP/out-fail-word"
has "a line starting FAIL is matched" "$out" "FAIL - two"
has "a shell suite's summary supplies the counts" "$out" "counts: 3 pass, 1 fail"

probe 1 "$TMP/out-many"
check "at most 20 failing lines are printed" "$(printf '%s\n' "$out" | grep -c '^not ok')" "20"
has "the 20th failing line is printed" "$out" "not ok 20 - case 20"
lacks "the 21st failing line is not" "$out" "not ok 21 - case 21"

run -- bash -c 'printf "not ok 1 - crlf\r\n# pass 3\r\n# fail 1\r\n"; exit 1'
has "a CR does not hide a failing line" "$out" "not ok 1 - crlf"
has "a CR does not hide the counts" "$out" "counts: 3 pass, 1 fail"

run -- no-such-command-here
check "a command that does not start fails" "$rc" "127"
has "a command that does not start is reported" "$out" "suite: FAIL (exit 127)"

# --- timeout and heartbeat ---------------------------------------------------------
run --timeout 1 -- sleep 5
check "a timeout exits 124" "$rc" "124"
has "a timeout is a FAIL" "$out" "suite: FAIL (exit 124)"
check "a timeout is recorded" "$(field 4)" "124"
check "a timed-out run records its wall time" "$([ "$(field 7)" -ge 1 ] && [ "$(field 7)" -le 30 ] && echo yes || echo no)" "yes"

out=$(cd "$REPO" && SUITE_RUN_KILL_AFTER=1 bash "$SUITE" --timeout 1 -- bash -c 'trap "" TERM; sleep 30' 2>&1); rc=$?
check "a command that ignores TERM is still a timeout" "$rc" "124"
run --timeout 60 -- bash -c 'kill -KILL $$'
check "a command killed by SIGKILL inside its timeout keeps exit 137" "$rc" "137"

out=$(cd "$REPO" && SUITE_RUN_HEARTBEAT=1 bash "$SUITE" -- sleep 3 2>&1); rc=$?
check "a heartbeat run passes" "$rc" "0"
has "a running command prints a heartbeat" "$out" "suite-run: running "

# --- usage ---------------------------------------------------------------------------
run
check "no command exits 2" "$rc" "2"
run --
check "an empty command exits 2" "$rc" "2"
run bash -c true
check "a command without -- exits 2" "$rc" "2"
run --timeout x -- true
check "a bad timeout exits 2" "$rc" "2"
run --timeout 0 -- true
check "a zero timeout exits 2" "$rc" "2"
mkdir "$TMP/plain"
out=$(cd "$TMP/plain" && bash "$SUITE" -- true 2>&1); rc=$?
check "outside a git checkout exits 2" "$rc" "2"
has "outside a git checkout says so" "$out" "not in a git checkout"

# --- the same command in another directory is another command ------------------
commit three
probe 0 "$TMP/out-tap-pass"
before=$(runs)
mkdir -p "$REPO/sub"
out=$(cd "$REPO/sub" && bash "$SUITE" -- bash "$TMP/probe.sh" 0 "$TMP/out-tap-pass" 2>&1); rc=$?
check "the same command from a subdirectory runs again" "$(runs)" "$((before + 1))"
check "a subdirectory run records its directory" "$(field 3)" "(sub) bash $TMP/probe.sh 0 $TMP/out-tap-pass"
out=$(cd "$REPO/sub" && bash "$SUITE" -- bash "$TMP/probe.sh" 0 "$TMP/out-tap-pass" 2>&1); rc=$?
has "a repeat in the subdirectory is reused" "$out" "suite: reused pass at"
check "the subdirectory reuse does not run the command" "$(runs)" "$((before + 1))"

# --- arguments that differ only in where the spaces fall are different commands
before=$(runs)
run -- bash -c 'echo x >> "$PROBE_RUNS"; exit 0' x
run -- bash -c 'echo x >> "$PROBE_RUNS";' exit 0 x
check "arguments split differently do not reuse a pass" "$(runs)" "$((before + 2))"
check "the row keeps the argument boundaries" "$(field 3)" "bash -c echo\\ x\\ \\>\\>\\ \\\"\\\$PROBE_RUNS\\\"\\; exit 0 x"

# --- a six-column row from before the duration column is still reused ----------
commit six
HEAD6=$(git -C "$REPO" rev-parse HEAD)
legacy_log="$TMP/legacy.log"
: > "$legacy_log"
printf '%s\tclean\t%s\t0\t%s\t%s\n' "$HEAD6" "bash $TMP/probe.sh 0 $TMP/out-tap-pass" "$legacy_log" "$(date +%s)" >> "$REPO/.dagents/suites.tsv"
before=$(runs)
probe 0 "$TMP/out-tap-pass"
has "a six-column row is reused" "$out" "suite: reused pass at ${HEAD6:0:7} ("
check "reusing a six-column row does not run the command" "$(runs)" "$before"

# --- a HEAD that moved during the run records no reusable row (row 9) ---
printf '#!/usr/bin/env bash\ngit -C "%s" commit -q --allow-empty -m moved\n' "$REPO" > "$TMP/mover.sh"
run -- bash "$TMP/mover.sh"
check "a moved HEAD is recorded dirty" "$(field 2)" "dirty"
# --- a failed git status counts as dirty (row 10) ---
mv "$REPO/.git/index" "$REPO/.git/index.bak"; printf 'garbage' > "$REPO/.git/index"
probe 0 "$TMP/out-tap-pass"
check "a failed git status is not clean" "$(field 2)" "dirty"
mv "$REPO/.git/index.bak" "$REPO/.git/index"

# --- a HEAD switch during the clean check reuses nothing ---
# HEAD2 holds a clean pass; HEAD3 has the same tree and was never run. The shim
# checks HEAD3 out on the first git status, after suite-run has read HEAD.
git -C "$REPO" checkout -q --detach "$HEAD2"
HEAD3=$(git -C "$REPO" commit-tree -p "$HEAD2" -m three "$HEAD2^{tree}")
mkdir -p "$TMP/shim"
cat > "$TMP/shim/git" <<SHIM
#!/usr/bin/env bash
if [ "\${1:-}" = status ] && [ ! -e "$TMP/shim/switched" ]; then
  : > "$TMP/shim/switched"
  "$(command -v git)" -C "$REPO" checkout -q "$HEAD3"
fi
exec "$(command -v git)" "\$@"
SHIM
chmod +x "$TMP/shim/git"
before=$(runs)
out=$(cd "$REPO" && PATH="$(path_entry "$TMP/shim"):$PATH" bash "$SUITE" -- bash "$TMP/probe.sh" 0 "$TMP/out-tap-pass" 2>&1); rc=$?
check "a HEAD switch during the clean check runs the command" "$(runs)" "$((before + 1))"
lacks "a HEAD switch during the clean check: no reuse" "$out" "suite: reused pass"

# --- the record's columns, and reuse by tree -----------------------------------
# A fresh repository, so every case reads rows it wrote itself. probe.sh ignores
# a third argument, which gives each case a command of its own.
new_repo() { # new_repo DIR
  git init -q -b main "$1"
  git -C "$1" config user.name Tester
  git -C "$1" config user.email tester@example.com
  printf 'one\n' > "$1/a.txt"
  git -C "$1" add a.txt
  git -C "$1" commit -q -m one
}
REPO="$TMP/tree"
new_repo "$REPO"
RECORD="$REPO/.dagents/suites.tsv"
PASS="$TMP/out-tap-pass"
tree_id() { git -C "$REPO" rev-parse 'HEAD^{tree}'; }
empty_commit() { git -C "$REPO" commit -q --allow-empty -m "$1"; }
head_sha() { git -C "$REPO" rev-parse HEAD; }

run --tier task -- bash "$TMP/probe.sh" 0 "$PASS" a40
check "a task-tier row has eleven columns" "$(last_row | awk -F'\t' '{print NF}')" "11"
check "a task-tier row records its tree, tier, wait and source" "$(last_row | cut -f8-11 | tr '\t' ' ')" "$(tree_id) task 0 run"

probe 0 "$PASS" a34
X=$(head_sha)
run_row=$(last_row)
# A second passes, so a reuse row stamped with its own time would differ.
sleep 1
empty_commit e1
before=$(runs) n=$(rows)
probe 0 "$PASS" a34
has "a pass is reused at another commit with the same tree" "$out" "suite: reused pass at ${X:0:7} ("
check "the reuse does not run the command" "$(runs)" "$before"
check "the reuse row names the new HEAD and its source" \
  "$(rows) $(last_row | cut -f1,2,4,8,9,10,11 | tr '\t' ' ')" "$((n + 1)) $(head_sha) clean 0 $(tree_id) heavy 0 reused"
check "the reuse ends on the log of the run" "$(printf '%s\n' "$out" | tail -n 1)" "log: $(cut -f5 <<<"$run_row")"
check "a reuse row rests on the run row" "$(last_row | cut -f5-7)" "$(cut -f5-7 <<<"$run_row")"
empty_commit e2
probe 0 "$PASS" a34
check "a second reuse copies the run's log, end time and duration" "$(runs) $(field 11) $(last_row | cut -f5-7)" "$before reused $(cut -f5-7 <<<"$run_row")"

commit a35
before=$(runs)
probe 0 "$PASS" a34
check "no reuse when the tree differs" "$(runs)" "$((before + 1))"
printf 'x\n' > "$REPO/scratch.txt"
probe 0 "$PASS" a34
check "no reuse when the checkout is dirty" "$(runs)" "$((before + 2))"
lacks "a dirty checkout prints no reuse" "$out" "suite: reused pass"
rm "$REPO/scratch.txt"

H7=$(head_sha)
old_row() { printf '%s\tclean\tbash %s 0 %s %s\t0\t%s\t%s\t4\n' "$H7" "$TMP/probe.sh" "$PASS" "$1" "$legacy_log" "$(date +%s)" >> "$RECORD"; }
old_row old7
old_row old7b
before=$(runs)
probe 0 "$PASS" old7
has "an old seven-column row still matches by HEAD" "$out" "suite: reused pass at ${H7:0:7} ("
check "an old seven-column row: the command does not run" "$(runs)" "$before"
check "an old seven-column row: the reuse row copies its duration" "$(field 7) $(field 11)" "4 reused"
empty_commit e3
probe 0 "$PASS" old7b
check "an old seven-column row is not reused at another commit with the same tree" "$(runs)" "$((before + 1))"

W="$TMP/tree-wt"
git -C "$REPO" worktree add -q -b wt "$W"
git -C "$W" commit -q --allow-empty -m w
WH=$(git -C "$W" rev-parse HEAD)
(cd "$W" && bash "$SUITE" -- bash "$TMP/probe.sh" 0 "$TMP/out-opaque" a45 > /dev/null 2>&1)
w_log=$(tail -n 1 "$W/.dagents/suites.tsv" | tr -d '\r' | cut -f5)
before=$(runs) n=$(rows)
run --from "$W" -- bash "$TMP/probe.sh" 0 "$TMP/out-opaque" a45
has "--from reuses another checkout's pass" "$out" "suite: reused pass at ${WH:0:7} ("
check "--from runs nothing" "$(runs)" "$before"
check "the reused row goes to this checkout's record" "$(rows) $(last_row | cut -f1,11 | tr '\t' ' ')" "$((n + 1)) $(head_sha) reused"
copy=$(field 5)
check "the row names a copy of the log in this checkout" "$([ "$copy" -ef "$REPO/.dagents/suites/${w_log##*/}" ] && echo copy || echo "$copy")" "copy"
check "the copy holds the other checkout's log" "$(cat "$copy" 2>&1)" "$(cat "$w_log")"
check "the digest names the copy" "$(printf '%s\n' "$out" | tail -n 1)" "log: $copy"
before=$(runs)
run --from "$TMP/no-such-checkout" -- bash "$TMP/probe.sh" 0 "$TMP/out-opaque" a45-none
check "--from a checkout that is gone runs the command" "$rc $(runs)" "0 $((before + 1))"
run --from
check "--from without a checkout is a usage error" "$rc" "2"

before=$(runs) n=$(rows)
run --no-reuse --from "$W" -- bash "$TMP/probe.sh" 0 "$TMP/out-opaque" a45
check "--no-reuse runs where a pass exists" "$(runs)" "$((before + 1))"
check "--no-reuse records a run row" "$(rows) $(field 11)" "$((n + 1)) run"

H94=$(head_sha)
ci_row() { # ci_row RECORD NAME ID: a CI pass of probe NAME for the current tree, two minutes old
  printf '%s\tclean\tbash %s 0 %s %s\t0\thttps://example.test/runs/%s\t%s\t-\t%s\theavy\t0\tci:%s\n' \
    "$H94" "$TMP/probe.sh" "$PASS" "$2" "$3" "$(($(date +%s) - 120))" "$(tree_id)" "$3" >> "$1"
}
ci_row "$RECORD" a94 77
before=$(runs)
probe 0 "$PASS" a94
check "a reuse that rests on a CI row names the run, then the URL" "$out" \
  "suite: reused pass at ${H94:0:7} (2m; CI run 77)"$'\n'"log: https://example.test/runs/77"
check "a reuse that rests on a CI row runs nothing" "$(runs)" "$before"
check "the reused row keeps the URL and no duration" "$(last_row | cut -f5,7,11 | tr '\t' ' ')" "https://example.test/runs/77 - reused"
empty_commit e4
probe 0 "$PASS" a94
has "a reuse that rests on that reuse still names the run" "$out" "; CI run 77)"
ci_row "$W/.dagents/suites.tsv" a94w 78
logs=$(ls "$REPO/.dagents/suites" | wc -l | tr -d ' ')
run --from "$W" -- bash "$TMP/probe.sh" 0 "$PASS" a94w
has "--from a CI row names the run" "$out" "; CI run 78)"
check "--from a CI row copies no log and keeps the URL" "$(ls "$REPO/.dagents/suites" | wc -l | tr -d ' ') $(field 5)" "$logs https://example.test/runs/78"

run -- bash -c 'sleep 3'
took=$(field 7)
empty_commit e5
run -- bash -c 'sleep 3'
check "a reused row carries the duration" "$([ "$took" -ge 3 ] && last_row | cut -f7,11 | tr '\t' ' ' || echo "took $took")" "$took reused"

# --- the heavy-run slot ---------------------------------------------------------
# These cases run outside any held slot and keep their slots under $TMP. slow.sh
# is the probe: it writes its pid and "start <epoch-ms>" to the file it is given
# and, N seconds later, "end <epoch-ms>"; given a third file, it ends as soon as
# that file exists, so a holder lasts exactly as long as its case needs it.
unset DR_HEAVY_RUN_HELD
export DR_HEAVY_RUN_DIR="$TMP/slots"
CONFIG="$HERE/../../plugins/dagents/scripts/dagents-config"
S="$TMP/s"
mkdir -p "$S"
cat > "$TMP/slow.sh" <<'SLOW'
now() { node -e 'process.stdout.write(String(Date.now()))'; }
printf 'pid %s\nstart %s\n' "$$" "$(now)" >> "$2"
nap=""
trap 'kill "$nap" 2>/dev/null; exit 143' TERM
if [ -n "${3:-}" ]; then
  i=0
  while [ ! -e "$3" ] && [ "$i" -lt $(($1 * 10)) ]; do sleep 0.1; i=$((i + 1)); done
else
  sleep "$1" & nap=$!
  wait "$nap"
fi
printf 'end %s\n' "$(now)" >> "$2"
SLOW
R1="$TMP/r1" R2="$TMP/r2" WT="$TMP/r1-wt"
new_repo "$R1"
new_repo "$R2"
git -C "$R1" worktree add -q -b wt "$WT"
pids=""
go() { # go NAME DIR SUITE-RUN [ARG ...]: a run in the background, its output in $S/NAME.out and its exit in $S/NAME.rc
  local name="$1" dir="$2" script="$3"
  shift 3
  ( cd "$dir" && bash "$script" "$@" > "$S/$name.out" 2>&1; printf '%s\n' "$?" > "$S/$name.rc" ) &
  pids="$pids $!"
}
settle() { wait $pids 2>/dev/null; pids=""; }
rc_of() { cat "$S/$1.rc" 2>/dev/null; }
stamp() { awk -v k="$1" '$1 == k { print $2; exit }' "$S/$2" 2>/dev/null; } # stamp pid|start|end NAME
started() { local i=0; while [ -z "$(stamp start "$1")" ] && [ "$i" -lt 150 ]; do sleep 0.1; i=$((i + 1)); done; }
waiting() { local i=0; while ! grep -q -F 'waiting for the heavy-run lock' "$S/$1.out" 2>/dev/null && [ "$i" -lt 100 ]; do sleep 0.1; i=$((i + 1)); done; }
slot_files() { ls "$DR_HEAVY_RUN_DIR" 2>/dev/null | tr '\n' ' '; }
r2_rows() { if [ -f "$R2/.dagents/suites.tsv" ]; then wc -l < "$R2/.dagents/suites.tsv" | tr -d ' '; else echo 0; fi; }
serial() { # serial NAME A B: of two runs, the later started no earlier than the other ended
  local sa ea sb eb
  sa=$(stamp start "$2") ea=$(stamp end "$2") sb=$(stamp start "$3") eb=$(stamp end "$3")
  if [ -n "$sa" ] && [ -n "$ea" ] && [ -n "$sb" ] && [ -n "$eb" ] &&
    { { [ "$sa" -le "$sb" ] && [ "$sb" -ge "$ea" ]; } || { [ "$sb" -lt "$sa" ] && [ "$sa" -ge "$eb" ]; }; }; then
    check "$1" serial serial
  else
    check "$1" "a $sa-$ea, b $sb-$eb" serial
  fi
}

go 13a "$R1" "$SUITE" -- bash "$TMP/slow.sh" 2 "$S/13a"
go 13b "$WT" "$SUITE" -- bash "$TMP/slow.sh" 2 "$S/13b"
settle
serial "two heavy runs from two worktrees never overlap" 13a 13b
check "both runs exit 0" "$(rc_of 13a) $(rc_of 13b)" "0 0"
check "a finished run leaves no slot behind" "$(slot_files)" ""

go 14a "$R1" "$SUITE" -- bash "$TMP/slow.sh" 2 "$S/14a"
go 14b "$R2" "$SUITE" -- bash "$TMP/slow.sh" 2 "$S/14b"
settle
serial "two repositories share the slot" 14a 14b
check "both runs exit 0" "$(rc_of 14a) $(rc_of 14b)" "0 0"

# The form a gate with a Setup takes: "Setup && Command" as the one argument of
# bash -c, keyed on that text.
rows_in() { if [ -f "$1/.dagents/suites.tsv" ]; then wc -l < "$1/.dagents/suites.tsv" | tr -d ' '; else echo 0; fi; }
gate_key() { local key; key=$(printf '%q ' bash -c "$1"); printf '%s' "${key% }"; }
gate_a="unset X && bash '$TMP/slow.sh' 2 '$S/67a'" gate_b="unset X && bash '$TMP/slow.sh' 2 '$S/67b'"
before_a=$(rows_in "$R1") before_b=$(rows_in "$R2")
go 67a "$R1" "$SUITE" -- bash -c "$gate_a"
go 67b "$R2" "$SUITE" -- bash -c "$gate_b"
settle
serial "two gate-form runs never overlap and each records its row" 67a 67b
check "both gate-form runs exit 0" "$(rc_of 67a) $(rc_of 67b)" "0 0"
check "each checkout gains one row" "$(($(rows_in "$R1") - before_a)) $(($(rows_in "$R2") - before_b))" "1 1"
check "the first row is a run keyed on the command text" \
  "$(tail -n 1 "$R1/.dagents/suites.tsv" | tr -d '\r' | cut -f3,11)" "$(gate_key "$gate_a")$(printf '\t')run"
check "the second row is a run keyed on the command text" \
  "$(tail -n 1 "$R2/.dagents/suites.tsv" | tr -d '\r' | cut -f3,11)" "$(gate_key "$gate_b")$(printf '\t')run"

go 15h "$R1" "$SUITE" -- bash "$TMP/slow.sh" 30 "$S/15h" "$S/15h.go"
started 15h
(cd "$R2" && bash "$SUITE" --tier task -- bash "$TMP/slow.sh" 0 "$S/15t" > "$S/15t.out" 2>&1); rc=$?
: > "$S/15h.go"
settle
check "a task-tier run exits 0 while a heavy run holds the slot" "$rc" "0"
sh=$(stamp start 15h) eh=$(stamp end 15h) st=$(stamp start 15t) et=$(stamp end 15t)
check "a task-tier run starts and ends inside the holder's window" \
  "$([ -n "$st" ] && [ -n "$et" ] && [ -n "$eh" ] && [ "$st" -ge "$sh" ] && [ "$et" -le "$eh" ] && echo inside || echo "holder $sh-$eh, task $st-$et")" "inside"
lacks "a task-tier run does not wait for the slot" "$(cat "$S/15t.out")" "waiting for the heavy-run lock"
run --tier bogus -- true
check "an unknown tier is a usage error" "$rc" "2"

go 16h "$R1" "$SUITE" -- bash "$TMP/slow.sh" 30 "$S/16h" "$S/16h.go"
started 16h
before=$(r2_rows)
out=$(cd "$R2" && SUITE_RUN_SLOT_WAIT=2 bash "$SUITE" -- bash "$TMP/slow.sh" 0 "$S/16b" 2>&1); rc=$?
check "a wait past heavyRunWait exits 75" "$rc" "75"
check "a wait past heavyRunWait answers busy" "$(printf '%s\n' "$out" | tail -n 1)" "suite: busy"
check "a busy run never starts its command" "$([ -e "$S/16b" ] && echo started || echo not-started)" "not-started"
check "a busy run records no row" "$(r2_rows)" "$before"
check "the waiting line names the holder" \
  "$(printf '%s\n' "$out" | grep -c -F -x "suite-run: waiting for the heavy-run lock ($(git -C "$R1" rev-parse --show-toplevel | tr -d '\r'), held 0m, 1 slot(s))")" "1"
: > "$S/16h.go"
settle

# A dead pid is made by letting a process end, never by killing a live one.
rm -rf "$DR_HEAVY_RUN_DIR"
mkdir -p "$DR_HEAVY_RUN_DIR/slot-1"
sleep 0 & dead=$!
wait "$dead"
printf '%s\n' "$dead" > "$DR_HEAVY_RUN_DIR/slot-1/pid"
uname -n > "$DR_HEAVY_RUN_DIR/slot-1/host"
: > "$DR_HEAVY_RUN_DIR/slot-1/claim"
printf '%s\t%s\t%s\n' "$TMP/gone" "$dead" "$(date +%s)" > "$DR_HEAVY_RUN_DIR/slot-1.owner"
out=$(cd "$R1" && SUITE_RUN_SLOT_WAIT=5 bash "$SUITE" -- bash "$TMP/slow.sh" 0 "$S/17" 2>&1); rc=$?
check "a run behind a dead holder exits 0" "$rc" "0"
check "a run behind a dead holder runs its command" "$([ -n "$(stamp end 17)" ] && echo ran || echo not-run)" "ran"
lacks "a dead holder's slot is taken at once" "$out" "waiting for the heavy-run lock"
check "the dead holder's slot and owner file are gone afterwards" "$(slot_files)" ""

bash "$CONFIG" set heavyRunSlots 2 > /dev/null
# Two holders that end together when the case creates their gate file.
go 18a "$R1" "$SUITE" -- bash "$TMP/slow.sh" 30 "$S/18a" "$S/18.go"
go 18b "$WT" "$SUITE" -- bash "$TMP/slow.sh" 30 "$S/18b" "$S/18.go"
started 18a
started 18b
check "heavyRunSlots 2 lets two run at once" \
  "$([ -n "$(stamp start 18a)" ] && [ -n "$(stamp start 18b)" ] && [ -z "$(stamp end 18a)$(stamp end 18b)" ] && echo overlap || echo "a $(stamp start 18a)-$(stamp end 18a), b $(stamp start 18b)-$(stamp end 18b)")" "overlap"
go 18c "$R2" "$SUITE" -- bash "$TMP/slow.sh" 0 "$S/18c"
waiting 18c
early=$(stamp start 18c)
: > "$S/18.go"
settle
bash "$CONFIG" set heavyRunSlots 1 > /dev/null
first_end=$(stamp end 18a) eb=$(stamp end 18b) sc=$(stamp start 18c)
[ -n "$first_end" ] && [ -n "$eb" ] && [ "$eb" -ge "$first_end" ] || first_end=$eb
check "heavyRunSlots 2 holds a third" \
  "$([ -z "$early" ] && [ -n "$sc" ] && [ -n "$first_end" ] && [ "$sc" -ge "$first_end" ] && echo held || echo "started early [$early], first end $first_end, start $sc")" "held"

# The holder is kept for 7 seconds after the second run began to wait: longer
# than that run's 6-second timeout.
go 19h "$R1" "$SUITE" -- bash "$TMP/slow.sh" 30 "$S/19h" "$S/19h.go"
started 19h
go 19w "$R2" "$SUITE" --timeout 6 -- bash "$TMP/slow.sh" 1 "$S/19w"
waiting 19w
sleep 7
: > "$S/19h.go"
settle
check "a run that waited for the slot keeps its whole timeout" "$(rc_of 19w)" "0"
eh=$(stamp end 19h) sw=$(stamp start 19w)
check "that run waited for the holder" "$([ -n "$sw" ] && [ -n "$eh" ] && [ "$sw" -ge "$eh" ] && echo waited || echo "holder end $eh, start $sw")" "waited"
took=$(tail -n 1 "$R2/.dagents/suites.tsv" | tr -d '\r' | cut -f7)
check "the recorded duration counts from the slot" "$([ -n "$took" ] && [ "$took" -lt 6 ] && echo short || echo "$took")" "short"
# The holder was kept for 7 seconds after the waiting line, so the wait is at
# least that long on any host; the holder's own cap bounds it from above.
waited=$(tail -n 1 "$R2/.dagents/suites.tsv" | tr -d '\r' | cut -f10)
check "a heavy run records the seconds it waited for the slot" "$([[ $waited =~ ^[0-9]+$ ]] && [ "$waited" -ge 7 ] && [ "$waited" -le 40 ] && echo waited || echo "$waited")" "waited"
check "a heavy run records its tier and source" "$(tail -n 1 "$R2/.dagents/suites.tsv" | tr -d '\r' | cut -f9,11 | tr '\t' ' ')" "heavy run"
out=$(cd "$R2" && bash "$SUITE" --timeout 1 -- bash "$TMP/slow.sh" 3 "$S/19t" 2>&1); rc=$?
check "a command past its timeout still exits 124" "$rc" "124"

out=$(cd "$R1" && SUITE_RUN_SLOT_WAIT=3 bash "$SUITE" -- bash -c 'bash "$1" -- bash "$2" 0 "$3"' _ "$SUITE" "$TMP/slow.sh" "$S/55" 2>&1); rc=$?
check "a run started by the holder exits 0" "$rc" "0"
check "a run started by the holder runs its command" "$([ -n "$(stamp end 55)" ] && echo ran || echo not-run)" "ran"
lacks "a run started by the holder does not wait on it" "$(cat "$(printf '%s\n' "$out" | sed -n 's/^log: //p' | tail -n 1)" 2>&1)" "waiting for the heavy-run lock"
out=$(cd "$R1" && bash "$SUITE" -- bash -c 'printf "%s" "${DR_HEAVY_RUN_HELD-unset}" > "$1"' _ "$S/held-heavy" 2>&1)
check "the holder's command sees DR_HEAVY_RUN_HELD=1" "$(cat "$S/held-heavy" 2>&1)" "1"
out=$(cd "$R1" && bash "$SUITE" --tier task -- bash -c 'printf "%s" "${DR_HEAVY_RUN_HELD-unset}" > "$1"' _ "$S/held-task" 2>&1)
check "a task-tier run's command sees no held slot" "$(cat "$S/held-task" 2>&1)" "unset"

go 56h "$R1" "$SUITE" -- bash "$TMP/slow.sh" 30 "$S/56h" "$S/56h.go"
started 56h
go 56w "$R2" "$SUITE" -- bash "$TMP/slow.sh" 0 "$S/56w"
waiting 56w
git -C "$R2" commit -q --allow-empty -m moved
moved=$(git -C "$R2" rev-parse HEAD)
: > "$S/56h.go"
settle
check "HEAD is read after the wait" "$(tail -n 1 "$R2/.dagents/suites.tsv" | tr -d '\r' | cut -f1,2 | tr '\t' ' ')" "$moved clean"

: > "$TMP/a-file"
out=$(cd "$R1" && DR_HEAVY_RUN_DIR="$TMP/a-file/slots" bash "$SUITE" -- bash "$TMP/slow.sh" 0 "$S/57" 2> "$S/57.err"); rc=$?
check "an unwritable slot directory still runs: exit 0" "$rc" "0"
check "an unwritable slot directory still runs the command" "$([ -n "$(stamp end 57)" ] && echo ran || echo not-run)" "ran"
check "an unwritable slot directory warns once" "$(tr -d '\r' < "$S/57.err")" "suite-run: no heavy-run directory at $TMP/a-file/slots; running without the lock"

# Two runs of one command in one checkout: the second waits, then reads the
# first one's row instead of running the command again.
go 20a "$R1" "$SUITE" -- bash "$TMP/slow.sh" 1 "$S/20"
go 20b "$R1" "$SUITE" -- bash "$TMP/slow.sh" 1 "$S/20"
settle
check "a pass recorded during the wait is reused: the command ran once" "$(grep -c '^start ' "$S/20" 2>/dev/null)" "1"
has "a pass recorded during the wait is reused: one run says so" "$(cat "$S/20a.out" "$S/20b.out" 2>&1)" "suite: reused pass at"
check "a pass recorded during the wait is reused: both exit 0" "$(rc_of 20a) $(rc_of 20b)" "0 0"
out=$(cd "$R1" && bash "$SUITE" --no-reuse -- bash "$TMP/slow.sh" 0 "$S/20" 2>&1); rc=$?
check "--no-reuse skips the lookup after the slot too" "$rc $(grep -c '^start ' "$S/20" 2>/dev/null)" "0 2"

# exec, so that $! is suite-run itself and the signal reaches it.
rm -rf "$DR_HEAVY_RUN_DIR"
( cd "$R1" && exec bash "$SUITE" -- bash "$TMP/slow.sh" 30 "$S/int" ) > "$S/int.out" 2>&1 &
holder=$!
started int
check "an interrupted holder: the slot is held while it runs" "$([ -d "$DR_HEAVY_RUN_DIR/slot-1" ] && [ -f "$DR_HEAVY_RUN_DIR/slot-1.owner" ] && echo held || echo free)" "held"
kill -TERM "$holder"
i=0
while [ -n "$(slot_files)" ] && [ "$i" -lt 30 ]; do sleep 0.1; i=$((i + 1)); done
check "an interrupted holder frees the slot" "$(slot_files)" ""
wait "$holder"
check "an interrupted holder exits 130" "$?" "130"
probe_pid=$(stamp pid int)
i=0
while kill -0 "$probe_pid" 2>/dev/null && [ "$i" -lt 30 ]; do sleep 0.1; i=$((i + 1)); done
check "an interrupted holder leaves no command running" "$(kill -0 "$probe_pid" 2>/dev/null && echo alive || echo gone)" "gone"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
