#!/usr/bin/env bash
# The node guard of the edit and Stop hook registrations, run as Claude Code
# runs them (bash -c on the registration string): with no node on PATH the
# hook is silent and exits 0; a node that fails before printing anything
# leaves its exit status visible and holds nothing; with node, each
# registration reaches its hook, on Windows under every spelling Claude Code
# may give CLAUDE_PLUGIN_ROOT.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN="$(cd "$HERE/../../plugins/dagents" && pwd)"
START="$PLUGIN/scripts/turn-start.sh"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

command -v jq >/dev/null 2>&1 || { echo "hook-guard tests: jq is required" >&2; exit 2; }
command -v node >/dev/null 2>&1 || { echo "hook-guard tests: node is required" >&2; exit 2; }
TMP="$(mktemp -d)"
export WORKFLOW_GUARD_CLAUDE_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_MANAGED_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_PROJECT_DIR="$TMP/workflow-guard"
trap 'cd / && rm -rf "$TMP"' EXIT
export HOME="$TMP/home"; mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION DAGENTS_BUDGET CLAUDE_PROJECT_DIR CLAUDE_PLUGIN_DATA

win=0; command -v cygpath >/dev/null 2>&1 && win=1
nat() { if [ "$win" = 1 ]; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
# A PATH entry: a C:/ spelling would split at the drive colon.
path_entry() { if [ "$win" = 1 ]; then cygpath -u "$1"; else printf '%s' "$1"; fi; }

REPO="$TMP/repo"
git init -q "$REPO"
git -C "$REPO" config user.email t@example.com && git -C "$REPO" config user.name t && git -C "$REPO" config core.autocrlf false
mkdir -p "$REPO/src"
printf '<img src="a.png">\n' > "$REPO/src/Bad.tsx"
git -C "$REPO" add . && git -C "$REPO" commit -q -m base

# registration <hook>: the command of the registration ending in " hook <hook>".
registration() {
  jq -r --arg end " hook $1" '[.hooks[][].hooks[].command | select(endswith($end))][0] // empty' \
    < "$PLUGIN/hooks/hooks.json" | tr -d '\r'
}
EDIT_CMD=$(registration edit)
STOP_CMD=$(registration stop)
check "the edit registration exists" "$([ -n "$EDIT_CMD" ] && echo yes)" yes
check "the stop registration exists" "$([ -n "$STOP_CMD" ] && echo yes)" yes

# guard <command> <plugin root> [NAME=value...]: runs the registration string
# on the hook input in $TMP/in (a file, since a hook may exit unread), its
# stdout to $TMP/out and stderr to $TMP/err; prints its exit status.
guard() {
  local cmd=$1 root=$2; shift 2
  env "$@" CLAUDE_PLUGIN_ROOT="$root" "$BASH" -c "$cmd" <"$TMP/in" >"$TMP/out" 2>"$TMP/err"
  echo $?
}

edit_input() { # edit_input <session>
  jq -n --arg sid "$1" --arg cwd "$(nat "$REPO")" --arg f "$(nat "$REPO/src/Bad.tsx")" \
    '{hook_event_name:"PostToolUse",session_id:$sid,cwd:$cwd,transcript_path:"",tool_name:"Edit",tool_input:{file_path:$f}}'
}
# stop_input <session>: a new turn whose budget note said handoff, ending on
# a message with no next-step block.
stop_input() {
  jq -n --arg sid "$1" --arg cwd "$REPO" '{hook_event_name:"UserPromptSubmit",session_id:$sid,cwd:$cwd,prompt:"go"}' \
    | bash "$START" >/dev/null
  mkdir -p "$HOME/.claude/dagents/sessions/turns"
  printf 'due' > "$HOME/.claude/dagents/sessions/turns/$1.handoff"
  jq -n --arg sid "$1" --arg cwd "$(nat "$REPO")" \
    '{hook_event_name:"Stop",session_id:$sid,cwd:$cwd,transcript_path:"",stop_hook_active:false,last_assistant_message:"Done."}'
}
lint_witness() { jq -r '.hookSpecificOutput.additionalContext // empty' "$TMP/out" 2>/dev/null | grep -c 'src/Bad.tsx:1: img-alt'; }
hold_witness() {
  printf '%s:%s' "$(jq -r '.decision // empty' "$TMP/out" 2>/dev/null)" \
    "$(jq -r '.systemMessage // empty' "$TMP/out" 2>/dev/null | grep -c 'a budget note said handoff')"
}

ROOT_N=$(nat "$PLUGIN")

# --- no node on PATH: silent, exit 0 ---
mkdir -p "$TMP/no-node"
for hook in edit stop; do
  if [ "$hook" = edit ]; then cmd=$EDIT_CMD; else cmd=$STOP_CMD; fi
  edit_input g-0 > "$TMP/in"
  st=$(guard "$cmd" "$ROOT_N" PATH="$(path_entry "$TMP/no-node")")
  check "hook $hook, no node: exit 0" "$st" 0
  check "hook $hook, no node: no stdout" "$(cat "$TMP/out")" ""
  check "hook $hook, no node: no stderr" "$(cat "$TMP/err")" ""
done

# --- a node that fails before printing anything: status 1 shows, nothing held ---
mkdir -p "$TMP/bad-node"
printf '#!/bin/sh\nexit 1\n' > "$TMP/bad-node/node"
chmod +x "$TMP/bad-node/node"
edit_input g-1 > "$TMP/in"
st=$(guard "$EDIT_CMD" "$ROOT_N" PATH="$(path_entry "$TMP/bad-node"):$PATH")
check "hook edit, failing node: exit 1" "$st" 1
check "hook edit, failing node: no stdout" "$(cat "$TMP/out")" ""
stop_input g-2 > "$TMP/in"
st=$(guard "$STOP_CMD" "$ROOT_N" PATH="$(path_entry "$TMP/bad-node"):$PATH")
check "hook stop, failing node: exit 1" "$st" 1
check "hook stop, failing node: no stdout" "$(cat "$TMP/out")" ""

# --- with node, each registration reaches its hook ---
# witnesses <label> <plugin root> [NAME=value...]
n=0
witnesses() {
  local label=$1 root=$2 st; shift 2
  n=$((n + 1))
  edit_input "w-e$n" > "$TMP/in"
  st=$(guard "$EDIT_CMD" "$root" "$@")
  check "hook edit, $label: exit 0" "$st" 0
  check "hook edit, $label: prints the lint finding" "$(lint_witness)" 1
  stop_input "w-s$n" > "$TMP/in"
  st=$(guard "$STOP_CMD" "$root" "$@")
  check "hook stop, $label: exit 0" "$st" 0
  check "hook stop, $label: prints the handoff hold" "$(hold_witness)" "block:1"
}
witnesses "with node" "$ROOT_N"

if [ "$win" = 1 ]; then
  witnesses 'root C:\…' "$(cygpath -w "$PLUGIN")"
  witnesses 'root C:/…' "$(cygpath -m "$PLUGIN")"
  witnesses 'root /c/…' "$(cygpath -u "$PLUGIN")"
  witnesses 'root C:/… without path conversion' "$(cygpath -m "$PLUGIN")" MSYS_NO_PATHCONV=1
fi

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
