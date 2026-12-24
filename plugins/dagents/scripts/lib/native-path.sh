# Convert a path to the form the platform's own process APIs accept.
# Sourced by the scripts that hand a working directory to a node client.
#
# Under Git Bash $PWD is a POSIX path such as /d/repo. Node's spawnSync takes
# cwd verbatim, and Windows cannot resolve that form: the spawn fails with
# ENOENT, which the codex plugin reports as {available:false, detail:"not
# found"} - indistinguishable from a missing binary. The roster then turns the
# whole lane off and names the wrong cause.
#
# -m, not -w: the result is interpolated into JSON, and a backslash path would
# produce invalid escapes. Off Windows there is no cygpath and no conversion to
# make, so the path is already native.

# Scripts and libraries source one another, so one shell names this file
# several times; it loads once for each path it is named by.
[ "${_LOADED_NATIVE_PATH-}" != "${BASH_SOURCE[0]}" ] || return 0

# _dr_is_native PATH — cygpath would give PATH back as it is: plain characters,
# relative or behind an upper-case drive letter, with no `.`, `..` or empty
# part; or `.` alone. A start of cygpath costs as much as one of git, and a
# script asks for the same few paths many times.
_DR_PLAIN='^([A-Z]:/)?[A-Za-z0-9_.~+@=, -]+(/[A-Za-z0-9_.~+@=, -]+)*$'
_dr_is_native() {
  [ "$1" != . ] || return 0
  [[ $1 =~ $_DR_PLAIN ]] || return 1
  case /$1/ in */./* | */../*) return 1 ;; esac
}

dr_native_path() {
  if ! command -v cygpath >/dev/null 2>&1; then printf '%s' "$1"
  elif _dr_is_native "$1"; then printf '%s\n' "$1"
  else cygpath -m "$1"; fi
}

# dr_native_path_to VAR PATH — the same path, put in the variable VAR: a
# caller in a hot path saves the subshell of $(dr_native_path …).
dr_native_path_to() {
  if command -v cygpath >/dev/null 2>&1 && ! _dr_is_native "$2"; then printf -v "$1" '%s' "$(cygpath -m "$2")"; else printf -v "$1" '%s' "$2"; fi
}

# dr_worktree_list GIT [ARG ...] — `GIT [ARG ...] worktree list --porcelain`
# as -z prints it: NUL-terminated fields, a record ended by an empty field.
# Git before 2.36 refuses -z, so its line form is converted there; a path
# holding a newline then splits, as it did before -z was read.
dr_worktree_list() {
  "$@" worktree list --porcelain -z 2>/dev/null && return 0
  "$@" worktree list --porcelain | tr -d '\r' | tr '\n' '\000'
}

_LOADED_NATIVE_PATH=${BASH_SOURCE[0]}
