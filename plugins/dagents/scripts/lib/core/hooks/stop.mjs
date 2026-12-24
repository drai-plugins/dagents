// Stop hook: reads the hook input once, builds the snapshot the checks share
// (the turn stamp, the checkout, the bound auto run's pending action as each
// check looks it up, and the last message and in-flight scan on first use),
// then runs the turn-end check and the UI check, each under its own catch, and
// prints at most one JSON object for both. Every snapshot read happens before
// either check writes. A failed snapshot read counts as no run bound.
// DAGENTS_STOP_ONLY_FOR_TEST=turn-end|ui runs that one check alone.
import { readFileSync } from 'node:fs';
import { maybePending } from '../auto-run-quick.mjs';
import { lastMessage } from '../endings.mjs';
import { failAt } from '../env.mjs';
import { facts } from '../git.mjs';
import { readHookInput, stampPath, standDownActive } from '../hook-input.mjs';
import { nativePaths } from '../paths.mjs';
import { internalErrorLine } from '../run.mjs';
import { turnPrimary } from '../turn-refs.mjs';
import { jqOut, stampRoot, turnEndCheck } from './turn-end-check.mjs';
import { uiCheck } from './ui-check.mjs';

const GIT_TIMEOUT_MS = 10000;

function memo(fn) {
  let done = false;
  let value;
  return () => {
    if (!done) {
      value = fn();
      done = true;
    }
    return value;
  };
}

// The pending action of the run bound to SESSION, resolved from ROOT as the
// auto-run command does; null when none is bound.
async function pendingAt(root, session) {
  const { pending } = await import('../auto-run.mjs');
  return pending({ root, session, native: true });
}

export async function snapshot(input) {
  const session = input.sessionId;
  const stamp = stampPath(session);
  let root = '';
  let primary = '';
  try {
    const found = facts(input.cwd || process.cwd().replace(/\\/g, '/'), { native: true, timeout: GIT_TIMEOUT_MS });
    if (found) {
      root = found.top;
      primary = turnPrimary(found.commonDir);
    }
  } catch {}
  const here = root;
  // A turn that removed its own worktree (finishing's merge) still has the
  // checkout the turn started in.
  if (!root) root = primary = stampRoot(stamp);

  let found = null;
  try {
    if (root && maybePending({ primary: primary || root, session })) found = await pendingAt(root, session);
  } catch {
    found = null;
  }
  const autoPending = found ?? '';
  // The UI check's lookup, as the bash UI hook made it: the same one, in the
  // cwd's checkout.
  let autoPendingUi = null;
  try {
    if (failAt('stop-snapshot-ui')) throw new Error('DAGENTS_FAIL_AT=stop-snapshot-ui');
    autoPendingUi = here ? found : null;
  } catch {
    autoPendingUi = null;
  }

  let scan = null;
  return {
    input,
    stamp,
    root,
    autoPending,
    autoPendingUi,
    message: memo(() => {
      try {
        return lastMessage(input);
      } catch {
        return '';
      }
    }),
    async inflight() {
      if (scan === null) {
        try {
          const { inflightScan, inflightSince } = await import('../in-flight.mjs');
          const lines = nativePaths(() => inflightScan(input.transcriptPath, inflightSince(session)));
          scan = lines === null ? { ok: false } : { ok: true, rows: lines.filter((l) => l !== '').map((l) => l.split('\t')) };
        } catch {
          scan = { ok: false };
        }
      }
      return scan;
    },
  };
}

const parse = (text) => {
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};
const isBlock = (value) => value !== null && value.decision === 'block';
const joined = (a, b) => (a && b ? `${a}\n\n${b}` : a || b);

// combine(turnEnd, ui) → { stdout, stderr, status }: the two checks' results,
// each { stdout, stderr, error }, as the one object the hook prints. Two holds
// join, turn-end's first; a hold takes turn-end's plain systemMessage before
// its own; the internal error line of a check that threw is added to the other
// check's message and goes to stderr.
export function combine(turnEnd, ui) {
  const errors = [turnEnd.stderr, ui.stderr, turnEnd.error, ui.error].map((e) => (e || '').replace(/\n$/, '')).filter(Boolean);
  const stderr = errors.join('\n');
  const a = turnEnd.stdout ? parse(turnEnd.stdout) : null;
  const b = ui.stdout ? parse(ui.stdout) : null;
  let stdout;
  if (!turnEnd.stdout && !ui.stdout) stdout = '';
  else if (isBlock(a) && isBlock(b)) {
    stdout = jqOut({ decision: 'block', reason: joined(a.reason, b.reason), systemMessage: joined(a.systemMessage, b.systemMessage) });
  } else if (a !== null && !isBlock(a) && isBlock(b)) {
    stdout = jqOut({ ...b, systemMessage: joined(a.systemMessage, b.systemMessage) });
  } else {
    const [text, value, other] = turnEnd.stdout ? [turnEnd.stdout, a, ui] : [ui.stdout, b, turnEnd];
    stdout = other.error && value !== null ? jqOut({ ...value, systemMessage: joined(value.systemMessage, other.error) }) : text;
  }
  return { stdout, stderr, status: stdout || !stderr ? 0 : 1 };
}

const IDLE = { stdout: '', stderr: '', error: '' };

async function guarded(fn) {
  try {
    return await fn();
  } catch (error) {
    return { ...IDLE, error: internalErrorLine('dagents hook stop', error) };
  }
}

export async function main() {
  let text;
  try {
    text = readFileSync(0, 'utf8');
  } catch {
    return 0;
  }
  const input = readHookInput(text);
  if (input === null || !input.sessionId || standDownActive(input.sessionId)) return 0;
  const only = process.env.DAGENTS_STOP_ONLY_FOR_TEST || '';
  const ctx = await snapshot(input);
  const turnEnd = only === 'ui' ? IDLE : await guarded(() => turnEndCheck(ctx));
  const ui = only === 'turn-end' ? IDLE : await guarded(() => uiCheck(ctx));
  const result = combine(turnEnd, ui);
  process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(`${result.stderr}\n`);
  return result.status;
}
