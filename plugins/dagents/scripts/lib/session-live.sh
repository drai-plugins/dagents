# Sourced. Whether a session is still live: a Claude Code session's cockpit
# heartbeat, or with no cockpit its transcript's last write; a Codex session's
# rollout's last write. Defines functions and the thresholds only.

# Scripts and libraries source one another, so one shell names this file
# several times; it loads once for each path it is named by.
[ "${_LOADED_SESSION_LIVE-}" != "${BASH_SOURCE[0]}" ] || return 0

. "${BASH_SOURCE[0]%[/\\]*}/seams.sh"

AR_STALE_MINUTES=60
AR_BEAT_SECONDS=180
AR_DEAD_MINUTES=30
AR_ENDED_GRACE_MINUTES=5
AR_ORPHAN_HOURS=24

# A native jq.exe ends its lines CRLF.
_session_jq() { "${DAGENTS_JQ:-jq}" "$@" | tr -d '\r'; }

_session_safe() { printf '%s' "$1" | tr -c 'A-Za-z0-9' '-'; }

# session_age_text SECONDS — 45s, 12m, 3h or 2d.
session_age_text() {
  local s=$1
  if [ "$s" -lt 60 ]; then printf '%ss\n' "$s"
  elif [ "$s" -lt 3600 ]; then printf '%sm\n' $((s / 60))
  elif [ "$s" -lt 86400 ]; then printf '%sh\n' $((s / 3600))
  else printf '%sd\n' $((s / 86400)); fi
}

# session_transcript SESSION — the session's transcript: its by-id record's
# path, else the projects tree's <SESSION>.jsonl. Records hold native paths,
# so a Windows path is converted as scripts/lib/context.sh does.
session_transcript() {
  local rec tp
  rec="$HOME/.claude/dagents/sessions/by-id/$(_session_safe "$1").json"
  if [ -f "$rec" ]; then
    tp=$(_session_jq -r '.transcript_path // empty' < "$rec" 2>/dev/null | tr -d '\r')
    if [ -n "$tp" ] && command -v cygpath >/dev/null 2>&1; then tp=$(cygpath -u "$tp"); fi
    if [ -n "$tp" ] && [ -f "$tp" ]; then printf '%s\n' "$tp"; return 0; fi
  fi
  tp=$(ls -t "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/projects/*/"$1".jsonl 2>/dev/null | head -n 1)
  [ -n "$tp" ] || return 1
  printf '%s\n' "$tp"
}

# session_beat_file SESSION — where the session's cockpit writes its
# heartbeat: the epoch seconds of its last beat.
session_beat_file() {
  printf '%s/.claude/dagents/sessions/cockpit/%s\n' "${HOME:-}" "$(_session_safe "$1")"
}

# session_beat_age SESSION — seconds since the session's cockpit last beat;
# fails when the file is missing or holds no number. A beat up to
# AR_BEAT_SECONDS ahead of this clock is clock skew and reads as age 0; one
# further ahead fails, so session_gone reads it as gone.
session_beat_age() {
  local file beat age
  file=$(session_beat_file "$1")
  [ -f "$file" ] || return 1
  beat=$(head -n 1 "$file" | tr -dc '0-9')
  [ -n "$beat" ] || return 1
  age=$(( $(dr_now) - beat ))
  [ "$age" -ge $(( -AR_BEAT_SECONDS )) ] || return 1
  [ "$age" -ge 0 ] || age=0
  echo "$age"
}

# session_gone SESSION — status 0 when the session is gone, SESSION_GONE_REASON
# saying why: its cockpit beat is older than AR_BEAT_SECONDS, or, with no beat
# file, its transcript was not written within AR_STALE_MINUTES or it has none;
# a Codex session, as session_codex_idle says. Status 1 when it is live.
session_gone() {
  local sid=$1 tp age mtime
  SESSION_GONE_REASON=""; case $sid in codex-*) session_codex_idle "${sid#codex-}" || return 1; return 0 ;; esac
  if [ -z "$sid" ]; then SESSION_GONE_REASON="no session"; return 0; fi
  if [ -f "$(session_beat_file "$sid")" ]; then
    if ! age=$(session_beat_age "$sid"); then SESSION_GONE_REASON="beat unreadable"; return 0; fi
    [ "$age" -gt "$AR_BEAT_SECONDS" ] || return 1
    SESSION_GONE_REASON="beat $(session_age_text "$age") old"
    return 0
  fi
  if ! tp=$(session_transcript "$sid"); then SESSION_GONE_REASON="no beat, no transcript"; return 0; fi
  [ -n "$(find "$tp" -mmin +"$AR_STALE_MINUTES" 2>/dev/null)" ] || return 1
  mtime=$(stat -c %Y "$tp" 2>/dev/null || stat -f %m "$tp" 2>/dev/null) || mtime=""
  if [ -n "$mtime" ]; then age=$(session_age_text $(( $(dr_now) - mtime )))
  else age="over ${AR_STALE_MINUTES}m"; fi
  SESSION_GONE_REASON="no beat, transcript idle $age"
  return 0
}

# session_dead SESSION [RUNFILE] — status 0 when the session is surely dead,
# evidence an automatic stop may act on: its cockpit marked it ended at least
# AR_ENDED_GRACE_MINUTES ago, or beat AR_DEAD_MINUTES ago or more; with no beat
# file, its transcript idle past AR_STALE_MINUTES or a Codex rollout as
# session_codex_idle says; with neither, RUNFILE written over AR_ORPHAN_HOURS
# ago. Status 1 otherwise, an unreadable beat too. SESSION_GONE_REASON says why.
session_dead() {
  local sid=$1 runfile=${2:-} file line ended age tp mtime
  SESSION_GONE_REASON=""
  if [ -z "$sid" ]; then SESSION_GONE_REASON="no session"; return 0; fi
  file=$(session_beat_file "$sid")
  if [ -f "$file" ]; then
    if ! age=$(session_beat_age "$sid"); then SESSION_GONE_REASON="beat unreadable"; return 1; fi
    line=$(sed -n 2p "$file" | tr -d '\r')
    case $line in
      'ended '*)
        ended=${line#ended }
        case $ended in
          '' | *[!0-9]*) ;;
          *)
            if [ $(( $(date +%s) - ended )) -ge $(( AR_ENDED_GRACE_MINUTES * 60 )) ]; then
              SESSION_GONE_REASON="ended"
              return 0
            fi
            ;;
        esac
        ;;
    esac
    [ "$age" -ge $(( AR_DEAD_MINUTES * 60 )) ] || return 1
    SESSION_GONE_REASON="beat $(session_age_text "$age") old"
    return 0
  fi
  case $sid in
    codex-*)
      # No rollout found (status 2) falls through to the RUNFILE rule.
      session_codex_idle "${sid#codex-}"
      case $? in 0) return 0 ;; 1) return 1 ;; esac
      ;;
  esac
  if tp=$(session_transcript "$sid"); then
    [ -n "$(find "$tp" -mmin +"$AR_STALE_MINUTES" 2>/dev/null)" ] || return 1
    mtime=$(stat -c %Y "$tp" 2>/dev/null || stat -f %m "$tp" 2>/dev/null) || mtime=""
    if [ -n "$mtime" ]; then age=$(session_age_text $(( $(date +%s) - mtime )))
    else age="over ${AR_STALE_MINUTES}m"; fi
    SESSION_GONE_REASON="no beat, transcript idle $age"
    return 0
  fi
  [ -n "$runfile" ] && [ -f "$runfile" ] || return 1
  mtime=$(stat -c %Y "$runfile" 2>/dev/null || stat -f %m "$runfile" 2>/dev/null) || return 1
  [ $(( $(date +%s) - mtime )) -gt $(( AR_ORPHAN_HOURS * 3600 )) ] || return 1
  SESSION_GONE_REASON="orphan run file"
  return 0
}

# session_codex_rollout ID — the Codex thread ID's rollout, rollout-*-ID.jsonl,
# in the newest 31 day directories of ${CODEX_HOME:-$HOME/.codex}/sessions/
# <Y>/<M>/<D>, newest first, matched by file name only; the first match wins.
# Fails when none is found.
session_codex_rollout() {
  local root=${CODEX_HOME:-$HOME/.codex} days i n=0 f
  case $root in *\\* | ?:*) if command -v cygpath >/dev/null 2>&1; then root=$(cygpath -u "$root"); fi ;; esac
  days=("$root"/sessions/*/*/*/)
  for (( i = ${#days[@]} - 1; i >= 0 && n < 31; i-- )); do
    [ -d "${days[i]}" ] || continue
    n=$((n + 1))
    for f in "${days[i]}"rollout-*-"$1".jsonl; do
      if [ -f "$f" ]; then printf '%s\n' "$f"; return 0; fi
    done
  done
  return 1
}

# session_codex_idle_bound — sets _SESSION_CODEX_IDLE_MINUTES to the minutes a
# Codex rollout may sit unwritten before its session reads gone. Codex has no
# cockpit beat, and the longest a session legitimately waits is one heavy run:
# heavyRunWait for a slot, then up to an hour and two minutes. Read once per
# shell: each settings read starts node, and callers loop over sessions.
session_codex_idle_bound() {
  [ -z "${_SESSION_CODEX_IDLE_MINUTES:-}" ] || return 0
  local wait
  declare -F dagents_setting >/dev/null || . "${BASH_SOURCE[0]%[/\\]*}/dagents-env.sh"
  wait=$(dagents_setting heavyRunWait 3600)
  case $wait in '' | *[!0-9]*) wait=3600 ;; esac
  wait=$(( (wait + 3720 + 59) / 60 ))
  [ "$wait" -ge 240 ] || wait=240
  _SESSION_CODEX_IDLE_MINUTES=$wait
}

# session_codex_idle ID — status 0 when the Codex thread ID's rollout was last
# written over session_codex_idle_bound ago, SESSION_GONE_REASON naming its
# age by the real clock; status 1 while it is live (its rollout is recent);
# status 2 when no rollout is found.
session_codex_idle() {
  local tp bound mtime age
  tp=$(session_codex_rollout "$1") || return 2
  session_codex_idle_bound; bound=$_SESSION_CODEX_IDLE_MINUTES
  [ -n "$(find "$tp" -mmin +"$bound" 2>/dev/null)" ] || return 1
  if mtime=$(stat -c %Y "$tp" 2>/dev/null || stat -f %m "$tp" 2>/dev/null); then age=$(session_age_text $(( $(date +%s) - mtime )))
  else age="over ${bound}m"; fi
  SESSION_GONE_REASON="no beat, rollout idle $age"
}

# session_claim_gone SESSION — session_gone, or the session's cockpit marked
# its beat `ended` (the session closed) or `left` (a /clear or /resume moved
# the conversation to a new id while the old id's beat is still fresh),
# SESSION_GONE_REASON that word. A claim takes no grace; session_dead reads
# `ended` alone, with a grace, so a manual /clear does not hasten a run stop.
session_claim_gone() {
  local line
  case $1 in codex-* | '') ;; *)
    line=$(sed -n 2p "$(session_beat_file "$1")" 2>/dev/null | tr -d '\r')
    if [[ $line =~ ^(ended|left)\ [0-9]+$ ]]; then SESSION_GONE_REASON=${line%% *}; return 0; fi ;;
  esac
  session_gone "$1"
}

_LOADED_SESSION_LIVE=${BASH_SOURCE[0]}

# A Codex session has no cockpit beat, so its rollout's last write stands in
# for one, with a longer bound than a transcript's (session_codex_idle_bound).
# Accepted cost: an interactive Codex session idle past the bound reads as
# gone, as a Claude session with no cockpit does after AR_STALE_MINUTES.
session_current() {
  if [ -n "${CLAUDE_CODE_SESSION_ID:-}" ]; then printf '%s' "$CLAUDE_CODE_SESSION_ID"
  elif [[ ${CODEX_THREAD_ID:-${CODEX_SESSION_ID:-}} =~ ^[A-Za-z0-9_-]+$ ]]; then
    printf 'codex-%s' "${CODEX_THREAD_ID:-$CODEX_SESSION_ID}"
  fi
}
