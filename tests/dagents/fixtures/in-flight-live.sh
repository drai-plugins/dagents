# Sourced by suites that need a session with background work still running,
# as in-flight.test.sh builds it: a by-id session record naming a transcript,
# and in the transcript an agent launch with no notification. Both the shell's
# lib/in-flight.sh and a port that reads the transcript itself list it, where
# a stub in-flight script would be bypassed by an in-process call.

# inflight_live SESSION — the record and the transcript of SESSION under
# $HOME, with one live agent launch. Run next-step with
# CLAUDE_CODE_SESSION_ID=SESSION to see it.
inflight_live() {
  local sid=$1 dir="$HOME/.claude/dagents/sessions" tp
  tp="$dir/transcripts/$sid.jsonl"
  mkdir -p "$dir/by-id" "$dir/transcripts"
  jq -n --arg s "$sid" --arg tp "$tp" '{session_id: $s, transcript_path: $tp}' > "$dir/by-id/$sid.json"
  {
    jq -nc '{type: "assistant", message: {role: "assistant", content: [{type: "tool_use", id: "toolu_live", name: "Agent", input: {description: "Background work"}}]}}'
    jq -nc '{type: "user", message: {role: "user", content: [{type: "tool_result", tool_use_id: "toolu_live", content: "Async agent launched successfully.\nagentId: a-live (internal ID)"}]}}'
  } > "$tp"
}
