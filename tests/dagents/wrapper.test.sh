#!/usr/bin/env bash
# The auto-run and next-step wrappers: one node start per call, node missing
# or too old, an unknown subcommand, and the wrapper
# holding nothing but the node entry.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/run-state.sh"
AR="$HERE/../../plugins/dagents/scripts/auto-run"
NS="$HERE/../../plugins/dagents/scripts/next-step"
CORE="$HERE/../../plugins/dagents/scripts/lib/core"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

command -v node >/dev/null 2>&1 || { echo "wrapper tests: node is required but not on PATH" >&2; exit 2; }
command -v jq >/dev/null 2>&1 || { echo "wrapper tests: jq is required" >&2; exit 2; }
TMP="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m -l "$TMP"); fi
# A PATH entry takes the POSIX form: Git Bash splits a C:/ path at its colon.
path_entry() { if command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s' "$1"; fi; }
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1 DAGENTS_NO_SETTINGS=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid AR_NO_BUDGET_LINE=1
unset DAGENTS_BUDGET DAGENTS_JQ DAGENTS_FLOCK DAGENTS_NODE_VERSION_FOR_TEST DAGENTS_CORE_DIR_FOR_TEST DAGENTS_NOW \
  DAGENTS_PAUSE_AT DAGENTS_PAUSE_DIR DAGENTS_FAIL_AT DAGENTS_NEXT_STEP_HANDOFF \
  DR_SUPERPOWERS_BUDGET DR_SUPERPOWERS_JQ CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_PROJECT_DIR
unset CLAUDE_CODE_SESSION_ID AR_SESSION AR_VERSION_CHECKED AR_RUN_FILE AR_RUN_FILE_SESSION AR_RESOLVE AR_LOCK_PRIMARY

# The node-start probe: a node on PATH that records each start by the command
# entry.mjs runs (auto-run, next-step), then runs node.
REAL_NODE=$(command -v node)
mkdir -p "$TMP/probe"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "${2:-}" >> %q\nexec %q "$@"\n' "$TMP/node-starts" "$REAL_NODE" > "$TMP/probe/node"
chmod +x "$TMP/probe/node"
PROBE_PATH="$(path_entry "$TMP/probe"):$PATH"

nonode_path() { # PATH with no node: a directory holding it stood in for by links to its other programs
  local d f m out='' IFS=:
  for d in $PATH; do
    if [ -x "$d/node" ]; then
      m="$TMP/nonode/$(printf '%s' "$d" | tr -c 'A-Za-z0-9' '_')"
      mkdir -p "$m"
      # Git Bash copies what ln -s names, so the directories (npm's) stay out.
      for f in "$d"/*; do
        case ${f##*/} in node | node.exe) continue ;; esac
        [ -d "$f" ] || ln -s "$f" "$m/" 2>/dev/null
      done
      d=$m
    fi
    out=${out:+$out:}$d
  done
  printf '%s\n' "$out"
}
NONODE_PATH=$(nonode_path)

beat() { # beat <session>: the heartbeat a live cockpit writes
  local f
  f="$HOME/.claude/dagents/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' "$(date +%s)" > "$f"
}
repo() { git init -q -b main "$1" && git -C "$1" commit -q --allow-empty -m init; }
SPEC=docs/dagents/specs/2026-10-13-widget-design.md

# run SCRIPT DIR ARG… — one call under the probe: stdout, stderr and exit in
# $TMP/{out,err,rc}, the commands node started in $starts.
run() {
  local script=$1 dir=$2
  shift 2
  : > "$TMP/node-starts"
  (cd "$dir" && PATH="$PROBE_PATH" bash "$script" "$@" > "$TMP/out" 2> "$TMP/err")
  printf '%s' "$?" > "$TMP/rc"
  starts=$(tr '\n' ' ' < "$TMP/node-starts")
}

REPO="$TMP/repo"
repo "$REPO"
beat s-1
(cd "$REPO" && bash "$AR" --session s-1 start --spec "$SPEC" >/dev/null 2>&1)
RUN=$(run_state_file "$REPO" s-1)
check "fixture: s-1's run is active" "$(_rs_field "$RUN" active)" true
EMPTY="$TMP/empty"
repo "$EMPTY"

# --- one node start per call: every subcommand the wrapper sends to node ---
for args in status pending counters list cd-prefix review-skipped "decision list" "ruling list" \
  start resume attach setup-branch clear rebind stop phase task-complete "ruling add" "decision add" \
  "decision clear" compacted failure api-error total review-skip switch resumed stalled carried; do
  # shellcheck disable=SC2086 # the words are the arguments
  run "$AR" "$EMPTY" --session s-none $args
  check "one node start per call: auto-run $args" "$starts" "auto-run "
done
run "$AR" "$REPO" --session s-1 status
check "one node start per call: auto-run status, a bound run" "$starts" "auto-run "

# --- one node start per call: next-step, each mode ---
PLAN=docs/dagents/plans/2026-11-01-widget.md
mkdir -p "$REPO/docs/dagents/plans" "$REPO/docs/dagents/specs"
printf '# Widget\n\n**Spec:** docs/dagents/specs/demo.md\n**Execution:** inline — `claude --model sonnet --effort high` — small\n\n### Task 1: One\n\nBody.\n' \
  > "$REPO/$PLAN"
printf '# Spec\n' > "$REPO/docs/dagents/specs/demo.md"
printf 'notes\n' > "$TMP/notes.md"
for args in "--print $PLAN" "--target $PLAN" "$PLAN" "--notes $TMP/notes.md $PLAN" "--complete $PLAN" "--kept $PLAN" \
  "--draft docs/dagents/specs/demo.md --next Plan" "--adhoc --phase build --next Go" "--project" "--print --project"; do
  # shellcheck disable=SC2086 # the words are the arguments
  CLAUDE_CODE_SESSION_ID=s-1 run "$NS" "$REPO" $args
  check "one node start per call: next-step $args" "$starts" "next-step "
done

# --- a version mismatch warns from one node start ---
cp "$RUN" "$TMP/run.orig"
jq '.version = "0.0.1-test"' < "$RUN" > "$TMP/run.json" && cp "$TMP/run.json" "$RUN"
run "$AR" "$REPO" --session s-1 status
check "version mismatch: one node start" "$starts" "auto-run "
cp "$TMP/run.orig" "$RUN"

# --- no node, an old node ---
err=$(cd "$REPO" && PATH="$NONODE_PATH" bash "$AR" --session s-1 status 2>&1 >/dev/null); rc=$?
check "no node: the requirement on stderr" "$err" "auto-run: node is required but not on PATH"
check "no node: exit 2" "$rc" 2
DAGENTS_NODE_VERSION_FOR_TEST=20.11.0 run "$AR" "$REPO" --session s-1 status
check "node 20: the floor on stderr" "$(cat "$TMP/err")" "auto-run: node 22 or newer is required (found 20.11.0)"
check "node 20: nothing on stdout" "$(cat "$TMP/out")" ""
check "node 20: exit 2" "$(cat "$TMP/rc")" 2
check "node 20: one node start" "$starts" "auto-run "

# --- a subcommand outside the old wrapper list: node answers it ---
for args in "no-such-subcommand" "--session s-1 no-such-subcommand"; do
  # shellcheck disable=SC2086 # the words are the arguments
  run "$AR" "$REPO" $args
  check "outside the list ($args): exit 2" "$(cat "$TMP/rc")" 2
  check "outside the list ($args): one node start" "$starts" "auto-run "
done

# --- usage on a missing or unknown subcommand: node's text, exit 2, no files ---
UREPO="$TMP/usage-repo"
repo "$UREPO"
want_usage=$(cd "$UREPO" && node "$(native "$CORE/entry.mjs")" auto-run 2>&1 >/dev/null)
check "usage on a missing or unknown subcommand: node's text" "${want_usage%%$'\n'*}" \
  "usage: auto-run [--session ID] start --spec P [--register R] [--isolation worktree|in-place] [--force]"
for args in "" nope --session; do
  # shellcheck disable=SC2086 # the words are the arguments
  run "$AR" "$UREPO" $args
  check "usage on a missing or unknown subcommand ($args): node's usage on stderr" "$(cat "$TMP/err")" "$want_usage"
  check "usage on a missing or unknown subcommand ($args): nothing on stdout" "$(cat "$TMP/out")" ""
  check "usage on a missing or unknown subcommand ($args): exit 2" "$(cat "$TMP/rc")" 2
  check "usage on a missing or unknown subcommand ($args): no files" "$(git -C "$UREPO" status --porcelain --ignored)" ""
done

# --- old node names its version ---
mkdir -p "$TMP/node20"
printf '#!/usr/bin/env bash\n[ "${1:-}" != --version ] || { echo v20.0.0; exit 0; }\nDAGENTS_NODE_VERSION_FOR_TEST=20.0.0 exec %q "$@"\n' \
  "$REAL_NODE" > "$TMP/node20/node"
chmod +x "$TMP/node20/node"
check "old node names its version: the stub reports v20.0.0" "$(PATH="$(path_entry "$TMP/node20"):$PATH" node --version)" v20.0.0
for args in "auto-run --session s-1 status" "next-step --print $PLAN"; do
  # shellcheck disable=SC2086 # the words are the arguments
  set -- $args
  script=$AR
  [ "$1" = auto-run ] || script=$NS
  shift
  (cd "$REPO" && PATH="$(path_entry "$TMP/node20"):$PATH" bash "$script" "$@" > "$TMP/out" 2> "$TMP/err"); rc=$?
  check "old node names its version ($args): exit 2" "$rc" 2
  check "old node names its version ($args): stderr" "$(cat "$TMP/err")" \
    "${args%% *}: node 22 or newer is required (found 20.0.0)"
done
set --

# --- the wrapper is only the node entry: every line below the header ---
# The header runs through the first set line; comments and blank lines aside,
# each later line is the node check, the MSYS spelling, the wrapper pid or the
# exec, which is last.
cat > "$TMP/wrapper-lines" <<'EOF'
command -v node >/dev/null 2>&1 || { echo "auto-run: node is required but not on PATH" >&2; exit 2; }
if ! command -v node >/dev/null 2>&1; then
echo "next-step: node is required but not on PATH"
echo "next-step: node is required but not on PATH" >&2
exit 2
fi
_w_dir=.
case ${BASH_SOURCE[0]} in */* | *\\*) _w_dir=${BASH_SOURCE[0]%[/\\]*} ;; esac
_w_entry=
case ${OSTYPE:-} in msys* | cygwin*)
if _w_root=$(CDPATH= cd -- "$_w_dir/.." 2>/dev/null && pwd && pwd -W 2>/dev/null); then
_w_entry=${_w_root#*$'\n'}/scripts/lib/core/entry.mjs
export DAGENTS_ROOT_SPELLED=$_w_root
export DAGENTS_PATHCONV_WAS="${MSYS_NO_PATHCONV+set:}${MSYS_NO_PATHCONV-unset}" MSYS_NO_PATHCONV=1
;;
esac
if [ -z "$_w_entry" ]; then
. "$_w_dir/lib/native-path.sh"
dr_native_path_to _w_entry "$_w_dir/lib/core/entry.mjs"
export DAGENTS_WRAPPER_PID=$$
EOF
for name in auto-run next-step; do
  tr -d '\r' < "$HERE/../../plugins/dagents/scripts/$name" \
    | awk 'body { sub(/^[ \t]+/, ""); if ($0 != "" && $0 !~ /^#/) print; next } /^set -/ { body = 1 }' > "$TMP/wrapper-body"
  check "the wrapper is only the node entry: scripts/$name ends on the exec" "$(tail -n 1 "$TMP/wrapper-body")" \
    "exec node \"\$_w_entry\" $name \"\$@\""
  check "the wrapper is only the node entry: scripts/$name has no other line" \
    "$(sed '$d' "$TMP/wrapper-body" | grep -vxF -f "$TMP/wrapper-lines")" ""
done

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
