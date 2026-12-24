#!/usr/bin/env bash
# lib/session-state.sh: the window the cockpit records per session, and the
# 30-day prune of state files.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
export HOME="$TMP/home" MSYS_NO_PATHCONV=1
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION
. "$HERE/../../plugins/dagents/scripts/lib/session-state.sh" || { echo "FAIL - lib/session-state.sh does not load"; exit 1; }
SD="$HOME/.claude/dagents/sessions/state"
mkdir -p "$SD"
state() { printf '{"session":"%s","updated":1,"window":%s,"model":"claude-x"}\n' "$2" "$3" > "$SD/$1.json"; } # state FILE SESSION WINDOW
window() { local out rc; out=$(ss_window "$1"); rc=$?; printf '%s:%s' "$rc" "$out"; }

state s-1 s-1 200000
check "a recorded window" "$(window s-1)" "0:200000"
rm -f "$SD/s-1.json"
check "no state file" "$(window s-1)" "1:"
printf 'not json\n' > "$SD/s-1.json"
check "an unparseable file" "$(window s-1)" "1:"
state s-1 s-2 200000
check "a file naming another session" "$(window s-1)" "1:"
state s-1 s-1 null
check "a null window" "$(window s-1)" "1:"
state s-1 s-1 0
check "a zero window" "$(window s-1)" "1:"
state a-b a:b 1000000
check "the file name is the sanitised id" "$(window a:b)" "0:1000000"

state old old 200000
state new new 200000
touch -t "$(date -u -r $(( $(date +%s) - 31 * 86400 )) +%Y%m%d%H%M 2>/dev/null || date -u -d '-31 days' +%Y%m%d%H%M)" "$SD/old.json"
ss_prune
check "ss_prune deletes a file untouched for 31 days" "$([ -e "$SD/old.json" ] && echo kept || echo deleted)" "deleted"
check "ss_prune keeps one from today" "$([ -e "$SD/new.json" ] && echo kept || echo deleted)" "kept"

# The prune runs from every session start.
state old old 200000
touch -t "$(date -u -r $(( $(date +%s) - 31 * 86400 )) +%Y%m%d%H%M 2>/dev/null || date -u -d '-31 days' +%Y%m%d%H%M)" "$SD/old.json"
printf '{"session_id":"s-9","transcript_path":"%s/t.jsonl","cwd":"%s","source":"startup"}\n' "$TMP" "$TMP" |
  timeout 60 bash "$HERE/../../plugins/dagents/scripts/session-start.sh" >/dev/null 2>&1
check "session start prunes a state file untouched for 31 days" "$([ -e "$SD/old.json" ] && echo kept || echo deleted)" "deleted"
check "session start keeps one from today" "$([ -e "$SD/new.json" ] && echo kept || echo deleted)" "kept"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
