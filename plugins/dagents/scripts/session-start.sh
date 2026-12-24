#!/usr/bin/env bash
# SessionStart hook: inject the using-dagents entry point, persist the
# session's transcript path for the budget tooling, and on the compact source
# append the compaction snapshot (scripts/lib/snapshot.sh). Injection must
# survive a missing jq or malformed stdin; persistence and the snapshot's
# transcript sections are allowed to degrade.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
. "${SCRIPT_DIR}/lib/roots.sh"
. "${SCRIPT_DIR}/lib/timeout.sh"

stdin_json="$(cat 2>/dev/null || true)"
# A second workflow plugin enabled beside dagents: the guard's block is the
# whole answer, and nothing else here runs (scripts/workflow-guard.mjs).
if command -v node >/dev/null 2>&1 && [ -f "$SCRIPT_DIR/workflow-guard.mjs" ]; then
  guard_out=$(printf '%s' "$stdin_json" | node "$(dr_native_path "$SCRIPT_DIR/workflow-guard.mjs")" --host claude --self dagents --hook session-start)
  if [ $? -eq 3 ]; then
    printf '%s\n' "$guard_out"
    exit 0
  fi
fi
transcript_path="" cwd=""

if command -v jq >/dev/null 2>&1 && [ -n "$stdin_json" ] \
   && jq -e . >/dev/null 2>&1 <<<"$stdin_json"; then
  session_id=$(jq -r '.session_id // empty' <<<"$stdin_json" | tr -d '\r')
  transcript_path=$(jq -r '.transcript_path // empty' <<<"$stdin_json" | tr -d '\r')
  cwd=$(jq -r '.cwd // empty' <<<"$stdin_json" | tr -d '\r')
  source_event=$(jq -r '.source // empty' <<<"$stdin_json" | tr -d '\r')
  # Every record below lives under $HOME; with HOME empty its paths would start
  # at /.claude, so nothing is persisted.
  if [ -n "${HOME:-}" ] && [ -n "$transcript_path" ] && [ -n "$cwd" ]; then
    sessions_dir="${HOME:-}/.claude/dagents/sessions"
    key=$(printf '%s' "$cwd" | tr -c 'A-Za-z0-9' '-')
    # Git Bash rewrites POSIX-looking values passed as native-binary arguments;
    # every --arg here is opaque data, so suppress the conversion.
    record=$(MSYS_NO_PATHCONV=1 jq -n --arg sid "$session_id" --arg tp "$transcript_path" \
            --arg cwd "$cwd" --arg src "$source_event" \
            --arg ts "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
            '{session_id:$sid,transcript_path:$tp,cwd:$cwd,source:$src,timestamp:$ts}' 2>/dev/null)
    # Two sessions in one checkout share the cwd record, last writer wins, so
    # each session also gets a record of its own under by-id/, which
    # scripts/lib/context.sh prefers. The cwd record stays as the fallback.
    # A record is replaced whole, so a reader never sees half of one.
    put_record() { # FILE
      local tmp
      tmp=$(mktemp "$1.XXXXXX" 2>/dev/null) || return 0
      { printf '%s\n' "$record" > "$tmp" && mv -f "$tmp" "$1"; } 2>/dev/null || rm -f "$tmp"
    }
    if [ -n "$record" ] && mkdir -p "$sessions_dir" 2>/dev/null; then
      put_record "${sessions_dir}/${key}.json"
      if [ -n "$session_id" ] && mkdir -p "$sessions_dir/by-id" 2>/dev/null; then
        put_record "$sessions_dir/by-id/$(printf '%s' "$session_id" | tr -c 'A-Za-z0-9' '-').json"
      fi
      # Every session start rewrites its own records, so one untouched for a
      # month belongs to a session or a checkout that is gone.
      find "$sessions_dir" "$sessions_dir/by-id" -maxdepth 1 -type f -name '*.json' -mtime +30 -delete 2>/dev/null || true
      if . "${SCRIPT_DIR}/lib/session-state.sh" 2>/dev/null; then ss_prune; fi
    fi
  fi
  # The cockpit writes its heartbeat here (scripts/lib/auto-run.sh
  # ar_beat_file) with $.fs.write, which need not create a directory, so a
  # start that records no session makes it too.
  if [ -n "${HOME:-}" ]; then
    cockpit_dir="$HOME/.claude/dagents/sessions/cockpit"
    mkdir -p "$cockpit_dir" 2>/dev/null || true
    find "$cockpit_dir" -maxdepth 1 -type f -mtime +30 -delete 2>/dev/null || true
    find "$HOME/.claude/dagents/sessions/doctor" -maxdepth 1 -type f -mtime +30 -delete 2>/dev/null || true
  fi
  # Background work dies with the process, so a launch made before a startup or
  # resume never sends its notification. the Stop hook counts only the
  # launches after this time as running.
  case "$source_event" in
    startup | resume)
      if [ -n "${HOME:-}" ] && [ -n "$session_id" ] && mkdir -p "${HOME:-}/.claude/dagents/sessions/turns" 2>/dev/null; then
        date -u +%Y-%m-%dT%H:%M:%S.000Z \
          > "${HOME:-}/.claude/dagents/sessions/turns/$(printf '%s' "$session_id" | tr -c 'A-Za-z0-9' '-').since" 2>/dev/null || true
      fi
      ;;
  esac
fi

# The frontmatter repeats the description the skill list already shows.
content="$(awk 'NR == 1 && $0 == "---" { fm = 1; next } fm && $0 == "---" { fm = 0; next } !fm' "${PLUGIN_ROOT}/skills/using-dagents/SKILL.md" 2>/dev/null || true)"
[ -n "$content" ] || exit 0

# Escape for JSON embedding with bash parameter substitution (single C-level
# pass per character class; no jq dependency on the injection path).
escape_for_json() {
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  s="${s//$'\n'/\\n}"
  s="${s//$'\r'/\\r}"
  s="${s//$'\t'/\\t}"
  printf '%s' "$s"
}

escaped=$(escape_for_json "$content")
# Skills call scripts by the plugin-root path with the working directory inside
# the project; this line is where the root is named.
plugin_root_shown=$PLUGIN_ROOT
if command -v cygpath >/dev/null 2>&1; then plugin_root_shown=$(cygpath -m "$PLUGIN_ROOT" 2>/dev/null || printf '%s' "$PLUGIN_ROOT"); fi
context="You have dagents. Its entry skill, 'dagents:using-dagents', follows; load every other skill with the Skill tool.\n\n${escaped}\n\nPlugin root: $(escape_for_json "$plugin_root_shown") — call scripts by this path, with the working directory inside the project"

# A greenfield project's position: one line computed from its roadmap, so a
# fresh or compacted session never has to remember which milestone it is in or
# which epic is still open. Anything that fails here injects nothing extra.
roadmap_line=""
roadmap_root=$(git -C "${cwd:-$PWD}" rev-parse --show-toplevel 2>/dev/null || true)
[ -z "$roadmap_root" ] || dagents_state_ignore "$roadmap_root"
if [ -n "$roadmap_root" ] && . "${SCRIPT_DIR}/lib/roadmap.sh" 2>/dev/null \
   && [ -n "$(roadmap_file "$roadmap_root" 2>/dev/null)" ]; then
  roadmap_line=$(bash "${SCRIPT_DIR}/roadmap" status --root "$roadmap_root" --line 2>/dev/null \
    | head -n 1 | tr -d '\001-\010\013\014\016-\037' || true)
  if [ -n "$roadmap_line" ]; then
    context="${context}\n\n$(escape_for_json "$roadmap_line")"
  fi
fi

# Open handoffs of every checkout and the mirror, counted only: unclaimed or
# claimed by a gone session, and younger than three days. repo-audit lists,
# recomputes and cleans them; nothing here recomputes or deletes.
handoffs_line=""
if [ -n "$roadmap_root" ]; then
  open_handoffs=$(bash "${SCRIPT_DIR}/with-timeout" 10 bash "${SCRIPT_DIR}/handoff" list --max-age 259200 "$roadmap_root" 2>/dev/null </dev/null \
    | tr -d '\r' | awk -F'\t' '$5 == "unclaimed" || $5 ~ / gone$/' | grep -c . || true)
  if [ "${open_handoffs:-0}" -ge 1 ]; then
    handoffs_line="$open_handoffs open handoffs (scripts/repo-audit lists them)."
    context="${context}\n\n$(escape_for_json "$handoffs_line")"
  fi
fi

# The workflow settings that differ from their defaults, as one line the skills
# read where they would otherwise ask (scripts/dagents-config workflow). Without
# Node, or with a settings file that cannot be read, nothing is added.
settings_line=$(bash "${SCRIPT_DIR}/dagents-config" workflow 2>/dev/null \
  | head -n 1 | tr -d '\001-\010\013\014\016-\037\r' || true)
if [ -n "$settings_line" ]; then
  context="${context}\n\n$(escape_for_json "$settings_line")"
fi

# bounded SECONDS CMD... — CMD under GNU timeout (timeout or gtimeout), else a
# watchdog. Only GNU timeout will do: it signals CMD's whole process group,
# where uutils' timeout signals CMD alone and leaves its children running.
# The watchdog starts CMD under set -m, in its own process group, which the
# kill takes whole: SIGTERM at the bound, SIGKILL 2 s later.
_bounded_watchdog() {
  local seconds=$1 pid watchdog status monitor=1
  case $- in *m*) ;; *) monitor=0 ;; esac
  shift
  set -m
  "$@" &
  pid=$!
  (sleep "$seconds"; kill -TERM -- "-$pid"; sleep 2; kill -KILL -- "-$pid") >/dev/null 2>&1 &
  watchdog=$!
  wait "$pid" 2>/dev/null
  status=$?
  # A member of CMD's group that outlived it keeps the watchdog, so its
  # signals still reach the survivor at the bound. Members TERMed with CMD
  # may still be exiting when CMD's wait returns: give them a second.
  local tries=0
  while [ "$tries" -lt 10 ] && kill -0 -- "-$pid" 2>/dev/null; do
    sleep 0.1
    tries=$((tries + 1))
  done
  if ! kill -0 -- "-$pid" 2>/dev/null; then
    kill -TERM -- "-$watchdog" 2>/dev/null
  fi
  wait "$watchdog" 2>/dev/null
  [ "$monitor" = 1 ] || set +m
  return "$status"
}
bounded() {
  if dagents_timeout && "$DAGENTS_TIMEOUT" --version 2>/dev/null | grep -q 'GNU coreutils'; then
    "$DAGENTS_TIMEOUT" -k 2 "$@"
  else
    _bounded_watchdog "$@"
  fi
}

# The doctor's --auto pass: stops the runs whose owner is surely dead and
# removes retired settings, each change said as a line. It runs in the
# directory the event names, never in the one the hook happened to start in,
# so it judges only that checkout's runs. Its lines are fitted in bytes (at
# least the characters), and a cut never splits a UTF-8 character.
doctor_lines=""
case ${source_event:-} in
  startup | resume | clear | fork)
    if command -v jq >/dev/null 2>&1 && [ -n "${HOME:-}" ] && [ -n "${session_id:-}" ] \
       && [ -n "$cwd" ] && [ -d "$cwd" ]; then
      doctor_dir="$HOME/.claude/dagents/sessions/doctor"
      mkdir -p "$doctor_dir" 2>/dev/null || true
      doctor_out=$(cd "$cwd" && bounded 10 bash "${DAGENTS_DOCTOR:-$SCRIPT_DIR/doctor}" --auto --session "$session_id" \
        --report "$doctor_dir/$(printf '%s' "$session_id" | tr -c 'A-Za-z0-9' '-').json" </dev/null 2>/dev/null)
      doctor_rc=$?
      case $doctor_rc in
        0 | 1 | 124 | 137 | 143)
          doctor_lines=$(printf '%s\n' "$doctor_out" | tr -d '\001-\011\013-\037\177' \
            | DOCTOR_TIMED_OUT=$([ "$doctor_rc" -gt 1 ] && echo 1) LC_ALL=C awk '
              function cut(s,   t) {
                if (length(s) <= 240) return s
                t = substr(s, 1, 240)
                if (t ~ /[\200-\377]$/) { sub(/[\200-\277]*$/, "", t); if (t ~ /[\300-\377]$/) t = substr(t, 1, length(t) - 1) }
                return t
              }
              $0 == "" { next }
              {
                line[++n] = cut("dagents doctor: " $0)
                if (index($0, "fixed: stopped auto run ") == 1) {
                  id = substr($0, 25); sub(/ .*/, "", id)
                  # The id comes from a run file: only a plain one goes into a command.
                  if (id ~ /^[A-Za-z0-9._-]+$/ && length(id) <= 64) line[++n] = cut("dagents doctor: the owner can resume it: ↻ Resume run in the pane, or scripts/auto-run resume --run " id "; do not resume it unasked")
                }
              }
              END {
                tail = ""
                if (ENVIRON["DOCTOR_TIMED_OUT"] != "") tail = "dagents doctor: timed out after 10 s; run /dagents:doctor"
                room = 1500 - (tail == "" ? 0 : length(tail) + 1)
                all = 0
                for (i = 1; i <= n; i++) all += length(line[i]) + 1
                if (all > room) room -= 60
                used = 0
                for (i = 1; i <= n; i++) {
                  if (used + length(line[i]) + 1 > room) break
                  print line[i]; used += length(line[i]) + 1
                }
                if (tail != "") print tail
                if (i <= n) print "dagents doctor: " (n - i + 1) " more lines; run /dagents:doctor"
              }')
          ;;
      esac
    fi
    ;;
esac
if [ -n "$doctor_lines" ]; then
  context="${context}\n\n$(escape_for_json "$doctor_lines")"
fi

# dagents reads none of the older names, so a repository that still has them
# would split its work between the old directories and the new ones unnoticed.
legacy_line=""
if [ -n "$roadmap_root" ]; then
  legacy=$(dagents_legacy_layout "$roadmap_root" | paste -sd, - | sed 's/,/, /g' | tr -d '\001-\037')
  [ -z "$legacy" ] || legacy_line="dagents: this repository still uses an older layout ($legacy); run the dagents:migrate skill (/dagents:migrate)"
  # A handoff an older plugin wrote, which only the migrate script names.
  while IFS=$'\t' read -r lh_path lh_subject; do
    [ -n "$lh_path" ] || continue
    legacy_line="${legacy_line:+$legacy_line$'\n'}dagents: $lh_path is a handoff in an older layout (subject $lh_subject); run the dagents:migrate skill (/dagents:migrate)"
  done < <(cd "$roadmap_root" && bash "${SCRIPT_DIR}/with-timeout" 10 bash "$SCRIPT_DIR/dagents-migrate" --legacy-handoffs 2>/dev/null </dev/null | tr -d '\001-\010\013-\037')
  [ -z "$legacy_line" ] || context="${context}\n\n$(escape_for_json "$legacy_line")"
fi

# A dforge 4.x project keeps its work under docs/dforge and .dforge, which
# dagents reads only as citations; a dforge 5 project is not one to migrate.
dforge_line=""
if [ -n "$roadmap_root" ] && dagents_dforge4_layout "$roadmap_root"; then
  dforge_line="dagents: dforge 4.x layout found (docs/dforge or .dforge); run the dagents:migrate skill (/dagents:migrate) to move it to dagents' names"
  context="${context}\n\n$(escape_for_json "$dforge_line")"
fi

# auto-run and next-step run on node 22 or newer, and the Stop hooks pass
# silently without it, so every start says so. An older node leaves a marker
# beside the turn stamp, so the Stop hooks start no node to read the version.
node_line=""
if ! command -v node >/dev/null 2>&1; then
  node_line="dagents: auto-run and next-step need node 22 or newer on PATH"
else
  oldnode_marker=""
  if [ -n "${HOME:-}" ] && [ -n "${session_id:-}" ]; then
    oldnode_marker="${HOME}/.claude/dagents/sessions/turns/$(printf '%s' "$session_id" | tr -c 'A-Za-z0-9' '-').oldnode"
  fi
  node_version=${DAGENTS_NODE_VERSION_FOR_TEST:-$(node -p process.versions.node 2>/dev/null)}
  node_version=${node_version%$'\r'}
  case ${node_version%%.*} in
    '' | *[!0-9]*) ;;
    *)
      if [ "${node_version%%.*}" -lt 22 ]; then
        node_line="dagents: auto-run and next-step need node 22 or newer on PATH (found $node_version)"
        [ -z "$oldnode_marker" ] || { mkdir -p "$(dirname "$oldnode_marker")" && : > "$oldnode_marker"; } 2>/dev/null || true
      elif [ -n "$oldnode_marker" ]; then
        rm -f "$oldnode_marker" 2>/dev/null
      fi
      ;;
  esac
fi
[ -z "$node_line" ] || context="${context}\n\n$(escape_for_json "$node_line")"

# GNU timeout under neither name (macOS ships none): suite-run, task-step and
# the review runners refuse to start, so every start says how to install it.
timeout_line=""
if ! dagents_timeout; then
  timeout_line="dagents: GNU timeout is not installed: run brew install coreutils (Homebrew installs it as gtimeout); suite-run, task-step and the review runners need it."
  context="${context}\n\n$(escape_for_json "$timeout_line")"
fi

# The compact source is detected without jq, so a machine without jq still
# gets the handoff and ledger sections. Hook output over 10,000 characters is
# replaced by a file reference, so the snapshot gets only the room the entry
# point leaves, with headroom for the wrapper text.
if grep -qE '"source"[[:space:]]*:[[:space:]]*"compact"' <<<"$stdin_json" \
   && . "${SCRIPT_DIR}/lib/snapshot.sh" 2>/dev/null; then
  cap=$(( 9500 - ${#content} - 400 - ${#roadmap_line} - ${#handoffs_line} - ${#settings_line} - ${#legacy_line} - ${#dforge_line} - ${#node_line} - ${#timeout_line} - ${#doctor_lines} ))
  [ "$cap" -le "$SNAPSHOT_CAP" ] || cap=$SNAPSHOT_CAP
  if [ "$cap" -gt 1000 ]; then
    # Transcript text can carry raw C0 controls (pasted terminal output with
    # ANSI codes); JSON forbids them unescaped and escape_for_json only covers
    # the newline, carriage return and tab it re-encodes.
    snapshot=$(snapshot_build "$transcript_path" "${cwd:-$PWD}" "$cap" "${session_id:-}" 2>/dev/null \
      | tr -d '\001-\010\013\014\016-\037' || true)
    if [ -n "$snapshot" ]; then
      context="${context}\n\n$(escape_for_json "$snapshot")"
    fi
  fi
fi

printf '{\n  "hookSpecificOutput": {\n    "hookEventName": "SessionStart",\n    "additionalContext": "%s"\n  }\n}\n' "$context"
exit 0
