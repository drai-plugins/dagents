#!/usr/bin/env bash
# Acceptance for the feature workspace: a programme owns one linked worktree
# for its whole life, and completion handoffs stay inside their programme.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../plugins/dagents/scripts"
# shellcheck source=fixtures/workspace.sh
. "$HERE/fixtures/workspace.sh"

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
  if ! grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       unexpected: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
cd "$TMP" || exit 1
export GIT_CONFIG_NOSYSTEM=1 TZ=UTC
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com

unset CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR DAGENTS_JQ

WSS="$SCRIPTS/workspace" PW="$SCRIPTS/plan-worktree" NS="$SCRIPTS/next-step" FC="$SCRIPTS/finish-choice" FL="$SCRIPTS/finish-lock"
SID=s-fw-00000001
ws_beat "$SID" 0
DATA=docs/dagents/registers/2026-11-28-data-programme.md
AOT=docs/dagents/specs/aot-matrix-design.md GATES=docs/dagents/specs/data-gates-design.md
IMPORTS=docs/dagents/specs/data-imports-design.md EXPORTS=docs/dagents/specs/data-exports-design.md
PG=docs/dagents/plans/2026-11-29-data-gates.md PI=docs/dagents/plans/2026-11-29-data-imports.md
PE=docs/dagents/plans/2026-11-29-data-exports.md
WB=feat/data-programme
# A checkout a failed step never made names a path under $TMP that does not
# exist: an empty one sends `git -C ""` to the caller's repository and
# "$X/file" to the filesystem root.
top() { git -C "$1" rev-parse --show-toplevel 2>/dev/null | tr -d '\r' | grep . || printf '%s/missing\n' "$TMP"; }
# run_in DIR CMD… — CMD in DIR with stderr in $TMP/err.
run_in() { local dir=$1; shift; (cd "$dir" && "$@" 2>"$TMP/err"); }
commit_file() { printf '%s\n' "$2" > "$1/$2.txt" && git -C "$1" add "$2.txt" && git -C "$1" commit -q -m "$2"; }
lock_free() { (cd "$R" && bash "$FL" status 2>&1); }

# fw_reg NAME COVERS ROW… — a register; rows "id|item|assigned|state".
fw_reg() {
  local name=$1 covers=$2 row id item assigned state; shift 2
  { printf '# %s — item register\n\n**Source:** test\n**Covers:** %s\n\n' "$name" "$covers"
    printf '| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n'
    for row in "$@"; do
      IFS='|' read -r id item assigned state <<<"$row"
      printf '| %s | %s | %s | - | %s | - |\n' "$id" "$item" "$assigned" "$state"
    done
  } > "$D/registers/$name.md"
}
fw_plan() { printf '# %s\n\n**Spec:** %s\n**Execution:** inline — `claude --model sonnet --effort high` — small\n\n### Task 1: One\n\nBody.\n' "$1" "$2" > "$D/plans/$1.md"; }

# framework_fixture DIR — the framework scenario in $R: the roadmap's M1 on
# media-m1.md with an unfinished media plan, and the data epic register whose
# gates plan is complete and whose imports and exports epics are open.
framework_fixture() {
  R="$TMP/$1" D="$TMP/$1/docs/dagents"
  git init -q -b main "$R"
  git -C "$R" config user.name t && git -C "$R" config user.email t@example.com
  mkdir -p "$D/plans" "$D/specs" "$D/registers"
  printf '.dagents/\n' > "$R/.gitignore"
  printf 'docs/dagents/plans/completed.md merge=union\n' > "$R/.gitattributes"
  : > "$R/$AOT"; : > "$R/$GATES"; : > "$R/$IMPORTS"; : > "$R/$EXPORTS"; : > "$D/specs/shop.md"
  { printf '# Shop — roadmap\n\n**Product:** a shop\n**Spec:** docs/dagents/specs/shop.md\n\n'
    printf '| M | Name | Exit criteria | Register | State | Note |\n|---|---|---|---|---|---|\n'
    printf '| M1 | MVP | every epic resolved | docs/dagents/registers/media-m1.md | open | - |\n'
  } > "$D/roadmap.md"
  fw_reg media-m1 docs/dagents/specs/shop.md "1|aot matrix|$AOT|open"
  fw_reg aot "$AOT" "1|a matrix row|-|open"
  fw_reg 2026-11-28-data-programme - "8|data gates|$PG|doing" "9|data imports|$IMPORTS|open" "10|data exports|$EXPORTS|open"
  fw_reg data-gates "$GATES" "1|a gate|-|done"
  fw_plan 2026-11-29-data-gates "$GATES"; fw_plan 2026-11-29-aot-matrix "$AOT"
  fw_plan 2026-11-29-data-imports "$IMPORTS"; fw_plan 2026-11-29-data-exports "$EXPORTS"
  printf '# Completed plans\n\n- 2026-10-01 — `%s` — merged\n' "$PG" > "$D/plans/completed.md"
  git -C "$R" add -A && git -C "$R" commit -q -m fixture
  ws_ledger "$R" docs/dagents/plans/2026-11-29-aot-matrix.md
}
# fw_create — the data workspace W of $R, from the primary.
fw_create() {
  run_in "$R" bash "$WSS" --session "$SID" create --programme "$DATA" >/dev/null
  W=$(ws_native "$(top "$R-data-programme")")
}
# fw_lane — the lane L of plan PE, opened without --launch, with one commit.
fw_lane() {
  L=$(run_in "$W" bash "$WSS" --session "$SID" lane open --plan "$PE" | sed -n 's/^lane //p')
  # An empty L would put the lane's state files under / .
  [ -n "$L" ] || { echo "fixture: lane open printed no lane" >&2; L="$TMP/missing"; }
  commit_file "$L" exports
}

# --- the data programme: completion, then a workspace ---
framework_fixture fw
OUT=$(run_in "$R" timeout 60 bash "$NS" --complete "$PG")
NEXT=$(grep '^\*\*Next:\*\*' <<<"$OUT")
check "the data completion lists no roadmap row" \
  "$(grep -c '#9 data imports' <<<"$NEXT"):$(grep -c 'media-m1\|aot' <<<"$OUT")" "1:0"

fw_create
commit_file "$R" main-moves
H=$(git -C "$R" rev-parse main)
git -C "$W" rev-parse HEAD > "$TMP/start"
run_in "$W" bash "$PW" cut plan/data-imports "$(cat "$TMP/start")" --plan "$PI" >/dev/null
commit_file "$W" imports
out=$(run_in "$W" bash "$WSS" --session "$SID" merge --plan "$PI"); r1=$?
run_in "$W" bash "$PW" close . --branch plan/data-imports --base "$WB" --plan "$PI" >/dev/null; r2=$?
run_in "$W" timeout 60 bash "$NS" --complete "$PI" >/dev/null; r3=$?
run_in "$W" bash "$FL" --session "$SID" release >/dev/null; r4=$?
check "a workspace's finishes never touch the feature base — the plan cut in place" \
  "$r1:$r2:$r3:$r4:$(git -C "$W" branch --show-current):$(git -C "$R" show-ref -q --verify refs/heads/plan/data-imports && echo kept || echo deleted)" \
  "0:0:0:0:$WB:deleted"

fw_lane
mkdir -p "$L/.dagents/sdd/other" "$L/.dagents/sdd/2026-11-29-data-exports"
printf 'x\n' > "$L/.dagents/sdd/other/x"
printf '{}\n' > "$L/.dagents/sdd/2026-11-29-data-exports/review.json"
lane_tip=$(git -C "$R" rev-parse "$WB--data-exports")
out=$(run_in "$W" bash "$WSS" --session "$SID" merge --plan "$PE"); r1=$?
run_in "$W" bash "$PW" close "$L" --branch "$WB--data-exports" --base "$WB" --plan "$PE" >/dev/null; r2=$?
run_in "$W" bash "$FL" --session "$SID" release >/dev/null; r3=$?
check "a workspace's finishes never touch the feature base — the lane" \
  "$r1:$r2:$r3:$(git -C "$W" merge-base --is-ancestor "$lane_tip" "$WB" 2>/dev/null && echo merged || echo not-merged):$(git -C "$W" log --format=%s "$WB" | grep -c '^exports$')" "0:0:0:merged:1"
check "a workspace's finishes never touch the feature base — main is untouched" \
  "$(git -C "$R" rev-parse main):$(git -C "$R" merge-base --is-ancestor "$H" "$WB" && echo contains || echo lacks)" "$H:lacks"
PARKED="$R/.dagents/removed-worktrees/$(basename "$L")"
check "a lane finished into an idle workspace is removed and parked" \
  "$([ -e "$L" ] && echo lane || echo gone):$(git -C "$R" show-ref -q --verify "refs/heads/$WB--data-exports" && echo kept || echo deleted):$([ -f "$PARKED/sdd/other/x" ] && echo parked):$([ -e "$PARKED/sdd/2026-11-29-data-exports" ] && echo parked-record || echo record-kept)" \
  "gone:deleted:parked:record-kept"
out=$(run_in "$W" bash "$WSS" --session "$SID" sync); r1=$?
check "a workspace's finishes never touch the feature base — sync brings main in" \
  "$r1:$(git -C "$R" merge-base --is-ancestor "$H" "$WB" && echo contains || echo lacks):$(git -C "$R" rev-parse main):$(lock_free)" \
  "0:contains:$H:finish-lock: free"

# --- a lane kept workspace-busy ---
framework_fixture f2
fw_create
fw_lane
ws_ledger "$W" "$PI"
out=$(run_in "$L" bash "$FC" next --plan "$PE" | head -n 2)
check "a lane kept workspace-busy merges at the next idle finishing — next in the lane" "$out" "merge
base $WB"
lane_head=$(git -C "$R" rev-parse "$WB--data-exports") ws_head=$(git -C "$R" rev-parse "$WB")
run_in "$W" bash "$WSS" --session "$SID" merge --plan "$PE" >/dev/null; r1=$?
msg=$(cat "$TMP/err")
check "a lane kept workspace-busy merges at the next idle finishing — busy" \
  "$r1:$msg:$(git -C "$R" rev-parse "$WB"):$(lock_free)" "6:workspace: $W is busy: plan $PI has an unfinished ledger:$ws_head:finish-lock: free"
run_in "$L" bash "$FC" answer keep --blocked workspace-busy "$msg" --plan "$PE" >/dev/null; r1=$?
check "a lane kept workspace-busy merges at the next idle finishing — recorded" \
  "$r1:$(run_in "$L" bash "$FC" next --plan "$PE" | grep -c '^blocked workspace-busy ')" "0:1"
rm -rf "$W/.dagents/sdd/2026-11-29-data-imports"
OUT=$(run_in "$W" timeout 60 bash "$NS" --print --project)
has "a lane kept workspace-busy merges at the next idle finishing — routed first" \
  "$(grep '^\*\*Next:\*\*' <<<"$OUT")" "Merge the lane of \`$PE\` (kept workspace-busy) into $WB with dagents:finishing-a-development-branch."
# At an auto run's own finish its run is still active: the finished plan's run
# does not keep the workspace busy.
mkdir -p "$R/.dagents/sdd/auto-run"
jq -n --arg ws "$W" --arg plan "$PI" --arg sid "$SID" '{runId: "r-fin", active: true, session: $sid, isolation: "in-place",
  startCheckout: $ws, workspace: $ws, plan: $plan, phase: "final"}' > "$R/.dagents/sdd/auto-run/r-fin.json"
printf -- '- 2026-11-30 — `%s` — merged\n' "$PI" >> "$W/docs/dagents/plans/completed.md"
OUT=$(run_in "$W" timeout 60 bash "$NS" --print --complete "$PI")
has "a lane kept workspace-busy merges at the next idle finishing — routed first at an auto run's own finish" \
  "$(grep '^\*\*Next:\*\*' <<<"$OUT")" "Merge the lane of \`$PE\` (kept workspace-busy) into $WB with dagents:finishing-a-development-branch."
rm -f "$R/.dagents/sdd/auto-run/r-fin.json"
git -C "$W" checkout -q -- docs/dagents/plans/completed.md
run_in "$W" bash "$WSS" --session "$SID" merge --plan "$PE" >/dev/null; r1=$?
run_in "$W" bash "$FL" --session "$SID" release >/dev/null; r2=$?
check "a lane kept workspace-busy merges at the next idle finishing — merged" \
  "$r1:$r2:$(git -C "$R" merge-base --is-ancestor "$lane_head" "$WB" && echo merged):$(lock_free)" "0:0:merged:finish-lock: free"

framework_fixture f3
fw_create
fw_lane
sed -i 's/| 10 | data exports | \(.*\) | open | - |/| 10 | data exports | \1 | open | lane |/' "$L/$DATA" && git -C "$L" commit -q -am 'lane edit'
sed -i 's/| 10 | data exports | \(.*\) | open | - |/| 10 | data exports | \1 | open | workspace |/' "$W/$DATA" && git -C "$W" commit -q -am 'workspace edit'
lane_head=$(git -C "$R" rev-parse "$WB--data-exports") ws_head=$(git -C "$R" rev-parse "$WB")
run_in "$W" bash "$WSS" --session "$SID" merge --plan "$PE" >/dev/null; r1=$?
check "a lane kept workspace-busy merges at the next idle finishing — a conflict" \
  "$r1:$(cat "$TMP/err"):$(git -C "$R" rev-parse "$WB--data-exports"):$(git -C "$R" rev-parse "$WB"):$(git -C "$W" rev-parse -q --verify MERGE_HEAD || echo none):$(lock_free)" \
  "4:workspace: merging $WB--data-exports into $WB conflicts in:
$DATA:$lane_head:$ws_head:none:finish-lock: free"

# --- final review: the primary's audit, scope and guards ---
framework_fixture f9
out=$(run_in "$R" bash "$SCRIPTS/repo-audit")
has "repo-audit: with no workspace the primary lists a register outside the current milestone" "$out" "registers/2026-11-28-data-programme.md\` —"
fw_create
out=$(run_in "$R" bash "$SCRIPTS/repo-audit")
check "repo-audit: in the primary a register a workspace owns is left out, the others stay" \
  "$(grep -c 'registers/2026-11-28-data-programme.md` —' <<<"$out"):$(grep -c 'registers/media-m1.md` —' <<<"$out")" "0:1"
mkdir -p "$R/.dagents/handoff"
printf '# Handoff\n<!-- next-step: kind=draft key=imports-draft session=- done=0 closed=0 subject=%s at=1 -->\n' "$IMPORTS" > "$R/.dagents/handoff/imports-draft.md"
run_in "$R" env CLAUDE_CODE_SESSION_ID=s-claim-000009 bash "$SCRIPTS/handoff" claim "$R/.dagents/handoff/imports-draft.md" >/dev/null; rc=$?
check "handoff claim: a draft whose spec a workspace owns is refused in the primary" \
  "$rc:$(grep -c 'belongs to the programme of workspace' "$TMP/err"):$([ -e "$R/.dagents/handoff/claims/imports-draft" ] && echo claim || echo none)" "4:1:none"
run_in "$R" bash "$WSS" --session "$SID" create --new media --kind roadmap >/dev/null
MWS=$(ws_native "$(top "$R-media")")
mkdir -p "$MWS/docs/dagents/roadmaps"
{ printf '# Media — roadmap\n\n**Product:** media\n**Spec:** docs/dagents/specs/shop.md\n\n'
  printf '| M | Name | Exit criteria | Register | State | Note |\n|---|---|---|---|---|---|\n'
  printf '| M1 | MVP | every epic resolved | docs/dagents/registers/media-m1.md | open | - |\n'
} > "$MWS/docs/dagents/roadmaps/media.md"
git -C "$MWS" add docs/dagents/roadmaps/media.md && git -C "$MWS" commit -q -m 'media roadmap'
scope=$(cd "$R" && . "$SCRIPTS/lib/plan.sh" && . "$SCRIPTS/lib/roadmap.sh" && programme_scope "$R")
check "programme scope: a register the workspace's roadmap names on its own branch is left out of the primary's" \
  "$(grep -c 'registers/media-m1.md$' <<<"$scope")" "0"
cp "$MWS/docs/dagents/roadmaps/media.md" "$TMP/media-before.md"
run_in "$R" bash "$SCRIPTS/roadmap" settle --file "$MWS/docs/dagents/roadmaps/media.md" --spec "$AOT" >/dev/null; rc=$?
check "roadmap settle: refused in the primary for a workspace's roadmap, the file unchanged" \
  "$rc:$(cmp -s "$TMP/media-before.md" "$MWS/docs/dagents/roadmaps/media.md" && echo same || echo changed)" "4:same"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
