#!/usr/bin/env bash
# What a session tells its user while it works, through the public scripts.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
P="$ROOT/plugins/dagents"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <text> <needle>
  case $2 in
    *"$3"*) printf 'ok   - %s\n' "$1"; pass=$((pass + 1)) ;;
    *) printf 'FAIL - %s\n       missing: [%s]\n       in:      [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)) ;;
  esac
}
lacks() { # lacks <name> <text> <needle>
  case $2 in
    *"$3"*) printf 'FAIL - %s\n       unexpected: [%s]\n       in:         [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)) ;;
    *) printf 'ok   - %s\n' "$1"; pass=$((pass + 1)) ;;
  esac
}

TMP="$(mktemp -d)"
# With MSYS_NO_PATHCONV set, native git takes /tmp/… as a path on the drive, not Git Bash's /tmp.
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m -l "$TMP"); fi
trap 'cd / && rm -rf "$TMP"' EXIT
export HOME="$TMP/home"; mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR DR_HEAVY_RUN_HELD
export CLAUDE_CODE_SESSION_ID=wf-acc-dagents
export DR_HEAVY_RUN_DIR="$TMP/heavy-run"
export DAGENTS_CODEX_SESSION_DIR="$TMP/sessions"
export WORKFLOW_GUARD_CLAUDE_DIR="$TMP/wg" WORKFLOW_GUARD_MANAGED_DIR="$TMP/wg" WORKFLOW_GUARD_PROJECT_DIR="$TMP/wg"
TURNS="$HOME/.claude/dagents/sessions/turns"; mkdir -p "$TURNS"
mkrepo() {
  git init -q -b work "$1"
  git -C "$1" config user.name Tester; git -C "$1" config user.email tester@example.com
  printf 'one\n' > "$1/a.txt"; git -C "$1" add a.txt; git -C "$1" commit -q -m one
}
REPO="$TMP/repo"; mkrepo "$REPO"

model_transcript() { # model_transcript <model id>
  local t="$HOME/.claude/projects/fixture/$CLAUDE_CODE_SESSION_ID.jsonl"
  mkdir -p "$HOME/.claude/projects/fixture" "$HOME/.claude/dagents/sessions/by-id"
  printf '{"type":"assistant","isSidechain":false,"message":{"model":"%s","usage":{"input_tokens":1}}}\n' "$1" > "$t"
  printf '{"session_id":"%s","transcript_path":"%s"}\n' "$CLAUDE_CODE_SESSION_ID" "$t" \
    > "$HOME/.claude/dagents/sessions/by-id/$CLAUDE_CODE_SESSION_ID.json"
}
no_model() { rm -rf "$HOME/.claude/projects" "$HOME/.claude/dagents/sessions/by-id"; }
review_surface() {
  rm -rf "$DAGENTS_CODEX_SESSION_DIR"
  [ "$1" = true ] || return 0
  mkdir -p "$DAGENTS_CODEX_SESSION_DIR"
  printf '{"session_id":"%s","usable":true,"review":true,"lane":false}\n' "$CLAUDE_CODE_SESSION_ID" > "$DAGENTS_CODEX_SESSION_DIR/$CLAUDE_CODE_SESSION_ID.json"
}

# ---------------------------------------------------- scripts/ask
ask() { (cd "$REPO" && bash "$P/scripts/ask" "$@"); }
MARK="$TURNS/$CLAUDE_CODE_SESSION_ID.asked"
err=$(ask 'Should I merge now?' 2>&1 >/dev/null); st=$?
check "a question holding I exits 2" "$st" "2"
has "the refusal names the word" "$err" '"I"'
has "the refusal names --as-written" "$err" '--as-written'
check "no marker is written" "$([ -e "$MARK" ] && echo yes || echo no)" "no"
ask --as-written 'Should I merge now?' >/dev/null 2>&1
check "--as-written writes the question" "$?:$(cat "$MARK" 2>/dev/null)" "0:Should I merge now?"
ask 'Should Claude merge now, or will you review first?' >/dev/null 2>&1; check "a question naming the agent exits 0" "$?" "0"
ask 'Does `I` stay in the "tell me" template for you?' >/dev/null 2>&1; check "backticks and double quotes are not checked" "$?" "0"
ask 'Is I/O through my.cnf safe for you?' >/dev/null 2>&1; check "I/O and my.cnf are not first-person words" "$?" "0"

# ------------------------------------------------------- seat-floor
floor() { out=$(cd "$REPO" && bash "$P/scripts/seat-floor" "$@" 2>&1); st=$?; }
no_model; model_transcript claude-fable-5-2
floor --kind critic dagents:judge-opus
check "a critic below a fable session is skipped" "$st:$out" "0:skip reason=below-session model=fable
Review skipped: critic — dagents:judge-opus is below the session's model (fable)"
floor --kind bogus dagents:judge-opus; check "an unknown kind exits 2" "$st" "2"
floor --kind requested dagents:judge-opus
check "a requested review is raised" "$out" "seat=dagents:judge-fable raised-from=dagents:judge-opus model=fable"

# --------------------------------------------------- review-route
sed 's/^|//' > "$TMP/plan.md" <<'PLAN'
|# Routing Fixture Plan
|
|**Goal:** Fixture.
|
|## Task index
|
|1. light low
|2. risk three
|3. band six
|
|### Task 1: light low
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
|
|### Task 2: risk three
|
|**Implementer:** dagents:impl-sonnet-high
|**Evaluation:** files 1 - spec 1 - coupling 1 - risk 3 = 6
|
|### Task 3: band six
|
|**Implementer:** dagents:impl-opus-medium
|**Evaluation:** files 2 - spec 2 - coupling 1 - risk 1 = 6
PLAN
route() { out=$(cd "$REPO" && bash "$P/scripts/review-route" "$TMP/plan.md" "$@" 2>&1); st=$?; }
review_surface false; no_model; model_transcript claude-fable-5-2
route --plan-round 1
has "a fable transcript, no external reviewer open: primary=skip" "$out" "primary=skip"
has "... and floor=fable" "$out" "floor=fable"
for surface in true false; do
  review_surface $surface
  for t in 1 2 3; do
    no_model; route --task "$t"; today="$st:$out"
    model_transcript claude-fable-5-2; route --task "$t"
    check "task $t routes as today on a fable session (reviewer open: $surface)" "$st:$out" "$today"
  done
done

# --------------------------------------------- selected task checks
GR="$TMP/gates"; mkrepo "$GR"; mkdir -p "$GR/docs/dagents/plans"
GM=$(cd "$GR" && bash "$P/scripts/dagents-path" docs gates.md | tr -d '\r'); mkdir -p "$(dirname "$GM")"
cat > "$GM" <<'GATES'
# Gates

## 1. Lib check
Command: `bash check-lib.sh`
Green: exit 0
Evidence: exit
Tier: task
Paths: lib/*
Budget: 30s

## 2. Always check
Command: `bash always.sh`
Green: exit 0
Evidence: exit
Tier: task
Budget: 30s

## 3. Docs check
Command: `bash check-docs.sh`
Green: exit 0
Evidence: exit
Tier: task
Paths: docs/*
Budget: 30s
GATES
cat > "$GR/docs/dagents/plans/2026-12-09-w.md" <<'PLAN'
# W Implementation Plan

**Goal:** Demo.

**Execution:** subagent — `claude --model sonnet --effort high` — fixture

**Parallelism:** waves — 1-2 | 3

**Task check:** selected — gates.md task gates by path

**Integration check:** `bash full.sh`

**CI:** none

## Task index

1. Lib thing
2. Lib again
3. Docs thing

### Task 1: Lib thing

**Files:**
- Create: `lib/a.sh`

**Implementer:** dagents:impl-sonnet-high
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1

- [ ] **Step 1: Do it**

### Task 2: Lib again

**Files:**
- Create: `lib/b.sh`

**Implementer:** dagents:impl-sonnet-high
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1

- [ ] **Step 1: Do it**

### Task 3: Docs thing

**Files:**
- Create: `docs/c.md`

**Implementer:** dagents:impl-sonnet-high
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1

- [ ] **Step 1: Do it**
PLAN
git -C "$GR" add -A; git -C "$GR" commit -q -m plan
PLANF=docs/dagents/plans/2026-12-09-w.md
WSD=$(cd "$GR" && bash "$P/scripts/sdd-workspace" "$PLANF" | tr -d '\r')
step_suite() { jq -r '.suite // empty' "$WSD/task-$1-step.json" 2>/dev/null | tr -d '\r'; }
out=$(cd "$GR" && bash "$P/scripts/task-step" start "$PLANF" 1 2>&1); st=$?
check "task-step start exits 0" "$st" "0"
check "two selected task gates are recorded as one suite joined with && in manifest order" "$(step_suite 1)" "bash check-lib.sh && bash always.sh"
lacks "the step's suite is never the integration check" "$(step_suite 1)" "full.sh"
rm -f "$WSD"/task-3-step.json
sed -i '/^## 1. Lib check/,/^$/d' "$GM"; sed -i '/^## 2. Always check/,/^$/d' "$GM"
printf '# Gates\n\n## 1. Docs check\nCommand: `bash check-docs.sh`\nGreen: exit 0\nEvidence: exit\nTier: task\nPaths: docs/*\nBudget: 30s\n' > "$GM"
git -C "$GR" add -A; git -C "$GR" commit -q -m 'one gate'
out=$(cd "$GR" && bash "$P/scripts/task-step" start "$PLANF" 2 2>&1)
check "with none selected the step records no suite (a step file exists)" "$([ -f "$WSD/task-2-step.json" ] && echo file):$(step_suite 2)" "file:"
out=$(cd "$GR" && bash "$P/scripts/wave" check-due "$PLANF" 1 2>&1)
check "wave check-due prints none when no task check is selected for the wave" "$out" "none"
out=$(cd "$GR" && bash "$P/scripts/wave" check-due "$PLANF" 2 2>&1)
check "wave check-due prints task-checks and the selected command" "$out" "task-checks
bash check-docs.sh"
sed -i 's/^\*\*Parallelism:.*/&\n\n**Wave check:** `bash wave.sh`/' "$GR/$PLANF"
out=$(cd "$GR" && bash "$P/scripts/wave" check-due "$PLANF" 1 2>&1)
check "wave check-due prints wave-check when the plan has a Wave check" "$out" "wave-check"
check "wave check-due never prints full" "$(cd "$GR" && for k in 1 2; do bash "$P/scripts/wave" check-due "$PLANF" $k; done 2>&1 | grep -cx full)" "0"

echo "# dagents: $pass passed, $fail failed"
[ "$fail" -eq 0 ]
