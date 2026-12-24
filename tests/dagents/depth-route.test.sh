#!/usr/bin/env bash
# depth-route is the review-depth rule as code: seven trigger ids give the spec
# checkpoint, and a plan's spec depth and task risk scores give the plan
# checkpoint. Each case below pins one row of that rule.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"
ROUTE="$P/scripts/depth-route"
FIX="$HERE/fixtures/depth-route"
. "$P/scripts/lib/plan.sh"
. "$P/scripts/lib/depth.sh"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
absent() { # absent <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected: [%s] in [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
# Every case reads this home, never the developer's ~/.dagents.
export HOME="$TMP/home"
mkdir -p "$HOME"

REPO="$TMP/repo"
git init -q -b work "$REPO"
mkdir -p "$REPO/docs/dagents/specs" "$REPO/docs/dagents/plans"
cp "$FIX"/spec-*.md "$REPO/docs/dagents/specs/"

route() { (cd "$REPO" && bash "$ROUTE" "$@" 2>&1); }

# mkplan NAME SPEC EXTRA RISK... — docs/dagents/plans/NAME.md with one task per
# RISK. SPEC is a spec fixture's basename ("" for no Spec line), EXTRA a header
# line ("" for none). A RISK of "-" writes a task with no Evaluation line, "?" an
# Evaluation line that does not parse, and "3t8" risk 3 with a total of 8.
mkplan() {
  local name=$1 spec=$2 extra=$3 n=0 r total
  shift 3
  {
    sed 's/^|//' <<'HEAD'
|# Depth Fixture Plan
|
|**Goal:** Fixture.
|
HEAD
    [ -z "$spec" ] || printf '**Spec:** docs/dagents/specs/%s.md\n\n' "$spec"
    [ -z "$extra" ] || printf '%s\n\n' "$extra"
    printf '## Task index\n\n'
    for r in "$@"; do
      n=$((n + 1))
      printf '### Task %d: fixture task\n\n' "$n"
      case $r in
        -) ;;
        '?') printf '**Evaluation:** files one, spec none\n\n' ;;
        *t*) total=${r#*t}; printf '**Evaluation:** files 1 - spec 1 - coupling 1 - risk %s = %s\n\n' "${r%%t*}" "$total" ;;
        *) printf '**Evaluation:** files 0 - spec 0 - coupling 0 - risk %s = %s\n\n' "$r" "$r" ;;
      esac
    done
  } > "$REPO/docs/dagents/plans/$name.md"
}
plan_line() { route "docs/dagents/plans/$1.md"; }

# --- the library functions ---
check "depth_rank light" "$(depth_rank light)" "0"
check "depth_rank standard" "$(depth_rank standard)" "1"
check "depth_rank full" "$(depth_rank full)" "2"
out=$(depth_rank medium); st=$?
check "depth_rank of another word prints nothing" "$out" ""
check "depth_rank of another word exits 1" "$st" "1"
check "depth_name 0" "$(depth_name 0)" "light"
check "depth_name 1" "$(depth_name 1)" "standard"
check "depth_name 2" "$(depth_name 2)" "full"
out=$(depth_name 3); st=$?
check "depth_name 3 prints nothing, exits 1" "$out:$st" ":1"
check "the seven trigger ids" "${DEPTH_TRIGGERS[*]}" "new-subsystem interface unenumerable approach risk intricate asked"
. "$P/scripts/lib/depth.sh"
check "sourcing the lib twice is harmless" "$?" "0"
check "depth_spec_file reads the first word" "$(depth_spec_file "$FIX/spec-standard.md")" "standard"
check "depth_spec_file of a missing file" "$(depth_spec_file "$TMP/none.md")" "none"
check "depth_spec_file of an unknown word" "$(depth_spec_file "$FIX/spec-bad-word.md")" "none"
check "depth_spec_file with no Depth line" "$(depth_spec_file "$FIX/spec-no-depth.md")" "none"
printf '# Fixture\n\n```\n**Depth:** full — quoted\n```\n\n**Depth:** light — real\n' > "$TMP/fenced-spec.md"
check "depth_spec_file ignores a Depth line inside a fenced block" "$(depth_spec_file "$TMP/fenced-spec.md")" "light"
printf '# Fixture\n\n## Design\n\n**Depth:** light — quoted in the body\n' > "$TMP/body-spec.md"
check "depth_spec_file ignores a Depth line below the first section heading" "$(depth_spec_file "$TMP/body-spec.md")" "none"
sed 's/$/\r/' "$FIX/spec-full.md" > "$TMP/crlf-spec.md"
check "depth_spec_file tolerates CRLF" "$(depth_spec_file "$TMP/crlf-spec.md")" "full"

# --- the spec checkpoint ---
check "risk alone is full" "$(route --spec-triggers risk)" "depth=full reason=risk"
check "new-subsystem alone is full" "$(route --spec-triggers new-subsystem)" "depth=full reason=new-subsystem"
check "risk outranks interface" "$(route --spec-triggers interface,risk)" "depth=full reason=risk"
check "both full triggers are named in a fixed order" "$(route --spec-triggers new-subsystem,asked,risk)" "depth=full reason=risk,new-subsystem"
check "interface alone is standard" "$(route --spec-triggers interface)" "depth=standard reason=interface"
check "interface with light triggers is standard" "$(route --spec-triggers unenumerable,interface,approach)" "depth=standard reason=interface"
check "light triggers are all named in the order given" "$(route --spec-triggers intricate,approach)" "depth=light reason=intricate,approach"
for id in unenumerable approach intricate asked; do
  check "$id alone is light" "$(route --spec-triggers $id)" "depth=light reason=$id"
done

# --- the spec checkpoint refuses what it cannot route ---
for bad in "" "," "bogus" "risk,bogus" "Risk"; do
  out=$(route --spec-triggers "$bad"); st=$?
  check "list [$bad] exits 2" "$st" "2"
  absent "list [$bad] prints no depth line" "$out" "depth="
done
check "an empty list says why" "$(route --spec-triggers "")" "depth-route: no trigger given"
check "an unknown id is named" "$(route --spec-triggers interface,bogus)" "depth-route: unknown trigger: bogus"
out=$(route); st=$?
check "no argument exits 2" "$st" "2"
out=$(route --bogus); st=$?
check "an unknown option exits 2" "$st:$out" "2:depth-route: unknown option: --bogus"
out=$(route --spec-triggers); st=$?
check "--spec-triggers without a list exits 2" "$st" "2"
out=$(route docs/dagents/plans/missing.md); st=$?
check "a missing plan exits 2" "$st" "2"
check "a missing plan is named" "${out%%:*}:$(grep -c 'no such plan file' <<<"$out")" "depth-route:1"

# --- the plan checkpoint ---
mkplan l-low spec-light "" 0 1
check "light spec, risks 0 and 1: light" "$(plan_line l-low)" "depth=light spec=light tasks=light reason=spec,task-risk:2"
mkplan l-two spec-light "" 0 2 1
check "light spec, highest risk 2: standard" "$(plan_line l-two)" "depth=standard spec=light tasks=standard reason=task-risk:2"
mkplan l-three spec-light "" 1 3
check "light spec, a risk 3 task: full" "$(plan_line l-three)" "depth=full spec=light tasks=full reason=task-risk:2"
mkplan s-low spec-standard "" 0 1
check "standard spec, low risks: standard" "$(plan_line s-low)" "depth=standard spec=standard tasks=light reason=spec"
mkplan s-two spec-standard "" 2
check "standard spec, risk 2: both inputs named" "$(plan_line s-two)" "depth=standard spec=standard tasks=standard reason=spec,task-risk:1"
mkplan s-three spec-standard "" 3
check "standard spec, risk 3: full" "$(plan_line s-three)" "depth=full spec=standard tasks=full reason=task-risk:1"
mkplan f-zero spec-full "" 0 0
check "full spec, risk 0 tasks: the plan never lowers it" "$(plan_line f-zero)" "depth=full spec=full tasks=light reason=spec"
mkplan f-three spec-full "" 3
check "full spec, risk 3: both inputs named" "$(plan_line f-three)" "depth=full spec=full tasks=full reason=spec,task-risk:1"
mkplan empty spec-light ""
check "a plan with no tasks cannot be scored: full" "$(plan_line empty)" "depth=full spec=light tasks=full reason=no-tasks"

# --- task count and totals never raise the depth ---
risks=()
for ((i = 1; i <= 40; i++)); do
  if [ $((i % 3)) -eq 0 ]; then risks+=("1t8"); else risks+=("$((i % 2))"); fi
done
mkplan forty spec-light "" "${risks[@]}"
check "40 tasks at risk 1 or below with totals of 8: light" "$(plan_line forty)" "depth=light spec=light tasks=light reason=spec,task-risk:1"

# --- what routes at full ---
mkplan no-spec-line "" "" 0
check "no Spec line: full" "$(plan_line no-spec-line)" "depth=full spec=none tasks=light reason=no-spec-depth"
mkplan no-depth-line spec-no-depth "" 0
check "a spec with no Depth line: full" "$(plan_line no-depth-line)" "depth=full spec=none tasks=light reason=no-spec-depth"
mkplan bad-word spec-bad-word "" 0
check "a spec whose Depth word is unknown: full" "$(plan_line bad-word)" "depth=full spec=none tasks=light reason=no-spec-depth"
mkplan gone-spec spec-gone "" 0
check "a Spec path that does not exist: full" "$(plan_line gone-spec)" "depth=full spec=none tasks=light reason=no-spec-depth"
mkplan no-spec-risk3 "" "" 3
check "no spec depth and a risk 3 task name both" "$(plan_line no-spec-risk3)" "depth=full spec=none tasks=full reason=no-spec-depth,task-risk:1"
mkplan unscored spec-light "" 1 -
check "a task with no Evaluation line: full" "$(plan_line unscored)" "depth=full spec=light tasks=full reason=unscored:2"
mkplan unparsable spec-light "" '?' 0
check "an unparsable Evaluation line: full" "$(plan_line unparsable)" "depth=full spec=light tasks=full reason=unscored:1"
mkplan unscored-risk3 spec-light "" - 3
check "an unscored task is named before a risk 3 task" "$(plan_line unscored-risk3)" "depth=full spec=light tasks=full reason=unscored:1"
mkplan codex spec-light "Host: codex" 0
check "Host: codex: full" "$(plan_line codex)" "depth=full spec=light tasks=light reason=codex-host"
mkplan codex-bold spec-full "**Host:** codex" 3
check "a bold Host: codex line is read, and names only codex-host" "$(plan_line codex-bold)" "depth=full spec=full tasks=full reason=codex-host"

# --- a fenced Host example is not the plan's host ---
mkplan fenced spec-light $'```markdown\n**Host:** codex\n```' 0
mkplan unfenced spec-light '**Host:** codex' 0
CODEX_DIE='a Host: codex plan'
model_transcript() { # model_transcript <model id> — session s-1 in $REPO
  local key t
  key=$(if command -v cygpath >/dev/null 2>&1; then cygpath -w "$REPO"; else printf '%s' "$REPO"; fi | tr -c 'A-Za-z0-9' '-')
  t="$HOME/.claude/projects/$key/s-1.jsonl"
  mkdir -p "$HOME/.claude/projects/$key" "$HOME/.claude/dagents/sessions/by-id"
  printf '{"type":"assistant","isSidechain":false,"message":{"model":"%s","usage":{"input_tokens":1}}}\n' "$1" > "$t"
  jq -n --arg tp "$t" '{session_id:"s-1",transcript_path:$tp}' > "$HOME/.claude/dagents/sessions/by-id/s-1.json"
}
model_transcript claude-opus-5-5
node_route() { # node_route <expression over m> <plan name> — route.mjs in $REPO
  (cd "$P/scripts/lib/core" && node --input-type=module -e "
    const m = await import('./route.mjs');
    process.chdir(process.argv[1]);
    const plan = 'docs/dagents/plans/' + process.argv[2] + '.md';
    try { console.log($1); } catch (error) { console.log(error.message); }" "$REPO" "$2" 2>&1)
}
handoff_marker() { # handoff_marker <plan name> — the marker next-step writes
  (cd "$REPO" && env -u CLAUDE_CODE_SESSION_ID bash "$P/scripts/next-step" "docs/dagents/plans/$1.md" >/dev/null 2>&1)
  grep '^<!-- next-step: ' "$REPO/.dagents/handoff/$1.md" | tail -n 1
}
for name in fenced unfenced; do
  plan="docs/dagents/plans/$name.md"
  depth=$(plan_line "$name")
  rr=$(cd "$REPO" && bash "$P/scripts/review-route" "$plan" --task 1 2>&1)
  lens=$(cd "$REPO" && bash "$P/scripts/lens-route" "$plan" --task 1 2>&1)
  seat=$(cd "$REPO" && CLAUDE_CODE_SESSION_ID=s-1 bash "$P/scripts/seat-floor" --kind ruling --plan "$plan" dagents:judge-sonnet-high 2>&1)
  ts=$(cd "$REPO" && bash "$P/scripts/task-step" start "$plan" 1 --inline 2>&1)
  node_depth=$(node_route 'm.depthPlan(plan, ".")' "$name")
  node_rr=$(node_route 'm.reviewRouteTask("review-route", plan, "1").status' "$name")
  marker=$(handoff_marker "$name")
  if [ "$name" = fenced ]; then
    absent "fenced Host: depth-route is not codex-host" "$depth" "codex-host"
    absent "fenced Host: review-route --task routes it" "$rr" "$CODEX_DIE"
    absent "fenced Host: lens-route routes it" "$lens" "$CODEX_DIE"
    check "fenced Host: seat-floor raises the ruling as for a Claude plan" "$seat" "seat=dagents:judge-opus raised-from=dagents:judge-sonnet-high model=opus"
    absent "fenced Host: task-step does not refuse it" "$ts" "$CODEX_DIE"
    absent "fenced Host: Node depthPlan is not codex-host" "$node_depth" "codex-host"
    absent "fenced Host: Node reviewRouteTask routes it" "$node_rr" "$CODEX_DIE"
    absent "fenced Host: next-step's marker names no Codex host" "$marker" "host=codex"
  else
    check "unfenced Host: depth-route is codex-host" "$(grep -o 'reason=[a-z-]*' <<<"$depth")" "reason=codex-host"
    check "unfenced Host: review-route --task refuses it" "$rr" "review-route: a Host: codex plan routes reviews through reference/native-codex.md"
    check "unfenced Host: lens-route refuses it" "$lens" "lens-route: a Host: codex plan routes reviews through reference/native-codex.md"
    check "unfenced Host: seat-floor leaves the seat" "$seat" "seat=dagents:judge-sonnet-high"
    check "unfenced Host: task-step refuses it" "$ts" "task-step: a Host: codex plan runs the Codex loop (reference/native-codex.md); task-step is for Claude Code"
    check "unfenced Host: Node depthPlan is codex-host" "$(grep -o 'reason=[a-z-]*' <<<"$node_depth")" "reason=codex-host"
    check "unfenced Host: Node reviewRouteTask refuses it" "$node_rr" $'review-route: a Host: codex plan routes reviews through reference/native-codex.md\n2'
    case $marker in *" host=codex "*) got=codex ;; *) got="[$marker]" ;; esac
    check "unfenced Host: next-step's marker names the Codex host" "$got" "codex"
  fi
done
rm -rf "$HOME/.claude" "$REPO/.dagents"

# --- an owner line is the spec's depth ---
mkplan owner-low spec-owner-light "" 1
check "an owner light line is spec=light" "$(plan_line owner-low)" "depth=light spec=light tasks=light reason=spec,task-risk:1"
mkplan owner-two spec-owner-light "" 2
check "a risk 2 task still raises an owner light spec" "$(plan_line owner-two)" "depth=standard spec=light tasks=standard reason=task-risk:1"
mkplan owner-three spec-owner-light "" 3
check "a risk 3 task still raises an owner light spec to full" "$(plan_line owner-three)" "depth=full spec=light tasks=full reason=task-risk:1"

# --- the plan is read with its amendments applied ---
mkplan amend spec-light "" 1 1
check "before the amendment: light" "$(plan_line amend)" "depth=light spec=light tasks=light reason=spec,task-risk:1"
mkdir -p "$REPO/.dagents/sdd/amend"
sed 's/^|//' > "$REPO/.dagents/sdd/amend/amendments.md" <<'AMEND'
|## A1 — Task 2
|
|### Old
|
|````
|**Evaluation:** files 0 - spec 0 - coupling 0 - risk 1 = 1
|````
|
|### New
|
|````
|**Evaluation:** files 0 - spec 0 - coupling 0 - risk 3 = 3
|````
AMEND
check "after the amendment: full" "$(plan_line amend)" "depth=full spec=light tasks=full reason=task-risk:2"
sed 's/risk 1 = 1/risk 2 = 2/' "$REPO/.dagents/sdd/amend/amendments.md" > "$TMP/broken-amend.md"
cp "$TMP/broken-amend.md" "$REPO/.dagents/sdd/amend/amendments.md"
out=$(plan_line amend); st=$?
check "an amendment that does not apply exits 2" "$st:$out" "2:depth-route: an amendment does not apply; run plan-lint"
rm -rf "$REPO/.dagents/sdd/amend"

# --- the Depth line is read by its first word ---
mkplan first-word spec-standard "" 0
check "a Depth line with trailing text gives spec=standard" "$(plan_line first-word | grep -o 'spec=[a-z]*')" "spec=standard"
sed 's/$/\r/' "$REPO/docs/dagents/specs/spec-light.md" > "$REPO/docs/dagents/specs/spec-crlf.md"
mkplan crlf spec-crlf "" 0
check "a CRLF spec is read" "$(plan_line crlf | grep -o 'spec=[a-z]*')" "spec=light"

SH="$TMP/stores-home"; mkdir -p "$SH"
SR="$TMP/stores-repo"; git init -q "$SR"
M="$(git -C "$SR" rev-parse --show-toplevel)/docs"
mkdir -p "$M/dagents/specs" "$M/dagents/plans"
cp "$FIX/spec-standard.md" "$M/dagents/specs/s.md"
printf '# P\n\n**Goal:** Fixture.\n\n**Spec:** docs/dagents/specs/s.md\n\n## Task index\n\n### Task 1: One\n\n**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0\n' > "$M/dagents/plans/p.md"
out=$(cd "$SR" && HOME=$SH bash "$ROUTE" docs/dagents/plans/p.md 2>&1)
check "a spec in the docs root resolves as plan-lint resolves it" "$out" "depth=standard spec=standard tasks=light reason=spec"
out=$(cd "$SR" && HOME=$SH bash "$ROUTE" "$M/dagents/plans/p.md" 2>&1)
check "the plan is also found by its absolute path" "$out" "depth=standard spec=standard tasks=light reason=spec"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
