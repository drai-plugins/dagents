# Roadmap parsing shared by roadmap, next-step, repo-audit and the SessionStart
# hook, so every reader agrees on what a milestone is and when it is finished.
# Sourced; defines functions only.
#
# A milestone's progress is never stored. It is computed from the milestone's
# register (one row per epic) and from every register covering an epic's spec
# (one row per requirement); the only stored state is `closed`, written by
# `roadmap close` after an audit.

# Scripts and libraries source one another, so one shell names this file
# several times; it loads once for each path it is named by.
[ "${_LOADED_ROADMAP-}" != "${BASH_SOURCE[0]}" ] || return 0

_ROADMAP_LIB_DIR=$(cd "${BASH_SOURCE[0]%[/\\]*}" && pwd)
. "$_ROADMAP_LIB_DIR/register.sh"

ROADMAP_STATES='open closed'

# _roadmap_ws_load — the workspace library, loaded on first use. Call it in
# this shell, not inside $(…), so its functions stay defined.
_roadmap_ws_load() { declare -F ws_top >/dev/null || . "$_ROADMAP_LIB_DIR/workspace.sh"; }

# _roadmap_is_roadmap NAME — NAME is a roadmap rather than an epic register.
_roadmap_is_roadmap() {
  case $(dagents_name_key "$1") in docs/dagents/roadmap.md|docs/dagents/roadmaps/*) return 0 ;; esac
  return 1
}

# roadmap_path ROOT — the roadmap this checkout reads, whether or not it
# exists: a roadmap workspace's programme, nothing in an epic-register
# workspace, else <docs>/roadmap.md.
roadmap_path() {
  local ws prog
  _roadmap_ws_load
  if ws=$(ws_top "$1"); then
    prog=$(ws_get programme "$ws")
    _roadmap_is_roadmap "$prog" || return 0
    dagents_resolve "$prog" "$1"
    return 0
  fi
  printf '%s/roadmap.md\n' "$(dagents_docs_root "$1")"
}

# roadmap_file ROOT — roadmap_path, printed only when it exists.
roadmap_file() {
  local f
  f=$(roadmap_path "$1")
  [ -n "$f" ] && [ -f "$f" ] && printf '%s\n' "$f"
  return 0
}

# roadmap_scan FILE — every candidate milestone row outside fences, as
# "lineno<TAB>fieldcount<TAB>m<TAB>name<TAB>exit<TAB>register<TAB>state<TAB>note".
# Same cell grammar as a register; the header row's first cell is "M".
roadmap_scan() {
  tr -d '\r' < "$1" | awk "$_PLAN_AWK$_REGISTER_AWK"'
    in_fence($0) { next }
    {
      n = reg_cells($0, c)
      if (n == 0) next
      if (c[2] == "M" || c[2] ~ /^:?-+:?$/) next
      printf "%d\t%d\t%s\t%s\t%s\t%s\t%s\t%s\n", NR, n, c[2], c[3], c[4], c[5], c[6], c[7]
    }
  '
  return 0
}

# roadmap_rows FILE — the well-formed milestones, in file order, as
# "m<TAB>name<TAB>exit<TAB>register<TAB>state<TAB>note". The register cell
# loses any surrounding backticks.
roadmap_rows() {
  roadmap_scan "$1" | awk -F'\t' '$2 == 8 && $3 ~ /^M[0-9]+$/ {
    r = $6; gsub(/^`|`$/, "", r)
    print $3 "\t" $4 "\t" $5 "\t" r "\t" $7 "\t" $8
  }'
  return 0
}

# roadmap_current FILE — the first open milestone's row; nothing when every
# milestone is closed.
roadmap_current() {
  roadmap_rows "$1" | awk -F'\t' '$5 != "closed" { print; exit }'
  return 0
}

# roadmap_row FILE M — one milestone's row.
roadmap_row() {
  roadmap_rows "$1" | awk -F'\t' -v m="$2" '$1 == m'
  return 0
}

# roadmap_unresolved ROOT REGISTER — every unresolved row below a milestone,
# one per line: "<register-rel>\t<id>\t<item>\t<state>\t<assigned>". First the
# milestone register's own rows, then the rows of every register covering a
# spec an epic row is assigned to. An epic marked done while its spec's
# register is still open is reported through the latter, which is how a
# premature "done" is caught.
roadmap_unresolved() {
  local root=$1 reg=$2 path rel key id item assigned acceptance state note a f seen=""
  path=$(dagents_resolve "$reg" "$root")
  [ -f "$path" ] || return 0
  while IFS=$'\037' read -r id item assigned acceptance state note; do
    printf '%s\t%s\t%s\t%s\t%s\n' "$reg" "$id" "$item" "$state" "${assigned:--}"
  done < <(register_open "$path" | register_cells)
  while IFS=$'\037' read -r id item assigned acceptance state note; do
    [ "$state" = "n/a" ] || [ "$state" = "deferred" ] && continue
    a=${assigned#\`}
    a=${a%\`}
    case $a in ''|-) continue ;; esac
    while IFS= read -r f; do
      [ -n "$f" ] || continue
      rel=$(dagents_name "$f" "$root")
      [ "$(dagents_name_key "$rel")" != "$(dagents_name_key "$reg")" ] || continue
      key=$(dagents_name_key "$rel")
      case " $seen " in *" $key "*) continue ;; esac
      seen="$seen $key"
      while IFS=$'\037' read -r rid ritem rassigned racc rstate rnote; do
        printf '%s\t%s\t%s\t%s\t%s\n' "$rel" "$rid" "$ritem" "$rstate" "${rassigned:--}"
      done < <(register_open "$f" | register_cells)
    done < <(register_for_spec "$root" "$a")
  done < <(register_rows "$path" | register_cells)
  return 0
}

# roadmap_registers ROOT REGISTER — the register files roadmap_unresolved
# reads, one path per line, whether or not they exist: the milestone's own,
# then every register covering a spec one of its open or done epic rows is
# assigned to.
roadmap_registers() {
  local root=$1 path id item assigned acceptance state note a
  path=$(dagents_resolve "$2" "$root")
  printf '%s\n' "$path"
  [ -f "$path" ] || return 0
  while IFS=$'\037' read -r id item assigned acceptance state note; do
    [ "$state" = "n/a" ] || [ "$state" = "deferred" ] && continue
    a=${assigned#\`}
    a=${a%\`}
    case $a in ''|-) continue ;; esac
    register_for_spec "$root" "$a"
  done < <(register_rows "$path" | register_cells) | awk '!seen[$0]++'
  return 0
}

# roadmap_epic_counts ROOT REGISTER — "<resolved> <total>" over the epic rows.
roadmap_epic_counts() {
  local path
  path=$(dagents_resolve "$2" "$1")
  [ -f "$path" ] || { echo "0 0"; return 0; }
  register_rows "$path" | awk -F'\t' -v u=" $REGISTER_UNRESOLVED " '
    { t++; if (index(u, " " $5 " ") == 0) r++ }
    END { print r + 0, t + 0 }'
  return 0
}

# roadmap_line ROOT [FILE] — the one-line summary the SessionStart hook
# injects, of FILE when given, else of the checkout's roadmap.
roadmap_line() {
  local root=$1 file=${2:-} cur m name reg counts resolved total open_list
  [ -n "$file" ] || file=$(roadmap_file "$root")
  [ -n "$file" ] && [ -f "$file" ] || return 0
  cur=$(roadmap_current "$file")
  if [ -z "$cur" ]; then
    printf 'Roadmap: every milestone is closed (%s).\n' "$(dagents_name "$file" "$root")"
    return 0
  fi
  IFS=$'\037' read -r m name _ reg _ _ < <(register_cells <<<"$cur")
  read -r resolved total < <(roadmap_epic_counts "$root" "$reg")
  open_list=$(register_open "$(dagents_resolve "$reg" "$root")" 2>/dev/null | awk -F'\t' '
    NR <= 4 { printf "%s#%s %s", (NR > 1 ? ", " : ""), $1, $2 }
    END { if (NR > 4) printf " +%d more", NR - 4 }')
  if [ -n "$open_list" ]; then
    printf 'Roadmap: %s %s, %s of %s epics resolved, open: %s. A milestone closes only through dagents:closing-a-milestone.\n' \
      "$m" "$name" "$resolved" "$total" "$open_list"
  elif [ -n "$(roadmap_unresolved "$root" "$reg")" ]; then
    printf 'Roadmap: %s %s, every epic row resolved but requirement rows below them are open — run `scripts/roadmap open`.\n' "$m" "$name"
  else
    printf 'Roadmap: %s %s is ready to close with dagents:closing-a-milestone.\n' "$m" "$name"
  fi
  return 0
}

# _programme_cell CELL — an Assigned cell without backticks; nothing for an
# empty cell.
_programme_cell() {
  local a=${1#\`}
  a=${a%\`}
  case $a in ''|-) return 0 ;; esac
  printf '%s\n' "$a"
}

# _programme_spec FILE — the Spec of the plan FILE.
_programme_spec() {
  sed -E 's/^\*\*Spec:\*\*[[:blank:]]*(`([^`]+)`|([^[:blank:]]+)).*/\2\3/' <<<"$(plan_header_line "$1" Spec)"
}

# programme_registers ROOT PROGRAMME — the registers a programme owns,
# resolved: a roadmap's milestone registers and the registers under their
# epics; an epic register itself, then the registers covering each spec its
# rows assign, directly or through an assigned plan's Spec, over every row.
programme_registers() {
  local root=$1 path m name exit reg state note id item assigned acceptance a f spec
  path=$(dagents_resolve "$2" "$root")
  if _roadmap_is_roadmap "$2"; then
    [ -f "$path" ] || return 0
    while IFS=$'\037' read -r m name exit reg state note; do
      [ -n "$reg" ] && [ "$reg" != - ] || continue
      roadmap_registers "$root" "$reg"
    done < <(roadmap_rows "$path" | register_cells) | awk '!seen[$0]++'
    return 0
  fi
  {
    printf '%s\n' "$path"
    if [ -f "$path" ]; then
      while IFS=$'\037' read -r id item assigned acceptance state note; do
        a=$(_programme_cell "$assigned")
        [ -n "$a" ] || continue
        f=$(dagents_resolve "$a" "$root")
        if [ -f "$f" ] && [ -n "$(plan_tasks "$f")" ]; then
          spec=$(_programme_spec "$f")
          [ -z "$spec" ] || register_for_spec "$root" "$spec"
        else
          register_for_spec "$root" "$a"
        fi
      done < <(register_rows "$path" | register_cells)
    fi
  } | awk '!seen[$0]++'
  return 0
}

# _programme_parents ROOT KEY… — each register with a row whose Assigned cell
# is one of the name keys.
_programme_parents() {
  local root=$1 f id item assigned acceptance state note a key
  shift
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    while IFS=$'\037' read -r id item assigned acceptance state note; do
      a=$(_programme_cell "$assigned")
      [ -n "$a" ] || continue
      a=$(dagents_name_key "$a")
      for key in "$@"; do
        [ "$a" != "$key" ] || { printf '%s\n' "$f"; continue 3; }
      done
    done < <(register_rows "$f" | register_cells)
  done < <(register_files "$root")
}

# _programme_scope_plan ROOT PLAN — the scope of a plan outside a workspace.
_programme_scope_plan() {
  local root=$1 plan=$2 pfile spec="" ppath="" line keys=() specs=() parents parent map cur mreg
  pfile=$plan
  [ -f "$pfile" ] || pfile=$(dagents_resolve "$plan" "$root")
  if [ -f "$pfile" ]; then
    spec=$(_programme_spec "$pfile")
    line=$(plan_header_line "$pfile" Program)
    [[ $line =~ ^\*\*Program:\*\*\ \`?([^\`\ ]+) ]] && ppath=${BASH_REMATCH[1]}
  fi
  [ -z "$spec" ] || specs+=("$spec")
  [ -z "$ppath" ] || [ "$ppath" = "$spec" ] || specs+=("$ppath")
  keys+=("$(dagents_name_key "$(dagents_name "$pfile" "$root")")")
  [ -z "$spec" ] || keys+=("$(dagents_name_key "$spec")")
  parents=$(_programme_parents "$root" "${keys[@]}")
  map=$(roadmap_file "$root")
  cur=""
  if [ -n "$map" ] && [ -n "$parents" ]; then
    while IFS=$'\037' read -r _ _ _ mreg _ _; do
      [ -n "$mreg" ] || continue
      if grep -qxF "$(dagents_resolve "$mreg" "$root")" <<<"$parents"; then cur=$(roadmap_current "$map"); break; fi
    done < <(roadmap_rows "$map" | register_cells)
  fi
  if [ -n "$cur" ]; then
    printf 'programme\t%s\n' "$(dagents_name "$map" "$root")"
  elif [ -n "$parents" ]; then
    printf 'programme\t%s\n' "$(dagents_name "$(sed -n 1p <<<"$parents")" "$root")"
  fi
  {
    [ -z "$parents" ] || printf '%s\n' "$parents"
    [ ${#specs[@]} -eq 0 ] || register_for_spec "$root" "${specs[@]}"
    [ -z "$cur" ] || roadmap_registers "$root" "$(cut -f4 <<<"$cur")"
  } | awk '{ print "register\t" $0 }'
}

# _programme_scope_all ROOT — the scope with no plan outside a workspace: the
# current milestone's registers, else every register, less each register a
# workspace's programme owns.
_programme_scope_all() {
  local root=$1 map cur primary ws owned="" reg
  map=$(roadmap_file "$root")
  cur=""
  [ -z "$map" ] || cur=$(roadmap_current "$map")
  [ -z "$cur" ] || printf 'programme\t%s\n' "$(dagents_name "$map" "$root")"
  if primary=$(plan_primary_root "$root"); then
    while IFS= read -r ws; do
      [ -n "$ws" ] || continue
      # The programme is read on the workspace branch, where it may name
      # registers this checkout's copy does not; each maps back to ROOT.
      while IFS= read -r reg; do
        [ -z "$reg" ] || owned+=$(dagents_resolve "$(_ws_plan_key "$reg" "$ws")" "$root")$'\n'
      done < <(programme_registers "$ws" "$(ws_get programme "$ws")")
    done < <(ws_all "$primary")
  fi
  {
    if [ -n "$cur" ]; then roadmap_registers "$root" "$(cut -f4 <<<"$cur")"; else register_files "$root"; fi
  } | PROGRAMME_OWNED=$owned awk 'BEGIN { n = split(ENVIRON["PROGRAMME_OWNED"], o, "\n"); for (i = 1; i <= n; i++) if (o[i] != "") skip[o[i]] = 1 }
    !($0 in skip) { print "register\t" $0 }'
}

# programme_scope ROOT [PLAN] — "programme<TAB><path>" (at most one line,
# first) and "register<TAB><resolved path>" lines: the rows a completion
# handoff may read. In a workspace or lane, its programme; elsewhere a plan's
# own registers and parent programme, or with no plan today's set less every
# workspace's programme.
programme_scope() {
  local root=$1 ws prog
  _roadmap_ws_load
  if ws=$(ws_top "$root"); then
    prog=$(ws_get programme "$ws")
    printf 'programme\t%s\n' "$prog"
    programme_registers "$root" "$prog" | awk '{ print "register\t" $0 }'
  elif [ -n "${2:-}" ]; then
    _programme_scope_plan "$root" "$2"
  else
    _programme_scope_all "$root"
  fi | awk '!seen[$0]++'
}

_LOADED_ROADMAP=${BASH_SOURCE[0]}
