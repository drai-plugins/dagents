#!/usr/bin/env bash
# The compaction snapshot must carry what compaction summaries drop — the
# handoff's next step, ledger tails and rulings, files the session edited, the
# owner's last prompts, background agent and command ids — and stay under its cap by
# dropping the least important sections first.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/../../plugins/dagents/scripts/lib/snapshot.sh"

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
  if grep -qF -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected: [%s]\n' "$1" "$3"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}

TMP="$(mktemp -d)"
# MSYS_NO_PATHCONV is exported below so jq --arg values stay opaque, which
# also stops Git Bash converting a POSIX TMP for native git; hand git a
# mixed-form path it understands on every host.
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
unset DAGENTS_JQ DR_SUPERPOWERS_JQ CLAUDE_CODE_SESSION_ID

REPO="$TMP/repo"
git init -q -b main "$REPO"
printf '.dagents/\n' > "$REPO/.gitignore"
git -C "$REPO" add -A && git -C "$REPO" commit -qm init
WT="$TMP/wt"
git -C "$REPO" worktree add -q -b feat "$WT"
mkdir -p "$WT/.dagents/sdd/plan"
{
  printf '# SDD ledger — plan: docs/plan.md\n'
  printf 'Ruling: translated old -> new — legacy plugin name — none\n'
  printf 'Task 1: complete (commits a..b, review clean)\n'
  printf 'Task 2: Ruling: kept the retry — spec 4.2 — a second fix round\n'
  printf 'Task 2: fix round 1/5 (1 addressed, 1 open — x)\n'
} > "$WT/.dagents/sdd/plan/progress.md"
mkdir -p "$REPO/.dagents/handoff"
# The session's own handoff: its marker names the session (s-snap).
printf '# Handoff\n\n## State\nstate\n\n## Next session\n\n**Next:** Resume at Task 2 (Two).\n<!-- next-step: kind=adhoc session=s-snap done=0 closed=0 subject=- at=%s -->\n\n## Do not\nKeep out of the snapshot.\n' "$(date +%s)" \
  > "$REPO/.dagents/handoff/stored.md"

prompt() { jq -cn --arg c "$1" '{type:"user",isSidechain:false,origin:{kind:"human"},message:{role:"user",content:$c}}'; }
tool() { # tool <name> <path> [isSidechain]
  jq -cn --arg n "$1" --arg p "$2" --argjson s "${3:-false}" \
    '{type:"assistant",isSidechain:$s,message:{model:"m",content:[{type:"tool_use",id:"t",name:$n,input:{file_path:$p}}]}}'
}
agent_use() { jq -cn '{type:"assistant",isSidechain:false,message:{model:"m",content:[{type:"tool_use",id:"toolu_1",name:"Agent",input:{description:"Fable review"}}]}}'; }
agent_result() { jq -cn '{type:"user",isSidechain:false,message:{role:"user",content:[{type:"tool_result",tool_use_id:"toolu_1",content:[{type:"text",text:"Async agent launched.\nagentId: abc123 (internal)"}]}]}}'; }
bash_use() { # bash_use <tool_use_id> <description> [run_in_background]
  jq -cn --arg id "$1" --arg d "$2" --argjson bg "${3:-true}" \
    '{type:"assistant",isSidechain:false,message:{model:"m",content:[{type:"tool_use",id:$id,name:"Bash",input:{command:"x",description:$d,run_in_background:$bg}}]}}'
}
bash_result() { # bash_result <tool_use_id> <text>
  jq -cn --arg id "$1" --arg t "$2" '{type:"user",isSidechain:false,message:{role:"user",content:[{type:"tool_result",tool_use_id:$id,content:$t}]}}'
}
meta() { jq -cn '{type:"user",isSidechain:false,isMeta:true,message:{role:"user",content:"<command-name>/clear</command-name>"}}'; }
summary() { jq -cn '{type:"user",isSidechain:false,isCompactSummary:true,message:{role:"user",content:"This session is being continued"}}'; }

T="$TMP/t.jsonl"
{
  prompt 'please keep the API stable'
  meta
  summary
  tool Edit /repo/a.sh
  tool Write /repo/b.md
  tool Edit /repo/c.txt
  tool Read /repo/d.md
  tool Edit /repo/side.sh true
  tool Edit /repo/a.sh
  agent_use
  agent_result
  bash_use toolu_b1 'Codex wrapper for Task 3'
  bash_result toolu_b1 'Command running in background with ID: bx7k2. Output is being written to: /tmp/bx7k2.output'
  bash_use toolu_b2 'Foreground test run' false
  bash_result toolu_b2 'all tests passed'
  prompt 'second prompt'
  prompt 'third prompt'
  prompt 'fourth prompt'
} > "$T"

out=$(snapshot_build "$T" "$REPO" "" s-snap)
check "heading first" "$(sed -n 1p <<<"$out")" "## Compaction snapshot"
has "handoff next step" "$out" "**Next:** Resume at Task 2 (Two)."
lacks "handoff stops at the next section" "$out" "Keep out of the snapshot."
has "ledger last line" "$out" "Task 2: fix round 1/5 (1 addressed, 1 open — x)"
has "rulings heading" "$out" "Rulings (most recent 10):"
has "ruling line" "$out" "Task 2: Ruling: kept the retry — spec 4.2 — a second fix round"
has "files heading" "$out" "### Files edited by this session (most recent first)"
check "files: most recent first, unique" \
  "$(grep -A3 '^### Files edited' <<<"$out" | tail -n 3 | tr '\n' '|')" \
  "- \`/repo/a.sh\`|- \`/repo/c.txt\`|- \`/repo/b.md\`|"
lacks "files: sidechain edits excluded" "$out" "/repo/side.sh"
lacks "files: reads excluded" "$out" "/repo/d.md"
has "prompts: the latest" "$out" "- fourth prompt"
lacks "prompts: only the last three" "$out" "please keep the API stable"
lacks "prompts: meta entries excluded" "$out" "<command-name>"
lacks "prompts: the summary excluded" "$out" "This session is being continued"
has "agents: id and description" "$out" "- abc123 — Fable review"
has "commands: background Bash id and description" "$out" "- bx7k2 — Codex wrapper for Task 3 (command)"
lacks "commands: a foreground Bash call excluded" "$out" "Foreground test run"
has "agents and commands share one heading" "$out" "### Background agents and commands"

# --- no jq: transcript sections skipped, the rest kept ---
out=$(DAGENTS_JQ=no-such-jq snapshot_build "$T" "$REPO" "" s-snap)
has "no jq: ledger kept" "$out" "Task 2: fix round 1/5"
lacks "no jq: no transcript sections" "$out" "### Files edited"

# --- cap: sections dropped from 6 up to 3 until the snapshot fits ---
LONG=$(printf '%0400d' 0)
T2="$TMP/t2.jsonl"
{ for i in $(seq 1 20); do tool Edit "/repo/$i-$LONG"; done; agent_use; agent_result; prompt 'x'; } > "$T2"
out=$(snapshot_build "$T2" "$REPO" "" s-snap)
check "cap: at most 5500 characters" "$([ "${#out}" -le 5500 ] && echo yes || echo no)" "yes"
check "cap: heading kept" "$(sed -n 1p <<<"$out")" "## Compaction snapshot"
has "cap: handoff kept" "$out" "Resume at Task 2 (Two)."
has "cap: ledger kept" "$out" "Task 2: fix round 1/5"
lacks "cap: oversized files section dropped" "$out" "### Files edited"
lacks "cap: agents dropped" "$out" "### Background agents"

# --- an explicit cap, as the hook passes when the entry point leaves less room ---
out=$(snapshot_build "$T" "$REPO" 1500 s-snap)
check "explicit cap: at most 1500 characters" "$([ "${#out}" -le 1500 ] && echo yes || echo no)" "yes"
has "explicit cap: ledger kept" "$out" "Task 2: fix round 1/5"

# --- only this session's handoff is shown, however old (spec 2026-11-20 §5) ---
TS="$TMP/ts.jsonl"
jq -nc --arg t "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" '{type:"user",timestamp:$t,message:{role:"user",content:"go"}}' > "$TS"
jq -nc '{type:"assistant",message:{role:"assistant",content:[{type:"text",text:"Process: fast (session) — spikes"}]}}' >> "$TS"
touch -d '-2 hours' "$REPO/.dagents/handoff/stored.md" "$WT/.dagents/sdd/plan/progress.md"
out=$(snapshot_build "$TS" "$REPO" "" s-other)
lacks "another session's handoff is left out" "$out" "**Next:** Resume at Task 2 (Two)."
has "a session-scoped fast line is carried" "$out" "Process: fast (session) — spikes"
out=$(snapshot_build "$TS" "$REPO")
lacks "no session id: no handoff" "$out" "**Next:** Resume at Task 2 (Two)."
out=$(snapshot_build "$TS" "$REPO" "" s-snap)
has "this session's handoff is kept though older than the session" "$out" "**Next:** Resume at Task 2 (Two)."
touch "$REPO/.dagents/handoff/stored.md"
out=$(snapshot_build "$TS" "$REPO" "" s-snap)
has "this session's handoff is kept" "$out" "**Next:** Resume at Task 2 (Two)."
has "its age is stated" "$out" "(0m old)"
out=$(snapshot_build "$TS" "$REPO" 900 s-snap)
check "a small cap still fits" "$([ "${#out}" -le 900 ] && echo yes || echo no)" "yes"
has "a small cap keeps the ledger's newest line" "$out" "$(tr -d '\r' < "$WT/.dagents/sdd/plan/progress.md" | grep -v '^[[:space:]]*$' | tail -n 1)"
out=$(snapshot_build "$TS" "$REPO" 200 s-snap)
check "a cap below section 1 still fits" "$([ "${#out}" -le 200 ] && echo yes || echo no)" "yes"

# --- an oversized Next session block: s1+s2 alone still fits under cap ---
LONG_NEXT=$(printf '%08000d' 0)
printf '# Handoff\n\n## State\nstate\n\n## Next session\n\n**Next:** %s\n<!-- next-step: kind=adhoc session=s-snap done=0 closed=0 subject=- at=1 -->\n\n## Do not\nKeep out.\n' "$LONG_NEXT" \
  > "$REPO/.dagents/handoff/stored.md"
out=$(snapshot_build "$T" "$REPO" "" s-snap)
check "oversized handoff: at most 5500 characters" "$([ "${#out}" -le 5500 ] && echo yes || echo no)" "yes"
check "oversized handoff: heading kept" "$(sed -n 1p <<<"$out")" "## Compaction snapshot"
has "oversized handoff: its block is kept, cut" "$out" "**Next:** 0000"

git -C "$REPO" worktree remove --force "$WT" >/dev/null 2>&1

# --- the snapshot drops the marker and ages from its at ---
AREPO="$TMP/aged"
git init -q -b main "$AREPO"
mkdir -p "$AREPO/.dagents/handoff"
printf '# Handoff\n\n## Next session\n\n**Next:** aged note\n<!-- next-step: kind=adhoc session=s-a done=0 closed=0 subject=- at=%s -->\n' "$(( $(date +%s) - 7200 ))" \
  > "$AREPO/.dagents/handoff/stored.md"
out=$(snapshot_latest "$AREPO" s-a)
lacks "aged: the marker is dropped" "$out" "<!-- next-step:"
has "aged: the age comes from the marker" "$out" " (2h old)"
has "aged: the block is kept" "$out" "**Next:** aged note"

# --- own_handoff_only: the newest handoff this session claimed or wrote ---
OREPO="$TMP/own"
git init -q -b main "$OREPO"
OH="$OREPO/.dagents/handoff"
mkdir -p "$OH/claims"
ohandoff() { # ohandoff <key> <kind> <session> <next> <age>
  printf '# Handoff\n\n## Next session\n\n**Next:** %s\n<!-- next-step: kind=%s key=%s session=%s done=0 closed=0 subject=- at=%s -->\n' \
    "$4" "$2" "$1" "$3" "$(date +%s)" > "$OH/$1.md"
  touch -d "$5" "$OH/$1.md"
}
ohandoff D draft - "draft note" '3 hours ago'
printf 'session=s-own\nat=%s\n' "$(date +%s)" > "$OH/claims/D"
ohandoff adhoc-0000aaaa adhoc s-own "own adhoc note" '1 hour ago'
ohandoff P plan s-other "other plan note" '1 minute ago'
out=$(snapshot_latest "$OREPO" s-own)
has "this session's newest handoff is shown" "$out" "**Next:** own adhoc note"
has "headed with its path" "$out" "### From \`$(git -C "$OREPO" rev-parse --show-toplevel)/.dagents/handoff/adhoc-0000aaaa.md\`"
lacks "another session's newer handoff is not" "$out" "other plan note"
lacks "the older claimed handoff is not" "$out" "draft note"
rm -f "$OH/adhoc-0000aaaa.md"
has "a handoff this session claimed counts as its own" "$(snapshot_latest "$OREPO" s-own)" "**Next:** draft note"
check "nothing for a session with no handoff" "$(snapshot_latest "$OREPO" s-none)" ""

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
