# Sourced by the workspace suites. Each helper writes only under the
# directory it is given and $HOME.

# ws_native PATH — PATH as git prints it on Git Bash: C:/… with 8.3 names
# expanded from the deepest existing ancestor; PATH unchanged elsewhere.
ws_native() {
  command -v cygpath >/dev/null 2>&1 || { printf "%s\n" "$1"; return; }
  local head tail=""
  head=$(cygpath -m "$1")
  while [ -n "$head" ] && [ ! -e "$head" ] && [[ $head == */* ]]; do tail="/${head##*/}$tail" head=${head%/*}; done
  printf "%s%s\n" "$(cygpath -m -l "$head" 2>/dev/null || printf "%s" "$head")" "$tail"
}

# ws_repo DIR — a primary on main holding an epic register whose two open
# rows assign one spec each, and a register covering the first spec.
ws_repo() {
  local dir=$1 d=docs/dagents
  git init -q -b main "$dir"
  git -C "$dir" config user.name t
  git -C "$dir" config user.email t@example.com
  mkdir -p "$dir/$d/registers" "$dir/$d/specs"
  printf '%s/plans/completed.md merge=union\n' "$d" > "$dir/.gitattributes"
  printf '# Data gates\n' > "$dir/$d/specs/data-gates-design.md"
  printf '# Data imports\n' > "$dir/$d/specs/data-imports-design.md"
  printf '%s\n' '# Data programme' '' '**Source:** a test' '**Covers:** -' '' \
    '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
    "| 1 | data gates | $d/specs/data-gates-design.md | - | open | - |" \
    "| 2 | data imports | $d/specs/data-imports-design.md | - | open | - |" \
    > "$dir/$d/registers/2026-11-28-data-programme.md"
  printf '%s\n' '# Data gates' '' '**Source:** a test' "**Covers:** $d/specs/data-gates-design.md" '' \
    '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
    '| 1 | the first gate | - | - | open | - |' \
    > "$dir/$d/registers/data-gates.md"
  git -C "$dir" add -A
  git -C "$dir" commit -q -m init
}

_ws_primary() { dirname "$(git -C "$1" rev-parse --path-format=absolute --git-common-dir | tr -d '\r')"; }
_ws_top() { git -C "$1" rev-parse --show-toplevel | tr -d '\r'; }
# The state directory ignores itself, as dagents_state_ignore makes it.
_ws_state() { mkdir -p "$1/.dagents/$2"; [ -e "$1/.dagents/.gitignore" ] || printf '*\n' > "$1/.dagents/.gitignore"; }

# ws_hand TOP PROGRAMME [BRANCH] — a workspace record written by hand into an
# existing worktree; BRANCH defaults to the one checked out there.
ws_hand() {
  local top=$1 branch=${3:-}
  [ -n "$branch" ] || branch=$(git -C "$top" branch --show-current | tr -d '\r')
  _ws_state "$top" sdd
  jq -n --arg programme "$2" --arg branch "$branch" --arg primary "$(ws_native "$(_ws_primary "$top")")" \
    '{programme: $programme, branch: $branch, featureBase: "main", primary: $primary, at: 1760000000}' \
    > "$top/.dagents/sdd/workspace.json"
}

# ws_lane_hand WS PLAN — a lane of workspace WS for PLAN, on <branch>--<slug>
# beside it, with its lane record; prints the lane's top.
ws_lane_hand() {
  local ws top branch slug lane
  ws=$(_ws_top "$1")
  branch=$(jq -r .branch < "$ws/.dagents/sdd/workspace.json" | tr -d '\r')
  slug=$(basename "$2" .md)
  [[ ! $slug =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-(.+)$ ]] || slug=${BASH_REMATCH[1]}
  lane="$(dirname "$ws")/$(basename "$ws")--$slug"
  git -C "$ws" worktree add -q -b "$branch--$slug" "$lane" "$branch" || return 1
  top=$(_ws_top "$lane")
  _ws_state "$top" sdd
  jq -n --arg madeFor "$(basename "$2" .md)" --arg branch "$branch--$slug" \
    --arg primary "$(ws_native "$(_ws_primary "$top")")" --arg workspace "$(ws_native "$ws")" \
    '{kind: "made", madeFor: $madeFor, branch: $branch, returnTo: null, primary: $primary,
      at: 1760000000, workspace: $workspace, tmux: null}' > "$top/.dagents/sdd/worktree.json"
  printf '%s\n' "$top"
}

# ws_beat SID [AGE] — the session's cockpit beat, AGE seconds old (200 reads
# as gone).
ws_beat() {
  local dir="$HOME/.claude/dagents/sessions/cockpit"
  mkdir -p "$dir"
  printf '%s\n' $(( $(date +%s) - ${2:-0} )) > "$dir/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
}

# ws_claim PRIMARY KEY SID — SID's claim on the handoff KEY.
ws_claim() {
  _ws_state "$1" handoff/claims
  printf 'session=%s\nat=%s\n' "$3" "$(date +%s)" > "$1/.dagents/handoff/claims/$2"
}

# ws_ledger CHECKOUT PLAN [LINES…] — an unfinished ledger for PLAN, a
# repository-relative plan path, in CHECKOUT.
ws_ledger() {
  local dir="$1/.dagents/sdd/$(basename "$2" .md)"
  _ws_state "$1" "sdd/$(basename "$2" .md)"
  printf '# SDD ledger — plan: %s\n' "$2" > "$dir/progress.md"
  shift 2
  if [ $# -eq 0 ]; then set -- 'Task 1: implementer inline (assigned; base 0000000)'; fi
  printf '%s\n' "$@" >> "$dir/progress.md"
}

# stub_tmux DIR — a tmux on DIR/bin that appends its argv, one per line, to
# DIR/tmux.argv; has-session answers from DIR/tmux.sessions, one name per
# line (an exact =NAME target too), new-session adds its name there and
# kill-session removes it.
stub_tmux() {
  mkdir -p "$1/bin"
  cat > "$1/bin/tmux" <<EOF
#!/usr/bin/env bash
printf '%s\n' "\$@" >> '$1/tmux.argv'
case \${1:-} in
  has-session) [ "\${2:-}" = -t ] && grep -qxF -- "\${3#=}" '$1/tmux.sessions' 2>/dev/null ;;
  kill-session) [ "\${2:-}" = -t ] && grep -vxF -- "\${3#=}" '$1/tmux.sessions' > '$1/tmux.sessions.new'; mv -f '$1/tmux.sessions.new' '$1/tmux.sessions' ;;
  new-session) while [ \$# -gt 0 ]; do [ "\$1" != -s ] || { printf '%s\n' "\$2" >> '$1/tmux.sessions'; break; }; shift; done ;;
esac
EOF
  chmod +x "$1/bin/tmux"
}
