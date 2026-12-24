#!/usr/bin/env bash
# context-size must measure the main session's context from its transcript —
# ignoring subagent, synthetic and interrupted entries, restarting at the last
# compaction — find the transcript by session record or, failing that, by
# guess, and print one budget line with a verdict exit code. The budget sits a
# task's growth below the compaction point of the session's model and settings.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/run-state.sh"
SCRIPT="$HERE/../../plugins/dagents/scripts/context-size"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
# MSYS_NO_PATHCONV is exported below so jq --arg values stay opaque, which
# also stops Git Bash converting a POSIX TMP for native git; hand git a
# mixed-form path it understands on every host.
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1
unset DAGENTS_BUDGET DAGENTS_JQ DR_SUPERPOWERS_BUDGET DR_SUPERPOWERS_JQ CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR

REPO="$TMP/repo"
git init -q "$REPO"
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -w "$1"; else printf '%s' "$1"; fi; }
KEY=$(printf '%s' "$(native "$(cd "$REPO" && pwd)")" | tr -c 'A-Za-z0-9' '-')
PROJ="$HOME/.claude/projects/$KEY"
SESS="$HOME/.claude/dagents/sessions"
mkdir -p "$PROJ" "$SESS"
settings() { printf '{
  "autoCompactWindow": %s
}
' "$1" > "$HOME/.claude/settings.json"; }
settings 650000

asst() { # asst <tokens> [isSidechain] [model]
  printf '{"type":"assistant","isSidechain":%s,"message":{"model":"%s","usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":%s}}}\n' \
    "${2:-false}" "${3:-claude-opus-5-5}" "$1"
}
boundary() { # boundary <postTokens>
  printf '{"type":"system","subtype":"compact_boundary","isSidechain":false,"compactMetadata":{"trigger":"auto","preTokens":460000,"postTokens":%s}}\n' "$1"
}
userline() { printf '{"type":"user","isSidechain":false,"message":{"role":"user","content":"hi"}}\n'; }
record() { # record <session_id> <transcript>
  jq -n --arg sid "$1" --arg tp "$2" '{session_id:$sid,transcript_path:$tp,cwd:"x",source:"startup",timestamp:"t"}' > "$SESS/$KEY.json"
}
run() { out=$(cd "$REPO" && bash "$SCRIPT" "$@" 2>"$TMP/stderr"); status=$?; }

T="$PROJ/s-1.jsonl"

# --- bash 3.2: the empty mode array (DAGENTS_TEST_BASH32 runs bash 3.2) ---
if [ -n "${DAGENTS_TEST_BASH32:-}" ]; then
  b32=$($DAGENTS_TEST_BASH32 "$(cd "$HERE/../.." && pwd)/plugins/dagents/scripts/context-size" 2>"$TMP/b32.err"); b32s=$?
  check "bash 3.2: a plain call prints its budget line" "$b32s|$b32|$(grep -c 'unbound variable' "$TMP/b32.err")" \
    "3|budget: unknown — unknown — no jq|0"
else
  printf 'skip - bash 3.2: a plain call prints its budget line (DAGENTS_TEST_BASH32 unset)\n'
fi

# --- record; sidechain, synthetic and zero-usage entries ignored ---
{ asst 285000; asst 900000 true; asst 999000 false '<synthetic>'; asst 0; } > "$T"
record s-1 "$T"
run
check "record: exit 0" "$status" "0"
check "record: line" "$out" "budget: 285k of 465k (61%) — ok — source: record"

# --- over budget ---
asst 500000 > "$T"
run
check "over: exit 5" "$status" "5"
check "over: line" "$out" "budget: 500k of 465k (107%) — handoff — source: record"

# --- boundary with no assistant after it: postTokens ---
{ asst 460000; boundary 12000; userline; } > "$T"
run
check "boundary only: line" "$out" "budget: 12k of 465k (2%) — ok — source: record"

# --- boundary then an assistant ---
{ asst 460000; boundary 12000; userline; asst 30000; } > "$T"
run
check "after boundary: line" "$out" "budget: 30k of 465k (6%) — ok — source: record"

# --- usable entry outside the 400-line tail window ---
{ asst 50000; for i in $(seq 1 450); do userline; done; } > "$T"
run
check "whole-file fallback: line" "$out" "budget: 50k of 465k (10%) — ok — source: record"

# --- no usage entry ---
{ userline; asst 0; } > "$T"
run
check "no usage: exit 3" "$status" "3"
posix() { if command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s' "$1"; fi; }
check "no usage: line" "$out" "budget: unknown of 465k — unknown — no usage entry in $(posix "$T")"
# With no assistant entry, no model names the window either.
userline > "$T"
run
check "no assistant entry: exit 3" "$status" "3"
check "no assistant entry: line" "$out" "budget: unknown — unknown — no usage entry in $(posix "$T")"

# --- a postTokens that is no positive integer reads as unknown ---
# The assistant entry names the model, so the window is known; the boundary
# after it resets the reading to its postTokens alone.
badboundary() { # badboundary <postTokens JSON> — a transcript ending in that boundary
  asst 1000
  jq -nc --argjson p "$1" '{type:"system",subtype:"compact_boundary",isSidechain:false,compactMetadata:{trigger:"auto",preTokens:460000,postTokens:$p}}'
}
badboundary "$(jq -n --arg p "x[\$(touch $TMP/pwned)]" '$p')" > "$T"
run
check "a string postTokens is unknown and never evaluated" \
  "$status|$out|$([ -e "$TMP/pwned" ] && echo pwned || echo clean)" \
  "3|budget: unknown of 465k — unknown — no usage entry in $(posix "$T")|clean"
badboundary 0 > "$T"; run; a="$status|$out"
badboundary 1.5 > "$T"; run
check "a zero or fractional postTokens is unknown" "$a|$status|$out" \
  "3|budget: unknown of 465k — unknown — no usage entry in $(posix "$T")|3|budget: unknown of 465k — unknown — no usage entry in $(posix "$T")"

# --- budget override ---
asst 285000 > "$T"
DAGENTS_BUDGET=300000 run
check "override: line" "$out" "budget: 285k of 300k (95%) — ok — source: record"
DR_SUPERPOWERS_BUDGET=300000 run
check "the pre-2.0 override name is not read" "$out" "budget: 285k of 465k (61%) — ok — source: record"
DAGENTS_BUDGET=380000 DR_SUPERPOWERS_BUDGET=300000 run
check "the dagents name wins" "$out" "budget: 285k of 380k (75%) — ok — source: record"

# --- the budget follows the model's window and autoCompactWindow ---
asst 30000 false claude-haiku-4-5-20251001 > "$T"
run
check "haiku: 200k window caps the compaction point" "$out" "budget: 30k of 46k (65%) — ok — source: record"
asst 285000 false claude-sonnet-5-5 > "$T"
settings 2000000
run
check "window beats a larger autoCompactWindow" "$out" "budget: 285k of 790k (36%) — ok — source: record"
rm -f "$HOME/.claude/settings.json"
run
check "no settings: the model's window" "$out" "budget: 285k of 790k (36%) — ok — source: record"
settings 650000
mkdir -p "$TMP/project/.claude"
printf '{"autoCompactWindow": 500000}\n' > "$TMP/project/.claude/settings.json"
CLAUDE_PROJECT_DIR="$TMP/project" run
check "a project autoCompactWindow overrides the user's" "$out" "budget: 285k of 325k (87%) — ok — source: record"
printf '{"autoCompactWindow": 400000}\n' > "$TMP/project/.claude/settings.local.json"
CLAUDE_PROJECT_DIR="$TMP/project" run
check "a local autoCompactWindow overrides the project's" "$out" "budget: 285k of 232k (122%) — handoff — source: record"
rm -f "$TMP/project/.claude/settings.json" "$TMP/project/.claude/settings.local.json"
printf '{\n  "modelSettings": { "claude-opus-5-5": { "autoCompactWindow": 400000 } },\n  "autoCompactWindow": 650000\n}\n' > "$HOME/.claude/settings.json"
run
check "a per-model autoCompactWindow is not the top-level one" "$out" "budget: 285k of 465k (61%) — ok — source: record"
settings 650000
run
check "project settings are read only under CLAUDE_PROJECT_DIR" "$out" "budget: 285k of 465k (61%) — ok — source: record"
asst 15000 false claude-sonnet-5-5 > "$T"
settings 100000
run
check "a small window holds a fifth of it" "$out" "budget: 15k of 20k (75%) — ok — source: record"
asst 285000 false claude-sonnet-5-5 > "$T"
settings 650000
DAGENTS_BUDGET=junk run
check "invalid override is ignored" "$out" "budget: 285k of 465k (61%) — ok — source: record"
DAGENTS_BUDGET=3000000 run
check "an override above the setting's maximum is ignored" "$out" "budget: 285k of 465k (61%) — ok — source: record"
run --plan docs/p.md
check "arguments: exit 2" "$status" "2"

# --- CRLF transcript ---
asst 285000 | sed 's/$/\r/' > "$T"
run
check "crlf: line" "$out" "budget: 285k of 465k (61%) — ok — source: record"

# --- record whose session is not the newest in its project directory ---
asst 285000 > "$T"
touch -d '5 minutes ago' "$T"
asst 1000 > "$PROJ/other.jsonl"
run
check "record?: line" "$out" "budget: 285k of 465k (61%) — ok — source: record?"

# --- no record: newest transcript, flagged as a guess ---
rm -f "$SESS/$KEY.json"
asst 100000 > "$PROJ/other.jsonl"
run
check "guessed: line" "$out" "budget: 100k of 465k (21%) — ok — source: guessed"
has "guessed: warns on stderr" "$(cat "$TMP/stderr")" "a guess"

# --- CLAUDE_CONFIG_DIR moves the transcripts; session records stay under HOME ---
ALT="$TMP/alt"
mkdir -p "$ALT/projects"
mv "$PROJ" "$ALT/projects/$KEY"
out=$(cd "$REPO" && CLAUDE_CONFIG_DIR="$ALT" bash "$SCRIPT" 2>"$TMP/stderr")
check "CLAUDE_CONFIG_DIR: guessed line, no settings there" "$out" "budget: 100k of 790k (12%) — ok — source: guessed"
mv "$ALT/projects/$KEY" "$PROJ"

# --- nothing to read ---
HOME="$TMP/empty" run
check "no transcript: exit 3" "$status" "3"
check "no transcript: line, no settings" "$out" "budget: unknown — unknown — no transcript found"

# --- no jq ---
DAGENTS_JQ=no-such-jq run
check "no jq: exit 3" "$status" "3"
check "no jq: line" "$out" "budget: unknown — unknown — no jq"

# --- usage ---
run extra
check "usage: exit 2" "$status" "2"

# --- strict: the final phase and a plan's last tasks keep the task budget ---
# They are measured against it but never hand off: the plan finishes in this
# session even past the budget.
asst 500000 > "$T"
record s-1 "$T"
run --final
check "final: past the task budget: exit 0" "$status" "0"
check "final: line" "$out" "budget (final): 500k of 465k (107%) — ok — source: record"
asst 700000 > "$T"
run --final
check "final: far over: exit 0, the final phase never hands off" "$status:$out" "0:budget (final): 700k of 465k (150%) — ok — source: record"
asst 500000 > "$T"
DAGENTS_BUDGET=300000 run --final
check "final: a pinned budget is its limit" "$out" "budget (final): 500k of 300k (166%) — ok — source: record"
settings 800000
DAGENTS_BUDGET=465000 run
check "800k window, pinned task budget: tasks still hand off at 465k" "$out" "budget: 500k of 465k (107%) — handoff — source: record"
DAGENTS_BUDGET=465000 run --final
check "800k window, pinned task budget: the final phase shows the pinned budget" "$out" "budget (final): 500k of 465k (107%) — ok — source: record"
settings 650000

asst 500000 > "$T"
run --tail 1
check "tail of 1: past the task budget: exit 0" "$status" "0"
check "tail of 1: line" "$out" "budget (last task): 500k of 465k (107%) — ok — source: record"
DAGENTS_BUDGET=300000 run --tail 2
check "tail of 2: a pinned budget is its limit" "$out" "budget (last 2 tasks): 500k of 300k (166%) — ok — source: record"
asst 700000 > "$T"
run --tail 2
check "tail: far over: exit 0, the tail never hands off" "$status" "0"
run --tail 3
check "tail of 3: usage" "$status" "2"
run --tail 0
check "tail of 0: usage" "$status" "2"

# --- the plan after a spec: 150% of the task budget, capped at the final limit ---
asst 500000 > "$T"
run --plan
check "plan: past the task budget, under the final cap: exit 0" "$status" "0"
check "plan: capped at the final-phase limit" "$out" "budget (plan): 500k of 553k (90%) — ok — source: record"
DAGENTS_BUDGET=300000 run --plan
check "plan: 150% of a pinned task budget" "$out" "budget (plan): 500k of 450k (111%) — handoff — source: record"
DAGENTS_BUDGET=300000 run --plan
check "plan: over: exit 5" "$status" "5"
settings 800000
DAGENTS_BUDGET=465000 run --plan
check "800k window, pinned 465k: capped at 680k, not 698k" "$out" "budget (plan): 500k of 680k (73%) — ok — source: record"
settings 650000
run --plan extra
check "plan: arguments: exit 2" "$status" "2"

# --- a wave reserves one task's growth per extra concurrent task ---
asst 200000 > "$T"
run --wave 1
check "wave of 1: the task budget" "$out" "budget (wave of 1): 200k of 465k (43%) — ok — source: record"
run --wave 3
check "wave of 3: 280k less: exit 5" "$status" "5"
check "wave of 3: line" "$out" "budget (wave of 3): 200k of 185k (108%) — handoff — source: record"
run --wave 2
check "wave of 2: fits" "$out" "budget (wave of 2): 200k of 325k (61%) — ok — source: record"
run --wave 0
check "wave of 0: usage" "$status" "2"
asst 30000 false claude-haiku-4-5-20251001 > "$T"
run --final
check "final: haiku's 200k window" "$out" "budget (final): 30k of 46k (65%) — ok — source: record"
DAGENTS_JQ=no-such-jq run --final
check "final: no jq: line" "$out" "budget (final): unknown — unknown — no jq"
run --final extra
check "final: arguments: exit 2" "$status" "2"

# --- the handoffMode and handoffTokens settings ---
# Relaxed measures a plain task and a wave against the final-phase limit (553k
# is 85% of the 650k window); the final, tail and plan checks do not move.
cp "$T" "$TMP/t.keep"; cp "$SESS/$KEY.json" "$TMP/record.keep"
settings 650000
mkdir -p "$HOME/.dagents"
printf '{"handoffMode":"relaxed"}\n' > "$HOME/.dagents/config.json"
asst 500000 > "$T"; record s-1 "$T"
run
check "relaxed: exit 0 under the final-phase limit" "$status" "0"
check "relaxed: line" "$out" "budget (relaxed): 500k of 553k (90%) — ok — source: record"
run --wave 2
check "relaxed wave: exit 5" "$status" "5"
check "relaxed wave: one task margin reserved" "$out" "budget (relaxed, wave of 2): 500k of 413k (121%) — handoff — source: record"
run --final
check "relaxed: the final phase measures against the final-phase limit" "$out" "budget (final): 500k of 553k (90%) — ok — source: record"
run --tail 1
check "relaxed: the tail measures against the final-phase limit" "$out" "budget (last task): 500k of 553k (90%) — ok — source: record"
run --plan
check "relaxed: the plan check is unchanged" "$out" "budget (plan): 500k of 553k (90%) — ok — source: record"
asst 560000 > "$T"
run
check "relaxed: past the final-phase limit: exit 5" "$status" "5"
check "relaxed: past the final-phase limit: line" "$out" "budget (relaxed): 560k of 553k (101%) — handoff — source: record"
run --tail 2
check "relaxed: a tail task past the final-phase limit: exit 5" "$status" "5"
run --final
check "relaxed: the final phase never hands off" "$status:$out" "0:budget (final): 560k of 553k (101%) — ok — source: record"
settings 800000; asst 375000 > "$T"
printf '{"handoffMode":"relaxed","handoffTokens":100000}\n' > "$HOME/.dagents/config.json"
run --plan
check "relaxed: a pinned budget does not move the plan check" "$out" "budget (plan): 375k of 680k (55%) — ok — source: record"
settings 650000
# The handoffTokens setting pins the task budget; DAGENTS_BUDGET still wins.
printf '{"handoffTokens":300000}\n' > "$HOME/.dagents/config.json"
asst 285000 > "$T"
run
check "handoffTokens pins the task budget" "$out" "budget: 285k of 300k (95%) — ok — source: record"
export DAGENTS_BUDGET=600000
run
check "DAGENTS_BUDGET wins over the setting" "$out" "budget: 285k of 600k (47%) — ok — source: record"
unset DAGENTS_BUDGET
DAGENTS_BUDGET=0 run
check "a zero override follows the rule, not handoffTokens" "$out" "budget: 285k of 465k (61%) — ok — source: record"
printf 'not json' > "$HOME/.dagents/config.json"
run
check "a broken settings file falls back to the rule" "$out" "budget: 285k of 465k (61%) — ok — source: record"
rm -f "$HOME/.dagents/config.json"
cp "$TMP/t.keep" "$T"; cp "$TMP/record.keep" "$SESS/$KEY.json"

# --- two sessions in one checkout: each measures its own transcript ---
# The cwd record is last writer wins; the by-id record is the session's own.
TA="$PROJ/s-a.jsonl" TB="$PROJ/s-b.jsonl"
asst 300000 > "$TA"
asst 50000 > "$TB"
mkdir -p "$SESS/by-id"
jq -n --arg tp "$TA" '{session_id:"s-a",transcript_path:$tp}' > "$SESS/by-id/s-a.json"
jq -n --arg tp "$TB" '{session_id:"s-b",transcript_path:$tp}' > "$SESS/by-id/s-b.json"
record s-b "$TB"
src() { sed 's/.*source: //' <<<"$out"; }
CLAUDE_CODE_SESSION_ID=s-a run
has "two sessions: the first measures its own transcript" "$out" "budget: 300k of"
check "two sessions: the first's source is its own record" "$(src)" "record"
CLAUDE_CODE_SESSION_ID=s-b run
has "two sessions: the second measures its own transcript" "$out" "budget: 50k of"
check "two sessions: the second's source is its own record" "$(src)" "record"
rm -f "$SESS/by-id/s-a.json"
CLAUDE_CODE_SESSION_ID=s-a run
has "no own record: the transcript is found by session id" "$out" "budget: 300k of"
check "no own record: its source is the session's own" "$(src)" "record"
# Entering a worktree moves the transcript to the worktree's project directory
# and leaves the record's path dangling.
MOVED="$HOME/.claude/projects/elsewhere"
mkdir -p "$MOVED" && mv "$TA" "$MOVED/s-a.jsonl"
jq -n --arg tp "$TA" '{session_id:"s-a",transcript_path:$tp}' > "$SESS/by-id/s-a.json"
CLAUDE_CODE_SESSION_ID=s-a run
has "moved transcript: measured where it now lives" "$out" "budget: 300k of"
check "moved transcript: its source is the session's own" "$(src)" "record"
rm -rf "$MOVED"
CLAUDE_CODE_SESSION_ID=s-a run
check "no own transcript: another session's record is not measured" "$status:$out" \
  "3:budget: unknown — unknown — no transcript found"
rm -rf "$SESS/by-id" "$TA" "$TB"
record s-1 "$T"

# --- the window: the session state file, else the model table, else unknown ---
TW="$PROJ/s-win.jsonl"
asst 300000 false claude-mystery-9 > "$TW"
record s-win "$TW"
run
check "unlisted model, no state file: unknown, exit 3" "$status|$out" "3|budget: 300k measured — unknown — the model's window is unknown"
check "unlisted model: no arithmetic error" "$(grep -c 'syntax error\|integer expression' "$TMP/stderr")" "0"
for m in claude-fable-5-2 claude-opus-5-6 claude-sonnet-5-7; do
  asst 300000 false "$m" > "$TW"
  run
  check "a later $m, no state file: the table's window, not unknown" "$(grep -c ' — unknown — ' <<<"$out"):$(grep -c 'budget: 300k of' <<<"$out")" "0:1"
done
asst 300000 false claude-mystery-9 > "$TW"
mkdir -p "$SESS/state"
printf '{"session":"s-win","updated":1,"window":200000,"model":"claude-mystery-9"}\n' > "$SESS/state/s-win.json"
run
check "the state file's window sets the limit" "$status|$out" "5|budget: 300k of 46k (652%) — handoff — source: record"
rm -f "$SESS/state/s-win.json"
record s-1 "$T"

# --- Codex rollout measurement ---
# The context size is the last token_count event's last_token_usage.input_tokens.
# A compaction is already reflected in it, so no boundary arithmetic applies,
# and total_token_usage is a cumulative counter that must never be read.
. "$HERE/../../plugins/dagents/scripts/lib/context.sh"

meta() { # meta <cwd> [originator] [source]
  # Built with jq, never printf: a native Windows cwd carries single
  # backslashes, and pasting one into a JSON string produces invalid escapes
  # (`\U`, `\A`) that jq then refuses. That would leave `.payload.cwd` empty and
  # make every discovery test pass or fail for the wrong reason.
  # MSYS_NO_PATHCONV=1 is already exported above, which keeps --arg opaque.
  ctx_jq -c -n --arg cwd "$1" --arg orig "${2:-}" --arg src "${3:-cli}" \
    '{timestamp:"2026-09-15T14:52:58.691Z",ordinal:0,type:"session_meta",
      payload:({session_id:"01900000-1111-7111-8111-111111111111",cwd:$cwd,
                source:$src,cli_version:"0.154.0",model_provider:"openai"}
               + (if $orig == "" then {} else {originator:$orig} end))}'
}
usage_line() { # usage_line <last_input_tokens> <total_input_tokens>
  printf '{"timestamp":"2026-09-15T14:53:06.085Z","ordinal":10,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":%s,"cached_input_tokens":0,"output_tokens":7,"total_tokens":%s},"last_token_usage":{"input_tokens":%s,"cached_input_tokens":0,"output_tokens":7,"total_tokens":%s}}}}\n' \
    "$2" "$2" "$1" "$1"
}
null_usage() { printf '{"timestamp":"2026-09-15T14:53:06.085Z","ordinal":9,"type":"event_msg","payload":{"type":"token_count","info":null}}\n'; }
compacted_line() { printf '{"timestamp":"2026-09-15T14:59:00.000Z","ordinal":20,"type":"compacted","payload":{"message":"","replacement_history":[{"type":"message","role":"user"}]}}\n'; }

ROLL="$TMP/roll.jsonl"
{ meta 'C:\x'; usage_line 19545 19545; usage_line 171517 400000; } > "$ROLL"
check "rollout: measures the last last_token_usage" "$(ctx_measure_rollout "$ROLL")" "171517"

{ meta 'C:\x'; usage_line 171517 400000; null_usage; } > "$ROLL"
check "rollout: skips a null info" "$(ctx_measure_rollout "$ROLL")" "171517"

{ meta 'C:\x'; usage_line 239510 900000; compacted_line; usage_line 51326 950000; } > "$ROLL"
check "rollout: takes the post-compaction reading" "$(ctx_measure_rollout "$ROLL")" "51326"

{ meta 'C:\x'; printf 'not json\n'; } > "$ROLL"
ctx_measure_rollout "$ROLL" >/dev/null 2>&1
check "rollout: a file with no usage returns 1" "$?" "1"

# The tail is read first because rollouts reach tens of megabytes; the
# whole-file fallback is what finds a reading that sits above it.
{ meta 'C:\x'; usage_line 88000 99000; } > "$ROLL"
i=0; while [ "$i" -lt 500 ]; do compacted_line >> "$ROLL"; i=$((i + 1)); done
check "rollout: falls back past a 400-line tail" "$(ctx_measure_rollout "$ROLL")" "88000"

# --- Codex rollout discovery ---
# Only an interactive rollout is a candidate: an executor-lane run started by a
# Claude controller records the controller's own cwd, and selecting it would
# strip that Claude session of its verdict.
export CODEX_HOME="$TMP/codex"
roll() { # roll <day> <name> <cwd> [originator] [source]
  mkdir -p "$CODEX_HOME/sessions/2026/09/$1"
  local f="$CODEX_HOME/sessions/2026/09/$1/rollout-$2.jsonl"
  { meta "$3" "${4:-}" "${5:-cli}"; usage_line 123456 999999; } > "$f"
  printf '%s' "$f"
}
REPO_NATIVE=$(native "$(cd "$REPO" && pwd)")

R1=$(roll 15 a "$REPO_NATIVE")
( cd "$REPO" && ctx_find_rollout && printf '%s' "$CTX_ROLLOUT" ) > "$TMP/found"
check "discovery: finds a matching interactive rollout" "$(cat "$TMP/found")" "$R1"

# The executor-lane rollout is NEWER (day 16) and names the same directory, so
# it wins on modification time and only the origin filter can reject it. This
# is the case that protects a live Claude controller's verdict.
roll 16 b "$REPO_NATIVE" codex_exec exec >/dev/null
( cd "$REPO" && ctx_find_rollout && printf '%s' "$CTX_ROLLOUT" ) > "$TMP/found2"
check "discovery: prefers the interactive rollout over a newer executor one" "$(cat "$TMP/found2")" "$R1"

rm -rf "$CODEX_HOME"
roll 15 c "$REPO_NATIVE" codex_exec exec >/dev/null
( cd "$REPO" && ctx_find_rollout ) >/dev/null 2>&1
check "discovery: an executor-lane rollout alone is no match" "$?" "1"

# The codex plugin's app-server runs, which carry the review and task lanes,
# tag their rollouts as the Claude Code client rather than as exec.
rm -rf "$CODEX_HOME"
R2=$(roll 15 e "$REPO_NATIVE")
roll 16 f "$REPO_NATIVE" 'Claude Code' vscode >/dev/null
( cd "$REPO" && ctx_find_rollout && printf '%s' "$CTX_ROLLOUT" ) > "$TMP/found3"
check "discovery: prefers the interactive rollout over a newer plugin one" "$(cat "$TMP/found3")" "$R2"

rm -rf "$CODEX_HOME"
roll 15 d 'C:\somewhere\else' >/dev/null
( cd "$REPO" && ctx_find_rollout ) >/dev/null 2>&1
check "discovery: skips a rollout for another directory" "$?" "1"

rm -rf "$CODEX_HOME"
i=0
while [ "$i" -lt 40 ]; do roll 16 "filler-$i" 'C:\somewhere\else' >/dev/null; i=$((i + 1)); done
roll 15 target "$REPO_NATIVE" >/dev/null
( cd "$REPO" && ctx_find_rollout ) >/dev/null 2>&1
check "discovery: stops at the 40-file bound" "$?" "1"

rm -rf "$CODEX_HOME"
i=0
while [ "$i" -lt 39 ]; do roll 16 "filler-$i" 'C:\somewhere\else' >/dev/null; i=$((i + 1)); done
R5=$(roll 15 target "$REPO_NATIVE")
( cd "$REPO" && ctx_find_rollout && printf '%s' "$CTX_ROLLOUT" ) > "$TMP/found40"
check "discovery: finds the 40th-newest match" "$(cat "$TMP/found40")" "$R5"
rm -rf "$CODEX_HOME"
unset CODEX_HOME

# --- host choice: the live session is the one still being appended to ---
export CODEX_HOME="$TMP/codex2"
mkdir -p "$CODEX_HOME"
mkroll() { # mkroll <name> <tokens> — an interactive rollout for $REPO
  mkdir -p "$CODEX_HOME/sessions/2026/09/15"
  local f="$CODEX_HOME/sessions/2026/09/15/rollout-$1.jsonl"
  { meta "$REPO_NATIVE"; usage_line "$2" 999999; } > "$f"
  printf '%s' "$f"
}

RB=$(mkroll live 187000)
run
check "rollout: exit 3" "$status" "3"
has "rollout: measured line" "$out" "budget: 187k measured — unknown — source: rollout"

DAGENTS_BUDGET=100000 run
has "rollout: DAGENTS_BUDGET does not make a verdict" "$out" "measured — unknown"

{ meta "$REPO_NATIVE"; printf 'not json\n'; } > "$RB"
run
check "rollout: unmeasurable exits 3" "$status" "3"
has "rollout: unmeasurable line carries no denominator" "$out" "budget: unknown — unknown — no usage entry in"

# A Claude transcript written after the rollout wins, and its verdict returns.
RB=$(mkroll live 187000)
{ userline; asst 120000; } > "$T"
record s-1 "$(native "$T")"
touch "$T"
run
check "newest wins: the Claude transcript takes it back" "$status" "0"
has "newest wins: Claude source" "$out" "source: record"
touch "$RB"
run
check "newest wins: the rollout takes it again" "$status" "3"
has "newest wins: rollout source" "$out" "source: rollout"
# A Claude session that finds its own record is the caller, whatever Codex
# session runs beside it in the checkout.
CLAUDE_CODE_SESSION_ID=s-1 run
check "own session: a newer rollout does not replace it" "$status" "0"
has "own session: Claude source" "$out" "source: record"

# The regression this whole filter exists for: a Claude controller running
# Codex executor tasks in its own worktree must keep its verdict.
rm -f "$RB"
mkdir -p "$CODEX_HOME/sessions/2026/09/16"
{ meta "$REPO_NATIVE" codex_exec exec; usage_line 187000 999999; } \
  > "$CODEX_HOME/sessions/2026/09/16/rollout-executor.jsonl"
run
check "executor lane: the Claude session keeps its verdict" "$status" "0"
has "executor lane: still the Claude source" "$out" "source: record"
rm -rf "$CODEX_HOME"
unset CODEX_HOME

# --- the observation log ---
# It lives inside .dagents/sdd/, which self-ignores: an untracked file
# elsewhere in the checkout enters task-state.sh's review snapshot.
export CODEX_HOME="$TMP/codex3"
mkdir -p "$CODEX_HOME"
LOG="$REPO/.dagents/sdd/budget-log.tsv"
rm -rf "$REPO/.dagents/sdd"
mkroll2() { mkdir -p "$CODEX_HOME/sessions/2026/09/15"; { meta "$REPO_NATIVE"; usage_line "$1" 999999; } > "$CODEX_HOME/sessions/2026/09/15/rollout-log.jsonl"; }

mkdir -p "$REPO/.dagents/sdd" "$TMP/outside"
ln -s "$TMP/outside/planted" "$REPO/.dagents/sdd/.gitignore"
mkroll2 150000
run
check "log: the ignore is never written through a link" "$([ -e "$TMP/outside/planted" ] && echo yes || echo no)" "no"
rm -rf "$REPO/.dagents/sdd"

run
check "log: one row after a rollout measurement" "$(wc -l < "$LOG" | tr -d ' ')" "1"
check "log: the row has four fields" "$(awk -F'\t' 'NR==1 {print NF}' "$LOG")" "4"
check "log: tokens land in field 2" "$(awk -F'\t' 'NR==1 {print $2}' "$LOG")" "150000"
check "log: an unset caller writes direct" "$(awk -F'\t' 'NR==1 {print $3}' "$LOG")" "direct"
check "log: the session id lands in field 4" "$(awk -F'\t' 'NR==1 {print $4}' "$LOG")" "01900000-1111-7111-8111-111111111111"
check "log: the directory self-ignores" "$(cat "$REPO/.dagents/sdd/.gitignore")" "*"
check "log: the checkout stays clean" "$(git -C "$REPO" status --porcelain=v1 --untracked-files=all)" ""

DAGENTS_BUDGET_CALLER=task-brief:3 run
check "log: the caller tag lands in field 3" "$(awk -F'\t' 'END {print $3}' "$LOG")" "task-brief:3"
check "log: a second measurement appends" "$(wc -l < "$LOG" | tr -d ' ')" "2"

# The tag the shipped script writes, not one the test sets by hand:
# ctx_observations filters on exactly this shape. Task 7 is deliberately a
# different number from the hand-set row above, so the assertion cannot pass
# on the row that is already there. The plan file needs no commit: task-brief
# resolves it with git rev-parse, which works on an untracked file, and this
# suite exports no git identity.
PLANF="$REPO/docs/plans/2026-01-01-demo.md"
mkdir -p "$REPO/docs/plans"
printf '# Demo\n\n**Execution:** inline — `claude --model sonnet --effort high` — x\n\n### Task 7: Seventh\n\nBody.\n' > "$PLANF"
( cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/task-brief" docs/plans/2026-01-01-demo.md 7 ) >/dev/null 2>&1
check "log: task-brief writes its own task number" "$(awk -F'\t' 'END {print $3}' "$LOG")" "task-brief:7"
( cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/task-brief" --header docs/plans/2026-01-01-demo.md ) >/dev/null 2>&1
check "log: --header mode writes the header tag" "$(awk -F'\t' 'END {print $3}' "$LOG")" "task-brief:header"

rm -rf "$CODEX_HOME"; unset CODEX_HOME
rm -f "$LOG"
run
check "log: a Claude measurement writes a row" "$(wc -l < "$LOG" 2>/dev/null | tr -d ' ')" "1"
check "log: a Claude row carries the transcript's session" "$(awk -F'\t' 'END {print $4}' "$LOG")" "$(basename "$(jq -r .transcript_path < "$SESS/$KEY.json")" .jsonl)"

# --- reading the observations back ---
# The growth between two briefs is one task's cost. A negative delta is a
# compaction, which is the event phase two calibrates against, never data.
mkdir -p "$REPO/.dagents/sdd"
LOG="$REPO/.dagents/sdd/budget-log.tsv"
{ printf '2026-09-20T10:00:00Z\t40000\ttask-brief:1\tsess-a\n'
  printf '2026-09-20T10:05:00Z\t78000\ttask-brief:2\tsess-a\n'
  printf '2026-09-20T10:06:00Z\t79000\treview-package\tsess-a\n'
  printf '2026-09-20T10:07:00Z\t80000\ttask-brief:header\tsess-a\n'
  printf '2026-09-20T10:10:00Z\t31000\ttask-brief:3\tsess-a\n'
  printf '2026-09-20T11:00:00Z\t50000\ttask-brief:9\tsess-b\n'
} > "$LOG"
run --observations
check "observations: exits 0" "$status" "0"
has "observations: a positive delta" "$out" "sess-a  Task 1 -> Task 2  +38k"
has "observations: a compaction is not a number" "$out" "sess-a  Task 2 -> Task 3  compacted"
has "observations: the session span" "$out" "sess-a  span  40k -> 31k"
lacks_obs() { if grep -qF -- "$1" <<<"$out"; then printf 'FAIL - observations: %s\n' "$2"; fail=$((fail + 1)); else printf 'ok   - observations: %s\n' "$2"; pass=$((pass + 1)); fi; }
lacks_obs "+1k" "a review-package row is never a pairing point"
lacks_obs "Task 3 -> Task 9" "does not pair across session ids"
# Two sessions share one log, so their rows interleave.
{ printf '2026-09-20T10:00:00Z\t40000\ttask-brief:1\tsess-a\n'
  printf '2026-09-20T10:01:00Z\t50000\ttask-brief:1\tsess-b\n'
  printf '2026-09-20T10:05:00Z\t78000\ttask-brief:2\tsess-a\n'
  printf '2026-09-20T10:06:00Z\t65000\ttask-brief:2\tsess-b\n'
} > "$LOG"
run --observations
has "observations: interleaved sessions pair within themselves (a)" "$out" "sess-a  Task 1 -> Task 2  +38k"
has "observations: interleaved sessions pair within themselves (b)" "$out" "sess-b  Task 1 -> Task 2  +15k"
printf '2026-09-20T10:00:00Z\t40000\ttask-brief:1\t\n2026-09-20T10:05:00Z\t78000\ttask-brief:2\t\n' > "$LOG"
run --observations
check "observations: rows without a session id are not paired" "$out" ""
: > "$LOG"
run --observations
check "observations: an empty log exits 0" "$status" "0"
check "observations: an empty log prints nothing" "$out" ""
rm -f "$LOG"
run --observations
check "observations: an absent log exits 0" "$status" "0"
check "observations: an absent log prints nothing" "$out" ""
run --observations extra
check "observations: a stray argument exits 2" "$status" "2"

# --- a Codex-only host: no Claude transcript at all ---
export CODEX_HOME="$TMP/codex4"
mkdir -p "$CODEX_HOME/sessions/2026/09/15"
{ meta "$REPO_NATIVE"; usage_line 150000 999999; } > "$CODEX_HOME/sessions/2026/09/15/rollout-only.jsonl"
HOME="$TMP/empty" run
check "codex only: measured line" "$out" "budget: 150k measured — unknown — source: rollout"
check "codex only: exit 3" "$status" "3"
rm -rf "$CODEX_HOME"; unset CODEX_HOME

# --- an auto run bound to this session ---
AUTO_T="$PROJ/auto-1.jsonl"
settings 800000
asst 300000 > "$AUTO_T"; record auto-1 "$AUTO_T"
mkdir -p "$HOME/.claude/dagents/sessions/cockpit"
date +%s > "$HOME/.claude/dagents/sessions/cockpit/auto-1"
(cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/auto-run" --session auto-1 start --spec docs/s.md --register docs/r.md >/dev/null)
export CLAUDE_CODE_SESSION_ID=auto-1
unset DAGENTS_BUDGET
run
check "auto, unpinned: the derived budget at an 800k window" "$status:$out" "0:budget: 300k of 604k (49%) — ok — source: record"
export DAGENTS_BUDGET=465000
run
check "auto: ok, exit 0" "$status:$out" "0:budget: 300k of 465k (64%) — ok — source: record"
run --plan
check "auto: --plan keeps its own limit" "$out" "budget (plan): 300k of 680k (44%) — ok — source: record"
run --wave 2
check "auto: a wave reserves a task" "$out" "budget (wave of 2): 300k of 325k (92%) — ok — source: record"
asst 470000 > "$AUTO_T"
run
check "auto: past the task budget, handoff, exit 5" "$status:$out" "5:budget: 470k of 465k (101%) — handoff — source: record"
run --final
check "auto: --final is the final line" "$status:$out" "0:budget (final): 470k of 465k (101%) — ok — source: record"
AUTO_STATE_REPO="$REPO"
asst 690000 > "$PROJ/auto-2.jsonl"
CLAUDE_CODE_SESSION_ID=auto-2 run
check "auto: another session keeps the task budget" "$status:$out" "5:budget: 690k of 465k (148%) — handoff — source: record"
rm -f "$PROJ/auto-2.jsonl"
printf '{}\n' > "$AUTO_T"
run
has "auto: an unreadable size names the task budget" "$out" "budget: unknown of 465k — unknown — no usage entry in"
run --wave 2
has "auto: an unreadable size in a wave names the wave's limit" "$out" "budget (wave of 2): unknown of 325k — unknown — no usage entry in"
# --- --final after the last task's complete line starts the final phase ---
date +%s > "$HOME/.claude/dagents/sessions/cockpit/auto-1"
(cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/auto-run" --session auto-1 start --spec docs/s.md --register docs/r.md --force >/dev/null)
mkdir -p "$REPO/docs/plans" "$REPO/.dagents/sdd/fp"
printf '# FP\n\n### Task 1: One\n\n### Task 2: Two\n' > "$REPO/docs/plans/fp.md"
printf '# SDD ledger — plan: docs/plans/fp.md\nTask 1: complete (commits a..b, review clean)\n' > "$REPO/.dagents/sdd/fp/progress.md"
(cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/auto-run" --session auto-1 attach --plan docs/plans/fp.md)
jq '.phase = "execute" | .setupDue = true' "$(run_state_file "$AUTO_STATE_REPO")" > "$(run_state_file "$AUTO_STATE_REPO").tmp" && mv "$(run_state_file "$AUTO_STATE_REPO").tmp" "$(run_state_file "$AUTO_STATE_REPO")"
asst 300000 > "$AUTO_T"
run --final
check "--final with a task still open: the phase stays execute" "$(jq -r .phase "$(run_state_file "$AUTO_STATE_REPO")")" "execute"
printf 'Task 2: complete (commits b..c, review clean)\n' >> "$REPO/.dagents/sdd/fp/progress.md"
run
check "a task budget check never starts the final phase" "$(jq -r .phase "$(run_state_file "$AUTO_STATE_REPO")")" "execute"
run --final
check "--final after the last task: the phase moves to final" "$status:$(jq -r '"\(.phase) \(.setupDue)"' "$(run_state_file "$AUTO_STATE_REPO")")" "0:final false"
(cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/auto-run" --session auto-1 stop)
unset DAGENTS_BUDGET CLAUDE_CODE_SESSION_ID

# --- observations_pair_claude_rows: Claude budget lines pair by session ---
LOG="$REPO/.dagents/sdd/budget-log.tsv"
OBS_T="$PROJ/s1.jsonl"
obs_pair() { # obs_pair LABEL
  rm -f "$LOG"
  asst 100000 > "$OBS_T"
  CLAUDE_CODE_SESSION_ID=s1 DAGENTS_BUDGET_CALLER=task-brief:1 run
  asst 130000 > "$OBS_T"
  CLAUDE_CODE_SESSION_ID=s1 DAGENTS_BUDGET_CALLER=task-brief:2 run
  check "observations_pair_claude_rows ($1): rows carry s1" "$(awk -F'\t' '{print $4}' "$LOG" | tr '\n' ' ')" "s1 s1 "
  run --observations
  has "observations_pair_claude_rows ($1): the pair" "$out" "s1  Task 1 -> Task 2  +30k"
}
obs_pair plain
date +%s > "$HOME/.claude/dagents/sessions/cockpit/s1"
(cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/auto-run" --session s1 start --spec docs/s.md --register docs/r.md --force >/dev/null)
obs_pair "auto run"
(cd "$REPO" && bash "$HERE/../../plugins/dagents/scripts/auto-run" --session s1 stop >/dev/null)

# --- the measure: the next request carries the last response's output ---
MT="$TMP/measure.jsonl"
usage_line() { # usage_line USAGE_JSON
  printf '{"type":"assistant","isSidechain":false,"message":{"model":"claude-opus-5-5","usage":%s}}\n' "$1"
}
measure() { ( . "$HERE/../../plugins/dagents/scripts/lib/context.sh"; ctx_measure "$MT" ); }
{ asst 1000; usage_line '{"input_tokens":2,"cache_creation_input_tokens":600,"cache_read_input_tokens":143103,"output_tokens":393}'; } > "$MT"
m1=$(measure)
{ usage_line '{"input_tokens":2,"cache_creation_input_tokens":600,"cache_read_input_tokens":143103,"output_tokens":393}'; boundary 50000; } > "$MT"
m2=$(measure)
usage_line '{"input_tokens":2,"cache_creation_input_tokens":600,"cache_read_input_tokens":143103}' > "$MT"
m3=$(measure)
check "the measure adds the last response's output tokens" "$m1|$m2|$m3" "144098|50000|143705"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
