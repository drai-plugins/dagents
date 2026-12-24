#!/usr/bin/env bash
# The ui-ux hooks: after an edit to a UI file, PostToolUse returns ui-lint's
# findings and names dagents:ui-ux once per session; at a stop, a turn that
# leaves UI changes without a passing proof is held once.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/hook-run.sh"
HOOKS="$HERE/../../plugins/dagents/hooks/hooks.json"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
export WORKFLOW_GUARD_CLAUDE_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_MANAGED_DIR="$TMP/workflow-guard" WORKFLOW_GUARD_PROJECT_DIR="$TMP/workflow-guard"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"; mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION DAGENTS_BUDGET CLAUDE_PROJECT_DIR

REPO="$TMP/repo"
git init -q "$REPO"
cd "$REPO" || exit 1
git config user.email t@example.com && git config user.name t
mkdir -p src
printf 'export const App = () => <main>Hi</main>;\n' > src/App.tsx
printf '# readme\n' > README.md
git add . && git commit -q -m base

# A hook gets native paths from Claude Code: on Windows, cygpath -m's spelling.
nat() { if [ -n "$1" ] && command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }
REPO_N=$(nat "$REPO")
edit() { # edit <session> <file> [transcript]
  jq -n --arg sid "$1" --arg cwd "$REPO_N" --arg f "$(nat "$2")" --arg tp "$(nat "${3:-}")" \
    '{hook_event_name:"PostToolUse",session_id:$sid,cwd:$cwd,transcript_path:$tp,tool_name:"Edit",tool_input:{file_path:$f}}' | run_hook edit
}
ctx() { jq -r '.hookSpecificOutput.additionalContext // empty' <<<"$1" 2>/dev/null; }

# --- PostToolUse ---
check "edit: a non-UI file prints nothing" "$(edit e-1 "$REPO/README.md")" ""
out=$(edit e-1 "$REPO/src/App.tsx")
check "edit: the first UI edit names the skill" "$(ctx "$out" | grep -c 'Load dagents:ui-ux')" "1"
check "edit: the event name" "$(jq -r .hookSpecificOutput.hookEventName <<<"$out")" "PostToolUse"
check "edit: never a decision" "$(jq -r '.decision // "none"' <<<"$out")" "none"
check "edit: a clean UI file after the reminder prints nothing" "$(edit e-1 "$REPO/src/App.tsx")" ""
printf '<img src="a.png">\n' > src/Bad.tsx
out=$(edit e-1 "$REPO/src/Bad.tsx")
check "edit: lint findings name the rule and line" "$(ctx "$out" | grep -c 'src/Bad.tsx:1: img-alt')" "1"
check "edit: no second reminder" "$(ctx "$out" | grep -c 'Load dagents:ui-ux')" "0"
TR="$TMP/skill.jsonl"
jq -nc '{type:"assistant",message:{content:[{type:"tool_use",name:"Skill",input:{skill:"dagents:ui-ux"}}]}}' > "$TR"
check "edit: a session that loaded the skill gets no reminder" "$(edit e-2 "$REPO/src/App.tsx" "$TR")" ""
LONG="$TMP/long-command.jsonl"
awk 'BEGIN { for (i = 0; i < 3000; i++) print "an expanded command line that makes the message long" }' \
  | jq -Rsc '{type:"user",message:{content:("<command-name>/dagents:ui-ux</command-name>\n" + .)}}' > "$LONG"
check "edit: a typed command past 64 KiB counts as the skill run" "$(edit e-6 "$REPO/src/App.tsx" "$LONG")" ""
check "edit: a relative path resolves against cwd" "$(ctx "$(edit e-3 src/Bad.tsx)" | grep -c 'img-alt')" "1"
check "edit: malformed stdin exits 0 silently" "$(printf 'nope' | run_hook edit; echo "exit $?")" "exit 0"
FAST="$TMP/fast.jsonl"
jq -nc '{type:"assistant",message:{content:[{type:"text",text:"Process: fast — a one-line tweak"}]}}' > "$FAST"
check "edit: fast mode prints neither findings nor the reminder" "$(edit e-4 "$REPO/src/Bad.tsx" "$FAST")" ""
check "edit: fast mode leaves the session's reminder for later" "$(ctx "$(edit e-4 "$REPO/src/Bad.tsx")" | grep -c 'Load dagents:ui-ux')" "1"
# Replaces a jq shim that failed jq -n, a bash detail: the node hook prints
# its JSON itself, so its failure point is the seam before the output.
first=$(DAGENTS_FAIL_AT=edit-before-output edit e-7 "$REPO/src/App.tsx" 2>"$TMP/e7.err"; echo "exit $?")
check "edit: a hook that dies before its output exits 1 with nothing on stdout" "$first" "exit 1"
check "edit: its internal error line" "$(grep -c "^dagents hook edit .*: internal error:" "$TMP/e7.err")" "1"
check "edit: a hook that dies before its output keeps the reminder for the next edit" \
  "$(ctx "$(edit e-7 "$REPO/src/App.tsx")" | grep -c 'Load dagents:ui-ux')" "1"
TRACE="$TMP/edit.trace"; : > "$TRACE"
DAGENTS_TRACE_FOR_TEST=$(nat "$TRACE") edit e-8 "$REPO/README.md" >/dev/null
check "edit: a non-UI edit decides without reading the transcript" "$(tr -d '\r' < "$TRACE" | paste -sd, -)" "edit:not-ui"
check "edit: a lint engine failure says the findings are unknown" \
  "$(ctx "$(DAGENTS_FAIL_AT=ui-lint-engine edit e-1 "$REPO/src/Bad.tsx")")" "dagents ui-lint could not run on src/Bad.tsx; its findings are unknown, so lint it by hand."
rm src/Bad.tsx

# --- hooks.json wiring ---
check "hooks.json registers the edit hook's matcher" "$(jq -r '.hooks.PostToolUse[0].matcher' "$HOOKS")" "Edit|Write"
check "hooks.json runs hook edit" "$(jq -r '.hooks.PostToolUse[0].hooks[0].command' "$HOOKS")" 'command -v node >/dev/null 2>&1 || exit 0; DAGENTS_WRAPPER_PID=$$ exec node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/core/entry.mjs" hook edit'
check "hooks.json: the edit hook is synchronous, bash, 30 s" \
  "$(jq -r '.hooks.PostToolUse[0].hooks[0] | [.async, .shell, .timeout] | map(tostring) | join(",")' "$HOOKS")" "false,bash,30"

# --- Stop ---
START="$HERE/../../plugins/dagents/scripts/turn-start.sh"
AR="$HERE/../../plugins/dagents/scripts/auto-run"
prompt() { # prompt <session>
  jq -n --arg sid "$1" --arg cwd "$REPO" '{hook_event_name:"UserPromptSubmit",session_id:$sid,cwd:$cwd,prompt:"go"}' | bash "$START"
}
# The UI check alone: the stop's turn-end check is turn-end.test.sh's.
ui_stop() { DAGENTS_STOP_ONLY_FOR_TEST=ui hook_stop; }
stop() { # stop <session> <last message> [stop_hook_active] [transcript]
  jq -n --arg sid "$1" --arg cwd "$REPO" --arg msg "$2" --argjson active "${3:-false}" --arg tp "${4:-}" \
    '{hook_event_name:"Stop",session_id:$sid,cwd:$cwd,transcript_path:$tp,stop_hook_active:$active,last_assistant_message:$msg}' | ui_stop
}
decision() { jq -r '.decision // "none"' <<<"${1:-{\}}" 2>/dev/null || echo none; }

prompt s-1
printf '// change\n' >> src/App.tsx
git commit -q -am 'ui change'
check "stop: no profile and no skill run: passes" "$(stop s-1 'Done.')" ""

mkdir -p docs/dagents/ui-ux
printf '# UI profile\n\n**Platform:** web\n' > docs/dagents/ui-ux/profile.md
prompt s-2
printf '// change 2\n' >> src/App.tsx
git commit -q -am 'ui change 2'
out=$(stop s-2 'Done.')
check "stop: a committed UI change without proof is held" "$(decision "$out")" "block"
check "stop: the reason names the changed file" "$(jq -r .reason <<<"$out" | grep -c 'src/App.tsx')" "1"
check "stop: the reason names the pending line" "$(jq -r .reason <<<"$out" | grep -c 'UI proof: pending')" "1"
check "stop: tells the user what happens next" "$(jq -r .systemMessage <<<"$out")" "dagents: Claude is proving the UI changes before it stops; nothing is needed from you."
check "stop: the reason opens with the action and ends with the failure" "$(jq -r .reason <<<"$out" | grep -cE '^Run the dagents:ui-ux Prove phase.*Failure: .*src/App.tsx')" "1"
CRJQ="$TMP/crjq"; mkdir -p "$CRJQ"
cat > "$CRJQ/jq" <<CRJQ_EOF
#!/usr/bin/env bash
"$(command -v jq)" "\$@" | sed 's/\$/\r/'
exit "\${PIPESTATUS[0]}"
CRJQ_EOF
chmod +x "$CRJQ/jq"
PATH="$CRJQ:$PATH" prompt s-cr9
printf '// change cr\n' >> src/App.tsx
out=$(PATH="$CRJQ:$PATH" stop s-cr9 'Done.')
check "a jq that ends lines with CR: a UI change without proof is held" "$(decision "$(tr -d '\r' <<<"$out")")" "block"
git checkout -q src/App.tsx
prompt s-crlf
sed 's/$/\r/' "$HOME/.claude/dagents/sessions/turns/s-crlf.refs" > "$TMP/crlf.refs" && mv "$TMP/crlf.refs" "$HOME/.claude/dagents/sessions/turns/s-crlf.refs"
printf '// change crlf\n' >> src/App.tsx
check "stop: a refs stamp with CRLF lines still finds the base" "$(decision "$(stop s-crlf 'Done.')")" "block"
git checkout -q src/App.tsx
check "stop: the retry passes" "$(stop s-2 'Done.' true)" ""
check "stop: the pending line passes" "$(stop s-2 $'Done.\n\nUI proof: pending — no browser on this host')" ""
check "stop: a hyphen, backticks and trailing blank lines pass" "$(stop s-2 $'Done.\n`UI proof: pending - no browser`\n\n')" ""
check "stop: the pending line not at the end is held" \
  "$(decision "$(stop s-2 $'The hook asks for UI proof: pending — <why>.\n\nDone.')")" "block"
check "stop: the pending line with no reason is held" "$(decision "$(stop s-2 $'Done.\n\nUI proof: pending')")" "block"
check "stop: the pending line with an empty reason is held" "$(decision "$(stop s-2 $'Done.\n\nUI proof: pending —  ')")" "block"
prompt s-3
check "stop: a turn that changed no UI file passes" "$(stop s-3 'Done.')" ""
prompt s-8
printf '// change 8\n' >> src/App.tsx
check "stop: fast mode passes a UI change without proof" "$(stop s-8 'Done.' false "$FAST")" ""
FULL="$TMP/full.jsonl"
cp "$FAST" "$FULL"
jq -nc '{type:"assistant",message:{content:[{type:"text",text:"Process: bounded, inline — no trigger"}]}}' >> "$FULL"
check "stop: a later full-flow Process line holds again" "$(decision "$(stop s-8 'Done.' false "$FULL")")" "block"
git checkout -q -- src/App.tsx

mv docs/dagents/ui-ux/profile.md "$TMP/profile.md"
prompt s-4
printf '// change 3\n' >> src/App.tsx
check "stop: no profile but the skill ran: held" "$(decision "$(stop s-4 'Done.' false "$TR")")" "block"
check "stop: no profile and no skill: passes" "$(stop s-4 'Done.')" ""
mv "$TMP/profile.md" docs/dagents/ui-ux/profile.md

mkdir -p "$HOME/.claude/dagents/sessions/cockpit"
date +%s > "$HOME/.claude/dagents/sessions/cockpit/s-5"
(cd "$REPO" && bash "$AR" --session s-5 start --spec docs/s.md --register docs/r.md >/dev/null 2>&1)
prompt s-5
check "stop: an auto run bound to the session: passes" "$(stop s-5 'Done.')" ""
check "stop: another session in the checkout is still held" "$(decision "$(stop s-2 'Done.')")" "block"
check "stop: no stamp for the session: passes" "$(stop s-unknown 'Done.')" ""

UP="$HERE/../../plugins/dagents/scripts/ui-proof"
prompt s-7
printf '// change 7\n' >> src/App.tsx
git commit -q -am 'ui change 7'
refs="$HOME/.claude/dagents/sessions/turns/s-7.refs"
sed 's/^[0-9a-f]\{40\}/0000000000000000000000000000000000000000/' "$refs" > "$refs.tmp" && mv "$refs.tmp" "$refs"
out=$(stop s-7 'Done.')
check "stop: a check that cannot run holds instead of passing" "$(decision "$out")" "block"
check "stop: the hold carries the check's own error" "$(jq -r .reason <<<"$out" | grep -c 'bad --base')" "1"

prompt s-9
for i in $(seq 1 120); do printf '// page\n' > "src/LongGeneratedPageName$i.tsx"; done
git add src && git commit -q -m 'many UI files'
out=$(stop s-9 'Done.')
check "stop: many changed files: held" "$(decision "$out")" "block"
check "stop: many changed files: the reason stays short" "$(r=$(jq -r .reason <<<"$out"); [ "${#r}" -lt 1000 ] && echo short || echo "long: ${#r}")" "short"

prompt s-6
printf '// change 6\n' >> src/App.tsx
git commit -q -am 'ui change 6'
PR=docs/dagents/ui-ux/proofs
mkdir -p "$PR" .dagents/ui-ux/t
printf '*\n' > .dagents/.gitignore
printf 'png' > .dagents/ui-ux/t/a.png
printf '# UI proof: t\n\n**Contract:** touch\n**Platform:** web\n**Evidence:** local\n\n## Delta\n\n**UI/UX depth:** touch — a fix\n\n- **UX-1** — the fix\n\n## Results\n\n| ID | Verdict | Evidence | Note |\n|---|---|---|---|\n| UX-1 | pass | .dagents/ui-ux/t/a.png | |\n' > "$PR/t.md"
bash "$UP" stamp "$PR/t.md" >/dev/null
fp=$(bash "$UP" fingerprint)
printf 'The proof holds.\n\nVerdict: ship %s\n' "$fp" > "$PR/t.judge.md"
printf '\n**Judge:** ship %s — %s/t.judge.md\n' "$fp" "$PR" >> "$PR/t.md"
check "stop: a passing proof releases the hold" "$(stop s-6 'Done.')" ""

check "hooks.json: exactly one Stop hook, synchronous" \
  "$(jq -r '[.hooks[] | .[] | .hooks[]] | map(select(.command | endswith(" hook stop"))) | length' "$HOOKS"):$(jq -r '[.hooks.Stop[0].hooks[] | .async] | map(tostring) | join(",")' "$HOOKS")" "1:false"
check "hooks.json: the Stop hook is bash, 120 s" \
  "$(jq -r '.hooks.Stop[0].hooks[0] | [.shell, .timeout] | map(tostring) | join(",")' "$HOOKS")" "bash,120"
check "hooks.json: hook stop is the first Stop hook" \
  "$(jq -r '.hooks.Stop[0].hooks[0].command' "$HOOKS")" 'command -v node >/dev/null 2>&1 || exit 0; DAGENTS_WRAPPER_PID=$$ exec node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/core/entry.mjs" hook stop'
check "hooks.json: the description names the UI hooks" "$(jq -r .description "$HOOKS" | grep -c 'UI proof')" "1"

# --- the UI check stands down for handoffs and running work ---
sleep 1; prompt u-9
printf '// changed\n' >> src/App.tsx
check "a UI change with no proof: held" "$(decision "$(stop u-9 'Task 2 is done.')")" "block"
# Only the block next-step wrote this turn is a handoff: one typed by hand is not.
check "a hand-typed Next session block does not stand down" "$(decision "$(stop u-9 $'Done.\n\n## Next session\n\n**Next:** x')")" "block"
sleep 1
# The turn record next-step writes for the session, no handoff file.
mkdir -p "$HOME/.claude/dagents/sessions/turns"
printf 'status=Plan p: 1 of 2 tasks complete.\nnext=Resume at Task 2 (Two).\n' > "$HOME/.claude/dagents/sessions/turns/u-9.next"
check "ui_turn_released_on_record: a hand-typed block with another Next is still held" "$(decision "$(stop u-9 $'Done.\n\n## Next session\n\n**Next:** x')")" "block"
check "ui_turn_released_on_record: the block whose Next the record holds stands down" "$(decision "$(stop u-9 $'Done.\n\n## Next session\n\n**Next:** Resume at Task 2 (Two).')")" "none"
rm -f .dagents/handoff/stored.md
BGT="$TMP/ui-bg.jsonl"
jq -nc '{type:"assistant",message:{role:"assistant",content:[{type:"tool_use",id:"toolu_w",name:"Bash",input:{description:"Suite",command:"npm test",run_in_background:true}}]}}' > "$BGT"
jq -nc '{type:"user",message:{role:"user",content:[{type:"tool_result",tool_use_id:"toolu_w",content:"Command running in background with ID: w1. Output is being written to: /tmp/w1.output."}]}}' >> "$BGT"
check "background work stands down" "$(decision "$(stop u-9 'Waiting for the suite.' false "$BGT")")" "none"
LT="$TMP/ui-last.jsonl"
jq -nc '{type:"assistant",message:{role:"assistant",content:[{type:"text",text:"Stopping here.\n\nUI proof: pending — needs the device"}]}}' > "$LT"
out=$(jq -nc --arg tp "$LT" --arg cwd "$REPO" '{session_id:"u-9",cwd:$cwd,transcript_path:$tp,stop_hook_active:false}' | ui_stop)
check "no last_assistant_message: the transcript's pending line releases" "$(decision "$out")" "none"
git checkout -q -- src/App.tsx

# --- fast_mode_on: request and session scope ---
. "$HERE/../../plugins/dagents/scripts/lib/fast-mode.sh"
TURNS="$HOME/.claude/dagents/sessions/turns"; mkdir -p "$TURNS"
said() { jq -nc --arg t "$1" --arg ts "$2" '{type:"assistant",timestamp:$ts,message:{role:"assistant",content:[{type:"text",text:$t}]}}'; }
n=0
while IFS= read -r c; do
  n=$((n + 1)); sid="fm-$n"; tp="$TMP/$sid.jsonl"; : > "$tp"; rm -f "$TURNS/$sid" "$TURNS/$sid.fast"
  while IFS= read -r t; do said "$t" "2020-01-01T00:00:00.000Z" >> "$tp"; done < <(jq -r '.before[]' <<<"$c")
  if [ "$(jq -r '.after == null' <<<"$c")" = false ]; then
    touch -d '2020-01-01T00:01:00Z' "$TURNS/$sid"
    while IFS= read -r t; do said "$t" "2020-01-01T00:02:00.000Z" >> "$tp"; done < <(jq -r '.after[]' <<<"$c")
  fi
  if fast_mode_on "$tp"; then got=true; else got=false; fi
  check "fast mode: $(jq -r .name <<<"$c")" "$got" "$(jq -r .on <<<"$c")"
done < <(jq -c '.[]' < "$HERE/cockpit/fixtures/fast-mode/cases.json")

# The verdict for the part before the stamp is read once per turn.
sid=fm-cache; tp="$TMP/$sid.jsonl"
said 'Process: fast (session) — spikes' 2020-01-01T00:00:00.000Z > "$tp"
touch -d '2020-01-01T00:01:00Z' "$TURNS/$sid"
fast_mode_on "$tp"
said 'Process: bounded — no trigger' 2020-01-01T00:00:00.000Z > "$tp.new" && mv "$tp.new" "$tp"
fast_mode_on "$tp"; rc=$?
check "fast mode: the pre-stamp verdict is cached for the turn" "$rc:$(cat "$TURNS/$sid.fast")" "0:on"

# The scan reads from the end and stops at the deciding line (ruling R9): jq,
# wrapped to log the bytes each call reads, never sees the 64 MiB head that a
# forward pass must read.
sid=fm-big; tp="$TMP/$sid.jsonl"; rm -f "$TURNS/$sid" "$TURNS/$sid.fast"
JQW="$TMP/jq-wrap"; mkdir -p "$JQW"
export JQ_BYTES="$TMP/jq-bytes" REAL_JQ; REAL_JQ=$(command -v jq); : > "$JQ_BYTES"
cat > "$JQW/jq" <<'W'
#!/usr/bin/env bash
n=0
for a in "$@"; do [ -f "$a" ] && n=$((n + $(wc -c < "$a"))); done
t=$(mktemp); cat > "$t"; n=$((n + $(wc -c < "$t")))
printf '%s\n' "$n" >> "$JQ_BYTES"
"$REAL_JQ" "$@" < "$t"; rc=$?; rm -f "$t"; exit $rc
W
chmod +x "$JQW/jq"
if command -v truncate >/dev/null 2>&1 && truncate -s 64M "$tp" 2>/dev/null; then
  printf '\n' >> "$tp"
  said 'Process: fast (session) — spikes' 2020-01-01T00:00:00.000Z >> "$tp"
  touch -d '2020-01-01T00:01:00Z' "$TURNS/$sid"
  said 'ok' 2020-01-01T00:02:00.000Z >> "$tp"
  PATH="$JQW:$PATH" timeout 120 bash -c '. "$1"; fast_mode_on "$2"' fm "$HERE/../../plugins/dagents/scripts/lib/fast-mode.sh" "$tp" < /dev/null; rc=$?
  read_bytes=$(awk '{ s += $1 } END { print s + 0 }' "$JQ_BYTES")
  check "fast mode: a huge head is never read" "$rc:$(( read_bytes < 8388608 ))" "0:1"
else
  printf 'skip - fast mode huge head: truncate cannot make a 64 MiB file here\n'
fi
rm -f "$tp"

# --- per-worktree handoff: a block next-step wrote into a linked worktree releases the hold ---
git -C "$REPO" commit -q --allow-empty -am 'before the worktree cases'
UWT="$TMP/u-wt"; git -C "$REPO" worktree add -q -b u-wt "$UWT"; mkdir -p "$UWT/.dagents/handoff"
sleep 1; prompt u-wt1
printf '// change wt1\n' >> "$REPO/src/App.tsx"; git -C "$REPO" commit -qam 'ui change wt1'
check "held on a UI change" "$(decision "$(stop u-wt1 'Done.')")" "block"
sleep 1; prompt u-wt2
printf '// change wt2\n' >> "$REPO/src/App.tsx"; git -C "$REPO" commit -qam 'ui change wt2'
sleep 1; printf '# Handoff\n\n## Next session\n\n**Status:** ui wt\n**Next:** Prove the UI in the worktree.\n' > "$UWT/.dagents/handoff/stored.md"
check "the worktree's block releases" "$(decision "$(stop u-wt2 $'## Next session\n\n**Status:** ui wt\n**Next:** Prove the UI in the worktree.')")" "none"
printf '# Handoff\n\n## Next session\n\n**Status:** ui stale\n**Next:** Prove the UI before this turn.\n' > "$UWT/.dagents/handoff/stored.md"
sleep 1; prompt u-wt3
printf '// change wt3\n' >> "$REPO/src/App.tsx"; git -C "$REPO" commit -qam 'ui change wt3'
USTALE=$'## Next session\n\n**Status:** ui stale\n**Next:** Prove the UI before this turn.'
check "a worktree block written before the turn does not release" "$(decision "$(stop u-wt3 "$USTALE")")" "block"
sleep 1; printf '# Handoff\n\n## Next session\n\n**Status:** ui stale\n**Next:** Prove the UI before this turn.\n' > "$UWT/.dagents/handoff/stored.md"
check "the same block rewritten this turn releases" "$(decision "$(stop u-wt3 "$USTALE")")" "none"
git -C "$REPO" worktree remove --force "$UWT"


printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
