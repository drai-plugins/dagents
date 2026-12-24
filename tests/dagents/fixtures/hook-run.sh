# run_hook <name>: runs the command of the registration in
# $HOOK_RUN_ROOT/hooks/hooks.json (default: the dagents plugin) whose command
# ends in " hook <name>", as Claude Code runs it, passing stdin, stdout,
# stderr and the exit status through.
_HOOK_RUN_DEFAULT_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../plugins/dagents" && { pwd -W 2>/dev/null || pwd; })

run_hook() {
  local root=${HOOK_RUN_ROOT:-$_HOOK_RUN_DEFAULT_ROOT} cmd
  # A native jq.exe cannot open a POSIX path, so the file goes in on stdin.
  cmd=$(jq -r --arg end " hook $1" '[.hooks[][].hooks[].command | select(endswith($end))][0] // empty' < "$root/hooks/hooks.json" | tr -d '\r')
  if [ -z "$cmd" ]; then
    printf 'run_hook: no registration for %s\n' "$1" >&2
    return 2
  fi
  CLAUDE_PLUGIN_ROOT=$root bash -c "$cmd"
}

# hook_input_native: the hook input on stdin with its cwd and transcript_path
# spelled as Claude Code gives them on Windows (cygpath -m), since a node hook
# cannot open mktemp's /tmp spelling. Elsewhere, and for stdin that is no JSON
# object, it passes stdin through. A hook that exits unread (no node) costs no
# SIGPIPE, as it costs Claude Code nothing.
hook_input_native() {
  local input cwd tp
  trap '' PIPE
  input=$(cat)
  if command -v cygpath >/dev/null 2>&1 \
     && cwd=$(jq -r 'if type == "object" then (.cwd // "" | strings) else error end' <<<"$input" 2>/dev/null | tr -d '\r'); then
    tp=$(jq -r '.transcript_path // "" | strings' <<<"$input" | tr -d '\r')
    [ -z "$cwd" ] || cwd=$(cygpath -m "$cwd")
    [ -z "$tp" ] || tp=$(cygpath -m "$tp")
    input=$(jq -c --arg cwd "$cwd" --arg tp "$tp" \
      'if (.cwd | type) == "string" then .cwd = $cwd else . end
       | if (.transcript_path | type) == "string" then .transcript_path = $tp else . end' <<<"$input" | tr -d '\r')
  fi
  printf '%s\n' "$input" 2>/dev/null || :
}

# hook_stop: the Stop hook as Claude Code runs its registration, the hook
# input's paths spelled natively.
hook_stop() { hook_input_native | run_hook stop; }
