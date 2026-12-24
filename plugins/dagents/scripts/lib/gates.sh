# Sourced. The parser of the gates manifest (<docs>/gates.md), with the
# grammar the running-gates skill states under "The manifest format":
#   - "## <n>. <title>" outside a fence opens gate <n>;
#   - a field is "<Name>:" at the start of a line under it;
#   - its value is the rest of that line, plus any following lines indented
#     by two spaces (the indent removed), or the fenced block that follows an
#     empty value at once; the parts are joined with newlines;
#   - a value of one line that begins and ends with a backtick loses that pair.
# Any other fenced block is skipped, so a skeleton gate inside one is no gate.
# A field named twice in a gate has its first value. Defines functions only;
# bash 3.2.

[ "${_LOADED_GATES-}" != "${BASH_SOURCE[0]}" ] || return 0

# _gates_parse MODE FILE [N [FIELD]] — one pass over FILE. MODE numbers prints
# every gate number; field, command and unscriptable read gate N and print
# what the function of that name documents. The values travel in the
# environment because awk -v rewrites a backslash.
_gates_parse() {
  GATES_MODE="$1" GATES_N="${3-}" GATES_FIELD="${4-}" awk '
    function gate_value(name,   v) {
      if (!(name in seen)) return ""
      v = val[name]
      if (parts[name] == 1 && length(v) >= 2 && substr(v, 1, 1) == "`" && substr(v, length(v), 1) == "`")
        v = substr(v, 2, length(v) - 2)
      return v
    }
    function gate_append(text) {
      val[cur] = (parts[cur] ? val[cur] "\n" : "") text
      parts[cur]++
    }
    BEGIN {
      mode = ENVIRON["GATES_MODE"]; want = ENVIRON["GATES_N"] + 0
      gate = 0; cur = ""; fresh = 0; fence = 0; block = 0
    }
    { sub(/\r$/, "") }
    fence {
      if ($0 ~ /^(```|~~~)/) { fence = 0; if (block) { block = 0; cur = "" } }
      else if (block) gate_append($0)
      next
    }
    /^(```|~~~)/ {
      fence = 1
      if (cur != "" && fresh && !parts[cur]) block = 1
      else cur = ""
      fresh = 0
      next
    }
    /^## / {
      cur = ""; gate = 0
      if ($0 ~ /^## [0-9]+\. /) {
        gate = $0; sub(/^## /, "", gate); sub(/\..*$/, "", gate); gate += 0
        if (mode == "numbers") print gate
      }
      next
    }
    !gate || gate != want { next }
    cur != "" && /^  / { gate_append(substr($0, 3)); fresh = 0; next }
    /^[A-Za-z][A-Za-z-]*:/ {
      cur = ""
      name = $0; sub(/:.*$/, "", name)
      if (name in seen) next
      text = $0; sub(/^[^:]*:[ \t]*/, "", text); sub(/[ \t]+$/, "", text)
      seen[name] = 1; cur = name; fresh = 1; val[name] = text; parts[name] = (text != "")
      next
    }
    { cur = "" }
    END {
      if (mode == "field") out = gate_value(ENVIRON["GATES_FIELD"])
      else if (mode == "command") {
        out = gate_value("Command"); setup = gate_value("Setup")
        if (setup != "") out = setup " && " out
      } else if (mode == "unscriptable") {
        if ("Repo" in seen) out = "Repo"
        else if ("Teardown" in seen) out = "Teardown"
        else if (gate_value("Evidence") != "exit") out = "Evidence"
      }
      if (out != "") print out
    }
  ' "$2"
}

# gates_numbers FILE — the number of every gate, one per line, in file order.
gates_numbers() {
  _gates_parse numbers "$1"
}

# gates_field FILE N FIELD — the value of FIELD in gate N, or nothing.
gates_field() {
  _gates_parse field "$1" "$2" "$3"
}

# gates_command FILE N — the gate's command text: "<Setup> && <Command>" when
# it has a Setup, else its Command.
gates_command() {
  _gates_parse command "$1" "$2"
}

# gates_applies FILE N — reads repository-relative paths on stdin, one per
# line. Returns 0 when gate N has no Paths field, or when one of its patterns
# matches one path; 1 otherwise. A pattern is matched with case, so * crosses
# a slash, and is never expanded against the working directory.
gates_applies() {
  local paths path pattern
  local -a patterns
  paths=$(_gates_parse field "$1" "$2" Paths)
  [ -n "$paths" ] || return 0
  IFS=$' \t\n' read -r -d '' -a patterns <<< "$paths" || true
  while IFS= read -r path || [ -n "$path" ]; do
    path=${path%$'\r'}
    [ -n "$path" ] || continue
    for pattern in "${patterns[@]}"; do
      # shellcheck disable=SC2254
      case $path in $pattern) return 0 ;; esac
    done
  done
  return 1
}

# gates_unscriptable FILE N — prints the first field that keeps a script from
# running and judging gate N by itself and returns 0: Repo (the gate runs in
# another repository), Teardown, or Evidence (anything but exit; absent means
# output). Returns 1 and prints nothing when a script can.
gates_unscriptable() {
  local field
  field=$(_gates_parse unscriptable "$1" "$2")
  [ -n "$field" ] || return 1
  printf '%s\n' "$field"
}

# gates_selected FILE — reads repository-relative paths on stdin and prints one
# line for each Tier: task gate that applies to them (gates_applies), in file
# order: "run<TAB><command text>" for a gate a script can run and judge, else
# "skip<TAB><n><TAB><field>", the field being the one gates_unscriptable
# names. A command text that is empty or spans lines is skipped as Command: a
# task check is one line.
gates_selected() {
  local file=$1 paths n field cmd
  paths=$(cat)
  for n in $(gates_numbers "$file"); do
    [ "$(gates_field "$file" "$n" Tier)" = task ] || continue
    gates_applies "$file" "$n" <<< "$paths" || continue
    if field=$(gates_unscriptable "$file" "$n"); then
      printf 'skip\t%s\t%s\n' "$n" "$field"
      continue
    fi
    cmd=$(gates_command "$file" "$n")
    case $cmd in
      '' | *$'\n'*) printf 'skip\t%s\tCommand\n' "$n" ;;
      *) printf 'run\t%s\n' "$cmd" ;;
    esac
  done
}

_LOADED_GATES=${BASH_SOURCE[0]}
