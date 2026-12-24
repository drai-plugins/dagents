// How a stop message ends: its last message, the questions it asks, the
// next-step block it ends on, and lib/ask-marker.sh's marker.
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { home, trace, trAlnum } from './env.mjs';
import { dagentsHandoffFiles } from './plan.mjs';

const CHUNK = 1 << 20;

// A small file as the hooks read it: \r dropped, '' when unreadable.
export function readText(file) {
  try {
    return readFileSync(file, 'utf8').replace(/\r/g, '');
  } catch {
    return '';
  }
}

const mtime = (p) => statSync(p, { bigint: true, throwIfNoEntry: false })?.mtimeNs ?? null;
const isFile = (p) => Boolean(p && statSync(p, { throwIfNoEntry: false })?.isFile());
const isDir = (p) => Boolean(p && statSync(p, { throwIfNoEntry: false })?.isDirectory());

// [ A -nt B ]: A exists and B does not, or A's mtime is strictly later.
export function newer(a, b) {
  const x = mtime(a);
  if (x === null) return false;
  const y = mtime(b);
  return y === null || x > y;
}

// The text of an assistant transcript entry, or null for any other line.
function assistantText(line) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    return null;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || entry.type !== 'assistant') return null;
  const content = entry.message && typeof entry.message === 'object' ? entry.message.content : undefined;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.filter((c) => c && typeof c === 'object' && c.type === 'text').map((c) => (typeof c.text === 'string' ? c.text : String(c.text))).join('\n');
  }
  return '';
}

function lastText(lines) {
  let last = null;
  for (const line of lines) {
    const text = assistantText(line);
    if (text !== null) last = text;
  }
  return last === null ? '' : last;
}

// The last 400 lines of the open file FD of SIZE bytes, as tail -n 400 gives them.
function tailLines(fd, size, count) {
  let start = size;
  let text = '';
  while (start > 0) {
    const n = Math.min(CHUNK, start);
    start -= n;
    const buffer = Buffer.alloc(n);
    readSync(fd, buffer, 0, n, start);
    text = buffer.toString('latin1') + text;
    const body = text.endsWith('\n') ? text.slice(0, -1) : text;
    if (body.split('\n').length > count) break;
  }
  const lines = Buffer.from(text, 'latin1').toString('utf8').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.slice(-count);
}

// Every line of the open file FD, read in chunks: transcripts reach hundreds
// of megabytes.
function* allLines(fd) {
  const buffer = Buffer.alloc(CHUNK);
  let rest = Buffer.alloc(0);
  let n;
  while ((n = readSync(fd, buffer, 0, CHUNK, null)) > 0) {
    let chunk = Buffer.concat([rest, buffer.subarray(0, n)]);
    let at;
    while ((at = chunk.indexOf(10)) >= 0) {
      yield chunk.subarray(0, at).toString('utf8');
      chunk = chunk.subarray(at + 1);
    }
    rest = chunk;
  }
  if (rest.length) yield rest.toString('utf8');
}

function readTranscript(file, read) {
  let fd;
  try {
    fd = openSync(file, 'r');
  } catch {
    return '';
  }
  trace('transcript-read');
  try {
    return read(fd, statSync(file).size);
  } finally {
    closeSync(fd);
  }
}

// last_message: the hook's last_assistant_message, else the transcript's last
// assistant entry, from its last 400 lines and then from the whole file.
export function lastMessage(input) {
  const cut = (s) => s.replace(/\n+$/, '');
  let last = cut(input.lastAssistantMessage || '');
  const file = input.transcriptPath;
  trace('message-read');
  if (!last && file && isFile(file)) {
    last = cut(readTranscript(file, (fd, size) => lastText(tailLines(fd, size, 400))));
    if (!last) last = cut(readTranscript(file, (fd) => lastText(allLines(fd))));
  }
  return last;
}

// question_lines: lines ending in "?", outside code fences and above the
// `## Next session` block, trimmed.
export function questionLines(message) {
  const out = [];
  let fenced = false;
  for (const raw of message.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (/^[ \t\n\v\f\r]*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    if (line === '## Next session') break;
    if (/\?[ \t\n\v\f\r]*$/.test(line)) out.push(line.replace(/^[ \t\n\v\f\r]+/, '').replace(/[ \t\n\v\f\r]+$/, ''));
  }
  return out;
}

export function endingTurnRecord(sessionId) {
  return sessionId ? `${home()}/.claude/dagents/sessions/turns/${trAlnum(sessionId)}.next` : '';
}

// _ending_field: the text after PREFIX on the first line of FILE's Next
// session section that starts with it.
export function endingField(prefix, file) {
  let inBlock = false;
  for (const line of readText(file).split('\n')) {
    if (line === '## Next session') {
      inBlock = true;
      continue;
    }
    if (!inBlock) continue;
    if (line.startsWith('## ')) break;
    if (line.startsWith(prefix)) return line.slice(prefix.length);
  }
  return '';
}

function handoffFiles(root) {
  try {
    return dagentsHandoffFiles(root || process.cwd(), { native: true });
  } catch {
    return [];
  }
}

// ending_released_any: the stop message ends on a next-step block printed
// this turn — the session's turn record, or a handoff written this turn whose
// Status and Next lines both appear in MESSAGE.
export function endingReleasedAny(message, stamp, sessionId, root) {
  const record = endingTurnRecord(sessionId);
  if (record && isFile(record) && newer(record, stamp)) {
    const line = readText(record).split('\n').find((l) => l.startsWith('next='));
    const next = line === undefined ? '' : line.slice('next='.length);
    if (next && message.includes(next)) return true;
  }
  for (const f of handoffFiles(root)) {
    if (!f || !isFile(f) || !newer(f, stamp)) continue;
    const status = endingField('**Status:** ', f);
    const next = endingField('**Next:** ', f);
    if (status && next && message.includes(status) && message.includes(next)) return true;
  }
  return false;
}

export function askMarkerPath(sessionId) {
  return `${home()}/.claude/dagents/sessions/turns/${trAlnum(sessionId)}.asked`;
}

// ask_marker_released: a question asked this turn after the last recorded
// work. ROADMAP undefined means DOCS/roadmap.md; '' means none.
export function askMarkerReleased(stamp, ledgerRoot, docs, roadmap) {
  const marker = `${stamp}.asked`;
  const map = roadmap !== undefined ? roadmap : docs ? `${docs}/roadmap.md` : '';
  if (mtime(marker) === null || !newer(marker, stamp)) return false;
  if (ledgerRoot && isDir(ledgerRoot)) {
    for (const name of readdirSync(ledgerRoot)) {
      if (newer(`${ledgerRoot}/${name}/progress.md`, marker)) return false;
    }
  }
  if (docs && newer(`${docs}/plans/completed.md`, marker)) return false;
  if (map && newer(map, marker)) return false;
  return true;
}
