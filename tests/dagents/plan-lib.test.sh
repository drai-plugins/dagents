#!/usr/bin/env bash
# lib/plan.sh is the one plan parser every script shares, so all of them agree
# on what a task, the header and an amendment are: fences by the CommonMark
# rule, CRLF tolerated.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# final_review_state LEDGER [DIR]: plan.mjs's planFinalReviewState, which the
# shell's plan_final_review_state gave way to, on native paths.
frs_nat() { if [ -n "$1" ] && command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
FRS_PLAN=$(frs_nat "$HERE/../../plugins/dagents/scripts/lib/core/plan.mjs")
final_review_state() {
  node --input-type=module -e 'const [file, ...a] = process.argv.slice(1); const { pathToFileURL } = await import("node:url"); const { planFinalReviewState } = await import(pathToFileURL(file).href);
process.stdout.write(planFinalReviewState(...a.filter(Boolean)));' "$FRS_PLAN" "$(frs_nat "$1")" "$(frs_nat "${2:-}")"
}
. "$HERE/../../plugins/dagents/scripts/lib/plan.sh"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

printf '# Plan\n### Task 10x: Invalid\n### Task 11: Valid\n' > "$TMP/invalid-number.md"
check "plan_tasks: numeric prefix is not a task number" "$(plan_tasks "$TMP/invalid-number.md" | cut -f1)" "11"

# --- plan_tasks and ledger_done ---
printf '# Plan\n\n### Task 1: First thing\n\n```bash\n### Task 9: fenced\n```\n\n## Task 2 - Second\n\n### Task 10: Tenth\n' > "$TMP/plan.md"
check "plan_tasks: numbers outside fences" "$(plan_tasks "$TMP/plan.md" | cut -f1 | tr '\n' ' ')" "1 2 10 "
check "plan_tasks: titles" "$(plan_tasks "$TMP/plan.md" | cut -f2 | tr '\n' '|')" "First thing|Second|Tenth|"
sed 's/$/\r/' "$TMP/plan.md" > "$TMP/crlf.md"
check "plan_tasks: CRLF" "$(plan_tasks "$TMP/crlf.md" | cut -f2 | tr '\n' '|')" "First thing|Second|Tenth|"
printf '# P\n\n### Task 1: One\n\n### Task 10x: not a task\n\n### Task 2\n' > "$TMP/suffix.md"
check "plan_tasks: a number with a letter after it is no task" "$(plan_tasks "$TMP/suffix.md" | cut -f1 | tr '\n' ' ')" "1 2 "
printf '# Empty\n' > "$TMP/none.md"
check "plan_tasks: no tasks prints nothing" "$(plan_tasks "$TMP/none.md")" ""
printf '# P\n\n### Task 1: One\n\n````markdown\n```bash\necho hi\n```\n### Task 9: inside\n````\n\n~~~\n### Task 8: tilde\n~~~\n\n### Task 2: Two\n' > "$TMP/nested.md"
check "plan_tasks: a 4-backtick fence holds 3-backtick fences" "$(plan_tasks "$TMP/nested.md" | cut -f1 | tr '\n' ' ')" "1 2 "

printf '# SDD ledger — plan: x\nTask 2: complete (a)\nTask 1: fix round 1/5 (x)\nTask 1: complete (b)\nTask 2: complete (again)\nGroup 1-2: review round 1/5\n' > "$TMP/ledger.md"
check "ledger_done: unique and sorted" "$(ledger_done "$TMP/ledger.md" | tr '\n' ' ')" "1 2 "
sed 's/$/\r/' "$TMP/ledger.md" > "$TMP/ledger-crlf.md"
check "ledger_done: CRLF" "$(ledger_done "$TMP/ledger-crlf.md" | tr '\n' ' ')" "1 2 "
printf '# SDD ledger — plan: x\nTask 3: fix round 1/5 (x)\n' > "$TMP/open.md"
check "ledger_done: nothing complete" "$(ledger_done "$TMP/open.md")" ""


# --- header, header lines and task text ---
printf '# P\n\n**Spec:** `a.md`\n\n```\n**Execution:** fenced\n```\n**Execution:** subagent — x\n\n## Global Constraints\n\n- c\n\n### Task 1: One\n\nbody 1\n\n### Task 2: Two\n\nbody 2\n' > "$TMP/h.md"
check "plan_header_line: first unfenced match" "$(plan_header_line "$TMP/h.md" Execution)" "**Execution:** subagent — x"
check "plan_header_line: no match prints nothing" "$(plan_header_line "$TMP/h.md" Program)" ""
printf '# P\n\n### Task 1: One\n\n**Task check:** `bash x.sh`\n' > "$TMP/tc-in-task.md"
check "plan_header_line: a label below the first task is not read" "$(plan_header_line "$TMP/tc-in-task.md" 'Task check')" ""
check "plan_header: stops before the first task" "$(plan_header "$TMP/h.md" | tail -n 2 | head -n 1)" "- c"
check "plan_task_text: heading to the next task" "$(plan_task_text "$TMP/h.md" 1 | tr '\n' '|')" "### Task 1: One||body 1||"
check "plan_task_text: last task runs to the end" "$(plan_task_text "$TMP/h.md" 2 | tr '\n' '|')" "### Task 2: Two||body 2|"
plan_task_text "$TMP/h.md" 7 > /dev/null
check "plan_task_text: absent task exits 3" "$?" "3"
sed 's/$/\r/' "$TMP/h.md" > "$TMP/hc.md"
check "plan_task_text: CRLF" "$(plan_task_text "$TMP/hc.md" 2 | tr '\n' '|')" "### Task 2: Two||body 2|"

# --- plan_apply_amendments ---
cat > "$TMP/am.md" <<'EOF'
## A1 — Task 2
Reason: r
Cost if wrong: c
### Old
````text
body 2
````
### New
````text
body 2 amended
```bash
echo fenced
```
````

## A2 - Header
Reason: r
Cost if wrong: c
### Old
````text
- c
````
### New
````text
````
EOF
out=$(plan_apply_amendments "$TMP/h.md" "$TMP/am.md"); status=$?
check "apply: exit 0" "$status" "0"
check "apply: task target, fenced New kept" "$(printf '%s\n' "$out" | tail -n 4 | tr '\n' '|')" 'body 2 amended|```bash|echo fenced|```|'
check "apply: header target, empty New deletes" "$(printf '%s\n' "$out" | grep -c '^- c$')" "0"
printf '## A1 — Task 1\nReason: r\nCost if wrong: c\n### Old\n````text\nbody 2\n````\n### New\n````text\nx\n````\n' > "$TMP/bad.md"
plan_apply_amendments "$TMP/h.md" "$TMP/bad.md" > /dev/null 2> "$TMP/err"
check "apply: old text outside its target exits 1" "$?" "1"
check "apply: names the entry" "$(cat "$TMP/err")" "amendment A1 does not apply"
printf '# P\n\n### Task 1: One\n\nx\nx\n' > "$TMP/dup.md"
printf '## A1 — Task 1\nReason: r\nCost if wrong: c\n### Old\n````text\nx\n````\n### New\n````text\ny\n````\n' > "$TMP/dup-am.md"
plan_apply_amendments "$TMP/dup.md" "$TMP/dup-am.md" > /dev/null 2>&1
check "apply: old text twice exits 1" "$?" "1"
printf '# P\n\n### Task 1: One\n\n```bash\nold line\nsecond\n```\n' > "$TMP/multi.md"
printf '## A1 — Task 1\nReason: r\nCost if wrong: c\n### Old\n````text\nold line\nsecond\n````\n### New\n````text\nnew line\n````\n' > "$TMP/multi-am.md"
check "apply: multi-line old text inside a fence" "$(plan_apply_amendments "$TMP/multi.md" "$TMP/multi-am.md" | tail -n 2 | tr '\n' '|')" 'new line|```|'
check "apply: missing amendments file prints the plan" \
  "$(plan_apply_amendments "$TMP/h.md" "$TMP/no-such.md" | wc -l | tr -d ' ')" "$(wc -l < "$TMP/h.md" | tr -d ' ')"
plan_apply_amendments "$TMP/no-such-plan.md" "" > /dev/null 2>&1; status=$?
check "apply: an unreadable plan with no amendments fails" "$([ "$status" -ne 0 ] && echo nonzero || echo zero)" "nonzero"
printf '## A1 — Task 2\nReason: r\nCost if wrong: c\n### Old\n````text\nbody 2\n````\n' > "$TMP/no-new.md"
out=$(plan_apply_amendments "$TMP/h.md" "$TMP/no-new.md" 2> "$TMP/err"); status=$?
check "apply: an entry with no New block fails" "$status:$out:$(cat "$TMP/err")" \
  "1::amendment A1 is not complete: it needs a closed Old and a closed New block"
printf '## A1 — Task 2\nReason: r\nCost if wrong: c\n### Old\n````text\nbody 2\n````\n### New\n````text\nbody 2 amended\n' > "$TMP/open-new.md"
out=$(plan_apply_amendments "$TMP/h.md" "$TMP/open-new.md" 2> "$TMP/err"); status=$?
check "apply: an unclosed New fence fails" "$status:$out:$(cat "$TMP/err")" \
  "1::amendment A1 is not complete: it needs a closed Old and a closed New block"

# --- plan_amendments_file ---
export GIT_CONFIG_NOSYSTEM=1
REPO="$TMP/repo"
git init -q "$REPO"
cp "$TMP/h.md" "$REPO/plan.md"
check "amendments_file: none yet" "$(plan_amendments_file "$REPO/plan.md")" ""
mkdir -p "$REPO/.dagents/sdd/plan"
cp "$TMP/am.md" "$REPO/.dagents/sdd/plan/amendments.md"
got=$(plan_amendments_file "$REPO/plan.md")
check "amendments_file: the plan's workspace file" "${got##*/.dagents/}" "sdd/plan/amendments.md"
check "amendments_file: outside a repository" "$(plan_amendments_file "$TMP/h.md")" ""

# --- plan_scores and plan_heavy ---
sed 's/^|//' > "$TMP/scores.md" <<'EOF'
|# Scores
|
|### Task 1: light
|
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
|
|```text
|**Evaluation:** files 3 - spec 3 - coupling 3 - risk 3 = 12
|```
|
|### Task 2: total five
|
|**Evaluation:** files 1 — spec 1 — coupling 1 — risk 2 = 5
|
|### Task 3: split
|
|#### Part A: small
|
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
|
|#### Part B: risky
|
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 3 = 4
|
|### Task 4: no score
|
|Body.
|
|### Task 5: broken
|
|**Evaluation:** one plus one
EOF
check "plan_scores: highest total and risk per task, fences skipped" \
  "$(plan_scores "$TMP/scores.md" | tr '\t\n' ' |')" "1 1 0|2 5 2|3 4 3|4 - -|5 ? ?|"
check "plan_heavy: total 5 or risk 3 on any part" "$(plan_heavy "$TMP/scores.md" | tr '\n' ' ')" "2 3 "
sed 's/$/\r/' "$TMP/scores.md" > "$TMP/scores-crlf.md"
check "plan_scores: CRLF" "$(plan_scores "$TMP/scores-crlf.md" | tr '\t\n' ' |')" "1 1 0|2 5 2|3 4 3|4 - -|5 ? ?|"

# --- plan_delegated: executor tasks only ---
deleg_plan() { # deleg_plan <file> <total/risk ...> — one task per argument
  local f=$1 i=0 tr; shift
  printf '# Delegation\n' > "$f"
  for tr in "$@"; do
    i=$((i + 1))
    printf '\n### Task %s: t\n\n**Evaluation:** files 0 - spec 0 - coupling %s - risk %s = %s\n' \
      "$i" "$((${tr%/*} - ${tr#*/}))" "${tr#*/}" "${tr%/*}" >> "$f"
  done
}
deleg() { plan_delegated "$1" | tr '\t\n' ' |'; }
deleg_plan "$TMP/d1.md" 1/0 4/2 1/0 1/0 1/0 1/0
check "plan_delegated: a lone total-4 task stays in session" "$(deleg "$TMP/d1.md")" ""
deleg_plan "$TMP/d4.md" 5/2 4/2 1/0 4/3 1/0 1/0
check "plan_delegated: heavy tasks beside a total-4 task stay in session" "$(deleg "$TMP/d4.md")" ""
sed 's/^|//' > "$TMP/d6.md" <<'EOF'
|# Split
|
|### Task 1: light
|
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
|
|### Task 2: split
|
|#### Part A: small
|
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
|
|#### Part B: larger
|
|**Evaluation:** files 0 - spec 1 - coupling 1 - risk 2 = 4
|
|### Task 3: unscored
EOF
check "plan_delegated: a split task with a total-4 part stays in session" "$(deleg "$TMP/d6.md")" ""
check "plan_delegated: the scores fixture delegates nothing" "$(deleg "$TMP/scores.md")" ""

# --- plan_ledger and ledger_left_inline ---
REPO="$TMP/repo"
git init -q "$REPO"
mkdir -p "$REPO/docs" "$REPO/.dagents/sdd/demo"
printf '# Demo\n' > "$REPO/docs/demo.md"
L="$REPO/.dagents/sdd/demo/progress.md"
check "plan_ledger: no ledger prints nothing" "$(plan_ledger "$REPO/docs/demo.md")" ""
printf '# SDD ledger — plan: docs/demo.md\n' > "$L"
check "plan_ledger: a relative identity line names the plan" "$(plan_ledger "$REPO/docs/demo.md")" \
  "$(git -C "$REPO" rev-parse --show-toplevel)/.dagents/sdd/demo/progress.md"
printf '# SDD ledger — plan: %s/docs/demo.md\n' "$(git -C "$REPO" rev-parse --show-toplevel)" > "$L"
check "plan_ledger: an absolute identity line names the plan" "$(plan_ledger "$REPO/docs/demo.md")" \
  "$(git -C "$REPO" rev-parse --show-toplevel)/.dagents/sdd/demo/progress.md"
printf '# SDD ledger — plan: docs/other.md\n' > "$L"
check "plan_ledger: another plan's ledger is ignored" "$(plan_ledger "$REPO/docs/demo.md")" ""

# --- plan_executors ---------------------------------------------------------
sed 's/^|//' > "$TMP/exec.md" <<'EOF'
|# Executors Fixture
|
|### Task 1: plain
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
|
|### Task 2: offloaded
|
|**Implementer:** dagents:impl-sonnet-low
|**Executor:** codex gpt-6.2-sol / medium
|**Evaluation:** files 0 - spec 1 - coupling 1 - risk 0 = 2
|
|### Task 3: fenced only
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1
|
|```markdown
|**Executor:** codex gpt-6.2-sol / medium
|```
|
|### Task 4: split, executor on part A, heavy part B
|
|#### Part A: cheap
|
|**Implementer:** dagents:impl-sonnet-low
|**Executor:** codex gpt-6.2-sol / medium
|**Evaluation:** files 0 - spec 1 - coupling 1 - risk 0 = 2
|
|#### Part B: risky
|
|**Implementer:** dagents:impl-opus-high
|**Evaluation:** files 1 - spec 1 - coupling 1 - risk 3 = 6
EOF

check "plan_executors names an offloaded task" \
  "$(plan_executors "$TMP/exec.md" | awk -F'\t' '$1 == 2 { print $2 }')" "codex"
check "plan_executors ignores a fenced Executor line" \
  "$(plan_executors "$TMP/exec.md" | awk -F'\t' '$1 == 3 { print $2 }')" ""
check "plan_executors matches a line in any part" \
  "$(plan_executors "$TMP/exec.md" | awk -F'\t' '$1 == 4 { print $2 }')" "codex"
check "plan_executors emits one row per task" \
  "$(plan_executors "$TMP/exec.md" | wc -l | tr -d ' ')" "2"

# --- plan_delegated gains the executor kind --------------------------------
check "an offloaded task is delegated as executor" \
  "$(plan_delegated "$TMP/exec.md" | awk -F'\t' '$1 == 2 { print $2 }')" "executor"
check "a plain task is not delegated" \
  "$(plan_delegated "$TMP/exec.md" | awk -F'\t' '$1 == 1 { print $2 }')" ""
check "a split task with an executor part is delegated as executor" \
  "$(plan_delegated "$TMP/exec.md" | awk -F'\t' '$1 == 4 { print $2 }')" "executor"

# --- only an Executor line delegates a total-4 task ------------------------
# Six tasks, two at total 4, one of them offloaded. Two in six is within the
# removed one-third rule, which would also have delegated Task 2 as total 4.
{ printf '# Offload Fixture\n\n'
  for i in 1 2; do
    printf '### Task %s: four band\n\n**Implementer:** dagents:impl-sonnet-medium\n' "$i"
    [ "$i" = 1 ] && printf '**Executor:** codex gpt-6.2-sol / high\n'
    printf '**Evaluation:** files 1 - spec 1 - coupling 1 - risk 1 = 4\n\n'
  done
  for i in 3 4 5 6; do
    printf '### Task %s: small\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\n' "$i"
  done
} > "$TMP/offload4.md"

check "the offloaded total-4 task delegates as executor" \
  "$(plan_delegated "$TMP/offload4.md" | awk -F'\t' '$1 == 1 { print $2 }')" "executor"
check "the other total-4 task stays in session" \
  "$(plan_delegated "$TMP/offload4.md" | awk -F'\t' '$1 == 2 { print $2 }')" ""
check "the delegated set is the offloaded task alone" \
  "$(plan_delegated "$TMP/offload4.md" | wc -l | tr -d ' ')" "1"

# --- absence is not failure -------------------------------------------------
# offload4.md's last task carries no Executor line, which is the case that
# leaks a non-zero status out of the loop. The second assertion is the one that
# matters: it calls plan_delegated directly under errexit, the caller shape that
# would silently emit no rows.
check "plan_executors exits 0 when the final task has no Executor line" \
  "$(plan_executors "$TMP/offload4.md" >/dev/null; echo $?)" "0"
check "plan_delegated emits its rows under set -euo pipefail" \
  "$(bash -c 'set -euo pipefail; . "$1"; plan_delegated "$2" | wc -l | tr -d " "' _ "$HERE/../../plugins/dagents/scripts/lib/plan.sh" "$TMP/offload4.md")" "1"

# --- the shared Evaluation reader ---
# Two shipped defects motivate these. A line left above `#### Part A` scores the
# task as it was before the split, which is the score that forced the split. And
# a plan that shows an example line inside a fence is documenting the format.
printf '# P\n\n### Task 1: Split\n\n**Evaluation:** files 2 - spec 1 - coupling 2 - risk 1 = 6\n\n#### Part A: a\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n#### Part B: b\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n' > "$TMP/split.md"
check "plan_eval_lines: a stale parent line does not score a split task" \
  "$(plan_task_text "$TMP/split.md" 1 | plan_eval_lines | grep -c .)" "2"
check "plan_scores: a split task scores from its parts" \
  "$(plan_scores "$TMP/split.md" | tr '\t\n' ' |')" "1 2 0|"
check "plan_heavy: a split task is not heavy on its stale parent score" \
  "$(plan_heavy "$TMP/split.md")" ""

printf '# P\n\n### Task 1: Fenced\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n```markdown\n**Evaluation:** files 2 - spec 1 - coupling 2 - risk 3 = 6\n```\n' > "$TMP/fenced.md"
check "plan_eval_lines: a fenced example does not score" \
  "$(plan_task_text "$TMP/fenced.md" 1 | plan_eval_lines | grep -c .)" "1"
check "plan_scores: a fenced example does not score" \
  "$(plan_scores "$TMP/fenced.md" | tr '\t\n' ' |')" "1 2 0|"

printf '# P\n\n### Task 1: Fenced part\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n```markdown\n#### Part A: example\n\n**Evaluation:** files 2 - spec 1 - coupling 2 - risk 3 = 6\n```\n' > "$TMP/fencedpart.md"
check "plan_task_parts: a fenced part heading is not a part" \
  "$(plan_task_text "$TMP/fencedpart.md" 1 | plan_task_parts)" ""
check "plan_scores: a fenced part heading does not suppress the real line" \
  "$(plan_scores "$TMP/fencedpart.md" | tr '\t\n' ' |')" "1 2 0|"

check "plan_task_parts: real parts, in order" \
  "$(plan_task_text "$TMP/split.md" 1 | plan_task_parts | tr '\n' ' ')" "A B "
check "plan_part_text: one part's text only" \
  "$(plan_task_text "$TMP/split.md" 1 | plan_part_text B | grep -c '^\*\*Evaluation')" "1"
check "plan_part_text: an absent part is empty" \
  "$(plan_task_text "$TMP/split.md" 1 | plan_part_text Z)" ""

printf '# P\n\n### Task 1: Executor\n\n**Executor:** codex gpt-6.2-sol / medium\n\n```markdown\n**Executor:** codex gpt-6.2-sol / high\n```\n' > "$TMP/exec.md"
check "plan_lines: a fenced label line is not a line" \
  "$(plan_task_text "$TMP/exec.md" 1 | plan_lines Executor | grep -c .)" "1"

# A split task routes on its parts. With the stale parent line Task 1 would be
# heavy; its parts top out at 4, so it is not.
printf '# P\n\n### Task 1: One\n\n**Evaluation:** files 2 - spec 1 - coupling 2 - risk 0 = 5\n\n#### Part A: a\n\n**Evaluation:** files 1 - spec 1 - coupling 2 - risk 0 = 4\n\n#### Part B: b\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n### Task 2: Two\n\n**Evaluation:** files 1 - spec 1 - coupling 2 - risk 0 = 4\n\n### Task 3: Three\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n' > "$TMP/fourband.md"
check "plan_heavy: the corrected score leaves the split task light" \
  "$(plan_heavy "$TMP/fourband.md" | tr '\n' ' ')" ""

printf '# P\n\n### Task 1: One\n\n**Evaluation:** files 2 - spec 1 - coupling 2 - risk 0 = 5\n\n### Task 2: Two\n\n**Evaluation:** files 1 - spec 1 - coupling 2 - risk 0 = 4\n\n### Task 3: Three\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n' > "$TMP/unsplit.md"
check "plan_heavy: an unsplit plan is unchanged by the fix" \
  "$(plan_heavy "$TMP/unsplit.md" | tr '\n' ' ')" "1 "

check "plan_executors: unchanged by the fix" \
  "$(plan_executors "$TMP/exec.md" | tr '\t\n' ' |')" "1 codex|"

# A split task routes on its parts, as it scores on them: an Executor line left
# above `#### Part A` delegated it while plan-lint and plan-revise ignored it.
printf '# P\n\n### Task 1: Split\n\n**Executor:** codex gpt-6.2-sol / medium\n\n#### Part A: a\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n#### Part B: b\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n' > "$TMP/stale-exec.md"
check "plan_executors: a stale parent Executor line does not route a split task" \
  "$(plan_executors "$TMP/stale-exec.md")" ""
printf '# P\n\n### Task 1: Split\n\n**Executor:** codex gpt-6.2-sol / medium\n\n#### Part A: a\n\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n\n#### Part B: b\n\n**Executor:** opencode x / high\n**Evaluation:** files 1 - spec 0 - coupling 1 - risk 0 = 2\n' > "$TMP/part-exec.md"
check "plan_executors: a split task takes its part's line over the parent's" \
  "$(plan_executors "$TMP/part-exec.md" | tr '\t\n' ' |')" "1 opencode|"

# --- lettered task headings ---
# plan_tasks reads numbered headings only; plan_lettered names the ones it
# skips, so a caller can say why a plan has no tasks.
printf '# P\n\n### Task A1: One\n\n```markdown\n### Task B2: example\n```\n\n### Task 3: Three\n' > "$TMP/lettered.md"
check "plan_lettered: an unfenced lettered heading only" \
  "$(plan_lettered "$TMP/lettered.md")" "### Task A1: One"
check "plan_lettered: a numbered plan has none" "$(plan_lettered "$TMP/split.md")" ""

# --- the plan functions follow the roots ---
SH="$TMP/stores-home"; mkdir -p "$SH"
SR="$TMP/stores-repo"
git init -q "$SR"
git -C "$SR" -c user.name=t -c user.email=t@example.com commit -q --allow-empty -m init
STOP=$(git -C "$SR" rev-parse --show-toplevel)
# --- amendments live beside the ledger ---
mkdir -p "$SR/docs" && printf '# P\n\n### Task 1: One\n' > "$SR/docs/am.md"
LD="$STOP/.dagents/sdd/am"
mkdir -p "$LD"
printf '# SDD ledger — plan: docs/am.md\nTask 1: Ruling: amendment A1 — x — y\n' > "$LD/progress.md"
printf '## A1 — Task 1\n' > "$LD/amendments.md"
(cd "$SR" && HOME=$SH plan_amendments_ready docs/am.md); rc=$?
check "ready: a cited amendment the file holds passes" "$rc" "0"
check "file: the ledger directory's copy" "$(cd "$SR" && HOME=$SH plan_amendments_file docs/am.md)" "$LD/amendments.md"
printf 'Task 1: Ruling: amendment A2 — x — y\n' >> "$LD/progress.md"
err=$(cd "$SR" && HOME=$SH plan_amendments_ready docs/am.md 2>&1); rc=$?
check "ready: a cited amendment missing from the file exits 2" "$rc" "2"
check "ready: the message names it" "$(grep -c 'cites amendment A2, which .*amendments.md lacks' <<<"$err")" "1"
{ printf '## A1 — Task 1\n## A2 — Task 1\n'
  awk 'BEGIN { for (i = 0; i < 3000; i++) print "an old amendment body line that fills the file" }'; } > "$LD/amendments.md"
(cd "$SR" && HOME=$SH plan_amendments_ready docs/am.md 2>/dev/null); rc=$?
check "ready: a file past 64 KiB still finds an early amendment" "$rc" "0"
# dagents keeps its ledger in the workspace, so the move runs only where the
# ledger directory lies elsewhere: a stand-in dagents_ledger_dir puts it there.
# Another reader moves the file and plan-amend publishes A2 while this one
# copies: the cp stand-in writes that state the moment its copy is made.
printf '# P\n\n### Task 1: One\n' > "$SR/docs/am2.md"
ALT="$TMP/alt-ledger"
mkdir -p "$STOP/.dagents/sdd/am2" "$ALT/am2" "$TMP/cpshim"
printf '## A1 — Task 1\n' > "$STOP/.dagents/sdd/am2/amendments.md"
printf '# SDD ledger — plan: docs/am2.md\n' > "$ALT/am2/progress.md"
export REAL_CP RACE_FILE="$ALT/am2/amendments.md"
REAL_CP=$(command -v cp)
printf '#!/usr/bin/env bash\n"$REAL_CP" "$@" || exit\nprintf '"'"'## A1 — Task 1\\n\\n## A2 — Task 1\\n'"'"' > "$RACE_FILE"\n' > "$TMP/cpshim/cp"
chmod +x "$TMP/cpshim/cp"
(dagents_ledger_dir() { printf '%s/%s\n' "$ALT" "$1"; }
 cd "$SR" && HOME=$SH PATH="$TMP/cpshim:$PATH" plan_amendments_ready docs/am2.md); rc=$?
check "ready: amendments move keeps a concurrently published file" \
  "$rc:$(grep -c '^## A2 ' "$RACE_FILE" 2>/dev/null):$(grep -c 'amendments moved' "$ALT/am2/progress.md")" "0:1:0"
# How many programs a call starts besides the shell: its stand-ins on PATH write a line each, then run the real one.
STARTS="$TMP/starts"
mkdir -p "$STARTS"
for tool in git cygpath; do
  real=$(command -v "$tool") || continue
  printf '#!/usr/bin/env bash\necho %s >> "%s/log"\nexec "%s" "$@"\n' "$tool" "$STARTS" "$real" > "$STARTS/$tool"
  chmod +x "$STARTS/$tool"
done
started() { : > "$STARTS/log"; (PATH="$STARTS:$PATH"; "$@") > /dev/null; wc -l < "$STARTS/log" | tr -d ' '; }
locate_here() { cd "$REPO" && plan_locate docs/demo.md; }
check "plan_locate: a file that is there asks git nothing" "$(started locate_here)" "0"
ctx_again() { # the checkout of one plan, asked for three times once its stores are known
  cd "$REPO" && dagents_stores_init "$(_plan_ctx docs/demo.md)" && : > "$STARTS/log"
  _plan_ctx docs/demo.md; plan_amendments_file docs/demo.md; plan_amendments_ready docs/demo.md
}
check "_plan_ctx: what the stores know already is not asked again" "$(started ctx_again)" "0"
check "_plan_ctx: the answer is the same" "$(cd "$REPO" && one=$(_plan_ctx docs/demo.md) && dagents_stores_init "$one" && [ "$(_plan_ctx docs/demo.md)" = "$one" ] && echo "$one")" "docs"
if command -v cygpath > /dev/null 2>&1; then
  same=0 other=""
  for path in docs .dagents/sdd 'C:/a b/x.y' 'C:/Users/RUNNER~1/t' /tmp/x /c/x 'c:/x' 'C:/a/../b' './docs' '../x' 'a//b' 'a/' . 'a\b' 'C:\a' 'a:b'; do
    if [ "$(dr_native_path "$path")" = "$(cygpath -m "$path")" ]; then same=$((same + 1)); else other="$other [$path]"; fi
  done
  check "dr_native_path: every path as cygpath gives it" "$same$other" "16"
  plain() { dr_native_path 'C:/a b/x.y'; dr_native_path docs/plans; }
  check "dr_native_path: a path that is native already starts nothing" "$(started plain)" "0"
fi
check "plan_locate: an existing file stays" "$(cd "$REPO" && plan_locate docs/demo.md)" "docs/demo.md"
check "plan_locate: a missing name stays" "$(cd "$SR" && HOME=$SH plan_locate docs/dagents/plans/none.md)" "docs/dagents/plans/none.md"
(cd "$SR" && HOME=$SH plan_require_same_project "$REPO/docs/demo.md" 2>/dev/null)
check "same project: another checkout's plan is refused" "$?" "2"
mkdir -p "$STOP/docs/dagents/plans"
printf '# LP\n' > "$STOP/docs/dagents/plans/lp.md"
mkdir -p "$STOP/.dagents/sdd/lp"
printf '# SDD ledger — plan: docs/dagents/plans/lp.md\n' > "$STOP/.dagents/sdd/lp/progress.md"
check "plan_ledger: a checkout plan finds its ledger" \
  "$(cd "$SR" && HOME=$SH plan_ledger "$STOP/docs/dagents/plans/lp.md")" "$STOP/.dagents/sdd/lp/progress.md"
printf '# SDD ledger — plan: docs/superpowers/plans/lp.md\n' > "$STOP/.dagents/sdd/lp/progress.md"
check "plan_ledger: the pre-2.0 prefix names a checkout plan" \
  "$(cd "$SR" && HOME=$SH plan_ledger "$STOP/docs/dagents/plans/lp.md")" "$STOP/.dagents/sdd/lp/progress.md"

# --- a first-parent history past the 64 KiB pipe buffer: a code commit after
# the reviewed head still reads stale ---
LH="$TMP/long-history"
git init -q "$LH"
git -C "$LH" symbolic-ref HEAD refs/heads/main
awk 'BEGIN { for (i = 1; i <= 2000; i++) printf "commit refs/heads/main\ncommitter t <t@example.com> %d +0000\ndata 2\nc\n\n", 1700000000 + i }' \
  | git -C "$LH" fast-import --quiet
reviewed=$(git -C "$LH" rev-parse --short HEAD)
printf 'commit refs/heads/main\ncommitter t <t@example.com> 1700009999 +0000\ndata 2\nf\nfrom %s\nM 644 inline code.txt\ndata 2\nx\n\n' "$(git -C "$LH" rev-parse HEAD)" \
  | git -C "$LH" fast-import --quiet
printf 'Final review: clean (commits 0000000..%s)\n' "$reviewed" > "$TMP/long-ledger.md"
check "final review: a later code commit is stale on a long history" \
  "$(cd "$LH" && HOME="$TMP/long-home" final_review_state "$TMP/long-ledger.md")" "stale $reviewed"

# --- plan_primary_root ---
gq() { git -c user.name=t -c user.email=t@example.com -c init.defaultBranch=main "$@"; }
gq init -q "$TMP/std" && gq -C "$TMP/std" commit -q --allow-empty -m one
gq -C "$TMP/std" worktree add -q "$TMP/std-wt" 2>/dev/null
check "plan_primary_root: a linked worktree names its primary" \
  "$(plan_primary_root "$TMP/std-wt")" "$(git -C "$TMP/std" rev-parse --show-toplevel)"
mkdir -p "$TMP/meta" && gq init -q --separate-git-dir="$TMP/meta/r.git" "$TMP/sep"
out=$(plan_primary_root "$TMP/sep"); status=$?
check "plan_primary_root: a separate git directory is its own primary" \
  "$status:$out" "0:$(git -C "$TMP/sep" rev-parse --show-toplevel)"
gq init -q "$TMP/subsrc" && gq -C "$TMP/subsrc" commit -q --allow-empty -m one
gq init -q "$TMP/sup" && gq -C "$TMP/sup" commit -q --allow-empty -m one
gq -C "$TMP/sup" -c protocol.file.allow=always submodule add -q "$TMP/subsrc" sub >/dev/null 2>&1
out=$(plan_primary_root "$TMP/sup/sub"); status=$?
check "plan_primary_root: a submodule is its own primary" \
  "$status:$out" "0:$(git -C "$TMP/sup/sub" rev-parse --show-toplevel)"

# --- plan_task_paths ---
check "plan_task_paths: a comma line range is dropped" \
  "$(printf '%s\n' '- Modify: `src/view.tsx:10-20,30-40`' | plan_task_paths)" "src/view.tsx"

# --- final review state: a merge's own conflict resolution ---
FR="$TMP/fr"
gq init -q "$FR" && printf 'old\n' > "$FR/a.sh" && printf 'b\n' > "$FR/b.sh"
gq -C "$FR" add a.sh b.sh && gq -C "$FR" commit -q -m base
frbase=$(git -C "$FR" rev-parse --short HEAD)
gq -C "$FR" checkout -q -b feat && printf 'feat\n' > "$FR/a.sh" && gq -C "$FR" commit -q -am feat
frhead=$(git -C "$FR" rev-parse --short HEAD)
gq -C "$FR" checkout -q main && printf 'main\n' > "$FR/a.sh" && gq -C "$FR" commit -q -am main
gq -C "$FR" merge -q feat >/dev/null 2>&1
printf 'new code\n' > "$FR/a.sh" && gq -C "$FR" commit -q -am "merge feat"
printf 'Final review: clean (commits %s..%s)\n' "$frbase" "$frhead" > "$TMP/fr-ledger.md"
check "final review: a merge's own conflict resolution reads stale" \
  "$(HOME="$TMP/fr-home" final_review_state "$TMP/fr-ledger.md" "$FR")" "stale $(git -C "$FR" rev-parse --short HEAD^1)"
gq -C "$FR" checkout -q -b feat2 HEAD && printf 'b2\n' > "$FR/b.sh" && gq -C "$FR" commit -q -am feat2
fr2=$(git -C "$FR" rev-parse --short HEAD)
gq -C "$FR" checkout -q main && printf 'c\n' > "$FR/c.sh" && gq -C "$FR" add c.sh && gq -C "$FR" commit -q -m c
gq -C "$FR" merge -q --no-edit feat2 >/dev/null 2>&1
printf 'Final review: clean (commits %s..%s)\n' "$frbase" "$fr2" > "$TMP/fr-ledger.md"
check "final review: a clean merge of the reviewed head stays current" \
  "$(HOME="$TMP/fr-home" final_review_state "$TMP/fr-ledger.md" "$FR")" "current"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
