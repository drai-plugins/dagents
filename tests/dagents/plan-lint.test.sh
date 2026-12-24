#!/usr/bin/env bash
# plan-lint is the one mechanical checker for plan shape; each fixture below
# pins one finding class so a planner of any size gets the same verdict.
set -uo pipefail
# Usage:
#   bash plan-lint.test.sh          run every part
#   bash plan-lint.test.sh two      run the named parts only
# scripts/suites.mjs runs the parts as separate jobs.
ALL="one two"
sel=""
for n in "$@"; do
  case " $ALL " in
    *" $n "*) sel="$sel $n" ;;
    *) printf 'plan-lint.test.sh: unknown part %s (parts: %s)\n' "$n" "$ALL" >&2; exit 2 ;;
  esac
done
[ $# -gt 0 ] || sel=$ALL
want() { case " $sel " in *" $1 "*) return 0 ;; esac; return 1; }

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LINT="$HERE/../../plugins/dagents/scripts/plan-lint"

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
  if grep -qF -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected: [%s]\n' "$1" "$3"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
cd "$TMP"
# Every case reads this home, never the developer's ~/.dagents; the name-key
# cases below set their own.
export HOME="$TMP/home"
mkdir -p "$HOME"
mkdir -p docs
printf '# Spec\n' > docs/spec.md
printf '# Program\n' > docs/program.md
# The lane probe reads this session's Codex gate file. A fixed session id and a
# temporary directory keep the machine's real session state out of every case.
export DAGENTS_CODEX_SESSION_DIR="$TMP/sessions" CLAUDE_CODE_SESSION_ID=plan-lint-test
lane_surface() { # lane_surface <true|false>
  mkdir -p "$DAGENTS_CODEX_SESSION_DIR"
  printf '{"session_id":"plan-lint-test","usable":true,"review":false,"lane":%s}\n' "$1" \
    > "$DAGENTS_CODEX_SESSION_DIR/plan-lint-test.json"
}
lane_surface true
# Stub rosters for the lane probe. Every case uses one, so no case depends on
# whether Codex is installed on the machine running the suite.
cat > usable.sh <<EOF
printf 'called\n' >> "$TMP/probe-calls"
echo '[{"id":"codex","usable":true,"reason":null}]'
EOF
cat > unusable.sh <<EOF
printf 'called\n' >> "$TMP/probe-calls"
echo '[{"id":"codex","usable":false,"reason":"present but not authenticated; run codex login"}]'
EOF
export PLAN_LINT_ROSTER="$TMP/unusable.sh"
calls() { cat "$TMP/probe-calls" 2>/dev/null | grep -c called; }

claude_plan() {
  cat <<'EOF'
# Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: the skill the **Execution:** line names.

**Goal:** Demo.

**Spec:** `docs/spec.md`

**Execution:** subagent — `claude --model sonnet --effort high` — Task 2 scores 4

**Program:** `docs/program.md` — sub-project 1 of 2 — next: Second part

**Task check:** `bash quick.sh` — gate 1 has Tier: task

**Integration check:** `bash test.sh`

**CI:** none

**Plan review:** 2026-09-12 — dagents:judge-fable — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)

## Global Constraints

- Bash only.

## Contracts

None

## Assumptions (evidence)

- None.

## Task index

1. First thing
2. Second thing

### Task 1: First thing

**Files:**
- Create: `a.txt`

**Implementer:** dagents:impl-sonnet-low
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1

- [ ] **Step 1: Write the failing test**

```bash
# a fenced TODO is only a warning
echo hi
```

### Task 2: Second thing

**Files:**
- Modify: `a.txt`

**Implementer:** dagents:impl-sonnet-medium
**Evaluation:** files 0 - spec 1 - coupling 1 - risk 2 = 4
**Approach:** inline - skip 2: follows the pattern

- [ ] **Step 1: Write the failing test for the `TODO` column**
EOF
}

codex_plan() {
  cat <<'EOF'
# Codex Demo Plan

Host: codex
Routing policy: codex-v5

**Goal:** Demo.

**Spec:** docs/spec.md

**Execution:** subagent — codex gpt-6.2-sol / high — native pair

**Task check:** `bash quick.sh` — gate 1 has Tier: task

**Integration check:** `bash test.sh`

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

### Task 1: One

**Files:**
- Create: `b.txt`

**Implementer:** codex gpt-6.2-sol / low
**Evaluation:** files=1, spec=1, coupling=1, risk=0; weighted routing score=3
**Assignment source:** rubric
EOF
}

lint() { # lint <file> [args...]; sets out and status
  out=$(bash "$LINT" "$@" 2>&1); status=$?
}
variant() { # variant <name> <sed expression> — the Claude plan with one edit
  claude_plan | sed -E "$2" > "$1"
}

if want one; then
# --- clean plans ---
claude_plan > clean.md
lint clean.md
check "clean Claude plan: exit 0" "$status" "0"
has "clean Claude plan: summary" "$out" "plan-lint: 0 errors, 1 warnings"
lacks "a subagent plan gets no deprecation warning" "$out" "deprecated"
lacks "a plan with no heavy task gets no delegation note" "$out" "NOTE header"
has "fenced TODO is a warning" "$out" "WARN Task 1: placeholder: # a fenced TODO is only a warning"
lacks "inline-code TODO is not a finding" "$out" 'for the `TODO` column'
codex_plan > codex.md
lint codex.md
check "clean Codex plan: exit 0" "$status" "0"
check "clean Codex plan: summary" "$out" "plan-lint: 0 errors, 0 warnings"
codex_out=$out
codex_plan | sed 's/Assignment source:\*\* rubric/Assignment source:** human/; s/Implementer:\*\* codex gpt-6.2-sol \/ low/Implementer:** dagents:impl-sonnet-medium/' > native-pin.md
lint native-pin.md
check "a Claude implementer cannot be a native human pin" "$status" "1"
has "invalid human pin names the required pair syntax" "$out" "Implementer does not match 'codex <model> / <effort>'"
sed 's/dagents:impl-sonnet-medium/codex gpt-5.6-older \/ low/' native-pin.md > old-pin.md
sed 's/codex gpt-5.6-older \/ low/codex gpt-5.6-older \/ low`/' old-pin.md > malformed-pin.md
lint malformed-pin.md
check "a trailing delimiter cannot be part of a native pair" "$status" "1"
lint old-pin.md
check "a valid older human pin needs no rubric rank" "$out" "plan-lint: 0 errors, 0 warnings"
codex_plan | sed "s/^Host: codex\$/Host:$(printf '\t')codex/" > codex-tab.md
lint codex-tab.md
check "a tab after Host: still reads as a codex plan" "$out" "$codex_out"
codex_plan | sed 's/^Host: codex$/Host:tcodex/' > codex-t.md
lint codex-t.md
lacks "Host:tcodex does not read as a codex plan: not the codex verdict" "$out" "plan-lint: 0 errors, 0 warnings"

# --- usage ---
lint nope.md
check "missing file: exit 2" "$status" "2"
lint clean.md --bogus x
check "bad flag: exit 2" "$status" "2"

# --- header ---
variant v1.md '/^## Contracts$/d'
lint v1.md
check "missing section: exit 1" "$status" "1"
has "missing section: named" "$out" "ERROR header: missing '## Contracts' section"
variant wt-setup.md 's/^(\*\*Integration check:\*\* .*)$/\1\n\n**Worktree setup:** `git worktree add ..\/x -b y \&\& npm ci`/'
lint wt-setup.md
check "worktree setup creates a worktree: the fixture holds the line, exit 1" "$(grep -cxF '**Worktree setup:** `git worktree add ../x -b y && npm ci`' wt-setup.md):$status" "1:1"
has "worktree setup creates a worktree: named" "$out" 'ERROR header: **Worktree setup:** runs `worktree add`; the line is what a fresh worktree runs before its tests, never a command that creates one'
variant wt-setup-ok.md 's/^(\*\*Integration check:\*\* .*)$/\1\n\n**Worktree setup:** `npm ci`/'
lint wt-setup-ok.md
check "worktree setup creates a worktree: the npm ci fixture holds its line" "$(grep -cxF '**Worktree setup:** `npm ci`' wt-setup-ok.md)" "1"
lacks "worktree setup creates a worktree: npm ci is not refused" "$out" "**Worktree setup:** runs"
variant spec-in-task.md '/^\*\*Spec:\*\* `docs\/spec.md`$/d; s/^(### Task 1: First thing)$/\1\n\n**Spec:** `docs\/spec.md`/'
lint spec-in-task.md
has "a Spec line inside a task does not stand in for the header's" "$out" "ERROR header: missing **Spec:** line"
variant axis08.md 's/^(\*\*Evaluation:\*\*) files 0 - spec 0 - coupling 1 - risk 0 = 1$/\1 files 08 - spec 0 - coupling 1 - risk 0 = 9/; s/risk 2 = 4$/risk 2 = 5/'
out=$(bash "$LINT" axis08.md 2>"$TMP/axis08.err")
has "an 08 axis is an axis error, not a shell error" "$out" "ERROR Task 1: each axis must be 0-3"
has "an 08 axis: the next task is still checked" "$out" "ERROR Task 2: scores sum to 4, not 5"
lacks "an 08 axis: no shell arithmetic error" "$(cat "$TMP/axis08.err")" "value too great for base"
variant v2.md 's#`docs/spec.md`#`docs/nope.md`#'
lint v2.md
has "missing Spec path" "$out" "ERROR header: Spec path does not exist: docs/nope.md"
variant v3.md 's/^2\. Second thing$/2. Second/'
lint v3.md
has "index mismatch" "$out" "ERROR header: Task index does not match the task headings"
variant v4.md 's/^### Task 2: Second thing$/### Second thing (Task 2)/'
lint v4.md
has "malformed heading (Task N) suffix" "$out" "ERROR header: malformed task heading: ### Second thing (Task 2)"
variant v5.md 's/^### Task 2: Second thing$/### task 2: Second thing/'
lint v5.md
has "malformed heading lowercase" "$out" "ERROR header: malformed task heading: ### task 2: Second thing"
variant v5c.md '/^## Task index$/,/^2\. Second thing$/d'
lint v5c.md
check "a missing Task index is one error" "$(grep -c 'Task index' <<<"$out")" "1"
variant v5d.md 's/^## Task index$/## Task index  /'
lint v5d.md
lacks "a heading with trailing blanks is still found" "$out" "Task index"
variant v5b.md 's/^### Task 2: Second thing$/### Task 2b: Second thing/'
lint v5b.md
has "malformed heading with a letter after the number" "$out" "ERROR header: malformed task heading: ### Task 2b: Second thing"
variant v6.md 's/^- \[ \] \*\*Step 1: Write the failing test\*\*$/#### Step 1: Run Task 2 tests/'
lint v6.md
lacks "a step heading mentioning a task is not a finding" "$out" "malformed task heading"
variant v7.md 's/^### Task 2: Second thing$/### Task 3: Second thing/; s/^2\. Second thing$/3. Second thing/'
lint v7.md
has "non-contiguous numbers" "$out" "ERROR header: task numbers must run 1..N in order: found Task 3 at position 2"
variant v8.md 's/^\*\*Execution:\*\* .*/**Execution:** subagent — `claude --model gpt --effort high` — x/'
lint v8.md
has "Execution grammar" "$out" "ERROR header: Execution line does not match"
variant v9.md 's/^\*\*Execution:\*\* .*/**Execution:** inline -- claude --model sonnet --effort medium -- all small/'
lint v9.md
lacks "inline at total 4 needs no opus" "$out" "needs --model opus"
lacks "inline at total 4 runs at effort medium" "$out" "inline execution needs --effort"
lacks "double-hyphen separators and bare command parse" "$out" "Execution line does not match"
variant v9b.md 's/^\*\*Execution:\*\* .*/**Execution:** inline — `claude --model opus --effort high` — Task 2 scores 4/'
lint v9b.md
lacks "inline at total 4 on opus is clean" "$out" "ERROR header: inline"
variant v9c.md 's/^\*\*Execution:\*\* .*/**Execution:** inline — `claude --model opus --effort low` — x/; s/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 1 - spec 1 - coupling 1 - risk 2 = 5/; s/impl-sonnet-medium$/impl-sonnet-high/'
lint v9c.md
has "a total-5 task needs effort high" "$out" "ERROR header: inline execution needs --effort high or above (effort low)"
variant v9c2.md 's/^\*\*Execution:\*\* .*/**Execution:** inline — `claude --model sonnet --effort high` — x/; s/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 1 - spec 1 - coupling 1 - risk 2 = 5/; s/impl-sonnet-medium$/impl-sonnet-high/'
lint v9c2.md
check "a heavy minority inline at effort high: exit 0" "$status" "0"
lacks "the model follows the tasks the session implements" "$out" "needs --model opus"
variant v9d.md 's/^\*\*Execution:\*\* .*/**Execution:** inline — `claude --model opus --effort low` — x/; s/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 0 - spec 0 - coupling 1 - risk 3 = 4/'
lint v9d.md
has "risk 3 inline needs effort high" "$out" "ERROR header: inline execution needs --effort high or above (effort low)"
variant v9j.md 's/^\*\*Execution:\*\* .*/**Execution:** inline — `claude --model opus --effort high` — x/; s/^\*\*Implementer:\*\* dagents:impl-sonnet-medium$/#### Part A: left half\n\n**Files:**\n- Modify: `a.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\n#### Part B: right half\n\n**Files:**\n- Modify: `b.txt`\n\n**Implementer:** dagents:impl-sonnet-high\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 3 = 5/; /^\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 2 = 4$/d; /^\*\*Approach:\*\* inline - skip 2: follows the pattern$/d'
lint v9j.md
check "a split task with a heavy part inline at effort high: exit 0" "$status" "0"
variant v9h.md 's/^\*\*Execution:\*\* .*/**Execution:** inline — `claude --model opus --effort high` — x/; s/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 1 - spec 0 - coupling 1 - risk 3 = 5/; s/impl-sonnet-low$/impl-sonnet-high/; s/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 1 - spec 1 - coupling 1 - risk 2 = 5/; s/impl-sonnet-medium$/impl-sonnet-high/'
lint v9h.md
variant v9i.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 1 - spec 0 - coupling 1 - risk 3 = 5/; s/impl-sonnet-low$/impl-sonnet-high/; s/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 1 - spec 1 - coupling 1 - risk 2 = 5/; s/impl-sonnet-medium$/impl-sonnet-high/'
lint v9i.md
codex_plan | sed -E 's/^\*\*Execution:\*\* subagent/**Execution:** inline/; s/risk=0; weighted routing score=3/risk=3; weighted routing score=9/' > codex-inline.md
lint codex-inline.md
lacks "a Codex-host plan gets no delegation note" "$out" "NOTE header"
has "a Codex inline pair below the highest score errors" "$out" "ERROR header: inline Execution rank 5 is below the highest task score 9"
codex_plan | sed -E 's#^\*\*Execution:\*\* subagent — codex gpt-6.2-sol / high#**Execution:** inline — codex gpt-6.2-astra / xhigh#; s#^\*\*Implementer:\*\* codex gpt-6.2-sol / low#**Implementer:** codex gpt-6.2-astra / xhigh#; s/risk=0; weighted routing score=3/risk=3; weighted routing score=9/' > codex-inline-heavy-fit.md
lint codex-inline-heavy-fit.md
check "a heavy Codex inline plan at its rank: exit 0" "$status" "0"
lacks "a heavy Codex inline plan at its rank lints without error" "$out" "ERROR"
codex_plan | sed -E 's#^\*\*Execution:\*\* subagent — codex gpt-6.2-sol / high#**Execution:** subagent — codex gpt-6.2-astra / high#' > codex-sub-astra.md
lint codex-sub-astra.md
check "Codex subagent on Astra: exit 0" "$status" "0"
has "Codex subagent on Astra warns" "$out" "WARN header: subagent Execution line should be codex gpt-6.2-sol / high"
codex_plan | sed -E 's#^\*\*Execution:\*\* subagent — codex gpt-6.2-sol / high#**Execution:** inline — codex gpt-6.2-sol / low#' > codex-inline-fit.md
lint codex-inline-fit.md
check "Codex inline at the highest score: clean" "$out" "plan-lint: 0 errors, 0 warnings"
codex_plan | sed -E 's#^\*\*Execution:\*\* subagent — codex gpt-6.2-sol / high#**Execution:** inline — codex gpt-6.2-astra / high#' > codex-inline-over.md
lint codex-inline-over.md
check "Codex inline above the highest score: exit 0" "$status" "0"
has "Codex inline above the highest score warns" "$out" "WARN header: inline Execution rank 8 is above the highest task score 3"
codex_plan | sed -E 's#^\*\*Execution:\*\* subagent — codex gpt-6.2-sol / high#**Execution:** inline — codex gpt-6.2-astra / max#' > codex-inline-reserve.md
lint codex-inline-reserve.md
has "Codex inline on a reserve pair warns" "$out" "WARN header: inline Execution pair codex gpt-6.2-astra / max is a reserve tier; the highest task score is 3"

# --- R5: no task is delegated for its score, heavy or total 4 -------------
ev() { # ev <total> — "<agent> <evaluation>" for a lint-clean task at that total
  case $1 in
    0) echo 'impl-sonnet-low files 0 - spec 0 - coupling 0 - risk 0 = 0' ;;
    1) echo 'impl-sonnet-low files 0 - spec 0 - coupling 1 - risk 0 = 1' ;;
    2) echo 'impl-sonnet-low files 0 - spec 1 - coupling 1 - risk 0 = 2' ;;
    3) echo 'impl-sonnet-medium files 1 - spec 1 - coupling 1 - risk 0 = 3' ;;
    4) echo 'impl-sonnet-medium files 0 - spec 1 - coupling 1 - risk 2 = 4' ;;
    5) echo 'impl-sonnet-high files 1 - spec 1 - coupling 1 - risk 2 = 5' ;;
  esac
}
tplan() { # tplan <file> <mode> <model> <effort> <total ...> — one clean task per total
  local f=$1 mode=$2 model=$3 effort=$4 i=0 t e; shift 4
  {
    printf '# Mode Plan\n\n**Goal:** Demo.\n\n**Spec:** `docs/spec.md`\n\n'
    printf '**Execution:** %s — `claude --model %s --effort %s` — x\n\n' "$mode" "$model" "$effort"
    printf '**Plan review:** 2026-09-17 — dagents:judge-opus — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)\n\n'
    printf '## Global Constraints\n\n- Bash only.\n\n## Contracts\n\nNone\n\n## Assumptions (evidence)\n\n- None.\n\n## Task index\n\n'
    for t in "$@"; do i=$((i + 1)); printf '%s. Step %s\n' "$i" "$i"; done
    i=0
    for t in "$@"; do
      i=$((i + 1)); e=$(ev "$t")
      printf '\n### Task %s: Step %s\n\n**Files:**\n- Modify: `f%s.txt`\n\n**Implementer:** dagents:%s\n**Evaluation:** %s\n' \
        "$i" "$i" "$i" "${e%% *}" "${e#* }"
    done
  } > "$f"
}
tplan r1.md inline sonnet high 1 4 1 1 1 1
lint r1.md
check "one total-4 task in six on sonnet high: exit 0" "$status" "0"
lacks "one total-4 task in six is not delegated" "$out" "NOTE header"
lacks "a self-implemented total-4 task needs no Opus session" "$out" "needs --model opus"
tplan r3.md inline sonnet high 4 4 4 1 1 1
lint r3.md
lacks "three total-4 tasks in six are not delegated either" "$out" "NOTE header"
check "three self-implemented total-4 tasks on sonnet high: exit 0" "$status" "0"
tplan r4.md inline opus high 4 4 4 1 1 1
lint r4.md
check "three total-4 tasks in six on opus high: exit 0" "$status" "0"
tplan r5.md inline sonnet high 5 4 1 1 1 1
lint r5.md
check "a heavy and a total-4 task on sonnet high: exit 0" "$status" "0"
tplan r6.md inline sonnet medium 1 4 1 1 1 1
lint r6.md
check "a self-implemented total 4 runs at effort medium: exit 0" "$status" "0"
tplan r6b.md inline sonnet low 1 4 1 1 1 1
lint r6b.md
has "a self-implemented total 4 needs effort medium" "$out" "ERROR header: inline execution needs --effort medium or above (effort low)"
tplan r7.md inline sonnet max 1 4 1 1 1 1
lint r7.md
check "an effort above the required one: exit 0" "$status" "0"
tplan r8.md inline sonnet medium 3 1 1 1 1 1
lint r8.md
check "a self-implemented total 3 runs at effort medium: exit 0" "$status" "0"
tplan r8b.md inline sonnet low 3 1 1 1 1 1
lint r8b.md
has "a self-implemented total 3 needs effort medium" "$out" "ERROR header: inline execution needs --effort medium or above (effort low)"
tplan r9.md inline sonnet low 2 1 1 1 1 1
lint r9.md
check "a self-implemented total 2 runs at effort low: exit 0" "$status" "0"
tplan r10.md inline sonnet low 0 0 0 0 0 0
lint r10.md
check "a total-0 plan runs at effort low: exit 0" "$status" "0"
tplan r11.md inline haiku low 1 1
lint r11.md
has "inline on haiku is a model error" "$out" "ERROR header: inline execution needs --model sonnet or opus (model haiku)"
tplan r12.md inline fable high 1 1
lint r12.md
has "inline on fable is a model error" "$out" "ERROR header: inline execution needs --model sonnet or opus (model fable)"
tplan r13.md inline claude-opus-5 low 4 4 4 1 1 1
lint r13.md
lacks "a claude-opus model id counts as opus" "$out" "needs --model"
tplan r14.md inline claude-haiku-4-5 low 1 1
lint r14.md
has "a model id naming neither family is a model error" "$out" "ERROR header: inline execution needs --model sonnet or opus (model claude-haiku-4-5)"
tplan r15.md subagent opus high 5 5 5 5 1 1
lint r15.md
has "a subagent line at opus warns" "$out" "WARN header: subagent Execution line should be claude --model sonnet --effort high"
tplan r16.md subagent sonnet high 5 5 5 5 1 1
lint r16.md
lacks "a subagent line at sonnet high does not warn" "$out" "subagent Execution line should be"
tplan r17.md inline opus low 1 1 1 1 1 1
lint r17.md
check "opus where sonnet would do: exit 0" "$status" "0"
tplan r18.md subagent sonnet high 1 4 4 1 1 1
lint r18.md

variant v9e.md 's/^### Task 1: First thing$/### Task 1: -v flag/; s/^1\. First thing$/1. -v flag/'
lint v9e.md
lacks "leading punctuation in a title survives the index check" "$out" "Task index does not match"
variant v9f.md '/^## Contracts$/{N;N;s/.*/```text\n## Contracts\n```/}'
lint v9f.md
has "a fenced section heading does not count" "$out" "ERROR header: missing '## Contracts' section"
variant v9g.md 's/^\*\*Implementer:\*\* dagents:impl-sonnet-medium$/#### Part A: left half\n\n**Files:**\n- Modify: `a.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\n#### Part B: right half\n\n**Files:**\n- Modify: `b.txt`\n\n**Implementer:** dagents:impl-sonnet-medium/; /^\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 2 = 4$/d; /^\*\*Approach:\*\* inline - skip 2: follows the pattern$/d'
lint v9g.md
has "split parts: part B is missing its Evaluation" "$out" "ERROR Task 2 part B: missing **Evaluation:** line"
lacks "split parts: part A is clean" "$out" "Task 2 part A"
variant v10.md 's/^\*\*Program:\*\* .*/**Program:** `docs\/program.md` — sub-project 3 of 2 — last/'
lint v10.md
has "Program k > n" "$out" "ERROR header: Program line: sub-project 3 of 2"
variant v11.md 's/^- Bash only\.$/- Error handling is TBD./'
lint v11.md
has "prose TBD is an error" "$out" "ERROR header: placeholder: - Error handling is TBD."
variant v12.md 's/^- Bash only\.$/- Similar to Task 1./'
lint v12.md
has "similar to Task N" "$out" "ERROR header: placeholder: - Similar to Task 1."
variant v13.md 's/^- Bash only\.$/- Handle edge cases./'
lint v13.md
check "soft placeholder only warns: exit 0" "$status" "0"
has "soft placeholder" "$out" "WARN header: placeholder: - Handle edge cases."
variant v14.md '/^\*\*Plan review:\*\*/d'
lint v14.md
has "missing plan review warns" "$out" "WARN header: no **Plan review:** line yet"

# --- per task, Claude ---
variant t1.md 's/risk 2 = 4/risk 2 = 5/'
lint t1.md
has "sum mismatch" "$out" "ERROR Task 2: scores sum to 4, not 5"
variant t2.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 2 - spec 2 - coupling 2 - risk 0 = 6/; s/impl-sonnet-medium$/impl-opus-high/'
lint t2.md
has "Rule S on a Claude plan rejects reducible 6" "$out" "ERROR Task 2: Rule S: files+spec+coupling must be below 6 and spec below 3"
variant t2b.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 2 - spec 2 - coupling 1 - risk 2 = 7/; s/impl-sonnet-medium$/impl-opus-high/'
lint t2b.md
lacks "Rule S on a Claude plan accepts reducible 5" "$out" "Rule S"
lacks "total 7 is assigned impl-opus-high" "$out" "ERROR Task 2"
variant t2c.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 2 - spec 2 - coupling 1 - risk 3 = 8/; s/impl-sonnet-medium$/impl-opus-high/'
lint t2c.md
lacks "total 8 is assigned impl-opus-high" "$out" "ERROR Task 2"
variant t2d.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 2 - spec 2 - coupling 1 - risk 2 = 7/'
lint t2d.md
has "total 7 names impl-opus-high" "$out" "ERROR Task 2: Implementer impl-sonnet-medium does not match the assignment table's impl-opus-high for total 7"
variant t2e.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 0 - spec 3 - coupling 0 - risk 0 = 3/'
lint t2e.md
has "spec 3 fails Rule S without an override" "$out" "ERROR Task 2: Rule S: files+spec+coupling must be below 6 and spec below 3"
variant t2f.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 0 - spec 3 - coupling 0 - risk 0 = 3/; s/^(\*\*Approach:\*\* .*)$/\1\n**Override:** the owner keeps the approach open/'
lint t2f.md
has "an Override keeps a spec-3 task as a warning" "$out" "WARN Task 2: Rule S: files+spec+coupling must be below 6 and spec below 3"
variant t3.md 's/impl-sonnet-medium$/impl-sonnet-high/'
lint t3.md
has "wrong agent" "$out" "ERROR Task 2: Implementer impl-sonnet-high does not match the assignment table's impl-sonnet-medium for total 4"
variant t3b.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 1 - spec 1 - coupling 1 - risk 2 = 5/; s/impl-sonnet-medium$/impl-opus-medium/'
lint t3b.md
has "a 1.23.0 total-5 agent is an error" "$out" "ERROR Task 2: Implementer impl-opus-medium does not match the assignment table's impl-sonnet-high for total 5"
variant t3c.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 1 - spec 1 - coupling 1 - risk 2 = 5/; s/impl-sonnet-medium$/impl-opus-medium/; s/^(\*\*Approach:\*\* .*)$/\1\n**Override:** owner kept Opus here/'
lint t3c.md
check "an Override keeps a 1.23.0 agent: exit 0" "$status" "0"
has "an Override keeps a 1.23.0 agent as a warning" "$out" "WARN Task 2: Implementer impl-opus-medium does not match the assignment table's impl-sonnet-high for total 5"
variant t4.md 's/impl-sonnet-medium$/impl-fable-high/'
lint t4.md
has "reserve name" "$out" "ERROR Task 2: impl-fable-high is a reserve tier; it needs a human **Override:**"
variant t5.md 's/impl-sonnet-medium$/impl-fable-high/; s/^(\*\*Approach:\*\* .*)$/\1\n**Override:** owner wants Fable here/'
lint t5.md
check "Override downgrades: exit 0" "$status" "0"
has "Override downgrades to WARN" "$out" "WARN Task 2: impl-fable-high is a reserve tier"
variant t6.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 1 - spec 1 - coupling 1 - risk 3 = 6/; s/impl-sonnet-medium$/impl-opus-high/'
lint t6.md
lacks "impl-opus-high at total 6 is not a reserve finding" "$out" "reserve tier"
lacks "impl-opus-high at total 6 matches" "$out" "does not match the assignment"
variant t7.md "s/^(\*\*Implementer:\*\*) dagents:impl-sonnet-low$/\1 old-$(printf 'plug'):impl-sonnet-low/"
lint t7.md
has "an older plugin prefix is an error" "$out" "ERROR Task 1: Implementer 'old-plug:impl-sonnet-low' is not a dagents agent (dagents:impl-sonnet-low)"
variant t8.md 's/^\*\*Approach:\*\* .*/**Approach:** inline - follows the pattern/'
lint t8.md
has "inline Approach needs skip" "$out" "ERROR Task 2: an inline Approach must cite 'skip <n>'"
variant t9.md 's/^\*\*Approach:\*\* .*/**Approach:** gut feeling/'
lint t9.md
has "Approach grammar" "$out" "ERROR Task 2: Approach does not match"
variant t10.md 's/^(\*\*Evaluation:\*\* files 0 - spec 0 - coupling 1 - risk 0 = 1)$/\1\n**Executor:** codex gpt-6.2-sol \/ low/'
lint t10.md
has "Executor below the gate" "$out" "ERROR Task 1: total 1 / risk 0 fails the lane gate (min_score 2, max_score 4, max_risk 1)"
has "Executor without header line" "$out" "ERROR Task 1: Executor used but the header's '> **External executors:**' line does not name codex"
variant t10b.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 1 - spec 2 - coupling 2 - risk 0 = 5/; s/impl-sonnet-low$/impl-sonnet-high/; s/^(\*\*Evaluation:\*\* files 1 - spec 2 - coupling 2 - risk 0 = 5)$/\1\n**Executor:** codex gpt-6.2-sol \/ high/; s/^(\*\*Program:\*\* .*)$/\1\n\n> **External executors:** codex/'
lint t10b.md
has "Executor above max_score fails the gate" "$out" "ERROR Task 1: total 5 / risk 0 fails the lane gate (min_score 2, max_score 4, max_risk 1)"
variant t11.md 's/^(\*\*Approach:\*\* .*)$/\1\n**Override:** kept\n**Executor:** codex gpt-6.2-sol \/ high/'
lint t11.md
has "Executor on an overridden task" "$out" "ERROR Task 2: an Executor line on an overridden task fails the lane gate"
variant t13.md 's/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 0 - spec 0 - coupling 0 - risk 4 = 4/'
lint t13.md
has "axis out of range" "$out" "ERROR Task 2: each axis must be 0-3"
variant t12.md '/^- Modify: `a.txt`$/d; s/^\*\*Files:\*\*$/Files:/'
lint t12.md
has "missing Files" "$out" "ERROR Task 2: missing **Files:** block"

# --- per task, Codex ---
codex_plan | sed 's/files=1, spec=1, coupling=1, risk=0; weighted routing score=3/files=2, spec=1, coupling=1, risk=0; weighted routing score=4/; s#gpt-6.2-sol / low#gpt-6.2-sol / medium#' > c0.md
lint c0.md
has "Rule S on a Codex plan still rejects reducible 4" "$out" "ERROR Task 1: Rule S: files+spec+coupling must be below 4 and spec below 3"
codex_plan | sed 's/weighted routing score=3/weighted routing score=4/' > c1.md
lint c1.md
has "weighted score mismatch" "$out" "ERROR Task 1: weighted routing score 4 is not files+spec+coupling+2*risk = 3"
codex_plan | sed 's#gpt-6.2-sol / low#gpt-6-luna / high#' > c2.md
lint c2.md
has "rank below score" "$out" "ERROR Task 1: Implementer rank 2 is below routing score 3"
codex_plan | sed 's#gpt-6.2-sol / low#gpt-6.2-sol / medium#' > c3.md
lint c3.md
check "promotion: exit 0" "$status" "0"
has "promotion warns" "$out" "WARN Task 1: Implementer rank 4 is above routing score 3 (promotion)"
codex_plan | sed 's#^Routing policy: codex-v5$#Routing policy: codex-v2#; s#codex gpt-6.2-sol / high#codex gpt-5.6-sol / high#; s#codex gpt-6.2-sol / low#codex gpt-5.6-terra / medium#' > cv2.md
lint cv2.md
check "codex-v2 plan: exit 1" "$status" "1"
has "codex-v2 plan: conversion error" "$out" "ERROR header: Routing policy is codex-v2, not codex-v5; convert the plan per reference/native-codex.md §Existing plans"
lacks "codex-v2 plan: no Execution pair error" "$out" "is not in codex-routing.json"
lacks "codex-v2 plan: no Implementer tier error" "$out" "is not an execution tier"
has "codex-v2 plan: the conversion error is the only finding" "$out" "plan-lint: 1 errors, 0 warnings"
codex_plan | sed 's#^Routing policy: codex-v5$#Routing policy: codex-v4#; s#gpt-6\.2-sol#gpt-6.1-sol#g; s#gpt-6\.2-astra#gpt-6-astra#g' > cv4.md
lint cv4.md
check "codex-v4 plan: exit 1" "$status" "1"
has "codex-v4 plan: conversion error" "$out" "ERROR header: Routing policy is codex-v4, not codex-v5; convert the plan per reference/native-codex.md §Existing plans"
has "codex-v4 plan: the conversion error is the only finding" "$out" "plan-lint: 1 errors, 0 warnings"
codex_plan | sed '/^Routing policy:/d; s#codex gpt-6.2-sol / high#codex gpt-5.6-sol / high#; s#codex gpt-6.2-sol / low#codex gpt-5.6-terra / medium#' > cnone.md
lint cnone.md
check "no Routing policy line: exit 1" "$status" "1"
has "no Routing policy line: conversion error names it missing" "$out" "ERROR header: Routing policy is missing, not codex-v5; convert the plan per reference/native-codex.md §Existing plans"
lacks "no Routing policy line: no Execution pair error" "$out" "is not in codex-routing.json"
lacks "no Routing policy line: no Implementer tier error" "$out" "is not an execution tier"
has "no Routing policy line: the conversion error is the only finding" "$out" "plan-lint: 1 errors, 0 warnings"
codex_plan | sed '/^Routing policy:/d; s#codex gpt-6.2-sol / high#codex gpt-5.6-sol / high#; s#codex gpt-6.2-sol / low#codex gpt-5.6-terra / medium#; s#^\*\*Goal:\*\* Demo\.$#**Goal:** Demo.\n\n```text\nRouting policy: codex-v5\n```#' > cfenced.md
lint cfenced.md
has "a fenced Routing policy line does not count" "$out" "ERROR header: Routing policy is missing, not codex-v5; convert the plan per reference/native-codex.md §Existing plans"
lacks "a fenced Routing policy line: no Execution pair error" "$out" "is not in codex-routing.json"
lacks "a fenced Routing policy line: no Implementer tier error" "$out" "is not an execution tier"
has "a fenced Routing policy line: the conversion error is the only finding" "$out" "plan-lint: 1 errors, 0 warnings"
# A fenced Host line is an example, not the host: the plan stays a Claude plan.
variant chost.md 's/^\*\*Goal:\*\* Demo\.$/**Goal:** Demo.\n\n```text\nHost: codex\n```/'
lint chost.md
check "a fenced Host line: exit 0" "$status" "0"
lacks "a fenced Host line: no Codex checks" "$out" "Routing policy"
has "a fenced Host line: lints as the Claude plan" "$out" "plan-lint: 0 errors, 1 warnings"
# A backticked Routing policy value is the value.
codex_plan | sed 's#^Routing policy: codex-v5$#Routing policy: `codex-v5`#' > cbt.md
lint cbt.md
check "a backticked Routing policy: exit 0" "$status" "0"
check "a backticked Routing policy: clean" "$out" "plan-lint: 0 errors, 0 warnings"
# A routing policy that cannot be read is a usage failure, not a finding, and
# its message names the cause. A jq that fails reads as a file it cannot parse.
mkdir -p "$TMP/nojq"
printf '#!/bin/sh\nexit 1\n' > "$TMP/nojq/jq"
chmod +x "$TMP/nojq/jq"
out=$(PATH="$TMP/nojq:$PATH" bash "$LINT" codex.md 2>&1); status=$?
check "an unreadable routing policy: exit 2" "$status" "2"
has "an unreadable routing policy: says so" "$out" "plan-lint: cannot read the routing policy version from"
has "a failing jq: the file cannot be parsed" "$out" "codex-routing.json: the file cannot be parsed"
lacks "an unreadable routing policy: no empty-policy finding" "$out" "not ;"
# A copy of the scripts reads its own reference/codex-routing.json.
KIT="$TMP/kit"
mkdir -p "$KIT"
cp -R "$HERE/../../plugins/dagents/scripts" "$HERE/../../plugins/dagents/reference" "$KIT/"
printf '{"tiers":{}}\n' > "$KIT/reference/codex-routing.json"
out=$(bash "$KIT/scripts/plan-lint" codex.md 2>&1); status=$?
check "a version-less routing policy: exit 2" "$status" "2"
has "a version-less routing policy: says it has no version" "$out" "codex-routing.json: the file has no version"
printf '{"version":\n' > "$KIT/reference/codex-routing.json"
out=$(bash "$KIT/scripts/plan-lint" codex.md 2>&1); status=$?
check "a corrupt routing policy: exit 2" "$status" "2"
has "a corrupt routing policy: says it cannot be parsed" "$out" "codex-routing.json: the file cannot be parsed"
# No jq on PATH: wrappers for every other tool plan-lint runs before the check.
# Not links: under Git Bash the linked tools did not run (dirname printed nothing).
mkdir -p "$TMP/jqless"
for tool in awk cat cut dirname git grep head mktemp rm sed tr; do
  printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$(type -P "$tool")" > "$TMP/jqless/$tool"
  chmod +x "$TMP/jqless/$tool"
done
out=$(PATH="$TMP/jqless" "$BASH" "$LINT" codex.md 2>&1); status=$?
check "no jq: exit 2" "$status" "2"
has "no jq: says jq is not installed" "$out" "codex-routing.json: jq is not installed"
lacks "no jq: plan-lint found every other tool it runs" "$out" "command not found"
# A converted plan keeps its conversion record before the Task index and lints clean.
codex_plan | awk '/^## Task index$/ { print "## Policy conversion\n\ncodex-v3 → codex-v5, approved 2026-09-23. Scores unchanged.\n\n| Task | Axes (f/s/c/r) | Score | codex-v3 | codex-v5 | Source |\n|---|---|---|---|---|---|\n| 1 | 1/1/1/0 | 3 | gpt-6-sol / low | gpt-6.2-sol / low | rubric |\n" } { print }' > cconv.md
lint cconv.md
check "a Policy conversion record: exit 0" "$status" "0"
check "a Policy conversion record: clean" "$out" "plan-lint: 0 errors, 0 warnings"

# --- the lazy lane probe ---
# p1 makes Task 1 lane-eligible: total 2, risk 0, no Executor, no Override.
variant p1.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/'
export PLAN_LINT_ROSTER="$TMP/usable.sh"
rm -f probe-calls; lint p1.md
has "usable codex: an eligible task without Executor warns" "$out" "WARN Task 1: lane-eligible with no **Executor:** line (codex gpt-6.2-sol / low)"
check "usable codex: the warning does not fail the lint" "$status" "0"
lacks "usable codex: a risk-2 task is not named" "$out" "WARN Task 2: lane-eligible"
check "usable codex: the probe runs once" "$(calls)" "1"
# no_timeout_path DIR — fills DIR with a wrapper for every command on PATH
# (first one wins) except timeout and gtimeout.
no_timeout_path() {
  local d f n IFS=:
  mkdir -p "$1"
  for d in $PATH; do
    [ -d "$d" ] || continue
    for f in "$d"/*; do
      n=${f##*/}
      case $n in timeout | gtimeout | timeout.exe | gtimeout.exe) continue ;; esac
      [ -f "$f" ] && [ -x "$f" ] && [ ! -e "$1/$n" ] || continue
      printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$f" > "$1/$n"
    done
  done
  chmod +x "$1"/*
}
case $(uname -s) in
  MINGW* | MSYS*) printf 'ok   - %s (skipped: Git Bash ships GNU timeout)\n' "the roster probe runs through gtimeout" ;;
  *)
    NT="$TMP/no-timeout-bin"; no_timeout_path "$NT"
    printf '#!/bin/sh\nprintf "called\\n" >> "%s"\nexec "%s" "$@"\n' "$TMP/gtimeout.log" "$(command -v timeout)" > "$NT/gtimeout"
    chmod +x "$NT/gtimeout"
    rm -f probe-calls gtimeout.log; PATH="$NT" lint p1.md
    check "the roster probe runs through gtimeout" \
      "$(grep -c called "$TMP/gtimeout.log" 2>/dev/null)|$(grep -cF 'WARN Task 1: lane-eligible with no **Executor:** line (codex gpt-6.2-sol / low)' <<<"$out")" "1|1"
    ;;
esac
rm -f probe-calls; lint p1.md --no-probe
lacks "--no-probe: no lane warning" "$out" "lane-eligible"
check "--no-probe: the roster never runs" "$(calls)" "0"
rm -f probe-calls; lint clean.md
check "no candidate: the roster never runs" "$(calls)" "0"
lane_surface false
rm -f probe-calls; lint p1.md
lacks "lane surface off: no lane warning" "$out" "lane-eligible"
check "lane surface off: the roster never runs" "$(calls)" "0"
rm -rf "$DAGENTS_CODEX_SESSION_DIR"
rm -f probe-calls; lint p1.md
check "no session file: the roster never runs" "$(calls)" "0"
lane_surface true
export PLAN_LINT_ROSTER="$TMP/unusable.sh"
rm -f probe-calls; lint p1.md
lacks "unusable codex: no lane warning" "$out" "lane-eligible"
check "unusable codex: the probe still ran once" "$(calls)" "1"
export PLAN_LINT_ROSTER="$TMP/usable.sh"
variant p2.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/; s/^(\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 0 = 2)$/\1\n**Executor:** codex gpt-6.2-sol \/ low/; s/^(\*\*Program:\*\* .*)$/\1\n\n> **External executors:** codex/'
rm -f probe-calls; lint p2.md
lacks "an Executor line clears the candidate" "$out" "lane-eligible"
lacks "the Executor fixture is otherwise clean" "$out" "ERROR Task 1"
check "a plan whose only candidate has an Executor never probes" "$(calls)" "0"
variant p3.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/; s/impl-sonnet-low$/impl-sonnet-high/; s/^(\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 0 = 2)$/\1\n**Override:** owner kept the Sonnet-high tier/'
rm -f probe-calls; lint p3.md
lacks "an overridden task is not a candidate" "$out" "lane-eligible"
variant p4.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/; s/^\*\*Execution:\*\* .*/**Execution:** inline — `claude --model opus --effort low` — x/'
rm -f probe-calls; lint p4.md
lacks "an inline plan gets no lane warning" "$out" "lane-eligible"
check "an inline plan never probes" "$(calls)" "0"
lint p1.md --no-probe --amendments am-none.md
check "flags parse in any order" "$status" "0"
export PLAN_LINT_ROSTER="$TMP/unusable.sh"
# Every plan-lint call plan-amend makes passes --no-probe.
AMEND_SRC="$HERE/../../plugins/dagents/scripts/plan-amend"
check "plan-amend never probes" \
  "$(grep -q 'plan-lint"' "$AMEND_SRC" && echo calls):$(grep 'plan-lint"' "$AMEND_SRC" | grep -vc -- '--no-probe')" "calls:0"
# --- amendments ---
cat > am.md <<'EOF'
## A1 — Task 2
Reason: the plan picked the wrong tier
Cost if wrong: one re-dispatch
### Old
````text
**Implementer:** dagents:impl-sonnet-medium
````
### New
````text
**Implementer:** dagents:impl-opus-medium
````
EOF
lint clean.md --amendments am.md
has "amendments applied before checks" "$out" "ERROR Task 2: Implementer impl-opus-medium does not match"
sed 's/impl-sonnet-medium$/impl-haiku/' am.md > am-bad.md
lint clean.md --amendments am-bad.md
has "non-applying amendment" "$out" "ERROR header: amendment A1 does not apply"

# --- nested fences and CRLF ---
{ claude_plan; printf '\n````markdown\n```bash\necho x\n```\n### Task 9: inside a fixture\n````\n'; } > nested.md
lint nested.md
check "nested fence holds no task: exit 0" "$status" "0"
sed 's/$/\r/' clean.md > crlf.md
lint crlf.md
check "CRLF plan: exit 0" "$status" "0"

# --- item registers ---
LREPO="$TMP/lint-registers"
git init -q -b main "$LREPO"
mkdir -p "$LREPO/docs/dagents/plans" "$LREPO/docs/dagents/specs" "$LREPO/docs/dagents/registers"
: > "$LREPO/docs/dagents/specs/s-design.md"
cat > "$LREPO/docs/dagents/registers/r.md" <<'REG'
# R — item register

**Source:** review 2026-09-20
**Covers:** docs/superpowers/specs/s-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Covered | docs/superpowers/plans/p.md | - | planned | - |
| 2 | Someone else's | C2 | - | planned | - |
REG

write_plan() { # write_plan <program-suffix> <items-line>
  cat > "$LREPO/docs/dagents/plans/p.md" <<PLAN
# P Implementation Plan

**Goal:** g
**Spec:** docs/superpowers/specs/s-design.md
**Execution:** inline — \`claude --model sonnet --effort low\` — small
**Program:** \`docs/superpowers/specs/s-design.md\` — sub-project 1 of 2 — $1

## Global Constraints

None.

## Contracts

None.

## Assumptions (evidence)

- none

## Task index

1. One

---

### Task 1: One

**Files:**
- Create: \`a.txt\`

**Interfaces:**
- Consumes: nothing
- Produces: nothing
$2
**Implementer:** dagents:impl-sonnet-low
**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0

- [ ] **Step 1: Write the failing test**

\`\`\`bash
echo hi > a.txt
\`\`\`
PLAN
}

write_plan "next: Two" "**Items:** 1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
lacks "plan-lint: a cited row is covered" "$OUT" "register row #1"

write_plan "next: Two" ""
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: an uncited assigned row is an error" "$OUT" \
  "ERROR header: register row #1 is assigned to this plan but no task cites it"
has "plan-lint: a plan with no Items line warns" "$OUT" \
  "WARN header: a register covers this plan's spec but no task carries an **Items:** line"

write_plan "next: Two" "**Items:** 1, 9"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: a dangling citation is an error" "$OUT" \
  "ERROR header: **Items:** cites #9, which no covering register holds"

write_plan "last" "**Items:** 1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: 'last' with another sub-project's open row is an error" "$OUT" \
  "ERROR header: Program line says 'last' while register rows are open: #2"

# Either docs prefix names this plan: an Assigned cell spelled docs/dagents/ is
# its row.
mkdir -p "$TMP/name-key-home"
cat > "$LREPO/docs/dagents/registers/r.md" <<'REG'
# R — item register

**Source:** review 2026-09-20
**Covers:** docs/superpowers/specs/s-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Covered | docs/dagents/plans/p.md | - | planned | - |
| 2 | Someone else's | C2 | - | planned | - |
REG
write_plan "next: Two" ""
OUT=$(cd "$LREPO" && HOME="$TMP/name-key-home" bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: an Assigned cell under the other prefix is this plan's" "$OUT" \
  "ERROR header: register row #1 is assigned to this plan but no task cites it"
write_plan "last" "**Items:** 1"
OUT=$(cd "$LREPO" && HOME="$TMP/name-key-home" bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: 'last' leaves out this plan's row under the other prefix" "$OUT" \
  "ERROR header: Program line says 'last' while register rows are open: #2"

# An empty Item cell keeps its place: the Assigned cell is still read as Assigned.
cat > "$LREPO/docs/dagents/registers/r.md" <<'REG'
# R — item register

**Source:** review 2026-09-20
**Covers:** docs/superpowers/specs/s-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 |  | docs/superpowers/plans/p.md | - | planned | - |
| 2 | Someone else's | C2 | - | planned | - |
REG
write_plan "next: Two" ""
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: an empty Item cell: the row is still this plan's" "$OUT" \
  "ERROR header: register row #1 is assigned to this plan but no task cites it"
write_plan "last" "**Items:** 1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: an empty Item cell: 'last' names only the other row" "$OUT" \
  "ERROR header: Program line says 'last' while register rows are open: #2"

# Two covering registers each number their rows from 1, so a bare id cannot
# say which row a task discharges; a citation names the register.
cat > "$LREPO/docs/dagents/registers/r2.md" <<'REG'
# R2 — item register

**Source:** review 2026-09-21
**Covers:** docs/superpowers/specs/s-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Also this plan's | docs/superpowers/plans/p.md | - | planned | - |
REG
write_plan "next: Two" "**Items:** 1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: a bare id two registers hold is ambiguous" "$OUT" \
  "ERROR header: **Items:** cites #1, which more than one covering register holds: write it as <register>#1"
write_plan "next: Two" "**Items:** r#1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: a qualified citation leaves the other register's row uncited" "$OUT" \
  "ERROR header: register row r2#1 is assigned to this plan but no task cites it"
lacks "plan-lint: a qualified citation covers its own row" "$OUT" "register row r#1"
write_plan "next: Two" "**Items:** \`r#1\`, \`r2#1\`"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
lacks "plan-lint: qualified citations cover both rows" "$OUT" "register row"
lacks "plan-lint: qualified citations are held" "$OUT" "**Items:** cites"
write_plan "next: Two" "**Items:** r.md#1, r2.md#1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
lacks "plan-lint: a citation spelled with the .md suffix covers its row" "$OUT" "register row"
lacks "plan-lint: a citation spelled with the .md suffix is held" "$OUT" "**Items:** cites"
write_plan "next: Two" "**Items:** r2#2, r#1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: a qualified citation of a missing row is an error" "$OUT" \
  "ERROR header: **Items:** cites r2#2, which no covering register holds"
write_plan "last" "**Items:** r#1, r2#1"
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
has "plan-lint: 'last' names the open row with its register" "$OUT" \
  "ERROR header: Program line says 'last' while register rows are open: r#2"
rm "$LREPO/docs/dagents/registers/r2.md"

# A plan with no covering register lints exactly as it did before.
rm "$LREPO/docs/dagents/registers/r.md"
write_plan "last" ""
OUT=$(cd "$LREPO" && bash "$LINT" docs/superpowers/plans/p.md --no-probe 2>&1)
lacks "plan-lint: no register means no register findings" "$OUT" "register row"
lacks "plan-lint: no register means no premature-last finding" "$OUT" "register rows are open"

fi
if want two; then
# --- priority routing: agy ranks before codex ---
export DAGENTS_AGY_SESSION_DIR="$TMP/agy-sessions"
agy_rung() { # agy_rung <total> - "<model> / <effort>" from the shipped agy-assignment block
  tr -d '\r' < "$HERE/../../plugins/dagents/reference/ladder.md" \
    | awk -v t="$1" '$0 == "```agy-assignment" { f = 1; next } f && /^```/ { exit } f && $1 == t { print $2 " / " $3 }'
}
esc() { printf '%s' "${1//\//\\/}"; }
R2=$(agy_rung 2); R4=$(agy_rung 4); R5=$(agy_rung 5)
T2='s/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/'
EV2='s/^(\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 0 = 2)$/\1\n**Executor:** '
TICK() { printf 's/^(\\*\\*Program:\\*\\* .*)$/\\1\\n\\n> **External executors:** %s/' "$1"; }

variant r1.md "$T2; ${EV2}agy $(esc "$R2")/; $(TICK 'agy, codex')"
lint r1.md
lacks "agy named while both are ticked: the line is accepted" "$out" "ERROR Task 1"
variant r2.md "$T2; ${EV2}codex gpt-6.2-sol \/ low/; $(TICK 'agy, codex')"
lint r2.md
has "codex named while agy ranks first and admits the task" "$out" \
  "ERROR Task 1: Executor names codex but agy ranks first and admits total 2"
variant r3.md "$T2; ${EV2}codex gpt-6.2-sol \/ low/; $(TICK 'codex, agy')"
lint r3.md
has "rank decides, not the order of the header line" "$out" \
  "ERROR Task 1: Executor names codex but agy ranks first and admits total 2"
variant r4.md "$T2; ${EV2}codex gpt-6.2-sol \/ low/; $(TICK 'codex')"
lint r4.md
lacks "agy unticked: a codex line is unchanged" "$out" "ERROR Task 1"
lacks "agy unticked: no ranking finding" "$out" "ranks first"

variant r5.md "s/files 0 - spec 1 - coupling 1 - risk 2 = 4/files 0 - spec 1 - coupling 1 - risk 3 = 5/; s/impl-sonnet-medium\$/impl-sonnet-high/; s/^(\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 3 = 5)\$/\1\n**Executor:** agy $(esc "$R5")/; $(TICK 'agy, codex')"
lint r5.md
has "a risk-3 task never takes an agy line" "$out" \
  "ERROR Task 2: total 5 / risk 3 fails the lane gate (min_score 0, max_score 8, max_risk 2)"
variant r6.md "s/^(\*\*Approach:\*\* .*)\$/\1\n**Override:** kept\n**Executor:** agy $(esc "$R4")/; $(TICK 'agy')"
lint r6.md
has "a human override never takes an agy line" "$out" \
  "ERROR Task 2: an Executor line on an overridden task fails the lane gate"

OLD_ROSTER="${PLAN_LINT_ROSTER:-}"
lane_surface true
variant w1.md "$T2"
mkdir -p "$DAGENTS_AGY_SESSION_DIR"
printf '{"session_id":"plan-lint-test","usable":true,"review":false,"lane":true}\n' \
  > "$DAGENTS_AGY_SESSION_DIR/plan-lint-test.json"
cat > both.sh <<EOF
printf 'called\n' >> "$TMP/probe-calls"
echo '[{"id":"agy","usable":true,"reason":null},{"id":"codex","usable":true,"reason":null}]'
EOF
export PLAN_LINT_ROSTER="$TMP/both.sh"
rm -f probe-calls; lint w1.md
has "both usable: the warning names the first admitting executor" "$out" \
  "WARN Task 1: lane-eligible with no **Executor:** line (agy $R2)"
lacks "both usable: the second admitting executor is not named" "$out" \
  "lane-eligible with no **Executor:** line (codex"
has "agy alone admits a risk-2 task" "$out" \
  "WARN Task 2: lane-eligible with no **Executor:** line (agy $R4)"
check "both usable: the roster still runs once" "$(calls)" "1"
variant w2.md "$T2; $(TICK 'codex')"
rm -f probe-calls; lint w2.md
has "agy on but only codex ticked: the warning names codex" "$out" \
  "WARN Task 1: lane-eligible with no **Executor:** line (codex gpt-6.2-sol / low)"
lacks "agy on but only codex ticked: agy is never named" "$out" \
  "lane-eligible with no **Executor:** line (agy"
lacks "agy on but only codex ticked: a risk-2 task is not named" "$out" "WARN Task 2: lane-eligible"
rm -f "$DAGENTS_AGY_SESSION_DIR/plan-lint-test.json"
rm -f probe-calls; lint w1.md
has "agy off: codex is named as before" "$out" \
  "WARN Task 1: lane-eligible with no **Executor:** line (codex gpt-6.2-sol / low)"
lacks "agy off: a risk-2 task is not named" "$out" "WARN Task 2: lane-eligible"
export PLAN_LINT_ROSTER="$OLD_ROSTER"
unset DAGENTS_AGY_SESSION_DIR

# --- Executor lines are validated against their own executor ----------------
# DAGENTS_LADDER points at a fixture ladder that is the shipped one plus the stub's
# blocks: ladder_block reads one file, and the shipped ladder must not carry
# test fixtures.
# This suite defines no $P; the plugin root is "$HERE/../../plugins/dagents" here.
export DAGENTS_EXECUTORS_DIR="$HERE/fixtures/executors"
export DAGENTS_LADDER="$TMP/stub-ladder.md"
cat "$HERE/../../plugins/dagents/reference/ladder.md" "$HERE/fixtures/stub-ladder.md" > "$DAGENTS_LADDER"

# A stub Executor line validates against the stub's own blocks. The fixture
# ladder supplies them, so the shipped ladder is untouched.
variant s1.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/; s/^(\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 0 = 2)$/\1\n**Executor:** stub stub-model \/ medium/; s/^(\*\*Program:\*\* .*)$/\1\n\n> **External executors:** stub/'
lint s1.md
lacks "a stub Executor line is accepted" "$out" "ERROR Task 1"

# A gate block the ladder does not carry cannot certify a task, so it is an
# error rather than an open gate. Only the gate fence is renamed, so
# stub-assignment still resolves and the rung error does not also fire.
DAGENTS_LADDER="$TMP/stub-ladder-nogate.md"
cat "$HERE/../../plugins/dagents/reference/ladder.md" > "$DAGENTS_LADDER"
sed 's/^```stub-gate$/```stub-gate-unused/' "$HERE/fixtures/stub-ladder.md" >> "$DAGENTS_LADDER"
lint s1.md
has "a missing gate block is an error, not an open gate" "$out" \
  "ERROR Task 1: stub's gate block 'stub-gate' is missing from the ladder"
DAGENTS_LADDER="$TMP/stub-ladder-noscore.md"
cat "$HERE/../../plugins/dagents/reference/ladder.md" > "$DAGENTS_LADDER"
sed '/^max_score /d' "$HERE/fixtures/stub-ladder.md" >> "$DAGENTS_LADDER"
lint s1.md
has "a gate block without max_score cannot certify a task" "$out" \
  "ERROR Task 1: stub's gate block 'stub-gate' is missing from the ladder"
DAGENTS_LADDER="$TMP/stub-ladder.md"

# An id with no registry entry is rejected, naming the registry.
variant s2.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/; s/^(\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 0 = 2)$/\1\n**Executor:** nosuch m \/ medium/; s/^(\*\*Program:\*\* .*)$/\1\n\n> **External executors:** nosuch/'
lint s2.md
has "an unregistered Executor id is an error" "$out" "ERROR Task 1: Executor names no registered executor: nosuch (run 'executors list')"

# The header must name the line's own id, not merely some executor.
variant s3.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/; s/^(\*\*Evaluation:\*\* files 0 - spec 1 - coupling 1 - risk 0 = 2)$/\1\n**Executor:** stub stub-model \/ medium/; s/^(\*\*Program:\*\* .*)$/\1\n\n> **External executors:** codex/'
lint s3.md
has "the header must name the line's executor" "$out" "ERROR Task 1: Executor used but the header's '> **External executors:**' line does not name stub"

# --- ranking is by priority, not by name ---
RANKED="$TMP/ranked-reg"; mkdir -p "$RANKED"
jq '. + {priority: 20}' < "$HERE/fixtures/executors/codex.json" > "$RANKED/codex.json"
jq '. + {priority: 10}' < "$HERE/fixtures/executors/stub.json" > "$RANKED/stub.json"
export DAGENTS_EXECUTORS_DIR="$RANKED"
variant k1.md "$T2; ${EV2}codex gpt-6.2-sol \/ low/; $(TICK 'codex, stub')"
lint k1.md
has "a lower priority number outranks a lower name" "$out" \
  "ERROR Task 1: Executor names codex but stub ranks first and admits total 2"
variant k2.md "$T2; ${EV2}stub stub-model \/ medium/; $(TICK 'codex, stub')"
lint k2.md
lacks "the executor that ranks first may be named" "$out" "ranks first"
export DAGENTS_EXECUTORS_DIR="$HERE/fixtures/executors"

# --- the lane-eligible warning is per executor ------------------------------
# The generalisation is invisible while codex is the only entry, so prove it
# where it can be seen: the stub's lane surface is on and its roster row is
# usable, codex's row is not, and the warning names the stub's own rung from
# the stub-assignment block.
# opencode.json borrows the stub's gate block, so it becomes a lane candidate
# too and its session file is read. Export its directory as well, or that read
# falls back to the real $HOME.
export DAGENTS_STUB_SESSION_DIR="$TMP/stub-sessions"
export DAGENTS_OPENCODE_SESSION_DIR="$TMP/opencode-sessions"
mkdir -p "$DAGENTS_STUB_SESSION_DIR" "$DAGENTS_OPENCODE_SESSION_DIR"
printf '{"session_id":"plan-lint-test","usable":true,"lane":true}\n' \
  > "$DAGENTS_STUB_SESSION_DIR/plan-lint-test.json"
cat > stub-roster.sh <<EOF
printf 'called\n' >> "$TMP/probe-calls"
echo '[{"id":"codex","usable":false,"reason":"off"},{"id":"stub","usable":true,"reason":null}]'
EOF
export PLAN_LINT_ROSTER="$TMP/stub-roster.sh"
variant p1.md 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/'
rm -f probe-calls; lint p1.md
has "a second executor warns with its own rung" "$out" \
  "WARN Task 1: lane-eligible with no **Executor:** line (stub stub-model / medium)"
lacks "an executor whose roster row is unusable does not warn" "$out" \
  "lane-eligible with no **Executor:** line (codex"
check "the per-executor warning still probes once" "$(calls)" "1"

# With no lane surface for either id, nothing warns and nothing probes.
rm -rf "$DAGENTS_STUB_SESSION_DIR" "$DAGENTS_OPENCODE_SESSION_DIR"
lane_surface false
rm -f probe-calls; lint p1.md
lacks "no executor has a lane surface: no warning" "$out" "lane-eligible"
check "no executor has a lane surface: the roster never runs" "$(calls)" "0"
lane_surface true
unset PLAN_LINT_ROSTER DAGENTS_STUB_SESSION_DIR DAGENTS_OPENCODE_SESSION_DIR

# --- an inline plan that offloads ------------------------------------------
# An offloaded task leaves self_max, and any delegation raises the required
# effort to high.
# The Execution line is substituted with the suite's own `sed 's/^|//'` idiom
# rather than perl: it is the only text-editing tool this suite uses, and the
# line contains no character the shell or sed would reinterpret here.
inline_plan() { # inline_plan <file> <execution line>
  sed 's/^|//' > "$TMP/$1" <<'EOF'
|# Inline Offload Fixture
|
|**Goal:** Fixture.
|
|**Spec:** docs/superpowers/specs/fixture.md
|
|EXECUTION_LINE
|
|## Global Constraints
|
|None.
|
|## Contracts
|
|None.
|
|## Assumptions (evidence)
|
|- Fixture.
|
|## Task index
|
|1. offloaded four band
|2. small
|
|> **External executors:** codex
|
|### Task 1: offloaded four band
|
|**Implementer:** dagents:impl-sonnet-medium
|**Executor:** codex gpt-6.2-sol / high
|**Evaluation:** files 1 - spec 1 - coupling 1 - risk 1 = 4
|
|### Task 2: small
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
EOF
  # awk does a literal, one-shot replacement: no regex metacharacter in $2 is
  # reinterpreted, and no escape survives into the file.
  awk -v line="$2" '$0 == "EXECUTION_LINE" { print line; next } { print }' \
    "$TMP/$1" > "$TMP/$1.tmp" && mv "$TMP/$1.tmp" "$TMP/$1"
}

inline_plan i1.md '**Execution:** inline — `claude --model sonnet --effort high` — fixture'
lint i1.md
lacks "an offloaded total-4 task does not force opus" "$out" "needs --model opus"
has "an offloading inline plan lists its delegated task" "$out" "NOTE header: delegated: Task 1 (executor)"

inline_plan i2.md '**Execution:** inline — `claude --model sonnet --effort low` — fixture'
lint i2.md
has "an offloading inline plan needs high effort" "$out" "ERROR header: inline execution needs --effort high or above (effort low)"

# --- the shared Evaluation reader ---
# A task whose only score sits inside a fence used to pass: the linter read the
# example as the task's line, so an unscored task reached execution unrouted.
lintplan() { # lintplan <file> <task body>
  { cat <<'HDR'
# Demo Implementation Plan

**Goal:** Demo.

**Spec:** `docs/spec.md`

**Execution:** inline — `claude --model sonnet --effort medium` — one light task

**Plan review:** 2026-09-21 — dagents:judge-opus — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)

## Global Constraints

- Bash only.

## Contracts

None

## Assumptions (evidence)

- None.

## Task index

1. One

---

HDR
    printf '%s\n' "$2"
  } > "$1"
}

lintplan fenced-only.md "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n\n```markdown\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n```\n')"
lint fenced-only.md
has "a fenced-only score is a missing Evaluation line" "$out" "ERROR Task 1: missing **Evaluation:** line"

lintplan stale-parent.md "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x.txt`\n\n**Evaluation:** files 2 - spec 1 - coupling 2 - risk 1 = 6\n\n#### Part A: a\n\n**Files:**\n- Create: `a.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n#### Part B: b\n\n**Files:**\n- Create: `b.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n')"
lint stale-parent.md
has "a stale parent score is a NOTE" "$out" \
  "NOTE Task 1: an **Evaluation:** line above the first part does not score the task"
lacks "a stale parent score is not an error" "$out" "ERROR Task 1"
check "the stale-parent fixture is otherwise clean" "$status" "0"

lintplan stale-parent-exec.md "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x.txt`\n\n**Executor:** codex gpt-6.2-sol / medium\n\n#### Part A: a\n\n**Files:**\n- Create: `a.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n#### Part B: b\n\n**Files:**\n- Create: `b.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n')"
lint stale-parent-exec.md
has "a stale parent Executor line is a NOTE" "$out" \
  "NOTE Task 1: an **Executor:** line above the first part does not route the task"
lacks "a stale parent Executor line is not an error" "$out" "ERROR Task 1"
check "the stale-parent-exec fixture is otherwise clean" "$status" "0"

lintplan lettered.md "$(printf '### Task A1: One\n\n**Files:**\n- Create: `x.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n')"
lint lettered.md
has "lettered headings are named" "$out" "ERROR header: task headings must be numbered ('### Task N: <title>'): ### Task A1: One is not read"
lacks "lettered headings are not a generic missing-heading error" "$out" "no task headings"
lacks "lettered headings are not an index mismatch" "$out" "Task index does not match"

lintplan clean-split.md "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x.txt`\n\n#### Part A: a\n\n**Files:**\n- Create: `a.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n#### Part B: b\n\n**Files:**\n- Create: `b.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n')"
lint clean-split.md
lacks "a clean split earns no NOTE" "$out" "above the first part"
check "the clean-split fixture lints clean" "$status" "0"

lintplan fenced-part.md "$(printf '### Task 1: One\n\n**Files:**\n- Create: `x.txt`\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n```markdown\n#### Part A: an example, not a part\n```\n')"
lint fenced-part.md
lacks "a fenced part heading does not create a part" "$out" "Task 1 part A"

lintplan fenced-files.md "$(printf '### Task 1: One\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n```markdown\n**Files:**\n- Create: `x.txt`\n```\n')"
lint fenced-files.md
has "a fenced-only Files block is a missing Files block" "$out" "ERROR Task 1: missing **Files:** block"

# --- parallel waves ---
waves_plan() { # waves_plan <Parallelism value> — three tasks; Tasks 2 and 3 share wave 2
  cat <<EOF
# Demo Implementation Plan

**Goal:** Demo.

**Spec:** \`docs/spec.md\`

**Execution:** subagent — \`claude --model sonnet --effort high\` — parallel waves

**Parallelism:** $1

**Integration check:** \`bash test.sh\`

**Worktree setup:** none

**Task check:** \`bash quick.sh\` — gate 1 has Tier: task

**CI:** none

**Plan review:** 2026-10-10 — dagents:judge-opus — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)

## Global Constraints

- Bash only.

## Contracts

None

## Assumptions (evidence)

- None.

## Task index

1. One
2. Two
3. Three

### Task 1: One

**Files:**
- Create: \`a.txt\`

**Depends on:** none

**Implementer:** dagents:impl-sonnet-low
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1

### Task 2: Two

**Files:**
- Create: \`b.txt\`
- Test: \`t/b.test.sh:3-9\`

**Depends on:** Task 1

**Implementer:** dagents:impl-sonnet-low
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1

### Task 3: Three

**Files:**
- Create: \`c.txt\`

**Depends on:** Task 1

**Implementer:** dagents:impl-sonnet-low
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
EOF
}
waves_plan 'waves — 1 | 2-3' > waves.md
lint waves.md --no-probe
check "waves: a clean plan exits 0" "$status" "0"
check "waves: no finding" "$out" "plan-lint: 0 errors, 0 warnings"
waves_plan 'sequential — one chain' > waves-seq.md
lint waves-seq.md --no-probe
lacks "sequential: Depends on lines are not checked" "$out" "Depends on"
waves_plan 'waves — 1 | two' > waves-bad.md
lint waves-bad.md --no-probe
has "waves: a bad range" "$out" "ERROR header: Parallelism waves must be '<N>' or '<A>-<B>' ranges"
waves_plan 'waves — 1-2 | 2-3' > waves-gap.md
lint waves-gap.md --no-probe
has "waves: overlapping ranges" "$out" "ascending, contiguous ranges covering Tasks 1-3 exactly once"
waves_plan 'waves — 1 | 2' > waves-short.md
lint waves-short.md --no-probe
has "waves: ranges must cover every task" "$out" "covering Tasks 1-3 exactly once"
waves_plan 'parallel' > waves-word.md
lint waves-word.md --no-probe
has "waves: an unknown strategy" "$out" "ERROR header: Parallelism line does not match"
waves_plan 'waves — 1 | 2-3' | sed 's#- Create: `c.txt`#- Modify: `t/b.test.sh:1-2`#' > waves-share.md
lint waves-share.md --no-probe
has "waves: a shared file, line ranges ignored" "$out" "ERROR header: wave 2: t/b.test.sh is named by Task 2, Task 3"
waves_plan 'waves — 1 | 2-3' | awk '/^\*\*Depends on:\*\* Task 1$/ && ++n == 2 { print "**Depends on:** Task 2"; next } { print }' > waves-dep.md
lint waves-dep.md --no-probe
has "waves: a same-wave dependency" "$out" "ERROR Task 3: Depends on Task 2 in the same wave (2)"
waves_plan 'waves — 1 | 2-3' | awk '/^\*\*Depends on:\*\* none$/ && !d++ { next } { print }' > waves-nodep.md
lint waves-nodep.md --no-probe
has "waves: every task needs a Depends on line" "$out" "ERROR Task 1: a waves plan needs a **Depends on:** line"
waves_plan 'waves — 1 | 2-3' | sed 's/risk 0 = 1$/risk 3 = 4/' > waves-risk.md
lint waves-risk.md --no-probe
has "waves: risk 3 runs alone" "$out" "ERROR Task 2: a risk-3 task must run alone in its wave"
lacks "waves: a wave of one may hold risk 3" "$out" "ERROR Task 1: a risk-3 task"
waves_plan 'waves — 1 | 2-3' | sed 's#- Create: `b.txt`#- Modify: `package-lock.json`#' > waves-lock.md
lint waves-lock.md --no-probe
has "waves: a lockfile runs alone" "$out" "ERROR Task 2: package-lock.json is a dependency manifest or lockfile"
waves_plan 'waves — 1 | 2-3' | sed '/^\*\*Integration check:\*\*/d; s/^\*\*Execution:\*\* subagent — `claude --model sonnet --effort high`/**Execution:** inline — `claude --model sonnet --effort low`/' > waves-inline.md
lint waves-inline.md --no-probe
has "waves: inline is refused" "$out" "ERROR header: parallel waves need a subagent Execution line"
has "waves: the integration check is required" "$out" "ERROR header: a waves plan needs its **Integration check:** line"
lacks "waves: the missing Integration check is an error, not a warning" "$out" "WARN header: no **Integration check:** line yet"
# An optional **Wave check:** line runs between the full checks of a waves plan.
with_wave_check() { # with_wave_check <line> — stdin plan with <line> after the Worktree setup line
  awk -v l="$1" '{ print } /^\*\*Worktree setup:\*\*/ { print ""; print l }'
}
waves_plan 'waves — 1 | 2-3' | with_wave_check '**Wave check:** `bash quick.sh`' > waves-check.md
lint waves-check.md --no-probe
check "waves: a Wave check line is accepted" "$out" "plan-lint: 0 errors, 0 warnings"
waves_plan 'waves — 1 | 2-3' | with_wave_check '**Wave check:**' > waves-check-empty.md
lint waves-check-empty.md --no-probe
has "waves: a Wave check line needs a command" "$out" "ERROR header: the **Wave check:** line names no command"
waves_plan 'sequential — one chain' | with_wave_check '**Wave check:** `bash quick.sh`' > seq-check.md
lint seq-check.md --no-probe
has "sequential: a Wave check line is flagged" "$out" "WARN header: **Wave check:** runs only between the waves of a waves plan"
lacks "sequential: a Wave check line is not an error" "$out" "ERROR header: the **Wave check:**"

# --- test tier and CI header lines ---
# The fixtures carry well-formed lines, so each case edits one line. A missing
# line warns, as a missing Plan review line does; a malformed line fails.
variant hdr-missing.md '/^\*\*Task check:\*\*/d; /^\*\*Integration check:\*\*/d; /^\*\*CI:\*\*/d'
lint hdr-missing.md
check "missing tier and CI lines: warnings only, exit 0" "$status" "0"
has "a missing Task check warns" "$out" "WARN header: no **Task check:** line yet"
has "a missing Integration check warns on a sequential plan" "$out" "WARN header: no **Integration check:** line yet"
has "a missing CI line warns" "$out" "WARN header: no **CI:** line yet"
has "the three warnings add to the fixture's one" "$out" "plan-lint: 0 errors, 4 warnings"

for bad in 'run the quick tests' 'none' 'none — whatever' 'selected' '`bash a.sh` `bash b.sh` — two commands' '`none — full suite every 3 tasks`'; do
  variant tc-bad.md "s#^\*\*Task check:\*\* .*#**Task check:** $bad#"
  lint tc-bad.md
  check "Task check '$bad': exit 1" "$status" "1"
  has "Task check '$bad': malformed" "$out" "ERROR header: **Task check:** must be one command code span, \"selected — gates.md task gates by path\" or \"none — the task's own tests\""
done
for ok in 'selected — gates.md task gates by path' "none — the task's own tests"; do
  variant tc-ok.md "s#^\*\*Task check:\*\* .*#**Task check:** $ok#"
  lint tc-ok.md
  check "Task check '$ok': no finding" "$status|$(grep -c 'Task check' <<<"$out")" "0|0"
done
variant tc-same.md 's#^\*\*Task check:\*\* .*#**Task check:** `bash test.sh` — the suite#'
lint tc-same.md
check "a task check equal to the integration check: exit 0" "$status" "0"
has "a task check equal to the integration check warns" "$out" "WARN header: **Task check:** equals the **Integration check:** command; the task check is never the full suite"
has "a task check equal to the integration check adds one warning" "$out" "plan-lint: 0 errors, 2 warnings"

variant ic-empty.md 's#^\*\*Integration check:\*\* .*#**Integration check:**#'
lint ic-empty.md
has "an Integration check with no command is an error" "$out" "ERROR header: **Integration check:** names no command"

CI_FULL='**CI:** `.github/workflows/check.yml` — platforms: ubuntu-latest, windows-latest — local: `node scripts/check.mjs` — uncovered: Windows Git Bash'
variant tc-none.md "s#^\*\*Task check:\*\* .*#**Task check:** none — full suite every 3 tasks#; s#^\*\*CI:\*\* none\$#${CI_FULL}#"
lint tc-none.md
check "the retired none form and a full CI line: exit 0" "$status" "0"
has "the retired none form warns" "$out" "WARN header: **Task check:** none — full suite every 3 tasks: the every-third-task schedule is retired; the plan runs as none — the task's own tests"
has "the retired none form adds one warning and no error" "$out" "plan-lint: 0 errors, 2 warnings"

for bad in 'maybe' \
  '`ci.yml` — platforms: linux — uncovered: none' \
  '`ci.yml` — platforms: linux — local: make test — uncovered: none' \
  '`ci.yml` — platforms: linux — local: `make test`' \
  '`ci.yml` — platforms: linux — local: `make test` — uncovered:'; do
  variant ci-bad.md "s#^\*\*CI:\*\* none\$#**CI:** $bad#"
  lint ci-bad.md
  check "CI '$bad': exit 1" "$status" "1"
  has "CI '$bad': malformed" "$out" 'ERROR header: **CI:** must be "none" or "<files> — platforms: … — local: … — uncovered: …"'
done

early() { # early <Early CI value> — the plan with a full CI line and that Early CI line; sets out and status
  variant early.md "s#^\*\*CI:\*\* none\$#${CI_FULL}\n\n**Early CI:** $1#"
  lint early.md
}
early 'after task 2 — consented 2026-10-31'
check "Early CI after the last task, consented: exit 0" "$status" "0"
lacks "Early CI after the last task, consented: no finding" "$out" "Early CI"
early 'after task 2'
check "Early CI without consent: exit 1" "$status" "1"
has "Early CI without consent" "$out" 'ERROR header: **Early CI:** lacks "— consented <YYYY-MM-DD>"'
early 'after task 2 — consented tomorrow'
has "Early CI with a malformed date lacks consent" "$out" 'ERROR header: **Early CI:** lacks "— consented <YYYY-MM-DD>"'
early 'after wave 2'
has "Early CI naming a wave on a sequential plan" "$out" "ERROR header: **Early CI:** names a wave on a sequential plan"
has "Early CI naming a wave, unconsented, also lacks consent" "$out" 'ERROR header: **Early CI:** lacks "— consented <YYYY-MM-DD>"'
early 'after task 3 — consented 2026-10-31'
has "Early CI naming a task past the last" "$out" "ERROR header: **Early CI:** names Task 3, past the last task"
early 'whenever — consented 2026-10-31'
has "Early CI with no recognised point" "$out" 'ERROR header: **Early CI:** must be "after wave <k>" or "after task <n>", then "— consented <YYYY-MM-DD>"'

waves_plan 'waves — 1 | 2-3' | sed '/^\*\*Task check:\*\*/d' | sed "s#^\*\*CI:\*\* none\$#${CI_FULL}\n\n**Early CI:** after wave 2 — consented 2026-10-31#" > waves-early.md
lint waves-early.md --no-probe
check "waves: no Task check and a wave Early CI: exit 0" "$status" "0"
has "waves: a missing Task check warns" "$out" "WARN header: no **Task check:** line yet"
lacks "waves: a wave Early CI is accepted" "$out" "Early CI"

# --- Step 1 forms ---
step1() { # step1 <Task 1 heading text> <Task 2 heading text> — the Claude plan with both Step 1 headings replaced
  claude_plan | sed -E \
    -e "s#^- \[ \] \*\*Step 1: Write the failing test\*\*\$#- [ ] **Step 1: $1**#" \
    -e "s#^- \[ \] \*\*Step 1: Write the failing test for the .+ column\*\*\$#- [ ] **Step 1: $2**#"
}
with_steps() { # with_steps <Task 1 heading> <Task 2 heading> <Task 3 heading> — a Step 1 line after each Evaluation line of the three-task plan on stdin
  S1=$1 S2=$2 S3=$3 awk '/^\*\*Evaluation:\*\*/ { n++; print; print ""; print "- [ ] **Step 1: " ENVIRON["S" n] "**"; next } { print }'
}
step1 'Write the failing test' $'Covered by Task 1\'s test `first`' > cov-ok.md
lint cov-ok.md
lacks "Step 1 forms: Write the failing test and a Covered by Task earlier in order are accepted" "$out" "Covered by Task"
step1 $'Covered by Task 2\'s test `second`' 'Extend the test `t/b.test.sh::second`' > cov-late.md
lint cov-late.md
has "Covered by a later task: it does not run before" "$out" "ERROR Task 1: Covered by Task 2 — Task 2 does not run before Task 1"
lacks "an Extend step counts as a test step" "$out" "Task 2 has no test step"
waves_plan 'sequential — one chain' | with_steps 'Write the failing test' $'Covered by Task 7\'s test `a`' $'Covered by Task 2\'s test `b`' > cov-seq.md
lint cov-seq.md --no-probe
has "Covered by a missing task" "$out" "ERROR Task 2: Covered by Task 7 — no such task"
has "Covered by a task with no test step" "$out" "ERROR Task 3: Covered by Task 2 — Task 2 has no test step"
lacks "a sequential plan: a lower task number runs before" "$out" "Task 3: Covered by Task 2 — Task 2 does not run before"
waves_plan 'waves — 1 | 2-3' | with_steps 'Write the failing test' 'Extend the test `t/b.test.sh::second`' $'Covered by Task 2\'s test `second`' > cov-wave.md
lint cov-wave.md --no-probe
has "a waves plan: Covered by a task in the same wave" "$out" "ERROR Task 3: Covered by Task 2 — Task 2 does not run before Task 3"
lacks "a waves plan: the covered task has a test step" "$out" "Task 2 has no test step"
waves_plan 'waves — 1 | 2 | 3' | with_steps 'Write the failing test' 'Extend the test `t/b.test.sh::second`' $'Covered by Task 2\'s test `second`' > cov-wave-ok.md
lint cov-wave-ok.md --no-probe
lacks "a waves plan: Covered by a task in an earlier wave is accepted" "$out" "Covered by Task"
lint cov-ok.md
lacks "a Covered by heading draws no form WARN" "$out" "none of the forms"
step1 'No new test, because the change is prose no script reads' 'Write the failing test' > nnt-ok.md
lint nnt-ok.md
check "No new test with a reason: exit 0" "$status" "0"
lacks "No new test with a reason: no Step 1 ERROR" "$out" "Step 1 must read"
lacks "No new test with a reason: no form WARN" "$out" "none of the forms"
for h in 'No new test' 'No new test, because' 'No new test, because .' 'No new test because x'; do
  step1 "$h" 'Write the failing test' > nnt-bad.md
  lint nnt-bad.md
  check "No new test without a reason ($h): exit 1" "$status" "1"
  has "No new test without a reason ($h): the ERROR" "$out" 'ERROR Task 1: Step 1 must read "No new test, because <reason>"'
  lacks "No new test without a reason ($h): no form WARN" "$out" "none of the forms"
done
step1 'Do it' 'Write the failing test' > nnt-warn.md
lint nnt-warn.md
check "an unrecognized Step 1 heading: exit 0" "$status" "0"
has "an unrecognized Step 1 heading: the WARN" "$out" 'WARN Task 1: Step 1 "Do it" is none of the forms in test-step-forms.md'
for h in 'Write the failing tests' 'Extend the test `t/a.test.sh::first`'; do
  step1 "$h" 'Write the failing test' > nnt-known.md
  lint nnt-known.md
  lacks "a recognized Step 1 heading draws no form WARN ($h)" "$out" "none of the forms"
done
waves_plan 'sequential — one chain' > nnt-nostep.md
lint nnt-nostep.md --no-probe
lacks "a task with no Step 1 line draws no form WARN" "$out" "none of the forms"
waves_plan 'sequential — one chain' | with_steps 'Write the failing test' 'No new test, because prose only' $'Covered by Task 2\'s test `b`' > nnt-cov.md
lint nnt-cov.md --no-probe
has "Covered by a No new test task: it has no test step" "$out" "ERROR Task 3: Covered by Task 2 — Task 2 has no test step"
lacks "a No new test task with a reason draws no form WARN" "$out" 'Task 2: Step 1'

# --- Spec paths resolve in the docs root ---
SH="$TMP/stores-home"; mkdir -p "$SH"
SR="$TMP/stores-repo"; git init -q "$SR"
M="$(git -C "$SR" rev-parse --show-toplevel)/docs"
mkdir -p "$M/dagents/specs" "$M/dagents/plans"
printf '# Spec\n' > "$M/dagents/specs/s.md"
printf '# P\n\n**Spec:** docs/dagents/specs/s.md\n\n### Task 1: One\n' > "$M/dagents/plans/p.md"
out=$(cd "$SR" && HOME=$SH bash "$LINT" docs/dagents/plans/p.md --no-probe 2>&1)
lacks "docs root: the Spec path resolves" "$out" "Spec path does not exist"
lacks "docs root: the plan is found by name" "$out" "no such plan file"
has "docs root: the lint ran to its summary" "$out" " errors, "

# --- Lenses lines ---
variant lens-low.md 's/^(\*\*Approach:\*\* inline - skip 2: follows the pattern)$/\1\n**Lenses:** security/'
lint lens-low.md
has "a Lenses line below risk 3 is an error" "$out" "ERROR Task 2: a **Lenses:** line needs risk 3 (risk is 2)"
variant lens-bad.md 's/risk 2 = 4$/risk 3 = 5/; s/^(\*\*Approach:\*\* inline - skip 2: follows the pattern)$/\1\n**Lenses:** security, nope/'
lint lens-bad.md
has "an unknown lens id is an error" "$out" "ERROR Task 2: **Lenses:** names no lens file: nope"
lacks "a known lens id is not flagged" "$out" "names no lens file: security"
lacks "risk 3 takes a Lenses line" "$out" "a **Lenses:** line needs risk 3"

# --- UI/UX contract (dagents:ui-ux) ---
cat > docs/ui-spec.md <<'EOF'
# Spec

## UI/UX contract

**UI/UX depth:** feature — a dialog

- **UI-1** — Dialog layout.
- **UX-1** — Escape closes the dialog.
- **UX-2** — Focus returns to the trigger.
- **OP-1** — Proven at 375 and 1440.
EOF
ui_plan() { # ui_plan <Task 1 UI/UX line or empty> <Task 2 UI/UX line or empty>
  cat <<EOF
# UI Plan

**Goal:** Demo.

**Spec:** \`docs/ui-spec.md\`

**Execution:** inline — \`claude --model sonnet --effort low\` — small

## Global Constraints

None.

## Contracts

None.

## Assumptions (evidence)

None.

## Task index

1. Dialog
2. Docs

### Task 1: Dialog

**Files:**
- Modify: \`src/Dialog.tsx\`

$1

### Task 2: Docs

**Files:**
- Modify: \`README.md\`

$2
EOF
}
ui_plan '' '' > ui-bad.md
out=$(bash "$LINT" ui-bad.md --no-probe 2>&1)
has "ui: a UI task without a UI/UX line" "$out" "ERROR Task 1: touches the UI file src/Dialog.tsx but has no **UI/UX:** line"
has "ui: an uncited UI item" "$out" "ERROR header: UI/UX contract item UI-1 is named by no task's **UI/UX:** line"
lacks "ui: an OP item needs no task" "$out" "item OP-1 is named by no task"
lacks "ui: a non-UI task needs no line" "$out" "ERROR Task 2: touches the UI file"
ui_plan '**UI/UX:** UI-1, UX-1, UX-9' '' > ui-undef.md
out=$(bash "$LINT" ui-undef.md --no-probe 2>&1)
has "ui: an undefined ID" "$out" "ERROR Task 1: **UI/UX:** cites UX-9, which the spec's UI/UX contract does not define"
has "ui: an item no task names" "$out" "item UX-2 is named by no task"
ui_plan '**UI/UX:** UI-1, UX-1' '**UI/UX:** UX-2' > ui-good.md
out=$(bash "$LINT" ui-good.md --no-probe 2>&1)
lacks "ui: a covered plan has no UI/UX finding" "$out" "UI/UX"
ui_plan "$(printf '#### Part A: layout\n\n**UI/UX:** UI-1, UX-1\n\n#### Part B: focus\n\n**UI/UX:** UX-2')" '' > ui-split.md
out=$(bash "$LINT" ui-split.md --no-probe 2>&1)
lacks "ui: a split task's Part B citation counts" "$out" "item UX-2 is named by no task"
sed 's#docs/ui-spec.md#docs/spec.md#' ui-bad.md > ui-nocontract.md
out=$(bash "$LINT" ui-nocontract.md --no-probe 2>&1)
lacks "ui: a spec without a contract asks for no line" "$out" "UI/UX"

fi
printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
