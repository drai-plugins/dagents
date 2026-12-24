# Sourced by the suites. Where an auto run's state lives in a test repository:
# one run file per run under <primary>/.dagents/sdd/auto-run/, else the legacy
# <primary>/.dagents/sdd/auto-run.json.

_rs_field() { # _rs_field FILE FIELD — jq reads the file on stdin: a native jq.exe cannot open a POSIX path
  jq -r --arg f "$2" '.[$f] | if . == null then empty else tostring end' < "$1" 2>/dev/null | tr -d '\r'
}

# run_state_file REPO [SESSION] — the run file of SESSION in REPO (any session
# without one): the active one when exactly one is active, else the newest;
# with no run file, the legacy file's path, whether or not it exists.
# One jq reads every run file, joined on its stdin with a "|" string after
# each: a jq per field of each file was most of what the auto-run suites spent
# on Windows. A file that is not one JSON value breaks the alternation of
# answer and "|", and each file is then read on its own.
run_state_file() {
  local repo=$1 session=${2:-} f text all="" row active="" n=0 i=0 joined=1 files=() rows=() kept=()
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    files+=("$f")
    text=""
    IFS= read -r -d '' text < "$f" || true
    all+="$text"$'\n"|"\n'
  done < <(ls -t "$repo/.dagents/sdd/auto-run/"*.json 2>/dev/null)
  if [ "${#files[@]}" -eq 0 ]; then
    printf '%s\n' "$repo/.dagents/sdd/auto-run.json"
    return 0
  fi
  while IFS= read -r row; do
    rows+=("${row%$'\r'}")
  done < <(jq -r --arg s "$session" 'if type == "string" then "|" else [($s == "" or (.session != null and (.session | tostring) == $s)), (.active != null and (.active | tostring) == "true")] | map(tostring) | join(" ") end' <<<"$all" 2>/dev/null)
  [ "${#rows[@]}" -eq $((2 * ${#files[@]})) ] || joined=0
  for ((i = 0; joined && i < ${#rows[@]}; i += 2)); do
    if [ "${rows[i]}" = "|" ] || [ "${rows[i + 1]}" != "|" ]; then joined=0; fi
  done
  if [ "$joined" -eq 1 ]; then
    for ((i = 0; i < ${#files[@]}; i++)); do kept+=("${rows[2 * i]}"); done
    rows=("${kept[@]}")
    kept=()
  else
    rows=()
    for f in "${files[@]}"; do
      row=true
      if [ -n "$session" ] && [ "$(_rs_field "$f" session)" != "$session" ]; then row=false; fi
      if [ "$(_rs_field "$f" active)" = true ]; then row="$row true"; else row="$row false"; fi
      rows+=("$row")
    done
  fi
  i=0
  for f in "${files[@]}"; do
    row=${rows[i]}
    i=$((i + 1))
    case $row in true*) ;; *) continue ;; esac
    kept+=("$f")
    case $row in *" true") active=$f; n=$((n + 1)) ;; esac
  done
  if [ "${#kept[@]}" -eq 0 ]; then
    printf '%s\n' "$repo/.dagents/sdd/auto-run.json"
    return 0
  fi
  if [ "$n" -eq 1 ]; then printf '%s\n' "$active"; else printf '%s\n' "${kept[0]}"; fi
}

# run_state_id REPO [SESSION] — that file's runId, else legacy.
run_state_id() {
  local f id=""
  f=$(run_state_file "$@")
  [ ! -f "$f" ] || id=$(_rs_field "$f" runId)
  printf '%s\n' "${id:-legacy}"
}

# beat_aged SESSION SECONDS — SESSION's cockpit beat, SECONDS in the past;
# 200 is past AR_BEAT_SECONDS, so the session reads as gone.
beat_aged() {
  local f
  f="$HOME/.claude/dagents/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' "$(( $(date +%s) - $2 ))" > "$f"
}
