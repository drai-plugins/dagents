#!/usr/bin/env bash
# How deep a plan is reviewed, looked at a second time and from outside: depth-route, review-route,
# lens-route and plan-lint as commands.
# Usage:
#   bash review-depth-qa.acceptance.test.sh            run every test
#   bash review-depth-qa.acceptance.test.sh A5 A9      run the named ones
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN="$(cd "$HERE/../../plugins/dagents" && pwd)"
REPO_ROOT="$(cd "$PLUGIN/../.." && pwd)"
S="$PLUGIN/scripts"
DR="$S/depth-route"
ROUTE="$S/review-route"
LENS="$S/lens-route"
LINT="$S/plan-lint"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
present() { # present <name> <haystack> <ERE>
  if grep -qE -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       no match: [%s]\n       in: [%.600s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
absent() { # absent <name> <haystack> <ERE>
  if grep -qE -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected match: [%s]\n       in: [%.600s]\n' "$1" "$3" "$2"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
# MSYS_NO_PATHCONV below hands git.exe this path untranslated, so it must be a
# Windows path or git initialises a repository somewhere else.
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
export HOME="$TMP/home"; mkdir -p "$HOME/.claude"
unset CLAUDE_CONFIG_DIR CODEX_HOME AR_SESSION DAGENTS_BUDGET DR_SUPERPOWERS_BUDGET CLAUDE_PROJECT_DIR DAGENTS_LENS_CAP DAGENTS_LENS_MINOR_FROM
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 DAGENTS_NO_SETTINGS=1 MSYS_NO_PATHCONV=1
export GIT_AUTHOR_NAME=Ada GIT_AUTHOR_EMAIL=ada@example.com GIT_COMMITTER_NAME=Ada GIT_COMMITTER_EMAIL=ada@example.com
export DAGENTS_CODEX_SESSION_DIR="$TMP/codex-sessions" CLAUDE_CODE_SESSION_ID=review-depth-qa

WANT=("$@")
want() { # want <A-id> — true when no filter was given or the id is listed
  local w
  [ ${#WANT[@]} -eq 0 ] && return 0
  for w in "${WANT[@]}"; do [ "$w" = "$1" ] && return 0; done
  return 1
}

# --- fixtures: one repository holding specs and plans ---
REPO="$TMP/repo"
mkdir -p "$REPO/docs/dagents/specs" "$REPO/docs/dagents/plans"
git -C "$REPO" init -q -b main
SPECS="$REPO/docs/dagents/specs"

mkspec() { # mkspec NAME DEPTH_LINE — a spec whose Depth line is DEPTH_LINE ("" for none)
  {
    printf '# Spec %s\n\n**Execution strategy:** sequential\n\n' "$1"
    [ -z "$2" ] || printf '%s\n\n' "$2"
    printf '## Decisions\n\n- x\n\nProcess: architectural, inline, depth full — risk, new-subsystem\n'
  } > "$SPECS/$1.md"
}
mkspec s-light '**Depth:** light — unenumerable'
mkspec s-standard '**Depth:** standard — interface'
mkspec s-full '**Depth:** full — risk'
mkspec s-none ''
mkspec s-owner-light '**Depth:** light — owner'
mkspec s-handset '**Depth:** standard — interface (set by hand)'
mkspec s-badword '**Depth:** fullish — risk'

ev() { # ev TOKEN — rRtT is an Evaluation line at risk R, total T; none omits it; bad does not parse
  case $1 in
    none) ;;
    bad) printf '**Evaluation:** this is not a score\n' ;;
    r*t*) local r=${1#r}; r=${r%%t*}; local t=${1#*t}
      printf '**Evaluation:** files %s - spec 0 - coupling 0 - risk %s = %s\n' "$((t - r))" "$r" "$t" ;;
  esac
}

mkplan() { # mkplan NAME SPEC_NAME|- HOST REVIEW_LINE TOKEN... — a plan in docs/dagents/plans
  local name=$1 spec=$2 host=$3 review=$4 n=0 tok i
  shift 4
  {
    printf '# %s Implementation Plan\n\n' "$name"
    [ "$host" != codex ] || printf 'Host: codex\nRouting policy: codex-v5\n\n'
    printf '**Goal:** Demo.\n\n'
    [ "$spec" = - ] || printf '**Spec:** `docs/dagents/specs/%s.md`\n\n' "$spec"
    printf '**Execution:** inline — `claude --model sonnet --effort high` — demo\n\n'
    [ -z "$review" ] || printf '%s\n\n' "$review"
    printf '## Global Constraints\n\n- None.\n\n## Contracts\n\nNone\n\n## Assumptions (evidence)\n\n- None.\n\n## Task index\n\n'
    for tok in "$@"; do n=$((n + 1)); printf '%s. Thing %s\n' "$n" "$n"; done
    printf '\n'
    i=0
    for tok in "$@"; do
      i=$((i + 1))
      printf '### Task %s: Thing %s\n\n**Files:**\n- Create: `f%s.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n' "$i" "$i" "$i"
      ev "$tok"
      printf '\n- [ ] **Step 1: Do it**\n\n'
    done
  } > "$REPO/docs/dagents/plans/$name.md"
  printf '%s\n' "$REPO/docs/dagents/plans/$name.md"
}

mkcodex() { # mkcodex NAME SPEC_NAME TOTAL — a one-task Host: codex plan whose raw total is TOTAL
  local name=$1 spec=$2 total=$3
  {
    printf '# %s Codex Plan\n\nHost: codex\nRouting policy: codex-v5\n\n**Goal:** Demo.\n\n' "$name"
    printf '**Spec:** `docs/dagents/specs/%s.md`\n\n' "$spec"
    printf '**Execution:** subagent — codex gpt-6.2-sol / high — native pair\n\n'
    printf '**Plan review:** 2026-10-27 — codex gpt-6.2-astra / high — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)\n\n'
    printf '## Global Constraints\n\n- None.\n\n## Contracts\n\nNone\n\n## Assumptions (evidence)\n\n- None.\n\n## Task index\n\n1. One\n\n'
    printf '### Task 1: One\n\n**Files:**\n- Create: `b.txt`\n\n**Implementer:** codex gpt-6.2-sol / low\n'
    printf '**Evaluation:** files=%s, spec=0, coupling=0, risk=0; weighted routing score=%s\n**Assignment source:** rubric\n' "$total" "$total"
  } > "$REPO/docs/dagents/plans/$name.md"
  printf '%s\n' "$REPO/docs/dagents/plans/$name.md"
}

route() { # route PLAN — sets out and status of depth-route PLAN, run from the repository
  out=$(cd "$REPO" && timeout 60 bash "$DR" "$1" 2>&1); status=$?
}
depth_of() { sed -nE 's/^depth=([a-z]+) .*/\1/p' <<<"$out" | head -n 1; }
spec_of() { sed -nE 's/.* spec=([a-z]+) .*/\1/p' <<<"$out" | head -n 1; }

# A throwaway commit history for the lens cases.
git -C "$REPO" add -A >/dev/null 2>&1
git -C "$REPO" commit -q -m base
BASE_C=$(git -C "$REPO" rev-parse HEAD)
mkdir -p "$REPO/src" "$REPO/tests"
printf '#!/usr/bin/env bash\nfoo 2>/dev/null\n' > "$REPO/src/a.sh"
printf 'print(1)\n' > "$REPO/src/b.py"
printf '# notes\n' > "$REPO/src/notes.md"
printf 'export interface Foo { a: number }\n' > "$REPO/src/c.ts"
printf 'it("x", () => {})\n' > "$REPO/tests/x.test.ts"
git -C "$REPO" add -A >/dev/null 2>&1
git -C "$REPO" commit -q -m head
HEAD_C=$(git -C "$REPO" rev-parse HEAD)

# =====================================================================
if want A1; then
  for pair in \
    "risk:full:risk" "new-subsystem:full:new-subsystem" "interface,risk:full:risk" \
    "risk,interface:full:risk" "interface,new-subsystem:full:new-subsystem" \
    "unenumerable,approach,risk:full:risk" "asked,intricate,new-subsystem,approach:full:new-subsystem" \
    "risk,new-subsystem:full:risk"; do
    list=${pair%%:*} rest=${pair#*:} want=${rest%%:*} id=${rest#*:}
    out=$(timeout 30 bash "$DR" --spec-triggers "$list" 2>&1); status=$?
    check "$list exits 0" "$status" 0
    present "$list -> depth=$want" "$out" "^depth=$want reason="
    present "$list reason names $id" "$out" "reason=.*$id"
  done
  for list in interface "interface,unenumerable" "approach,interface,asked" "intricate,interface"; do
    out=$(timeout 30 bash "$DR" --spec-triggers "$list" 2>&1); status=$?
    check "$list exits 0" "$status" 0
    present "$list -> depth=standard" "$out" "^depth=standard reason="
    present "$list reason names interface" "$out" "reason=.*interface"
  done
  for list in unenumerable approach intricate asked "unenumerable,approach" "approach,intricate,asked" "unenumerable,approach,intricate,asked"; do
    out=$(timeout 30 bash "$DR" --spec-triggers "$list" 2>&1); status=$?
    check "$list exits 0" "$status" 0
    present "$list -> depth=light" "$out" "^depth=light reason="
    for id in ${list//,/ }; do present "$list reason names $id" "$out" "reason=.*$id"; done
  done
fi

# =====================================================================
if want A2; then
  for arg in "" "," "bogus" "risk,bogus" "bogus,risk" "Risk" "risk,,bogus" "interface,nope"; do
    out=$(timeout 30 bash "$DR" --spec-triggers "$arg" 2>&1); status=$?
    check "[$arg] exits 2" "$status" 2
    absent "[$arg] prints no depth= line" "$out" "depth="
  done
  out=$(timeout 30 bash "$DR" --spec-triggers 2>&1); status=$?
  check "no list exits 2" "$status" 2
  absent "no list prints no depth= line" "$out" "depth="
fi

# =====================================================================
if want A3; then
  p=$(mkplan a3-light-light s-light - "" r0t1 r1t2 r1t1)
  route "$p"; check "light spec, risks 0-1 -> exit 0" "$status" 0
  check "light spec, risks 0-1 -> light" "$(depth_of)" light
  p=$(mkplan a3-l2 s-light - "" r0t1 r2t4 r1t1)
  route "$p"; check "light spec, highest risk 2 -> standard" "$(depth_of)" standard
  p=$(mkplan a3-l3 s-light - "" r0t1 r2t4 r3t5)
  route "$p"; check "light spec, a risk 3 -> full" "$(depth_of)" full
  p=$(mkplan a3-s0 s-standard - "" r0t1 r1t1)
  route "$p"; check "standard spec, risks 0-1 -> standard" "$(depth_of)" standard
  p=$(mkplan a3-s2 s-standard - "" r2t3 r1t1)
  route "$p"; check "standard spec, highest risk 2 -> standard" "$(depth_of)" standard
  p=$(mkplan a3-s3 s-standard - "" r3t3 r0t1)
  route "$p"; check "standard spec, a risk 3 -> full" "$(depth_of)" full
  p=$(mkplan a3-f0 s-full - "" r0t1)
  route "$p"; check "full spec, risk 0 -> full" "$(depth_of)" full
  p=$(mkplan a3-f3 s-full - "" r3t3)
  route "$p"; check "full spec, a risk 3 -> full" "$(depth_of)" full

  # amendments.md is applied: raising and lowering a task's risk both count.
  p=$(mkplan a3-amend-up s-light - "" r1t2 r1t2)
  route "$p"; check "before the amendment -> light" "$(depth_of)" light
  adir="$REPO/.dagents/sdd/a3-amend-up"; mkdir -p "$adir"
  {
    printf '## A1 — Task 2\n\nReason: scope grew\n\nCost if wrong: none\n\n### Old\n\n````\n'
    printf '**Evaluation:** files 1 - spec 0 - coupling 0 - risk 1 = 2\n'
    printf '````\n\n### New\n\n````\n'
    printf '**Evaluation:** files 0 - spec 0 - coupling 0 - risk 3 = 3\n'
    printf '````\n'
  } > "$adir/amendments.md"
  route "$p"; check "amendments.md raising a task to risk 3 -> exit 0" "$status" 0
  check "amendments.md raising a task to risk 3 -> full" "$(depth_of)" full
  p=$(mkplan a3-amend-down s-light - "" r3t3 r1t2)
  route "$p"; check "before the lowering amendment -> full" "$(depth_of)" full
  adir="$REPO/.dagents/sdd/a3-amend-down"; mkdir -p "$adir"
  {
    printf '## A1 — Task 1\n\nReason: split off\n\nCost if wrong: none\n\n### Old\n\n````\n'
    printf '**Evaluation:** files 0 - spec 0 - coupling 0 - risk 3 = 3\n'
    printf '````\n\n### New\n\n````\n'
    printf '**Evaluation:** files 1 - spec 0 - coupling 0 - risk 1 = 2\n'
    printf '````\n'
  } > "$adir/amendments.md"
  route "$p"; check "amendments.md lowering the risk -> light" "$(depth_of)" light
fi

# =====================================================================
if want A4; then
  toks=()
  for i in $(seq 1 40); do
    case $((i % 4)) in 0) toks+=(r1t8) ;; 1) toks+=(r0t1) ;; 2) toks+=(r1t2) ;; 3) toks+=(r0t8) ;; esac
  done
  p=$(mkplan a4-forty s-light - "" "${toks[@]}")
  route "$p"
  check "40 tasks at risk <= 1, spec light -> exit 0" "$status" 0
  check "40 tasks at risk <= 1, totals up to 8, spec light -> light" "$(depth_of)" light
  p=$(mkplan a4-forty-std s-standard - "" "${toks[@]}")
  route "$p"
  check "the same 40 tasks under a standard spec -> standard, not more" "$(depth_of)" standard
  p=$(mkplan a4-one s-light - "" r1t8)
  route "$p"
  check "one task with total 8 at risk 1 -> light" "$(depth_of)" light
fi

# =====================================================================
if want A5; then
  p=$(mkplan a5-control s-light - "" r0t1 r1t2)
  route "$p"; check "control (no defect) is light" "$(depth_of)" light

  p=$(mkplan a5-nodepth s-none - "" r0t1 r0t1)
  route "$p"; check "spec without a Depth line -> exit 0" "$status" 0
  check "spec without a Depth line -> full" "$(depth_of)" full

  p=$(mkplan a5-nospecline - - "" r0t1 r0t1)
  route "$p"; check "plan without a Spec line -> exit 0" "$status" 0
  check "plan without a Spec line -> full" "$(depth_of)" full

  p=$(mkplan a5-unscored s-light - "" r0t1 none r0t1)
  route "$p"; check "an unscored task -> exit 0" "$status" 0
  check "an unscored task -> full" "$(depth_of)" full

  p=$(mkplan a5-unparsable s-light - "" r0t1 bad r0t1)
  route "$p"; check "an unparsable task -> exit 0" "$status" 0
  check "an unparsable task -> full" "$(depth_of)" full

  p=$(mkplan a5-codex s-light codex "" r0t1 r0t1)
  route "$p"; check "Host: codex -> exit 0" "$status" 0
  check "Host: codex (spec light, risks 0) -> full" "$(depth_of)" full

  p=$(mkplan a5-nofile s-missing - "" r0t1)
  route "$p"; check "a spec path that cannot be read -> full" "$(depth_of)" full

  p=$(mkplan a5-badword s-badword - "" r0t1)
  route "$p"; check "a Depth line whose first word is not a depth -> full" "$(depth_of)" full
fi

# =====================================================================
if want A6; then
  p=$(mkplan a6-full-r0 s-full - "" r0t0 r0t1 r0t0)
  route "$p"; check "spec full, every task at risk 0 -> exit 0" "$status" 0
  check "spec full, every task at risk 0 -> full" "$(depth_of)" full
  check "spec full is reported as spec=full" "$(spec_of)" full
  p=$(mkplan a6-full-r1 s-full - "" r1t2)
  route "$p"; check "spec full, a task at risk 1 -> full" "$(depth_of)" full
  p=$(mkplan a6-std-r0 s-standard - "" r0t0)
  route "$p"; check "spec standard, risk 0 -> standard (never lowered)" "$(depth_of)" standard
fi

# =====================================================================
if want A7; then
  rr() { # rr PLAN ROUND — sets out and status of review-route PLAN --plan-round ROUND
    out=$(cd "$REPO" && timeout 60 bash "$ROUTE" "$1" --plan-round "$2" 2>&1); status=$?
  }
  pl=$(mkplan a7-light s-light - "" r0t1 r1t2)
  rr "$pl" 1
  check "light, round 1 exits 0" "$status" 0
  # Register row 1 of the review-depth register ruled that light keeps one plan-review round.
  present "light, round 1 prints cap=1" "$out" "cap=1"
  absent "light, round 1 routes to a seat" "$out" "primary=none"
  rr "$pl" 2; check "light, round 2 exits 2" "$status" 2
  rr "$pl" 3; check "light, round 3 exits 2" "$status" 2

  ps=$(mkplan a7-standard s-light - "" r0t1 r2t4)
  rr "$ps" 1
  check "standard (task risk 2), round 1 exits 0" "$status" 0
  present "standard, round 1 prints cap=1" "$out" "cap=1"
  absent "standard, round 1 is not primary=none" "$out" "primary=none"
  rr "$ps" 2; check "standard, round 2 exits 2" "$status" 2
  ps2=$(mkplan a7-standard-spec s-standard - "" r0t1)
  rr "$ps2" 1
  present "standard (spec standard), round 1 prints cap=1" "$out" "cap=1"
  rr "$ps2" 2; check "standard (spec standard), round 2 exits 2" "$status" 2

  pf=$(mkplan a7-full s-full - "" r0t1)
  rr "$pf" 1
  check "full, round 1 exits 0" "$status" 0
  present "full, round 1 prints cap=2" "$out" "cap=2"
  absent "full, round 1 is not primary=none" "$out" "primary=none"
  rr "$pf" 2
  check "full, round 2 exits 0" "$status" 0
  present "full, round 2 prints cap=2" "$out" "cap=2"
  rr "$pf" 3; check "full, round 3 exits 2" "$status" 2
  pf3=$(mkplan a7-full-r3 s-light - "" r3t4)
  rr "$pf3" 1
  present "full by task risk 3, round 1 prints cap=2" "$out" "cap=2"
  pn=$(mkplan a7-nospec - - "" r0t1)
  rr "$pn" 1
  present "a plan with no Spec line keeps cap=2" "$out" "cap=2"

  # A Host: codex plan keeps the cap it had before: 1 up to total 3, 2 for 4-5, 3 from 6.
  for t in 3 5 6; do
    case $t in 3) wcap=1 ;; 5) wcap=2 ;; 6) wcap=3 ;; esac
    pc=$(mkcodex "a7-codex-$t" s-light "$t")
    rr "$pc" 1
    check "Host: codex total $t, round 1 exits 0" "$status" 0
    present "Host: codex total $t (spec light) prints cap=$wcap" "$out" "cap=$wcap"
    absent "Host: codex total $t is never primary=none" "$out" "primary=none"
    rr "$pc" "$((wcap + 2))"; check "Host: codex total $t, round $((wcap + 2)) exits 2" "$status" 2
  done
fi

# =====================================================================
if want A8; then
  # A copy of the scripts and lenses whose security lens does not apply, to reach the Applies check.
  CP="$TMP/pcopy"
  mkdir -p "$CP"
  for d in "$PLUGIN"/*/; do [ "$(basename "$d")" = tests ] || cp -R "$d" "$CP/"; done
  sed -i 's/^Applies: always$/Applies: paths *.nomatch/' "$CP/criteria/lenses/security.md"

  lr() { # lr PLAN [ENV...] — sets out and status of lens-route --final on the throwaway history
    local plan=$1; shift
    out=$(cd "$REPO" && env "$@" timeout 60 bash "$LENS" "$plan" --final "$BASE_C" "$HEAD_C" 2>&1); status=$?
  }
  lens_lines() { if [ "$status" -ne 0 ]; then printf 'status=%s\n' "$status"; else grep -c '^lens ' <<<"$out"; fi; }

  pl=$(mkplan a8-light s-light - "" r0t1 r1t2)
  lr "$pl" DAGENTS_LENS_CAP=4
  check "light exits 0" "$status" 0
  present "light prints the security lens" "$out" "^lens security "
  check "light prints exactly one lens line" "$(lens_lines)" 1
  present "light skips another applicable lens with reason=depth" "$out" "^lens-skipped (silent-failures|test-quality|lang-bash|lang-python|lang-typescript|type-design|docs-comments) reason=depth$"
  absent "light never skips security" "$out" "^lens-skipped security"
  absent "light prints no reason=cap line" "$out" "reason=cap"
  skipped=$(grep -c '^lens-skipped .* reason=depth$' <<<"$out")
  if [ "$skipped" -ge 3 ]; then printf 'ok   - A8: light skips at least 3 other applicable lenses (%s)\n' "$skipped"; pass=$((pass + 1))
  else printf 'FAIL - A8: light skips at least 3 other applicable lenses (got %s)\n' "$skipped"; fail=$((fail + 1)); fi
  # Every lens that applies at full and is not security is skipped, with a reason=depth, at light.
  lr "$pl" DAGENTS_LENS_CAP=9
  light_skipped=$(grep -E '^lens-skipped ' <<<"$out" | awk '{print $2}' | sort | tr '\n' ' ')
  pf=$(mkplan a8-full s-full - "" r0t1)
  lr "$pf" DAGENTS_LENS_CAP=9
  full_ids=$(grep -E '^lens ' <<<"$out" | awk '{print $2}' | grep -vx security | sort | tr '\n' ' ')
  check "the lenses skipped at light are the other lenses that apply at full" "$light_skipped" "$full_ids"

  # security does not apply: no lens line for it, and no skip line either.
  out=$(cd "$REPO" && env DAGENTS_LENS_CAP=4 timeout 60 bash "$CP/scripts/lens-route" "$pl" --final "$BASE_C" "$HEAD_C" 2>&1); status=$?
  check "light, security not applicable, exits 0" "$status" 0
  absent "light, security not applicable, prints no security lens" "$out" "^lens security "
  absent "light, security not applicable, prints no security skip" "$out" "lens-skipped security"
  check "light, security not applicable, prints no lens line" "$(lens_lines)" 0
  present "light, security not applicable, still skips the others by depth" "$out" "^lens-skipped .* reason=depth$"

  # standard: at most 2 lens lines besides test-quality, which this change set needs.
  ps=$(mkplan a8-standard s-light - "" r0t1 r2t4)
  lr "$ps" DAGENTS_LENS_CAP=4
  check "standard, lensCap 4, prints 3 lens lines with test-quality" "$(lens_lines)" 3
  present "standard past the cap prints reason=cap" "$out" "^lens-skipped .* reason=cap$"
  absent "standard prints no reason=depth" "$out" "reason=depth"
  lr "$ps" DAGENTS_LENS_CAP=9
  check "standard, lensCap 9, still prints 3 lens lines" "$(lens_lines)" 3
  lr "$ps" DAGENTS_LENS_CAP=1
  check "standard, lensCap 1, prints 1 lens line" "$(lens_lines)" 1
  lr "$ps" DAGENTS_LENS_CAP=2
  check "standard, lensCap 2, prints 2 lens lines" "$(lens_lines)" 2
  lr "$ps" DAGENTS_LENS_CAP=0
  present "standard, lensCap 0, prints lenses off" "$out" "^lenses off$"
  ps2=$(mkplan a8-standard-spec s-standard - "" r0t1)
  lr "$ps2" DAGENTS_LENS_CAP=4
  check "standard by the spec, lensCap 4, prints 3 lens lines with test-quality" "$(lens_lines)" 3

  # full: up to lensCap, as before.
  lr "$pf" DAGENTS_LENS_CAP=4
  check "full, lensCap 4, prints 4 lens lines" "$(lens_lines)" 4
  absent "full prints no reason=depth" "$out" "reason=depth"
  present "full prints reason=cap past the cap" "$out" "^lens-skipped .* reason=cap$"
  lr "$pf" DAGENTS_LENS_CAP=3
  check "full, lensCap 3, prints 3 lens lines" "$(lens_lines)" 3
fi

# =====================================================================
if want A10; then
  today=$(date +%F)
  lintp=$(mkplan a10-lint s-light - "**Plan review:** $today — skipped (depth light)" r0t1 r1t2)
  lint_out=$(cd "$REPO" && timeout 60 bash "$LINT" "$lintp" 2>&1); lint_st=$?
  check "plan-lint still accepts an older light plan's skipped line (exit 0)" "$lint_st" 0
  present "plan-lint reports 0 errors" "$lint_out" "0 errors"
  absent "plan-lint prints no Plan review header warning" "$lint_out" "Plan review"
  absent "plan-lint prints no header error" "$lint_out" "ERROR header"
  nolint=$(mkplan a10-nolint s-light - "" r0t1 r1t2)
  lint_out=$(cd "$REPO" && timeout 60 bash "$LINT" "$nolint" 2>&1)
  present "control: without the line plan-lint does warn" "$lint_out" "Plan review"
fi

# =====================================================================
if want A12; then
  # The whole-branch Claude review is routed at every depth.
  for spec in s-light s-standard s-full; do
    p=$(mkplan "a12-$spec" "$spec" - "" r0t1)
    out=$(cd "$REPO" && timeout 60 bash "$ROUTE" "$p" --final 2>&1); status=$?
    check "review-route --final exits 0 under $spec" "$status" 0
    present "review-route --final names the Claude review seat under $spec" "$out" "^review-seat final primary=dagents:judge-opus "
  done
  p=$(mkplan a12-light-final s-light - "" r0t1)
  out=$(cd "$REPO" && timeout 60 bash "$ROUTE" "$p" --final-fix src/a.sh 2>&1); status=$?
  check "review-route --final-fix still routes at light" "$status" 0
  absent "the fix wave seat is not none at light" "$out" "primary=none"
  lo=$(cd "$REPO" && DAGENTS_LENS_CAP=4 timeout 60 bash "$LENS" "$p" --final "$BASE_C" "$HEAD_C" 2>&1)
  present "lens-route still runs the security lens at light" "$lo" "^lens security "
fi

# =====================================================================
if want A13; then
  p=$(mkplan a13-r1 s-owner-light - "" r0t1 r1t2)
  route "$p"
  check "owner light line -> exit 0" "$status" 0
  check "owner light line -> spec=light" "$(spec_of)" light
  check "owner light line -> depth=light (risk <= 1)" "$(depth_of)" light
  p=$(mkplan a13-r2 s-owner-light - "" r0t1 r2t4)
  route "$p"
  check "owner light line stays spec=light with a risk-2 task" "$(spec_of)" light
  check "owner light line, a risk-2 task -> standard" "$(depth_of)" standard
  p=$(mkplan a13-r3 s-owner-light - "" r3t3)
  route "$p"
  check "owner light line, a risk-3 task -> full" "$(depth_of)" full
  check "owner light line stays spec=light with a risk-3 task" "$(spec_of)" light
fi

# =====================================================================
if want A16; then
  p=$(mkplan a16-hand s-handset - "" r0t1)
  route "$p"
  check "a hand-set Depth line with free text -> exit 0" "$status" 0
  check "'**Depth:** standard — interface (set by hand)' gives spec=standard" "$(spec_of)" standard
  check "... and depth=standard" "$(depth_of)" standard
  mkspec s-bare '**Depth:** light'
  p=$(mkplan a16-bare s-bare - "" r0t1)
  route "$p"; check "a bare '**Depth:** light' gives spec=light" "$(spec_of)" light
  mkspec s-spaced '**Depth:**   standard   — interface'
  p=$(mkplan a16-spaced s-spaced - "" r0t1)
  route "$p"; check "extra spaces after the label still give spec=standard" "$(spec_of)" standard
  mkspec s-crlf '**Depth:** light — x'
  sed -i 's/$/\r/' "$SPECS/s-crlf.md"
  p=$(mkplan a16-crlf s-crlf - "" r0t1)
  route "$p"; check "a CRLF spec gives spec=light" "$(spec_of)" light
  p=$(mkplan a16-badword s-badword - "" r0t1)
  route "$p"; check "a first word that is not a depth gives spec=none" "$(spec_of)" none
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
