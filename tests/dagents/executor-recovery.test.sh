#!/usr/bin/env bash
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../plugins/dagents/scripts/run-codex-task.sh"
fixture="$(mktemp -d)"
trap 'rm -rf "$fixture"' EXIT
pass=0 fail=0
check() { if [ "$2" = "$3" ]; then printf 'ok - %s\n' "$1"; pass=$((pass+1)); else printf 'FAIL - %s: got [%s], want [%s]\n' "$1" "$2" "$3"; fail=$((fail+1)); fi; }
git init -q "$fixture/primary"
git -C "$fixture/primary" config user.email fixture@example.com
git -C "$fixture/primary" config user.name Fixture
git -C "$fixture/primary" config core.autocrlf false
printf 'base\n' > "$fixture/primary/base.txt"
git -C "$fixture/primary" add base.txt
git -C "$fixture/primary" commit -qm 'test: seed fixture'
git -C "$fixture/primary" worktree add -qb task "$fixture/work"
printf 'Implement only the approved files.\n' > "$fixture/brief.md"
printf '["base.txt","produced.txt","new file.txt"]\n' > "$fixture/scope.json"

# The runner marks this session's Codex gate file off on a quota error. A fixed
# session id and a temporary directory keep the machine's real file out of it.
export DAGENTS_CODEX_SESSION_DIR="$fixture/sessions" CLAUDE_CODE_SESSION_ID=executor-recovery-test

# The runner resolves its plugin root through scripts/codex-plugin, which reads
# the profile settings and the policy file. Both are fixtures here, and
# CLAUDE_PROJECT_DIR is cleared because the locator also reads a project's own
# .claude/settings*.json - without this a run under Claude Code reads this
# repository's settings.
STUB_PLUGIN="$HERE/fixtures/stub-codex-plugin"
export CLAUDE_PROJECT_DIR=
export CLAUDE_CONFIG_DIR="$fixture/config"
mkdir -p "$CLAUDE_CONFIG_DIR/plugins"
printf '{"enabledPlugins":{"codex@openai-codex":true}}\n' > "$CLAUDE_CONFIG_DIR/settings.json"
jq -nc --arg p "$STUB_PLUGIN" \
  '{version:2, plugins:{"codex@openai-codex":[{scope:"user", installPath:$p, version:"1.0.3"}]}}' \
  > "$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json"
export DAGENTS_CODEX_POLICY="$fixture/policy.json"
jq -nc '{plugin:"codex@openai-codex", min_version:"1.0.3", max_major:1,
         trust:{calibration:"pending", smoke:"pending"}}' > "$DAGENTS_CODEX_POLICY"

export STUB_MODE=ok STUB_EVENT_LOG="$fixture/events.log"
final_message() { printf '{"status":"%s","summary":"fixture","commit_subject":"feat(test): produce file","questions":[],"discovered_issues":["fixture issue"],"assumptions":[]}' "${1:-DONE}"; }
export STUB_FINAL_MESSAGE="$(final_message DONE)" STUB_WRITE_PATH=produced.txt STUB_WRITE_CONTENT=produced
launches() { grep -c '^runAppServerTurn' "$STUB_EVENT_LOG" 2>/dev/null || echo 0; }

# A stub session gate. Every case sees an open lane unless it sets GATE_STUB_LINE.
cat > "$fixture/gate-stub" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "${GATE_STUB_LINE:-codex-gate usable=true reason=ok review=true lane=true resets_at=- source=cache}"
STUB
export CODEX_TASK_GATE="$fixture/gate-stub"

run() { bash "$SCRIPT" --cwd "$fixture/work" --task-id task-one --write-set "$fixture/scope.json" \
  --brief "$fixture/brief.md" --report "$fixture/report.md" --model gpt-6.2-sol --effort medium "$@" > "$fixture/out" 2> "$fixture/err"; }
GATE_STUB_LINE='codex-gate usable=false reason=quota review=false lane=false resets_at=- source=cache' run
check 'a closed lane is refused' "$?" 2
check 'a closed lane never launches model' "$(launches)" 0
check 'a closed lane names the gate reason' "$(grep -c 'codex lane is off for this session (quota)' "$fixture/err")" 1
GATE_STUB_LINE='codex-gate usable=true reason=ok review=true lane=false resets_at=- source=cache' run
check 'a usable Codex with the lane surface closed is refused' "$?" 2
printf 'unrelated\n' > "$fixture/work/unrelated.txt"
before="$(git -C "$fixture/work" rev-parse HEAD)"
run
check 'dirty initial task rejected' "$?" 2
check 'dirty initial task never launches model' "$(launches)" 0
check 'dirty initial task preserves HEAD' "$(git -C "$fixture/work" rev-parse HEAD)" "$before"
rm -f "$fixture/work/unrelated.txt"
run
check 'clean linked task succeeds' "$?" 0
check 'success commits produced file' "$(git -C "$fixture/work" show HEAD:produced.txt 2>/dev/null)" produced
check 'report lists discovered issues' \
  "$(grep -A2 '^## Discovered issues (not fixed)$' "$fixture/report.md" | tail -1 | tr -d '\r')" '- fixture issue'
check 'report says None for empty assumptions' \
  "$(grep -A2 '^## Assumptions made$' "$fixture/report.md" | tail -1 | tr -d '\r')" 'None'
gitdir="$(git -C "$fixture/work" rev-parse --absolute-git-dir)"
task_key="$(printf task-one | git -C "$fixture/work" hash-object --stdin)"
state="$gitdir/dagents/tasks/$task_key/state.json"
check 'success persists complete state' "$(jq -r .phase "$state" 2>/dev/null)" complete
check 'success persists thread' "$(jq -r .thread "$state" 2>/dev/null)" stub-thread
STUB_WRITE_CONTENT=review-fix run --resume stub-thread --review-round 1 --report "$fixture/fix-report.md"
check 'review fix resumes after successful commit' "$?" 0
check 'review fix commits changed bytes' "$(git -C "$fixture/work" show HEAD:produced.txt 2>/dev/null)" review-fix
check 'changed report retains task attempts' "$(jq '.attempts | length' "$state" 2>/dev/null)" 2
check 'review round is recorded explicitly' "$(jq .review_rounds "$state")" 1
run --resume wrong-thread
check 'thread mismatch rejected' "$?" 2
STUB_WRITE_PATH= run --resume stub-thread
check 'no-change success remains resumable' "$?" 0
check 'transport or clarification resume preserves review count' "$(jq .review_rounds "$state")" 1
STUB_FINAL_MESSAGE="$(final_message BLOCKED)" STUB_WRITE_CONTENT=partial run --resume stub-thread
check 'executed incomplete task returns one' "$?" 1
check 'partial run persists pending state' "$(jq -r .phase "$state" 2>/dev/null)" pending
STUB_WRITE_CONTENT=retried run
check 'fresh retry accepts exact pending state' "$?" 0
printf '#!/usr/bin/env bash\nexit 1\n' > "$fixture/primary/.git/hooks/pre-commit"
chmod +x "$fixture/primary/.git/hooks/pre-commit"
STUB_WRITE_CONTENT=commit-recovery run
check 'commit hook failure exits two' "$?" 2
check 'commit failure persists blocked state' "$(jq -r .phase "$state" 2>/dev/null)" blocked
rm -f "$fixture/primary/.git/hooks/pre-commit"
launches="$(launches)"
bash "$SCRIPT" --cwd "$fixture/work" --task-id task-one --recover-commit > "$fixture/out" 2> "$fixture/err"
check 'commit recovery succeeds without model' "$?" 0
check 'commit recovery does not launch a child' "$(launches)" "$launches"
check 'recovered commit contains expected bytes' "$(git -C "$fixture/work" show HEAD:produced.txt 2>/dev/null)" commit-recovery
STUB_WRITE_PATH=outside.txt run
check 'out-of-scope output blocks committing' "$?" 2
check 'out-of-scope output preserved' "$(cat "$fixture/work/outside.txt" 2>/dev/null)" produced
check 'out-of-scope output is not committed' "$(git -C "$fixture/work" ls-tree --name-only HEAD outside.txt)" ''

git -C "$fixture/primary" worktree add -qb timeout-case "$fixture/timeout"
STUB_MODE=hang run --cwd "$fixture/timeout" --timeout 1
check 'timeout returns executed non-DONE' "$?" 1
check "timeout interrupts the turn" "$(grep -c '^interruptAppServerTurn stub-thread stub-turn' "$STUB_EVENT_LOG")" 1
check 'an interrupted timeout leaves pending work' "$(jq -r .phase "$(git -C "$fixture/timeout" rev-parse --absolute-git-dir)/dagents/tasks/$(printf task-one | git hash-object --stdin)/state.json")" pending

# A broker the run did not start is never reaped, so a refused interrupt leaves
# nothing proving the turn stopped.
git -C "$fixture/primary" worktree add -qb unstopped-case "$fixture/unstopped"
STUB_MODE=hang STUB_PRE_EXISTING=1 STUB_INTERRUPT_FAILS=1 run --cwd "$fixture/unstopped" --timeout 1
check 'an unconfirmed stop returns executed non-DONE' "$?" 1
check 'an unconfirmed stop blocks the task' \
  "$(jq -r .phase "$(git -C "$fixture/unstopped" rev-parse --absolute-git-dir)/dagents/tasks/$(printf task-one | git hash-object --stdin)/state.json")" blocked
check 'an unconfirmed stop is flagged on the status line' "$(grep -c 'note=writer-unconfirmed' "$fixture/out")" 1
check 'an unconfirmed stop never claims codex was stopped' "$(grep -cE 'was (stopped|killed)' "$fixture/report.md")" 0
run --cwd "$fixture/unstopped"
check 'a blocked unconfirmed task cannot relaunch' "$?" 2

# A transport error on a broker the run did not start may follow a turn that
# is still writing, so it blocks the task exactly as an unconfirmed stop does.
git -C "$fixture/primary" worktree add -qb transport-case "$fixture/transport"
STUB_MODE=throw STUB_PRE_EXISTING=1 run --cwd "$fixture/transport"
check 'an unreaped transport error returns executed non-DONE' "$?" 1
check 'an unreaped transport error blocks the task' \
  "$(jq -r .phase "$(git -C "$fixture/transport" rev-parse --absolute-git-dir)/dagents/tasks/$(printf task-one | git hash-object --stdin)/state.json")" blocked
check 'an unreaped transport error is flagged on the status line' "$(grep -c 'note=writer-unconfirmed' "$fixture/out")" 1
check 'an unreaped transport error is not reported as a timeout' "$(grep -c 'note=timed-out' "$fixture/out")" 0

# A stop signal can reach the adapter after a writer was dispatched.
git -C "$fixture/primary" worktree add -qb signal-case "$fixture/signal"
STUB_MODE=signal STUB_NO_BROKER=1 STUB_INTERRUPT_FAILS=1 run --cwd "$fixture/signal"
check 'signal without stop evidence is flagged' "$(grep -c 'note=writer-unconfirmed' "$fixture/out")" 1
check 'signal without stop evidence blocks retries' \
  "$(jq -r .phase "$(git -C "$fixture/signal" rev-parse --absolute-git-dir)/dagents/tasks/$task_key/state.json")" blocked

# The official library can infer completion from a final_answer item, and its
# interrupt response acknowledges a request before the turn finishes.
node -e 'require("node:fs").writeFileSync(process.argv[1], String(process.pid)); setTimeout(() => {}, 60000)' "$fixture/active-writer.pid" &
writer_job=$!
for _ in $(seq 1 100); do [ -s "$fixture/active-writer.pid" ] && break; sleep 0.05; done
writer_pid=$(cat "$fixture/active-writer.pid")
for scenario in inferred ack direct-fallback immediate; do
  repo="$fixture/$scenario"
  git -C "$fixture/primary" worktree add -qb "$scenario" "$repo"
  case $scenario in
    inferred) STUB_SURVIVOR_PID=$writer_pid STUB_MODE=inferred STUB_PRE_EXISTING=1 run --cwd "$repo"; rc=$? ;;
    ack) STUB_SURVIVOR_PID=$writer_pid STUB_MODE=hang STUB_ACK_ONLY=1 STUB_PRE_EXISTING=1 run --cwd "$repo" --timeout 1; rc=$? ;;
    direct-fallback) STUB_MODE=direct-fallback run --cwd "$repo"; rc=$? ;;
    immediate) STUB_MODE=immediate STUB_NO_BROKER=1 run --cwd "$repo"; rc=$? ;;
  esac
  scenario_state="$(git -C "$repo" rev-parse --absolute-git-dir)/dagents/tasks/$task_key/state.json"
  if [ "$scenario" = immediate ]; then
    check "a terminal start response on direct transport can commit" "$rc:$(jq -r .phase "$scenario_state")" "0:complete"
  else
    check "$scenario without terminal evidence blocks another writer" "$rc:$(jq -r .phase "$scenario_state")" "1:blocked"
    check "$scenario has a surviving process at the retry boundary" "$(kill -0 "$writer_job" 2>/dev/null && echo alive)" alive
    if [ "$scenario" = direct-fallback ]; then
      check "the separate private broker was reaped" "$(jq -r .reaped "$scenario_state")" true
    fi
    check "$scenario keeps HEAD unchanged" "$(git -C "$repo" rev-parse HEAD)" "$before"
  fi
done
kill -TERM "$writer_job" 2>/dev/null || true
wait "$writer_job" 2>/dev/null || true

# A terminal turn can leave edits and a truncated or invalid report. Retry
# the same attempt on its pending snapshot; only the final valid report commits.
git -C "$fixture/primary" worktree add -qb report-case "$fixture/invalid-report"
report_state="$(git -C "$fixture/invalid-report" rev-parse --absolute-git-dir)/dagents/tasks/$task_key/state.json"
valid=$(final_message DONE)
for mutation in '{status,commit_subject}' '.summary=42' '.assumptions=[3]' '.unexpected=true' '.status="OK"' '.,.'; do
  invalid=$(jq -c "$mutation" <<<"$valid")
  STUB_FINAL_MESSAGE="$invalid" run --cwd "$fixture/invalid-report"
  check "report $mutation blocks DONE" "$?" 1
  check "report $mutation leaves edits unstaged" "$(git -C "$fixture/invalid-report" status --porcelain)" '?? produced.txt'
  check "report $mutation remains recoverable" "$(jq -r .phase "$report_state")" pending
  check "report $mutation explains the schema failure" "$(grep -ci 'report schema' "$fixture/report.md")" 1
done
run --cwd "$fixture/invalid-report"
check 'valid report commits the recovered work' "$?:$(git -C "$fixture/invalid-report" show HEAD:produced.txt)" 0:produced

# A client that dies without printing a result proves nothing about the turn,
# so it blocks the task exactly as an unconfirmed stop does.
git -C "$fixture/primary" worktree add -qb died-case "$fixture/died"
STUB_MODE=die run --cwd "$fixture/died"
check 'a client that printed no result returns executed non-DONE' "$?" 1
check 'a client that printed no result blocks the task' \
  "$(jq -r .phase "$(git -C "$fixture/died" rev-parse --absolute-git-dir)/dagents/tasks/$(printf task-one | git hash-object --stdin)/state.json")" blocked
check 'a client that printed no result is flagged on the status line' "$(grep -c 'note=writer-unconfirmed' "$fixture/out")" 1
check 'a client that printed no result says so in the report' "$(grep -c 'codex client returned no result' "$fixture/report.md")" 1
run --cwd "$fixture/died"
check 'a task whose client printed no result cannot relaunch' "$?" 2

# A plugin that fails to load never sent a turn, so nothing can still be writing.
git -C "$fixture/primary" worktree add -qb load-fail-case "$fixture/load-fail"
STUB_LOAD_FAILS=1 STUB_PRE_EXISTING=1 run --cwd "$fixture/load-fail"
check 'a plugin load failure returns executed non-DONE' "$?" 1
check 'a plugin load failure does not block the task' \
  "$(jq -r .phase "$(git -C "$fixture/load-fail" rev-parse --absolute-git-dir)/dagents/tasks/$(printf task-one | git hash-object --stdin)/state.json")" pending
check 'a plugin load failure is not flagged as an unconfirmed stop' "$(grep -c 'note=writer-unconfirmed' "$fixture/out")" 0

git -C "$fixture/primary" worktree add -qb handback-case "$fixture/handback"
STUB_FINAL_MESSAGE="$(final_message BLOCKED)" run --cwd "$fixture/handback"
check 'handback fixture has pending work' "$?" 1
check 'a failure without error text names the client result' "$(grep -c '^The Codex client returned no reason and no error text' "$fixture/report.md")" 1
bash "$SCRIPT" --cwd "$fixture/handback" --task-id task-one --handback > "$fixture/out" 2> "$fixture/err"
check 'handback transfers stopped pending task' "$?" 0
run --cwd "$fixture/handback"
check 'handed-back task cannot resume' "$?" 2
bash "$SCRIPT" --cwd "$fixture/handback" --task-id task-one --release > "$fixture/out" 2> "$fixture/err"
check 'handed-back task with uncommitted work keeps ownership' "$?" 2
# The Claude implementer finishes the handed-back task with its own commit,
# which moves HEAD past every snapshot the record holds.
printf 'claude finished\n' > "$fixture/handback/produced.txt"
git -C "$fixture/handback" add produced.txt
git -C "$fixture/handback" commit -qm 'feat(test): finish handed-back task'
bash "$SCRIPT" --cwd "$fixture/handback" --task-id task-one --release > "$fixture/out" 2> "$fixture/err"
check 'finished handed-back task releases ownership' "$?" 0
run --cwd "$fixture/handback" --task-id task-two
check 'released handed-back worktree accepts a new task' "$?" 0

git -C "$fixture/primary" worktree add -qb release-case "$fixture/release"
STUB_WRITE_PATH= run --cwd "$fixture/release"
check 'clean no-change task succeeds' "$?" 0
bash "$SCRIPT" --cwd "$fixture/release" --task-id task-one --release > "$fixture/out" 2> "$fixture/err"
check 'completed review can release ownership' "$?" 0
run --cwd "$fixture/release" --task-id task-two
check 'released worktree accepts a new task' "$?" 0

git -C "$fixture/primary" worktree add -qb staged-case "$fixture/staged"
printf 'unrelated staged change\n' > "$fixture/staged/base.txt"
git -C "$fixture/staged" add base.txt
run --cwd "$fixture/staged"
check 'initial staged changes are rejected' "$?" 2
git -C "$fixture/staged" reset -q HEAD -- base.txt
run --cwd "$fixture/staged"
check 'initial unstaged changes are rejected' "$?" 2

# A run that never reaches Codex must keep the recorded thread, so the task
# stays resumable; and a quota error turns Codex off for the session.
git -C "$fixture/primary" worktree add -qb thread-case "$fixture/thread"
run --cwd "$fixture/thread"
thread_state="$(git -C "$fixture/thread" rev-parse --absolute-git-dir)/dagents/tasks/$task_key/state.json"
STUB_LOAD_FAILS=1 run --cwd "$fixture/thread"
check 'a pre-dispatch failure keeps the recorded thread' "$(jq -r .thread "$thread_state")" stub-thread
STUB_WRITE_CONTENT=after-throw run --cwd "$fixture/thread" --resume stub-thread
check 'the task resumes after a pre-dispatch failure' "$?" 0
mkdir -p "$DAGENTS_CODEX_SESSION_DIR"
printf '{"session_id":"executor-recovery-test","usable":true,"review":true,"lane":true,"reason":"ok","plugin_version":"1.0.3"}\n' > "$DAGENTS_CODEX_SESSION_DIR/executor-recovery-test.json"
STUB_MODE=quota run --cwd "$fixture/thread" --resume stub-thread
check 'a quota error is not DONE' "$?" 1
check 'a quota error turns Codex off for the session' \
  "$(jq -r '[.usable, .lane, .reason] | map(tostring) | join("/")' "$DAGENTS_CODEX_SESSION_DIR/executor-recovery-test.json" | tr -d '\r')" "false/false/quota"

# A resumed attempt that reaches DONE must commit every change since the last
# commit, including files an earlier incomplete attempt left uncommitted.
git -C "$fixture/primary" worktree add -qb carry-case "$fixture/carry"
STUB_FINAL_MESSAGE="$(final_message BLOCKED)" run --cwd "$fixture/carry"
check 'carry fixture leaves pending work' "$?" 1
STUB_WRITE_PATH='new file.txt' run --cwd "$fixture/carry" --resume stub-thread
check 'resumed DONE touching other files succeeds' "$?" 0
check 'resumed DONE commits the earlier attempt file' "$(git -C "$fixture/carry" show HEAD:produced.txt 2>/dev/null)" produced
check 'resumed DONE commits its own file' "$(git -C "$fixture/carry" show 'HEAD:new file.txt' 2>/dev/null)" produced
check 'resumed DONE leaves a clean worktree' "$(git -C "$fixture/carry" status --porcelain)" ''
git -C "$fixture/primary" worktree add -qb carry-empty "$fixture/carry-empty"
STUB_FINAL_MESSAGE="$(final_message BLOCKED)" run --cwd "$fixture/carry-empty"
STUB_WRITE_PATH= run --cwd "$fixture/carry-empty" --resume stub-thread
check 'resumed DONE with no new writes succeeds' "$?" 0
check 'resumed DONE with no new writes commits carried work' "$(git -C "$fixture/carry-empty" show HEAD:produced.txt 2>/dev/null)" produced

git -C "$fixture/primary" worktree add -qb paths-case "$fixture/paths"
STUB_WRITE_PATH='new file.txt' STUB_DELETE_PATH=base.txt run --cwd "$fixture/paths"
check 'deletion and path with spaces commit' "$?" 0
check 'deletion is present in commit' "$(git -C "$fixture/paths" ls-tree --name-only HEAD base.txt)" ''
check 'space-containing path has intended bytes' "$(git -C "$fixture/paths" show 'HEAD:new file.txt')" produced
path_gitdir="$(git -C "$fixture/paths" rev-parse --absolute-git-dir)"
path_state="$path_gitdir/dagents/tasks/$task_key/state.json"
jq --slurpfile staged "$(dirname "$path_state")/staged-snapshot.json" \
  '.phase="committing" | .expected_head=.candidate.parent | .pending=$staged[0]' "$path_state" > "$fixture/crash-state.json"
cp "$fixture/crash-state.json" "$path_state"
launches="$(launches)"
bash "$SCRIPT" --cwd "$fixture/paths" --task-id task-one --recover-commit > "$fixture/out" 2> "$fixture/err"
check 'crash after commit adopts exact candidate' "$?" 0
check 'adoption never launches Codex again' "$(launches)" "$launches"

git -C "$fixture/primary" worktree add -qb recovery-guard "$fixture/recovery-guard"
cat > "$fixture/primary/.git/hooks/pre-commit" <<'HOOK'
#!/usr/bin/env bash
printf 'hook write\n' > unrelated.txt
git add -- unrelated.txt
exit 1
HOOK
chmod +x "$fixture/primary/.git/hooks/pre-commit"
run --cwd "$fixture/recovery-guard"
check 'unexpected hook staging blocks task' "$?" 2
rm -f "$fixture/primary/.git/hooks/pre-commit"
bash "$SCRIPT" --cwd "$fixture/recovery-guard" --task-id task-one --recover-commit > "$fixture/out" 2> "$fixture/err"
check 'recovery refuses unrelated staged content' "$?" 2
check 'recovery preserves unrelated index entry' "$(git -C "$fixture/recovery-guard" show :unrelated.txt)" 'hook write'

# --- consecutive offloads in one worktree -----------------------------------
# tests/executor-recovery.test.sh:112-117 already proves that --release lets a
# released worktree take a new task, so that case is not repeated. What is new
# is the refusal the release prevents, and the instruction that makes the
# release part of the loop rather than a recovery step somebody remembers.
git -C "$fixture/primary" worktree add -qb consecutive "$fixture/consecutive"

# produced.txt, not a fresh name: run() passes the suite's shared --write-set,
# which holds only base.txt, produced.txt and "new file.txt", so any other path
# is refused as out of scope (lines 93-96) before ownership is ever reached.
STUB_WRITE_PATH=produced.txt run --cwd "$fixture/consecutive" --task-id offload-one
check 'first offloaded task succeeds' "$?" 0

STUB_WRITE_PATH=produced.txt run --cwd "$fixture/consecutive" --task-id offload-two; rc=$?
# The exit status alone would go green for any refusal at all; the reason is
# pinned with it so only the owner.json check at task-state.sh:125-127 counts.
check 'a second task without a release is refused for ownership' \
  "$([ "$rc" -ne 0 ] && grep -qF 'reserved by another task' "$fixture/err" && echo refused || echo allowed)" refused

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
