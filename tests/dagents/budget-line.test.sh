#!/usr/bin/env bash
# task-brief and review-package carry the budget line, so the controller sees
# the session budget before every task and every review without an extra
# request. A measurement problem must never fail them.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/run-state.sh"
P="$HERE/../../plugins/dagents"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
# MSYS_NO_PATHCONV is exported below so jq --arg values stay opaque, which
# also stops Git Bash converting a POSIX TMP for native git; hand git a
# mixed-form path it understands on every host.
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME/.claude"
printf '{"autoCompactWindow": 650000}
' > "$HOME/.claude/settings.json"
export MSYS_NO_PATHCONV=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
unset DAGENTS_BUDGET DAGENTS_JQ DR_SUPERPOWERS_BUDGET DR_SUPERPOWERS_JQ CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR

REPO="$TMP/repo"
git init -q "$REPO"
mkdir -p "$REPO/docs"
printf '# Plan\n\n### Task 1: First\n\nBody.\n\n### Task 2: Second\n\nBody.\n\n### Task 3: Third\n\nBody.\n' > "$REPO/docs/plan.md"
git -C "$REPO" add -A && git -C "$REPO" commit -qm plan
BASE=$(git -C "$REPO" rev-parse HEAD)
printf 'x\n' > "$REPO/file.txt"
git -C "$REPO" add -A && git -C "$REPO" commit -qm file
cd "$REPO"

# --- no transcript: unknown, exit unchanged ---
out=$(bash "$P/scripts/task-brief" docs/plan.md 1 2>/dev/null); status=$?
check "task-brief: exit 0 with no transcript" "$status" "0"
check "task-brief: first line unchanged" "$(sed -n 1p <<<"$out" | cut -c1-6)" "wrote "
check "task-brief: last line is the budget line" "$(tail -n 1 <<<"$out")" \
  "budget: unknown — unknown — no transcript found"

# --- over budget: handoff, exit unchanged ---
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi; }
KEY=$(printf '%s' "$(native "$(pwd)")" | tr -c 'A-Za-z0-9' '-')
mkdir -p "$HOME/.claude/projects/$KEY" "$HOME/.claude/dagents/sessions"
T="$HOME/.claude/projects/$KEY/s-1.jsonl"
printf '{"type":"assistant","isSidechain":false,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":500000}}}\n' > "$T"
jq -n --arg tp "$T" '{session_id:"s-1",transcript_path:$tp}' > "$HOME/.claude/dagents/sessions/$KEY.json"

out=$(bash "$P/scripts/review-package" docs/plan.md "$BASE" HEAD 2>/dev/null); status=$?
check "review-package: exit 0 over budget" "$status" "0"
check "review-package: first line unchanged" "$(sed -n 1p <<<"$out" | cut -c1-6)" "wrote "
check "review-package: budget line says handoff" "$(tail -n 1 <<<"$out")" \
  "budget: 500k of 465k (107%) — handoff — source: record"
out=$(bash "$P/scripts/task-brief" docs/plan.md 1 2>/dev/null)
check "task-brief: budget line says handoff" "$(tail -n 1 <<<"$out")" \
  "budget: 500k of 465k (107%) — handoff — source: record"

# --- the plan's last two tasks and its final phase keep the task budget ---
# In strict mode they are measured against it but never hand off, so the plan
# finishes here; review-package says where the plan stands as task-brief does.
L="$REPO/.dagents/sdd/plan/progress.md"
mkdir -p "$(dirname "$L")"
printf '# SDD ledger — plan: docs/plan.md
Task 1: complete (commit abc1234)
' > "$L"
out=$(bash "$P/scripts/task-brief" docs/plan.md 2 2>/dev/null)
check "task-brief: two tasks left: the tail line" "$(tail -n 1 <<<"$out")" \
  "budget (last 2 tasks): 500k of 465k (107%) — ok — source: record"
out=$(bash "$P/scripts/review-package" docs/plan.md "$BASE" HEAD 2>/dev/null)
check "review-package: two tasks left: the tail line" "$(tail -n 1 <<<"$out")" \
  "budget (last 2 tasks): 500k of 465k (107%) — ok — source: record"
printf 'Task 2: complete (commit abc1235)
' >> "$L"
out=$(bash "$P/scripts/task-brief" docs/plan.md 3 2>/dev/null)
check "task-brief: one task left: the tail line" "$(tail -n 1 <<<"$out")" \
  "budget (last task): 500k of 465k (107%) — ok — source: record"
printf '{"type":"assistant","isSidechain":false,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":560000}}}\n' > "$T"
out=$(bash "$P/scripts/task-brief" docs/plan.md 3 2>/dev/null); status=$?
check "task-brief: far past the budget in the tail: still ok" "$(tail -n 1 <<<"$out")" \
  "budget (last task): 560k of 465k (120%) — ok — source: record"
check "task-brief: far past the budget in the tail: exit unchanged" "$status" "0"
printf 'Task 3: complete (commit abc1236)
' >> "$L"
out=$(bash "$P/scripts/review-package" docs/plan.md "$BASE" HEAD 2>/dev/null)
check "review-package: every task complete: the final line" "$(tail -n 1 <<<"$out")" \
  "budget (final): 560k of 465k (120%) — ok — source: record"
rm -f "$L"
printf '{"type":"assistant","isSidechain":false,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":500000}}}\n' > "$T"

# --- relaxed handoff: a task brief measures against the final-phase limit ---
mkdir -p "$HOME/.dagents"
printf '{"handoffMode":"relaxed"}\n' > "$HOME/.dagents/config.json"
out=$(bash "$P/scripts/task-brief" docs/plan.md 1 2>/dev/null)
check "task-brief: relaxed measures against the final-phase limit" "$(tail -n 1 <<<"$out")" \
  "budget (relaxed): 500k of 553k (90%) — ok — source: record"
# 680k at an 800k window: the figure the cockpit's finalLimitFor asserts too.
printf '{"autoCompactWindow": 800000}\n' > "$HOME/.claude/settings.json"
out=$(bash "$P/scripts/task-brief" docs/plan.md 1 2>/dev/null)
check "task-brief: relaxed at an 800k window" "$(tail -n 1 <<<"$out")" \
  "budget (relaxed): 500k of 680k (73%) — ok — source: record"
printf '{"autoCompactWindow": 650000}\n' > "$HOME/.claude/settings.json"
rm -f "$HOME/.dagents/config.json"

# --- an auto run bound to this session reads the same line ---
mkdir -p "$HOME/.claude/dagents/sessions/cockpit"
date +%s > "$HOME/.claude/dagents/sessions/cockpit/s-1"
bash "$P/scripts/auto-run" --session s-1 start --spec docs/spec.md --register docs/reg.md >/dev/null
out=$(CLAUDE_CODE_SESSION_ID=s-1 bash "$P/scripts/task-brief" docs/plan.md 1 2>/dev/null); status=$?
check "task-brief: an auto run says handoff past the task budget" "$(tail -n 1 <<<"$out")" \
  "budget: 500k of 465k (107%) — handoff — source: record"
check "task-brief: exit unchanged under an auto run" "$status" "0"
out=$(CLAUDE_CODE_SESSION_ID=s-1 bash "$P/scripts/review-package" docs/plan.md "$BASE" HEAD 2>/dev/null)
check "review-package: an auto run says handoff past the task budget" "$(tail -n 1 <<<"$out")" \
  "budget: 500k of 465k (107%) — handoff — source: record"
printf '# SDD ledger — plan: docs/plan.md\nTask 1: complete (commit abc1234)\nTask 2: complete (commit abc1235)\n' > "$L"
out=$(CLAUDE_CODE_SESSION_ID=s-1 bash "$P/scripts/task-brief" docs/plan.md 3 2>/dev/null)
check "task-brief: an auto run keeps the tail limit" "$(tail -n 1 <<<"$out")" \
  "budget (last task): 500k of 465k (107%) — ok — source: record"
rm -f "$L"
cp "$T" "$HOME/.claude/projects/$KEY/s-2.jsonl"
out=$(CLAUDE_CODE_SESSION_ID=s-2 bash "$P/scripts/task-brief" docs/plan.md 1 2>/dev/null)
check "task-brief: another session keeps the task budget" "$(tail -n 1 <<<"$out")" \
  "budget: 500k of 465k (107%) — handoff — source: record"
rm -f "$HOME/.claude/projects/$KEY/s-2.jsonl"

# --- task_complete_prints_auto_line: the run's line comes last, of its phase's kind (spec here) ---
usage() { printf '{"type":"assistant","isSidechain":false,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":%s}}}\n' "$1" > "$T"; }
usage 300000
out=$(CLAUDE_CODE_SESSION_ID=s-1 bash "$P/scripts/auto-run" task-complete 2>/dev/null); status=$?
check "task_complete_prints_auto_line: exit 0 under budget" "$status" "0"
check "task_complete_prints_auto_line: the last line is the run's line" "$(tail -n 1 <<<"$out")" \
  "budget (plan): 300k of 553k (54%) — ok — source: record"
usage 600000
out=$(CLAUDE_CODE_SESSION_ID=s-1 bash "$P/scripts/auto-run" task-complete 2>/dev/null); status=$?
check "task_complete_prints_auto_line: exit 0 over the limit" "$status" "0"
check "task_complete_prints_auto_line: the last line says handoff" "$(tail -n 1 <<<"$out")" \
  "budget (plan): 600k of 553k (108%) — handoff — source: record"
usage 500000
# A completion on the run's base branch in the execute phase stops the run.
AUTO_STATE_REPO="$REPO"
jq '.phase = "execute"' "$(run_state_file "$AUTO_STATE_REPO")" > "$(run_state_file "$AUTO_STATE_REPO").tmp" && mv "$(run_state_file "$AUTO_STATE_REPO").tmp" "$(run_state_file "$AUTO_STATE_REPO")"
out=$(CLAUDE_CODE_SESSION_ID=s-1 bash "$P/scripts/auto-run" task-complete 2>/dev/null); status=$?
check "task_complete_prints_auto_line: a stopped run exits 5" "$status" "5"
check "task_complete_prints_auto_line: a stopped run prints no budget line" "$(grep -c '^budget' <<<"$out")" "0"
bash "$P/scripts/auto-run" --session s-1 stop >/dev/null 2>&1

# --- a missing task still fails the way it did ---
bash "$P/scripts/task-brief" docs/plan.md 9 >/dev/null 2>&1; status=$?
check "task-brief: missing task still exits 3" "$status" "3"

# --- header excerpt, --header, amendments ---
cat > docs/full.md <<'EOF'
# Plan

**Execution:** subagent — `claude --model sonnet --effort high` — x

## Global Constraints

- Bash only.

## Contracts

- `greet NAME` prints `hello NAME`.

## Task index

1. One

### Task 1: One

Print `hello NAME`.
EOF
out=$(bash "$P/scripts/task-brief" docs/full.md 1 "$TMP/b1.md" 2>/dev/null); status=$?
check "task-brief: explicit OUTFILE exit 0" "$status" "0"
check "task-brief: brief carries the excerpt heading" "$(grep -c '^## Plan header excerpt$' "$TMP/b1.md")" "1"
check "task-brief: excerpt carries Global Constraints" "$(grep -c '^- Bash only.$' "$TMP/b1.md")" "1"
check "task-brief: brief ends with Contracts" "$(tail -n 1 "$TMP/b1.md")" '- `greet NAME` prints `hello NAME`.'
check "task-brief: excerpt carries Contracts" "$(grep -c '^- `greet NAME` prints `hello NAME`.$' "$TMP/b1.md")" "1"
check "task-brief: excerpt omits Task index" "$(grep -c '^## Task index$' "$TMP/b1.md")" "0"
# plan-lint accepts a heading with trailing spaces, so the brief must too.
sed 's/^## Contracts$/## Contracts  /' docs/full.md > docs/spaced.md
bash "$P/scripts/task-brief" docs/spaced.md 1 "$TMP/b-spaced.md" >/dev/null 2>&1
check "task-brief: a trailing-space heading keeps its section" "$(grep -c '^- `greet NAME` prints `hello NAME`.$' "$TMP/b-spaced.md")" "1"

# A fenced `## ` line inside Contracts must not end the excerpt.
cat > docs/fenced.md <<'EOF'
# Plan

## Global Constraints

- Bash only.

## Contracts

- k1
```text
## not a section
```
- k2

## Task index

1. One

### Task 1: One

Body.
EOF
out=$(bash "$P/scripts/task-brief" docs/fenced.md 1 "$TMP/b4.md" 2>/dev/null); status=$?
check "task-brief: fenced-heading plan exit 0" "$status" "0"
check "task-brief: excerpt keeps Contracts before the fence" "$(grep -c '^- k1$' "$TMP/b4.md")" "1"
check "task-brief: excerpt keeps the fenced heading" "$(grep -c '^## not a section$' "$TMP/b4.md")" "1"
check "task-brief: excerpt survives the fence" "$(grep -c '^- k2$' "$TMP/b4.md")" "1"
check "task-brief: excerpt fence is closed" "$(grep -c '^```text$\|^```$' "$TMP/b4.md")" "2"
check "task-brief: fenced-heading excerpt omits Task index" "$(grep -c '^## Task index$' "$TMP/b4.md")" "0"
out=$(bash "$P/scripts/task-brief" --header docs/full.md 2>/dev/null); status=$?
check "task-brief --header: exit 0" "$status" "0"
check "task-brief --header: default path" "$(sed -n 1p <<<"$out" | grep -c 'plan-header.md: ')" "1"
check "task-brief --header: stops before Task 1" "$(tail -n 1 "$REPO/.dagents/sdd/full/plan-header.md")" ""
check "task-brief --header: carries Task index" "$(grep -c '^## Task index$' "$REPO/.dagents/sdd/full/plan-header.md")" "1"
mkdir -p "$REPO/.dagents/sdd/full"
printf '## A1 — Task 1\nReason: r\nCost if wrong: c\n### Old\n````text\nPrint `hello NAME`.\n````\n### New\n````text\nPrint `hi NAME`.\n````\n\n## A2 — Header\nReason: r\nCost if wrong: c\n### Old\n````text\n- Bash only.\n````\n### New\n````text\n- Bash 4 or later.\n````\n' \
  > "$REPO/.dagents/sdd/full/amendments.md"
bash "$P/scripts/task-brief" docs/full.md 1 "$TMP/b2.md" >/dev/null 2>&1
check "task-brief: amendment applied to the task, explicit OUTFILE" "$(grep -c '^Print `hi NAME`.$' "$TMP/b2.md")" "1"
check "task-brief: amendment applied to the excerpt" "$(grep -c '^- Bash 4 or later.$' "$TMP/b2.md")" "1"
bash "$P/scripts/task-brief" --header docs/full.md >/dev/null 2>&1
check "task-brief --header: amendment applied" "$(grep -c '^- Bash 4 or later.$' "$REPO/.dagents/sdd/full/plan-header.md")" "1"
printf '## A1 — Task 1\nReason: r\nCost if wrong: c\n### Old\n````text\nnot there\n````\n### New\n````text\nx\n````\n' \
  > "$REPO/.dagents/sdd/full/amendments.md"
err=$(bash "$P/scripts/task-brief" docs/full.md 1 "$TMP/b3.md" 2>&1 >/dev/null); status=$?
check "task-brief: non-applying amendment exits 4" "$status" "4"
check "task-brief: names the amendment" "$err" "amendment A1 does not apply"
bash "$P/scripts/task-brief" --header >/dev/null 2>&1; status=$?
check "task-brief --header without a plan: exit 2" "$status" "2"

# --- UI/UX contract items (dagents:ui-ux) ---
cat > docs/ui-spec.md <<'EOF'
# Spec

## UI/UX contract

**UI/UX depth:** feature — a dialog

- **UX-1** — Escape closes the dialog.
  Focus returns to the trigger.
- **UX-2** — The dialog traps focus.
EOF
cat > docs/ui-plan.md <<'EOF'
# Plan

**Spec:** `docs/ui-spec.md`

**Execution:** subagent — `claude --model sonnet --effort high` — x

## Global Constraints

- Bash only.

## Contracts

- None.

## Task index

1. Dialog
2. Docs

### Task 1: Dialog

**UI/UX:** UX-1

Build the dialog.

### Task 2: Docs

Write the docs.
EOF
bash "$P/scripts/task-brief" docs/ui-plan.md 1 "$TMP/ui1.md" >/dev/null 2>&1
check "task-brief: a UI task's brief carries the items heading" "$(grep -c '^## UI/UX contract items$' "$TMP/ui1.md")" "1"
check "task-brief: the cited item, verbatim with its continuation" \
  "$(grep -c -e '^- \*\*UX-1\*\* — Escape closes the dialog\.$' -e '^  Focus returns to the trigger\.$' "$TMP/ui1.md")" "2"
check "task-brief: an uncited item is left out" "$(grep -c 'UX-2' "$TMP/ui1.md")" "0"
check "task-brief: the items come after the excerpt" \
  "$([ "$(grep -n '^## UI/UX contract items$' "$TMP/ui1.md" | cut -d: -f1)" -gt "$(grep -n '^## Plan header excerpt$' "$TMP/ui1.md" | cut -d: -f1)" ] && echo yes || echo no)" "yes"
bash "$P/scripts/task-brief" docs/ui-plan.md 2 "$TMP/ui2.md" >/dev/null 2>&1
check "task-brief: a task without a UI/UX line gets no items" "$(grep -c 'UI/UX contract items' "$TMP/ui2.md")" "0"
cat > docs/ui-split.md <<'EOF'
# Plan

**Spec:** `docs/ui-spec.md`

**Execution:** subagent — `claude --model sonnet --effort high` — x

## Global Constraints

- Bash only.

## Contracts

- None.

## Task index

1. Dialog

### Task 1: Dialog

#### Part A: layout

**UI/UX:** UX-1

Build the dialog.

#### Part B: focus

**UI/UX:** UX-2

Trap focus.
EOF
bash "$P/scripts/task-brief" docs/ui-split.md 1 "$TMP/ui-split.md" >/dev/null 2>&1
check "task-brief: a split task's brief carries Part B's item" \
  "$(grep -c '^- \*\*UX-2\*\* — The dialog traps focus\.$' "$TMP/ui-split.md")" "1"

# --- the task number is digits ---
bash "$P/scripts/task-brief" docs/plan.md 1x >/dev/null 2>&1; status=$?
check "task-brief: a non-numeric task number exits 2" "$status" "2"

# --- the package pins its revisions to commits ---
out=$(bash "$P/scripts/review-package" docs/plan.md "$BASE" HEAD 2>/dev/null)
pkg_file=$(sed -n 's/^wrote \(.*\): [0-9]* commit(s).*/\1/p' <<<"$out")
check "review-package: the header pins HEAD to its commit" "$(sed -n 1p "$pkg_file" 2>/dev/null)" \
  "# Review package: $BASE..$(git -C "$REPO" rev-parse HEAD)"

# --- the package leaves out the branch's own design documents ---
# The suite's MSYS_NO_PATHCONV would hide a pathspec Git Bash rewrites.
PKG="$TMP/pkg"
git init -q "$PKG"
mkdir -p "$PKG/docs/dagents/specs" "$PKG/docs/dagents/plans" "$PKG/docs/dagents/registers" "$PKG/docs/superpowers/plans" "$PKG/docs/guide" "$PKG/src/deep"
printf '# Plan\n\n### Task 1: First\n\nBody.\n' > "$PKG/docs/dagents/plans/p.md"
printf 'a\n' > "$PKG/src/deep/code.txt"
printf 'a\n' > "$PKG/docs/guide/g.md"
printf 'a\n' > "$PKG/docs/dagents/specs/s.md"
printf 'a\n' > "$PKG/docs/dagents/registers/r.md"
printf 'a\n' > "$PKG/docs/superpowers/plans/old.md"
git -C "$PKG" add -A && git -C "$PKG" commit -qm pkg-base
PBASE=$(git -C "$PKG" rev-parse HEAD)
for f in docs/dagents/specs/s.md docs/dagents/plans/p.md docs/dagents/registers/r.md docs/superpowers/plans/old.md; do printf 'b\n' >> "$PKG/$f"; done
git -C "$PKG" add -A && git -C "$PKG" commit -qm pkg-docs
PDOCS=$(git -C "$PKG" rev-parse HEAD)
printf 'b\n' >> "$PKG/src/deep/code.txt"
printf 'b\n' >> "$PKG/docs/guide/g.md"
git -C "$PKG" add -A && git -C "$PKG" commit -qm pkg-code
pkg() { # pkg <directory to run from> <base> <head> <output name>
  (cd "$1" && env -u MSYS_NO_PATHCONV bash "$P/scripts/review-package" "$PKG/docs/dagents/plans/p.md" "$2" "$3" "$TMP/$4" >/dev/null 2>&1)
}
count() { grep -cF -- "$2" "$TMP/$1"; }
pkg "$PKG" "$PBASE" HEAD mixed.diff
check "package: the code is diffed" "$(count mixed.diff 'diff --git a/src/deep/code.txt')" "1"
for f in docs/dagents/specs/s.md docs/dagents/plans/p.md docs/dagents/registers/r.md docs/superpowers/plans/old.md; do
  check "package: $f is not diffed" "$(count mixed.diff "diff --git a/$f")" "0"
  check "package: $f is not in the stat" "$(grep -cE -- " ${f//./\\.} +\\|" "$TMP/mixed.diff")" "0"
done
check "package: the left-out line names each file" "$(grep '^Left out: ' "$TMP/mixed.diff")" \
  "Left out: docs/dagents/plans/p.md, docs/dagents/registers/r.md, docs/dagents/specs/s.md, docs/superpowers/plans/old.md — the seat has the spec and plan by path, or the brief"
check "package: another document stays" "$(count mixed.diff 'diff --git a/docs/guide/g.md')" "1"
check "package: the commit list keeps every commit" "$(count mixed.diff ' pkg-docs'):$(count mixed.diff ' pkg-code')" "1:1"
pkg "$PKG" "$PBASE" "$PDOCS" docs-only.diff
check "package: a documents-only range keeps its diff" "$(count docs-only.diff 'diff --git a/docs/dagents/specs/s.md')" "1"
check "package: a documents-only range leaves nothing out" "$(count docs-only.diff 'Left out:')" "0"
pkg "$PKG/src/deep" "$PBASE" HEAD subdir.diff
check "package: the same from a subdirectory" "$(cat "$TMP/subdir.diff")" "$(cat "$TMP/mixed.diff")"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
