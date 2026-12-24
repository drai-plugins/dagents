#!/usr/bin/env bash
# lib/session-live.sh: a session is live while its cockpit beats, or, with no
# cockpit, while its transcript is written; gone otherwise, with a reason;
# surely dead only on stronger evidence (session_dead).
set -uo pipefail
unset CLAUDE_CONFIG_DIR CLAUDE_PROJECT_DIR CLAUDE_CODE_SESSION_ID

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/../../plugins/dagents/scripts/lib/session-live.sh"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME/.claude/dagents/sessions/cockpit" "$HOME/.claude/dagents/sessions/by-id" "$HOME/.claude/projects/p"

# ago SECONDS: that long ago as touch -t reads it, from GNU or BSD date.
ago() { local t=$(( $(date +%s) - $1 )); date -d "@$t" +%Y%m%d%H%M.%S 2>/dev/null || date -r "$t" +%Y%m%d%H%M.%S; }
beat() { printf '%s\n' "$2" > "$HOME/.claude/dagents/sessions/cockpit/$1"; } # beat <session> <epoch>
transcript() { # transcript <session> [seconds ago]
  local tp="$HOME/.claude/projects/p/$1.jsonl"
  printf '{}\n' > "$tp"
  printf '{"transcript_path":"%s"}\n' "$tp" > "$HOME/.claude/dagents/sessions/by-id/$1.json"
  [ -z "${2:-}" ] || touch -t "$(ago "$2")" "$tp"
}
gone() { session_gone "$1"; printf '%s|%s' "$?" "$SESSION_GONE_REASON"; } # gone <session>: status|reason

# beat_fresh_is_live
beat s-fresh "$(date +%s)"
check "beat_fresh_is_live" "$(gone s-fresh)" "1|"

# beat_old_is_gone
beat s-old $(( $(date +%s) - AR_BEAT_SECONDS - 60 ))
out=$(gone s-old)
check "beat_old_is_gone: status" "${out%%|*}" "0"
check "beat_old_is_gone: reason" "$(case ${out#*|} in 'beat '*' old') echo beat ;; *) echo "${out#*|}" ;; esac)" "beat"
check "beat_old_is_gone: the age" "${out#*|}" "beat 4m old"

# no_beat_idle_transcript_is_gone
transcript s-idle $(( (AR_STALE_MINUTES + 1) * 60 ))
out=$(gone s-idle)
check "no_beat_idle_transcript_is_gone: status" "${out%%|*}" "0"
check "no_beat_idle_transcript_is_gone: reason" "${out#*|}" "no beat, transcript idle 1h"
transcript s-busy
check "no_beat_idle_transcript_is_gone: a fresh transcript is live" "$(gone s-busy)" "1|"

# no_beat_missing_transcript_is_gone
out=$(gone s-none)
check "no_beat_missing_transcript_is_gone: status" "${out%%|*}" "0"
check "no session is gone" "$(gone '' | cut -d'|' -f1)" "0"

# a beat file outranks the transcript: a fresh transcript with an old beat is gone
transcript s-old
check "an old beat outranks a fresh transcript" "$(gone s-old | cut -d'|' -f1)" "0"

# session_dead: surely dead, never on an unreadable beat
dead() { session_dead "$@"; printf '%s|%s' "$?" "$SESSION_GONE_REASON"; } # dead <session> [run file]: status|reason
now=$(date +%s)
beat d-29m $(( now - 29 * 60 ))
check "session_dead: a beat 29 min old is not dead" "$(dead d-29m | cut -d'|' -f1)" "1"
beat d-30m $(( now - 30 * 60 ))
check "session_dead: a beat 30 min old is dead" "$(dead d-30m)" "0|beat 30m old"
beat d-181s $(( now - 181 ))
check "session_dead: a beat 181 s old is gone, not dead" "$(dead d-181s | cut -d'|' -f1)" "1"
beat d-abc abc
check "session_dead: an unreadable beat is never dead" "$(dead d-abc | cut -d'|' -f1)" "1"
printf '%s\nended %s\n' "$now" $(( now - 4 * 60 )) > "$HOME/.claude/dagents/sessions/cockpit/d-end4"
check "session_dead: ended 4 min ago with a fresh beat is not dead" "$(dead d-end4 | cut -d'|' -f1)" "1"
printf '%s\nended %s\n' $(( now - 5 * 60 )) $(( now - 5 * 60 )) > "$HOME/.claude/dagents/sessions/cockpit/d-end5"
check "session_dead: ended 5 min ago is dead" "$(dead d-end5)" "0|ended"
transcript d-idle $(( 61 * 60 ))
check "session_dead: no beat, transcript idle 61 min is dead" "$(dead d-idle)" "0|no beat, transcript idle 1h"
run="$TMP/run.json"
printf '{}\n' > "$run"
touch -t "$(ago $(( 5 * 60 )))" "$run"
check "session_dead: no beat, no transcript, a run file 5 min old is not dead" "$(dead d-none "$run" | cut -d'|' -f1)" "1"
touch -t "$(ago $(( 25 * 3600 )))" "$run"
check "session_dead: no beat, no transcript, a run file 25 h old is dead" "$(dead d-none "$run")" "0|orphan run file"
check "session_dead: the orphan rule needs the run file" "$(dead d-none | cut -d'|' -f1)" "1"
check "session_dead: no session is dead" "$(dead '')" "0|no session"

# V5: a Codex session never beats; its rollout's last write is its liveness
# signal, read against max(240, ceil((heavyRunWait + 3720) / 60)) minutes.
unset CODEX_HOME DAGENTS_NO_SETTINGS
CID=01900000-1111-7111-8111-111111111111
rollout() { # rollout <Y/M/D> <minutes ago> [id] [codex home]
  local f="${4:-$HOME/.codex}/sessions/$1/rollout-2026-12-10T00-00-00-${3:-$CID}.jsonl"
  mkdir -p "${f%/*}"
  printf '{}\n' > "$f"
  touch -t "$(ago $(( $2 * 60 )))" "$f"
}
codex() { printf '%s / %s' "$(gone "codex-$CID")" "$(dead "codex-$CID" "$@")"; } # codex [run file]

# A1: an idle Codex rollout reads gone
rollout 2026/12/10 241
check "a rollout idle 241 min is gone and dead" "$(codex)" "0|no beat, rollout idle 4h / 0|no beat, rollout idle 4h"
rm -rf "$HOME/.codex"
rollout 2026/12/10 241 "$CID" "$TMP/elsewhere"
check "CODEX_HOME names the sessions tree" "$(CODEX_HOME="$TMP/elsewhere" codex)" "0|no beat, rollout idle 4h / 0|no beat, rollout idle 4h"

# A2: a 90-minute rollout and a missing one read live
rollout 2026/12/10 90
check "a rollout written 90 min ago is live" "$(codex)" "1| / 1|"
rollout 2026/12/09 600
check "the newest day directory decides" "$(codex)" "1| / 1|"
rm -rf "$HOME/.codex"
rollout 2026/12/11 600 01900000-0000-0000-0000-000000000000
touch -t "$(ago $(( 25 * 3600 )))" "$run"
check "no rollout is live; dead only by the orphan rule" "$(codex "$run")" "1| / 0|orphan run file"
touch -t "$(ago 3600)" "$run"
check "no rollout and a fresh run file" "$(codex "$run")" "1| / 1|"
for d in 01 02 03 04 05 06 07 08 09 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31; do
  mkdir -p "$HOME/.codex/sessions/2027/01/$d"
done
rollout 2026/12/10 600
check "a rollout past the newest 31 day directories is not found" "$(codex)" "1| / 1|"
rm -rf "$HOME/.codex"

# A3: the bound follows heavyRunWait
bash "$HERE/../../plugins/dagents/scripts/dagents-config" set heavyRunWait 14400 >/dev/null
rollout 2026/12/10 300
check "idle 300 min under a 302 min bound is live" "$(codex)" "1| / 1|"
rollout 2026/12/10 303
check "idle 303 min under a 302 min bound is gone" "$(codex)" "0|no beat, rollout idle 5h / 0|no beat, rollout idle 5h"
check "a shell reads the bound once" "$(session_codex_idle_bound; echo "$_SESSION_CODEX_IDLE_MINUTES"; bash "$HERE/../../plugins/dagents/scripts/dagents-config" set heavyRunWait 3600 >/dev/null; session_codex_idle_bound; echo "$_SESSION_CODEX_IDLE_MINUTES"; bash "$HERE/../../plugins/dagents/scripts/dagents-config" set heavyRunWait 14400 >/dev/null)" "$(printf '302\n302')"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
