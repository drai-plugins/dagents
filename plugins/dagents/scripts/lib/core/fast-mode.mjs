// lib/fast-mode.sh: whether fast mode is on, so the hooks that enforce
// dagents's flow stand down. The transcript is read backwards in chunks that
// double, and the verdict before the turn stamp is cached in <stamp>.fast.
import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { home, trace, trAlnum } from './env.mjs';

const CHUNK = 1 << 20;
const SPACE = '[ \\t\\n\\v\\f\\r]';
const PROCESS = new RegExp(`^[ \\t\\n\\v\\f\\r\`*]*(Process:[\\s\\S]*)$`);
const FAST = new RegExp(`^Process:${SPACE}*fast([^\\p{L}\\p{N}_-]|$)`, 'u');
const SESSION = new RegExp(`^Process:${SPACE}*fast${SPACE}*\\(session\\)`);

const processLines = (text) => text.replace(/\r/g, '').split('\n').map((l) => PROCESS.exec(l)?.[1]).filter((l) => l !== undefined);

const mtime = (p) => statSync(p, { bigint: true, throwIfNoEntry: false })?.mtimeNs ?? null;

// jq's fromdateiso8601 after the fraction is cut, or null.
function epochOf(stamp) {
  if (typeof stamp !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(stamp.replace(/\.[0-9]+Z$/, 'Z'));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : null;
}

function entryLines(entry) {
  if (entry.type !== 'assistant' || entry.isSidechain === true) return [];
  const content = entry.message && typeof entry.message === 'object' ? entry.message.content : undefined;
  let texts = [];
  if (typeof content === 'string') texts = [content];
  else if (Array.isArray(content)) texts = content.filter((c) => c && typeof c === 'object' && c.type === 'text' && typeof c.text === 'string').map((c) => c.text);
  return texts.flatMap(processLines);
}

// _fast_mode_scan over LINES, oldest first: on/off (decided after the stamp,
// or by PRE), 'pre on'/'pre off' (decided before it), or 'more'.
function scan(lines, epoch, pre) {
  const entries = [];
  for (const line of lines) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    let side = 'A';
    if (epoch !== null) {
      const t = epochOf(entry.timestamp);
      if (t !== null && t < epoch) side = 'B';
    }
    entries.push({ side, lines: entryLines(entry) });
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    const { side, lines: process } = entries[i];
    if (side === 'A') {
      if (process.length) return FAST.test(process[process.length - 1]) ? 'on' : 'off';
    } else if (pre) {
      return pre;
    } else {
      for (let j = process.length - 1; j >= 0; j--) {
        if (SESSION.test(process[j])) return 'pre on';
        if (!FAST.test(process[j])) return 'pre off';
      }
    }
  }
  return 'more';
}

function chunkLines(fd, size, n) {
  const start = Math.max(0, size - n);
  const buffer = Buffer.alloc(size - start);
  readSync(fd, buffer, 0, buffer.length, start);
  let text = buffer.toString('utf8');
  // A chunk that starts inside the file starts mid-line: that line is dropped.
  if (start > 0) {
    const at = text.indexOf('\n');
    text = at < 0 ? '' : text.slice(at + 1);
  }
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function fastModeOn(transcriptPath, message = '') {
  const lines = processLines(`${message}\n`);
  if (lines.length) return FAST.test(lines[lines.length - 1]);
  if (!transcriptPath || !statSync(transcriptPath, { throwIfNoEntry: false })?.isFile()) return false;
  const stamp = `${home()}/.claude/dagents/sessions/turns/${trAlnum(path.basename(transcriptPath, '.jsonl'))}`;
  let epoch = null;
  let cache = '';
  let pre = '';
  const stampTime = mtime(stamp);
  if (stampTime !== null && statSync(stamp).isFile()) {
    epoch = Number(stampTime / 1000000000n);
    cache = `${stamp}.fast`;
    const cached = mtime(cache);
    if (cached !== null && cached > stampTime) {
      try {
        pre = readFileSync(cache, 'utf8').replace(/[\r\n]/g, '');
      } catch {}
      if (pre !== 'on' && pre !== 'off') pre = '';
    }
  }
  let fd;
  try {
    fd = openSync(transcriptPath, 'r');
  } catch {
    return false;
  }
  trace('transcript-read');
  let out;
  try {
    const size = statSync(transcriptPath).size;
    for (let n = CHUNK; ; n *= 2) {
      out = scan(chunkLines(fd, size, n), epoch, pre);
      if (out === 'on') return true;
      if (out === 'off') return false;
      if (out === 'pre on' || out === 'pre off') {
        out = out.slice(4);
        break;
      }
      if (n >= size) {
        out = pre || 'off';
        break;
      }
    }
  } finally {
    closeSync(fd);
  }
  if (cache && !pre) {
    try {
      writeFileSync(cache, `${out}\n`);
    } catch {}
  }
  return out === 'on';
}
