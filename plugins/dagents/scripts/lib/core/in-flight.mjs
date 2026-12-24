// Background work this session started that is still running: dagents'
// scripts/in-flight with lib/in-flight.sh, read in process. The transcript is scanned as the
// shell's jq and awk pipeline reads it, the jq programs' outputs joined and
// split into lines again, so a value holding a tab or a newline shifts fields
// as it does there.
import fs from 'node:fs';
import { ctxFindTranscript } from './context.mjs';
import { failAt, localHm, now, trace } from './env.mjs';
import { msysVar, toNative } from './paths.mjs';
import { basenameOf } from './plan.mjs';
import { readTabs } from './register.mjs';
import { sessionSafe } from './session.mjs';

const win32 = process.platform === 'win32';
const SESSIONS = '.claude/dagents/sessions';

const HELP = `For each one: wait for it (end the turn; its notification starts the next one),
or stop it with TaskStop <id>. An agent that already sent its report is still
listed while work it started runs; stop it the same way, which clears it. If a
stopped launch's result is not in hand, record a Ruling line in the ledger for
the task it served. Then run this again.`.split('\n');

function fsPath(p) {
  if (!win32 || !p.startsWith('/')) return p;
  const home = msysVar('HOME');
  if (home && home.startsWith('/') && (p === home || p.startsWith(`${home}/`))) return toNative(home) + p.slice(home.length);
  return toNative(p);
}

function stat(file) {
  try {
    return fs.statSync(fsPath(file));
  } catch {
    return null;
  }
}

// $(…) cuts every trailing newline.
const sub = (text) => text.replace(/\n+$/, '');

// Lines as awk reads them: no record after a final newline.
function records(text) {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// awk's number for a string: its leading numeric prefix, else 0.
function awkNumber(s) {
  const m = /^[ \t\n]*[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?/.exec(s);
  return m ? Number(m[0]) : 0;
}

// awk's A > FIELD for a number A: numeric when FIELD reads as a number, else
// a string comparison.
function awkGreater(a, f) {
  return /^[ \t\n]*[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?[ \t\n]*$/.test(f) ? a > Number(f) : String(a) > f;
}

// ---- jq ---------------------------------------------------------------------

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTrue = (v) => v !== undefined && v !== null && v !== false;
const alt = (v, fallback) => (isTrue(v) ? v : fallback);

// .KEY? : undefined (no output) on a value that has no keys.
function get(v, key) {
  if (v === null || v === undefined) return v === null ? null : undefined;
  if (!isObject(v)) return undefined;
  return Object.hasOwn(v, key) ? v[key] : null;
}

// jq's text for a value: -r output, \(…) and tostring.
function text(v) {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'object') return JSON.stringify(v).replace(/\x7f/g, '\\u007f');
  return String(v);
}

// jq's "string" > "string": byte order.
const atLeast = (a, b) => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')) >= 0;

// jq's order of values of different types: null false true numbers strings
// arrays objects.
function typeRank(v) {
  if (v === null) return 0;
  if (v === false) return 1;
  if (v === true) return 2;
  if (typeof v === 'number') return 3;
  if (typeof v === 'string') return 4;
  return Array.isArray(v) ? 5 : 6;
}

// (.timestamp? // $since) >= $since, the right side a string.
function notBefore(v, since) {
  const r = typeRank(v);
  return r === 4 ? atLeast(v, since) : r > 4;
}

// test(RE) on a value: jq stops with an error on anything but a string.
function test(v, re) {
  if (typeof v !== 'string') throw new Error('cannot be matched, as it is not a string');
  return re.test(v);
}

// capture(RE).NAME: null for no match (no output, which `// "-"` reads).
function capture(v, re, name) {
  if (typeof v !== 'string') throw new Error('cannot be matched, as it is not a string');
  const m = re.exec(v);
  return m ? m.groups[name] : null;
}

// Oniguruma's $: the end, or before a final newline.
const END = '(?=\\n?$)';

// glibc's strptime number: blanks, then digits while the value stays in range.
// jq 1.8 (jq.exe on Git Bash, Homebrew's on macOS) rejects the leading blank.
const SKIPS_BLANKS = !win32 && process.platform !== 'darwin';
// %S: Homebrew's jq on macOS takes BSD strptime's 0-60, glibc and jq.exe 0-61.
const SECOND_MAX = process.platform === 'darwin' ? 60 : 61;
function strptimeNumber(s, i, from, to, n) {
  while (SKIPS_BLANKS && i < s.length && ' \t\n\v\f\r'.includes(s[i])) i++;
  if (!(s[i] >= '0' && s[i] <= '9')) return null;
  let val = 0;
  do {
    val = val * 10 + (s.charCodeAt(i++) - 48);
  } while (--n > 0 && val * 10 <= to && s[i] >= '0' && s[i] <= '9');
  return val < from || val > to ? null : [val, i];
}

// fromdateiso8601 (strptime "%Y-%m-%dT%H:%M:%SZ", then timegm) in seconds, or
// null where jq fails.
function fromIso(s) {
  const spec = [[0, 9999, 4, '-'], [1, 12, 2, '-'], [1, 31, 2, 'T'], [0, 23, 2, ':'], [0, 59, 2, ':'], [0, SECOND_MAX, 2, 'Z']];
  const vals = [];
  let i = 0;
  for (const [from, to, n, lit] of spec) {
    const r = strptimeNumber(s, i, from, to, n);
    if (r === null) return null;
    vals.push(r[0]);
    i = r[1];
    if (s[i] !== lit) return null;
    i++;
  }
  if (i < s.length && !' \t\n\v\f\r'.includes(s[i])) return null;
  const date = new Date(0);
  date.setUTCFullYear(vals[0], vals[1] - 1, vals[2]);
  date.setUTCHours(vals[3], vals[4], vals[5], 0);
  return date.getTime() / 1000;
}

// def hm($t): the launch result's timestamp as local HH:MM, "-" on any error.
function hm(t) {
  if (typeof t !== 'string') return '-';
  const secs = fromIso(t.replace(new RegExp(`\\.[0-9]+Z${END}`), 'Z'));
  if (secs === null) return '-';
  return localHm(secs);
}

// def path_end: trailing blanks, then a final dot and what follows it, cut.
const pathEnd = (p) => p.replace(new RegExp(`\\s+${END}`), '').replace(new RegExp(`\\.(\\s[^\\n]*)?${END}`), '');

// The tool_result's text: an array's first text, else tostring.
function resultText(e) {
  const c = get(e, 'content');
  if (!Array.isArray(c)) return text(c);
  return alt(get(c.length > 0 ? c[0] : null, 'text'), '');
}

// jq -rR 'fromjson? | select(.isSidechain? != true) | PROGRAM' over LINES:
// each line is one input, run on its own. A line whose program stops with an
// error keeps the outputs it made before, and jq's status is the last line's.
function jqLines(lines, program) {
  const out = [];
  let failed = false;
  for (const line of lines) {
    failed = false;
    let v;
    try {
      v = JSON.parse(line);
    } catch {
      continue;
    }
    if (v !== null && !isObject(v)) continue;
    if (get(v, 'isSidechain') === true) continue;
    try {
      program(v, out);
    } catch {
      failed = true;
    }
  }
  return failed ? null : out;
}

const arrayItems = (v) => (Array.isArray(v) ? v : []);
const cut80 = (s) => Array.from(s).slice(0, 80).join('');

const SHELL = /^Command (running in background with ID|did not complete within its [0-9]+s timeout and was moved to the background)/;
const ID = '(?<id>[A-Za-z0-9_-]+)';

// The first jq program: U (tool call), L (launch) and S (stop) events.
function scanEvent(v, since, out) {
  if (since !== '' && !notBefore(alt(get(v, 'timestamp'), since), since)) return;
  const type = get(v, 'type');
  if (type === 'assistant') {
    for (const e of arrayItems(get(get(v, 'message'), 'content'))) {
      if (get(e, 'type') !== 'tool_use') continue;
      const input = get(e, 'input');
      const what = cut80(text(alt(get(input, 'description'), alt(get(input, 'command'), ''))).replace(/[\t\r\n]+/g, ' '));
      out.push(`U\t${text(alt(get(e, 'id'), '-'))}\t${what}`);
    }
  } else if (type === 'user') {
    const ts = alt(get(v, 'timestamp'), '');
    for (const e of arrayItems(get(get(v, 'message'), 'content'))) {
      if (get(e, 'type') !== 'tool_result') continue;
      const t = resultText(e);
      const use = text(alt(get(e, 'tool_use_id'), '-'));
      const launch = (re, kind, file) => {
        const id = text(alt(capture(t, re, 'id'), '-'));
        let path = '-';
        if (file) {
          const p = capture(t, file, 'p');
          if (p !== null) path = text(alt(pathEnd(p), '-'));
        }
        out.push(`L\t${use}\t${id}\t${kind}\t${hm(ts)}\t${path}`);
      };
      if (test(t, SHELL)) launch(new RegExp(`(with ID: |\\(ID: )${ID}`), 'shell', /Output is being written to: (?<p>[^\r\n]+)/);
      else if (test(t, /^Async agent launched/)) launch(new RegExp(`agentId: ${ID}`), 'agent', /output_file: (?<p>[^\r\n]+)/);
      else if (test(t, /^\{"success":true,"message":"Resuming agent /)) launch(new RegExp(`"resumedAgentId":"${ID}"`), 'agent', null);
      else if (test(t, /^Monitor started \(task /)) launch(new RegExp(`^Monitor started \\(task ${ID}`), 'monitor', null);
      else if (test(t, /^(\{"message":")?Successfully (stopped task|killed shell): /)) {
        out.push(`S\t${text(alt(capture(t, new RegExp(`Successfully (stopped task|killed shell): ${ID}`), 'id'), '-'))}`);
      } else if (test(t, /^(<tool_use_error>)?No task found with ID: /)) {
        out.push(`S\t${text(alt(capture(t, new RegExp(`No task found with ID: ${ID}`), 'id'), '-'))}`);
      }
    }
  }
}

// The second jq program: the texts that carry task notifications, where Claude
// Code delivers them, a resume read as a running one.
// Built as one array, so a line that fails delivers nothing.
function scanNote(v, out) {
  const found = [get(get(v, 'attachment'), 'prompt')];
  if (get(v, 'type') === 'queue-operation') found.push(get(v, 'content'));
  if (get(v, 'type') === 'user') {
    const c = get(get(v, 'message'), 'content');
    if (typeof c === 'string') found.push(c);
    else if (Array.isArray(c)) for (const e of c) if (get(e, 'type') === 'text') found.push(get(e, 'text'));
    for (const e of arrayItems(c)) {
      if (get(e, 'type') !== 'tool_result') continue;
      const t = resultText(e);
      if (!test(t, /^\{"success":true,"message":"Resuming agent /)) continue;
      const id = capture(t, new RegExp(`"resumedAgentId":"${ID}"`), 'id');
      if (id !== null) found.push(`<task-notification><task-id>${id}</task-id><status>running</status></task-notification>`);
    }
  }
  for (const s of found) if (typeof s === 'string' && s.includes('<task-notification>')) out.push(s.replace(/[\r\n]+/g, ' '));
}

// The awk that reads each delivered text: the state of each notification, by
// task id and by tool_use id, numbered in order.
function noteStates(lines) {
  const out = [];
  let seq = 0;
  for (const line of lines) {
    for (const c of line.split('</task-notification>')) {
      if (!/<status>[a-z_]+<\/status>/.test(c)) continue;
      const state = /<status>(running|pending)<\/status>/.test(c) || c.includes('background work of its own still running') ? 'running' : 'done';
      seq++;
      const task = /<task-id>[^<]+<\/task-id>/.exec(c);
      if (task) out.push(`t:${task[0].slice(9, -10)}\t${seq}\t${state}`);
      const use = /<tool-use-id>[^<]+<\/tool-use-id>/.exec(c);
      if (use) out.push(`u:${use[0].slice(13, -14)}\t${seq}\t${state}`);
    }
  }
  return out;
}

// ---- lib/in-flight.sh -------------------------------------------------------

// The modification time of the file FILE names in epoch seconds, links
// followed; null when there is none.
export function inflightMtime(file) {
  if (!file) return null;
  let st = stat(file);
  // On macOS the shell reaches BSD stat -L, which reads a broken link itself
  // where GNU stat -L fails.
  if (st === null && process.platform === 'darwin') {
    try {
      st = fs.lstatSync(fsPath(file));
    } catch {}
  }
  return st === null ? null : String(Math.floor(st.mtimeMs / 1000));
}

// "idle <N>m" since the launch's activity file last changed, else "idle -".
export function inflightIdle(kind, id, out, tp) {
  let t = out === '-' ? null : inflightMtime(out);
  if (t === null && kind === 'agent' && tp) t = inflightMtime(`${tp.replace(/\.jsonl$/, '')}/subagents/agent-${id}.jsonl`);
  if (t === null) return 'idle -';
  const n = now();
  return n > Number(t) ? `idle ${Math.trunc((n - Number(t)) / 60)}m` : 'idle 0m';
}

// One line per launch still running ("<kind>\t<id>\t<HH:MM>\t<idle>\t<what>"),
// or null when the transcript could not be scanned.
export function inflightScan(tp, since = '') {
  if (!tp) return [];
  if (!stat(tp)?.isFile()) return null;
  trace('inflight-scan');
  if (failAt('inflight-scan')) return null;
  let lines;
  try {
    lines = records(fs.readFileSync(fsPath(tp), 'utf8'));
  } catch {
    return null;
  }
  trace('transcript-read');
  const scanned = jqLines(lines, (v, out) => scanEvent(v, since, out));
  if (scanned === null) return null;
  const events = records(scanned.map((e) => `${e}\n`).join('').replace(/\r/g, '')).map((line, i) => `${line}\t${i + 1}`);
  const fields = (line) => line.split('\t');
  const launched = events.filter((line) => fields(line)[0] === 'L' && fields(line)[1] !== '-');
  if (launched.length === 0) return [];
  const delivered = jqLines(lines, scanNote);
  if (delivered === null) return null;
  const notes = noteStates(records(delivered.map((n) => `${n}\n`).join('')));
  const gone = new Map();
  for (const line of events) {
    const f = fields(line);
    if (f[0] === 'S' && f[1] !== '-') {
      const g = fields(`${f[1]}\t${f[2] ?? ''}`);
      gone.set(g[0], awkNumber(g[1] ?? ''));
    }
  }
  const seq = new Map();
  const state = new Map();
  for (const line of notes) {
    if (line === '') continue;
    const f = fields(line);
    seq.set(f[0], awkNumber(f[1] ?? ''));
    state.set(f[0], f[2] ?? '');
  }
  const what = new Map();
  for (const line of events) {
    const f = fields(line);
    if (f[0] === 'U') what.set(f[1] ?? '', f[2] ?? '');
  }
  const seen = new Set();
  const listed = new Set();
  const out = [];
  for (const line of launched) {
    const $ = (i) => fields(line)[i - 1] ?? '';
    const u = `u:${$(2)}`;
    const t = `t:${$(3)}`;
    let k = '';
    if (seq.has(u)) k = u;
    if (seq.has(t) && (k === '' || seq.get(t) > seq.get(k))) k = t;
    if (k !== '' && state.get(k) === 'done') continue;
    if (gone.has($(3)) && awkGreater(gone.get($(3)), $(7))) continue;
    if (seen.has($(2))) continue;
    seen.add($(2));
    if ($(3) !== '-') {
      if (listed.has($(3))) continue;
      listed.add($(3));
    }
    out.push(`${$(4)}\t${$(3)}\t${$(5)}\t${$(6)}\t${what.get($(2)) || '(no description)'}`);
  }
  const running = sub(out.map((line) => `${line}\n`).join(''));
  if (running === '') return [];
  return running.split('\n').map((line) => readTabs(line, 5))
    .map(([kind, id, start, file, w]) => `${kind}\t${id}\t${start}\t${inflightIdle(kind, id, file, tp)}\t${w}`);
}

// True when a task notification is still queued, so its delivery will start
// another turn. A dequeue names no entry and takes the oldest; a remove names
// its entry by content. Other queued entries stay in the queue so a dequeue
// still takes the right one.
export function inflightQueued(tp, since = '') {
  if (!tp || !stat(tp)?.isFile()) return false;
  let lines;
  try {
    lines = records(fs.readFileSync(fsPath(tp), 'utf8'));
  } catch {
    return false;
  }
  trace('transcript-read');
  const ops = jqLines(lines, (v, out) => {
    if (get(v, 'type') !== 'queue-operation') return;
    if (since !== '' && !notBefore(alt(get(v, 'timestamp'), since), since)) return;
    out.push([text(alt(get(v, 'operation'), '')), text(alt(get(v, 'content'), ''))]);
  });
  if (ops === null) return false;
  const queue = new Map();
  let first = 0;
  let last = 0;
  for (const [op, content] of ops) {
    if (op === 'enqueue') queue.set(++last, content);
    else if (op === 'dequeue') {
      while (first < last) {
        first++;
        if (queue.delete(first)) break;
      }
    } else if (op === 'remove') {
      for (let i = first + 1; i <= last; i++) {
        if (queue.get(i) === content) {
          queue.delete(i);
          break;
        }
      }
    }
  }
  return [...queue.values()].some((content) => content.includes('<task-notification>'));
}

// inflightScan's lines with single spaces between the fields, for a person
// to read.
export function inflightText(lines) {
  return lines.map((line) => line.replace(/\t/g, ' '));
}

// The time scripts/session-start.sh recorded when the session last started or
// resumed, or ''.
export function inflightSince(sid) {
  if (!sid) return '';
  const f = `${process.env.HOME || ''}/${SESSIONS}/turns/${sessionSafe(sid)}.since`;
  if (!stat(f)?.isFile()) return '';
  try {
    return fs.readFileSync(fsPath(f), 'utf8').split('\n')[0].replace(/\r/g, '');
  } catch {
    return '';
  }
}

// scripts/in-flight: the lines it prints and its exit status.
export function inFlight(args = []) {
  if (args.length > 0) {
    process.stderr.write('usage: in-flight\n');
    return { lines: [], status: 2 };
  }
  const saved = [process.env.CTX_TRANSCRIPT, process.env.CTX_SOURCE];
  let found;
  let tp;
  let source;
  try {
    found = ctxFindTranscript();
    tp = process.env.CTX_TRANSCRIPT ?? '';
    source = process.env.CTX_SOURCE ?? '';
  } finally {
    for (const [key, value] of [['CTX_TRANSCRIPT', saved[0]], ['CTX_SOURCE', saved[1]]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  if (!found || source !== 'record') {
    return { lines: ['in-flight: unknown — no transcript recorded for this session; list your background shells and agents by hand'], status: 3 };
  }
  const sid = process.env.CLAUDE_CODE_SESSION_ID || basenameOf(tp, '.jsonl');
  const list = inflightScan(tp, inflightSince(sid));
  if (list === null) {
    return { lines: ['in-flight: unknown — the transcript could not be scanned; list your background shells and agents by hand'], status: 3 };
  }
  const running = sub(list.map((line) => `${line}\n`).join(''));
  if (running === '') return { lines: ['in-flight: nothing this session started is still running'], status: 0 };
  const rows = running.split('\n');
  return {
    lines: [`in-flight: ${rows.filter((line) => line !== '').length} background launch(es) still running:`, ...inflightText(rows).map((line) => `- ${line}`), ...HELP],
    status: 1,
  };
}
