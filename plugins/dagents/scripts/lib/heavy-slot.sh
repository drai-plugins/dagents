# Sourced. The heavy-run slot: at most SLOTS heavy runs (a full suite, a gate,
# a CI mirror) at one time on this machine, across every checkout and both
# plugins. A slot is a lock directory of lock.sh, so one whose holder exited
# without releasing it is taken over. Defines functions only; bash 3.2.
#
# The slots live in ${DR_HEAVY_RUN_DIR:-$HOME/.darkraise/heavy-run}:
#   slot-<i>        the lock directory of slot i
#   slot-<i>.owner  <checkout top level> TAB <pid> TAB <start epoch>, for the
#                   line a waiting run prints

[ "${_LOADED_HEAVY_SLOT-}" != "${BASH_SOURCE[0]}" ] || return 0

. "${BASH_SOURCE[0]%[/\\]*}/lock.sh"

HEAVY_SLOT=""
HEAVY_SLOT_WAITED=0

# _heavy_slot_waiting DIR SLOTS — the line a waiting run prints. The holder
# named is the oldest owner among the slots that are held; a slot taken a
# moment ago may have no owner file yet.
_heavy_slot_waiting() {
  local dir="$1" slots="$2" i top pid began holder="" oldest="" now
  for ((i = 1; i <= slots; i++)); do
    [ -d "$dir/slot-$i" ] || continue
    top="" pid="" began=""
    { IFS=$'\t' read -r top pid began < "$dir/slot-$i.owner"; } 2>/dev/null || true
    [[ $began =~ ^[0-9]+$ ]] || continue
    if [ -z "$oldest" ] || [ "$began" -lt "$oldest" ]; then
      oldest=$began holder=$top
    fi
  done
  now=$(dr_now)
  [ -n "$oldest" ] && [ "$oldest" -le "$now" ] || oldest=$now
  printf 'suite-run: waiting for the heavy-run lock (%s, held %sm, %s slot(s))\n' \
    "${holder:-another run}" $(((now - oldest) / 60)) "$slots"
}

# heavy_slot_take SLOTS WAIT BEAT — take one of the slots 1..SLOTS, trying
# once a second for at most WAIT seconds, and printing the waiting line at
# once and every BEAT seconds. Returns 0 with HEAVY_SLOT (the slot's lock
# directory) and HEAVY_SLOT_WAITED (whole seconds) set; 75 when no slot came
# free in time; 1, after one line on stderr, when the slot directory cannot be
# created or written, so the caller runs without a slot. The wait is counted
# on the shell's own clock (SECONDS), so a fixed dr_now cannot stretch it.
heavy_slot_take() {
  local slots="$1" wait="$2" beat="$3" dir i slot top began said=""
  dir="${DR_HEAVY_RUN_DIR:-${HOME-}/.darkraise/heavy-run}"
  HEAVY_SLOT="" HEAVY_SLOT_WAITED=0
  if ! { mkdir -p -- "$dir" 2>/dev/null && [ -d "$dir" ] && [ -w "$dir" ]; }; then
    printf 'suite-run: no heavy-run directory at %s; running without the lock\n' "$dir" >&2
    return 1
  fi
  began=$SECONDS
  while :; do
    for ((i = 1; i <= slots; i++)); do
      slot="$dir/slot-$i"
      dr_lock_take "$slot" || continue
      # Set before the claim, so a release in a signal trap frees a slot this
      # shell holds from the moment its pid is written.
      HEAVY_SLOT=$slot
      if ! dr_lock_claim "$slot"; then HEAVY_SLOT=""; continue; fi
      HEAVY_SLOT_WAITED=$((SECONDS - began))
      top=$(git rev-parse --show-toplevel 2>/dev/null | tr -d '\r')
      printf '%s\t%s\t%s\n' "${top:-$PWD}" "$$" "$(dr_now)" > "$slot.owner.$$" 2>/dev/null &&
        mv -f -- "$slot.owner.$$" "$slot.owner" 2>/dev/null || rm -f -- "$slot.owner.$$"
      return 0
    done
    [ $((SECONDS - began)) -lt "$wait" ] || return 75
    if [ -z "$said" ] || [ $((SECONDS - said)) -ge "$beat" ]; then
      _heavy_slot_waiting "$dir" "$slots"
      said=$SECONDS
    fi
    sleep 1
  done
}

# heavy_slot_release — free the slot this shell holds, its owner file first.
# Does nothing when it holds none, so it is safe to call twice and from a trap.
heavy_slot_release() {
  local slot=${HEAVY_SLOT-}
  [ -n "$slot" ] || return 0
  HEAVY_SLOT=""
  [ "$(cat "$slot/pid" 2>/dev/null)" = "$$" ] || return 0
  rm -f -- "$slot.owner"
  dr_lock_release "$slot"
}

_LOADED_HEAVY_SLOT=${BASH_SOURCE[0]}
