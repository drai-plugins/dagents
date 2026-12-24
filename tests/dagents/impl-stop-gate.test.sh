#!/usr/bin/env bash
# scripts/impl-stop-gate: the SubagentStop hook that holds an implementer's
# DONE report until its report file has the required structure. The input is
# shaped as Claude Code 2.1.312 sends it (fixtures/subagent-stop-input.json).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GATE="$HERE/../../plugins/dagents/scripts/impl-stop-gate"
PATHS="$HERE/../../plugins/dagents/scripts/dagents-path"
HOOKS="$HERE/../../plugins/dagents/hooks/hooks.json"
FIXTURE="$HERE/fixtures/subagent-stop-input.json"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
export WORKFLOW_GUARD_CLAUDE_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_MANAGED_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_PROJECT_DIR="$TMP/workflow-guard"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"; mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION DAGENTS_BUDGET CLAUDE_PROJECT_DIR XDG_STATE_HOME

fjq() { MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' jq "$@"; }

REPO="$TMP/repo"
git init -q "$REPO"
STATE=$(cd "$REPO" && bash "$PATHS" state | tr -d '\r')

input() { # input <agent_type> <agent_id> <message> — the hook input, run from the repository
  fjq -nc --arg t "$1" --arg i "$2" --arg m "$3" --arg c "$REPO" \
    '{session_id:"s-1",cwd:$c,hook_event_name:"SubagentStop",stop_hook_active:false,agent_id:$i,agent_type:$t,last_assistant_message:$m}'
}
gate() { # gate <json> — sets CODE, OUT and ERR
  OUT=$(bash "$GATE" <<<"$1" 2>"$TMP/err"); CODE=$?
  ERR=$(tr -d '\r' < "$TMP/err")
}
has() { grep -cF -- "$2" <<<"$1"; }

good_report() { # good_report <file> — a report with every required section
  cat > "$1" <<'EOF'
# Report

## Summary
Did the work.

## Verified
- `bash tests/dagents/cockpit/impl-stop-gate.test.sh` — pass: 30 passed, 0 failed
- `npm test -- one` — fail: 1 passed, 1 failed

## Discovered issues (not fixed)
None.

## Assumptions made
None.
EOF
}

R="$TMP/report.md"
good_report "$R"
DONE=$'**Status:** DONE\nReport: '"$R"

# --- the gate stands aside ---
gate "$(input dagents:judge-opus a-judge "$DONE")"
check "another agent type passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input general-purpose a-gp $'**Status:** DONE\nReport: /nonexistent/report.md')"
check "a general-purpose agent with a missing report passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input other:impl-sonnet-high a-other $'**Status:** DONE\nReport: /nonexistent/report.md')"
check "another plugin's implementer passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input impl-custom a-custom $'**Status:** DONE\nReport: /nonexistent/report.md')"
check "an impl- name dagents does not ship passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input dagents:impl-sonnet-high a-b $'**Status:** BLOCKED\nReport: /nonexistent/report.md')"
check "BLOCKED passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input dagents:impl-sonnet-high a-n $'**Status:** NEEDS_CONTEXT\nReport: /nonexistent/report.md')"
check "NEEDS_CONTEXT passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input dagents:impl-sonnet-high a-free 'Fixed the typo in README.md and committed it.')"
check "a reply without the status contract passes" "$CODE|$OUT|$ERR" "0||"
gate '{"agent_type":"dagents:impl-haiku"'
check "malformed input passes" "$CODE|$OUT|$ERR" "0||"
gate "$(fjq -nc --arg m "$DONE" --arg c "$REPO" '{cwd:$c,agent_type:"dagents:impl-haiku",last_assistant_message:$m}')"
check "input with no agent_id passes" "$CODE|$OUT|$ERR" "0||"

# --- a complete report passes ---
gate "$(input dagents:impl-sonnet-high a-ok "$DONE")"
check "DONE with a complete report passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input dagents:impl-sonnet-high a-ok $'**Status:** DONE_WITH_CONCERNS\nConcern: slow.\nReport: '"$R")"
check "DONE_WITH_CONCERNS with a complete report passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input impl-opus-high a-ok "$DONE")"
check "an unprefixed agent type is checked too" "$CODE|$OUT|$ERR" "0||"
check "a passing stop writes no counter" "$([ -e "$STATE/impl-stop-gate/a-ok" ] && echo yes || echo no)" "no"
sed 's/$/\r/' "$R" > "$TMP/crlf.md"
gate "$(input dagents:impl-sonnet-high a-crlf $'**Status:** DONE\r\nReport: '"$TMP/crlf.md"$'\r')"
check "CRLF line endings pass" "$CODE|$OUT|$ERR" "0||"
gate "$(input dagents:impl-sonnet-high a-last "$(printf '**Status:** DONE\nReport: %s\nlater text\nReport: %s' "$TMP/missing.md" "$R")")"
check "the last Report line wins" "$CODE|$OUT|$ERR" "0||"

# --- each missing piece blocks and is named ---
gate "$(input dagents:impl-sonnet-high a-1 $'**Status:** DONE\nAll done.')"
check "no Report line: exit 2" "$CODE|$OUT" "2|"
check "no Report line: one stderr line naming it" "$(wc -l <<<"$ERR" | tr -d ' ')|$(has "$ERR" 'impl-stop-gate: your reply has no `Report: <absolute path>` line')" "1|1"
gate "$(input dagents:impl-sonnet-high a-2 $'**Status:** DONE\nReport: reports/task-4.md')"
check "relative Report path: exit 2 naming it" "$CODE|$(has "$ERR" 'is not absolute')" "2|1"
gate "$(input dagents:impl-sonnet-high a-3 $'**Status:** DONE\nReport: '"$TMP/missing.md")"
check "missing file: exit 2 naming it" "$CODE|$(has "$ERR" "the report file \`$TMP/missing.md\` does not exist")" "2|1"
grep -v '^## Discovered issues' "$R" > "$TMP/no-discovered.md"
gate "$(input dagents:impl-sonnet-high a-4 $'**Status:** DONE\nReport: '"$TMP/no-discovered.md")"
check "no Discovered issues heading: exit 2 naming it" "$CODE|$(has "$ERR" 'the report lacks `## Discovered issues (not fixed)`')" "2|1"
grep -v '^## Assumptions made' "$R" > "$TMP/no-assumptions.md"
gate "$(input dagents:impl-sonnet-high a-5 $'**Status:** DONE\nReport: '"$TMP/no-assumptions.md")"
check "no Assumptions heading: exit 2 naming it" "$CODE|$(has "$ERR" 'the report lacks `## Assumptions made`')" "2|1"
grep -v '^## Verified' "$R" > "$TMP/no-verified.md"
gate "$(input dagents:impl-sonnet-high a-6 $'**Status:** DONE\nReport: '"$TMP/no-verified.md")"
check "no Verified heading: exit 2 naming it" "$CODE|$(has "$ERR" 'the report lacks `## Verified`')" "2|1"
sed 's/^- `\(.*\)` — .*/- ran \1/' "$R" > "$TMP/prose-verified.md"
gate "$(input dagents:impl-sonnet-high a-7 $'**Status:** DONE\nReport: '"$TMP/prose-verified.md")"
check "Verified without a grammar bullet: exit 2 naming it" "$CODE|$(has "$ERR" '`## Verified` holds no bullet like')" "2|1"
sed 's/ — pass: .*/ - pass/; s/ — fail: .*/ - fail/' "$R" > "$TMP/hyphen-verified.md"
gate "$(input dagents:impl-sonnet-high a-8 $'**Status:** DONE\nReport: '"$TMP/hyphen-verified.md")"
check "a hyphen instead of the em dash: exit 2" "$CODE|$(has "$ERR" '`## Verified` holds no bullet like')" "2|1"
{ printf '## Verified\nnothing\n\n## Summary\n- `make test` — pass: 3 passed, 0 failed\n\n## Discovered issues (not fixed)\nNone.\n\n## Assumptions made\nNone.\n'; } > "$TMP/elsewhere.md"
gate "$(input dagents:impl-sonnet-high a-9 $'**Status:** DONE\nReport: '"$TMP/elsewhere.md")"
check "a bullet outside ## Verified does not count" "$CODE|$(has "$ERR" '`## Verified` holds no bullet like')" "2|1"
{ printf '## Verified\n- `make test` — pass: 3 passed, 0 failed\n\n## Verified\nFix round: nothing re-run.\n\n## Discovered issues (not fixed)\nNone.\n\n## Assumptions made\nNone.\n'; } > "$TMP/stale-verified.md"
gate "$(input dagents:impl-sonnet-high a-11 $'**Status:** DONE\nReport: '"$TMP/stale-verified.md")"
check "a valid bullet in an earlier ## Verified does not count: exit 2" "$CODE|$(has "$ERR" '`## Verified` holds no bullet like')" "2|1"
{ printf '## Verified\nfirst round, nothing run\n\n## Verified\n- `make test` — pass: 3 passed, 0 failed\n\n## Discovered issues (not fixed)\nNone.\n\n## Assumptions made\nNone.\n'; } > "$TMP/fixed-verified.md"
gate "$(input dagents:impl-sonnet-high a-12 $'**Status:** DONE\nReport: '"$TMP/fixed-verified.md")"
check "a valid bullet in the last ## Verified passes" "$CODE|$OUT|$ERR" "0||"
printf '# Task 4\n' > "$TMP/bare.md"
gate "$(input dagents:impl-sonnet-high a-10 $'**Status:** DONE\nReport: '"$TMP/bare.md")"
check "several gaps are named together" "$CODE|$(has "$ERR" 'lacks `## Discovered issues (not fixed)`; the report lacks `## Assumptions made`; the report lacks `## Verified`')" "2|1"

# --- the block counter ---
C="$STATE/impl-stop-gate/agent-1"
M1=$'**Status:** DONE\nFirst attempt.'
M2=$'**Status:** DONE\nSecond attempt.'
M3=$'**Status:** DONE\nThird attempt.'
M4=$'**Status:** DONE\nFourth attempt.'
gate "$(input dagents:impl-sonnet-high agent-1 "$M1")"
check "first stop blocks" "$CODE" "2"
check "the counter holds count 1" "$(sed -n 1p "$C")" "1"
H1=$(sed -n 2p "$C")
check "the counter holds a sha256" "$(grep -cE '^[0-9a-f]{64}$' <<<"$H1")" "1"
gate "$(input dagents:impl-sonnet-high agent-1 "$M1")"
check "the same stop again blocks" "$CODE" "2"
check "the same stop again does not raise the count" "$(sed -n 1p "$C")" "1"
check "a different agent id has its own counter" "$(gate "$(input dagents:impl-sonnet-high agent-2 "$M1")"; echo "$CODE|$(sed -n 1p "$STATE/impl-stop-gate/agent-2")")" "2|1"
gate "$(input dagents:impl-sonnet-high agent-1 "$M2")"
check "a second distinct stop blocks" "$CODE" "2"
check "the count is 2" "$(sed -n 1p "$C")" "2"
gate "$(input dagents:impl-sonnet-high agent-1 "$M2")"
check "the second stop fired twice still blocks" "$CODE" "2"
check "and the count stays 2" "$(sed -n 1p "$C")" "2"
check "no log before the pass-through" "$([ -e "$STATE/impl-stop-gate.log" ] && echo yes || echo no)" "no"
gate "$(input dagents:impl-sonnet-high agent-1 "$M3")"
check "the third distinct stop passes" "$CODE|$OUT|$ERR" "0||"
LOG="$STATE/impl-stop-gate.log"
check "the pass-through is logged once" "$(wc -l < "$LOG" | tr -d ' ')" "1"
check "the log line carries epoch, id, type and the last reason" \
  "$(grep -cE '^[0-9]+ agent-1 dagents:impl-sonnet-high pass-through after 2 blocks — your reply has no `Report: <absolute path>` line$' "$LOG")" "1"
gate "$(input dagents:impl-sonnet-high agent-1 "$M3")"
check "the pass-through stop fired twice passes" "$CODE|$OUT|$ERR" "0||"
gate "$(input dagents:impl-sonnet-high agent-1 "$M4")"
check "a later stop of the same agent passes" "$CODE|$OUT|$ERR" "0||"
check "and neither adds a log line" "$(wc -l < "$LOG" | tr -d ' ')" "1"
gate "$(input dagents:impl-sonnet-high agent-3 "$M1")"
gate "$(input dagents:impl-sonnet-high agent-3 "$DONE")"
check "a block followed by a complete report passes" "$CODE|$OUT|$ERR" "0||"

# --- a retry that repeats its reply word for word cannot loop for ever ---
C6="$STATE/impl-stop-gate/agent-rep"
R6=$(for i in 1 2 3 4 5 6; do gate "$(input dagents:impl-sonnet-high agent-rep "$M1")"; printf '%s ' "$CODE"; done)
check "the same failing reply six times: five blocks, then a pass" "$R6" "2 2 2 2 2 0 "
check "the repeats never raised the block count" "$(sed -n 1p "$C6")" "1"
check "the fire count is the fourth counter line" "$(sed -n 4p "$C6")" "6"
check "the pass-through is logged once, naming the cap" "$(grep -c 'agent-rep dagents:impl-sonnet-high pass-through after 5 fires — ' "$LOG")" "1"
gate "$(input dagents:impl-sonnet-high agent-rep "$M1")"
check "and the agent passes from then on" "$CODE|$OUT|$ERR" "0||"

# --- a gate that cannot do its job says so in a log ---
FALLBACK="$HOME/.local/state/dagents/impl-stop-gate.log"
check "the malformed input of the first checks was logged" "$(grep -c 'input is not JSON' "$FALLBACK")" "1"
check "a stop that the gate has no reason to look at logs nothing" "$(wc -l < "$FALLBACK" | tr -d ' ')" "1"
gate '{"agent_type":"dagents:impl-haiku"'
check "unparseable input passes and is logged" "$CODE|$OUT|$ERR|$(grep -c 'input is not JSON' "$FALLBACK")" "0|||2"
NOJQ="$TMP/nojq"; mkdir -p "$NOJQ"
printf '#!/bin/sh\nexec "%s" "$@"\n' "$(command -v dirname)" > "$NOJQ/dirname"
chmod +x "$NOJQ/dirname"
OUT=$(PATH="$NOJQ" "$BASH" "$GATE" <<<"$(input dagents:impl-sonnet-high a-nojq "$DONE")" 2>&1); CODE=$?
check "without jq the gate passes and is logged" "$CODE|$OUT|$(grep -c 'jq is not installed' "$FALLBACK")" "0||1"
REPO2="$TMP/repo2"
git init -q "$REPO2"
STATE2=$(cd "$REPO2" && bash "$PATHS" state | tr -d '\r')
mkdir -p "$STATE2" && : > "$STATE2/impl-stop-gate"
gate "$(fjq -nc --arg c "$REPO2" --arg m $'**Status:** DONE\nAll done.' '{cwd:$c,agent_id:"a-nostate",agent_type:"dagents:impl-haiku",last_assistant_message:$m}')"
check "a counter that cannot be kept lets the stop through and logs why" "$CODE|$OUT|$ERR|$(grep -c 'a-nostate .*cannot keep the block counter' "$FALLBACK")" "0|||1"
gate "$(fjq -nc --arg m $'**Status:** DONE\nAll done.' '{cwd:"/nonexistent/dir",agent_id:"a-nocwd",agent_type:"dagents:impl-haiku",last_assistant_message:$m}')"
check "a missing working directory lets the stop through and logs why" "$CODE|$OUT|$ERR|$(grep -c 'a-nocwd .*cannot enter /nonexistent/dir' "$FALLBACK")" "0|||1"
mkdir -p "$STATE/impl-stop-gate/a-cdir"
gate "$(input dagents:impl-sonnet-high a-cdir "$M1")"
check "a counter that cannot be written lets the stop through and logs why" "$CODE|$OUT|$ERR|$(grep -c 'a-cdir .*cannot write the block counter' "$FALLBACK")" "0|||1"
ln -s "$TMP/victim-counter" "$STATE/impl-stop-gate/a-link"
gate "$(input dagents:impl-sonnet-high a-link "$M1")"
check "a symlinked counter is not written through" \
  "$CODE|$([ -e "$TMP/victim-counter" ] && echo written || echo untouched)|$(grep -c 'a-link .*symbolic link' "$FALLBACK")" "0|untouched|1"
REPO3="$TMP/repo3"
git init -q "$REPO3"
STATE3=$(cd "$REPO3" && bash "$PATHS" state | tr -d '\r')
mkdir -p "$STATE3" && ln -s "$TMP/victim-log" "$STATE3/impl-stop-gate.log"
R3=$(for m in "$M1" "$M2" "$M3"; do
  gate "$(fjq -nc --arg c "$REPO3" --arg m "$m" '{cwd:$c,agent_id:"a-log",agent_type:"dagents:impl-sonnet-high",last_assistant_message:$m}')"
  printf '%s ' "$CODE"
done)
check "a symlinked pass-through log is not written through" "$R3|$([ -e "$TMP/victim-log" ] && echo written || echo untouched)" "2 2 0 |untouched"

LINES0=$(wc -l < "$FALLBACK" | tr -d ' ')
gate "$(fjq -nc --arg m $'**Status:** DONE\nAll done.' '{cwd:"/nonexistent/dir\nFAKE injected line\u001b[31m",agent_id:"a-nl",agent_type:"dagents:impl-haiku",last_assistant_message:$m}')"
check "a value with a newline or an escape logs one clean line" "$CODE|$(($(wc -l < "$FALLBACK" | tr -d ' ') - LINES0))|$(grep -c '^FAKE' "$FALLBACK")|$(grep -c "$(printf '\033')" "$FALLBACK")" "0|1|0|0"

# A symlink planted where the log goes is not followed.
HOME2="$TMP/home2"; mkdir -p "$HOME2/.local/state/dagents"
ln -s "$TMP/victim" "$HOME2/.local/state/dagents/impl-stop-gate.log"
HOME="$HOME2" gate '{"agent_type":"dagents:impl-haiku"'
check "a symlinked log file is not written through" "$CODE|$([ -e "$TMP/victim" ] && echo written || echo untouched)" "0|untouched"
HOME3="$TMP/home3"; mkdir -p "$HOME3/.local/state" "$TMP/victim-dir"
ln -s "$TMP/victim-dir" "$HOME3/.local/state/dagents"
HOME="$HOME3" gate '{"agent_type":"dagents:impl-haiku"'
check "a symlinked log directory is not written through" "$CODE|$(ls "$TMP/victim-dir" | wc -l | tr -d ' ')" "0|0"

# --- a blocked agent's next stop is checked even without a status ---
awaiting() { sed -n 3p "$STATE/impl-stop-gate/$1"; }
FALLBACK_LINES=$(wc -l < "$FALLBACK" | tr -d ' ')
BAD=$'**Status:** DONE\nFirst attempt, no report.'
blocked() { gate "$(input dagents:impl-sonnet-high "$1" "$BAD")"; }

blocked agent-s1
check "a block marks the counter awaiting" "$CODE|$(awaiting agent-s1)" "2|awaiting"
gate "$(input dagents:impl-sonnet-high agent-s1 $'Retry without a status line.\nReport: '"$TMP/no-verified.md")"
check "a status-less retry with an incomplete report blocks" "$CODE|$(has "$ERR" 'the report lacks `## Verified`')" "2|1"
check "and the counter stays awaiting" "$(awaiting agent-s1)" "awaiting"
gate "$(input dagents:impl-sonnet-high agent-s1 $'Second retry, still no status.\nReport: '"$R")"
check "a status-less retry with a complete report passes and clears awaiting" "$CODE|$OUT|$ERR|$(awaiting agent-s1)" "0|||"
gate "$(input dagents:impl-sonnet-high agent-s1 'A later reply of the resumed agent.')"
check "a later status-less reply of that agent passes" "$CODE|$OUT|$ERR" "0||"

blocked agent-s2
gate "$(input dagents:impl-sonnet-high agent-s2 $'Retry without a status line.\nReport: '"$R")"
check "one block, then a status-less retry with a complete report: exit 0" "$CODE|$OUT|$ERR" "0||"

blocked agent-s3
gate "$(input dagents:impl-sonnet-high agent-s3 'Done, everything works.')"
check "a status-less retry with no Report line blocks" "$CODE|$(has "$ERR" 'your reply has no `Report: <absolute path>` line')" "2|1"

blocked agent-s4
gate "$(input dagents:impl-sonnet-high agent-s4 $'Status: blocked\nI need a decision.')"
check "a retry saying Status: blocked passes and clears awaiting" "$CODE|$OUT|$ERR|$(awaiting agent-s4)" "0|||"
blocked agent-s4b
gate "$(input dagents:impl-sonnet-high agent-s4b $'status: needs_context\nWhich branch?')"
check "a retry saying status: needs_context passes" "$CODE|$OUT|$ERR|$(awaiting agent-s4b)" "0|||"
blocked agent-s4c
gate "$(input dagents:impl-sonnet-high agent-s4c $'Status:\tBlocked\nNeeds a key.')"
check "a tab after the colon passes too" "$CODE|$OUT|$ERR|$(awaiting agent-s4c)" "0|||"

printf '# Report\n\n**Status:** BLOCKED\nNeeds a key.\n' > "$TMP/blocked-report.md"
blocked agent-s5
gate "$(input dagents:impl-sonnet-high agent-s5 $'Report: '"$TMP/blocked-report.md")"
check "a status-less retry whose report opens with **Status:** BLOCKED passes" "$CODE|$OUT|$ERR|$(awaiting agent-s5)" "0|||"
printf '# Report\n\n**Status:** DONE\n\nlater\n**Status:** BLOCKED\n' > "$TMP/done-then-blocked.md"
blocked agent-s5b
gate "$(input dagents:impl-sonnet-high agent-s5b $'Report: '"$TMP/done-then-blocked.md")"
check "only the report's first status line counts: a later BLOCKED does not pass" "$CODE|$(has "$ERR" 'the report lacks `## Verified`')" "2|1"

blocked agent-s6
gate "$(input dagents:impl-sonnet-high agent-s6 "$DONE")"
check "a block, then a complete DONE: exit 0 and awaiting cleared" "$CODE|$OUT|$ERR|$(awaiting agent-s6)" "0|||"
gate "$(input dagents:impl-sonnet-high agent-s6 'Thanks, noted.')"
check "and a status-less reply after it passes" "$CODE|$OUT|$ERR" "0||"

blocked agent-s7
gate "$(input dagents:impl-sonnet-high agent-s7 $'**Status:** BLOCKED\nReport: /nonexistent/report.md')"
check "a block, then **Status:** BLOCKED: exit 0 and awaiting cleared" "$CODE|$OUT|$ERR|$(awaiting agent-s7)" "0|||"
gate "$(input dagents:impl-sonnet-high agent-s7 'Still here.')"
check "and a status-less reply after it passes" "$CODE|$OUT|$ERR" "0||"

blocked agent-s8
gate "$(input dagents:impl-sonnet-high agent-s8 $'First retry.\nReport: '"$TMP/no-verified.md")"
gate "$(input dagents:impl-sonnet-high agent-s8 $'Second retry.\nReport: '"$TMP/no-verified.md")"
check "after two blocks a distinct status-less failing stop passes" "$CODE|$OUT|$ERR|$(awaiting agent-s8)" "0|||passed"

gate "$(input dagents:impl-sonnet-high agent-never 'Fixed the typo in README.md.')"
check "a status-less reply from an agent never blocked passes" "$CODE|$OUT|$ERR" "0||"
check "and writes no counter" "$([ -e "$STATE/impl-stop-gate/agent-never" ] && echo yes || echo no)" "no"
gate "$(fjq -nc --arg m 'Fixed it.' '{cwd:"/nonexistent/dir",agent_id:"agent-nocwd",agent_type:"dagents:impl-haiku",last_assistant_message:$m}')"
check "a status-less stop that cannot enter cwd passes" "$CODE|$OUT|$ERR" "0||"
check "none of these status-less passes added a fallback-log line" "$(wc -l < "$FALLBACK" | tr -d ' ')" "$FALLBACK_LINES"

# --- no test runner, no network ---
STUBS="$TMP/stubs"; mkdir -p "$STUBS"
CALLS="$TMP/calls.log"; : > "$CALLS"
for tool in npm npx pnpm yarn bun pytest jest vitest mocha cargo go make mvn gradle dotnet curl wget nc ssh gh; do
  printf '#!/usr/bin/env bash\necho "%s $*" >> "%s"\nexit 0\n' "$tool" "$CALLS" > "$STUBS/$tool"
  chmod +x "$STUBS/$tool"
done
{ cat "$R"; printf '\n## Notes\n'; for i in $(seq 1 1000); do printf 'line %s of the long report\n' "$i"; done; } > "$TMP/long.md"
OUT=$(PATH="$STUBS:$PATH" bash "$GATE" <<<"$(input dagents:impl-sonnet-high a-long $'**Status:** DONE\nReport: '"$TMP/long.md")" 2>&1); CODE=$?
check "a 1,000-line complete report passes" "$CODE|$OUT" "0|"
grep -v '^## Assumptions made' "$TMP/long.md" > "$TMP/long-bad.md"
OUT=$(PATH="$STUBS:$PATH" bash "$GATE" <<<"$(input dagents:impl-sonnet-high a-long-bad $'**Status:** DONE\nReport: '"$TMP/long-bad.md")" 2>&1); CODE=$?
check "a 1,000-line incomplete report blocks" "$CODE" "2"
check "neither run invoked a test runner or a network tool" "$(wc -c < "$CALLS" | tr -d ' ')" "0"

# --- the observed SubagentStop input and the hooks.json wiring ---
check "the observed agent_type carries the plugin prefix" "$(jq -r .agent_type "$FIXTURE")" "dagents:impl-haiku"
check "the observed event name" "$(jq -r .hook_event_name "$FIXTURE")" "SubagentStop"
check "the observed input has the fields the gate reads" \
  "$(jq -r '[has("agent_id"), has("agent_type"), has("last_assistant_message"), has("cwd")] | all' "$FIXTURE")" "true"
MATCHER=$(jq -r '.hooks.SubagentStop[0].matcher' "$HOOKS")
# Unanchored, as a harness that searches the name would read it.
matches() { [[ $1 =~ $MATCHER ]] && echo yes || echo no; }
check "the matcher selects the observed agent_type" "$(matches "$(jq -r .agent_type "$FIXTURE")")" "yes"
check "the matcher selects an unprefixed implementer" "$(matches impl-opus-high)" "yes"
check "the matcher leaves a judge alone" "$(matches dagents:judge-opus)" "no"
check "the matcher leaves another plugin's implementer alone" "$(matches other:impl-sonnet-high)" "no"
unmatched=""
for f in "$HERE"/../../plugins/dagents/agents/impl-*.md; do
  name=$(basename "$f" .md)
  [ "$(matches "dagents:$name")" = yes ] || unmatched="$unmatched $name"
done
check "the matcher selects every implementer dagents ships" "$unmatched" ""
check "hooks.json runs the gate" "$(jq -r '.hooks.SubagentStop[0].hooks[0].command' "$HOOKS")" 'bash "${CLAUDE_PLUGIN_ROOT}/scripts/impl-stop-gate"'
check "the gate hook is synchronous, bash, 30 s" \
  "$(jq -r '.hooks.SubagentStop[0].hooks[0] | [.type, .async, .shell, .timeout] | map(tostring) | join(",")' "$HOOKS")" "command,false,bash,30"
check "the description mentions the gate" "$(jq -r .description "$HOOKS" | grep -c "implementer subagent's stop")" "1"
gate "$(jq -c --arg c "$REPO" '.cwd = $c' "$FIXTURE")"
check "the observed input drives the gate: it acts and finds no report" "$CODE|$(has "$ERR" 'does not exist')" "2|1"

# --- ui_proof_exempt: a UI walkthrough's proof report carries no ## Verdict ---
printf '\n# UI proof: checkout flow\n\nScreenshots: a.png\n' > "$TMP/ui-proof.md"
gate "$(input dagents:impl-sonnet-high u-1 "**Status:** DONE
Report: $TMP/ui-proof.md")"
check "ui_proof_exempt: a report opening # UI proof: passes" "$CODE|$OUT|$ERR" "0||"
printf '# Notes\n\nScreenshots: a.png\n' > "$TMP/notes.md"
gate "$(input dagents:impl-sonnet-high u-2 "**Status:** DONE
Report: $TMP/notes.md")"
check "ui_proof_exempt: a report opening # Notes is still refused" "$CODE" "2"

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
