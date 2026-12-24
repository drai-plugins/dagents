#!/usr/bin/env bash
# task-step records a task's suite command at start and reads the suite-run
# record at the review head in verdict. Each case runs against a throwaway
# repository; suite-run writes the records the verdict reads.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"
STEP="$P/scripts/task-step"
SUITE="$P/scripts/suite-run"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP=$(mktemp -d)
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME/.claude"
export MSYS_NO_PATHCONV=1 GIT_CONFIG_NOSYSTEM=1 DAGENTS_NO_SETTINGS=1
unset DAGENTS_BUDGET DR_SUPERPOWERS_BUDGET CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR

REPO="$TMP/repo"
git init -q -b work "$REPO"
cd "$REPO" || exit 1
git config user.name Ada
git config user.email dark@example.invalid
mkdir docs sub

sed 's/^|//' > docs/plan.md <<'PLAN'
|# Suite Fixture Plan
|
|**Goal:** Fixture.
|
|**Execution:** subagent — `claude --model sonnet --effort high` — fixture
|
|## Global Constraints
|
|- Fixture constraint.
|
|## Contracts
|
|- Fixture contract.
|
|## Task index
|
|1. first
|2. second
|3. third
|
|### Task 1: first
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0
|
|Body one.
|
|### Task 2: second
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0
|
|Body two.
|
|### Task 3: third
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0
|
|Body three.
PLAN
printf '%s\n' 'cat result.txt' "grep -qx green result.txt" > suite.sh
printf 'green\n' > result.txt
git add -A && git commit -qm "docs: add fixture"

CMD='bash suite.sh'
KEY='bash -c bash\ suite.sh'
winpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }
WS=$(winpath "$(bash "$P/scripts/sdd-workspace" docs/plan.md)")
LEDGER="$WS/progress.md"
rm -f "$WS"/*
n=0
step() { out=$(bash "$STEP" "$@" 2>"$TMP/err"); rc=$?; err=$(cat "$TMP/err"); }
commit_result() { # commit_result <result.txt lines...> — a new commit; sets HEAD_SHA
  n=$((n + 1))
  printf '%s\n' "$@" > result.txt
  git add result.txt && git commit -qm "result $n"
  HEAD_SHA=$(git rev-parse HEAD | tr -d '\r')
}
set_review() { # set_review <task> <head> <checkout> — the state the review step leaves
  jq --arg h "$2" --arg c "$3" '.reviewHead = $h | .reviewCheck = {cwd: $c, head: $h, dirty: []}' "$WS/task-$1-step.json" > "$TMP/s.json" \
    && mv "$TMP/s.json" "$WS/task-$1-step.json"
}
report() { # report <file> — a passing task report
  printf '%s\n' '## Verdict' 'spec: pass' 'quality: approved' 'scores: spec 17 / scope 18 / verification 16 / quality 16' > "$1"
}
run_suite() { bash "$SUITE" -- bash -c "$CMD" >/dev/null 2>&1; true; }
first_block() { awk '{ sub(/\r$/, "") } /^$/ { exit } { print }' "$1" | tr '\n' ';'; }

# --- start --suite ---
step start docs/plan.md 1 --suite "$CMD"
check "start --suite: exit 0" "$rc" "0"
check "start --suite: the command is the step file's suite field" "$(jq -r '.suite' "$WS/task-1-step.json" | tr -d '\r')" "$CMD"
check "start --suite: the first start logs the ruling" "$(grep -cxF "Task 1: Ruling: suite command — $CMD — none" "$LEDGER")" "1"
step start docs/plan.md 2 --suite "$CMD"
check "start --suite: a second start adds no ruling" "$(grep -c 'Ruling: suite command' "$LEDGER")" "1"
step start docs/plan.md 3
check "start without --suite: no suite field" "$(jq -r '.suite // "absent"' "$WS/task-3-step.json" | tr -d '\r')" "absent"
step start docs/plan.md 3 --suite
check "start --suite without a command exits 2" "$rc" "2"
step review docs/plan.md 1 --suite-base nope
check "review --suite-base: a ref that is no commit exits 2" "$rc $(grep -cF 'bad --suite-base: nope' <<<"$err")" "2 1"
step review docs/plan.md 1 --suite "$CMD"
check "review --suite without --suite-base exits 2" "$rc" "2"
step start docs/plan.md 1 --suite-base "$(git rev-parse HEAD)"
check "start does not take --suite-base" "$rc" "2"

# --- verdict: no suite recorded ---
HEAD_SHA=$(git rev-parse HEAD | tr -d '\r')
set_review 3 "$HEAD_SHA" "$REPO"
report "$WS/task-3-review-report.md"
step verdict docs/plan.md 3
check "verdict, no suite field: exit 0" "$rc" "0"
check "verdict, no suite field: says none recorded" "$(grep '^suite: ' <<<"$out")" "suite: none recorded"

# --- verdict: no row at the review head ---
set_review 1 "$HEAD_SHA" "$REPO"
report "$WS/task-1-review-report.md"
step verdict docs/plan.md 1
check "verdict, no row: exit 7" "$rc" "7"
check "verdict, no row: names the command" "$(grep '^suite: ' <<<"$out")" "suite: not run ($CMD)"
check "verdict, no row: writes no fix file" "$(ls "$WS"/task-1-fix-*.md 2>/dev/null | wc -l | tr -d ' ')" "0"

# --- verdict: a passing row ---
run_suite
check "suite-run records the key verdict matches" "$(awk -F'\t' -v h="$HEAD_SHA" '$1 == h { print $3 }' .dagents/suites.tsv | tail -n 1)" "$KEY"
step verdict docs/plan.md 1
check "verdict, passing row: exit 0" "$rc" "0"
check "verdict, passing row: the suite line" "$(grep '^suite: ' <<<"$out")" "suite: pass (clean)"
check "verdict, passing row: no fix file" "$(grep '^fix: ' <<<"$out")" "fix: none"

# --- verdict: a dirty passing row counts ---
commit_result green green
set_review 1 "$HEAD_SHA" "$REPO"
printf 'x\n' > untracked.txt
run_suite
rm -f untracked.txt
step verdict docs/plan.md 1
check "verdict, dirty passing row: counts as a pass" "$rc $(grep '^suite: ' <<<"$out")" "0 suite: pass (dirty)"

# --- verdict: a failing row becomes findings ---
commit_result 'not ok 1 - alpha' 'not ok 2 - beta'
H7=${HEAD_SHA:0:7}
set_review 1 "$HEAD_SHA" "$REPO"
run_suite
step verdict docs/plan.md 1
check "verdict, failing row: exit 0" "$rc" "0"
check "verdict, failing row: the suite line" "$(grep '^suite: red' <<<"$out")" "suite: red (2 failing, 0 baseline)"
check "verdict, failing row: the findings line counts them" "$(grep '^findings: ' <<<"$out")" "findings: 0 Critical, 2 Important, 0 Minor"
check "verdict, failing row: one finding line per failing test" "$(grep '^Important ' <<<"$out" | tr '\n' ';')" \
  "Important 1 suite:0 — suite: not ok - alpha fails at $H7;Important 1 suite:0 — suite: not ok - beta fails at $H7;"
check "verdict, failing row: the fix line names the file" "$(grep '^fix: ' <<<"$out")" "fix: $WS/task-1-fix-1.md (2 findings)"
check "verdict, failing row: the fix file's bullets" "$(first_block "$WS/task-1-fix-1.md")" \
  "- suite: suite: not ok - alpha fails at $H7;- suite: suite: not ok - beta fails at $H7;"
check "verdict, failing row: exactly one suite line" "$(grep -c '^suite: ' <<<"$out")" "1"

# --- verdict: a failing run with no failing test line still fails the task ---
commit_result broken
H7=${HEAD_SHA:0:7}
set_review 1 "$HEAD_SHA" "$REPO"
rm -f "$WS"/task-1-fix-*.md
run_suite
step verdict docs/plan.md 1
check "verdict, failing run without test lines: one failing line" "$(grep '^suite: red' <<<"$out")" "suite: red (1 failing, 0 baseline)"
check "verdict, failing run without test lines: the finding names the exit code" "$(grep '^Important ' <<<"$out")" "Important 1 suite:0 — suite: command exit 1 fails at $H7"

# --- verdict: every new failing line reaches the fix file, the digest shows the first 20 ---
failing=()
for i in $(seq 1 25); do failing+=("$(printf 'not ok %d - case-%02d' "$i" "$i")"); done
commit_result "${failing[@]}"
H7=${HEAD_SHA:0:7}
set_review 1 "$HEAD_SHA" "$REPO"
rm -f "$WS"/task-1-fix-*.md
run_suite
step verdict docs/plan.md 1
check "verdict, 25 failing lines: the suite line counts them all" "$rc $(grep '^suite: red' <<<"$out")" "0 suite: red (25 failing, 0 baseline)"
check "verdict, 25 failing lines: the findings line counts 25 Important" "$(grep '^findings: ' <<<"$out")" "findings: 0 Critical, 25 Important, 0 Minor"
check "verdict, 25 failing lines: the fix file holds all 25" "$(grep -c '^- suite: suite: not ok - case-' "$WS/task-1-fix-1.md")" "25"
check "verdict, 25 failing lines: the digest prints 20 finding lines" "$(grep -c '^Important ' <<<"$out")" "20"
check "verdict, 25 failing lines: the digest counts the rest and names the fix file" "$(grep '^suite: ' <<<"$out" | tr '\n' ';')" \
  "suite: 5 more failing lines in $WS/task-1-fix-1.md;suite: red (25 failing, 0 baseline);"
check "verdict, 25 failing lines: the fix line counts 25" "$(grep '^fix: ' <<<"$out")" "fix: $WS/task-1-fix-1.md (25 findings)"

# --- verdict: the more-failing-lines line counts toward the 20 non-finding lines ---
report "$WS/task-1-review-report.md"
printf '%s\n' '' '## Cannot verify' >> "$WS/task-1-review-report.md"
for i in $(seq 1 12); do printf -- '- cannot-verify: item %02d cannot be checked from the diff\n' "$i" >> "$WS/task-1-review-report.md"; done
rm -f "$WS"/task-1-fix-*.md
step verdict docs/plan.md 1
check "verdict, 25 failing lines and 12 cannot-verify items: at most 20 lines besides the findings" \
  "$(grep -cvE '^(Critical|Important|Minor) [0-9]' <<<"$out")" "20"
report "$WS/task-1-review-report.md"

# --- verdict: past round 2 the rest of the failing lines are in the suite log ---
LOG25=$(awk -F'\t' -v h="$HEAD_SHA" '$1 == h { print $5 }' .dagents/suites.tsv | tail -n 1 | tr -d '\r')
jq '.round = 2' "$WS/task-1-step.json" > "$TMP/s.json" && mv "$TMP/s.json" "$WS/task-1-step.json"
rm -f "$WS"/task-1-fix-*.md
printf '%s\n' '## Verdict' 'fix round: addressed' 'open: 0' > "$WS/task-1-rereview-2-report.md"
step verdict docs/plan.md 1 --rereview 2
check "verdict, 25 failing lines at round 2: the fix line hands them to the breaker" "$(grep '^fix: ' <<<"$out")" "fix: breaker (round 2 of 2; 25 findings)"
check "verdict, 25 failing lines at round 2: no fix file is written" "$(ls "$WS"/task-1-fix-*.md 2>/dev/null | wc -l | tr -d ' ')" "0"
check "verdict, 25 failing lines at round 2: the digest names the suite log" "$(grep '^suite: ' <<<"$out" | tr '\n' ';')" \
  "suite: 5 more failing lines in the suite log $LOG25;suite: red (25 failing, 0 baseline);"
check "verdict, 25 failing lines at round 2: the suite log holds the 25th line" "$(grep -q 'case-25' "$LOG25" && echo yes)" "yes"
jq 'del(.round)' "$WS/task-1-step.json" > "$TMP/s.json" && mv "$TMP/s.json" "$WS/task-1-step.json"
rm -f "$WS/task-1-rereview-2-report.md"

# --- verdict: a run cut short is red even when its partial log shows only baseline lines ---
printf '%s\n' 'echo "not ok 1 - alpha"' 'sleep 20' > slow.sh
git add slow.sh && git commit -qm "slow suite"
HEAD_SHA=$(git rev-parse HEAD | tr -d '\r')
H7=${HEAD_SHA:0:7}
step start docs/plan.md 3 --suite 'bash slow.sh'
set_review 3 "$HEAD_SHA" "$REPO"
(SUITE_RUN_KILL_AFTER=1 bash "$SUITE" --timeout 1 -- bash -c 'bash slow.sh' >/dev/null 2>&1; true)
check "suite-run records exit 124 for the slow suite" "$(awk -F'\t' -v h="$HEAD_SHA" '$1 == h { print $4 }' .dagents/suites.tsv | tail -n 1)" "124"
printf 'not ok - alpha\n' > "$WS/task-3-base-failures.txt"
report "$WS/task-3-review-report.md"
step verdict docs/plan.md 3
check "verdict, timed-out run: the baseline line is excused, the cut-short run is not" "$rc $(grep '^suite: ' <<<"$out")" "0 suite: red (1 failing, 1 baseline)"
check "verdict, timed-out run: the finding says the suite did not finish" "$(grep '^Important ' <<<"$out")" "Important 3 suite:0 — suite: suite did not finish (exit 124) at $H7"

# --- verdict: a row at another head or from a subdirectory does not match ---
commit_result green green green
set_review 1 "$HEAD_SHA" "$REPO"
(cd sub && bash "$SUITE" -- bash -c "$CMD" >/dev/null 2>&1; true)
step verdict docs/plan.md 1
check "verdict, row run from a subdirectory: not run, exit 7" "$rc $(grep '^suite: ' <<<"$out")" "7 suite: not run ($CMD)"
run_suite
commit_result green green green green
set_review 1 "$HEAD_SHA" "$REPO"
step verdict docs/plan.md 1
check "verdict, row at an earlier head: not run, exit 7" "$rc" "7"

# --- verdict: exits 5 and 6 come before 7 ---
set_review 1 "$HEAD_SHA" "$REPO"
rm -f "$WS/task-1-review-report.md"
step verdict docs/plan.md 1
check "verdict, no report and no row: exit 5" "$rc" "5"
report "$WS/task-1-review-report.md"
printf 'dirty\n' >> docs/plan.md
step verdict docs/plan.md 1
git checkout -q -- docs/plan.md
check "verdict, tracked file changed and no row: exit 6" "$rc" "6"

# --- verdict --cwd reads the state of that checkout ---
git worktree add -q --detach "$TMP/wt" HEAD
WT=$TMP/wt
git -C "$WT" -c user.name=Ada -c user.email=dark@example.invalid commit -q --allow-empty -m "wave work"
WT_SHA=$(git -C "$WT" rev-parse HEAD | tr -d '\r')
set_review 2 "$WT_SHA" "$WT"
report "$WS/task-2-review-report.md"
(cd "$WT" && bash "$SUITE" -- bash -c "$CMD" >/dev/null 2>&1; true)
step verdict docs/plan.md 2 --cwd "$WT"
check "verdict --cwd: the row in that checkout's state counts" "$rc $(grep '^suite: ' <<<"$out")" "0 suite: pass (clean)"
step verdict docs/plan.md 2
check "verdict without --cwd: the checkout's own state has no such row" "$rc" "7"

# --- verdict --group takes the suite of the last member ---
run_suite
G_HEAD=$HEAD_SHA
jq -n --arg h "$G_HEAD" --arg c "$REPO" '{tasks: [1, 2], reviewHead: $h, t0: 0, reviewChecks: [{cwd: $c, head: $h, dirty: []}]}' > "$WS/group-1,2-step.json"
{
  printf '## Verdict\n'
  for t in 1 2; do
    printf 'Task %s spec: pass\nTask %s quality: approved\nTask %s scores: spec 17 / scope 17 / verification 17 / quality 17\n' "$t" "$t" "$t"
  done
} > "$WS/group-1,2-review-report.md"
step verdict docs/plan.md 1 2 --group
check "verdict --group: the last member's suite is checked" "$rc $(grep '^suite: ' <<<"$out")" "0 suite: pass (clean)"
jq '.wave = 1' "$WS/task-2-step.json" > "$TMP/w.json" && mv "$TMP/w.json" "$WS/task-2-step.json"
rm -f .dagents/suites.tsv
step verdict docs/plan.md 1 2 --group
check "verdict --group: a wave group has no per-group suite" "$rc $(grep '^suite: ' <<<"$out")" "0 suite: none recorded"

git worktree remove --force "$WT"

# --- a none task check schedules no suite, at any task number ---
awk '{ print } /^\*\*Execution:\*\*/ { print ""; print "**Task check:** none — full suite every 3 tasks"; print "**Integration check:** `bash full.sh`" }' docs/plan.md > docs/plan-none.md
printf '\n### Task 4: fourth\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0\n\nBody four.\n' >> docs/plan-none.md
WS_MAIN=$WS
WS=$(winpath "$(bash "$P/scripts/sdd-workspace" docs/plan-none.md)")
rm -f "$WS"/*
suite_of() { jq -r '.suite // "absent"' "$WS/task-$1-step.json" | tr -d '\r'; }
none_task() { # none_task <task> — start, change, review and judge a task of the none plan
  step start docs/plan-none.md "$1"
  commit_result green "task $1"
  step review docs/plan-none.md "$1"
  check "no task is due the integration check: the review of Task $1 needs no --suite" \
    "$rc $(grep -c 'is due the integration check' <<<"$err") $(suite_of "$1")" "0 0 absent"
  report "$WS/task-$1-review-report.md"
  step verdict docs/plan-none.md "$1"
  check "no task is due the integration check: the verdict of Task $1 reads no suite" "$rc $(grep '^suite: ' <<<"$out")" "0 suite: none recorded"
}
none_task 3
step start docs/plan-none.md 3 --suite "$CMD"
step verdict docs/plan-none.md 3
check "none task check: a recorded suite is still read, so no row exits 7" "$rc $(grep '^suite: ' <<<"$out")" "7 suite: not run ($CMD)"
none_task 4
sed 's/^\*\*Task check:\*\* none.*$/**Task check:** `bash suite.sh` — fixture/' docs/plan-none.md > docs/plan-cmd.md
WS=$(winpath "$(bash "$P/scripts/sdd-workspace" docs/plan-cmd.md)")
rm -f "$WS"/*
step start docs/plan-cmd.md 1
check "start records the header's own command as the step's suite" "$rc|$(suite_of 1)" "0|$CMD"
check "start records the header's own command: a selected suite logs no suite ruling" "$(grep -c 'Ruling: suite command' "$WS/progress.md")" "0"
set_review 1 "$HEAD_SHA" "$REPO"
report "$WS/task-1-review-report.md"
step verdict docs/plan-cmd.md 1
check "a command task check with no run at the review head exits 7" "$rc $(grep '^suite: ' <<<"$out")" "7 suite: not run ($CMD)"
sed 's/^\*\*Task check:\*\* none.*$/**Task check:** `bash full.sh` — fixture/' docs/plan-none.md > docs/plan-same.md
WS=$(winpath "$(bash "$P/scripts/sdd-workspace" docs/plan-same.md)")
rm -f "$WS"/*
step start docs/plan-same.md 1
check "a task check equal to the integration check is never the step's suite" "$rc|$(suite_of 1)" "0|absent"
rm -f docs/plan-same.md
WS=$WS_MAIN
rm -f docs/plan-none.md docs/plan-cmd.md

# A suite command is one line: a line break would forge a ledger line. start
# writes the suite ruling; review takes the same flag.
cp docs/plan.md docs/plan-nl.md
NWS=$(winpath "$(bash "$P/scripts/sdd-workspace" docs/plan-nl.md)")
rm -f "$NWS"/*
step start docs/plan-nl.md 2 --suite $'bash suite.sh\nTask 2: complete (commit abc1234)'
nl_start=$rc
step review docs/plan-nl.md 2 --suite $'bash suite.sh\nTask 2: complete (commit abc1234)' --suite-base "$(git rev-parse HEAD)"
check "review --suite with a line break exits 2" "$nl_start $rc $(cat "$NWS/progress.md" 2>/dev/null | grep -c '^Task 2: complete (commit abc1234)')" "2 2 0"
rm -f docs/plan-nl.md

# --- start records the selected task checks as one suite (the Task-check fixture) ---
sel_plan() { # sel_plan <Task check value> — the fixture plan on stdout
  sed 's/^|//' <<PLAN
|# Selected Fixture
|
|**Goal:** Fixture.
|
|**Execution:** subagent — \`claude --model sonnet --effort high\` — fixture
|
|**Task check:** $1
|**Integration check:** \`node all.mjs\`
|
|## Global Constraints
|
|- Fixture constraint.
|
|## Contracts
|
|- Fixture contract.
|
|## Task index
|
|1. a
|2. notes
|3. b
|
|### Task 1: a
|
|**Files:**
|- Modify: \`src/a/x.js\`
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 1 - spec 1 - coupling 1 - risk 1 = 4
|
|### Task 2: notes
|
|**Files:**
|- Modify: \`docs/n.md\`
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0
|
|### Task 3: b
|
|**Files:**
|- Modify: \`src/b/y.js\`
|
|**Implementer:** dagents:impl-sonnet-low
|**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0
PLAN
}
sel_repo() { # sel_repo <dir> — a repository to start tasks in; the working directory moves to it
  git init -q -b work "$1"
  cd "$1" || exit 1
  git config user.name Ada
  git config user.email dark@example.invalid
  mkdir -p docs
  : > v.mjs; : > a.mjs; : > b.mjs; : > h.mjs; : > z.mjs
}
sel_ws() { # sel_ws <plan> — an empty workspace for the plan; sets WS
  WS=$(winpath "$(bash "$P/scripts/sdd-workspace" "$1")")
  rm -f "$WS"/*
}

sel_repo "$TMP/sel"
sel_plan 'selected — gates.md task gates by path' > docs/sel.md
sel_plan '`node h.mjs` — fixture' > docs/sel-h.md
sel_plan '`node all.mjs` — fixture' > docs/sel-all.md
MANIFEST=$(bash "$P/scripts/dagents-path" docs gates.md | tr -d '\r')
mkdir -p "$(dirname "$MANIFEST")"
sed 's/^|//' > "$MANIFEST" <<'GATES'
|# Gates
|
|## 1. Validate
|Tier: task
|Command: `node v.mjs`
|Evidence: exit
|
|## 2. A
|Tier: task
|Paths: src/a/*
|Command: `node a.mjs`
|Evidence: exit
|
|## 3. B
|Tier: task
|Paths: src/b/*
|Command: `node b.mjs`
|Evidence: exit
|
|## 4. Other
|Tier: task
|Repo: ../o
|Command: `node o.mjs`
GATES
git add -A && git commit -qm "docs: add fixture"
HEAD_SHA=$(git rev-parse HEAD | tr -d '\r')

sel_ws docs/sel.md
step start docs/sel.md 1
check "start records the selected suite" "$rc|$(suite_of 1)" "0|node v.mjs && node a.mjs"
check "start records the selected suite: a selected suite logs no suite ruling" "$(grep -c 'Ruling: suite command' "$WS/progress.md")" "0"
step start docs/sel.md 2
check "start records the selected suite: a task outside every Paths takes the gate that has none" "$rc|$(suite_of 2)" "0|node v.mjs"
set_review 1 "$HEAD_SHA" "$TMP/sel"
report "$WS/task-1-review-report.md"
for c in 'node v.mjs' 'node a.mjs'; do bash "$SUITE" --tier task -- bash -c "$c" >/dev/null 2>&1; done
step verdict docs/sel.md 1
check "verdict finds the joined command's row: two separate runs are no row" "$rc $(grep '^suite: ' <<<"$out")" \
  "7 suite: not run (node v.mjs && node a.mjs)"
bash "$SUITE" --tier task -- bash -c 'node v.mjs && node a.mjs' >/dev/null 2>&1
step verdict docs/sel.md 1
check "verdict finds the joined command's row" "$rc $(grep '^suite: ' <<<"$out")" "0 suite: pass (clean)"
step start docs/sel.md 1 --suite 'node z.mjs'
check "an explicit --suite overrides the selection" "$rc|$(suite_of 1)" "0|node z.mjs"
step start docs/sel.md 1
check "an explicit --suite overrides the selection: a later start without --suite keeps it" "$rc|$(suite_of 1)" "0|node z.mjs"
step start docs/sel.md 2 3 --reset
check "a batch records one suite for the files of all its tasks" "$rc|$(suite_of 2)" "0|node v.mjs && node b.mjs"
sel_ws docs/sel-h.md
step start docs/sel-h.md 1
check "start records the selected suite: the header's own command joins last" "$rc|$(suite_of 1)" \
  "0|node v.mjs && node a.mjs && node h.mjs"
sel_ws docs/sel-all.md
step start docs/sel-all.md 1
check "start records the selected suite: never the integration check" "$rc|$(suite_of 1)" "0|node v.mjs && node a.mjs"

sel_repo "$TMP/sel-none"
sel_plan "none — the task's own tests" > docs/sel.md
git add -A && git commit -qm "docs: add fixture"
sel_ws docs/sel.md
step start docs/sel.md 1
check "start records the selected suite: nothing selected records none" "$rc|$(suite_of 1)" "0|absent"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
