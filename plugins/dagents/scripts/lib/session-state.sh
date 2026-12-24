# Sourced; functions only; needs jq. The session state file the cockpit writes
# (hooks/cockpit/register.tsx writeSessionState): the context window of one
# session, read in place of a guess from the model name.

# Scripts and libraries source one another, so one shell names this file
# several times; it loads once for each path it is named by.
[ "${_LOADED_SESSION_STATE-}" != "${BASH_SOURCE[0]}" ] || return 0

_ss_id() { printf '%s' "$1" | tr -c 'A-Za-z0-9' '-'; }

# ss_window SID [MODEL] — the recorded window in tokens; status 1 when the file
# is missing or unparseable, names another session, or holds no positive
# window. A window recorded under another model than MODEL is not trusted: it
# prints the file's model and returns 2. The models agree, after one trailing
# [...] is dropped from each, when either is empty or missing; they are equal;
# the file's model has no claude- prefix and is a --bounded component of MODEL
# (an alias such as opus); one is the other followed by -<digits> (a date
# suffix); or the file's model names none of haiku, sonnet, opus and fable as a
# --bounded component. jq reads the file on stdin: jq.exe cannot open the
# POSIX form of a Git Bash path.
ss_window() {
  local f out
  f="${HOME:-}/.claude/dagents/sessions/state/$(_ss_id "$1").json"
  [ -f "$f" ] || return 1
  out=$(MSYS_NO_PATHCONV=1 "${DAGENTS_JQ:-jq}" -r --arg sid "$1" --arg model "${2-}" '
      def bare: sub("\\[[^\\]]*\\]\\z"; "");
      def within($whole): . as $part | ("-" + $whole + "-") | contains("-" + $part + "-");
      def suffixed($base): startswith($base + "-") and (.[($base | length) + 1:] | explode | length > 0 and all(. >= 48 and . <= 57));
      def agree($file): ($file | if type == "string" then bare else "" end) as $f | ($model | bare) as $m
        | $f == "" or $m == "" or $f == $m
          or (($f | startswith("claude-") | not) and ($f | within($m)))
          or ($m | suffixed($f)) or ($f | suffixed($m))
          or (["haiku", "sonnet", "opus", "fable"] | all(. as $x | $x | within($f) | not));
      if type == "object" and .session == $sid and (.window | type) == "number"
         and .window > 0 and .window == (.window | floor)
      then (if agree(.model) then "ok\t\(.window)" else "drop\t\(.model)" end) else empty end' < "$f" 2>/dev/null | tr -d '\r') || return 1
  case $out in
    ok*) printf '%s\n' "${out#ok	}" ;;
    drop*) printf '%s\n' "${out#drop	}"; return 2 ;;
    *) return 1 ;;
  esac
}

# ss_prune — delete state files untouched for 30 days.
ss_prune() {
  find "${HOME:-}/.claude/dagents/sessions/state" -maxdepth 1 -type f -name '*.json' -mtime +30 -delete 2>/dev/null || true
}

_LOADED_SESSION_STATE=${BASH_SOURCE[0]}
