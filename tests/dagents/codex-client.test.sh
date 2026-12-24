#!/usr/bin/env bash
# codex-client.mjs is the only new file that imports the Codex plugin. Every
# case here drives it against the Task 1 stub: no real Codex, no real broker,
# no read of this machine's Claude config.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"
STUB="$HERE/fixtures/stub-codex-plugin"
CLIENT="$P/scripts/lib/codex-client.mjs"

export DAGENTS_CODEX_SESSION_DIR="$(mktemp -d)"
export CLAUDE_CODE_SESSION_ID=codex-client-test-session

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP" "$DAGENTS_CODEX_SESSION_DIR"' EXIT

run() { # run <request-json>; echoes the result JSON
  printf '%s' "$1" | node "$CLIENT" "$STUB" 2>"$TMP/stderr"
}

req() { # req <extra-json>
  jq -nc --arg cwd "$TMP" --argjson extra "$1" \
    '{op:"turn", kind:"task", cwd:$cwd, model:"gpt-5.6-sol", effort:"high",
      prompt:"review this", schemaPath:null, sandbox:"read-only",
      resumeThreadId:null, persistThread:false, threadName:null,
      deadlineMs:5000} + $extra'
}

# --- a plain turn succeeds ---
export STUB_MODE=ok STUB_FINAL_MESSAGE='{"spec_verdict":"met"}'
out=$(run "$(req '{}')")
check "turn: ok is true" "$(jq -r '.ok' <<<"$out")" "true"
check "turn: turnStatus is 0" "$(jq -r '.turnStatus' <<<"$out")" "0"
check "turn: finalMessage passes through" "$(jq -r '.finalMessage' <<<"$out")" '{"spec_verdict":"met"}'
check "turn: threadId captured" "$(jq -r '.threadId' <<<"$out")" "stub-thread"
check "turn: turnId captured" "$(jq -r '.turnId' <<<"$out")" "stub-turn"
check "turn: reason is null" "$(jq -r '.reason' <<<"$out")" "null"

# --- every kind runs one plain turn; nothing reaches a review entry point ---
export STUB_EVENT_LOG="$TMP/events.log"
: > "$STUB_EVENT_LOG"
run "$(req '{"kind":"final"}')" >/dev/null
check "final: routes to runAppServerTurn" \
  "$(grep -c '^runAppServerTurn' "$STUB_EVENT_LOG")" "1"
: > "$STUB_EVENT_LOG"
run "$(req '{}')" >/dev/null
check "task: routes to runAppServerTurn" \
  "$(grep -c '^runAppServerTurn' "$STUB_EVENT_LOG")" "1"
unset STUB_EVENT_LOG

# --- codex-client forwards sandbox, output schema, resume and persist to the plugin ---
export STUB_EVENT_LOG="$TMP/forward.log"
: > "$STUB_EVENT_LOG"
# schemaPath is passed as jq's own --arg, not folded into the --argjson extra
# blob req() uses elsewhere: a real absolute path here has to survive the same
# MSYS-to-Windows argv translation run-codex-review.sh's own `--arg schema`
# relies on, which only fires on a standalone argv token, never on a path
# folded inside a larger JSON string.
forward_req=$(jq -nc --arg cwd "$TMP" --arg schema "$P/criteria/codex-review-schema.json" \
  --argjson extra '{"sandbox":"workspace-write","resumeThreadId":"prior-thread","persistThread":true}' \
  '{op:"turn", kind:"task", cwd:$cwd, model:"gpt-5.6-sol", effort:"high",
    prompt:"review this", schemaPath:$schema, sandbox:"read-only",
    resumeThreadId:null, persistThread:false, threadName:null,
    deadlineMs:5000} + $extra')
run "$forward_req" >/dev/null
check "forward: sandbox reaches the plugin" \
  "$(grep -c 'sandbox=workspace-write' "$STUB_EVENT_LOG")" "1"
check "forward: output schema reaches the plugin" \
  "$(grep -c 'schema=yes' "$STUB_EVENT_LOG")" "1"
check "forward: resumeThreadId reaches the plugin" \
  "$(grep -c 'resume=prior-thread' "$STUB_EVENT_LOG")" "1"
check "forward: persistThread reaches the plugin" \
  "$(grep -c 'persist=true' "$STUB_EVENT_LOG")" "1"
unset STUB_EVENT_LOG

# --- a plugin that will not import fails closed ---
out=$(printf '%s' "$(req '{}')" | node "$CLIENT" "$TMP/not-a-plugin" 2>/dev/null)
check "missing plugin: ok is false" "$(jq -r '.ok' <<<"$out")" "false"
check "missing plugin: reason" "$(jq -r '.reason' <<<"$out")" "plugin-api"

# --- an unavailable codex fails closed ---
export STUB_MODE=unavailable
out=$(run "$(req '{}')")
check "unavailable: ok is false" "$(jq -r '.ok' <<<"$out")" "false"
check "unavailable: reason" "$(jq -r '.reason' <<<"$out")" "unavailable"
export STUB_MODE=ok

# --- a malformed request is rejected, not guessed at ---
out=$(printf 'not json' | node "$CLIENT" "$STUB" 2>/dev/null)
check "bad request: ok is false" "$(jq -r '.ok' <<<"$out")" "false"
check "bad request: reason" "$(jq -r '.reason' <<<"$out")" "bad-request"
out=$(run "$(jq -nc '{op:"turn", kind:"task"}')")
check "missing cwd: reason" "$(jq -r '.reason' <<<"$out")" "bad-request"

# --- the process always exits 0 so bash reads the JSON, not an exit code ---
printf '%s' "$(req '{}')" | node "$CLIENT" "$STUB" >/dev/null 2>&1
check "exit code is always 0" "$?" "0"

# --- the deadline interrupts rather than merely abandoning ---
export STUB_MODE=hang STUB_EVENT_LOG="$TMP/deadline.log"
: > "$STUB_EVENT_LOG"
out=$(run "$(req '{"deadlineMs":300}')")
check "deadline: ok is false" "$(jq -r '.ok' <<<"$out")" "false"
check "deadline: timedOut is true" "$(jq -r '.timedOut' <<<"$out")" "true"
check "deadline: reason" "$(jq -r '.reason' <<<"$out")" "timeout"
check "deadline: interrupted is true" "$(jq -r '.interrupted' <<<"$out")" "true"
check "deadline: interrupt carried both ids" \
  "$(grep -c '^interruptAppServerTurn stub-thread stub-turn' "$STUB_EVENT_LOG")" "1"

# --- sigterm_interrupts_turn: a stopped client interrupts its turn, then reports ---
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) printf 'skip - sigterm_interrupts_turn (the Git Bash kill ends a native node outright, so it never sees SIGTERM)\n' ;;
  *)
    export STUB_EVENT_LOG="$TMP/signal.log"; : > "$STUB_EVENT_LOG"
    printf '%s' "$(req '{"deadlineMs":60000}')" | node "$CLIENT" "$STUB" > "$TMP/signal.out" 2>/dev/null &
    cpid=$!
    for _ in $(seq 1 100); do grep -q '^runAppServerTurn' "$STUB_EVENT_LOG" && break; sleep 0.1; done
    kill -TERM "$cpid" 2>/dev/null
    for _ in $(seq 1 100); do kill -0 "$cpid" 2>/dev/null || break; sleep 0.1; done
    kill -KILL "$cpid" 2>/dev/null; wait "$cpid" 2>/dev/null
    check "sigterm_interrupts_turn" \
      "$(jq -c '[.reason, .timedOut]' "$TMP/signal.out" 2>/dev/null | tr -d '\r')|$(grep -c '^interruptAppServerTurn stub-thread stub-turn' "$STUB_EVENT_LOG")" '["signal",false]|1'
    ;;
esac
unset STUB_EVENT_LOG
export STUB_MODE=ok

# --- a turn that finishes in time is never interrupted ---
export STUB_EVENT_LOG="$TMP/no-interrupt.log"
: > "$STUB_EVENT_LOG"
run "$(req '{}')" >/dev/null
check "fast turn: no interrupt" "$(grep -c '^interruptAppServerTurn' "$STUB_EVENT_LOG")" "0"
unset STUB_EVENT_LOG

# --- every run reaps the broker it caused to exist ---
export STUB_EVENT_LOG="$TMP/reap.log"
: > "$STUB_EVENT_LOG"
out=$(run "$(req '{}')")
check "reap: reaped is true" "$(jq -r '.reaped' <<<"$out")" "true"
check "reap: shutdown sent" "$(grep -c '^sendBrokerShutdown stub-endpoint' "$STUB_EVENT_LOG")" "1"
check "reap: session cleared" "$(grep -c '^clearBrokerSession' "$STUB_EVENT_LOG")" "1"

# --- a shutdown that does not land escalates to teardown ---
: > "$STUB_EVENT_LOG"
export STUB_SHUTDOWN_FAILS=1
out=$(run "$(req '{}')")
check "reap: teardown when the session survives shutdown"   "$(grep -c '^teardownBrokerSession ' "$STUB_EVENT_LOG")" "1"
check "reap: still reports reaped" "$(jq -r '.reaped' <<<"$out")" "true"
unset STUB_SHUTDOWN_FAILS

# --- a broker that already existed belongs to someone else and survives ---
: > "$STUB_EVENT_LOG"
export STUB_PRE_EXISTING=1
out=$(run "$(req '{}')")
check "reap: a pre-existing broker is not reaped" "$(jq -r '.reaped' <<<"$out")" "false"
check "reap: no shutdown sent to someone else's broker"   "$(grep -c '^sendBrokerShutdown' "$STUB_EVENT_LOG")" "0"
unset STUB_PRE_EXISTING

# --- a timed-out run still reaps ---
: > "$STUB_EVENT_LOG"
export STUB_MODE=hang
out=$(run "$(req '{"deadlineMs":300}')")
check "reap: a timeout still reaps" "$(jq -r '.reaped' <<<"$out")" "true"
export STUB_MODE=ok
unset STUB_EVENT_LOG

# --- a refusal is classified from the result, not grepped from a transcript ---
export STUB_MODE=refusal
out=$(run "$(req '{}')")
check "refusal: ok is false" "$(jq -r '.ok' <<<"$out")" "false"
check "refusal: refusal is true" "$(jq -r '.refusal' <<<"$out")" "true"
check "refusal: quota is false" "$(jq -r '.quota' <<<"$out")" "false"
check "refusal: reason" "$(jq -r '.reason' <<<"$out")" "refusal"

# --- an exhausted quota is its own outcome, never a refusal ---
export STUB_MODE=quota
out=$(run "$(req '{}')")
check "quota: quota is true" "$(jq -r '.quota' <<<"$out")" "true"
check "quota: refusal is false" "$(jq -r '.refusal' <<<"$out")" "false"
check "quota: reason" "$(jq -r '.reason' <<<"$out")" "quota"
export STUB_MODE=ok

# --- prose that merely quotes a refusal is not a refusal ---
export STUB_TURN_STATUS=1 STUB_FINAL_MESSAGE='the reviewer wrote "unsupported model" in its report'
out=$(run "$(req '{}')")
check "quoted prose: not a refusal" "$(jq -r '.refusal' <<<"$out")" "false"
unset STUB_TURN_STATUS STUB_FINAL_MESSAGE

# Exercise the detached process group that the official Unix broker starts.
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) ;;
  *)
    export STUB_REAL_BROKER_PATH="$TMP/broker.pid"
    out=$(STUB_SHUTDOWN_FAILS=1 run "$(req '{}')")
    broker_pid=$(cat "$STUB_REAL_BROKER_PATH")
    check "forced stop confirms the detached process exited" "$(jq -r .reaped <<<"$out")" true
    check "the stopped broker PID is gone" "$(kill -0 "$broker_pid" 2>/dev/null && echo alive || echo gone)" gone
    kill -TERM "$broker_pid" 2>/dev/null || true
    unset STUB_REAL_BROKER_PATH
    ;;
esac

# A Unix writer can survive the group signal. Its endpoint, PID and log must
# remain available for recovery. Only its owning test stops this process.
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) ;;
  *)
    node -e 'process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 45000)' "$TMP/survivor.pid" &
    survivor_job=$!
    for _ in $(seq 1 100); do [ -s "$TMP/survivor.pid" ] && break; sleep 0.05; done
    export STUB_SURVIVOR_PID="$(cat "$TMP/survivor.pid")"
    out=$(TMPDIR="$TMP" STUB_RECOVERY_FILES=1 STUB_SHUTDOWN_FAILS=1 run "$(req '{}')")
    recovery="$(jq -r .brokerData <<<"$out")/recovery"
    check "surviving broker remains unconfirmed" "$(jq -r .reaped <<<"$out")" false
    check "live broker keeps its endpoint, PID and log" \
      "$(cat "$recovery/socket" 2>/dev/null):$(cat "$recovery/broker.pid" 2>/dev/null):$(cat "$recovery/broker.log" 2>/dev/null)" "listener:$STUB_SURVIVOR_PID:diagnostic"
    kill -KILL "$survivor_job" 2>/dev/null || true
    wait "$survivor_job" 2>/dev/null || true
    unset STUB_SURVIVOR_PID
    ;;
esac
out=$(TMPDIR="$TMP" TMP="$TMP" TEMP="$TMP" STUB_SHUTDOWN_FAILS=1 STUB_TEARDOWN_FAILS=1 run "$(req '{}')")
check "failed cleanup is reported as unconfirmed" "$(jq -r .reaped <<<"$out")" false

for mode in rpc-refusal rpc-quota transport-quote rpc-transport; do
  out=$(STUB_MODE=$mode run "$(req '{}')")
  case $mode in
    rpc-refusal) expected='refusal/true/false' ;;
    rpc-quota) expected='quota/false/true' ;;
    transport-quote|rpc-transport) expected='plugin-api/false/false' ;;
  esac
  check "$mode classification" "$(jq -r '[.reason,.refusal,.quota] | map(tostring) | join("/")' <<<"$out")" "$expected"
done
# Concurrent adapters must not share the caller's broker storage.
export STUB_EVENT_LOG="$TMP/private.log" STUB_MODE=ok
export CLAUDE_PLUGIN_DATA="$TMP/caller-state" CODEX_COMPANION_APP_SERVER_ENDPOINT="caller-broker"
export STUB_BROKER_BARRIER="$TMP/broker-barrier"
mkdir -p "$CLAUDE_PLUGIN_DATA" "$STUB_BROKER_BARRIER"
printf 'keep' > "$CLAUDE_PLUGIN_DATA/owner"
run "$(req '{}')" >/dev/null &
one=$!
run "$(req '{"op":"auth"}')" >/dev/null &
two=$!
wait "$one"; wait "$two"
check "broker storage is private per invocation" "$(sed -n 's/^private-data //p' "$STUB_EVENT_LOG" | sort -u | wc -l | tr -d ' ')" "2"
check "both callers shut down their own endpoint" "$(grep -c '^broker-owner true$' "$STUB_EVENT_LOG")" 2
check "caller storage survives" "$(cat "$CLAUDE_PLUGIN_DATA/owner")" "keep"
while IFS= read -r dir; do check "private storage removed" "$(test -d "$dir" && echo present || echo gone)" gone; done < <(sed -n 's/^private-data //p' "$STUB_EVENT_LOG")
unset STUB_EVENT_LOG

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
