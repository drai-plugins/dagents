#!/usr/bin/env bash
# The feature workspace, looked at a second time and from outside. ONLY="A3 A7" runs just those parts, as
# do the arguments, with which scripts/suites.mjs runs it in parts.
set -uo pipefail
ALL="A1 A2 A3 A4 A5 A6 A7 A8 A9 A10 A11 A12 A13 A14 A15 A16 A17 A18 A20 A21 A22 A23 A26 A28 A27 A29 A30 A31 A32 A33"
if [ $# -gt 0 ]; then
  for a in "$@"; do
    case " $ALL " in
      *" $a "*) ;;
      *) printf 'feature-workspace-qa.acceptance.test.sh: unknown statement %s (statements: %s)\n' "$a" "$ALL" >&2; exit 2 ;;
    esac
  done
  ONLY="$*"
fi

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN=$(basename "$HERE")
STATE=".$PLUGIN" DOCS="docs/$PLUGIN"
ROOT="$HERE/../.."
PLUGIN_ROOT="$ROOT/plugins/$PLUGIN"
SCRIPTS="$PLUGIN_ROOT/scripts"
WS="$SCRIPTS/workspace" PW="$SCRIPTS/plan-worktree" NS="$SCRIPTS/next-step" FC="$SCRIPTS/finish-choice"
FL="$SCRIPTS/finish-lock" HO="$SCRIPTS/handoff" AR="$SCRIPTS/auto-run" TS="$SCRIPTS/task-step"
TB="$SCRIPTS/task-brief" REG="$SCRIPTS/register" RM="$SCRIPTS/roadmap" AUDIT="$SCRIPTS/repo-audit"
SSTART="$SCRIPTS/session-start.sh" TSTART="$SCRIPTS/turn-start.sh"
. "$HERE/fixtures/hook-run.sh"
# The command that starts a task.
START_CMD=(bash "$TS" start) START_NAME="task-step start"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
lacks() { # lacks <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}
# lacks_word: a whole-word needle, so a short one such as M1 cannot match inside
# the random mktemp directory that a printed path carries.
lacks_word() { # lacks_word <name> <haystack> <needle>
  if grep -qwF -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}
nonzero() { # nonzero <name> <exit code>
  if [ "$2" -ne 0 ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: a non-zero exit\n       got:  %s\n' "$1" "$2"; fail=$((fail + 1)); fi
}
selected() { [ -z "${ONLY:-}" ] || [[ " $ONLY " == *" $1 "* ]]; }
# nat PATH — PATH as git prints it on Git Bash: C:/… with 8.3 names expanded
# (cygpath -l needs a path that exists, so the deepest existing ancestor is
# expanded); PATH unchanged elsewhere.
nat() {
  command -v cygpath >/dev/null 2>&1 || { printf '%s\n' "$1"; return; }
  local head tail=""
  head=$(cygpath -m "$1")
  while [ -n "$head" ] && [ ! -e "$head" ] && [[ $head == */* ]]; do tail="/${head##*/}$tail" head=${head%/*}; done
  printf '%s%s\n' "$(cygpath -m -l "$head" 2>/dev/null || printf '%s' "$head")" "$tail"
}

TMP="$(mktemp -d)"
export TMPDIR="$TMP"
trap 'cd / && rm -rf "$TMP"' EXIT
cd "$TMP" || exit 1
export HOME="$TMP/home"
mkdir -p "$HOME"
unset CLAUDE_CODE_SESSION_ID CLAUDE_CONFIG_DIR AR_SESSION DFORGE_BUDGET DAGENTS_BUDGET CLAUDE_PROJECT_DIR \
  DFORGE_DOCUMENT_STORE DFORGE_PROGRESS_SOURCE DAGENTS_DOCUMENT_STORE DAGENTS_PROGRESS_SOURCE WORKSPACE_NOW PLAN_WORKTREE_NOW
export DFORGE_NO_SETTINGS=1 DAGENTS_NO_SETTINGS=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid AR_NO_BUDGET_LINE=1
export WORKFLOW_GUARD_CLAUDE_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_MANAGED_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_PROJECT_DIR="$TMP/workflow-guard"

# ---------------------------------------------------------------- fixtures
# Every fixture lives under $TMP/<name>; the primary checkout is $TMP/<name>/proj.
G=2026-11-29-data-gates I=2026-11-29-data-imports X=2026-11-29-data-export M=2026-11-29-media-x
DP=$DOCS/registers/2026-11-28-data-programme.md MP=$DOCS/registers/2026-11-27-media-programme.md
n=0
mkspec() { printf '# %s\n' "$1" > "$2/$DOCS/specs/$1-design.md"; }
mkplan() { # mkplan <repo> <date-slug> <spec slug>
  {
    printf '# %s\n\n**Spec:** %s/specs/%s-design.md\n' "$2" "$DOCS" "$3"
    printf '**Execution:** inline — `claude --model sonnet --effort high` — small\n'
    printf '\n### Task 1: One\n\nBody.\n\n### Task 2: Two\n\nBody.\n'
  } > "$1/$DOCS/plans/$2.md"
}
fx() { # fx <name> — a primary on main holding an epic-register programme of three open rows, a register and a plan per spec
  n=$((n + 1)); FX="$TMP/$1"; R="$FX/proj"
  mkdir -p "$FX"
  git init -q -b main "$R"
  mkdir -p "$R/$DOCS/registers" "$R/$DOCS/specs" "$R/$DOCS/plans"
  printf '%s/plans/completed.md merge=union\n' "$DOCS" > "$R/.gitattributes"
  printf '%s/\n' "$STATE" > "$R/.gitignore"
  printf '# Completed plans\n' > "$R/$DOCS/plans/completed.md"
  local s
  for s in data-gates data-imports data-export media-x; do
    mkspec "$s" "$R"
    printf '%s\n' "# $s" '' '**Source:** a test' "**Covers:** $DOCS/specs/$s-design.md" '' \
      '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
      "| 1 | the first $s item | - | - | open | - |" > "$R/$DOCS/registers/$s.md"
  done
  mkplan "$R" "$G" data-gates; mkplan "$R" "$I" data-imports; mkplan "$R" "$X" data-export; mkplan "$R" "$M" media-x
  printf '%s\n' '# Media programme' '' '**Source:** a test' '**Covers:** -' '' \
    '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
    "| 1 | media x | $DOCS/specs/media-x-design.md | - | open | - |" > "$R/$MP"
  printf '%s\n' '# Data programme' '' '**Source:** a test' '**Covers:** -' '' \
    '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
    "| 1 | data gates | $DOCS/specs/data-gates-design.md | - | open | - |" \
    "| 2 | data imports | $DOCS/specs/data-imports-design.md | - | open | - |" \
    "| 3 | data export | $DOCS/specs/data-export-design.md | - | open | - |" > "$R/$DP"
  git -C "$R" add -A >/dev/null && git -C "$R" commit -qm init
}
fxfw() { # fxfw <name> — fx as the framework repository: roadmap.md with media milestone M1 open beside the data epic register
  fx "$1"
  printf '# Media product design\n' > "$R/$DOCS/specs/media-product-design.md"
  printf '%s\n' '# media M1' '' '**Source:** roadmap' "**Covers:** $DOCS/specs/media-product-design.md" '' \
    '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
    "| 1 | media x epic | $DOCS/specs/media-x-design.md | - | open | - |" > "$R/$DOCS/registers/media-m1.md"
  printf '%s\n' '# Media — roadmap' '' '**Product:** media' "**Spec:** $DOCS/specs/media-product-design.md" '**Non-goals:** none' '' \
    '| M | Name | Exit criteria | Register | State | Note |' '|---|---|---|---|---|---|' \
    "| M1 | Media MVP | every epic resolved | $DOCS/registers/media-m1.md | open | - |" > "$R/$DOCS/roadmap.md"
  git -C "$R" add -A >/dev/null && git -C "$R" commit -qm "roadmap"
}
mkrmws() { # mkrmws <name> [inherit]: fx plus a roadmap workspace "media" (milestone M1, one epic, one plan); sets W and RM1 (the roadmap). With "inherit" the primary also holds a roadmap.md of its own.
  fx "$1"
  if [ "${2:-}" = inherit ]; then
    printf '%s\n' '# Inherited — roadmap' '' '**Product:** inherited' "**Spec:** $DOCS/specs/data-gates-design.md" '**Non-goals:** none' '' \
      '| M | Name | Exit criteria | Register | State | Note |' '|---|---|---|---|---|---|' \
      "| M1 | Inherited MVP | every epic resolved | $DOCS/registers/data-gates.md | open | - |" > "$R/$DOCS/roadmap.md"
    git -C "$R" add -A >/dev/null && git -C "$R" commit -qm "an inherited roadmap"
  fi
  once "$R" bash "$WS" create --new media --kind roadmap
  W="$FX/proj-media" RM1="$DOCS/roadmaps/media.md"
  mkdir -p "$W/$DOCS/roadmaps"
  printf '# Media product design\n' > "$W/$DOCS/specs/media-product-design.md"
  printf '%s\n' '# media M1' '' '**Source:** roadmap' "**Covers:** $DOCS/specs/media-product-design.md" '' \
    '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
    "| 1 | media x epic | $DOCS/specs/media-x-design.md | - | open | - |" > "$W/$DOCS/registers/media-m1.md"
  printf '%s\n' '# Media — roadmap' '' '**Product:** media' "**Spec:** $DOCS/specs/media-product-design.md" '**Non-goals:** none' '' \
    '| M | Name | Exit criteria | Register | State | Note |' '|---|---|---|---|---|---|' \
    "| M1 | Media MVP | every epic resolved | $DOCS/registers/media-m1.md | open | - |" > "$W/$RM1"
  git -C "$W" add -A >/dev/null && git -C "$W" commit -qm "the roadmap"
}
stub_tmux() { # stub_tmux <dir>: a tmux in <dir>/bin that logs its argv, one argument per line, to <dir>/tmux.argv
  mkdir -p "$1/bin"
  cat > "$1/bin/tmux" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$@" >> '$1/tmux.argv'
printf -- '--\n' >> '$1/tmux.argv'
case \${1:-} in has-session) exit 1 ;; esac
exit 0
STUB
  chmod +x "$1/bin/tmux"
}
no_tmux_path() { # no_tmux_path <dir>: PATH with each directory holding a tmux replaced by links to its other entries
  local out="" d e i=0 shim
  local IFS=:
  for d in $PATH; do
    if [ -x "$d/tmux" ]; then
      i=$((i + 1)); shim="$1/shim$i"; mkdir -p "$shim"
      for e in "$d"/*; do [ "${e##*/}" = tmux ] || ln -sf "$e" "$shim/${e##*/}" 2>/dev/null; done
      d=$shim
    fi
    out="${out:+$out:}$d"
  done
  printf '%s' "$out"
}
beat() { # beat <session> [age]: the cockpit heartbeat of a live session (200 reads as gone)
  local f="$HOME/.claude/$PLUGIN/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' "$(( $(date +%s) - ${2:-0} ))" > "$f"
}
claim() { # claim <checkout> <plan slug> <session>: the session claims the plan'"'"'s handoff there, live
  mkdir -p "$1/$STATE/handoff"
  [ -f "$1/$STATE/handoff/$2.md" ] || printf 'notes\n' > "$1/$STATE/handoff/$2.md"
  beat "$3" 0
  (cd "$1" && CLAUDE_CODE_SESSION_ID=$3 timeout 60 bash "$HO" claim "$STATE/handoff/$2.md" >/dev/null 2>&1)
}
ledger() { # ledger <checkout> <plan slug> [lines…]: an unfinished ledger
  local dir="$1/$STATE/sdd/$2" slug=$2
  mkdir -p "$dir"
  shift 2
  { printf '# SDD ledger — plan: %s/plans/%s.md\n' "$DOCS" "$slug"
    if [ $# -eq 0 ]; then printf 'Task 1: implementer inline (assigned; base 0000000)\n'; else printf '%s\n' "$@"; fi; } > "$dir/progress.md"
}
# once <dir> <cmd…>: runs a command once, sets OUT, ERR, ALL (both streams, interleaved) and RC.
once() {
  local dir=$1; shift
  OUT=$(cd "$dir" && timeout 120 "$@" 2>"$TMP/stderr"); RC=$?
  ERR=$(cat "$TMP/stderr"); ALL="$OUT"$'\n'"$ERR"
}
w() { local d=$1; shift; once "$d" bash "$WS" "$@"; }
top() { git -C "$1" rev-parse --show-toplevel | tr -d '\r'; }
wtcount() { git -C "$1" worktree list | wc -l | tr -d ' '; }
digest() { if command -v sha256sum >/dev/null 2>&1; then sha256sum < "$1"; else shasum -a 256 < "$1"; fi; }
jqf() { jq -r "$2" < "$1" | tr -d '\r'; } # jqf <file> <filter>
cm() { # cm <checkout> <file> <content> <message>: commit a file there
  mkdir -p "$(dirname "$1/$2")"
  printf '%s\n' "$3" > "$1/$2"
  git -C "$1" add -A >/dev/null && git -C "$1" commit -qm "$4"
}
mkws() { # mkws <name>: fx plus a workspace on the data programme; sets W (its top)
  fx "$1"
  once "$R" bash "$WS" create --programme "$DP"
  W="$FX/proj-data-programme"
  [ -d "$W" ] || { printf 'FAIL - fixture %s: workspace create made no %s\n%s\n' "$1" "$W" "$ALL"; fail=$((fail + 1)); }
}
wsrec() { printf '%s/%s/sdd/workspace.json' "$W" "$STATE"; }
lane_of() { # lane_of <workspace> <plan slug>: the lane's top, sibling of the workspace
  printf '%s--%s' "$W" "$1"
}

# ================================================================= A1
if selected A1; then
  fx a1
  once "$R" bash "$WS" create --programme "$DP"
  check "create exits 0" "$RC" 0
  W="$FX/proj-data-programme"
  check "the worktree is the primary's sibling proj-data-programme" "$([ -d "$W" ] && echo yes || echo no)" yes
  check "it is a linked worktree on feat/data-programme" "$(git -C "$W" branch --show-current)" feat/data-programme
  check "exactly one worktree was added" "$(wtcount "$R")" 2
  check "workspace.json names the programme" "$(jqf "$(wsrec)" .programme)" "$DP"
  check "workspace.json names the branch" "$(jqf "$(wsrec)" .branch)" feat/data-programme
  check "workspace.json names the feature base" "$(jqf "$(wsrec)" .featureBase)" main
  w "$W" status
  check "status exits 0" "$RC" 0
  has "status prints the programme" "$OUT" "$DP"
  has "status prints the branch" "$OUT" feat/data-programme
  has "status prints the feature base" "$OUT" main
  has "status prints busy no" "$OUT" "busy no"
  w "$R" status
  check "status in the primary exits 3" "$RC" 3
fi

# ================================================================= A2
if selected A2; then
  # nothing_made <name> <worktrees before> — no worktree and no feat/ branch were added
  refused() { # refused <name> <worktrees before> <branches before>
    nonzero "$1: exits non-zero" "$RC"
    check "$1: no worktree was added" "$(wtcount "$R")" "$2"
    check "$1: no feat/ branch was added" "$(git -C "$R" for-each-ref 'refs/heads/feat/*' | wc -l | tr -d ' ')" "$3"
  }
  # inside a linked worktree
  fx a2a
  git -C "$R" worktree add -q -b other "$FX/other"
  once "$FX/other" bash "$WS" create --programme "$DP"
  refused "inside a linked worktree" 2 0
  check "inside a linked worktree: no sibling directory" "$(ls "$FX" | tr '\n' ' ')" "other proj "
  # a programme that already has a workspace
  fx a2b
  once "$R" bash "$WS" create --programme "$DP"
  once "$R" bash "$WS" create --programme "$DP" --branch feat/second --path "$FX/second"
  refused "a programme with a workspace" 2 1
  check "a programme with a workspace: the chosen path was not made" "$([ -e "$FX/second" ] && echo yes || echo no)" no
  # a programme file untracked at the feature base
  fx a2c
  cp "$R/$DP" "$R/$DOCS/registers/2026-11-30-untracked.md"
  once "$R" bash "$WS" create --programme "$DOCS/registers/2026-11-30-untracked.md"
  refused "an untracked programme file" 1 0
  has "an untracked programme file: names git add -f" "$ALL" "git add -f"
  # an unfinished ledger
  fx a2e
  ledger "$R" "$G"
  once "$R" bash "$WS" create --programme "$DP"
  refused "an unfinished ledger" 1 0
  has "an unfinished ledger: names the plan" "$ALL" "data-gates"
  # a live claim
  fx a2f
  claim "$R" "$I" sess-live-1
  once "$R" bash "$WS" create --programme "$DP"
  refused "a live claim" 1 0
  has "a live claim: names the plan" "$ALL" "data-imports"
  # off the default branch
  fx a2g
  git -C "$R" checkout -q -b topic
  once "$R" bash "$WS" create --programme "$DP"
  refused "off the default branch" 1 0
  # no default branch and no --base
  fx a2h
  git -C "$R" branch -m main trunk
  once "$R" bash "$WS" create --programme "$DP"
  refused "no default branch and no --base" 1 0
  # without the completed.md merge=union attribute
  fx a2i
  git -C "$R" rm -q .gitattributes && git -C "$R" commit -qm "no attribute"
  once "$R" bash "$WS" create --programme "$DP"
  refused "no merge=union attribute" 1 0
  has "no merge=union attribute: names the attribute" "$ALL" "merge=union"
fi

# ================================================================= A3
if selected A3; then
  mkws a3
  cm "$W" note.txt ws-advance "advance the workspace branch"
  before=$(digest "$(wsrec)")
  P1="$DOCS/plans/$G.md"
  once "$W" bash "$PW" cut plan/data-gates --plan "$P1"
  check "cut exits 0 in a workspace" "$RC" 0
  check "the checkout is on plan/data-gates" "$(git -C "$W" branch --show-current)" plan/data-gates
  check "the branch was cut from the workspace branch" "$(git -C "$W" rev-parse plan/data-gates)" "$(git -C "$W" rev-parse feat/data-programme)"
  check "no second worktree was made" "$(wtcount "$R")" 2
  once "$W" bash "$PW" owned
  check "the checkout has a record" "$RC" 0
  has "the record is borrowed" "$OUT" borrowed
  has "the record returns to the workspace branch" "$OUT" feat/data-programme
  check "workspace.json is untouched" "$(digest "$(wsrec)")" "$before"
  skill=$(cat "$PLUGIN_ROOT/skills/using-git-worktrees/SKILL.md" "$PLUGIN_ROOT"/skills/using-git-worktrees/references/*.md 2>/dev/null)
  step0=$(awk '/^## Step 0/ { on = 1; next } /^## / && on { exit } on' <<<"$skill")
  has "Step 0 tells a workspace session to read workspace status" "$step0" "workspace status"
  has "Step 0 says to create no worktree" "$step0" "no worktree"
  has "Step 0 says to ask no worktree question" "$step0" "no worktree question"
fi

# ================================================================= A4
if selected A4; then
  mkws a4
  cm "$W" note.txt ws-advance "advance the workspace branch"
  P1="$DOCS/plans/$G.md" SPEC1="$DOCS/specs/data-gates-design.md"
  beat s-a4 0
  once "$W" bash "$AR" --session s-a4 start --spec "$SPEC1" --isolation in-place
  check "auto-run start in the workspace exits 0" "$RC" 0
  runfile=$(ls -t "$R/$STATE/sdd/auto-run/"*.json 2>/dev/null | head -1)
  check "the run records the workspace branch as base" "$(jqf "${runfile:-/dev/null}" .base)" feat/data-programme
  once "$W" bash "$PW" cut auto/data-gates --plan "$P1"
  check "the plan branch is cut in place" "$(git -C "$W" branch --show-current)" auto/data-gates
  once "$W" bash "$AR" --session s-a4 attach --plan "$P1"
  check "attach exits 0" "$RC" 0
  once "$W" bash "$AR" --session s-a4 setup-branch auto/data-gates
  check "setup-branch auto/data-gates accepts the branch cut in place" "$RC" 0
  once "$W" bash "$AR" --session s-a4 phase execute
  check "phase execute accepts the branch cut in place" "$RC" 0
  once "$W" bash "$AR" --session s-a4 status
  lacks "the run is still running" "$OUT" "stopped"
fi

# ================================================================= A5
if selected A5; then
  mkws a5
  P1="$DOCS/plans/$G.md"
  fc() { once "$1" bash "$FC" "${@:2}"; }
  # on the workspace branch: what it prints today
  fc "$W" set pr
  fc "$W" next
  check "on the workspace branch a recorded pr prints pr" "$(sed -n 1p <<<"$OUT")" pr
  lacks "on the workspace branch no base is printed for an unbased pr" "$OUT" "base feat/data-programme"
  fc "$W" clear
  # HEAD off the workspace branch: a plan branch cut in place
  once "$W" bash "$PW" cut plan/data-gates --plan "$P1"
  for choice in pr keep; do
    fc "$W" clear
    fc "$W" set "$choice"
    fc "$W" next
    check "off the workspace branch an unanswered recorded $choice prints merge first" "$(sed -n 1p <<<"$OUT")" merge
    has "off the workspace branch an unanswered recorded $choice prints the workspace branch as base" "$OUT" "base feat/data-programme"
  done
  # the spec's Finish: line
  fc "$W" clear
  printf '\n## Decisions\n\nFinish: keep\n' >> "$W/$DOCS/specs/data-gates-design.md"
  fc "$W" next --plan "$P1"
  check "a spec Finish: keep is overridden to merge off the workspace branch" "$(sed -n 1p <<<"$OUT")" merge
  has "and prints the workspace branch as base" "$OUT" "base feat/data-programme"
  # answered and blocked
  fc "$W" clear; fc "$W" set pr; fc "$W" answer pr
  fc "$W" next
  check "an answered record prints menu" "$(sed -n 1p <<<"$OUT")" menu
  fc "$W" clear; fc "$W" set merge; fc "$W" answer merge --blocked lock "the lock is held"
  fc "$W" next
  has "a blocked record prints its case" "$OUT" "blocked lock"
  has "a blocked record prints its reason" "$OUT" "the lock is held"
  # a lane
  fc "$W" clear
  git -C "$W" checkout -q feat/data-programme 2>/dev/null
  once "$W" bash "$PW" close "$W" --branch plan/data-gates --base feat/data-programme --plan "$P1"
  w "$W" lane open --plan "$P1"
  L=$(lane_of data-gates)
  if [ -d "$L" ]; then
    fc "$L" set pr
    fc "$L" next
    check "in a lane an unanswered recorded pr prints merge first" "$(sed -n 1p <<<"$OUT")" merge
    has "in a lane it prints the workspace branch as base" "$OUT" "base feat/data-programme"
  else
    check "lane fixture exists" "no lane" "lane"
  fi
fi

# ================================================================= A6
if selected A6; then
  mkws a6
  P1="$DOCS/plans/$G.md"
  once "$W" bash "$PW" cut plan/data-gates --plan "$P1"
  cm "$W" work.txt done "plan work"
  git -C "$W" checkout -q feat/data-programme
  git -C "$W" merge -q --no-ff plan/data-gates -m "merge the plan"
  once "$W" bash "$PW" close "$W" --branch plan/data-gates --base feat/data-programme --plan "$P1"
  check "close exits 0" "$RC" 0
  check "the workspace checkout is on the workspace branch" "$(git -C "$W" branch --show-current)" feat/data-programme
  check "the plan branch is deleted" "$(git -C "$W" branch --list plan/data-gates | tr -d ' ')" ""
  check "the workspace checkout still exists" "$([ -d "$W" ] && echo yes || echo no)" yes
  once "$W" bash "$NS" --complete "$P1"
  check "next-step --complete exits 0" "$RC" 0
  check "the handoff is written in the workspace" "$([ -f "$W/$STATE/handoff/$G.md" ] && echo yes || echo no)" yes
  check "no handoff is written in the primary" "$([ -f "$R/$STATE/handoff/$G.md" ] && echo yes || echo no)" no
  has "the block names the workspace as the launch folder" "$OUT" "Launch in \`$(nat "$W")\`"
  has "the block lists the programme's open row" "$OUT" "$DP"
  has "the block lists the programme's next plan" "$OUT" "$I.md"
  lacks "the block lists no row of the other programme" "$OUT" "media"
fi

# ================================================================= A7
if selected A7; then
  fxfw a7
  # the data plan's own work is done: its row and register item are resolved
  (cd "$R" && bash "$REG" set "$DP" 1 done >/dev/null && bash "$REG" set "$DOCS/registers/data-gates.md" 1 done >/dev/null)
  git -C "$R" commit -qam "data gates done"
  once "$R" bash "$NS" --complete "$DOCS/plans/$G.md"
  check "next-step --complete exits 0" "$RC" 0
  has "the block names the data programme" "$OUT" "$DP"
  has "the block names the data programme's next open row" "$OUT" "#2 data imports"
  has "the block continues the data programme's next plan" "$OUT" "$I.md"
  lacks "no row of the roadmap's register is listed" "$OUT" "media x epic"
  lacks "the roadmap's register is not named" "$OUT" "media-m1"
  lacks "the roadmap's plan is not named" "$OUT" "media-x"
  lacks "the roadmap is not named" "$OUT" "roadmap.md"
  lacks_word "no milestone is named" "$OUT" "M1"
fi

# ================================================================= A8
if selected A8; then
  # fixture: the data-gates plan is done; data-imports ranks first, data-export second
  a8fx() {
    fx "$1"
    (cd "$R" && bash "$REG" set "$DP" 1 done >/dev/null && bash "$REG" set "$DOCS/registers/data-gates.md" 1 done >/dev/null)
    git -C "$R" commit -qam "data gates done"
  }
  a8fx a8a
  once "$R" bash "$NS" --print --complete "$DOCS/plans/$G.md"
  has "with no holder the first-ranked plan is routed" "$OUT" "Continue \`$DOCS/plans/$I.md\`"
  # a live session claims the first-ranked plan's handoff
  a8fx a8b
  claim "$R" "$I" s-holder-1
  once "$R" bash "$NS" --print --complete "$DOCS/plans/$G.md"
  check "held by a live claim: exits 0" "$RC" 0
  has "held by a live claim: listed as in progress" "$OUT" "In progress elsewhere"
  has "held by a live claim: the checkout is named" "$OUT" "$(nat "$R")"
  has "held by a live claim: the session is named" "$OUT" "s-holde"
  lacks "held by a live claim: the held plan is not routed" "$OUT" "Continue \`$DOCS/plans/$I.md\`"
  has "held by a live claim: the next-ranked plan is routed" "$OUT" "Continue \`$DOCS/plans/$X.md\`"
  # an active auto run names the first-ranked plan
  a8fx a8c
  beat s-run-1 0
  once "$R" bash "$AR" --session s-run-1 start --spec "$DOCS/specs/data-imports-design.md" --isolation in-place
  once "$R" bash "$AR" --session s-run-1 attach --plan "$DOCS/plans/$I.md"
  check "the auto run is attached to the plan" "$RC" 0
  once "$R" bash "$NS" --print --complete "$DOCS/plans/$G.md"
  has "named by an active auto run: listed as in progress" "$OUT" "In progress elsewhere"
  lacks "named by an active auto run: the plan is not routed" "$OUT" "Continue \`$DOCS/plans/$I.md\`"
  has "named by an active auto run: the next-ranked plan is routed" "$OUT" "Continue \`$DOCS/plans/$X.md\`"
fi

# ================================================================= A9
if selected A9; then
  fx a9
  (cd "$R" && bash "$REG" set "$DP" 1 done >/dev/null && bash "$REG" set "$DOCS/registers/data-gates.md" 1 done >/dev/null)
  git -C "$R" commit -qam "data gates done"
  git -C "$R" worktree add -q -b side "$FX/side"
  ledger "$FX/side" "$I"
  once "$R" bash "$NS" --print --complete "$DOCS/plans/$G.md"
  check "exits 0" "$RC" 0
  has "routes as Resume of the plan" "$OUT" "Resume"
  has "names the plan" "$OUT" "$DOCS/plans/$I.md"
  has "prints no live session" "$OUT" "no live session"
  has "names the checkout holding the ledger as the launch folder" "$OUT" "Launch in \`$(nat "$FX/side")\`"
  lacks "does not launch in the primary" "$OUT" "Launch in \`$R\`"
fi

# ================================================================= A10
if selected A10; then
  fx a10
  (cd "$R" && bash "$REG" set "$DP" 1 done >/dev/null && bash "$REG" set "$DOCS/registers/data-gates.md" 1 done >/dev/null)
  git -C "$R" commit -qam "data gates done"
  once "$R" bash "$NS" --complete "$DOCS/plans/$G.md"
  stored="$R/$STATE/handoff/$G.md"
  check "the completion handoff was stored" "$([ -f "$stored" ] && echo yes || echo no)" yes
  has "the stored block names the first-ranked plan" "$(cat "$stored")" "Continue \`$DOCS/plans/$I.md\`"
  claim "$R" "$I" s-holder-2
  once "$R" bash "$NS" --print --handoff "$stored"
  check "--print --handoff exits 0" "$RC" 0
  lacks "the corrected block no longer routes the held plan" "$OUT" "Continue \`$DOCS/plans/$I.md\`"
  has "the corrected block routes the next-ranked plan" "$OUT" "Continue \`$DOCS/plans/$X.md\`"
  has "the corrected block lists the held plan as in progress elsewhere" "$OUT" "In progress elsewhere"
fi

# ================================================================= A11
if selected A11; then
  # an epic-register workspace with no open row
  mkws a11a
  for k in 1 2 3; do (cd "$W" && bash "$REG" set "$DP" "$k" done >/dev/null); done
  for sl in data-gates data-imports data-export; do (cd "$W" && bash "$REG" set "$DOCS/registers/$sl.md" 1 done >/dev/null); done
  git -C "$W" commit -qam "every row done"
  once "$W" bash "$NS" --print --complete "$DOCS/plans/$X.md"
  check "register workspace: exits 0" "$RC" 0
  has "register workspace with no open row names workspace check-finish" "$OUT" "workspace check-finish"
  # the same workspace with an open row does not
  mkws a11b
  once "$W" bash "$NS" --print --complete "$DOCS/plans/$G.md"
  lacks "register workspace with an open row does not name workspace check-finish" "$OUT" "workspace check-finish"
  # a roadmap workspace
  mkrmws a11c
  (cd "$W" && bash "$REG" set "$DOCS/registers/media-m1.md" 1 done >/dev/null && bash "$REG" set "$DOCS/registers/media-x.md" 1 done >/dev/null)
  git -C "$W" commit -qam "epic done"
  once "$W" bash "$NS" --print --complete "$DOCS/plans/$M.md"
  check "roadmap workspace: exits 0" "$RC" 0
  has "roadmap workspace with the last milestone open names the milestone audit" "$OUT" "closing-a-milestone"
  lacks "roadmap workspace with the last milestone open does not name workspace check-finish" "$OUT" "workspace check-finish"
  once "$W" bash "$RM" close M1 --note "audit: 1 MET" --file "$RM1"
  check "the milestone closes" "$RC" 0
  git -C "$W" commit -qam "M1 closed"
  once "$W" bash "$NS" --print --complete "$DOCS/plans/$M.md"
  has "roadmap workspace with the last milestone closed names workspace check-finish" "$OUT" "workspace check-finish"
  lacks "roadmap workspace with the last milestone closed no longer names the audit" "$OUT" "closing-a-milestone"
fi

# ================================================================= A12
if selected A12; then
  mkws a12a
  w "$W" check-finish
  check "check-finish in an idle workspace with no lane exits 0" "$RC" 0
  has "check-finish prints the workspace branch" "$OUT" "branch feat/data-programme"
  has "check-finish prints the feature base" "$OUT" "base main"
  # busy: a plan branch cut in place
  once "$W" bash "$PW" cut plan/data-gates --plan "$DOCS/plans/$G.md"
  w "$W" check-finish
  check "check-finish while the workspace is busy exits 4" "$RC" 4
  has "check-finish while the workspace is busy names the blocker" "$ALL" "data-gates"
  git -C "$W" checkout -q feat/data-programme && rm -f "$W/$STATE/sdd/worktree.json"
  w "$W" check-finish
  check "check-finish is clear again once the checkout is back" "$RC" 0
  # busy: an unfinished ledger
  ledger "$W" "$G"
  w "$W" check-finish
  check "check-finish with an unfinished ledger exits 4" "$RC" 4
  has "check-finish with an unfinished ledger names the plan" "$ALL" "data-gates"
  rm -rf "$W/$STATE/sdd/$G"
  # a lane is open
  w "$W" lane open --plan "$DOCS/plans/$I.md"
  check "lane open exits 0" "$RC" 0
  w "$W" check-finish
  check "check-finish with a lane open exits 4" "$RC" 4
  has "check-finish with a lane open names the lane's plan" "$ALL" "data-imports"

  # remove after the merge
  mkws a12b
  cm "$W" feature.txt "the feature" "feature work"
  git -C "$R" merge -q --ff-only feat/data-programme
  once "$R" bash "$WS" remove
  check "remove after the merge exits 0" "$RC" 0
  check "remove deletes the worktree" "$([ -e "$W" ] && echo yes || echo no)" no
  check "remove deletes the branch" "$(git -C "$R" branch --list feat/data-programme | tr -d ' ')" ""
  check "remove leaves a single worktree" "$(wtcount "$R")" 1
  parked=$(find "$R/$STATE" -path '*removed-worktrees*' -type f 2>/dev/null)
  has "remove parks workspace.log under removed-worktrees" "$parked" "workspace.log"
  has "remove parks workspace.json under removed-worktrees" "$parked" "workspace.json"

  # remove after a PR: the branch is not merged
  mkws a12c
  cm "$W" feature.txt "the feature" "feature work"
  once "$R" bash "$WS" remove
  nonzero "remove while the branch is unmerged is refused" "$RC"
  check "the refused remove keeps the worktree" "$([ -d "$W" ] && echo yes || echo no)" yes
  check "the refused remove keeps the branch" "$(git -C "$R" for-each-ref --format='%(refname:short)' refs/heads/feat/data-programme)" "feat/data-programme"
  check "the refused remove keeps the record" "$([ -f "$(wsrec)" ] && echo yes || echo no)" yes
  git -C "$R" merge -q --ff-only feat/data-programme
  once "$R" bash "$WS" remove
  check "remove once the branch is merged exits 0" "$RC" 0
  check "remove once the branch is merged deletes the worktree" "$([ -e "$W" ] && echo yes || echo no)" no

  # --discard
  mkws a12d
  cm "$W" feature.txt "the feature" "feature work"
  once "$R" bash "$WS" remove --discard
  check "remove --discard exits 0" "$RC" 0
  check "remove --discard deletes the worktree" "$([ -e "$W" ] && echo yes || echo no)" no
  check "remove --discard deletes the branch" "$(git -C "$R" branch --list feat/data-programme | tr -d ' ')" ""
  parked=$(find "$R/$STATE" -path '*removed-worktrees*' -type f 2>/dev/null)
  has "remove --discard parks workspace.log" "$parked" "workspace.log"
  has "remove --discard parks workspace.json" "$parked" "workspace.json"
fi

# ================================================================= A13
if selected A13; then
  mkws a13a
  git -C "$R" remote add origin "$TMP/a13a-nowhere.git"
  cm "$R" base.txt "from the base" "a base commit after create"
  basehead=$(git -C "$R" rev-parse main)
  w "$W" sync
  check "sync on an idle workspace exits 0" "$RC" 0
  check "the workspace contains the base commit" "$(git -C "$W" merge-base --is-ancestor "$basehead" HEAD && echo yes || echo no)" yes
  check "the workspace has the base file" "$(cat "$W/base.txt" 2>/dev/null)" "from the base"
  check "the workspace stays on its branch" "$(git -C "$W" branch --show-current)" feat/data-programme
  check "sync fetched nothing" "$(git -C "$R" for-each-ref refs/remotes | wc -l | tr -d ' ')" 0
  check "the feature base is unchanged" "$(git -C "$R" rev-parse main)" "$basehead"
  # a conflicting merge
  mkws a13b
  cm "$W" shared.txt "workspace side" "workspace edit"
  cm "$R" shared.txt "base side" "base edit"
  before=$(git -C "$W" rev-parse HEAD)
  w "$W" sync
  check "a conflicting sync exits 4" "$RC" 4
  check "the workspace branch head is unchanged" "$(git -C "$W" rev-parse HEAD)" "$before"
  check "the merge was aborted" "$([ -e "$(git -C "$W" rev-parse --git-dir)/MERGE_HEAD" ] && echo yes || echo no)" no
  check "the tree is clean" "$(git -C "$W" status --porcelain | wc -l | tr -d ' ')" 0
  has "the conflicting path is printed" "$ALL" "shared.txt"
fi

# ================================================================= A14
if selected A14; then
  # the workspace is busy: a plan branch cut in place
  mkws a14a
  cm "$R" base.txt "from the base" "a base commit"
  once "$W" bash "$PW" cut plan/data-gates --plan "$DOCS/plans/$G.md"
  head=$(git -C "$W" rev-parse HEAD)
  w "$W" sync
  nonzero "sync while the workspace is busy is refused" "$RC"
  has "it names the plan" "$ALL" "data-gates"
  check "nothing was merged" "$(git -C "$W" rev-parse HEAD)" "$head"
  # the workspace is busy: an unfinished ledger
  mkws a14b
  cm "$R" base.txt "from the base" "a base commit"
  ledger "$W" "$G"
  head=$(git -C "$W" rev-parse HEAD)
  w "$W" sync
  nonzero "sync with an unfinished ledger is refused" "$RC"
  has "it names the ledger's plan" "$ALL" "data-gates"
  check "nothing was merged with an unfinished ledger" "$(git -C "$W" rev-parse HEAD)" "$head"
  # a lane is busy
  mkws a14c
  cm "$R" base.txt "from the base" "a base commit"
  w "$W" lane open --plan "$DOCS/plans/$I.md"
  L=$(lane_of data-imports)
  ledger "$L" "$I"
  head=$(git -C "$W" rev-parse HEAD)
  w "$W" sync
  nonzero "sync while a lane is busy is refused" "$RC"
  has "it names the lane's plan" "$ALL" "data-imports"
  check "nothing was merged with a busy lane" "$(git -C "$W" rev-parse HEAD)" "$head"
fi

# ================================================================= A15
if selected A15; then
  mkws a15
  P1="$DOCS/plans/$G.md" P2="$DOCS/plans/$I.md"
  cm "$R" later.txt "after create" "a feature-base commit after create"
  later=$(git -C "$R" rev-parse main)
  # a plan cut in place, finished into the workspace branch
  once "$W" bash "$PW" cut plan/data-gates --plan "$P1"
  cm "$W" gates.txt gates "gates work"
  git -C "$W" checkout -q feat/data-programme
  git -C "$W" merge -q --no-ff plan/data-gates -m "merge the gates plan"
  once "$W" bash "$PW" close "$W" --branch plan/data-gates --base feat/data-programme --plan "$P1"
  check "the in-workspace plan closes" "$RC" 0
  # a lane plan, finished into the workspace branch
  w "$W" lane open --plan "$P2"
  L=$(lane_of data-imports)
  cm "$L" imports.txt imports "imports work"
  w "$W" merge --plan "$P2"
  check "the lane plan merges into the workspace" "$RC" 0
  once "$W" bash "$PW" close "$L" --branch feat/data-programme--data-imports --base feat/data-programme --plan "$P2"
  check "the lane closes" "$RC" 0
  check "the workspace holds both plans' work" "$(cat "$W/gates.txt" "$W/imports.txt" | tr '\n' ' ')" "gates imports "
  check "the feature base's head is unchanged" "$(git -C "$R" rev-parse main)" "$later"
  check "the workspace branch has no feature-base commit made after create" "$(git -C "$W" merge-base --is-ancestor "$later" feat/data-programme && echo yes || echo no)" no
  check "the later base file is absent from the workspace" "$([ -e "$W/later.txt" ] && echo yes || echo no)" no
  w "$W" sync
  check "workspace sync exits 0" "$RC" 0
  check "after sync the workspace branch contains the feature-base commit" "$(git -C "$W" merge-base --is-ancestor "$later" feat/data-programme && echo yes || echo no)" yes
  check "sync leaves the feature base's head unchanged" "$(git -C "$R" rev-parse main)" "$later"
fi

# ================================================================= A16
if selected A16; then
  mkws a16
  P2="$DOCS/plans/$I.md"
  cm "$W" ws.txt advance "the workspace branch moves on"
  wshead=$(git -C "$W" rev-parse feat/data-programme)
  w "$W" lane open --plan "$P2"
  check "lane open exits 0" "$RC" 0
  L=$(lane_of data-imports)
  check "the lane is the workspace's sibling <workspace>--<slug>" "$([ -d "$L" ] && echo yes || echo no)" yes
  check "the lane is on <workspace branch>--<slug>" "$(git -C "$L" branch --show-current)" feat/data-programme--data-imports
  check "the lane was cut from the workspace branch" "$(git -C "$L" merge-base HEAD feat/data-programme)" "$wshead"
  rec="$L/$STATE/sdd/worktree.json"
  check "the lane's record is made" "$(jqf "$rec" .kind)" made
  check "the lane's record is for the plan" "$(jqf "$rec" .madeFor)" "$I"
  check "the lane's record names the workspace" "$(jqf "$rec" .workspace)" "$(nat "$W")"
  check "the plan's handoff is written in the lane" "$([ -f "$L/$STATE/handoff/$I.md" ] && echo yes || echo no)" yes
  check "no handoff for the plan is written in the workspace" "$([ -f "$W/$STATE/handoff/$I.md" ] && echo yes || echo no)" no
  # finishing the lane's plan while the workspace is idle
  mkdir -p "$L/$STATE/sdd/$I"
  printf '# SDD ledger — plan: %s/plans/%s.md\nTask 1: implementer inline (assigned; base 0000000)\nFinal review: clean (2 rounds)\n' "$DOCS" "$I" > "$L/$STATE/sdd/$I/progress.md"
  cm "$L" lane.txt "lane work" "the lane's work"
  once "$L" bash "$SCRIPTS/review-record" retain "$P2" --from "$L"
  check "review-record retain exits 0" "$RC" 0
  git -C "$L" add -A >/dev/null && git -C "$L" commit -qm "retain the review record"
  w "$W" merge --plan "$P2"
  check "with the workspace idle the lane merges into the workspace branch" "$RC" 0
  check "the lane's work is on the workspace branch" "$(cat "$W/lane.txt" 2>/dev/null)" "lane work"
  rm -rf "$L/$STATE/sdd/$I"
  once "$W" bash "$PW" close "$L" --branch feat/data-programme--data-imports --base feat/data-programme --plan "$P2"
  check "plan-worktree close exits 0" "$RC" 0
  check "the lane worktree is removed" "$([ -e "$L" ] && echo yes || echo no)" no
  check "the lane branch is deleted" "$(git -C "$R" for-each-ref refs/heads/feat/data-programme--data-imports | wc -l | tr -d ' ')" 0
  parked=$(find "$R/$STATE" -path '*removed-worktrees*' -type f 2>/dev/null)
  has "the lane's state is parked under the primary's removed-worktrees" "$parked" "$I.md"
  check "the review record is retained in the workspace" "$([ -f "$W/$DOCS/reviews/$I.md" ] && echo yes || echo no)" yes
  check "the workspace is still on its branch" "$(git -C "$W" branch --show-current)" feat/data-programme
fi

# ================================================================= A17
if selected A17; then
  mkws a17
  P2="$DOCS/plans/$I.md" P3="$DOCS/plans/$X.md"
  # a live owner of the plan
  claim "$R" "$X" s-owner-1
  w "$W" lane open --plan "$P3"
  nonzero "lane open for a plan with a live owner is refused" "$RC"
  check "no lane was made for it" "$([ -e "$(lane_of data-export)" ] && echo yes || echo no)" no
  check "no worktree was added" "$(wtcount "$R")" 2
  # a lane whose claim is gone
  w "$W" lane open --plan "$P2"
  check "lane open for a free plan exits 0" "$RC" 0
  L=$(lane_of data-imports)
  claim "$L" "$I" s-gone-1
  beat s-gone-1 200
  once "$L" bash "$HO" list
  has "handoff list reports the claim gone" "$OUT" "gone"
  count=$(wtcount "$R")
  w "$W" lane open --plan "$P2"
  check "lane open on a lane whose claim is gone exits 0" "$RC" 0
  check "it reuses the lane: no worktree was added" "$(wtcount "$R")" "$count"
  check "it reuses the lane: no second lane" "$(ls "$FX" | grep -c -- '--data-imports')" 1
  has "it names the lane" "$OUT" "$(nat "$L")"
fi

# ================================================================= A18
if selected A18; then
  mkws a18
  P2="$DOCS/plans/$I.md"
  stub_tmux "$TMP/a18stub"
  once "$W" env PATH="$TMP/a18stub/bin:$PATH" bash "$WS" lane open --plan "$P2" --launch
  check "lane open --launch with tmux exits 0" "$RC" 0
  L=$(lane_of data-imports)
  argv=$(cat "$TMP/a18stub/tmux.argv" 2>/dev/null)
  has "tmux was asked for a new session" "$argv" "new-session"
  has "the session is detached" "$argv" "-d"
  has "the session is named after the lane" "$(grep -- 'data-imports' "$TMP/a18stub/tmux.argv" | head -3)" "data-imports"
  # The command line reads the prompt from the lane's prompt file.
  has "its command line reads the lane's prompt file" "$argv" "lane-prompt."
  lprompt=$(cat "$(grep -o 'cat [^ ]*lane-prompt\.[^ ]*' <<<"$argv" | head -n 1 | cut -c5-)" 2>/dev/null)
  has "its command line carries the handoff prompt (the plan)" "$lprompt" "$DOCS/plans/$I.md"
  has "its command line carries the handoff prompt (the first instruction)" "$lprompt" "scripts/handoff"
  has "the prompt names the plan's handoff" "$lprompt" "$(nat "$L")/$STATE/handoff/$I.md"
  has "the attach command is printed" "$OUT" "tmux attach"
  nt=$(no_tmux_path "$TMP/a18shim")
  check "the fixture PATH really has no tmux" "$(PATH="$nt" command -v tmux >/dev/null 2>&1 && echo yes || echo no)" no
  mkws a18b
  once "$W" env PATH="$nt" bash "$WS" lane open --plan "$P2" --launch
  nonzero "lane open --launch with no tmux exits non-zero" "$RC"
  has "with no tmux the launch block is printed" "$ALL" "Launch in"
  has "the launch block carries the handoff prompt" "$ALL" "claim it with"
  L=$(lane_of data-imports)
  check "with no tmux the lane record names no tmux session" "$(jqf "$L/$STATE/sdd/worktree.json" '.tmux // "none"')" none
fi

# ================================================================= A20
if selected A20; then
  mkws a20
  P2="$DOCS/plans/$I.md" P3="$DOCS/plans/$X.md"
  w "$W" lane open --plan "$P2"
  L=$(lane_of data-imports)
  w "$W" list
  check "list exits 0" "$RC" 0
  line=$(grep -F -- "$(nat "$L")" <<<"$OUT" | head -1)
  has "the lane line names the plan" "$line" "$DOCS/plans/$I.md"
  has "a lane with no claim shows its owner state" "$line" "owner none"
  has "a lane without tmux shows - for the tmux name" "$line" "tmux -"
  has "a lane before its first task shows no ledger" "$line" "ledger none"
  lacks "a lane before its first task is not waiting" "$line" "waiting"
  # a live owner and a ledger line
  claim "$L" "$I" s-lane-1
  ledger "$L" "$I" "Task 1: implementer inline (assigned; base 0000000)"
  w "$W" list
  line=$(grep -F -- "$(nat "$L")" <<<"$OUT" | head -1)
  has "a live owner shows" "$line" "owner live"
  has "the ledger's last line shows" "$line" "Task 1: implementer inline"
  check "the ledger's last line shows its age" "$(grep -cE 'Task 1: implementer inline.*\([0-9]+[smhd]\)' <<<"$line")" 1
  lacks "a fresh ledger is not waiting" "$line" "waiting"
  now=$(date +%s)
  once "$W" env WORKSPACE_NOW=$((now + 1700)) bash "$WS" list
  line=$(grep -F -- "$(nat "$L")" <<<"$OUT" | head -1)
  lacks "28 minutes without a ledger change is not waiting" "$line" "waiting"
  once "$W" env WORKSPACE_NOW=$((now + 1900)) bash "$WS" list
  line=$(grep -F -- "$(nat "$L")" <<<"$OUT" | head -1)
  has "32 minutes without a ledger change is waiting" "$line" "waiting"
  has "the ledger's last line still shows" "$line" "Task 1: implementer inline"
  check "its age is about 32 minutes" "$(grep -cE '\((31|32)m\)' <<<"$line")" 1
  # a lane launched in tmux shows its session name
  stub_tmux "$TMP/a20stub"
  once "$W" env PATH="$TMP/a20stub/bin:$PATH" bash "$WS" lane open --plan "$P3" --launch
  L3=$(lane_of data-export)
  w "$W" list
  line=$(grep -F -- "$(nat "$L3")" <<<"$OUT" | head -1)
  has "a launched lane shows its tmux session name" "$line" "tmux $(basename "$L3")"
fi

# ================================================================= A21
if selected A21; then
  mkws a21
  P1="$DOCS/plans/$G.md" SPEC1="$DOCS/specs/data-gates-design.md"
  beat s-a21 0
  # in the primary every one of them is refused, naming the workspace
  refuses() { # refuses <name> <cmd…>: run in the primary; non-zero, names the workspace, changes nothing in git
    local name=$1; shift
    once "$R" "$@"
    nonzero "$name in the primary exits non-zero" "$RC"
    has "$name in the primary names the workspace" "$ALL" "$(nat "$W")"
  }
  refuses "$START_NAME" "${START_CMD[@]}" "$P1" 1
  once "$R" bash "$NS" --kept "$P1"
  check "the primary holds the plan's handoff" "$([ -f "$R/$STATE/handoff/$G.md" ] && echo yes || echo no)" yes
  refuses "handoff claim" env CLAUDE_CODE_SESSION_ID=s-a21 bash "$HO" claim "$STATE/handoff/$G.md"
  check "the refused claim wrote no claim" "$([ -e "$R/$STATE/handoff/claims/$G" ] && echo yes || echo no)" no
  refuses "auto-run start" bash "$AR" --session s-a21 start --spec "$SPEC1" --isolation in-place
  ptext=$(cat "$R/$DP")
  refuses "register set" bash "$REG" set "$DP" 1 doing
  check "the refused register set changed nothing" "$(cat "$R/$DP")" "$ptext"
  # from a lane of the workspace they pass
  w "$W" lane open --plan "$P1"
  L=$(lane_of data-gates)
  once "$L" "${START_CMD[@]}" "$P1" 1
  check "$START_NAME in a lane exits 0" "$RC" 0
  once "$L" env CLAUDE_CODE_SESSION_ID=s-a21 bash "$HO" claim "$STATE/handoff/$G.md"
  check "handoff claim in a lane exits 0" "$RC" 0
  once "$L" bash "$AR" --session s-a21 start --spec "$SPEC1" --isolation in-place
  check "auto-run start in a lane exits 0" "$RC" 0
  once "$L" bash "$REG" set "$DP" 1 doing
  check "register set in a lane exits 0" "$RC" 0
  # the workspace itself may write its programme
  once "$W" bash "$REG" set "$DP" 2 doing
  check "register set in the workspace exits 0" "$RC" 0

  # a roadmap programme: adopt a committed roadmap, then write it from outside
  fx a21b
  mkdir -p "$R/$DOCS/roadmaps"
  printf '# Media product design\n' > "$R/$DOCS/specs/media-product-design.md"
  printf '%s\n' '# media M1' '' '**Source:** roadmap' "**Covers:** $DOCS/specs/media-product-design.md" '' \
    '| # | Item | Assigned | Acceptance | State | Note |' '|---|---|---|---|---|---|' \
    "| 1 | media x epic | $DOCS/specs/media-x-design.md | - | open | - |" > "$R/$DOCS/registers/media-m1.md"
  RM2=$DOCS/roadmaps/media.md
  printf '%s\n' '# Media — roadmap' '' '**Product:** media' "**Spec:** $DOCS/specs/media-product-design.md" '**Non-goals:** none' '' \
    '| M | Name | Exit criteria | Register | State | Note |' '|---|---|---|---|---|---|' \
    "| M1 | Media MVP | every epic resolved | $DOCS/registers/media-m1.md | open | - |" > "$R/$RM2"
  git -C "$R" add -A >/dev/null && git -C "$R" commit -qm "a roadmap"
  once "$R" bash "$WS" create --programme "$RM2"
  W="$FX/proj-media"
  check "the roadmap workspace exists" "$([ -d "$W" ] && echo yes || echo no)" yes
  rtext=$(cat "$R/$RM2")
  once "$R" bash "$RM" add --file "$RM2" "Second" --exit "more" --register "$DOCS/registers/media-x.md"
  nonzero "roadmap add in the primary exits non-zero" "$RC"
  has "roadmap add in the primary names the workspace" "$ALL" "$(nat "$W")"
  once "$R" bash "$RM" close M1 --file "$RM2" --note "audit"
  nonzero "roadmap close in the primary exits non-zero" "$RC"
  has "roadmap close in the primary names the workspace" "$ALL" "$(nat "$W")"
  check "the refused roadmap writes changed nothing" "$(cat "$R/$RM2")" "$rtext"
  once "$W" bash "$RM" add --file "$RM2" "Second" --exit "more" --register "$DOCS/registers/media-x.md"
  check "roadmap add in the workspace exits 0" "$RC" 0
fi

# ================================================================= A22
if selected A22; then
  mkws a22
  P3="$DOCS/plans/$X.md"
  w "$W" lane open --plan "$P3"
  L=$(lane_of data-export)
  section() { awk -v h="## $1" '$0 == h { on = 1; next } /^## / && on { exit } on' <<<"$2"; }
  # in the workspace: its programme and its lanes only
  once "$W" bash "$AUDIT"
  check "repo-audit in the workspace exits 0" "$RC" 0
  regs=$(section "Item registers" "$OUT")
  has "the workspace audit reports the programme register" "$regs" "registers/2026-11-28-data-programme.md"
  has "the workspace audit reports a register covering the programme's specs" "$regs" "registers/data-gates.md"
  lacks "the workspace audit reports no register of another programme" "$regs" "media"
  has "the workspace audit reports its lane" "$(section Workspaces "$OUT")" "$(nat "$L")"
  # in the primary: each workspace, with its rows left out of the counts
  once "$R" bash "$AUDIT"
  check "repo-audit in the primary exits 0" "$RC" 0
  regs=$(section "Item registers" "$OUT")
  has "the primary audit lists the workspace" "$(section Workspaces "$OUT")" "$(nat "$W")"
  lacks "the primary's counts leave out the programme register" "$regs" "data-programme"
  lacks "the primary's counts leave out the registers of the programme's specs" "$regs" "data-gates"
  has "the primary's counts keep a register of another programme" "$regs" "media-x.md"
  # project-status's text names the rule
  ps=$(cat "$PLUGIN_ROOT/skills/project-status/SKILL.md" "$PLUGIN_ROOT"/skills/project-status/references/*.md 2>/dev/null)
  has "project-status reports only the workspace's programme and lanes" "$ps" "report only its programme and its lanes"
  has "project-status takes the workspace's lanes from workspace list" "$ps" "scripts/workspace list"
  has "project-status lists each workspace in the primary" "$ps" "list each workspace"
  has "project-status leaves a workspace's rows out of the counts" "$ps" "leave its rows out of the counts"
fi

# ================================================================= A23
if selected A23; then
  # a roadmap workspace beside an inherited roadmap.md
  mkrmws a23a inherit
  inherited=$(digest "$R/$DOCS/roadmap.md")
  gates_reg=$(digest "$W/$DOCS/registers/data-gates.md")
  check "the roadmap workspace holds its own roadmap" "$([ -f "$W/$RM1" ] && echo yes || echo no)" yes
  # session-start
  jq -n --arg cwd "$W" '{hook_event_name:"SessionStart",session_id:"s-a23",transcript_path:"",cwd:$cwd,source:"startup"}' > "$TMP/a23-start.json"
  ctx=$(cd "$W" && timeout 60 bash "$SSTART" < "$TMP/a23-start.json" 2>/dev/null | jq -r '.hookSpecificOutput.additionalContext // ""' | grep '^Roadmap:' || true)
  has "session-start's roadmap line is the workspace roadmap's" "$ctx" "Media MVP"
  lacks "session-start's roadmap line is not the inherited roadmap's" "$ctx" "Inherited"
  once "$W" bash "$RM" status
  has "roadmap status reads the workspace roadmap" "$OUT" "Media MVP"
  lacks "roadmap status does not read the inherited roadmap" "$OUT" "Inherited"
  once "$W" bash "$NS" --print --project
  has "next-step --project reads the workspace roadmap's milestone" "$OUT" "Media MVP"
  lacks "next-step --project does not read the inherited roadmap" "$OUT" "Inherited"
  has "next-step --project lists the workspace roadmap's epic row" "$OUT" "media-m1.md"
  once "$W" bash "$AUDIT"
  road=$(awk '$0 == "## Roadmap" { on = 1; next } /^## / && on { exit } on' <<<"$OUT")
  has "repo-audit reads the workspace roadmap" "$road" "Media MVP"
  lacks "repo-audit does not read the inherited roadmap" "$road" "Inherited"
  # settle and close take the workspace roadmap by default
  (cd "$W" && bash "$REG" set "$DOCS/registers/media-x.md" 1 done >/dev/null)
  once "$W" bash "$RM" settle --spec "$DOCS/specs/media-x-design.md"
  check "roadmap settle exits 0" "$RC" 0
  has "roadmap settle moves the workspace roadmap's epic row to the owner's check" "$(grep -F 'media x epic' "$W/$DOCS/registers/media-m1.md")" "| verify |"
  (cd "$W" && bash "$REG" set "$DOCS/registers/media-m1.md" 1 done >/dev/null)
  git -C "$W" commit -qam "settled and confirmed"
  # turn-start and turn-end: closing the workspace roadmap's milestone ends the turn on next-step --project
  jq -n --arg cwd "$W" '{hook_event_name:"UserPromptSubmit",session_id:"s-a23t",cwd:$cwd,prompt:"go"}' | (cd "$W" && bash "$TSTART") >/dev/null 2>&1
  sleep 1
  once "$W" bash "$RM" close M1 --note "audit: 1 MET"
  check "roadmap close takes the workspace roadmap by default" "$RC" 0
  has "the workspace roadmap's milestone is closed" "$(grep -F 'Media MVP' "$W/$RM1")" "| closed |"
  check "the inherited roadmap is untouched" "$(digest "$R/$DOCS/roadmap.md")" "$inherited"
  check "the inherited roadmap's register is untouched" "$(digest "$W/$DOCS/registers/data-gates.md")" "$gates_reg"
  stopout=$(jq -n --arg cwd "$W" '{hook_event_name:"Stop",session_id:"s-a23t",cwd:$cwd,transcript_path:"",stop_hook_active:false,last_assistant_message:"M1 closed."}' | (cd "$W" && hook_stop 2>/dev/null))
  check "turn-end holds a turn that closed the workspace roadmap's milestone" "$(jq -r '.decision // "none"' <<<"${stopout:-{\}}" 2>/dev/null)" block
  has "the hold names next-step --project" "$(jq -r '.reason // ""' <<<"${stopout:-{\}}" 2>/dev/null)" "next-step\" --project"

  # a data workspace beside an inherited roadmap.md (the framework fixture)
  fxfw a23b
  (cd "$R" && bash "$REG" set "$DOCS/registers/media-m1.md" 1 done >/dev/null && bash "$REG" set "$DOCS/registers/media-x.md" 1 done >/dev/null)
  git -C "$R" commit -qam "the media milestone is ready to close"
  once "$R" bash "$WS" create --programme "$DP"
  W="$FX/proj-data-programme"
  check "the data workspace exists" "$([ -d "$W" ] && echo yes || echo no)" yes
  road_before=$(digest "$W/$DOCS/roadmap.md"); mreg_before=$(digest "$W/$DOCS/registers/media-m1.md")
  once "$W" bash "$NS" --print --complete "$DOCS/plans/$G.md"
  check "next-step in the data workspace exits 0" "$RC" 0
  lacks "next-step in the data workspace prints no milestone prompt" "$OUT" "closing-a-milestone"
  lacks "next-step in the data workspace does not name the roadmap" "$OUT" "roadmap.md"
  lacks_word "next-step in the data workspace names no milestone" "$OUT" "M1"
  once "$W" bash "$RM" settle --spec "$DOCS/specs/data-gates-design.md"
  check "finishing's settle step exits 0 in the data workspace" "$RC" 0
  check "settle leaves roadmap.md untouched" "$(digest "$W/$DOCS/roadmap.md")" "$road_before"
  check "settle leaves the roadmap's milestone register untouched" "$(digest "$W/$DOCS/registers/media-m1.md")" "$mreg_before"
  once "$W" bash "$RM" status
  nonzero "roadmap status in the data workspace finds no roadmap" "$RC"
  hook=$(jq -n --arg cwd "$W" '{hook_event_name:"SessionStart",session_id:"s-a23b",transcript_path:"",cwd:$cwd,source:"startup"}' | (cd "$W" && bash "$SSTART" 2>/dev/null)); hrc=$?
  check "session-start in the data workspace exits 0 with its context" \
    "$hrc:$([ -n "$(jq -r '.hookSpecificOutput.additionalContext // empty' <<<"$hook" 2>/dev/null)" ] && echo ctx || echo none)" "0:ctx"
  ctx=$(jq -r '.hookSpecificOutput.additionalContext // ""' <<<"$hook" 2>/dev/null | grep '^Roadmap:' || true)
  check "session-start in the data workspace prints no roadmap line" "$ctx" ""
fi

# ================================================================= A26
if selected A26; then
  mkws a26
  # a plan outside any programme, in a repository where another programme has a workspace
  mkspec solo "$R"
  mkplan "$R" 2026-11-29-solo solo
  git -C "$R" add -A >/dev/null && git -C "$R" commit -qm "a solo plan"
  SOLO="$DOCS/plans/2026-11-29-solo.md"
  once "$R" bash "$WS" find --plan "$SOLO"
  check "workspace find --plan for a plan outside any programme exits 3" "$RC" 3
  once "$R" bash "$WS" status
  check "workspace status in the primary exits 3, so no workspace rule applies" "$RC" 3
  once "$R" "${START_CMD[@]}" "$SOLO" 1 --on-default-branch
  check "$START_NAME for the plan in the primary is not refused" "$RC" 0
  once "$R" bash "$WS" find --plan "$DOCS/plans/$G.md"
  check "a plan of the workspace's programme is found" "$RC" 0
  skill=$(cat "$PLUGIN_ROOT/skills/using-git-worktrees/SKILL.md" "$PLUGIN_ROOT"/skills/using-git-worktrees/references/*.md 2>/dev/null)
  has "using-git-worktrees still reads the worktree setting" "$skill" "the \`worktree\` setting decides"
  has "worktree=always still creates the worktree without asking" "$skill" "worktree=always"
  has "worktree=never still works in place" "$skill" "worktree=never"
  has "the workspace rule is gated on workspace status" "$skill" "scripts/workspace status\` exits 0"
fi

# ================================================================= A28
if selected A28; then
  mkws a28
  P1="$DOCS/plans/$G.md"
  git -C "$R" merge -q --ff-only feat/data-programme   # the workspace branch is merged into the base: nothing but the rule keeps it
  wsbranch_exists() { git -C "$R" for-each-ref --format='%(refname:short)' refs/heads/feat/data-programme; }
  # an unrecorded close of the workspace
  once "$R" bash "$PW" close "$W" --branch feat/data-programme --base main --plan "$P1"
  nonzero "closing the workspace with no record exits non-zero" "$RC"
  check "the unrecorded close keeps the workspace checkout" "$([ -d "$W" ] && echo yes || echo no)" yes
  check "the unrecorded close keeps the workspace branch" "$(wsbranch_exists)" feat/data-programme
  check "the unrecorded close keeps workspace.json" "$([ -f "$(wsrec)" ] && echo yes || echo no)" yes
  # a made record in the workspace checkout
  once "$W" bash "$PW" mark --plan "$P1"
  once "$R" bash "$PW" close "$W" --branch feat/data-programme --base main --plan "$P1"
  nonzero "closing the workspace as a made worktree exits non-zero" "$RC"
  check "the made close keeps the workspace checkout" "$([ -d "$W" ] && echo yes || echo no)" yes
  check "the made close keeps the workspace branch" "$(wsbranch_exists)" feat/data-programme
  once "$R" bash "$PW" close "$W" --branch plan/other --base main --plan "$P1"
  nonzero "a made close naming another branch still leaves the workspace in place" "$RC"
  check "the made close of another branch keeps the workspace checkout" "$([ -d "$W" ] && echo yes || echo no)" yes
  rm -f "$W/$STATE/sdd/worktree.json"
  # a borrowed record: the plan closes as today, the workspace branch never
  once "$W" bash "$PW" cut plan/data-gates --plan "$P1"
  once "$W" bash "$PW" close "$W" --branch feat/data-programme --base main --plan "$P1"
  nonzero "--branch <workspace branch> with a borrowed record exits non-zero" "$RC"
  check "--branch <workspace branch> keeps the workspace branch" "$(wsbranch_exists)" feat/data-programme
  check "--branch <workspace branch> keeps the workspace checkout" "$([ -d "$W" ] && echo yes || echo no)" yes
  once "$W" bash "$PW" close "$W" --branch plan/data-gates --base feat/data-programme --plan "$P1"
  check "a borrowed plan record closes as today" "$RC" 0
  check "the borrowed close returns the checkout to the workspace branch" "$(git -C "$W" branch --show-current)" feat/data-programme
  check "the borrowed close deletes the plan branch" "$(git -C "$R" for-each-ref refs/heads/plan/data-gates | wc -l | tr -d ' ')" 0
  check "the borrowed close keeps workspace.json" "$([ -f "$(wsrec)" ] && echo yes || echo no)" yes
  # --discard names no way round the rule
  once "$R" bash "$PW" close "$W" --branch feat/data-programme --base main --discard
  nonzero "--discard of the workspace branch exits non-zero" "$RC"
  check "--discard keeps the workspace checkout" "$([ -d "$W" ] && echo yes || echo no)" yes
  check "--discard keeps the workspace branch" "$(wsbranch_exists)" feat/data-programme
fi

# ================================================================= A27
if selected A27; then
  check "$PLUGIN has its own scripts/workspace, a regular file" "$([ -f "$WS" ] && [ ! -L "$WS" ] && echo yes || echo no)" yes
  usage_text=$(cd "$TMP" && bash "$WS" 2>&1 || true)
  for op in create status find list sync "lane open" check-finish remove; do
    has "$PLUGIN's workspace lists $op" "$usage_text" "$op"
  done
  check "$PLUGIN has its own workspace suite" "$([ -f "$HERE/workspace.test.sh" ] && echo yes || echo no)" yes
  mkws a27
  w "$W" status
  check "$PLUGIN's workspace status runs in its own workspace" "$RC" 0
  check "$PLUGIN's record lives in its own state directory" "$([ -f "$W/$STATE/sdd/workspace.json" ] && echo yes || echo no)" yes
fi

# ================================================================= A29
if selected A29; then
  mkws a29
  P2="$DOCS/plans/$I.md"
  cm "$W" ws.txt advance "the workspace moves on"
  w "$W" lane open --plan "$P2"
  L=$(lane_of data-imports)
  cm "$L" lane.txt "lane work" "the lane's work"
  ledger "$L" "$I"
  # the workspace is busy: another plan has an unfinished ledger there
  ledger "$W" "$G"
  w "$W" merge --plan "$P2"
  check "finishing a lane while the workspace is busy is refused with exit 6" "$RC" 6
  has "the refusal names the busy plan" "$ALL" "data-gates"
  check "the lane branch is kept" "$(git -C "$R" for-each-ref --format='%(refname:short)' refs/heads/feat/data-programme--data-imports)" feat/data-programme--data-imports
  check "the lane worktree is kept" "$([ -d "$L" ] && echo yes || echo no)" yes
  check "nothing was merged into the workspace" "$([ -e "$W/lane.txt" ] && echo yes || echo no)" no
  once "$L" bash "$FC" set merge --plan "$P2"
  once "$L" bash "$FC" answer merge --blocked workspace-busy "the workspace is busy" --plan "$P2"
  check "finishing records the blocked case workspace-busy" "$RC" 0
  once "$L" bash "$FC" next --plan "$P2"
  has "the kept lane resumes as blocked workspace-busy" "$OUT" "blocked workspace-busy"
  # the workspace is idle again; the lane's own session is still live
  rm -rf "$W/$STATE/sdd/$G"
  claim "$L" "$I" s-lane-live
  once "$W" bash "$NS" --print --complete "$DOCS/plans/$G.md"
  check "next-step --complete in the idle workspace exits 0" "$RC" 0
  has "it routes the lane's merge" "$OUT" "$P2"
  has "it names the kept case" "$OUT" "workspace-busy"
  has "it names the finishing skill" "$OUT" "$PLUGIN:finishing-a-development-branch"
  lacks "it routes the merge ahead of every open row: no plan is continued" "$OUT" "Continue \`$DOCS/plans/"
  has "it launches in the workspace" "$OUT" "Launch in \`$(nat "$W")\`"
  # the next finishing merges it
  w "$W" merge --plan "$P2"
  check "the next finishing merges the lane" "$RC" 0
  check "the lane's work is on the workspace branch" "$(cat "$W/lane.txt" 2>/dev/null)" "lane work"

  # a register conflict at that merge
  mkws a29b
  w "$W" lane open --plan "$P2"
  L=$(lane_of data-imports)
  (cd "$L" && bash "$REG" set "$DP" 2 doing --note "from the lane" >/dev/null) && git -C "$L" commit -qam "the lane edits row 2"
  (cd "$W" && bash "$REG" set "$DP" 2 doing --note "from the workspace" >/dev/null) && git -C "$W" commit -qam "the workspace edits row 2"
  wh=$(git -C "$W" rev-parse HEAD); lh=$(git -C "$L" rev-parse HEAD)
  w "$W" merge --plan "$P2"
  check "a register conflict at the merge exits 4" "$RC" 4
  has "the conflict names the register's path" "$ALL" "registers/2026-11-28-data-programme.md"
  check "the workspace branch is unchanged" "$(git -C "$W" rev-parse HEAD)" "$wh"
  check "the lane branch is unchanged" "$(git -C "$L" rev-parse HEAD)" "$lh"
  check "the merge was aborted" "$([ -e "$(git -C "$W" rev-parse --git-dir)/MERGE_HEAD" ] && echo yes || echo no)" no
  check "the workspace tree is clean" "$(git -C "$W" status --porcelain | wc -l | tr -d ' ')" 0
fi

# ================================================================= A30
if selected A30; then
  mkws a30
  P1="$DOCS/plans/$G.md" SPEC1="$DOCS/specs/data-gates-design.md"
  w "$W" lane open --plan "$P1"
  L=$(lane_of data-gates)
  beat s-a30 0
  once "$L" bash "$AR" --session s-a30 start --spec "$SPEC1" --isolation in-place
  check "auto-run start in a lane exits 0" "$RC" 0
  runfile=$(ls -t "$R/$STATE/sdd/auto-run/"*.json 2>/dev/null | head -1)
  check "the run records the workspace branch as base" "$(jqf "${runfile:-/dev/null}" .base)" feat/data-programme
  once "$L" bash "$NS" --complete "$P1"
  check "next-step --complete in the lane exits 0" "$RC" 0
  has "the block launches in the workspace" "$OUT" "Launch in \`$(nat "$W")\`"
  lacks "the block does not launch in the primary" "$OUT" "Launch in \`$R\`"
  check "the handoff is written in the workspace" "$([ -f "$W/$STATE/handoff/$G.md" ] && echo yes || echo no)" yes
  check "no handoff is written in the primary" "$([ -f "$R/$STATE/handoff/$G.md" ] && echo yes || echo no)" no
fi

# ================================================================= A31
if selected A31; then
  mkws a31
  P1="$DOCS/plans/$G.md" P2="$DOCS/plans/$I.md"
  w "$W" lane open --plan "$P1"
  LG=$(lane_of data-gates)
  # the workspace is busy: another plan has an unfinished ledger there
  ledger "$W" "$X"
  once "$LG" bash "$NS" --print --complete "$P1"
  check "next-step in the lane exits 0 with the workspace busy" "$RC" 0
  has "a busy workspace routes the next plan to workspace lane open" "$OUT" "workspace lane open --plan $P2"
  lacks "a busy workspace is not told to continue the plan in it" "$OUT" "Continue \`$P2\`"
  lacks "the primary is never the launch folder" "$OUT" "Launch in \`$R\`"
  # the workspace is idle
  rm -rf "$W/$STATE/sdd/$X"
  once "$LG" bash "$NS" --print --complete "$P1"
  has "an idle workspace routes the next plan into it" "$OUT" "Continue \`$P2\`"
  has "an idle workspace is the launch folder" "$OUT" "Launch in \`$(nat "$W")\`"
  lacks "an idle workspace needs no lane" "$OUT" "workspace lane open"
  lacks "the primary is never the launch folder when idle" "$OUT" "Launch in \`$R\`"
fi

# ================================================================= A32
if selected A32; then
  mkws a32
  beat s-fl-1 0; beat s-fl-2 0
  w "$W" lane open --plan "$DOCS/plans/$I.md"
  L=$(lane_of data-imports)
  once "$W" bash "$FL" --session s-fl-1 take --checkout "$W"
  check "a take from the workspace exits 0" "$RC" 0
  once "$W" bash "$FL" --session s-fl-1 status
  has "the lock is held by the first finishing's session" "$OUT" "held"
  for where in "$R" "$L"; do
    once "$where" bash "$FL" --session s-fl-2 take
    check "a second take from $(basename "$where") is refused with exit 4" "$RC" 4
  done
  once "$R" bash "$FL" --session s-fl-2 take --checkout "$R"
  check "a second take naming the primary is refused" "$RC" 4
  once "$W" bash "$FL" --session s-fl-1 release
  once "$W" bash "$FL" --session s-fl-1 status
  has "the holder releases the lock" "$OUT" "free"
  once "$R" bash "$FL" --session s-fl-2 take
  check "after the release another checkout may take" "$RC" 0
  once "$R" bash "$FL" --session s-fl-2 release

  # the tree rules are read in the named checkout: a live auto run whose workspace is the primary
  # bars a take in the primary, not one in the workspace
  mkws a32b
  mkspec solo "$R"; mkplan "$R" 2026-11-29-solo solo
  git -C "$R" add -A >/dev/null && git -C "$R" commit -qm "a solo plan"
  beat s-run-32 0; beat s-fl-3 0
  once "$R" bash "$AR" --session s-run-32 start --spec "$DOCS/specs/solo-design.md" --isolation in-place
  check "an auto run starts in the primary" "$RC" 0
  once "$R" bash "$FL" --session s-fl-3 take
  check "a take in the primary is refused by the run whose workspace it is" "$RC" 4
  once "$W" bash "$FL" --session s-fl-3 take --checkout "$W"
  check "a take naming the workspace is not refused by that run" "$RC" 0
  once "$W" bash "$FL" --session s-fl-3 release
fi

# ================================================================= A33
if selected A33; then
  # a repository with no commit
  FX="$TMP/a33a"; R="$FX/proj"
  mkdir -p "$FX"; git init -q -b main "$R"
  once "$R" bash "$WS" create --new media --kind roadmap
  check "create --new in a repository with no commit exits 0" "$RC" 0
  check "main now holds one commit" "$(git -C "$R" rev-list --count main 2>/dev/null)" 1
  check "the initial commit holds the completed.md merge=union line" "$(git -C "$R" show main:.gitattributes 2>/dev/null)" "$DOCS/plans/completed.md merge=union"
  check "the workspace was created" "$([ -d "$FX/proj-media" ] && echo yes || echo no)" yes
  check "the workspace is on feat/media" "$(git -C "$FX/proj-media" branch --show-current 2>/dev/null)" feat/media
  check "the workspace record names the feature base main" "$(jqf "$FX/proj-media/$STATE/sdd/workspace.json" .featureBase)" main
  # a primary holding a legacy roadmap.md does not turn a new product away
  fx a33b
  printf '%s\n' '# Legacy — roadmap' '' '**Product:** legacy' "**Spec:** $DOCS/specs/data-gates-design.md" '**Non-goals:** none' '' \
    '| M | Name | Exit criteria | Register | State | Note |' '|---|---|---|---|---|---|' \
    "| M1 | Legacy MVP | every epic resolved | $DOCS/registers/data-gates.md | open | - |" > "$R/$DOCS/roadmap.md"
  git -C "$R" add -A >/dev/null && git -C "$R" commit -qm "a legacy roadmap"
  once "$R" bash "$WS" create --new newproduct --kind roadmap
  check "a new product's workspace is created beside a legacy roadmap.md" "$RC" 0
  check "the new product has its own workspace" "$([ -d "$FX/proj-newproduct" ] && echo yes || echo no)" yes
  check "the legacy roadmap.md is untouched" "$(git -C "$R" status --porcelain | wc -l | tr -d ' ')" 0
  pap=$(cat "$PLUGIN_ROOT/skills/planning-a-product/SKILL.md" "$PLUGIN_ROOT"/skills/planning-a-product/references/*.md 2>/dev/null)
  has "planning-a-product turns a product away only inside a workspace that has a programme" "$pap" "A feature workspace that already has a programme does not come here"
  has "planning-a-product accepts a repository with a legacy roadmap.md" "$pap" "A repository with a legacy \`<docs>/roadmap.md\` still can"
fi

echo
printf '%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
