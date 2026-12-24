#!/usr/bin/env bash
# Plans that one session runs by itself: plan-lint, task-brief, task-step, next-step, plan-revise,
# dagents-config and plan.sh's functions, and the shipped text.
# Usage:
#   bash inline-only-execution.acceptance.test.sh            run every test
#   bash inline-only-execution.acceptance.test.sh A3 A9      run the named ones
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN="$(cd "$HERE/../../plugins/dagents" && pwd)"
REPO_ROOT="$(cd "$PLUGIN/../.." && pwd)"
S="$PLUGIN/scripts"
REFS="$PLUGIN/reference"
ONLY=" $* "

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
matches() { # matches <name> <haystack> <ERE>
  if grep -qE -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       no match: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
unmatched() { # unmatched <name> <haystack> <ERE>
  if grep -qE -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected match: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}
selected() { [ "$ONLY" = "  " ] || [[ "$ONLY" == *" $1 "* ]]; }

TMP="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"; mkdir -p "$HOME/.claude"
unset CLAUDE_CONFIG_DIR CODEX_HOME AR_SESSION DAGENTS_BUDGET DR_SUPERPOWERS_BUDGET CLAUDE_PROJECT_DIR XDG_STATE_HOME
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 DAGENTS_NO_SETTINGS=1 MSYS_NO_PATHCONV=1
export DAGENTS_CODEX_SESSION_DIR="$TMP/codex-sessions" CLAUDE_CODE_SESSION_ID=inline-only-execution-acceptance
printf '%s\n' '#!/usr/bin/env bash' 'echo "codex-gate usable=false reason=off review=false lane=false resets_at=- source=cache"' > "$TMP/gate-stub"
export TASK_STEP_CODEX_GATE="$TMP/gate-stub"
TIMEOUT_BIN=$(command -v timeout)

# ----------------------------------------------------------------- fixtures
REPO="$TMP/repo"
git init -q -b work "$REPO"
git -C "$REPO" config user.name t
git -C "$REPO" config user.email t@example.invalid
mkdir -p "$REPO/docs/plans"
printf '# Spec\n' > "$REPO/docs/spec.md"
g() { git -C "$REPO" "$@"; }

hdr() { # hdr <execution text> [extra header line] — a Claude plan header through the Task index
  cat <<EOF
# Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: the skill the **Execution:** line names.

**Goal:** Demo.

**Spec:** \`docs/spec.md\`

**Execution:** $1

${2:+$2

}**Task check:** \`bash quick.sh\` — gate 1 has Tier: task

**Integration check:** \`bash test.sh\`

**CI:** none

**Plan review:** 2026-09-12 — dagents:judge-fable — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)

## Global Constraints

- Bash only.

## Contracts

None

## Assumptions (evidence)

- None.

## Task index

EOF
}
agent_for() { # the assignment table, by total
  case $1 in
    0|1|2) echo dagents:impl-sonnet-low ;;
    3|4) echo dagents:impl-sonnet-medium ;;
    5) echo dagents:impl-sonnet-high ;;
    *) echo dagents:impl-opus-high ;;
  esac
}
# plan <execution text> <spec of each task: "files spec coupling risk[ executor]">... — writes the plan on stdout
plan() {
  local exec=$1; shift
  local par=""
  if [ "${1:-}" = "--parallelism" ]; then par=$2; shift 2; fi
  hdr "$exec" "$par"
  local i=1 t
  for t in "$@"; do printf '%d. Thing %d\n' "$i" "$i"; i=$((i + 1)); done
  i=1
  local f s c r ex total
  for t in "$@"; do
    read -r f s c r ex <<<"$t"
    total=$((f + s + c + r))
    printf '\n### Task %d: Thing %d\n\n**Files:**\n- Create: `f%d.txt`\n\n' "$i" "$i" "$i"
    printf '**Implementer:** %s\n' "$(agent_for "$total")"
    [ -z "$ex" ] || printf '**Executor:** %s\n' "$ex"
    printf '**Evaluation:** files %d - spec %d - coupling %d - risk %d = %d\n\n' "$f" "$s" "$c" "$r" "$total"
    printf -- '- [ ] **Step 1: Write the failing test**\n\n```bash\necho hi\n```\n'
    i=$((i + 1))
  done
}
HEAVY6="1 2 1 2"   # total 6, risk 2
HEAVY8="2 1 2 3"   # total 8, risk 3
T5="1 1 1 2"       # total 5
T3R3="0 0 0 3"     # total 3, risk 3
T3R2="0 1 0 2"     # total 3, risk 2
T1="0 0 1 0"       # total 1

lint() { # lint <plan> — sets lout, lrc
  lout=$(cd "$REPO" && "$TIMEOUT_BIN" 120 bash "$S/plan-lint" "$1" --no-probe 2>&1); lrc=$?
  lout=${lout//$'\r'/}
}
delegated() { (cd "$REPO" && "$TIMEOUT_BIN" 60 bash -c '. "$1"; plan_delegated "$2"' _ "$S/lib/plan.sh" "$1") 2>&1 | tr -d '\r'; }
brief() { # brief <plan> <n> <out>
  (cd "$REPO" && "$TIMEOUT_BIN" 60 bash "$S/task-brief" "$1" "$2" "$3" >/dev/null 2>&1)
}
mk() { # mk <name> <plan args...> — writes $REPO/docs/plans/<name>.md and echoes its path
  local name=$1; shift
  plan "$@" > "$REPO/docs/plans/$name.md"
  printf '%s\n' "$REPO/docs/plans/$name.md"
}
nows() { tr -s ' \t' ' ' <<<"$1"; }

# ----------------------------------------------------------------------- A1
if selected A1; then
  P=$(mk a1 'inline — claude --model opus --effort high — every task is heavy' "$HEAVY6" "$HEAVY8" "1 1 1 3")
  lint "$P"
  check "all-heavy plan on inline opus/high: exit 0" "$lrc" "0"
  unmatched "no WARN or ERROR on any header line" "$lout" '^(WARN|ERROR) header'
  unmatched "no WARN or ERROR anywhere" "$lout" '^(WARN|ERROR) '
fi

# ----------------------------------------------------------------------- A2
if selected A2; then
  P=$(mk a2 'inline — claude --model sonnet --effort high — x' "$HEAVY6" "$T1")
  lint "$P"
  check "total 6 on inline sonnet/high: exit 1" "$lrc" "1"
  matches "the model-floor ERROR names the model and opus" "$lout" '^ERROR header: .*model.*opus|^ERROR header: .*opus.*model'
  P=$(mk a2b 'inline — claude --model sonnet --effort high — x' "$T5" "$T1")
  lint "$P"
  unmatched "highest total 5 on sonnet/high has no header ERROR" "$lout" '^ERROR header'
  P=$(mk a2c 'inline — claude --model opus --effort high — x' "$HEAVY6" "$T1")
  lint "$P"
  unmatched "highest total 6 on opus/high has no header ERROR" "$lout" '^ERROR header'
fi

# ----------------------------------------------------------------------- A3
if selected A3; then
  P=$(mk a3a 'subagent — claude --model sonnet --effort high — x' --parallelism '**Parallelism:** sequential — one task at a time' "$T1" "$T1" "$T1")
  lint "$P"
  check "subagent plan with no heavy task: exit 0" "$lrc" "0"
  unmatched "no deprecation WARN" "$lout" 'deprecated'
  unmatched "no majority-rule warning (no heavy task)" "$lout" 'heavy'
  unmatched "no ERROR (no heavy task)" "$lout" '^ERROR'
  P=$(mk a3b 'subagent — claude --model sonnet --effort high — x' --parallelism '**Parallelism:** sequential — one task at a time' "$HEAVY6" "$T1")
  lint "$P"
  check "subagent plan with a heavy minority: exit 0" "$lrc" "0"
  unmatched "no deprecation WARN (heavy minority)" "$lout" 'deprecated'
  unmatched "no majority-rule warning (heavy minority)" "$lout" 'heavy'
  unmatched "no ERROR (heavy minority)" "$lout" '^ERROR'
  P=$(mk a3c 'subagent — claude --model sonnet --effort high — x' --parallelism '**Parallelism:** sequential — one task at a time' "$HEAVY6" "$HEAVY8")
  lint "$P"
  check "subagent plan with every task heavy: exit 0" "$lrc" "0"
  unmatched "no deprecation WARN (all heavy)" "$lout" 'deprecated'
  unmatched "no majority-rule warning (all heavy)" "$lout" 'heavy'
  unmatched "no ERROR (all heavy)" "$lout" '^ERROR'
fi

# ----------------------------------------------------------------------- A4
if selected A4; then
  P=$(mk a4 'inline — claude --model opus --effort high — x' "$HEAVY6" "$T1" "$T3R3" "$HEAVY8")
  check "plan_delegated prints nothing for heavy tasks without Executor lines" "$(delegated "$P")" ""
  for n in 1 3 4; do
    brief "$P" "$n" "$TMP/a4-brief-$n.md"
    [ -s "$TMP/a4-brief-$n.md" ] || printf 'FAIL - A4: task-brief wrote no brief for task %s\n' "$n"
    unmatched "task $n's brief has no Dispatch: delegated line" "$(cat "$TMP/a4-brief-$n.md" 2>/dev/null)" '^\*\*Dispatch:\*\* delegated'
  done
  (cd "$REPO" && "$TIMEOUT_BIN" 60 bash "$S/task-brief" --header "$P" "$TMP/a4-header.md" >/dev/null 2>&1)
  unmatched "the header has no Dispatch: delegated line" "$(cat "$TMP/a4-header.md" 2>/dev/null)" '^\*\*Dispatch:\*\* delegated'
fi

# ----------------------------------------------------------------------- A5
if selected A5; then
  P=$(mk a5 'inline — claude --model opus --effort high — x' "$HEAVY6" "$T3R3" "0 1 1 3")
  brief "$P" 2 "$TMP/a5-2.md"
  check "a risk-3 task's brief has the Review line second" "$(sed -n 2p "$TMP/a5-2.md" | tr -d '\r')" '**Review:** per-task — risk 3'
  brief "$P" 3 "$TMP/a5-3.md"
  check "another risk-3 task's brief has the Review line second" "$(sed -n 2p "$TMP/a5-3.md" | tr -d '\r')" '**Review:** per-task — risk 3'
  brief "$P" 1 "$TMP/a5-1.md"
  [ -s "$TMP/a5-1.md" ] || printf 'FAIL - A5: task-brief wrote no brief for task 1\n'
  unmatched "a total-6 risk-2 task's brief has no Review: per-task line" "$(cat "$TMP/a5-1.md" 2>/dev/null)" '^\*\*Review:\*\* per-task'
  unmatched "a total-6 risk-2 task's second line is not a Review line" "$(sed -n 2p "$TMP/a5-1.md" 2>/dev/null)" '^\*\*Review:\*\*'
fi

# ----------------------------------------------------------------------- A6
if selected A6; then
  P=$(mk a6 'inline — claude --model opus --effort high — x' "$T1 codex" "$HEAVY6 codex" "$HEAVY8" "$T1")
  check "plan_delegated prints each executor task, heavy or not" "$(delegated "$P")" "$(printf '1\texecutor\n2\texecutor')"
fi

# ----------------------------------------------------------------------- A7
if selected A7; then
  out=$(cd "$REPO" && "$TIMEOUT_BIN" 60 bash "$S/dagents-config" get executionStrategy 2>&1); rc=$?
  check "get executionStrategy exits 0" "$rc" "0"
  check "get executionStrategy prints sequential" "$out" "sequential"
  out=$(cd "$REPO" && "$TIMEOUT_BIN" 60 bash "$S/dagents-config" workflow 2>&1); rc=$?
  check "workflow exits 0" "$rc" "0"
  check "workflow prints nothing" "$out" ""
fi

# ----------------------------------------------------------------------- A8
if selected A8; then
  check "agents/drafter-sonnet.md does not exist" "$([ -e "$PLUGIN/agents/drafter-sonnet.md" ] && echo exists || echo absent)" "absent"
  check "agents/scout-sonnet.md does not exist" "$([ -e "$PLUGIN/agents/scout-sonnet.md" ] && echo exists || echo absent)" "absent"
fi

# ----------------------------------------------------------------------- A9
if selected A9; then
  # The covering pair is the inline rule, which applies under executionMode=inline.
  mkdir -p "$TMP/inline-home/.dagents"; printf '{"executionMode":"inline"}\n' > "$TMP/inline-home/.dagents/config.json"
  rev() { (cd "$REPO" && HOME="$TMP/inline-home" DAGENTS_NO_SETTINGS= "$TIMEOUT_BIN" 60 bash "$S/plan-revise" "$1" 2>&1) | tr -d '\r' | grep '^recommend' | tr -s ' '; }
  P=$(mk a9a 'inline — claude --model sonnet --effort high — x' "$HEAVY6" "$T3R2")
  check "hardest task total 6, no executor: opus/high, nothing delegated" "$(rev "$P")" "recommend execution=inline model=opus effort=high delegated=0/2"
  P=$(mk a9b 'inline — claude --model sonnet --effort high — x' "$T5" "$T3R2" "$HEAVY8 codex")
  check "an executor task is the only one counted as delegated and does not set the pair" "$(rev "$P")" "recommend execution=inline model=sonnet effort=high delegated=1/3"
  P=$(mk a9c 'inline — claude --model sonnet --effort medium — x' "$T3R3")
  check "hardest task total 3 risk 3: effort high" "$(rev "$P")" "recommend execution=inline model=sonnet effort=high delegated=0/1"
fi

# ---------------------------------------------------------------------- A12
if selected A12; then
  codex_plan() { # codex_plan <execution pair> — one heavy task (weighted 7: astra / medium) and one light
    cat <<EOF
# Codex Demo Plan

Host: codex
Routing policy: codex-v5

**Goal:** Demo.

**Spec:** docs/spec.md

**Execution:** inline — codex $1 — native pair

**Task check:** \`bash quick.sh\` — gate 1 has Tier: task

**Integration check:** \`bash test.sh\`

**CI:** none

**Plan review:** 2026-09-12 — codex gpt-6.2-astra / high — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)

## Global Constraints

- None.

## Contracts

None

## Assumptions (evidence)

- None.

## Task index

1. One
2. Two

### Task 1: One

**Files:**
- Create: \`b.txt\`

**Implementer:** codex gpt-6.2-sol / low
**Evaluation:** files=1, spec=1, coupling=1, risk=0; weighted routing score=3
**Assignment source:** rubric

### Task 2: Two

**Files:**
- Create: \`c.txt\`

**Implementer:** codex gpt-6.2-astra / medium
**Evaluation:** files=1, spec=1, coupling=1, risk=2; weighted routing score=7
**Assignment source:** rubric
EOF
  }
  codex_plan 'gpt-6.2-astra / medium' > "$REPO/docs/plans/a12a.md"
  sed 's/risk=2; weighted routing score=7/risk=3; weighted routing score=9/' "$REPO/docs/plans/a12a.md" > "$REPO/docs/plans/risk.md"
  brief "$REPO/docs/plans/risk.md" 2 "$TMP/native-risk.md"
  check "a recovered native risk-3 brief routes to per-task review" "$(sed -n 2p "$TMP/native-risk.md")" '**Review:** per-task — risk 3'
  brief "$REPO/docs/plans/risk.md" 1 "$TMP/native-low.md"
  unmatched "a low-risk native task has no per-task review marker" "$(cat "$TMP/native-low.md")" '^\*\*Review:\*\*'
  lint "$REPO/docs/plans/a12a.md"
  check "inline Codex plan, pair at the highest score: exit 0" "$lrc" "0"
  unmatched "no ERROR (pair at the highest score)" "$lout" '^ERROR'
  codex_plan 'gpt-6.2-astra / high' > "$REPO/docs/plans/a12b.md"
  lint "$REPO/docs/plans/a12b.md"
  check "inline Codex plan, pair above the highest score: exit 0" "$lrc" "0"
  unmatched "no ERROR (pair above the highest score)" "$lout" '^ERROR'
fi

# ---------------------------------------------------------------------- A14
if selected A14; then
  P=$(mk p 'inline — claude --model opus --effort high — x' "$T5" "$T3R3")
  g add -A && g commit -qm init
  start=$(cd "$REPO" && "$TIMEOUT_BIN" 120 bash "$S/task-step" start "$P" 2 --inline 2>&1); rc=$?
  start=${start//$'\r'/}
  check "task-step start 2 --inline exits 0" "$rc" "0"
  step=$(find "$REPO/.dagents" -name 'task-2-step.json' 2>/dev/null | head -n 1)
  check "step state task-2-step.json is written" "$([ -n "$step" ] && echo yes || echo no)" "yes"
  ws=$(dirname "${step:-$REPO/.dagents/none}")
  check "no dispatch file is written" "$(find "$REPO/.dagents" -name '*dispatch*' 2>/dev/null | wc -l | tr -d ' ')" "0"
  unmatched "the ledger has no agent-named line for task 2" "$(cat "$ws/progress.md" 2>/dev/null)" '^Task 2: implementer '
  printf 'x\n' > "$REPO/f2.txt"; g add -A && g commit -qm "task 2"
  rev=$(cd "$REPO" && "$TIMEOUT_BIN" 120 bash "$S/task-step" review "$P" 2 2>&1); rc=$?
  rev=${rev//$'\r'/}
  check "task-step review 2 exits 0" "$rc" "0"
  matches "task-step review routes a seat" "$rev" '^seat: [^ ]*judge[^ ]*'
  L="$ws/progress.md"
  base=$(g rev-parse --short=7 HEAD~1)
  head=$(g rev-parse --short=7 HEAD)
  {
    printf '# SDD ledger — plan: docs/plans/p.md\n'
    printf 'Task 1: implementer inline (assigned; base %s)\n' "$base"
    printf 'Task 1: complete (commits %s..%s, unreviewed) — done: x; verified: bash test.sh → pass; remaining: none; discovered: none; assumptions: none\n' "$base" "$head"
    printf 'Task 2: implementer inline (assigned; base %s)\n' "$base"
    printf 'Task 2: fix round 1/2 (1 addressed, 0 open — a one-liner; commits %s..%s; session)\n' "$base" "$head"
  } > "$L"
  nx=$(cd "$REPO" && "$TIMEOUT_BIN" 60 bash "$S/next-step" "$P" 2>&1 | tr -d '\r')
  has "after the fix-round line task 2 is still open" "$nx" 'Resume at Task 2'
  printf 'Task 2: complete (commits %s..%s, review clean; scores spec 3 / scope 3 / verification 3 / quality 3, seat dagents:judge-opus) — done: x; verified: bash test.sh → pass; remaining: none; discovered: none; assumptions: none\n' "$base" "$head" >> "$L"
  nx=$(cd "$REPO" && "$TIMEOUT_BIN" 60 bash "$S/next-step" "$P" 2>&1 | tr -d '\r')
  has "with the reviewed complete line next-step reads every task complete" "$nx" 'all 2 tasks complete'
  unmatched "next-step no longer resumes task 2" "$nx" 'Resume at Task'
fi

# ---------------------------------------------------------------------- A15
if selected A15; then
  P=$(mk a15a 'inline — claude --model sonnet --effort medium — x' "$T3R3")
  lint "$P"
  check "total 3 risk 3 at effort medium: exit 1" "$lrc" "1"
  matches "the effort-floor ERROR names effort high" "$lout" '^ERROR header: .*--effort high'
  P=$(mk a15b 'inline — claude --model sonnet --effort high — x' "$T3R3")
  lint "$P"
  unmatched "the same plan at effort high has no header ERROR" "$lout" '^ERROR header'
  P=$(mk a15c 'inline — claude --model sonnet --effort medium — x' "$T3R2")
  lint "$P"
  unmatched "total 3 risk 2 at effort medium has no header ERROR" "$lout" '^ERROR header'
fi

# ---------------------------------------------------------------------- A16
if selected A16; then
  P=$(mk a16 'inline — claude --model opus --effort high — x' "$HEAVY6" "$T1" "$T3R3" "$T5")
  (cd "$REPO" && "$TIMEOUT_BIN" 60 bash "$S/task-brief" --header "$P" "$TMP/a16-header.md" >/dev/null 2>&1)
  last=$(tr -d '\r' < "$TMP/a16-header.md" | awk 'NF { l = $0 } END { print l }')
  matches "the header ends with a Heavy line" "$last" '^\*\*Heavy:\*\* '
  has "the Heavy line names the total-6 task with its score" "$last" 'Task 1 (total 6, risk 2)'
  has "the Heavy line names the risk-3 task" "$last" 'Task 3 (total 3, risk 3)'
  has "the Heavy line names the total-5 task" "$last" 'Task 4 (total 5, risk 2)'
  unmatched "the Heavy line leaves out the light task" "$last" 'Task 2'
fi

# ---------------------------------------------------------------------- A19
if selected A19; then
  lane=$(tr -d '\r' < "$REFS/executor-lane.md")
  has "executor-lane.md names the handback line" "$lane" 'HANDBACK to inline'
fi

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
