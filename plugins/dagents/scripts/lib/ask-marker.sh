# Sourced; functions only. The marker scripts/ask leaves beside the turn stamp:
# a question asked this turn, after the last recorded work, releases the Stop
# hooks' hold for that turn and no other.

ask_marker_path() { # ask_marker_path SESSION_ID
  printf '%s/.claude/dagents/sessions/turns/%s.asked\n' "${HOME:-}" "$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
}
