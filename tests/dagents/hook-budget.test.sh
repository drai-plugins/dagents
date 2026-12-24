#!/usr/bin/env bash
# How many processes the hooks start on the edits and stops most turns make,
# where each start costs tens of milliseconds under Git Bash: an edit of a
# non-UI file, a stop that leaves only a non-UI change, and a stop with a turn
# stamp, no ledger and a message that asks nothing. Each of those ends in the
# hook's silent exit 0, so each must reach it within its budget. The node hook
# logs every child it starts to DAGENTS_SPAWN_LOG_FOR_TEST and the decision it
# reached to DAGENTS_TRACE_FOR_TEST; run_hook's own lookup is not counted.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../plugins/dagents/scripts"

pass=0 fail=0
within() { # within <name> <programs, one per line> <budget>
  local n; n=$(count "$2")
  if [ "$n" -le "$3" ]; then printf 'ok   - %s (%s of %s)\n' "$1" "$n" "$3"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: at most %s children\n       got:  %s (%s)\n' "$1" "$3" "$n" "$(tr '\n' ' ' <<<"$2" | sed 's/ $//')"; fail=$((fail + 1)); fi
}
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

command -v jq >/dev/null 2>&1 || { echo "hook-budget tests: jq is required" >&2; exit 2; }
command -v node >/dev/null 2>&1 || { echo "hook-budget tests: node is required" >&2; exit 2; }
TMP="$(mktemp -d)"
export WORKFLOW_GUARD_CLAUDE_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_MANAGED_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_PROJECT_DIR="$TMP/workflow-guard"
trap 'cd / && rm -rf "$TMP"' EXIT
cd "$TMP" || exit 1
export HOME="$TMP/home"; mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION DAGENTS_BUDGET CLAUDE_PROJECT_DIR CLAUDE_PLUGIN_DATA

REPO="$TMP/repo"
git init -q "$REPO"
git -C "$REPO" config user.email t@example.com && git -C "$REPO" config user.name t && git -C "$REPO" config core.autocrlf false
mkdir -p "$REPO/src"
printf 'export const App = () => <main>Hi</main>;\n' > "$REPO/src/App.tsx"
printf '# readme\n' > "$REPO/README.md"
git -C "$REPO" add . && git -C "$REPO" commit -q -m base

# starts <hook> — runs the hook on stdin with the spawn log and trace set, its
# output to $TMP/out and its trace to $TMP/trace; prints one program name per
# child the hook started.
starts() {
  local log="$TMP/spawns"
  : > "$log"; : > "$TMP/trace"
  DAGENTS_SPAWN_LOG_FOR_TEST=$(nat "$log") DAGENTS_TRACE_FOR_TEST=$(nat "$TMP/trace") \
    run_hook "$1" >"$TMP/out" 2>/dev/null
  jq -r '(.file // ("exec:" + .command)) | sub(".*[/\\\\]"; "") | sub("\\.exe$"; "")' < "$log" | tr -d '\r'
}
traced() { grep -qx "$1" "$TMP/trace" && echo yes || echo no; }
not_git() { grep -cvx git <<<"$1" | tr -d ' '; }
count() { [ -z "$1" ] && echo 0 || grep -c . <<<"$1"; }

# The edit hook is node, which opens native paths: on Windows, cygpath -m's.
nat() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
edit() { # edit <session> <file>
  jq -n --arg sid "$1" --arg cwd "$(nat "$REPO")" --arg f "$(nat "$2")" \
    '{hook_event_name:"PostToolUse",session_id:$sid,cwd:$cwd,transcript_path:"",tool_name:"Edit",tool_input:{file_path:$f}}'
}
prompt() { # prompt <session>
  jq -n --arg sid "$1" --arg cwd "$REPO" '{hook_event_name:"UserPromptSubmit",session_id:$sid,cwd:$cwd,prompt:"go"}' \
    | bash "$SCRIPTS/turn-start.sh" >/dev/null
}
stop() { # stop <session> <last message>
  jq -n --arg sid "$1" --arg cwd "$(nat "$REPO")" --arg msg "$2" \
    '{hook_event_name:"Stop",session_id:$sid,cwd:$cwd,transcript_path:"",stop_hook_active:false,last_assistant_message:$msg}'
}

. "$HERE/fixtures/hook-run.sh"

# --- an edit of a non-UI file ---
p=$(edit b-1 "$REPO/README.md" | starts edit)
check "edit of a non-UI file: reached edit:not-ui" "$(traced edit:not-ui)" yes
check "edit of a non-UI file: silent" "$(cat "$TMP/out")" ""
check "edit of a non-UI file: only git" "$(not_git "$p")" 0
within "edit of a non-UI file" "$p" 1

# --- a stop that leaves a non-UI change ---
prompt b-2
sleep 1
printf 'more\n' >> "$REPO/README.md"
p=$(stop b-2 'Done.' | starts stop)
check "stop with a non-UI change: reached stop:ui-none" "$(traced stop:ui-none)" yes
check "stop with a non-UI change: hook stop is silent" "$(cat "$TMP/out")" ""
check "stop with a non-UI change: only git" "$(not_git "$p")" 0
check "stop with a non-UI change: started git" "$([ "$(count "$p")" -ge 1 ] && echo yes || echo no)" yes
within "stop with a non-UI change: hook stop" "$p" 4
git -C "$REPO" checkout -q -- README.md

# --- a stop with a stamp, no ledger, a message that asks nothing ---
prompt b-3
p=$(stop b-3 'Done.' | starts stop)
check "stop with no ledger: reached stop:quiet" "$(traced stop:quiet)" yes
check "stop with no ledger: hook stop is silent" "$(cat "$TMP/out")" ""
check "stop with no ledger: only git" "$(not_git "$p")" 0
within "stop with a stamp, no ledger, no question" "$p" 4

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
