// Task markers for usage reports (lib/usage-marker.sh): one row per task open
// and close in the primary checkout's <state>/sdd/usage-markers.tsv. A mark
// never prints and never fails its caller.
import fs from 'node:fs';
import { ctxFindTranscript, subshell } from './context.mjs';
import { isoNow } from './env.mjs';
import { LockFailed, locked } from './lock.mjs';
import { msysDir, msysVar, spawnFound, toNative } from './paths.mjs';
import { dagentsName, planPrimaryRoot } from './plan.mjs';
import { arPluginRoot, arPluginVersion } from './session.mjs';

const win32 = process.platform === 'win32';
const STATE = '.dagents';
export const UM_PLUGIN = 'dagents';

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

function lstat(file) {
  try {
    return fs.lstatSync(fsPath(file));
  } catch {
    return null;
  }
}

const sub = (text) => text.replace(/\n+$/, '');

function dirname(p) {
  let s = p.replace(/\/+$/, '');
  if (s === '') return p === '' ? '.' : '/';
  const i = s.lastIndexOf('/');
  if (i < 0) return '.';
  s = s.slice(0, i).replace(/\/+$/, '');
  return s === '' ? '/' : s;
}

function basename(p, suffix = '') {
  let s = p.replace(/\/+$/, '');
  if (s === '') return p === '' ? '' : '/';
  s = s.slice(s.lastIndexOf('/') + 1);
  if (suffix && s !== suffix && s.endsWith(suffix)) s = s.slice(0, -suffix.length);
  return s;
}

// $(cd DIR && pwd -P), or null.
function physical(dir) {
  if (!stat(dir)?.isDirectory()) return null;
  try {
    return win32 ? msysDir(dir) : fs.realpathSync(dir);
  } catch {
    return null;
  }
}

// A tab or line break inside a value would shift every later column.
export function umField(value) {
  return String(value).replace(/[\t\r\n]/g, ' ');
}

// PLAN_FILE relative to the checkout's top level, as the ledger names it.
export function umPlanRel(file) {
  const result = spawnFound('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  if (result.error) throw result.error;
  const top = result.status === 0 ? physical(sub(result.stdout)) : null;
  const dir = top === null ? null : physical(dirname(file));
  if (dir === null) return file;
  if (`${dir}/`.startsWith(`${top}/`)) return `${dir}/${basename(file)}`.slice(top.length + 1);
  return dagentsName(file, top);
}

// awk's == between two strnums: numbers when both look numeric.
const NUMERIC = /^[ \t\n]*[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?[ \t\n]*$/;
const awkEqual = (a, b) => (NUMERIC.test(a) && NUMERIC.test(b) ? Number(a) === Number(b) : a === b);

// Append ROW to FILE unless an open of this session, or any close, of the
// plan and task (UM_PLAN, UM_TASK, UM_EVENT, UM_SID) is there.
export function umAppend(file, row) {
  const e = (name) => process.env[name] ?? '';
  if (stat(file)?.isFile()) {
    let text = '';
    try {
      text = fs.readFileSync(fsPath(file), 'utf8');
    } catch {}
    const records = text.split('\n');
    if (records[records.length - 1] === '') records.pop();
    for (const record of records) {
      const f = record.replace(/\r$/, '').split('\t');
      const at = (i) => f[i - 1] ?? '';
      if (awkEqual(at(6), e('UM_PLAN')) && awkEqual(at(7), e('UM_TASK'))
        && (at(2) === 'close' || (e('UM_EVENT') === 'open' && at(2) === 'open' && awkEqual(at(8), e('UM_SID'))))) return 0;
    }
  }
  try {
    fs.appendFileSync(fsPath(file), `${row}\n`);
    return 0;
  } catch {
    return 1;
  }
}

// um_mark EVENT PLAN_FILE N CONTEXT CALLER [RANGE DEFERRED]; always 0.
export function umMark(event = '', plan = '', task = '', context = '', caller = '', range = '', deferred = '') {
  const write = process.stdout.write;
  const warn = process.stderr.write;
  process.stdout.write = () => true;
  process.stderr.write = () => true;
  try {
    subshell(() => mark(event, plan, task, context, caller, range, deferred));
  } catch {
    // A mark never fails its caller.
  } finally {
    process.stdout.write = write;
    process.stderr.write = warn;
  }
  return 0;
}

function mark(event, plan, task, context, caller, range, deferred) {
  if (event !== 'open' && event !== 'close') return;
  if (!/^[0-9]+$/.test(task) || !plan) return;
  const primary = subshell(() => planPrimaryRoot('.'));
  if (primary === null) return;
  const base = `${primary}/${STATE}/sdd`;
  fs.mkdirSync(fsPath(base), { recursive: true });
  if (stat(base)?.isDirectory() && !lstat(base).isSymbolicLink() && !lstat(`${base}/.gitignore`)) {
    try {
      fs.writeFileSync(fsPath(`${base}/.gitignore`), '*\n', { flag: 'wx' });
    } catch {}
  }
  let transcript = process.env.CTX_TRANSCRIPT || '';
  if (!transcript && ctxFindTranscript()) transcript = process.env.CTX_TRANSCRIPT || '';
  let bytes = '';
  if (transcript) {
    try {
      bytes = String(fs.statSync(fsPath(transcript)).size);
    } catch {}
  }
  let sid = process.env.CLAUDE_CODE_SESSION_ID || '';
  if (!sid && transcript) sid = basename(transcript, '.jsonl');
  const version = sub((arPluginVersion() ?? '').replace(/\r/g, ''));
  process.env.UM_EVENT = event;
  process.env.UM_PLAN = umField(subshell(() => umPlanRel(plan)));
  process.env.UM_TASK = task;
  process.env.UM_SID = umField(sid);
  let row = isoNow();
  for (const v of [event, UM_PLUGIN, version, arPluginRoot(), process.env.UM_PLAN, task, process.env.UM_SID, transcript, bytes, context, caller]) {
    row += `\t${umField(v)}`;
  }
  row += event === 'close' ? `\t${umField(range)}\t${umField(deferred)}` : '\t\t';
  const file = `${base}/usage-markers.tsv`;
  try {
    locked(file, () => umAppend(file, row));
  } catch (error) {
    if (!(error instanceof LockFailed)) throw error;
  }
}

// um_mark_request CONTEXT — the marks a caller asked for in USAGE_MARK,
// USAGE_MARK_PLAN, USAGE_MARK_TASKS (words), USAGE_MARK_CALLER,
// USAGE_MARK_RANGE and USAGE_MARK_DEFERRED; always 0.
export function umMarkRequest(context = '') {
  const e = (name) => process.env[name] || '';
  if (!e('USAGE_MARK')) return 0;
  for (const task of e('USAGE_MARK_TASKS').split(/[ \t\n]+/).filter(Boolean)) {
    umMark(e('USAGE_MARK'), e('USAGE_MARK_PLAN'), task, context, e('USAGE_MARK_CALLER'), e('USAGE_MARK_RANGE'), e('USAGE_MARK_DEFERRED'));
  }
  return 0;
}
