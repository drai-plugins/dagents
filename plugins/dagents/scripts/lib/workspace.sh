# Sourced. A feature workspace: one linked worktree a programme (a roadmap or
# an epic register) owns for its whole life, and the lanes cut from it.
# Defines functions only.

# Scripts and libraries source one another, so one shell names this file
# several times; it loads once for each path it is named by.
[ "${_LOADED_WORKSPACE-}" != "${BASH_SOURCE[0]}" ] || return 0

. "${BASH_SOURCE[0]%[/\\]*}/seams.sh"

_WS_LIB_DIR=$(cd "${BASH_SOURCE[0]%[/\\]*}" && pwd)
# shellcheck source=plan.sh
. "$_WS_LIB_DIR/plan.sh"
# shellcheck source=session-live.sh
. "$_WS_LIB_DIR/session-live.sh"

# ws_slug NAME — the basename without .md and without a leading YYYY-MM-DD-.
ws_slug() {
  local name
  name=$(basename "$1" .md)
  if [[ $name =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-(.+)$ ]]; then name=${BASH_REMATCH[1]}; fi
  printf '%s\n' "$name"
}

# ws_launch NAME DIR LAUNCH PROMPT — start LAUNCH with PROMPT in a detached
# tmux session NAME in DIR, and print how to attach. The owner's tmux server
# keeps its own environment, so CLAUDE_CONFIG_DIR is passed explicitly. With
# no tmux on PATH nothing starts and the status is 5.
ws_launch() {
  local name=$1 dir=$2 launch=$3 prompt=$4 file q cmd status
  command -v tmux >/dev/null 2>&1 || return 5
  # tmux runs the command in its default shell, which may be a POSIX sh with
  # no $'…' quoting, so the prompt is read from a file; and env in the
  # command, not new-session -e, carries the config dir on a tmux before 3.2.
  # The file is a private one outside the checkout, whose content (a link
  # included) is the repository's, and the command deletes it once read.
  file=$(mktemp "${TMPDIR:-/tmp}/dagents-lane-prompt.XXXXXX") || return 1
  printf '%s' "$prompt" > "$file" || { rm -f -- "$file"; return 1; }
  q=$(printf %q "$file")
  cmd="$launch \"\$(cat $q && rm -f $q)\""
  if [ -n "${CLAUDE_CONFIG_DIR+set}" ]; then cmd="env CLAUDE_CONFIG_DIR=$(printf %q "$CLAUDE_CONFIG_DIR") $cmd"; fi
  tmux new-session -d -s "$name" -c "$dir" "$cmd"
  status=$?
  [ "$status" -eq 0 ] || rm -f -- "$file"
  [ "$status" -ne 0 ] || printf 'attach: tmux attach -t %s\n' "$name"
  return "$status"
}

_ws_jq() { "${DAGENTS_JQ:-jq}" "$@" | tr -d '\r'; }
_ws_checkout() { git -C "${1:-.}" rev-parse --show-toplevel 2>/dev/null | tr -d '\r'; }
_ws_same() { [ -n "$1" ] && [ -n "$2" ] && { [ "$(dr_native_path "$1")" = "$(dr_native_path "$2")" ] || [ "$1" -ef "$2" ]; }; }
_ws_record() { local state; dagents_dir_to state state "$1"; printf '%s/sdd/workspace.json\n' "$state"; }
_ws_lane_record() { local state; dagents_dir_to state state "$1"; printf '%s/sdd/worktree.json\n' "$state"; }

# _ws_lane_field TOP FIELD — FIELD of TOP's worktree record when it is a lane
# record: kind made with a workspace.
_ws_lane_field() {
  local file
  file=$(_ws_lane_record "$1")
  [ -f "$file" ] || return 1
  _ws_jq -er --arg f "$2" 'select(.kind == "made" and (.workspace // null) != null) | .[$f] // empty' < "$file" 2>/dev/null
}

# _ws_plan_key NAME TOP — NAME as a repository-relative document key.
_ws_plan_key() {
  local name=${1//\\//}
  name=${name#"$(dr_native_path "$2")"/}
  name=${name#"$2"/}
  name=${name#./}
  dagents_name_key "$name"
}

# ws_default_branch — origin/HEAD's branch, else main or master when exactly
# one of them exists locally.
ws_default_branch() {
  local head have=()
  head=$(git symbolic-ref -q --short refs/remotes/origin/HEAD 2>/dev/null | tr -d '\r')
  if [ -n "$head" ]; then printf '%s\n' "${head#origin/}"; return 0; fi
  git show-ref --verify --quiet refs/heads/main && have+=(main)
  git show-ref --verify --quiet refs/heads/master && have+=(master)
  [ "${#have[@]}" -eq 1 ] || return 1
  printf '%s\n' "${have[0]}"
}

# ws_top [DIR] — the workspace top for DIR's checkout: the checkout itself
# when it holds a workspace record, a lane's workspace while that still does.
ws_top() {
  local top ws
  top=$(_ws_checkout "${1:-.}") || return 1
  [ -n "$top" ] || return 1
  if [ -f "$(_ws_record "$top")" ]; then
    _ws_untracked_record "$top" || return 1
    dr_native_path "$top"; echo; return 0
  fi
  ws=$(_ws_lane_field "$top" workspace) && [ -n "$ws" ] || return 1
  [ -f "$(_ws_record "$ws")" ] && _ws_untracked_record "$ws" || return 1
  printf '%s\n' "$ws"
}

# _ws_untracked_record TOP — TOP's workspace record is not one the repository
# tracks: only workspace create writes a record, and a cloned one could name
# any branch as the target of every finish.
_ws_untracked_record() {
  ! git -C "$1" ls-files --error-unmatch -- "$(_ws_record "$1")" >/dev/null 2>&1
}

# ws_lane_plan [DIR] — the plan a lane checkout was made for.
ws_lane_plan() {
  local top
  top=$(_ws_checkout "${1:-.}") && [ -n "$top" ] || return 1
  _ws_lane_field "$top" madeFor
}

# ws_get FIELD [TOP] — one field of the workspace record.
ws_get() {
  local top=${2:-}
  [ -n "$top" ] || top=$(ws_top) || return 1
  _ws_jq -er --arg f "$1" '.[$f] // empty | tostring' < "$(_ws_record "$top")" 2>/dev/null
}

# _ws_ledger_open FILE TOP — the ledger's plan is unfinished: completed.md
# beside the plan does not record it, and a task of the plan, or the plan
# itself, is missing its complete line.
_ws_ledger_open() {
  local plan key file index n num done_tasks
  plan=$(ledger_plan "$1")
  [ -n "$plan" ] || return 1
  key=$(_ws_plan_key "$plan" "$2") || key=$plan
  file="$2/$key"
  index="$(dirname "$file")/completed.md"
  if [ -f "$index" ] && tr -d '\r' < "$index" | grep -qF "\`$key\`"; then return 1; fi
  [ -f "$file" ] || return 0
  done_tasks=$(ledger_done "$1")
  n=0
  while IFS=$'\t' read -r num _; do
    [ -n "$num" ] || continue
    n=$((n + 1))
    grep -qx "$num" <<<"$done_tasks" || return 0
  done < <(plan_tasks "$file")
  [ "$n" -eq 0 ]
}

# _ws_own_branch BRANCH PLAN — BRANCH is the one a plan is cut on in place.
_ws_own_branch() {
  local slug
  slug=$(ws_slug "$2")
  # Quoted, the slug matches as text: a plan's name is no pattern.
  [[ $1 =~ ^(plan|auto)/"$slug"(-[0-9]+)?$ ]]
}

# ws_busy CHECKOUT [EXCEPT_PLAN…] — status 0 and one reason line when
# CHECKOUT, a workspace or a lane, is busy; status 1 when idle. Each
# EXCEPT_PLAN's own ledger, branch and auto run do not count.
ws_busy() {
  local top e ekeys=$'\n' want what branch f plan pkey json id sid ws own=0 k
  top=$(_ws_checkout "$1") && [ -n "$top" ] || return 1
  shift
  for e in "$@"; do
    [ -n "$e" ] || continue
    k=$(_ws_plan_key "$e" "$top") || k=$e
    ekeys+="$k"$'\n'
  done
  if [ -f "$(_ws_record "$top")" ]; then
    want=$(ws_get branch "$top") what="workspace branch"
  else
    want=$(_ws_lane_field "$top" branch) what="lane branch"
  fi
  branch=$(git -C "$top" branch --show-current 2>/dev/null | tr -d '\r')
  if [ "$branch" != "$want" ]; then
    while IFS= read -r k; do
      [ -n "$k" ] && _ws_own_branch "$branch" "$k" && { own=1; break; }
    done <<<"$ekeys"
    [ "$own" -eq 1 ] || { printf 'off the %s (on %s)\n' "$what" "${branch:-detached}"; return 0; }
  fi
  for f in "$(dagents_dir state "$top")"/sdd/*/progress.md; do
    [ -f "$f" ] || continue
    plan=$(ledger_plan "$f")
    [ -n "$plan" ] || continue
    pkey=$(_ws_plan_key "$plan" "$top") || pkey=$plan
    [[ $ekeys != *$'\n'"$pkey"$'\n'* ]] || continue
    if _ws_ledger_open "$f" "$top"; then printf 'plan %s has an unfinished ledger\n' "$plan"; return 0; fi
  done
  # The run library is loaded only here: roadmap readers source this file for ws_top.
  declare -F ar_runs_json >/dev/null || . "$_WS_LIB_DIR/auto-run.sh"
  # Runs that cannot be read may hold this checkout: that is busy, not idle.
  json=$(ar_runs_json "$(plan_primary_root "$top")" 2>/dev/null) ||
    { printf 'the auto runs of %s cannot be read\n' "$(plan_primary_root "$top")"; return 0; }
  while IFS=$'\x1f' read -r id sid ws plan; do
    [ -n "$id" ] && _ws_same "$ws" "$top" || continue
    if [ -n "$plan" ] && [[ $ekeys == *$'\n'"$(_ws_plan_key "$plan" "$top" || printf '%s' "$plan")"$'\n'* ]]; then continue; fi
    ! session_gone "$sid" || continue
    printf 'auto run %s is active here\n' "$id"
    return 0
  done < <(_ws_jq -r '.[] | select(.active) | [.id, (.session // ""), (.workspace // ""), (.plan // "")] | join("\u001f")' <<<"$json")
  return 1
}

# ws_lanes TOP — "<lane top>\t<plan>\t<branch>" for each lane of TOP.
ws_lanes() {
  local wt
  while IFS= read -r -d '' wt; do
    case $wt in worktree\ *) wt=${wt#worktree } ;; *) continue ;; esac
    _ws_same "$(_ws_lane_field "$wt" workspace)" "$1" || continue
    printf '%s\t%s\t%s\n' "$(dr_native_path "$wt")" "$(_ws_lane_field "$wt" madeFor)" "$(_ws_lane_field "$wt" branch)"
  done < <(dr_worktree_list git -C "$1")
}

# ws_all [PRIMARY] — each workspace top of the repository.
ws_all() {
  local wt primary=${1:-}
  [ -n "$primary" ] || primary=$(plan_primary_root) || return 1
  while IFS= read -r -d '' wt; do
    case $wt in worktree\ *) wt=${wt#worktree } ;; *) continue ;; esac
    [ ! -f "$(_ws_record "$wt")" ] || { dr_native_path "$wt"; echo; }
  done < <(dr_worktree_list git -C "$primary")
}

# ws_log TOP OPERATION RESULT — one tab-separated line in TOP's workspace log.
ws_log() {
  local dir
  dir=$(dagents_dir state "$1")
  [ -d "$dir" ] || return 0
  printf '%s\t%s\t%s\t%s\n' "$(dr_iso_now)" "$2" "${WS_SESSION:-${CLAUDE_CODE_SESSION_ID:--}}" "$3" \
    >> "$dir/workspace.log" 2>/dev/null || true
}

# _ws_rel TOP PATH — PATH as a document key relative to the checkout TOP.
_ws_rel() { _ws_plan_key "$2" "$1"; }

# _ws_owned TOP — "<kind>\t<key>" for everything the programme of workspace
# TOP owns: register, spec (a covered or assigned spec) and plan (an assigned
# plan), each as a document key.
_ws_owned() {
  local prog
  prog=$(ws_get programme "$1") || return 1
  _ws_owned_prog "$1" "$prog"
}

# _ws_owned_prog ROOT PROGRAMME — the same for a programme read in ROOT.
_ws_owned_prog() {
  local top=$1 prog=$2 reg cov id item assigned acceptance state note a
  declare -F programme_registers >/dev/null || . "$_WS_LIB_DIR/roadmap.sh"
  printf 'programme\t%s\n' "$(dagents_name_key "$prog")"
  while IFS= read -r reg; do
    [ -n "$reg" ] || continue
    printf 'register\t%s\n' "$(_ws_rel "$top" "$reg")"
    [ -f "$reg" ] || continue
    while IFS= read -r cov; do printf 'spec\t%s\n' "$(dagents_name_key "$cov")"; done < <(register_covers "$reg")
    while IFS=$'\037' read -r id item assigned acceptance state note; do
      a=$(_programme_cell "$assigned")
      [ -n "$a" ] || continue
      a=$(dagents_name_key "$a")
      if [ -f "$top/$a" ] && [ -n "$(plan_tasks "$top/$a")" ]; then printf 'plan\t%s\n' "$a"; else printf 'spec\t%s\n' "$a"; fi
    done < <(register_rows "$reg" | register_cells)
  done < <(programme_registers "$top" "$prog")
}

# _ws_owns_plan OWNED KEY FILE — the owned set names the plan KEY, or the
# Spec of the plan FILE.
_ws_owns_plan() {
  local spec=""
  grep -qxF "plan	$2" <<<"$1" && return 0
  [ ! -f "$3" ] || spec=$(sed -E 's/^\*\*Spec:\*\*[[:blank:]]*(`([^`]+)`|([^[:blank:]]+)).*/\2\3/' <<<"$(plan_header_line "$3" Spec)")
  [ -n "$spec" ] && grep -qxF "spec	$(dagents_name_key "$spec")" <<<"$1"
}

# ws_owner KIND PATH [PRIMARY] — the workspace whose programme owns PATH.
ws_owner() {
  local kind=$1 path=$2 primary=${3:-} here key ws owned file
  case $kind in spec|register|plan|programme) ;; *) return 2 ;; esac
  [ -n "$primary" ] || primary=$(plan_primary_root) || return 1
  here=$(_ws_checkout .)
  while IFS= read -r ws; do
    [ -n "$ws" ] || continue
    # A path into this workspace names its document the same as a key.
    key=$(_ws_plan_key "$(_ws_plan_key "$path" "$ws")" "${here:-.}")
    # A record that cannot be read may own PATH: say which, status 3.
    owned=$(_ws_owned "$ws") || { printf '%s\n' "$ws"; return 3; }
    case $kind in
      programme) grep -qxF "programme	$key" <<<"$owned" ;;
      register) grep -qxF "register	$key" <<<"$owned" || grep -qxF "programme	$key" <<<"$owned" ;;
      spec) grep -qxF "spec	$key" <<<"$owned" ;;
      plan)
        file=$path
        [ -f "$file" ] || file="$ws/$key"
        _ws_owns_plan "$owned" "$key" "$file" ;;
    esac || continue
    printf '%s\n' "$ws"
    return 0
  done < <(ws_all "$primary")
  return 1
}

# ws_outside KIND PATH — status 0 and the refusal line when a workspace owns
# PATH and the caller's checkout is neither it nor one of its lanes.
ws_outside() {
  local owner here rc
  owner=$(ws_owner "$1" "$2")
  rc=$?
  if [ "$rc" -eq 3 ]; then
    printf 'cannot read the record of workspace %s, which may own %s; repair %s first\n' "$owner" "$2" "$(_ws_record "$owner")"
    return 0
  fi
  [ "$rc" -eq 0 ] || return 1
  here=$(ws_top .) && _ws_same "$here" "$owner" && return 1
  printf '%s belongs to the programme of workspace %s (%s); run this there\n' "$2" "$owner" "$(ws_get programme "$owner")"
}

_LOADED_WORKSPACE=${BASH_SOURCE[0]}
