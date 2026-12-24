# Sourced. Removing a worktree without losing work. Every caller goes the same
# way: wt_nested names the work inside that a removal would take along, wt_try
# finds a folder somebody holds before anything is gone, wp_park moves the
# state files a removal would lose to the primary's removed-worktrees/ (and
# wp_restore back when the removal fails), and wt_remove removes the worktree
# and what git leaves of it. wt_include is for the other end: what a new
# worktree needs. Defines functions only.

_WP_LIB_DIR=$(cd "${BASH_SOURCE[0]%[/\\]*}" && pwd)
# shellcheck source=dagents-dir.sh
. "$_WP_LIB_DIR/dagents-dir.sh"
# shellcheck source=native-path.sh
. "$_WP_LIB_DIR/native-path.sh"

# _wp_files STATE_DIR [PLAN] — the state files, relative to STATE_DIR: every
# file but PLAN's workspace, the worktree record, the self-ignore files and
# locks.
_wp_files() {
  local skip="" list
  [ -d "$1" ] || return 0
  [ -z "${2:-}" ] || skip="sdd/$(basename "$2" .md)"
  # A find that failed listed only part of the state: nothing may be parked from it.
  list=$(cd "$1" && find . -mindepth 1 \( -type f -o -type l \) -print) || return 1
  sed 's#^\./##' <<<"$list" | while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    case $rel in
      sdd/worktree.json|.gitignore|*/.gitignore|*.lock|*.lock/*|*/*.lock/*) continue ;;
    esac
    [ -z "$skip" ] || case $rel in "$skip"/*) continue ;; esac
    printf '%s\n' "$rel"
  done
}

_wp_move() { # _wp_move FROM TO
  mkdir -p -- "$(dirname "$2")" || return 1
  mv -f -- "$1" "$2" 2>/dev/null || { cp -pR -- "$1" "$2" && rm -rf -- "$1"; }
}

# wp_park TOP PRIMARY [PLAN] — move TOP's state files to
# <PRIMARY>/<state>/removed-worktrees/<basename TOP> (-2, -3, … when taken)
# and print "<parked>\t<count>"; with no file to move, "\t0". When a file
# cannot move, print "<parked>\t<count>\tcannot move <file> aside" and return
# 1, leaving the files already moved for wp_restore.
wp_park() {
  local state files home parked name i=2 rel n=0
  state=$(dagents_dir state "$1")
  files=$(_wp_files "$state" "${3:-}") || { printf '\t0\tcannot list the state files in %s\n' "$state"; return 1; }
  if [ -z "$files" ]; then printf '\t0\n'; return 0; fi
  home="$(dagents_dir state "$2")/removed-worktrees"
  mkdir -p -- "$home"
  dagents_self_ignore "$home"
  name=$(basename "$1")
  parked="$home/$name"
  while [ -e "$parked" ]; do parked="$home/$name-$i"; i=$((i + 1)); done
  while IFS= read -r rel; do
    if _wp_move "$state/$rel" "$parked/$rel"; then
      n=$((n + 1))
    else
      # A failed copy's partial file must never replace its original.
      rm -rf -- "${parked:?}/$rel"
      printf '%s\t%d\tcannot move %s aside\n' "$parked" "$n" "$state/$rel"
      return 1
    fi
  done <<<"$files"
  printf '%s\t%d\n' "$parked" "$n"
}

# wp_restore TOP PARKED — move every file under PARKED back into TOP's state
# and remove PARKED; status 1, PARKED kept, when a file cannot move back or
# its original is still in place.
wp_restore() {
  local state rel stuck=""
  [ -n "$2" ] && [ -d "$2" ] || return 0
  state=$(dagents_dir state "$1")
  while IFS= read -r rel; do
    [ -n "$rel" ] || continue
    # An original still in place never finished moving aside, so its parked
    # copy may be partial: it must not replace the original.
    if [ -e "$state/$rel" ] || [ -L "$state/$rel" ]; then stuck=1; continue; fi
    _wp_move "$2/$rel" "$state/$rel" || stuck=1
  done < <(cd "$2" && find . -mindepth 1 \( -type f -o -type l \) -print | sed 's#^\./##')
  [ -z "$stuck" ] || return 1
  rm -rf -- "${2:?}"
}

# Where wt_try moves a worktree for a moment, beside its own folder.
WT_ASIDE=.dagents-check
_wt_first() { tr -d '\r' | sed -n 1p; }

# wt_include FROM TO — copy into the new worktree TO the ignored files that
# FROM's .worktreeinclude names, as Claude Code does for the worktrees it makes
# itself. A file TO already has stays. Prints one line naming what was copied.
wt_include() {
  local rel copied=""
  [ -f "$1/.worktreeinclude" ] || return 0
  while IFS= read -r -d '' rel; do
    [ -f "$1/$rel" ] && [ ! -e "$2/$rel" ] && [ ! -L "$2/$rel" ] || continue
    if mkdir -p -- "$(dirname "$2/$rel")" && cp -pP -- "$1/$rel" "$2/$rel"; then copied="$copied${copied:+, }$rel"
    else printf 'cannot copy %s from the primary\n' "$rel" >&2; fi
  done < <(cd "$1" && git ls-files -z --others --ignored --exclude-from=.worktreeinclude | git check-ignore -z --stdin)
  [ -z "$copied" ] || printf 'copied from the primary: %s\n' "$copied"
}

# wt_nested TOP — the work of its own inside TOP that git removes with it
# unasked: a line for each worktree inside it, for each ignored folder that is
# a repository, and for each repository up to three folders deeper in one that
# holds work it has nowhere else. What a tool cloned there, such as a build's
# sources, holds none; node_modules is never looked into.
wt_nested() {
  local top line path key inside
  top=$(git -C "$1" rev-parse --show-toplevel 2>/dev/null | tr -d '\r')
  [ -n "$top" ] || return 0
  key=$(_wt_key "$top")
  while IFS= read -r -d '' line; do
    case $line in 'worktree '*) path=${line#worktree } ;; *) continue ;; esac
    case $(_wt_key "$path") in "$key"/*) printf '%s/ is a worktree of this repository\n' "${path:$((${#top} + 1))}" ;; esac
  done < <(dr_worktree_list git -C "$top")
  while IFS= read -r -d '' path; do
    case $path in */) path=${path%/} ;; *) continue ;; esac
    if [ -e "$top/$path/.git" ]; then
      _wt_is_ours "$top/$path" "$top" || printf '%s/ is a Git repository of its own\n' "$path"
      continue
    fi
    while IFS= read -r -d '' inside; do
      inside=${inside%/.git}
      _wt_is_ours "$inside" "$top" || ! _wt_has_own "$inside" \
        || printf '%s/ is a Git repository with work that is nowhere else\n' "${inside#"$top"/}"
    done < <(find "$top/$path" -maxdepth 4 -name node_modules -prune -o -name .git -print0 2>/dev/null)
  done < <(_wt_ignored "$top")
}
# _wt_ignored TOP — what git ignores in TOP, NUL-terminated, a folder with a
# slash behind it; also where the configuration hides untracked files.
_wt_ignored() {
  local line
  while IFS= read -r -d '' line; do
    case $line in '!! '*) printf '%s\0' "${line#!! }" ;; esac
  done < <(git -C "$1" status --porcelain -z --ignored --untracked-files=normal 2>/dev/null)
}
_wt_is_ours() { # _wt_is_ours DIR TOP — DIR is a worktree of TOP's repository, which the list names
  local common
  common=$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null | tr -d '\r')
  [ -n "$common" ] && [ "$common" -ef "$(git -C "$2" rev-parse --path-format=absolute --git-common-dir | tr -d '\r')" ]
}
_wt_has_own() { # _wt_has_own DIR — the repository DIR holds changes, or commits that no remote and no tag has
  [ -n "$(git -C "$1" status --porcelain --untracked-files=normal 2>/dev/null)" ] \
    || [ -n "$(git -C "$1" rev-list -n 1 --branches --glob=refs/stash HEAD --not --remotes --tags 2>/dev/null)" ]
}
_wt_key() { # _wt_key PATH — PATH as this system compares it: Windows ignores the case
  if command -v cygpath >/dev/null 2>&1; then tr '[:upper:]' '[:lower:]' <<<"$1"; else printf '%s\n' "$1"; fi
}

# wt_ignored TOP — the first path segments of the ignored files that go with
# TOP, on one line; its own state is not named.
wt_ignored() {
  _wt_ignored "$1" | tr '\000' '\n' | sed 's#/.*##' | sort -u \
    | STATE="$(basename "$(dagents_dir state "$1")")" awk '$0 != "" && $0 != ENVIRON["STATE"] { printf "%s%s", (n++ ? ", " : ""), $0 }'
}

# wt_take_up PATH PRIMARY — print the folder of the worktree at PATH. One that
# a cut-off wt_try left aside is moved back first.
wt_take_up() {
  local path=${1%/}
  path=${path%"$WT_ASIDE"}
  if [ ! -e "$path" ] && [ -e "$path$WT_ASIDE" ]; then
    git -C "$2" worktree move "$path$WT_ASIDE" "$path" >/dev/null 2>&1 || path=$path$WT_ASIDE
  fi
  printf '%s\n' "$path"
}

# wt_try TOP PRIMARY — move TOP aside and back. On Windows git deletes the
# files of a folder that a program stands in, forgets the worktree and only
# then fails; a move of such a folder is refused with nothing changed. Prints
# why and returns 1 when TOP cannot be removed now.
wt_try() {
  local aside="$1$WT_ASIDE" msg n=0
  if [ -e "$aside" ] || [ -L "$aside" ]; then printf '%s is in the way\n' "$aside"; return 1; fi
  msg=$(git -C "$2" worktree move "$1" "$aside" 2>&1) || { _wt_first <<<"$msg"; return 1; }
  until msg=$(git -C "$2" worktree move "$aside" "$1" 2>&1); do
    n=$((n + 1))
    [ "$n" -lt 5 ] || { printf 'the worktree is now at %s: %s\n' "$aside" "$(_wt_first <<<"$msg")"; return 1; }
    sleep 1
  done
}

# wt_remove TOP PRIMARY — `git worktree remove`, never forced, then what git
# leaves on disk: on Windows it deletes no junction, and no folder that holds
# one. Links go without what they lead to, and folders only when empty. Prints
# git's reason and returns 1 when the worktree is still there; prints what is
# left and returns 2 when git let go of it and a file or folder stayed.
wt_remove() {
  local msg="" status=0 line key files
  msg=$(git -C "$2" -c status.showUntrackedFiles=normal -c core.longpaths=true worktree remove "$1" 2>&1) || status=$?
  if [ "$status" -ne 0 ]; then
    key=$(_wt_key "worktree $1")
    while IFS= read -r -d '' line; do
      [ "$(_wt_key "$line")" != "$key" ] || { _wt_first <<<"$msg"; return 1; }
    done < <(dr_worktree_list git -C "$2")
  fi
  [ -e "$1" ] || return 0
  if ! files=$(find "$1" ! -type d ! -type l -print 2>/dev/null); then files=$1; fi
  if [ -n "$files" ]; then printf 'left on disk: %s\n' "$(_wt_first <<<"$files")"; return 2; fi
  find "$1" -depth -type l -exec rm -f -- {} + 2>/dev/null || true
  find "$1" -depth -type d -exec rmdir -- {} + 2>/dev/null || true
  [ ! -e "$1" ] || { printf 'left on disk: %s\n' "$1"; return 2; }
}
