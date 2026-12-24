# Sourced. Locks for a read-modify-write of a shared file: a lock directory
# that records its owner, with flock inside it where flock exists. Defines
# functions only.

# Scripts and libraries source one another, so one shell names this file
# several times; it loads once for each path it is named by.
[ "${_LOADED_LOCK-}" != "${BASH_SOURCE[0]}" ] || return 0

. "${BASH_SOURCE[0]%[/\\]*}/seams.sh"

DAGENTS_LOCK_TENTHS=${DAGENTS_LOCK_TENTHS:-100}
# Per-shell caches of dr_host_id and uname -n; never inherited.
_DR_HOST_ID= _DR_UNAME_N=

# dr_read_line VAR FILE — FILE's first line, a trailing CR dropped, into VAR;
# empty when FILE cannot be read. A builtin read, so no fork.
dr_read_line() {
  local _line=
  { IFS= read -r _line || [ -n "$_line" ]; } 2>/dev/null < "$2"
  printf -v "$1" '%s' "${_line%$'\r'}"
}

# dr_create_new FILE — create FILE only if it does not exist (noclobber, which
# is exclusive where mkdir is not), leaving the caller's noclobber as it was.
dr_create_new() {
  local had_c=0 status
  case $- in *C*) had_c=1 ;; esac
  set -C
  { : > "$1"; } 2>/dev/null
  status=$?
  [ "$had_c" -eq 1 ] || set +C
  return "$status"
}

# dr_proc_start PID — when PID's process started, so a reused PID reads as a
# different process; empty where neither /proc nor `ps -o lstart` exists.
dr_proc_start() {
  local line had_f=0 IFS=$' \t\n'
  if [ -r "/proc/$1/stat" ]; then
    dr_read_line line "/proc/$1/stat"
    [ -n "$line" ] || return 0
    # The command name in field 2 may hold spaces and ") ", so count from the
    # last ") ".
    line=${line##*) }
    case $- in *f*) had_f=1 ;; esac
    set -f
    # shellcheck disable=SC2086
    set -- $line
    [ "$had_f" -eq 1 ] || set +f
    [ $# -lt 20 ] || printf '%s\n' "${20}"
  else
    ps -o lstart= -p "$1" 2>/dev/null
  fi
}

# dr_host_id — this machine's name in a lock's owner record, read once per
# shell. On macOS uname -n follows the network (DHCP, a VPN), so a lock taken
# before a change would read as another machine's; LocalHostName stays put.
# Elsewhere uname -n's value: the kernel's hostname, read without a fork where
# /proc has it. Never HOSTNAME, which a parent may export as anything.
dr_host_id() {
  if [ -z "${_DR_HOST_ID-}" ]; then
    case ${OSTYPE-} in
      darwin*) _DR_HOST_ID=$(scutil --get LocalHostName 2>/dev/null) ;;
      *) dr_read_line _DR_HOST_ID /proc/sys/kernel/hostname ;;
    esac
    [ -n "$_DR_HOST_ID" ] || _DR_HOST_ID=$(uname -n)
    case ${OSTYPE-} in darwin*) ;; *) _DR_UNAME_N=$_DR_HOST_ID ;; esac
  fi
  printf '%s\n' "$_DR_HOST_ID"
}

# dr_host_is_self HOST — HOST names this machine: its dr_host_id, or its
# uname -n, which a record written by an earlier release carries (the locks
# dagents-migrate reads among them), so a Mac keeps judging those records as
# its own.
dr_host_is_self() {
  [ -n "$1" ] || return 1
  [ -n "${_DR_HOST_ID-}" ] || dr_host_id > /dev/null
  [ "$1" = "$_DR_HOST_ID" ] && return 0
  [ -n "${_DR_UNAME_N-}" ] || _DR_UNAME_N=$(uname -n)
  [ "$1" = "$_DR_UNAME_N" ]
}

# dr_lock_claim DIR — record this shell as the owner of the lock directory DIR
# it just created. The pid is written last: a lock without one is unowned.
dr_lock_claim() {
  dr_proc_start "$$" > "$1/start" || true
  if ! { dr_host_id > "$1/host" && printf '%s\n' "$$" > "$1/pid"; }; then
    rm -f -- "$1/start" "$1/host" "$1/pid" "$1/claim"; rmdir -- "$1" 2>/dev/null
    return 1
  fi
}

# dr_lock_release DIR — remove DIR when this shell on this host owns it.
dr_lock_release() {
  local pid host
  dr_read_line pid "$1/pid"
  dr_read_line host "$1/host"
  [ "$pid" = "$$" ] && dr_host_is_self "$host" || return 1
  rm -f -- "$1/pid" "$1/start" "$1/host" "$1/claim"
  # Where mkdir is not exclusive, a waiting shell can claim DIR between the rm
  # and the rmdir; DIR is then its lock, and the rmdir must fail quietly.
  rmdir -- "$1" 2>/dev/null
}

# dr_lock_old DIR — DIR last changed more than DAGENTS_LOCK_STALE_SECONDS ago. A
# claim or a reclaim takes milliseconds, so an ownerless lock or a guard this
# old was left by a process killed inside it; the margin covers a claimer
# stopped mid-claim (a suspended job, a sleeping laptop) and a file server's
# clock skew. Seconds, not find -mmin, whose rounding differs between finds and
# can hold a writer off for two minutes.
DAGENTS_LOCK_STALE_SECONDS=${DAGENTS_LOCK_STALE_SECONDS:-30}
dr_lock_old() {
  local changed
  changed="$(stat -c %Y -- "$1" 2>/dev/null || stat -f %m -- "$1" 2>/dev/null)" || return 1
  [[ $changed =~ ^[0-9]+$ ]] && [ $(( $(date +%s) - changed )) -gt "$DAGENTS_LOCK_STALE_SECONDS" ]
}

# dr_dir_take DIR — create DIR and hold it: only the shell that creates
# DIR/claim does, since mkdir is not exclusive everywhere (see dr_lock_take).
dr_dir_take() {
  mkdir -- "$1" 2>/dev/null && dr_create_new "$1/claim"
}

# dr_proc_absent PID — no process PID exists. kill -0 also fails on a live
# process this user may not signal (EPERM), so absence is read from /proc where
# it exists, else from ps.
dr_proc_absent() {
  if [ -d /proc/self ]; then
    [ ! -e "/proc/$1" ]
  else
    [ -z "$(ps -p "$1" -o pid= 2>/dev/null)" ]
  fi
}

# dr_lock_reclaimable DIR — DIR's owner provably exited: same host, and its
# PID is gone or names a process started at another time; a lock with no pid
# once it is old. Creates and writes nothing.
dr_lock_reclaimable() {
  local pid host start now
  dr_read_line pid "$1/pid"
  dr_read_line host "$1/host"
  dr_read_line start "$1/start"
  if [ -d "$1" ] && [ -z "$pid" ]; then
    dr_lock_old "$1"
  elif [[ "$pid" =~ ^[0-9]+$ ]] && dr_host_is_self "$host"; then
    if ! kill -0 "$pid" 2>/dev/null && dr_proc_absent "$pid"; then
      return 0
    fi
    now="$(dr_proc_start "$pid")"
    [ -n "$start" ] && [ -n "$now" ] && [ "$now" != "$start" ]
  else
    return 1
  fi
}

# dr_lock_reclaim DIR — remove DIR when dr_lock_reclaimable judges its owner
# exited. Reclaims are serialized so one cannot remove a lock another
# reclaimer just took.
dr_lock_reclaim() {
  local lock="$1" guard="$1.reclaim" aside pid now_pid stale=1
  if ! mkdir -- "$guard" 2>/dev/null; then
    # Set aside before it is judged, so a guard taken since is given back.
    aside="$guard.stale-$$"
    dr_lock_old "$guard" && mv -- "$guard" "$aside" 2>/dev/null || return 1
    if ! dr_lock_old "$aside"; then
      [ -e "$guard" ] || mv -- "$aside" "$guard" 2>/dev/null
      return 1
    fi
    rm -f -- "$aside/claim"; rmdir -- "$aside" 2>/dev/null
    dr_dir_take "$guard" || return 1
  elif ! dr_create_new "$guard/claim"; then
    return 1
  fi
  # Read before the judge, which reads it again: a lock taken while it judges
  # then shows a different pid below and is left alone.
  dr_read_line pid "$lock/pid"
  dr_lock_reclaimable "$lock" && stale=0
  # The owner judged may have released before it exited and another shell
  # taken DIR since; only the instance judged is removed. Its owner is gone,
  # and no shell takes DIR while it exists, so it cannot change after this.
  if [ "$stale" -eq 0 ]; then
    dr_read_line now_pid "$lock/pid"
    [ "$now_pid" = "$pid" ] || stale=1
  fi
  if [ "$stale" -eq 0 ]; then
    rm -f -- "$lock/pid" "$lock/start" "$lock/host" "$lock/claim"
    rmdir -- "$lock" 2>/dev/null || stale=1
  fi
  # As in dr_lock_release, another reclaimer may claim the guard between the
  # rm and the rmdir.
  rm -f -- "$guard/claim"; rmdir -- "$guard" 2>/dev/null
  return "$stale"
}

# dr_lock_take DIR — create the lock directory DIR, reclaimed from an owner that
# provably exited, and take it: only the shell that creates DIR/claim holds it,
# since mkdir is not exclusive everywhere (uutils' mkdir 0.10.0 answers 0 to
# more than one of several shells racing for a directory) and bash's noclobber
# create is. A shell that loses the claim leaves DIR to its holder.
dr_lock_take() {
  { mkdir -- "$1" 2>/dev/null || { dr_lock_reclaim "$1" && mkdir -- "$1" 2>/dev/null; }; } &&
    dr_create_new "$1/claim"
}

# dr_link_target FILE — FILE with its symbolic links followed to the file they
# name, which need not exist; fails on a loop.
dr_link_target() {
  local file="$1" target hops=0
  while [ -L "$file" ]; do
    [ $((++hops)) -le 40 ] || return 1
    target="$(readlink -- "$file")" || return 1
    case $target in /*) file=$target ;; *) file="$(dirname "$file")/$target" ;; esac
  done
  printf '%s\n' "$file"
}

# dr_replace FILE SOURCE — replace FILE with SOURCE's content through a
# dotfile beside FILE: the rename is atomic (a temp file elsewhere may sit on
# another filesystem), and FILE keeps its mode. A symbolic link is written through: its target is replaced and the
# link stays.
dr_replace() {
  local file tmp
  file="$(dr_link_target "$1")" || return 1
  tmp="$(mktemp "$(dirname "$file")/.$(basename "$file").XXXXXX")" || return 1
  { [ ! -e "$file" ] || cp -p -- "$file" "$tmp"; } && cat -- "$2" > "$tmp" && mv -f -- "$tmp" "$file" ||
    { rm -f -- "$tmp"; return 1; }
}

# dr_lock_base FILE — the path FILE's lock is named from, after its links are
# followed, so a link and its target share one lock: inside the git
# directory for a file in a checkout, where a lock never shows as an untracked
# file, else a dotfile beside FILE.
dr_lock_base() {
  local file dir name common key
  file="$(dr_link_target "$1")" || return 1
  dir="$(cd -P "$(dirname "$file")" && pwd -P)" || return 1
  name="$(basename "$file")"
  if common="$(git -C "$dir" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"; then
    key="$(printf '%s' "$dir/$name" | git -C "$dir" hash-object --stdin)" || return 1
    mkdir -p -- "$common/dagents/locks" || return 1
    printf '%s/dagents/locks/%s.%s\n' "$common" "$name" "${key:0:12}"
  else
    printf '%s/.%s\n' "$dir" "$name"
  fi
}

# dr_lock_busy BASE — the message for a lock directory held by another
# process: its holder's pid and host when its owner record reads, so a holder
# on another machine, which is never reclaimed, can be found and removed.
dr_lock_busy() {
  local pid host
  dr_read_line pid "$1.lockd/pid"
  dr_read_line host "$1.lockd/host"
  if [ -n "$pid" ] && [ -n "$host" ]; then
    echo "dagents: $1 is locked by another process (pid $pid on $host; if it is gone, remove $1.lockd)" >&2
  else
    echo "dagents: $1 is locked by another process" >&2
  fi
}

# dr_lock_wait BASE — take BASE.lockd, waiting up to DAGENTS_LOCK_TENTHS tenths of
# slept time. A poll tries mkdir only while BASE.lockd is absent; otherwise it
# reads the owner record and runs the full reclaim check on the first poll,
# when the holder fails kill -0, the record is incomplete or names another
# pid, or 1000 ms have been slept since the last check. A complete record of
# another host is never reclaimed, not even on the first poll. Sleeps 10-19 ms
# for the first second, then 100 ms (100 ms on MSYS and Cygwin), through
# DAGENTS_LOCK_SLEEP when set; the last is clipped.
dr_lock_wait() {
  local lockd="$1.lockd" limit=$((DAGENTS_LOCK_TENTHS * 100)) slept=0 checked=-1000 step
  local pid host seen= slow=0 secs
  [[ ${OSTYPE-} != msys* && ${OSTYPE-} != cygwin* ]] || slow=1
  while :; do
    if [ ! -d "$lockd" ] && dr_dir_take "$lockd"; then return 0; fi
    dr_read_line pid "$lockd/pid"
    dr_read_line host "$lockd/host"
    if [ -n "$pid" ] && [ -n "$host" ] && ! dr_host_is_self "$host"; then
      :
    elif [ -n "$pid" ] && [ -n "$host" ] && [ "$pid" = "$seen" ] &&
      [ $((slept - checked)) -lt 1000 ] && kill -0 "$pid" 2>/dev/null; then
      :
    else
      seen=$pid checked=$slept
      if dr_lock_reclaim "$lockd" && dr_dir_take "$lockd"; then return 0; fi
    fi
    [ "$slept" -lt "$limit" ] || return 1
    if [ "$slow" -eq 1 ] || [ "$slept" -ge 1000 ]; then step=100; else step=$((10 + RANDOM % 10)); fi
    [ "$step" -le $((limit - slept)) ] || step=$((limit - slept))
    if [ "$step" -eq 100 ]; then
      "${DAGENTS_LOCK_SLEEP:-sleep}" 0.1
    else
      printf -v secs '0.%03d' "$step"
      "${DAGENTS_LOCK_SLEEP:-sleep}" "$secs"
    fi
    slept=$((slept + step))
  done
}

# dr_locked BASE COMMAND [ARGS…] — run COMMAND in a subshell holding BASE's
# lock: the directory BASE.lockd always, then, holding it, flock on BASE.lock
# where flock answers (never on MSYS or Cygwin, where Node never takes it). An
# older release locks with flock alone, so the inner flock still excludes it,
# while every process of this release meets on the directory whatever its
# PATH. Returns COMMAND's status, or 1 when either lock is not had within
# DAGENTS_LOCK_TENTHS tenths or flock fails for another reason; the message says
# which. DAGENTS_FAIL_AT=lock fails it before either lock is tried.
dr_locked() {
  local base="$1" status parent
  shift
  if dr_fail_at lock; then
    echo "dagents: cannot lock $base (DAGENTS_FAIL_AT)" >&2
    return 1
  fi
  # mkdir fails here for a reason no wait cures; read as busy, it would wait.
  parent="${base%/*}"
  [ "$parent" != "$base" ] || parent=.
  [ -d "${parent:-/}" ] || { echo "$base.lockd: No such file or directory" >&2; return 1; }
  dr_lock_wait "$base" && dr_lock_claim "$base.lockd" || { dr_lock_busy "$base"; return 1; }
  if [[ ${OSTYPE-} != msys* && ${OSTYPE-} != cygwin* ]] && command -v "${DAGENTS_FLOCK:-flock}" >/dev/null 2>&1; then
    # Earlier releases marked a busy flock in this file; one their killed
    # holder left is cleared by the directory's holder.
    [ ! -e "$base.flock-busy" ] || rm -f -- "$base.flock-busy"
    (
      # 75 is no code flock itself uses, so only a timeout reads as a busy lock.
      "${DAGENTS_FLOCK:-flock}" -w $(( (DAGENTS_LOCK_TENTHS + 9) / 10 )) -E 75 9
      status=$?
      case $status in
        0) ;;
        # Released here, since COMMAND may exit 75 itself; the busy line
        # follows the directory's release.
        75) dr_lock_release "$base.lockd"
            echo "dagents: $base is locked by another process (flock)" >&2
            exit 1 ;;
        *) echo "dagents: cannot lock $base (flock exited $status)" >&2; exit 1 ;;
      esac
      dr_pause lock-held
      # Closed for the command, so a program it starts and leaves running
      # holds no lock (a forked subshell that never execs still does).
      "$@" 9>&-
    ) 9>>"$base.lock"
    status=$?
    dr_lock_release "$base.lockd"
    return "$status"
  fi
  dr_pause lock-held
  ( "$@" )
  status=$?
  dr_lock_release "$base.lockd"
  return "$status"
}

_LOADED_LOCK=${BASH_SOURCE[0]}
