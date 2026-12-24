// A hook's stdin and the session paths it names, and lib/stand-down.sh.
import { existsSync } from 'node:fs';
import { home, trAlnum } from './env.mjs';

const str = (v) => (typeof v === 'string' ? v : '');

// readHookInput(text) → the fields a hook reads, or null for non-JSON text.
export function readHookInput(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const toolInput = data.tool_input && typeof data.tool_input === 'object' && !Array.isArray(data.tool_input) ? data.tool_input : null;
  return {
    raw: text,
    sessionId: str(data.session_id),
    cwd: str(data.cwd),
    transcriptPath: str(data.transcript_path),
    isRetry: data.stop_hook_active === true,
    toolName: str(data.tool_name),
    toolInput,
    lastAssistantMessage: str(data.last_assistant_message),
  };
}

// The bash hooks spell the id with tr -c 'A-Za-z0-9' '-'.
const spelled = trAlnum;

// stand_down_active: another workflow plugin enabled at this session's start
// left its marker, so the hook does nothing.
export function standDownActive(sessionId) {
  const data = process.env.CLAUDE_PLUGIN_DATA;
  if (!data || !sessionId) return false;
  return existsSync(`${data}/workflow-guard/${spelled(sessionId)}`);
}

export function stampPath(sessionId) {
  return `${home()}/.claude/dagents/sessions/turns/${spelled(sessionId)}`;
}
