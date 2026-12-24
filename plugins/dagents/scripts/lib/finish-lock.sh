# Sourced. The finish lock: one per repository, <primary>/<state>/sdd/
# finish-lock.json, held while a finish merges and tests in the primary's
# working tree. Defines functions only and sources nothing, so lib/auto-run.sh
# can source it; its callers source lib/auto-run.sh, which brings the ar_*,
# dr_* and session_* functions used here.
#
# The lock: {state: held|failed, holder: {kind: run|session, id}, session,
# plan, base, baseHead, primaryBranch, checkout, checkoutBranch, at,
# failedHead, with: {pid, host, start}}. checkout is the native path of the
# checkout the finish merges in (absent in older locks: the primary), and
# checkoutBranch its branch at the take. Every write runs under the run
# directory's lock (ar_dir_locked).

# Scripts and libraries source one another, so one shell names this file
# several times; it loads once for each path it is named by.
[ "${_LOADED_FINISH_LOCK-}" != "${BASH_SOURCE[0]}" ] || return 0

. "${BASH_SOURCE[0]%[/\\]*}/seams.sh"

# _fl_primary [PRIMARY] — the primary the lock belongs to.
_fl_primary() {
  if [ -n "${1:-}" ]; then printf '%s\n' "$1"
  elif [ -n "${AR_LOCK_PRIMARY:-}" ]; then printf '%s\n' "$AR_LOCK_PRIMARY"
  else ar_primary_root
  fi
}

fl_file() { # fl_file [PRIMARY]
  local primary sdir
  primary=$(_fl_primary "${1:-}") || return 1
  sdir=$(ar_state_dir "$primary") || return 1
  printf '%s/finish-lock.json\n' "$sdir"
}

# fl_json [PRIMARY] — the lock's JSON, or nothing when it is free or
# unreadable.
fl_json() {
  local file
  file=$(fl_file "${1:-}") || return 1
  [ -f "$file" ] || return 0
  ar_jq -c 'objects' < "$file" 2>/dev/null || true
}

# fl_state [PRIMARY] — free, held or failed. A lock that cannot be read
# counts as failed: it has no holder to wait for, and clear removes it.
fl_state() {
  local file json
  file=$(fl_file "${1:-}") || return 1
  [ -f "$file" ] || { echo free; return 0; }
  json=$(fl_json "${1:-}")
  case $(ar_jq -r '.state // empty' <<<"$json" 2>/dev/null) in
    held) echo held ;;
    *) echo failed ;;
  esac
}

# fl_holder_text [JSON] — "run <id>" or "session <id8>" for the lock in JSON,
# else for the lock on disk.
fl_holder_text() {
  local json
  if [ $# -ge 1 ]; then json=$1; else json=$(fl_json); fi
  ar_jq -r 'if .holder.kind == "run" then "run \(.holder.id // "")"
    else "session \((.holder.id // "")[0:8])" end' <<<"$json" 2>/dev/null
}

# fl_caller [RUNS] — "run <id>" when AR_SESSION owns an active run of the
# lock's primary (RUNS is its ar_runs_json), else "session <AR_SESSION>";
# nothing with no session id.
fl_caller() {
  local runs id
  [ -n "${AR_SESSION:-}" ] || return 0
  if [ $# -ge 1 ]; then runs=$1; else runs=$(ar_runs_json "$(_fl_primary)") || runs='[]'; fi
  id=$(ar_jq -r --arg s "$AR_SESSION" 'map(select(.active and .session == $s)) | first | .id // empty' <<<"$runs")
  if [ -n "$id" ]; then printf 'run %s\n' "$id"; else printf 'session %s\n' "$AR_SESSION"; fi
}

# _fl_is_caller JSON CALLER — the lock in JSON is held by CALLER (fl_caller).
# A run caller is also the session that owns it, so a lock that session took
# before starting or resuming the run stays its own. A lock `with` took
# belongs to that process alone: another process of the same session or run
# is another holder.
_fl_is_caller() {
  [ -n "$2" ] || return 1
  ar_jq -e --arg k "${2%% *}" --arg i "${2#* }" --arg s "${AR_SESSION:-}" --argjson p "$$" --arg h "$(dr_host_id)" \
    '((.holder.kind == $k and .holder.id == $i)
      or ($k == "run" and $s != "" and .holder.kind == "session" and .holder.id == $s))
     and ((has("with") | not) or (.with.pid == $p and .with.host == $h))' \
    <<<"$1" >/dev/null 2>&1
}

_fl_branch() { git -C "$1" symbolic-ref -q --short HEAD 2>/dev/null | tr -d '\r'; } # _fl_branch PRIMARY
_fl_rev() { git -C "$1" rev-parse -q --verify "$2^{commit}" 2>/dev/null | tr -d '\r'; } # _fl_rev PRIMARY REF

# _fl_proc_live PID HOST START — the process that took a lock with `with` is
# running, judged as dr_lock_reclaim judges a lock's owner: on another host it
# cannot be judged and counts as running.
_fl_proc_live() {
  local pid=$1 host=$2 start=$3 now
  dr_host_is_self "$host" || return 0
  [[ $pid =~ ^[0-9]+$ ]] || return 1
  if ! kill -0 "$pid" 2>/dev/null && dr_proc_absent "$pid"; then return 1; fi
  now=$(dr_proc_start "$pid")
  ! { [ -n "$start" ] && [ -n "$now" ] && [ "$now" != "$start" ]; }
}

# _fl_run_file RUNID — the path of the run's file.
_fl_run_file() {
  local primary
  primary=$(_fl_primary) || return 1
  if [ "$1" = legacy ]; then printf '%s/auto-run.json\n' "$(ar_state_dir "$primary")"; return; fi
  printf '%s/%s.json\n' "$(ar_run_dir "$primary")" "$1"
}

# _fl_owner_live SESSION [RUNFILE] — the holder's session is live under
# FL_JUDGE: gone (the default: take, with, resume) treats a session as live
# until session_gone, dead (settle) until session_dead. SESSION_GONE_REASON
# says why it is not.
_fl_owner_live() {
  if [ "${FL_JUDGE:-gone}" = dead ]; then ! session_dead "$1" "${2:-}"; else ar_run_live "$1"; fi
}

# _fl_holder_live JSON RUNS — the lock's holder is live: the `with` process
# of a lock `with` took; else the run, active with a live owner session; else
# the session. Sessions are judged by _fl_owner_live.
_fl_run_file_present() { # _fl_run_file_present RUNID — a file of the run exists, parsed or not
  local primary
  primary=$(_fl_primary) || return 1
  if [ "$1" = legacy ]; then [ -f "$(ar_state_dir "$primary")/auto-run.json" ]; return; fi
  [ -f "$(ar_run_dir "$primary")/$1.json" ]
}

_fl_holder_live() {
  local kind id w pid host start sid
  IFS=$'\x1f' read -r kind id w pid host start < <(ar_jq -r '[.holder.kind // "", .holder.id // "",
    (has("with") | tostring), (.with.pid // "" | tostring), .with.host // "", (.with.start // "" | tostring)]
    | join("\u001f")' <<<"$1")
  if [ "$w" = true ]; then _fl_proc_live "$pid" "$host" "$start"; return; fi
  if [ "$kind" = run ]; then
    sid=$(ar_jq -r --arg id "$id" 'map(select(.id == $id and .active)) | first | .session // empty' <<<"$2")
    if [ -z "$sid" ] && ! ar_jq -e --arg id "$id" 'any(.[]; .id == $id)' <<<"$2" >/dev/null 2>&1 \
        && _fl_run_file_present "$id"; then
      return 0
    fi
    [ -n "$sid" ] || return 1
    # Only the dead judge reads the run file; skipping it keeps a take poll from running git.
    if [ "${FL_JUDGE:-gone}" = dead ]; then _fl_owner_live "$sid" "$(_fl_run_file "$id")"; else _fl_owner_live "$sid"; fi
  else
    _fl_owner_live "$id"
  fi
}

# fl_frees JSON — the freeing rule for a held lock its holder did not release:
# status 0 when it is freed (the lock's checkout has no merge in progress and
# is on its recorded branch, and the base's head is still baseHead; or the
# lock has no base, as one `with` took), else 1. Sets FL_FAILED_HEAD to the
# base's current head, the head a lock that is not freed fails at. Writes
# nothing.
fl_frees() {
  local primary w base basehead pbranch checkout cbranch
  FL_FAILED_HEAD=""
  primary=$(_fl_primary) || return 1
  IFS=$'\x1f' read -r w base basehead pbranch checkout cbranch < <(ar_jq -r '[(has("with") | tostring), .base // "",
    .baseHead // "", .primaryBranch // "", .checkout // "", .checkoutBranch // ""] | join("\u001f")' <<<"$1")
  if [ "$w" = true ] || [ -z "$base" ]; then return 0; fi
  [ -n "$checkout" ] || { checkout=$primary cbranch=$pbranch; }
  FL_FAILED_HEAD=$(_fl_rev "$primary" "$base")
  git -C "$checkout" rev-parse --git-dir >/dev/null 2>&1 || return 1
  ! git -C "$checkout" rev-parse -q --verify MERGE_HEAD >/dev/null 2>&1 && [ "$FL_FAILED_HEAD" = "$basehead" ] \
    && [ "$(_fl_branch "$checkout")" = "$cbranch" ]
}

# _fl_free_or_fail JSON — fl_frees applied: the lock is removed, or failed at
# the base's current head. Under the run directory's lock.
_fl_free_or_fail() {
  local file
  file=$(fl_file) || return 1
  if fl_frees "$1"; then
    rm -f "$file"
  else
    ar_put "$file" '.state = "failed" | .failedHead = (if $h == "" then null else $h end)' --arg h "$FL_FAILED_HEAD"
  fi
}

# fl_settled_json — the lock as a settle would leave it, writing nothing:
# nothing for a free lock or a gone holder's lock that fl_frees, and a gone
# holder's lock that it does not free as failed at the base's current head. An
# unreadable lock reads as failed.
fl_settled_json() {
  local json runs
  json=$(fl_json)
  if [ -z "$json" ]; then
    [ ! -f "$(fl_file)" ] || echo '{"state":"failed"}'
    return 0
  fi
  if ar_jq -e '.state == "held"' <<<"$json" >/dev/null 2>&1; then
    runs=$(ar_runs_json "$(_fl_primary)") || { printf '%s\n' "$json"; return 0; }
    if ! _fl_holder_live "$json" "$runs"; then
      _fl_gone_settled "$json"
      return 0
    fi
  fi
  printf '%s\n' "$json"
}

# _fl_gone_settled JSON — fl_settled_json for a held lock whose holder is
# gone: nothing when fl_frees, else the lock failed at the base's current head.
_fl_gone_settled() {
  fl_frees "$1" && return 0
  ar_jq -c --arg h "$FL_FAILED_HEAD" '.state = "failed" | .failedHead = (if $h == "" then null else $h end)' <<<"$1"
}

# _fl_failed_left JSON — the doctor's line for a failed lock.
_fl_failed_left() {
  local checkout
  checkout=$(ar_jq -r '.checkout // ""' <<<"$1")
  [ -n "$checkout" ] || checkout=$(_fl_primary)
  printf 'left: the finish lock failed at %s — finish-lock clear after checking %s\n' \
    "$(ar_jq -r '.failedHead // "unknown"' <<<"$1")" "$checkout"
}

# fl_settle_report [--dry-run] — finish-lock settle: settles a held lock whose
# holder is dead (session_dead, not session_gone, since nobody is waiting on
# the lock), and says what it did or what is left. Status 0 when nothing is
# left, 1 when a left line was printed. Under the run directory's lock;
# --dry-run writes nothing.
fl_settle_report() {
  local dry=${1:-} file json runs holder settled FL_JUDGE=dead
  if ! file=$(fl_file); then
    echo "left: finish lock could not run: its state directory cannot be found"
    return 1
  fi
  [ -f "$file" ] || return 0
  json=$(fl_json)
  if [ -z "$json" ]; then
    # Freed since the look above: an unlocked dry run does not hold it still.
    [ -f "$file" ] || return 0
    printf 'left: %s cannot be read — finish-lock clear removes it\n' "$file"
    return 1
  fi
  if ! ar_jq -e '.state == "held"' <<<"$json" >/dev/null 2>&1; then
    _fl_failed_left "$json"
    return 1
  fi
  if ! runs=$(ar_runs_json "$(_fl_primary)"); then
    echo "left: finish lock could not run: the run files cannot be read"
    return 1
  fi
  holder=$(fl_holder_text "$json")
  if _fl_holder_live "$json" "$runs"; then
    FL_JUDGE=gone
    _fl_holder_live "$json" "$runs" && return 0
    printf 'left: the finish lock is held by %s, owner session is gone (%s), not dead — not settled\n' "$holder" "$SESSION_GONE_REASON"
    return 1
  fi
  # The dry run settles the lock and runs already read: a second read could
  # differ, and a failed one would leave the held lock to read as failed.
  if [ "$dry" = --dry-run ]; then
    settled=$(_fl_gone_settled "$json")
  else
    if ! _fl_free_or_fail "$json"; then
      echo "left: finish lock could not run: $file could not be written"
      return 1
    fi
    settled=$(fl_json)
  fi
  if [ -z "$settled" ]; then
    if [ "$dry" = --dry-run ]; then printf 'would fix: free the finish lock held by %s\n' "$holder"
    else printf 'fixed: freed the finish lock held by %s\n' "$holder"; fi
    return 0
  fi
  _fl_failed_left "$settled"
  return 1
}

# fl_stranded — the lock is failed and records a primaryBranch other than the
# branch the primary is on: an abandoned finish left the primary there.
fl_stranded() { _fl_stranded_json "$(fl_json)"; }

_fl_stranded_json() { # _fl_stranded_json JSON — fl_stranded for the lock in JSON
  local pbranch
  [ -n "$1" ] && ar_jq -e '.state == "failed"' <<<"$1" >/dev/null 2>&1 || return 1
  pbranch=$(ar_jq -r '.primaryBranch // ""' <<<"$1")
  [ "$(_fl_branch "$(_fl_primary)")" != "$pbranch" ]
}

_fl_held_line() { # _fl_held_line JSON
  printf 'finish-lock: held by %s (plan %s, base %s) since %s\n' "$(fl_holder_text "$1")" \
    "$(ar_jq -r '.plan // "none"' <<<"$1")" "$(ar_jq -r '.base // "none"' <<<"$1")" "$(ar_jq -r '.at // "unknown"' <<<"$1")"
}

_fl_failed_line() { # _fl_failed_line JSON — JSON empty: the lock file cannot be read
  if [ -z "$1" ]; then
    printf 'finish-lock: %s cannot be read; finish-lock clear removes it\n' "$(fl_file)"
    return 0
  fi
  ar_jq -r '"finish-lock: the base \(.base // "none") holds a failed merge of \(.plan // "none") at \(.failedHead // "unknown")"' <<<"$1"
}

# _fl_take_once MODE PLAN BASE [CHECKOUT] — one look at the lock for `take`
# (MODE take) or `with` (MODE with), under the run directory's lock. Status
# 0: the lock was granted, or with no session id would be, and nothing was
# written; 3 (with): run the command without taking the lock; 4: refused,
# printing the holder text and then the refusal line; 5 (take): the lock is
# failed, printing its line. A holder's re-take naming another CHECKOUT
# moves the lock to it.
_fl_take_once() {
  local mode=$1 plan=$2 base=$3 checkout=${4:-} named=${4:-} primary file runs caller json ws basehead pbranch kind id \
    pid host start rid rsid rws rspec held_at
  primary=$(_fl_primary) || return 1
  [ -n "$checkout" ] || checkout=$(dr_native_path "$primary")
  file=$(fl_file "$primary") || return 1
  if ! runs=$(ar_runs_json "$primary"); then
    echo "finish-lock: could not read the run files of $primary" >&2
    return 1
  fi
  caller=$(fl_caller "$runs")
  if [ -f "$file" ]; then
    json=$(fl_json "$primary")
    if [ "$(fl_state "$primary")" = held ]; then
      if _fl_is_caller "$json" "$caller"; then
        [ "$mode" = with ] && return 3
        held_at=$(ar_jq -r '.checkout // empty' <<<"$json")
        [ -n "$held_at" ] || held_at=$(dr_native_path "$primary")
        if [ -n "$named" ] && ! ar_same_checkout "$checkout" "$held_at"; then
          ar_put "$file" '.session = $s | .checkout = $co | .checkoutBranch = (if $cb == "" then null else $cb end)' \
            --arg s "$AR_SESSION" --arg co "$checkout" --arg cb "$(_fl_branch "$checkout")"
        else
          ar_put "$file" '.session = $s' --arg s "$AR_SESSION"
        fi
        return
      fi
      if ! _fl_holder_live "$json" "$runs"; then
        _fl_free_or_fail "$json" || return 1
        json=$(fl_json "$primary")
      else
        fl_holder_text "$json"
        _fl_held_line "$json"
        return 4
      fi
    fi
    if [ -f "$file" ]; then
      # failed
      if [ "$mode" = take ]; then _fl_failed_line "$json"; return 5; fi
      fl_stranded || return 3
      fl_holder_text "$json"
      echo "finish-lock: held by $(fl_holder_text "$json")"
      return 4
    fi
  fi
  if [ "$mode" = take ] && ar_same_checkout "$checkout" "$primary"; then
    # A live run other than the caller's whose workspace is the primary: its
    # HEAD and commits are in the tree the merge would switch.
    ws=$(ar_jq -r --arg c "$caller" --arg s "${AR_SESSION:-}" \
      '.[] | select(.active and .workspace != null and .session != $s and ("run " + .id) != $c)
       | [.id, .session // "", .workspace, .spec // "none"] | join("\u001f")' <<<"$runs")
    while IFS=$'\x1f' read -r rid rsid rws rspec; do
      [ -n "$rid" ] && ar_same_checkout "$rws" "$primary" && ar_run_live "$rsid" || continue
      printf 'run %s\n' "$rid"
      printf 'finish-lock: the primary is the workspace of auto run %s (%s)\n' "$rid" "$rspec"
      return 4
    done <<<"$ws"
  fi
  if [ -z "$caller" ]; then
    [ "$mode" = with ] && return 3
    return 0
  fi
  kind=${caller%% *} id=${caller#* }
  if [ "$mode" = take ] && [ "$kind" = run ]; then
    [ -n "$plan" ] || plan=$(ar_jq -r --arg id "$id" 'map(select(.id == $id)) | first | .plan // empty' <<<"$runs")
    [ -n "$base" ] || base=$(ar_jq -r --arg id "$id" 'map(select(.id == $id)) | first | .base // empty' <<<"$runs")
  fi
  if [ "$mode" = with ]; then plan="" base=""; fi
  basehead=""
  [ -z "$base" ] || basehead=$(_fl_rev "$primary" "$base")
  pbranch=$(_fl_branch "$primary")
  pid="" host="" start=""
  if [ "$mode" = with ]; then pid=$$ host=$(dr_host_id) start=$(dr_proc_start "$$"); fi
  ar_create "$file" --arg kind "$kind" --arg id "$id" --arg s "$AR_SESSION" --arg plan "$plan" --arg base "$base" \
    --arg bh "$basehead" --arg pb "$pbranch" --arg co "$checkout" --arg cb "$(_fl_branch "$checkout")" \
    --arg at "$(dr_iso_now)" --arg pid "$pid" --arg host "$host" --arg start "$start" \
    'def n: if . == "" then null else . end;
     {state: "held", holder: {kind: $kind, id: $id}, session: $s, plan: ($plan | n), base: ($base | n),
      baseHead: ($bh | n), primaryBranch: ($pb | n), checkout: $co, checkoutBranch: ($cb | n), at: $at}
     + (if $pid == "" then {} else {with: {pid: ($pid | tonumber), host: $host, start: ($start | n)}} end)'
}

# _fl_release — remove the caller's held lock, printing "released" when it
# did; any other lock is left and said on stderr. Under the run directory's
# lock.
_fl_release() {
  local file json
  file=$(fl_file) || return 1
  [ -f "$file" ] || return 0
  json=$(fl_json)
  if [ -z "$json" ]; then
    printf 'finish-lock: nothing released: %s cannot be read\n' "$file" >&2
    return 0
  fi
  if ar_jq -e '.state == "held"' <<<"$json" >/dev/null 2>&1 && _fl_is_caller "$json" "$(fl_caller)"; then
    rm -f "$file" && echo released
    return
  fi
  printf 'finish-lock: nothing released: the lock is %s by %s\n' "$(fl_state)" "$(fl_holder_text "$json")" >&2
}

# _fl_release_with — remove the lock this `with` process took. Under the run
# directory's lock.
_fl_release_with() {
  local file json
  file=$(fl_file) || return 1
  json=$(fl_json)
  [ -n "$json" ] && ar_jq -e --argjson p "$$" --arg h "$(dr_host_id)" '.with.pid == $p and .with.host == $h' \
    <<<"$json" >/dev/null 2>&1 || return 0
  rm -f "$file"
}

# _fl_fail [HEAD] — mark the caller's held lock failed at HEAD (default the
# HEAD of the lock's checkout, the primary for older locks), printing the
# head. Under the run directory's lock.
_fl_fail() {
  local head=${1:-} primary file json checkout
  primary=$(_fl_primary) || return 1
  file=$(fl_file "$primary") || return 1
  json=$(fl_json "$primary")
  if ! { [ -n "$json" ] && ar_jq -e '.state == "held"' <<<"$json" >/dev/null 2>&1 \
      && _fl_is_caller "$json" "$(fl_caller)"; }; then
    echo "finish-lock: this session holds no held lock" >&2
    return 4
  fi
  checkout=$(ar_jq -r '.checkout // ""' <<<"$json")
  [ -n "$checkout" ] || checkout=$primary
  [ -n "$head" ] || head=$(git -C "$checkout" rev-parse HEAD 2>/dev/null | tr -d '\r')
  ar_put "$file" 'def n: if . == "" then null else . end;
    .state = "failed" | .failedHead = ($h | n) | .primaryBranch = ($b | n)
    | if has("checkout") then .checkoutBranch = ($cb | n) else . end' \
    --arg h "$head" --arg b "$(_fl_branch "$primary")" --arg cb "$(_fl_branch "$checkout")" || return 1
  printf '%s\n' "$head"
}

# _fl_clear — remove a failed lock. Under the run directory's lock.
_fl_clear() {
  local file json branch
  file=$(fl_file) || return 1
  [ -f "$file" ] || return 0
  json=$(fl_json)
  if [ "$(fl_state)" = held ]; then
    echo "finish-lock: the lock is held by $(fl_holder_text "$json"); only a failed lock can be cleared" >&2
    return 4
  fi
  if fl_stranded; then
    branch=$(_fl_branch "$(_fl_primary)")
    printf 'finish-lock: the primary is still on %s; it was on %s\n' "${branch:-a detached HEAD}" \
      "$(ar_jq -r '.primaryBranch // "a detached HEAD"' <<<"$json")"
  fi
  rm -f "$file"
}

# fl_status — the lock's status line.
fl_status() {
  local json live=gone runs
  json=$(fl_json)
  if [ "$(fl_state)" = free ]; then echo "finish-lock: free"; return 0; fi
  [ -n "$json" ] || json='{}'
  if ! runs=$(ar_runs_json "$(_fl_primary)"); then live=unknown
  elif _fl_holder_live "$json" "$runs"; then live=live
  fi
  ar_jq -r --arg holder "$(fl_holder_text "$json")" --arg live "$live" --argjson now "$(dr_now)" \
    '"finish-lock: \(.state // "failed") — holder \($holder) \($live) — plan \(.plan // "none") — base \(.base // "none") — primary branch \(.primaryBranch // "none") — since \(.at // "unknown") (\(((.at // "") | try fromdateiso8601 catch null) as $t | if $t == null then "?" else $now - $t end) s)"' \
    <<<"$json"
}

_LOADED_FINISH_LOCK=${BASH_SOURCE[0]}
