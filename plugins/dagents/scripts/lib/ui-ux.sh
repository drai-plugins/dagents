# Sourced. The ui-ux skill's shared parsing: which files are UI files, the
# project UI profile and a spec's UI/UX contract; lib/core/ui-ux.mjs ports
# them, with the fingerprint and a proof report's rows. Globs are bash case
# patterns matched against repository-relative paths, so * crosses /.
declare -F plan_header >/dev/null 2>&1 || . "${BASH_SOURCE[0]%[/\\]*}/plan.sh"

UIUX_DEFAULT_GLOBS='*.tsx *.jsx *.vue *.svelte *.astro *.html *.css *.scss *.sass *.less *.xaml *.axaml *.rc *.Designer.cs *.razor *.cshtml *res/layout/*.xml *res/values/*.xml *res/drawable/*.xml *.ui *.qml *.glade *.blp'
UIUX_EXCLUDE_GLOBS='*.test.* *.spec.* *.stories.* *.acceptance.*'

# uiux_profile ROOT — ROOT's UI profile path, whether or not it exists.
uiux_profile() { printf '%s/ui-ux/profile.md\n' "$(dagents_docs_root "$1")"; }

# uiux_field FILE LABEL — the value of FILE's first "**LABEL:**" line outside
# fences, trimmed, backticks removed; nothing when there is none.
uiux_field() {
  tr -d '\r' < "$1" | awk -v p="**$2:**" "$_PLAN_AWK"'
    stop { next }
    in_fence($0) { next }
    index($0, p) == 1 {
      v = substr($0, length(p) + 1); gsub(/`/, "", v)
      sub(/^[ \t]+/, "", v); sub(/[ \t]+$/, "", v)
      print v; stop = 1
    }
  '
}

# uiux_globs ROOT — the effective UI globs, one per line: the profile's
# "**UI paths:**" value when it has one, else the platform defaults.
uiux_globs() {
  local profile line=""
  profile=$(uiux_profile "$1")
  [ ! -f "$profile" ] || line=$(uiux_field "$profile" "UI paths")
  [ -n "$line" ] || line=$UIUX_DEFAULT_GLOBS
  tr ' \t,' '\n\n\n' <<<"$line" | grep -v '^$'
}

# uiux_is_ui PATH GLOBS — status 0 when PATH matches one of GLOBS (one per
# line) and none of the exclusions.
uiux_is_ui() {
  local path=$1 glob
  set -f
  for glob in $UIUX_EXCLUDE_GLOBS; do
    # shellcheck disable=SC2254
    case $path in $glob) set +f; return 1 ;; esac
  done
  set +f
  while IFS= read -r glob; do
    [ -n "$glob" ] || continue
    # shellcheck disable=SC2254
    case $path in $glob) return 0 ;; esac
  done <<<"$2"
  return 1
}

# uiux_section FILE HEADING — FILE's "## HEADING" section up to the next "## "
# heading, fenced lines included; a "## " line inside a fence does not end it.
uiux_section() {
  tr -d '\r' < "$1" | awk -v h="## $2" "$_PLAN_AWK"'
    in_fence($0) { if (on) print; next }
    /^## / { t = $0; sub(/[ \t]+$/, "", t); on = (t == h); next }
    on { print }
  '
}

# uiux_ids — the item IDs the text on stdin defines, in order, unique: a
# "- **ID**" bullet or a "| ID |" table row at column 0, outside fences.
uiux_ids() {
  awk "$_PLAN_AWK"'
    in_fence($0) { next }
    match($0, /^- \*\*(UI|UX|OP)-[0-9]+\*\*/) {
      id = substr($0, 5, RLENGTH - 6); if (!seen[id]++) print id; next
    }
    match($0, /^\|[ \t]*(UI|UX|OP)-[0-9]+[ \t]*\|/) {
      id = substr($0, RSTART, RLENGTH); gsub(/[| \t]/, "", id); if (!seen[id]++) print id
    }
  '
}

# uiux_contract_ids SPEC — the IDs the spec's "## UI/UX contract" defines.
uiux_contract_ids() { uiux_section "$1" "UI/UX contract" | uiux_ids; }

# uiux_items FILE SECTION ID... — each ID's definition in FILE's section,
# verbatim, in the order given, each followed by a blank line: a bullet with
# its continuation lines (indented by two spaces or a tab), or a table row
# under its table's header and separator rows.
uiux_items() {
  local file=$1 section=$2 text id
  shift 2
  text=$(uiux_section "$file" "$section")
  for id in "$@"; do
    awk -v id="$id" "$_PLAN_AWK"'
      in_fence($0) { if (on) print; next }
      on && /^(  |\t)/ { print; next }
      on { on = 0 }
      /^\|/ { if (!intable) { head = $0; sepl = ""; rows = 0; intable = 1 } rows++; if (rows == 2) sepl = $0 }
      !/^\|/ { intable = 0 }
      index($0, "- **" id "**") == 1 { print; on = 1; next }
      match($0, /^\|[ \t]*(UI|UX|OP)-[0-9]+[ \t]*\|/) {
        c = substr($0, RSTART, RLENGTH); gsub(/[| \t]/, "", c)
        if (c == id) { print head; print sepl; print }
      }
    ' <<<"$text"
    echo
  done
}
