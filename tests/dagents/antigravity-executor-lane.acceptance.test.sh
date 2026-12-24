#!/usr/bin/env bash
# The Antigravity executor lane: executors, agy-gate, detect-executors.sh, run-agy-task.sh, plan-lint,
# plan-revise and lane-breaker, and the shipped references where they tell a session what to do. The
# agy program is a stub written by this file on a sealed PATH: the real one, ~/.claude and ~/.gemini
# are never reached.
# Usage:
#   bash antigravity-executor-lane.acceptance.test.sh            run every test
#   bash antigravity-executor-lane.acceptance.test.sh A4 A9      run the named ones
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN="$(cd "$HERE/../../plugins/dagents" && pwd)"
S="$PLUGIN/scripts"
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
skip() { printf 'skip - %s\n' "$1"; }
selected() { [ "$ONLY" = "  " ] || [[ "$ONLY" == *" $1 "* ]]; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# A PATH holding every tool the scripts use and no agy: the host has a real one.
SEAL="$TMP/seal"
STUBBIN="$TMP/stubbin"
mkdir -p "$SEAL" "$STUBBIN"
while IFS= read -r dir; do
  for tool in "$dir"/*; do
    name=${tool##*/}
    case "$name" in agy|agy.exe|claude|claude.exe) continue ;; esac
    [ -e "$SEAL/$name" ] || ln -s "$tool" "$SEAL/$name" 2>/dev/null
  done
done < <(for tool in bash node jq git cat date awk sed grep timeout ps tr; do dirname "$(type -P "$tool")"; done | sort -u)
# A Chocolatey shim such as jq.exe finds its program from its own directory, so
# these run from where they are. The link goes first: writing to it would
# overwrite the program it names.
for tool in jq node git; do
  rm -f "$SEAL/$tool"
  printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$(type -P "$tool")" > "$SEAL/$tool"
  chmod +x "$SEAL/$tool"
done
# Node finds git through the Windows PATH, where neither a link nor a wrapper
# script runs: a node module that runs git then sees no repository. On Git Bash, give
# native callers git's own directory instead; it holds no agy.
GITDIR=''
if command -v cygpath >/dev/null 2>&1; then
  rm -f "$SEAL/git.exe"
  GITDIR=$(dirname "$(type -P git)")
fi

cat > "$STUBBIN/agy" <<'STUB'
#!/usr/bin/env bash
# Stand-in for the Antigravity CLI. STUB_MODE picks the result of a print call.
set -u
if [ -n "${STUB_LOG:-}" ]; then
  { printf 'CALL\n'; for arg in "$@"; do printf 'ARG:%s\n' "$arg"; done; } >> "$STUB_LOG"
fi
case "${1:-}" in
  --version) printf '%s\n' "${STUB_VERSION:-1.4.12}"; exit 0 ;;
  models)
    case "${STUB_AUTH:-ok}" in
      logged-out) printf 'You are not logged in. Please sign in with agy login.\n' >&2; exit 1 ;;
      broken) printf 'unexpected internal failure\n' >&2; exit 3 ;;
    esac
    printf 'Fetching available models...\n'
    printf 'gemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)\n'
    printf 'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)\n'
    exit 0 ;;
esac
printing=no
for arg in "$@"; do [ "$arg" = -p ] && printing=yes; done
[ "$printing" = yes ] || { printf 'stub agy: unsupported call\n' >&2; exit 64; }

conv="${STUB_CONV:-conv-1}"
work() { printf 'stub\n' > out.txt; printf 'more\n' >> base.txt; }
verdict() { # verdict <status>
  jq -nc --arg s "$1" --arg subject "${STUB_SUBJECT:-feat(stub): add out}" \
    '{status: $s, summary: "stub summary", commit_subject: $subject, questions: [], discovered_issues: [], assumptions: []}'
}
emit() { # emit <status> [finished_reason]
  jq -nc --arg c "$conv" --argjson v "$(verdict "$1")" --arg f "${2:-}" \
    '{conversation_id: $c, status: "SUCCESS", response: "ok", structured_output: $v, usage: {total_tokens: 10}}
     + (if $f == "" then {} else {finished_reason: $f} end)'
}
case "${STUB_MODE:-done}" in
  done) work; emit DONE ;;
  blocked) emit BLOCKED ;;
  error)
    jq -nc --arg e "${STUB_ERROR:-something failed}" \
      '{conversation_id: "", status: "ERROR", response: "", error: $e, finished_reason: "error"}'
    exit 1 ;;
  print-timeout)
    jq -nc --arg c "$conv" '{conversation_id: $c, status: "SUCCESS", response: "", finished_reason: "print_timeout"}'
    printf 'print timeout after 5s with turn in progress\n' >&2 ;;
  print-timeout-done)
    work; emit DONE print_timeout
    printf 'print timeout after 5s with turn in progress\n' >&2 ;;
  git-commit) work; git add -A >/dev/null 2>&1; git commit -qm 'stub commit' >/dev/null 2>&1; emit DONE ;;
  git-stash) work; git stash push -u -q >/dev/null 2>&1; emit DONE ;;
  git-branch) work; git branch stub-branch >/dev/null 2>&1; emit DONE ;;
  git-run) work; eval "$STUB_GIT" >/dev/null 2>&1; emit DONE ;;
  index) work; git add out.txt >/dev/null 2>&1; emit DONE ;;
  *) printf 'stub agy: unknown STUB_MODE\n' >&2; exit 64 ;;
esac
STUB
chmod +x "$STUBBIN/agy"
printf '#!/bin/sh\nexit 0\n' > "$STUBBIN/antigravity"; chmod +x "$STUBBIN/antigravity"

# Node cannot run a bash-script stub on Windows; the probe needs it to.
SPAWNABLE=$(PATH="$STUBBIN:$SEAL" node -e 'const r = require("child_process").spawnSync(process.argv[1], ["--version"], { encoding: "utf8" }); console.log(r.status === 0 ? "yes" : "no")' "$STUBBIN/agy" 2>/dev/null | tr -d '\r')

export PATH="$STUBBIN:$SEAL${GITDIR:+:$GITDIR}"
export HOME="$TMP/home"; mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CODEX_HOME AR_SESSION DAGENTS_BUDGET DR_SUPERPOWERS_BUDGET CLAUDE_PROJECT_DIR
unset GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export DAGENTS_CODEX_SESSION_DIR="$TMP/codex-sessions"
export STUB_LOG="$TMP/agy.log"
POLICY_PASS="$TMP/policy-pass.json"
POLICY_FAIL="$TMP/policy-fail.json"
jq '.trust.smoke = "pass"' "$PLUGIN/reference/agy-policy.json" > "$POLICY_PASS"
jq '.trust.smoke = "fail"' "$PLUGIN/reference/agy-policy.json" > "$POLICY_FAIL"
export DAGENTS_AGY_POLICY="$POLICY_PASS"

check "the sealed PATH resolves agy to the stub" "$([ "$(command -v agy)" -ef "$STUBBIN/agy" ] && echo yes || echo no)" "yes"

fresh_session() { # fresh_session <name>: a gate cache nothing has touched
  export CLAUDE_CODE_SESSION_ID="qa-$1" DAGENTS_AGY_SESSION_DIR="$TMP/sessions-$1"
}
gate() { bash "$S/agy-gate" "$@" 2>&1 | tr -d '\r'; }
conf() { bash "$S/dagents-config" "$@" >/dev/null 2>&1; }
doc() { tr -d '\r' < "$1" | tr '\n' ' ' | tr -s ' '; } # a file as one line, whitespace collapsed
block() { # block <ladder block name>: its non-empty lines
  tr -d '\r' < "$PLUGIN/reference/ladder.md" | awk -v want="$1" '$0 == "```" want { f = 1; next } f && $0 == "```" { exit } f && NF { print }'
}

# --- the primary repository and worktree helpers for the wrapper tests ---------
PRIMARY="$TMP/primary"
git init -q "$PRIMARY"
git -C "$PRIMARY" config user.email qa@example.com
git -C "$PRIMARY" config user.name QA
git -C "$PRIMARY" config core.autocrlf false
printf 'base\n' > "$PRIMARY/base.txt"
printf 'claude conventions\n' > "$PRIMARY/CLAUDE.md"
printf 'agents conventions\n' > "$PRIMARY/AGENTS.md"
git -C "$PRIMARY" add base.txt CLAUDE.md AGENTS.md
git -C "$PRIMARY" commit -qm 'test: seed'
printf 'Implement only the approved files.\n' > "$TMP/brief.md"
printf '["base.txt","out.txt","unused.txt"]\n' > "$TMP/scope.json"
W="" R="" TID=task-one
newwork() { # newwork <name>: sets W (worktree), R (report) and TID
  W="$TMP/wt-$1"; R="$TMP/$1.report.md"; TID="task-$1"
  git -C "$PRIMARY" worktree add -q -b "wt-$1" "$W"
}
runw() { bash "$S/run-agy-task.sh" --cwd "$W" --task-id "$TID" --write-set "$TMP/scope.json" \
  --brief "$TMP/brief.md" --report "$R" --model claude-sonnet-5-5 --effort medium "$@" > "$TMP/out" 2> "$TMP/err"; }
status_line() { tail -1 "$TMP/out" | tr -d '\r'; }
state_file() { # state_file <worktree> <task id>
  printf '%s/dagents/tasks/%s/state.json' "$(git -C "$1" rev-parse --absolute-git-dir)" "$(printf '%s' "$2" | git -C "$1" hash-object --stdin)"
}
pcalls() { local n; n=$(grep -c '^ARG:-p$' "$STUB_LOG" 2>/dev/null); echo "${n:-0}"; } # print calls so far
lastprint() { awk 'function flush() { if (index("\n" cur, "\nARG:-p\n")) last = cur; cur = "" }
  /^CALL$/ { flush(); next } { cur = cur $0 "\n" } END { flush(); printf "%s", last }' "$STUB_LOG" | tr -d '\r'; }
arg_after() { lastprint | awk -v f="ARG:$1" 'p { sub(/^ARG:/, ""); print; exit } $0 == f { p = 1 }'; }
args_after() { lastprint | awk -v f="ARG:$1" 'p { sub(/^ARG:/, ""); print; p = 0 } $0 == f { p = 1 }'; }

# Both a lane-gate session for the wrapper tests and a closed-quota check use
# the real agy-gate, so the wrapper is exercised against what ships.
fresh_session wrapper

# ---------------------------------------------------------------- A1
if selected A1; then
  if [ "$SPAWNABLE" = yes ]; then
    fresh_session a1
    roster=$(bash "$S/detect-executors.sh" 2>/dev/null | tr -d '\r')
    row=$(jq -c '.[] | select(.id == "agy")' <<<"$roster")
    check "agy is reported usable" "$(jq -r '.usable' <<<"$row")" "true"
    check "agy is reported with its version" "$(jq -r '.version' <<<"$row")" "1.4.12"
    check "no antigravity row (an antigravity binary on PATH included)" \
      "$(jq -r '[.[] | select(.id == "antigravity")] | length' <<<"$roster")" "0"
    check "exactly one agy row" "$(jq -r '[.[] | select(.id == "agy")] | length' <<<"$roster")" "1"
    check "the version follows the binary" \
      "$(STUB_VERSION=1.9.3 bash "$S/detect-executors.sh" 2>/dev/null | jq -r '.[] | select(.id == "agy") | .version')" "1.9.3"
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A2
if selected A2; then
  check "ranked prints agy before codex" "$(bash "$S/executors" ranked 2>/dev/null | tr -d '\r' | tr '\n' ' ')" "agy codex "
  check "list prints the registered ids, agy included" "$(bash "$S/executors" list 2>/dev/null | tr -d '\r' | tr '\n' ' ')" "agy codex "
  REG="$TMP/reg"
  prio() { # prio <agy priority json | none> <codex priority json | none>: a registry in $REG
    rm -rf "$REG"; mkdir -p "$REG"
    local id val
    for id in agy codex; do
      if [ "$id" = agy ]; then val=$1; else val=$2; fi
      if [ "$val" = none ]; then jq 'del(.priority)' "$PLUGIN/reference/executors/$id.json" > "$REG/$id.json"
      else jq --argjson p "$val" '.priority = $p' "$PLUGIN/reference/executors/$id.json" > "$REG/$id.json"; fi
    done
  }
  ranked() { DAGENTS_EXECUTORS_DIR="$REG" bash "$S/executors" ranked 2>"$TMP/ranked.err" | tr -d '\r' | tr '\n' ' '; }
  prio 30 20;     check "a lower number ranks first (codex 20 before agy 30)" "$(ranked)" "codex agy "
  prio 0 20;      check "priority 0 is a valid priority" "$(ranked)" "agy codex "
  prio 20 0;      check "priority 0 ranks first for codex" "$(ranked)" "codex agy "
  prio 5 5;       check "equal priorities rank by id" "$(ranked)" "agy codex "
  prio none none; check "entries without priority rank by id" "$(ranked)" "agy codex "
  prio none 20;   check "an entry without priority ranks after every entry with one" "$(ranked)" "codex agy "
  prio 10 none;   check "agy ahead of a codex without priority" "$(ranked)" "agy codex "
  for bad in '"high"' '-1' '1.5' 'true' '[]'; do
    prio "$bad" 20
    check "priority $bad ranks last" "$(ranked)" "codex agy "
    check "priority $bad writes one stderr line" "$(wc -l < "$TMP/ranked.err" | tr -d ' ')" "1"
    check "list still prints both ids with priority $bad" \
      "$(DAGENTS_EXECUTORS_DIR="$REG" bash "$S/executors" list 2>/dev/null | tr -d '\r' | tr '\n' ' ')" "agy codex "
  done
  prio 10 '"later"'
  check "a non-integer codex priority leaves codex last" "$(ranked)" "agy codex "
  check "and still writes one stderr line" "$(wc -l < "$TMP/ranked.err" | tr -d ' ')" "1"
  prio 10 20; ranked >/dev/null
  check "valid priorities write nothing to stderr" "$(wc -c < "$TMP/ranked.err" | tr -d ' ')" "0"
fi

# Plan fixtures for A3 and A4.
agent_for() { case $1 in 0|1|2) echo impl-sonnet-low ;; 3|4) echo impl-sonnet-medium ;; 5) echo impl-sonnet-high ;; *) echo impl-opus-high ;; esac; }
mkplan() { # mkplan <file> <ticked ids or empty> <"a b c d[|line^line]">...: a plan, one task per spec
  local file=$1 ticked=$2 n=0 idx="" body="" spec axes extra a b c d t tick=""
  shift 2
  [ -z "$ticked" ] || tick="> **External executors:** $ticked"
  for spec in "$@"; do
    n=$((n + 1)); axes=${spec%%|*}; extra=""
    [[ "$spec" != *"|"* ]] || extra=${spec#*|}
    read -r a b c d <<<"$axes"; t=$((a + b + c + d))
    idx+="$n. Thing $n"$'\n'
    body+="### Task $n: Thing $n"$'\n\n'"**Files:**"$'\n'"- Create: \`f$n.txt\`"$'\n\n'
    body+="**Implementer:** dagents:$(agent_for "$t")"$'\n'
    body+="**Evaluation:** files $a - spec $b - coupling $c - risk $d = $t"$'\n'
    body+="**Approach:** inline - skip 1: follows the pattern"$'\n'
    [ -z "$extra" ] || body+="$(tr '^' '\n' <<<"$extra")"$'\n'
    body+=$'\n'"- [ ] **Step 1: Do it**"$'\n\n'
  done
  cat > "$file" <<PLAN
# Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: the skill the **Execution:** line names.

**Goal:** Demo.

**Spec:** \`docs/spec.md\`

**Execution:** subagent — \`claude --model sonnet --effort high\` — Task 2 scores 4

**Program:** \`docs/program.md\` — sub-project 1 of 2 — next: Second part

$tick

**Task check:** \`bash quick.sh\` — gate 1 has Tier: task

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

$idx
$body
PLAN
}
LREPO="$TMP/lrepo"
mkdir -p "$LREPO/docs"
git init -q "$LREPO"
git -C "$LREPO" config user.email qa@example.com
git -C "$LREPO" config user.name QA
printf '# Spec\n' > "$LREPO/docs/spec.md"
printf '# Program\n' > "$LREPO/docs/program.md"
lint() { (cd "$LREPO" && bash "${2:-$S}/plan-lint" "docs/$1" --no-probe 2>&1 | tr -d '\r'; echo "rc=${PIPESTATUS[0]}"); }
revise() { (cd "$LREPO" && bash "${2:-$S}/plan-revise" "docs/$1" 2>&1 | tr -d '\r'); }
rung_of() { # rung_of <block> <total>: "<model> / <effort>" from an assignment block
  block "$1" | awk -v t="$2" '$1 == t { print $2 " / " $3; exit }'
}

# ---------------------------------------------------------------- A3
if selected A3; then
  # Axes giving each total from 0 to 7 at risk 2 or less with Rule S clean; a
  # total of 8 cannot clear Rule S (files + spec + coupling < 6) at risk <= 2.
  axes_for=("0 0 0 0" "0 0 1 0" "0 1 1 0" "1 1 1 0" "0 1 1 2" "1 1 1 2" "2 1 2 1" "2 1 2 2")
  mkplan "$LREPO/docs/a3.md" "agy, codex" "${axes_for[@]}"
  rev=$(revise a3.md)
  for t in 0 1 2 3 4 5 6 7; do
    unit=$(grep -E "^unit $((t + 1)) " <<<"$rev")
    want=$(block agy-assignment | awk -v t="$t" '$1 == t { print $2 "/" $3; exit }')
    matches "total $t at risk <= 2 lists agy first with the agy-assignment rung ($want)" "$unit" "rungs=agy:$want(,|$)"
    has "total $t clears the gate" "$unit" "gate=pass"
  done
  # Totals 3 to 8 run on Carbon (the 2026-12-07 roster).
  for pair in "3 gemini-4-carbon low" "4 gemini-4-carbon low" "5 gemini-4-carbon high" "6 gemini-4-carbon high" "7 gemini-4-carbon high" "8 gemini-4-carbon high"; do
    set -- $pair
    check "agy-assignment row $1 is $2 $3" "$(block agy-assignment | awk -v t="$1" '$1 == t { print $2 " " $3 }')" "$2 $3"
  done
  for t in 0 1 2; do
    matches "agy-assignment row $t is a gemini-4-hydrogen, gemini-4-carbon or claude-sonnet-5-5 rung" \
      "$(block agy-assignment | awk -v t="$t" '$1 == t { print $2 "/" $3 }')" \
      '^(gemini-4-hydrogen/(low|medium)|gemini-4-carbon/low|claude-sonnet-5-5/low)$'
  done
  # plan-lint accepts the agy line from the block for each total, with both ticked.
  specs=()
  for i in 0 1 2 3 4 5 6 7; do
    specs+=("${axes_for[$i]}|**Executor:** agy $(rung_of agy-assignment "$i")")
  done
  mkplan "$LREPO/docs/a3-ok.md" "agy, codex" "${specs[@]}"
  out=$(lint a3-ok.md)
  lacks "plan-lint accepts an agy line from agy-assignment for totals 0-7" "$out" "ERROR Task"
  # A wrong rung is an error.
  mkplan "$LREPO/docs/a3-wrong.md" "agy, codex" "0 1 1 0|**Executor:** agy claude-opus-5-5 / high"
  has "plan-lint rejects an agy line off the agy-assignment rung" "$(lint a3-wrong.md)" "ERROR Task 1"
  # Naming codex for a task agy admits is an ERROR, in either header order, for each total codex's own gate also admits.
  cmin=$(block gate | awk '$1 == "min_score" { print $2 }'); cmax=$(block gate | awk '$1 == "max_score" { print $2 }')
  for pair in "2:0 1 1 0" "3:1 1 1 0" "4:1 1 1 1"; do
    t=${pair%%:*}; ax=${pair#*:}
    [ "$t" -ge "$cmin" ] && [ "$t" -le "$cmax" ] || continue
    crung=$(rung_of codex-assignment "$t")
    for ticks in "agy, codex" "codex, agy"; do
      mkplan "$LREPO/docs/a3-codex.md" "$ticks" "$ax|**Executor:** codex $crung"
      out=$(lint a3-codex.md)
      matches "total $t naming codex while agy is ticked ($ticks) is an ERROR that names agy" "$out" "^ERROR Task 1:.*agy"
      has "that run exits 1" "$out" "rc=1"
    done
    mkplan "$LREPO/docs/a3-codex.md" "codex" "$ax|**Executor:** codex $crung"
    lacks "total $t naming codex with agy unticked is not an error" "$(lint a3-codex.md)" "ERROR Task 1"
  done
fi

# ---------------------------------------------------------------- A4
if selected A4; then
  # Risk 3: files 0 spec 1 coupling 1 risk 3 = 5.
  mkplan "$LREPO/docs/a4-risk.md" "agy, codex" "0 1 1 3"
  unit=$(revise a4-risk.md | grep -E '^unit 1 ')
  lacks "a risk-3 unit lists no agy rung" "$unit" "agy:"
  has "a risk-3 unit fails the gate on risk" "$unit" "gate=fail:risk"
  mkplan "$LREPO/docs/a4-risk-hand.md" "agy, codex" "0 1 1 3|**Executor:** agy $(rung_of agy-assignment 5)"
  out=$(lint a4-risk-hand.md)
  matches "plan-lint rejects an agy line written by hand on a risk-3 task" "$out" "^ERROR Task 1:"
  has "that run exits 1" "$out" "rc=1"
  # A human override.
  mkplan "$LREPO/docs/a4-ovr.md" "agy, codex" "0 1 1 2|**Override:** kept"
  unit=$(revise a4-ovr.md | grep -E '^unit 1 ')
  lacks "an overridden unit lists no agy rung" "$unit" "agy:"
  mkplan "$LREPO/docs/a4-ovr-hand.md" "agy, codex" "0 1 1 2|**Override:** kept^**Executor:** agy $(rung_of agy-assignment 4)"
  out=$(lint a4-ovr-hand.md)
  matches "plan-lint rejects an agy line written by hand on an overridden task" "$out" "^ERROR Task 1:"
  has "that run exits 1" "$out" "rc=1"
  # Control: the same task without the override takes the line.
  mkplan "$LREPO/docs/a4-ctl.md" "agy, codex" "0 1 1 2|**Executor:** agy $(rung_of agy-assignment 4)"
  lacks "control: the same task without an override takes the agy line" "$(lint a4-ctl.md)" "ERROR Task"
fi

# ---------------------------------------------------------------- A6
if selected A6; then
  if [ "$SPAWNABLE" = yes ]; then
    newwork a6
    base=$(git -C "$W" rev-parse HEAD)
    STUB_CONV=conv-a6 runw
    check "a DONE run exits 0" "$?" "0"
    head=$(git -C "$W" rev-parse HEAD)
    line=$(status_line)
    check "the status line is rung, status, exit, commits, thread" \
      "${line%% report=*}" "agy claude-sonnet-5-5/medium status=DONE exit=0 commits=${base:0:7}..${head:0:7} thread=conv-a6"
    rpt=${line##* report=}
    check "the status line names a report that exists" "$([ -f "$rpt" ] && echo yes || echo no)" "yes"
    check "exactly one commit was added" "$(git -C "$W" rev-list --count "$base..HEAD" | tr -d ' ')" "1"
    check "the commit carries the reported subject" "$(git -C "$W" log -1 --format=%s)" "feat(stub): add out"
    check "the commit holds only the approved files the stub changed" \
      "$(git -C "$W" show --name-only --format= HEAD | tr -d '\r' | sort | tr '\n' ' ')" "base.txt out.txt "
    check "the commit holds the produced file" "$(git -C "$W" show HEAD:out.txt | tr -d '\r')" "stub"
    check "the worktree is clean afterwards" "$(git -C "$W" status --porcelain | wc -l | tr -d ' ')" "0"
    check "the task record is complete" "$(jq -r .phase "$(state_file "$W" "$TID")")" "complete"
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A7
if selected A7; then
  if [ "$SPAWNABLE" = yes ]; then
    git_case() { # git_case <name> <STUB_MODE> <report pattern> <commits agy itself made>
      newwork "$1"
      local base; base=$(git -C "$W" rev-parse HEAD)
      STUB_MODE=$2 runw
      local rc=$?
      check "$1: the run does not succeed" "$([ "$rc" -ne 0 ] && echo failed || echo ok)" "failed"
      check "$1: the status line never says DONE" "$(status_line | grep -c 'status=DONE')" "0"
      check "$1: the wrapper committed nothing" "$(git -C "$W" log --format=%s | grep -c 'feat(stub): add out')" "0"
      check "$1: the branch gained only the commits agy made itself" "$(git -C "$W" rev-list --count "$base..HEAD" | tr -d ' ')" "$4"
      check "$1: the task record is blocked" "$(jq -r .phase "$(state_file "$W" "$TID")" 2>/dev/null)" "blocked"
      matches "$1: the report names what moved" "$(cat "$R" "$TMP/err" "$TMP/out" 2>/dev/null)" "$3"
    }
    git_case commit git-commit 'refs/heads/wt-commit|HEAD' 1
    git_case stash git-stash 'refs/stash' 0
    git_case index index '[Ii]ndex' 0
    git -C "$PRIMARY" branch a7-keep
    STUB_GIT='git branch -D a7-keep' git_case delete git-run 'refs/heads/a7-keep' 0
    # Refs outside the worktree are reported, not blocked: a new branch, and a
    # commit another worktree makes on its own branch during the run.
    git -C "$PRIMARY" worktree add -q -b wt-a7-sibling "$TMP/wt-a7-sibling"
    for c in "branch|git branch stub-branch|refs/heads/stub-branch" \
             "sibling|git -C '$TMP/wt-a7-sibling' commit -q --allow-empty -m sibling|refs/heads/wt-a7-sibling"; do
      IFS='|' read -r name cmd ref <<<"$c"
      newwork "out-$name"
      STUB_MODE=git-run STUB_GIT="$cmd" runw
      check "$name: the run is DONE" "$?" "0"
      check "$name: the task completes" "$(jq -r .phase "$(state_file "$W" "$TID")")" "complete"
      matches "$name: the report names the outside ref" "$(cat "$R")" "refs outside this worktree changed during the run:.* $ref"
    done
    # Control: an unrelated string never blocks.
    newwork ctl7
    runw
    check "control: a clean run is not blocked" "$(jq -r .phase "$(state_file "$W" "$TID")")" "complete"
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A8
if selected A8; then
  if [ "$SPAWNABLE" = yes ]; then
    i=0
    for text in 'Quota exceeded for this account' 'Rate limit reached, slow down' 'RESOURCE_EXHAUSTED: try later' 'HTTP 429 Too Many Requests' 'rate_limit hit'; do
      i=$((i + 1))
      fresh_session "quota$i"
      newwork "q$i"
      STUB_MODE=error STUB_ERROR="$text" runw --model gemini-4-hydrogen --effort medium
      check "$text: the failing run is not DONE" "$(status_line | grep -c 'status=DONE')" "0"
      g=$(gate)
      matches "$text: agy-gate prints lane=false" "$g" 'lane=false'
      has "$text: agy-gate prints reason=quota" "$g" 'reason=quota'
      g=$(gate --refresh)
      matches "$text: agy-gate --refresh prints lane=false" "$g" 'lane=false'
      has "$text: agy-gate --refresh prints reason=quota" "$g" 'reason=quota'
      before=$(pcalls)
      newwork "q$i-next"
      runw
      check "$text: the next wrapper call exits 2" "$?" "2"
      check "$text: and never runs agy" "$(pcalls)" "$before"
    done
    # A different error text, or a quota on the Claude fallback, leaves the lane open.
    fresh_session quota-ctl
    newwork qctl
    STUB_MODE=error STUB_ERROR='something failed' runw
    matches "control: a non-quota error leaves the lane on" "$(gate --refresh)" 'lane=true'
    fresh_session quota-claude
    newwork qclaude
    STUB_MODE=error STUB_ERROR='Quota exceeded for this account' runw
    g=$(gate --refresh)
    matches "control: a Claude quota leaves the lane on" "$g" 'lane=true'
    has "control: a Claude quota turns the fallback off" "$g" 'fallback=off'
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A9
if selected A9; then
  if [ "$SPAWNABLE" = yes ]; then
    fresh_session wrapper
    for first in done blocked; do
      newwork "a9-$first"
      STUB_MODE=$first STUB_CONV=conv-pin runw
      rec=$(cat "$(state_file "$W" "$TID")")
      has "$first: the record pins the thread" "$rec" "conv-pin"
      has "$first: the record pins the model" "$rec" "claude-sonnet-5-5"
      has "$first: the record pins the effort" "$rec" '"medium"'
      STUB_CONV=conv-pin runw --resume conv-pin
      check "$first: a matching resume succeeds" "$?" "0"
      check "$first: a resume passes --conversation with the thread" "$(arg_after --conversation)" "conv-pin"
      check "$first: a resume passes the pinned model" "$(arg_after --model)" "claude-sonnet-5-5"
      check "$first: a resume passes the pinned effort" "$(arg_after --effort)" "medium"
      n=$(pcalls)
      runw --resume other-thread
      check "$first: another thread is refused" "$([ "$?" -ne 0 ] && echo refused || echo ran)" "refused"
      runw --effort high --resume conv-pin
      check "$first: another effort is refused" "$([ "$?" -ne 0 ] && echo refused || echo ran)" "refused"
      runw --model gemini-4-carbon --effort high --resume conv-pin
      check "$first: another model is refused" "$([ "$?" -ne 0 ] && echo refused || echo ran)" "refused"
      check "$first: a refused resume never reaches agy" "$(pcalls)" "$n"
    done
    newwork a9-fresh
    runw
    check "a fresh run passes no --conversation" "$(lastprint | grep -c '^ARG:--conversation$')" "0"
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A10
if selected A10; then
  if [ "$SPAWNABLE" = yes ]; then
    fresh_session wrapper
    pointer_re='^Your complete instructions are in (.+)\. Read the whole file first and follow it\.$'
    sizes=(small huge)
    for size in "${sizes[@]}"; do
      newwork "a10-$size"
      marker="BRIEFMARKER-$size"
      if [ "$size" = small ]; then printf '%s\nDo it.\n' "$marker" > "$TMP/brief-$size.md"
      else { for _ in $(seq 1 5000); do printf '%s %s\n' "$marker" "a long line of brief text that pads the file well past the argument limit padding padding"; done; } > "$TMP/brief-$size.md"; fi
      runw --brief "$TMP/brief-$size.md"
      check "$size: the run succeeds" "$?" "0"
      p=$(arg_after -p)
      matches "$size: the -p argument is the fixed pointer sentence" "$p" "$pointer_re"
      check "$size: the -p argument is short" "$([ "${#p}" -lt 600 ] && echo short || echo long)" "short"
      check "$size: no argument carries the brief" "$(lastprint | grep -c "$marker")" "0"
      check "$size: the whole argument vector is small" "$([ "$(lastprint | wc -c | tr -d ' ')" -lt 8000 ] && echo small || echo large)" "small"
      pointed=$(sed -E "s/$pointer_re/\1/" <<<"$p")
      check "$size: the pointed file exists" "$([ -f "$pointed" ] && echo yes || echo no)" "yes"
      check "$size: the pointed file holds the brief" "$(grep -c "$marker" "$pointed" 2>/dev/null)" "$(grep -c "$marker" "$TMP/brief-$size.md")"
      statedir=$(dirname "$(state_file "$W" "$TID")")
      adds=$(args_after --add-dir)
      check "$size: --add-dir is given" "$([ -n "$adds" ] && echo yes || echo no)" "yes"
      allsafe=yes; covers=no
      while IFS= read -r d; do
        [ -n "$d" ] || continue
        [ "$d" -ef "$statedir" ] && allsafe=no
        [ -e "$d/state.json" ] && allsafe=no
        [ "$d" -ef "$(dirname "$pointed")" ] && covers=yes
      done <<<"$adds"
      check "$size: no --add-dir names the directory holding state.json" "$allsafe" "yes"
      check "$size: --add-dir names the directory of the pointed file" "$covers" "yes"
      [ "$size" = small ] && small_p=$p
    done
    norm() { sed -E "s/$pointer_re/POINTER/" <<<"$1"; }
    check "the sentence is the same for a small and a huge brief" "$(norm "$small_p")" "$(norm "$(arg_after -p)")"
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A11
if selected A11; then
  if [ "$SPAWNABLE" = yes ]; then
    conf set agyLane true
    gate_case() { # gate_case <label> <usable> <lane> <reason ERE> <env...>: one fresh session, one run
      local label=$1 usable=$2 lane=$3 reason=$4; shift 4
      fresh_session "a11-${label//[^a-z0-9]/}"
      local g; g=$(env "$@" bash "$S/agy-gate" 2>&1 | tr -d '\r')
      matches "$label: usable=$usable lane=$lane" "$g" "^agy-gate usable=$usable reason=($reason) review=false lane=$lane "
    }
    gate_case "all conditions hold" true true 'ok|-|' DAGENTS_AGY_POLICY="$POLICY_PASS"
    gate_case "smoke not pass" true false '[^ ]*' DAGENTS_AGY_POLICY="$POLICY_FAIL"
    gate_case "not installed" false false 'plugin-not-installed' PATH="$SEAL"
    gate_case "version below the floor" false false 'plugin-version:1\.4\.11' STUB_VERSION=1.4.11
    gate_case "major above the ceiling" false false 'plugin-version:2\.0\.0' STUB_VERSION=2.0.0
    gate_case "logged out" false false 'logged-out' STUB_AUTH=logged-out
    gate_case "probe failed" false false 'probe-failed' STUB_AUTH=broken
    conf set agyLane false
    gate_case "setting off" false false 'setting'
    conf set agyLane true
    gate_case "setting back on" true true '[^ ]*'
    fresh_session a11-refresh
    gate >/dev/null
    matches "--refresh repeats the answer" "$(gate --refresh)" '^agy-gate usable=true reason=[^ ]* review=false lane=true '
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A14
if selected A14; then
  check "the shipped policy has trust.smoke pass" "$(jq -r .trust.smoke "$PLUGIN/reference/agy-policy.json")" "pass"
fi

# ---------------------------------------------------------------- A15
if selected A15; then
  if [ "$SPAWNABLE" = yes ]; then
    fresh_session wrapper
    for mode in print-timeout print-timeout-done; do
      newwork "a15-$mode"
      base=$(git -C "$W" rev-parse HEAD)
      STUB_MODE=$mode runw
      rc=$?
      line=$(status_line)
      check "$mode: the run does not succeed" "$([ "$rc" -ne 0 ] && echo failed || echo ok)" "failed"
      has "$mode: the status line is BLOCKED with exit 124" "$line" " status=BLOCKED exit=124 "
      has "$mode: the status line says timed-out" "$line" " note=timed-out"
      lacks "$mode: the status line is never DONE" "$line" "status=DONE"
      check "$mode: the report has reason=timeout" "$(grep -c '^reason=timeout$' "$R")" "1"
      check "$mode: the report has timedOut=true" "$(grep -c '^timedOut=true$' "$R")" "1"
      check "$mode: nothing was committed" "$(git -C "$W" rev-list --count "$base..HEAD" | tr -d ' ')" "0"
    done
  else
    skip "node cannot spawn a bash stub on this host"
  fi
fi

# ---------------------------------------------------------------- A16
if selected A16; then
  rank() { # rank <model/effort>
    local model=${1%/*} effort=${1#*/} m e
    case "$model" in gemini-*) m=0 ;; claude-sonnet-5-5) m=1 ;; claude-opus-5-5) m=2 ;; *) m=9 ;; esac
    case "$effort" in low) e=0 ;; medium) e=1 ;; high) e=2 ;; *) e=9 ;; esac
    echo $((m * 10 + e))
  }
  succ=$(block agy-successor)
  check "the successor block has rows" "$([ -n "$succ" ] && echo yes || echo no)" "yes"
  worse=""
  while read -r src nxt; do
    [ "$nxt" = HANDBACK ] && continue
    [ "$(rank "$nxt")" -gt "$(rank "$src")" ] || worse="$worse$src->$nxt "
  done <<<"$succ"
  check "every successor ranks strictly above its source" "$worse" ""
  check "HANDBACK ends every Claude rung" "$(awk '$2 == "HANDBACK"' <<<"$succ" | wc -l | tr -d ' ')" \
    "$(awk '$1 ~ /^claude-/' <<<"$succ" | wc -l | tr -d ' ')"
  starts=$( { awk '{ print $1 }' <<<"$succ"; block agy-assignment | awk '{ print $2 "/" $3 }'; } | sort -u)
  stuck=""
  while read -r start; do
    [ -n "$start" ] || continue
    cur=$start; steps=0
    while [ "$cur" != HANDBACK ] && [ "$steps" -le 40 ]; do
      cur=$(awk -v c="$cur" '$1 == c { print $2; exit }' <<<"$succ")
      steps=$((steps + 1))
      [ -n "$cur" ] || { cur=DEAD; break; }
    done
    [ "$cur" = HANDBACK ] || stuck="$stuck$start "
  done <<<"$starts"
  check "every walk from a source row or an assignment rung reaches HANDBACK" "$stuck" ""
  suite=$(grep -l 'agy-successor' "$HERE"/*.test.sh 2>/dev/null | grep -v 'antigravity-executor-lane.acceptance' | head -1)
  check "a maintained suite checks the successor column" "$([ -n "$suite" ] && echo yes || echo no)" "yes"
fi

# ---------------------------------------------------------------- A18
if selected A18; then
  BREAKER="$S/lane-breaker"
  BREPO="$TMP/brepo"
  git init -q "$BREPO"
  mkdir -p "$BREPO/docs"
  printf '# Breaker Plan\n\n### Task 1: One\n\n**Files:**\n- Create: `a.txt`\n' > "$BREPO/docs/plan.md"
  ws=$(cd "$BREPO" && bash "$S/sdd-workspace" docs/plan.md)
  LEDGER="$ws/progress.md"
  breaker() { (cd "$BREPO" && bash "$BREAKER" docs/plan.md "$1" 2>&1 | tr -d '\r'); }
  ledger() { printf '%s\n' '# SDD ledger — plan: docs/plan.md' "$@" > "$LEDGER"; }
  HB() { printf 'Task %s: implementer impl-sonnet-low (assigned; base aaaaaaa; executor %s HANDBACK - reason)' "$1" "$2"; }
  AS() { printf 'Task %s: implementer impl-sonnet-low (assigned; base aaaaaaa; executor %s claude-sonnet-5-5/medium, thread t%s)' "$1" "$2" "$1"; }
  rm -f "$LEDGER"
  check "no ledger: open, no handbacks" "$(breaker agy)" "lane-breaker agy state=open handbacks=0"
  ledger "$(AS 1 agy)" "$(HB 1 agy)"
  check "one handed-back agy task leaves the lane open" "$(breaker agy)" "lane-breaker agy state=open handbacks=1"
  ledger "$(AS 1 agy)" "$(HB 1 agy)" "$(HB 1 agy)"
  check "the same task handed back twice counts once" "$(breaker agy)" "lane-breaker agy state=open handbacks=1"
  ledger "$(HB 1 agy)" "$(HB 2 codex)" "$(HB 3 codex)"
  check "codex handbacks do not count against agy" "$(breaker agy)" "lane-breaker agy state=open handbacks=1"
  ledger "$(HB 1 agy)" "$(HB 2 agy)"
  check "two handed-back agy tasks trip the breaker" "$(breaker agy)" "lane-breaker agy state=tripped handbacks=2"
  ledger "$(HB 1 agy)" "$(HB 10 agy)"
  check "Task 10 is not Task 1" "$(breaker agy)" "lane-breaker agy state=tripped handbacks=2"
  ledger "Plan: executor agy off - unreliable (2 handbacks)"
  check "a resumed controller reading only the plan line keeps the lane off" "$(breaker agy)" "lane-breaker agy state=tripped handbacks=0"
  check "and it is a new process each time: the answer is the ledger's" "$(breaker agy)" "lane-breaker agy state=tripped handbacks=0"
  check "the plan line does not turn codex off" "$(breaker codex)" "lane-breaker codex state=open handbacks=0"
  ledger "$(HB 1 agy)" "$(HB 2 agy)" 'Plan: executor agy off - unreliable (2 handbacks)'
  check "with the plan line and two handbacks it stays tripped" "$(breaker agy)" "lane-breaker agy state=tripped handbacks=2"
  lane=$(doc "$PLUGIN/reference/executor-lane.md")
  has "the lane reference states the ledger line" "$lane" 'Plan: executor agy off - unreliable (2 handbacks)'
fi

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
