#!/usr/bin/env bash
# The guard's stand-down: a conflicted session start prints the block as JSON
# and every other hook stays silent; a fork runs the guard; a clean start
# leaves no marker.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$HERE/../../plugins/dagents"
pass=0 fail=0
check() { if [ "$2" = "$3" ]; then pass=$((pass + 1)); else printf 'FAIL - %s\n       got:  [%s]\n       want: [%s]\n' "$1" "$2" "$3"; fail=$((fail + 1)); fi; }
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home" CLAUDE_PLUGIN_DATA="$TMP/data" CLAUDE_PLUGIN_ROOT="$ROOT"
export WORKFLOW_GUARD_CLAUDE_DIR="$TMP/claude" WORKFLOW_GUARD_MANAGED_DIR="$TMP/managed" WORKFLOW_GUARD_PROJECT_DIR="$TMP/project"
mkdir -p "$HOME" "$TMP/claude/plugins" "$TMP/managed" "$TMP/project/.claude"
git init -q "$TMP/project"
printf '{"version":2,"plugins":{"dforge@drai-plugins":[{"scope":"user","installPath":"/x","version":"5"}]}}' > "$TMP/claude/plugins/installed_plugins.json"
printf '{"enabledPlugins":{"dforge@drai-plugins":true}}' > "$TMP/claude/settings.json"
event() { printf '{"session_id":"s1","cwd":"%s","source":"%s","hook_event_name":"%s","transcript_path":"%s/t.jsonl","stop_hook_active":false}' "$TMP/project" "$1" "$2" "$TMP"; }

out=$(event startup SessionStart | (cd "$TMP/project" && bash "$ROOT/scripts/session-start.sh"))
check "conflict: JSON with a systemMessage" "$(printf '%s' "$out" | jq -r '.systemMessage | contains("dforge@drai-plugins")')" "true"
check "conflict: the model is told too" "$(printf '%s' "$out" | jq -r '.hookSpecificOutput.additionalContext | contains("claude plugin disable dforge@drai-plugins --scope local")')" "true"
check "conflict: no dagents injection" "$(printf '%s' "$out" | grep -c 'using-dagents')" "0"
check "conflict: marker written" "$( [ -e "$TMP/data/workflow-guard/s1" ] && echo yes)" "yes"
# A bash script registration is traced; a node `hook <name>` one is tested by its behaviour below.
for hook in $(jq -r '.hooks | to_entries[] | select(.key != "SessionStart") | .value[].hooks[].command | select(startswith("bash \"${CLAUDE_PLUGIN_ROOT}/"))' "$ROOT/hooks/hooks.json" | sed -E 's#^bash "\$\{CLAUDE_PLUGIN_ROOT\}/##; s#"$##'); do
  silent=$(event startup Stop | (cd "$TMP/project" && bash "$ROOT/$hook" 2>&1)); code=$?
  check "conflict: $hook is silent" "$code:$silent" "0:"
  # It stops at its stand-down check: the marker test is its last command.
  trace=$(event startup Stop | (cd "$TMP/project" && bash -x "$ROOT/$hook" 2>&1 >/dev/null) | grep '^+' | tail -n 2 | tr '\n' '|')
  check "conflict: $hook exits at its stand-down check" "$trace" "+ '[' -e $TMP/data/workflow-guard/s1 ']'|+ exit 0|"
done
. "$HERE/fixtures/hook-run.sh"
nat() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
printf '<img src="a.png">\n' > "$TMP/project/Bad.tsx"
edit_event() { printf '{"session_id":"s1","cwd":"%s","hook_event_name":"PostToolUse","tool_name":"Edit","tool_input":{"file_path":"%s/Bad.tsx"}}' "$(nat "$TMP/project")" "$(nat "$TMP/project")"; }
check "conflict: hook edit is silent" "$(edit_event | CLAUDE_PLUGIN_DATA=$(nat "$TMP/data") HOOK_RUN_ROOT=$(nat "$ROOT") run_hook edit 2>&1; echo "exit $?")" "exit 0"
check "no conflict: hook edit prints the finding" "$(edit_event | CLAUDE_PLUGIN_DATA=$(nat "$TMP/no-data") HOOK_RUN_ROOT=$(nat "$ROOT") run_hook edit | jq -r .hookSpecificOutput.additionalContext | grep -c 'img-alt')" "1"
rm "$TMP/project/Bad.tsx"
# hook stop by its behaviour: a due handoff (the cockpit's budget note) and the
# message Done. hold the stop without the marker and print nothing with it.
mkdir -p "$HOME/.claude/dagents/sessions/turns"; : > "$HOME/.claude/dagents/sessions/turns/s1"; printf 'due\n' > "$HOME/.claude/dagents/sessions/turns/s1.handoff"
stop_event() { printf '{"session_id":"s1","cwd":"%s","hook_event_name":"Stop","transcript_path":"","stop_hook_active":false,"last_assistant_message":"Done."}' "$(nat "$TMP/project")"; }
check "conflict: hook stop is silent" "$(stop_event | CLAUDE_PLUGIN_DATA=$(nat "$TMP/data") HOOK_RUN_ROOT=$(nat "$ROOT") run_hook stop 2>&1; echo "exit $?")" "exit 0"
check "no conflict: hook stop prints the handoff hold" "$(stop_event | CLAUDE_PLUGIN_DATA=$(nat "$TMP/no-data") HOOK_RUN_ROOT=$(nat "$ROOT") run_hook stop | jq -r .systemMessage)" \
  "dagents held the stop: a budget note said handoff, and the message ends without the next step"
rm -f "$HOME/.claude/dagents/sessions/turns/s1" "$HOME/.claude/dagents/sessions/turns/s1.handoff"
check "conflict: no transcript record" "$(ls "$HOME/.claude/dagents/sessions/by-id" 2>/dev/null | wc -l | tr -d ' ')" "0"

printf '{"enabledPlugins":{"dforge@drai-plugins":false}}' > "$TMP/claude/settings.json"
: > "$TMP/data/workflow-guard/another"
event startup SessionStart | (cd "$TMP/project" && bash "$ROOT/scripts/session-start.sh") > /dev/null
check "clean start: marker removed" "$( [ -e "$TMP/data/workflow-guard/s1" ] && echo yes || echo no)" "no"
check "clean start: another session's marker stays" "$( [ -e "$TMP/data/workflow-guard/another" ] && echo yes || echo no)" "yes"
check "the guard's matcher includes fork" "$(jq -r '.hooks.SessionStart[0].matcher' "$ROOT/hooks/hooks.json")" "startup|resume|clear|compact|fork"

printf '{"enabledPlugins":{"dforge@drai-plugins":true}}' > "$TMP/claude/settings.json"
out=$(printf '{"session_id":"s2","cwd":"%s","source":"fork","hook_event_name":"SessionStart"}' "$TMP/project" | (cd "$TMP/project" && bash "$ROOT/scripts/session-start.sh"))
check "fork: guard runs" "$( [ -e "$TMP/data/workflow-guard/s2" ] && echo yes)" "yes"

printf '{"enabledPlugins":{"dforge@drai-plugins":false}}' > "$TMP/claude/settings.json"
mkdir -p "$TMP/nonode"
# Wrappers, not links: Git Bash's ln copies, and a copied Chocolatey shim such
# as jq.exe no longer finds the program it stands for.
for tool in bash sh cat jq git sed awk tr mkdir rm date grep head tail sort uname mktemp dirname basename printf wc cut env ls find cp mv touch stat od cygpath timeout sleep; do
  where=$(type -P "$tool" 2>/dev/null) || continue
  printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$where" > "$TMP/nonode/$tool"
  chmod +x "$TMP/nonode/$tool"
done
with_node=$(event resume SessionStart | (cd "$TMP/project" && bash "$ROOT/scripts/session-start.sh" 2>/dev/null))
no_node_out=$(event resume SessionStart | (cd "$TMP/project" && PATH="$TMP/nonode" bash "$ROOT/scripts/session-start.sh" 2>"$TMP/nonode.err"))
no_node_err=$(cat "$TMP/nonode.err")
check "node missing: no guard output on stderr" "$(printf '%s' "$no_node_err" | grep -c 'workflow-guard\|node: command not found')" "0"
# The first start wrote ~/.dagents/config.json; without node no setting is
# read, so the doctor says nothing of it at session start. The one difference
# a node-less start has is the line naming node, which the Stop hooks' silent
# pass relies on.
node_line=$'\n\ndagents: auto-run and next-step need node 22 or newer on PATH'
# jq for Windows writes each line break of a string as CRLF.
no_node_ctx=$(jq -r '.hookSpecificOutput.additionalContext' <<<"$no_node_out" | tr -d '\r')
check "node missing: the session start names node once" "$(printf '%s' "$no_node_ctx" | grep -o 'dagents: auto-run and next-step need node 22 or newer on PATH' | wc -l | tr -d ' ')" "1"
check "node missing: the session start prints what it prints with node and no conflict" \
  "${no_node_ctx/"$node_line"/}" \
  "$(jq -r '.hookSpecificOutput.additionalContext' <<<"$with_node" | tr -d '\r')"
check "node missing: the session start still injects the entry point" "$(printf '%s' "$no_node_out" | grep -c 'using-dagents')" "1"

# A hung dagents-migrate --legacy-handoffs holds the session start only to its bound.
cp -R "$ROOT" "$TMP/hung-migrate"
printf '#!/usr/bin/env bash\nexec sleep 60\n' > "$TMP/hung-migrate/scripts/dagents-migrate"
started=$SECONDS
out=$(event startup SessionStart | (cd "$TMP/project" && CLAUDE_PLUGIN_ROOT="$TMP/hung-migrate" bash "$TMP/hung-migrate/scripts/session-start.sh" 2>/dev/null))
check "a hung migrate: the entry skill is still injected" "$(printf '%s' "$out" | grep -c 'using-dagents')" "1"
check "a hung migrate: session start ends within its bound" "$(( SECONDS - started < 25 ))" "1"
printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
