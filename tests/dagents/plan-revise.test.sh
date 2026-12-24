#!/usr/bin/env bash
# plan-revise reports; it never writes. Every mechanical rule the revising-plans
# skill applies lives here, so a rule the skill must follow is one a test reaches.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../plugins/dagents/scripts/plan-revise"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME/.dagents"
REPO="$TMP/repo"
mkdir -p "$REPO/docs"
git -C "$REPO" init -q
git -C "$REPO" config user.email t@t
git -C "$REPO" config user.name t

# Fields are separated by two spaces, so a value may contain single spaces; a
# naive [^ ]* capture truncates "Global Constraints,..." to "Global".
field() { # field <name> <row>
  printf '%s' "$2" | awk -v k="$1" '{
    n = split($0, a, "  ")
    for (i = 1; i <= n; i++) if (index(a[i], k "=") == 1) { print substr(a[i], length(k) + 2); exit }
  }'
}

hdr() { # hdr <executors line or empty> <body>
  cat > "$REPO/docs/p.md" <<HDR
# Demo Implementation Plan

**Goal:** demo

**Spec:** docs/spec.md

**Execution:** inline — \`claude --model sonnet --effort high\` — demo
$1
## Global Constraints

- none

## Contracts

None

## Assumptions (evidence)

- none

## Task index

1. One

---

$2
HDR
}
plan() { hdr '
> **External executors:** codex
' "$1"; }
bare() { hdr '' "$1"; }
run() { (cd "$REPO" && bash "$SCRIPT" docs/p.md); }
unit1() { run | grep -m 1 '^unit'; }

check "script exists" "$([ -f "$SCRIPT" ] && echo yes || echo no)" "yes"

mktask() { # mktask <files> <spec> <coupling> <risk> <total> — the Implementer the ladder gives the total
  local agent=impl-sonnet-low
  case $5 in 3|4) agent=impl-sonnet-medium ;; 5) agent=impl-sonnet-high ;; 6|7|8) agent=impl-opus-high ;; esac
  printf '### Task 1: One\n\n**Files:**\n- Create: `x`\n\n**Implementer:** dagents:%s\n**Evaluation:** files %s - spec %s - coupling %s - risk %s = %s\n' "$agent" "$@"
}

# --- the gate boundaries, read from the shipped ladder ---
plan "$(mktask 0 0 1 0 1)"
check "total 1 fails the floor" "$(field gate "$(unit1)")" "fail:total"
plan "$(mktask 1 0 1 0 2)"
out=$(unit1)
check "total 2 passes" "$(field gate "$out")" "pass"
check "total 2 takes the low rung" "$(field rungs "$out")" "codex:gpt-6.2-sol/low"
plan "$(mktask 1 1 1 0 3)"
check "total 3 takes the medium rung" "$(field rungs "$(unit1)")" "codex:gpt-6.2-sol/medium"
plan "$(mktask 1 0 1 2 4)"
check "risk 2 fails the ceiling" "$(field gate "$(unit1)")" "fail:risk"
# spec 3 alone, with reducible 3, so the case cannot pass by the reducible rule.
plan "$(mktask 0 3 0 0 3)"
check "spec 3 fails Rule S on its own" "$(field gate "$(unit1)")" "fail:rule_s"
plan "$(mktask 1 1 2 0 4)"
out=$(unit1)
check "reducible 4 passes Rule S on a Claude plan" "$(field rule_s "$out")" "ok"
check "reducible 4 at total 4 takes the high rung" "$(field rungs "$out")" "codex:gpt-6.2-sol/high"
plan "$(mktask 2 2 1 0 5)"
out=$(unit1)
check "reducible 5 passes Rule S" "$(field rule_s "$out")" "ok"
check "total 5 fails the max_score ceiling" "$(field gate "$out")" "fail:total"
check "a unit above max_score lists no rung" "$(field rungs "$out")" ""
plan "$(mktask 2 2 2 0 6)"
check "reducible 6 fails Rule S" "$(field gate "$(unit1)")" "fail:rule_s"
# An Override keeps a Rule S violation in the plan; it must still not be offloaded.
OVERRIDE='**Override:** kept by the owner'
plan "$(mktask 0 3 0 0 3)
$OVERRIDE"
check "an overridden Rule S violation is still not eligible" "$(field gate "$(unit1)")" "fail:rule_s"
# plan-lint makes ANY Executor line on an overridden task a hard error
# (scripts/plan-lint:301), independent of Rule S, so a clean score with an
# Override must not be offered either.
plan "$(mktask 1 0 1 0 2)
$OVERRIDE"
check "an override blocks a unit whose score passes" "$(field gate "$(unit1)")" "fail:override"

# --- require_external_enabled: scores are not enough ---
bare "$(mktask 1 0 1 0 2)"
out=$(unit1)
check "a passing score with no executor ticked does not pass" "$(field gate "$out")" "fail:not_enabled"
check "a unit that cannot be offloaded lists no rung" "$(field rungs "$out")" ""
check "the header reports a missing executors line" "$(field executors "$(run | grep '^header')")" "missing"

# --- a second registered executor ---
FIXREG="$HERE/fixtures/executors"
# The stub ladder holds only the stub's blocks, so codex's gate would vanish and
# the run would list stub alone. plan-lint.test.sh:584 concatenates for this
# reason; do the same.
STUBLADDER="$TMP/both-ladder.md"
cat "$HERE/../../plugins/dagents/reference/ladder.md" "$HERE/fixtures/stub-ladder.md" > "$STUBLADDER"
hdr '
> **External executors:** codex stub
' "$(mktask 1 0 1 0 2)"
out=$( (cd "$REPO" && DAGENTS_EXECUTORS_DIR="$FIXREG" DAGENTS_PLAN_REVISE_LADDER="$STUBLADDER" bash "$SCRIPT" docs/p.md) | grep -m 1 '^unit')
check "every ticked executor that admits the unit is listed" \
  "$(field rungs "$out" | tr ',' '\n' | cut -d: -f1 | sort | tr '\n' ' ')" "codex stub "

# --- units, parts and the states a score can be in ---
plan "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x`\n\n#### Part A: a\n\n**Files:**\n- Create: `a`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n#### Part B: b\n\n**Files:**\n- Create: `b`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n')"
check "a split task yields one unit per part" "$(run | grep -c '^unit')" "2"
check "a part unit is named with its letter" "$(run | sed -n 's/^unit \([0-9A-Z]*\).*/\1/p' | tr '\n' ' ')" "1A 1B "

plan '### Task 1: One

**Files:**
- Create: `x`

**Implementer:** dagents:impl-sonnet-medium
'
out=$(unit1)
check "no score reports a dash" "$(field score "$out")" "-"
check "no score gates unknown" "$(field gate "$out")" "unknown"

plan '### Task 1: One

**Files:**
- Create: `x`

**Evaluation:** spec completeness 1 (exact signatures given), coupling 0
'
out=$(unit1)
check "an unparseable score reports a question mark" "$(field score "$out")" "?"
check "an unparseable score gates unknown" "$(field gate "$out")" "unknown"

# axes must aggregate exactly as plan_scores does: the highest total and the
# highest risk independently, not the risk that happens to sit on the top line.
plan "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x`\n\n**Implementer:** dagents:impl-sonnet-medium\n**Evaluation:** files 1 - spec 1 - coupling 1 - risk 0 = 3\n**Evaluation:** files 0 - spec 0 - coupling 0 - risk 2 = 2\n')"
out=$(unit1)
check "the highest total wins" "$(field score "$out")" "3"
check "the highest risk wins independently" "$(field risk "$out")" "2"
check "a disqualifying risk on a lower-total line still fails" "$(field gate "$out")" "fail:risk"

EXECLINE='**Executor:** codex gpt-6.2-sol / low'
plan "$(mktask 1 0 1 0 2)
$EXECLINE"
check "an existing Executor line is reported" "$(field executor "$(unit1)")" "codex"
plan "$(mktask 1 0 1 0 2)"
check "no Executor line reports none" "$(field executor "$(unit1)")" "none"

# --- the header row ---
check "the header reports the execution mode" "$(field execution "$(run | grep '^header')")" "inline"
check "a complete header reports sections ok" "$(field sections "$(run | grep '^header')")" "ok"
check "a ticked executor is reported" "$(field executors "$(run | grep '^header')")" "codex"
agyrung() { # agyrung <total> - "<model>/<effort>" from the shipped agy-assignment block
  tr -d '\r' < "$HERE/../../plugins/dagents/reference/ladder.md" \
    | awk -v t="$1" '$0 == "```agy-assignment" { f = 1; next } f && /^```/ { exit } f && $1 == t { print $2 "/" $3 }'
}
both() { hdr '
> **External executors:** codex, agy
' "$1"; }

plan "$(mktask 1 0 1 0 2)"
check "codex alone ticked: rungs are unchanged" "$(field rungs "$(unit1)")" "codex:gpt-6.2-sol/low"
both "$(mktask 1 0 1 0 2)"
check "both ticked: rungs follow priority, not the header order" \
  "$(field rungs "$(unit1)")" "agy:$(agyrung 2),codex:gpt-6.2-sol/low"
check "both ticked: the unit passes the gate" "$(field gate "$(unit1)")" "pass"
both "$(mktask 0 0 1 0 1)"
check "both ticked: a total-1 unit is admitted by agy alone" "$(field rungs "$(unit1)")" "agy:$(agyrung 1)"
both "$(mktask 1 1 1 3 6)"
check "both ticked: a risk-3 unit is admitted by neither" "$(field gate "$(unit1)")" "fail:risk"
check "both ticked: a risk-3 unit has no rung" "$(field rungs "$(unit1)")" ""

# The selection is a header line. A fenced example in a task body is not it.
plan "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n```markdown\n> **External executors:** stub\n```\n')"
check "a fenced executors line is not the selection" "$(field executors "$(run | grep '^header')")" "codex"

printf '# Bare Plan\n\n### Task 1: One\n\n**Files:**\n- Create: `x`\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n' > "$REPO/docs/p.md"
out=$(run | grep '^header')
check "a legacy header reports its missing sections" \
  "$(field sections "$out")" "Global Constraints,Contracts,Assumptions (evidence),Task index"
check "a legacy header reports a missing execution line" "$(field execution "$out")" "missing"

# --- the recommendation, which is writing-plans' rule as arithmetic ---
plan "$(mktask 1 0 1 0 2)"
out=$(run | grep '^recommend')
check "the default recommends subagent" "$(field execution "$out")" "subagent"
check "a subagent session runs on sonnet" "$(field model "$out")" "sonnet"
check "a subagent session runs at effort high" "$(field effort "$out")" "high"
printf '{"executionMode":"subagent"}\n' > "$HOME/.dagents/config.json"
check "executionMode=subagent recommends subagent" "$(field execution "$(run | grep '^recommend')")" "subagent"

# Under executionMode=inline the session implements, so the pair covers the
# hardest self-implemented task.
printf '{"executionMode":"inline"}\n' > "$HOME/.dagents/config.json"
out=$(run | grep '^recommend')
check "one light task recommends inline" "$(field execution "$out")" "inline"
check "one light task recommends sonnet" "$(field model "$out")" "sonnet"
check "one light task delegates nothing" "$(field delegated "$out")" "0/1"
check "one light task takes the table's effort" "$(field effort "$out")" "low"

three() { # three <eval 1> <eval 2> <eval 3>
  plan "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x`\n\n%s\n\n### Task 2: Two\n\n**Files:**\n- Create: `y`\n\n%s\n\n### Task 3: Three\n\n**Files:**\n- Create: `z`\n\n%s\n' "$1" "$2" "$3")"
}
E5='**Evaluation:** files 2 - spec 1 - coupling 2 - risk 0 = 5'
E4='**Evaluation:** files 1 - spec 1 - coupling 2 - risk 0 = 4'
E2='**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2'

three "$E5" "$E4" "$E2"
out=$(run | grep '^recommend')
check "one heavy of three stays inline" "$(field execution "$out")" "inline"
check "neither a heavy nor a total-4 task is delegated" "$(field delegated "$out")" "0/3"

three "$E5" "$E5" "$E2"
check "a heavy majority still recommends inline" "$(field execution "$(run | grep '^recommend')")" "inline"

three "$E4" "$E4" "$E2"
out=$(run | grep '^recommend')
check "total-4 tasks are self-implemented" "$(field delegated "$out")" "0/3"
check "a self-implemented total 4 stays on sonnet" "$(field model "$out")" "sonnet"
check "a self-implemented total 4 needs effort medium" "$(field effort "$out")" "medium"

# --- exits ---
plan "$(mktask 1 0 1 0 2)"
(cd "$REPO" && bash "$SCRIPT" docs/p.md >/dev/null 2>&1); check "a readable plan exits 0" "$?" "0"
printf '# No tasks\n' > "$REPO/docs/empty.md"
(cd "$REPO" && bash "$SCRIPT" docs/empty.md >/dev/null 2>&1); check "a plan with no tasks exits 1" "$?" "1"
(cd "$REPO" && bash "$SCRIPT" docs/missing.md >/dev/null 2>&1); check "a missing plan exits 2" "$?" "2"
(cd "$REPO" && bash "$SCRIPT" >/dev/null 2>&1); check "no argument exits 2" "$?" "2"

# --- a Codex-host plan is not this script's ---
codex_plan() { # codex_plan <path>
  printf '# Codex Plan\n\nHost: codex\nRouting policy: codex-v5\n\n**Execution:** subagent — codex gpt-6.2-sol / high — native\n\n### Task 1: One\n\n**Files:**\n- Create: `x`\n\n**Implementer:** codex gpt-6.2-sol / low\n**Evaluation:** files=1, spec=1, coupling=1, risk=0; weighted routing score=3\n**Assignment source:** rubric\n' > "$1"
}
codex_plan "$REPO/docs/codex.md"
out=$( (cd "$REPO" && bash "$SCRIPT" docs/codex.md) 2>&1 ); rc=$?
check "a Codex-host plan exits 2" "$rc" "2"
check "a Codex-host plan is refused by name" "$out" "plan-revise: docs/codex.md is a Codex-host plan; convert it per reference/native-codex.md §Existing plans"
bare "$(printf '```text\nHost: codex\n```\n\n%s' "$(mktask 1 0 1 0 2)")"
check "a fenced Host: codex line does not refuse a Claude plan" "$( (cd "$REPO" && bash "$SCRIPT" docs/p.md) >/dev/null 2>&1; echo $?)" "0"

# --- survey mode ---
SUR="$TMP/sur"
mkdir -p "$SUR/docs"
git -C "$SUR" init -q
git -C "$SUR" config user.email t@t
git -C "$SUR" config user.name t
survey() { (cd "$SUR" && DAGENTS_EXECUTORS_DIR="$FIXREG" bash "$SCRIPT" --survey docs); }
row() { survey | grep -m 1 "^plan  $1"; }
splan() { # splan <name> <body>
  printf '# P\n\n**Execution:** inline — `claude --model sonnet --effort high` — x\n\n### Task 1: One\n\n**Files:**\n- Create: `x`\n\n%s\n' "$2" > "$SUR/docs/$1.md"
}

splan scored '**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2'
splan unscored ''
printf '# P\n\n### Task 1: One\n\n**Files:**\n- Create: `x`\n\n**Evaluation:** spec completeness 1 (exact signatures given), coupling 0\n\n### Task 2: Two\n\n**Files:**\n- Create: `y`\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n' > "$SUR/docs/mixed.md"
printf 'not a plan\n' > "$SUR/docs/completed.md"

check "a scored plan counts its eligible units" "$(field eligible "$(row scored)")" "1"
check "an unscored plan reports a dash" "$(field eligible "$(row unscored)")" "-"
check "a mixed plan reports the known count and an unknown" "$(field eligible "$(row mixed)")" "1+?"
check "a file with no task is skipped" "$(survey | grep -c 'completed')" "0"
check "the survey counts tasks" "$(field tasks "$(row mixed)")" "2"
check "the survey counts unparsed units" "$(field unparsed "$(row mixed)")" "1"
# The survey answers "how much could be delegated", so it ignores selection.
check "the survey counts eligibility without a ticked executor" "$(field eligible "$(row scored)")" "1"

codex_plan "$SUR/docs/codex.md"
check "the survey skips a Codex-host plan" "$(row codex)" "plan  codex.md  host=codex  skipped"
check "the survey still counts it as surveyed" "$(survey | tail -n 1)" "surveyed  plans=4"
rm -f "$SUR/docs/codex.md"
printf '# P\n\n### Task A1: One\n\n**Files:**\n- Create: `x`\n' > "$SUR/docs/lettered.md"
check "the survey names a plan with lettered headings" "$(row lettered)" "plan  lettered.md  headings=lettered  skipped"
check "the survey counts it as surveyed" "$(survey | tail -n 1)" "surveyed  plans=4"
rm -f "$SUR/docs/lettered.md"
splan relaxed '**Evaluation:** files 1 - spec 1 - coupling 2 - risk 0 = 4'
splan wide '**Evaluation:** files 2 - spec 2 - coupling 1 - risk 0 = 5'
check "the survey counts a reducible-4 unit as eligible" "$(field eligible "$(row relaxed)")" "1"
check "the survey does not count a unit above max_score" "$(field eligible "$(row wide)")" "0"
rm -f "$SUR/docs/relaxed.md" "$SUR/docs/wide.md"

# --- liveness precedence ---
check "no ledger and no completed entry is unknown" "$(field live "$(row scored)")" "unknown"

mkdir -p "$SUR/.dagents/sdd/scored"
printf '# SDD ledger — plan: docs/scored.md\nTask 1: complete (x)\n' \
  > "$SUR/.dagents/sdd/scored/progress.md"
check "a ledger naming the plan is live" "$(field live "$(row scored)")" "yes"

printf '# SDD ledger — plan: docs/other.md\n' > "$SUR/.dagents/sdd/scored/progress.md"
check "a ledger naming another plan is not this plan's" "$(field live "$(row scored)")" "unknown"
rm -rf "$SUR/.dagents"

# completed.md names the plan by its recorded path, so a shorter basename that
# is a substring of a longer one must not match it.
printf -- '- 2026-09-21 `docs/unscored.md` — merged into `main` at abc1234\n' > "$SUR/docs/completed.md"
check "a substring of another plan's entry does not match" "$(field live "$(row scored)")" "unknown"
printf -- '- 2026-09-21 `docs/scored.md` — merged into `main` at abc1234\n' > "$SUR/docs/completed.md"
check "a merged entry is not live" "$(field live "$(row scored)")" "no"
printf -- '- 2026-09-21 `docs/scored.md` — via PR\n' > "$SUR/docs/completed.md"
check "a via-PR entry is unknown, not done" "$(field live "$(row scored)")" "unknown"
# merged outranks a later via-PR line for the same plan.
printf -- '- 2026-09-20 `docs/scored.md` — merged into `main` at abc1234\n- 2026-09-21 `docs/scored.md` — via PR\n' > "$SUR/docs/completed.md"
check "merged outranks a later via-PR entry" "$(field live "$(row scored)")" "no"

mkdir -p "$SUR/.dagents/sdd/scored"
printf '# SDD ledger — plan: docs/scored.md\n' > "$SUR/.dagents/sdd/scored/progress.md"
check "a ledger outranks a completed entry" "$(field live "$(row scored)")" "yes"
rm -rf "$SUR/.dagents"
rm -f "$SUR/docs/completed.md"

# A ledger may live in a linked worktree while the plan is read from the primary
# checkout. Each worktree holds its own copy of the plan at the same repo path,
# so the identity check must resolve the plan inside the worktree it searches.
git -C "$SUR" add -A >/dev/null 2>&1
git -C "$SUR" commit -qm base >/dev/null 2>&1
git -C "$SUR" worktree add -q "$TMP/wt" -b feature >/dev/null 2>&1
mkdir -p "$TMP/wt/.dagents/sdd/scored"
printf '# SDD ledger — plan: docs/scored.md\n' > "$TMP/wt/.dagents/sdd/scored/progress.md"
check "a ledger in a linked worktree is found" "$(field live "$(row scored)")" "yes"
# Git reports native paths on Windows; mktemp uses Git Bash's POSIX spelling.
WT_ROOT="$(git -C "$TMP/wt" rev-parse --show-toplevel)"
check "the evidence names the worktree that holds it" \
  "$(row scored | grep -cF -- "ledger in $WT_ROOT")" "1"
git -C "$SUR" worktree remove --force "$TMP/wt" >/dev/null 2>&1

(cd "$SUR" && bash "$SCRIPT" --survey docs >/dev/null 2>&1); check "a directory with plans exits 0" "$?" "0"
mkdir -p "$SUR/none"
(cd "$SUR" && bash "$SCRIPT" --survey none >/dev/null 2>&1); check "a directory with no plans exits 1" "$?" "1"
(cd "$SUR" && bash "$SCRIPT" --survey missing >/dev/null 2>&1); check "a missing directory exits 2" "$?" "2"

SK="$HERE/../../plugins/dagents/skills/revising-plans/SKILL.md"
present() { # present <name> <file> <needle>
  local n; n=$(grep -cF -- "$3" "$2" 2>/dev/null); [ -n "$n" ] || n=0
  check "$1" "$([ "$n" -ge 1 ] && echo yes || echo no)" "yes"
}
check "the skill exists" "$([ -f "$SK" ] && echo yes || echo no)" "yes"
present "the skill is named" "$SK" "name: revising-plans"

# --- the survey finds a ledger under either docs prefix ---
SH="$TMP/stores-home"; mkdir -p "$SH"
SR="$TMP/stores-repo"
git init -q "$SR"
git -C "$SR" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m init
STOP=$(git -C "$SR" rev-parse --show-toplevel)
mkdir -p "$STOP/docs/dagents/plans" "$STOP/.dagents/sdd/mp"
printf '**Goal:** demo\n\n### Task 1: One\n' > "$STOP/docs/dagents/plans/mp.md"
printf '# SDD ledger — plan: docs/dagents/plans/mp.md\n' > "$STOP/.dagents/sdd/mp/progress.md"
row=$(cd "$SR" && HOME=$SH bash "$SCRIPT" --survey "$STOP/docs/dagents/plans" | grep '^plan  mp\.md')
check "checkout survey: live" "$(field live "$row")" "yes"
check "checkout survey: the evidence names the checkout" "$(grep -c "ledger in $STOP" <<<"$row")" "1"

printf '# SDD ledger — plan: docs/superpowers/plans/mp.md\n' > "$STOP/.dagents/sdd/mp/progress.md"
row=$(cd "$SR" && HOME=$SH bash "$SCRIPT" --survey "$STOP/docs/dagents/plans" | grep '^plan  mp\.md')
check "checkout survey: a ledger under the other prefix is live" "$(field live "$row")" "yes"
rm -f "$STOP/.dagents/sdd/mp/progress.md"
printf -- '- 2026-10-13 `docs/superpowers/plans/mp.md` — merged into `main` at abc1234\n' > "$STOP/docs/dagents/plans/completed.md"
row=$(cd "$SR" && HOME=$SH bash "$SCRIPT" --survey "$STOP/docs/dagents/plans" | grep '^plan  mp\.md')
check "checkout survey: a completed entry under the other prefix" "$(field live "$row")" "no"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
