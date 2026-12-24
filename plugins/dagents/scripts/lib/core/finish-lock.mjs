// The finish lock (lib/finish-lock.sh): <primary>/.dagents/sdd/finish-lock.json,
// as auto-run reads it and applies its freeing rule. A lock passes as the
// text fl_json prints, '' for none; a run list as the array arRunsJson
// returns. Every write runs under the run directory's lock, which the caller
// holds.
import fs from 'node:fs';
import { holderGone, hostId, hostIsSelf, selfPid } from './lock.mjs';
import { msysVar, spawnFound, toNative } from './paths.mjs';
import { arPrimaryRoot, arPut, arRunDir, arRunLive, arRunsJson, arStateDir } from './session.mjs';

const win32 = process.platform === 'win32';

function fsPath(p) {
  if (!win32 || !p.startsWith('/')) return p;
  const home = msysVar('HOME');
  if (home && home.startsWith('/') && (p === home || p.startsWith(`${home}/`))) return toNative(home) + p.slice(home.length);
  return toNative(p);
}

function isFile(file) {
  try {
    return fs.statSync(fsPath(file)).isFile();
  } catch {
    return false;
  }
}

function git(args) {
  const result = spawnFound('git', args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

// $(…) cuts every trailing newline.
const sub = (text) => text.replace(/\n+$/, '');

// $(git … | tr -d '\r')
const gitText = (args) => sub(git(args).stdout.replace(/\r/g, ''));

// ---- jq as these functions use it -----------------------------------------

class JqError extends Error {}
const NONE = Symbol('no input');

// The value jq reads from TEXT: NONE for no input, undefined for text it
// cannot parse.
function input(text) {
  if (/^[ \t\r\n]*$/.test(text)) return NONE;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const truthy = (v) => v !== null && v !== false;
const alt = (v, fallback) => (truthy(v) ? v : fallback);

function field(v, key) {
  if (v === null) return null;
  if (!isObject(v)) throw new JqError(`Cannot index ${kind(v)} with string "${key}"`);
  return Object.hasOwn(v, key) ? v[key] : null;
}

function has(v, key) {
  if (!isObject(v)) throw new JqError(`Cannot check whether ${kind(v)} has a string key`);
  return Object.hasOwn(v, key);
}

// jq -c; jq escapes DEL.
const compact = (v) => JSON.stringify(v).replace(/\x7f/g, '\\u007f');

// tostring, and what \(…) interpolates.
const text = (v) => (typeof v === 'string' ? v : compact(v));

const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

// A value as a jq error message shows it: its JSON, cut to 11 bytes and
// "..." when longer than 14 (jq 1.7).
// jq 1.8 (jq.exe on Git Bash, Homebrew's on macOS) cuts at 30 bytes instead,
// first slicing a long string to 30 characters, ends on a whole character and
// keeps the closing quote or bracket. The port starts no jq to ask its version,
// so the text is pinned to the jq of the CI hosts: 1.7 on Linux, 1.8 on macOS
// and Windows. A host with another jq gets the shell's other truncation.
const JQ18 = process.platform === 'win32' || process.platform === 'darwin';

function dump(v) {
  if (!JQ18) {
    const bytes = Buffer.from(compact(v));
    return bytes.length > 14 ? `${bytes.subarray(0, 11).toString()}...` : bytes.toString();
  }
  const bytes = Buffer.from(compact(typeof v === 'string' && Buffer.byteLength(v) > 30 ? Array.from(v).slice(0, 30).join('') : v));
  if (bytes.length <= 29) return bytes.toString();
  const delim = { '"': '"', '[': ']', '{': '}' }[String.fromCharCode(bytes[0])] ?? '';
  let l = 30 - (delim ? 5 : 4);
  while (l > 0 && (bytes[l] & 0xc0) === 0x80) l--;
  return `${bytes.subarray(0, l).toString()}...${delim}`;
}

// join(SEP) as jq 1.7 defines it: null as nothing, a number or boolean as its
// JSON, an object or array an error naming the text joined so far.
function join(values, sep) {
  let out = null;
  for (const v of values) {
    const acc = out === null ? '' : out + sep;
    if (v !== null && typeof v === 'object') throw new JqError(`string (${dump(acc)}) and ${kind(v)} (${dump(v)}) cannot be added`);
    out = acc + (v === null ? '' : text(v));
  }
  return out ?? '';
}

// .[0:8]
function first8(v) {
  if (typeof v === 'string') return Array.from(v).slice(0, 8).join('');
  if (Array.isArray(v)) return v.slice(0, 8);
  if (v === null) return null;
  throw new JqError();
}

// jq -e FILTER <<<TEXT
function holds(json, filter) {
  const v = input(json);
  if (v === NONE || v === undefined) return false;
  try {
    return truthy(filter(v));
  } catch (error) {
    if (error instanceof JqError) return false;
    throw error;
  }
}

// What -r prints for a value: a string raw, anything else indented.
const printed = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2).replace(/\x7f/g, '\\u007f'));

// $(ar_jq -r FILTER <<<TEXT): '' where it prints nothing. FILTER returns
// undefined for `empty`.
function raw(json, filter) {
  const v = input(json);
  if (v === NONE || v === undefined) return '';
  try {
    const out = filter(v);
    return out === undefined ? '' : sub(printed(out).replace(/\r/g, ''));
  } catch (error) {
    if (error instanceof JqError) return '';
    throw error;
  }
}

// IFS=SEP read -r with N names of the first line of TEXT: the last name takes
// the rest of the line, less one trailing separator after a single field.
function readFields(textIn, n, sep) {
  const parts = textIn.split('\n')[0].split(sep);
  const out = parts.slice(0, n - 1);
  if (parts.length >= n) {
    let rest = parts.slice(n - 1).join(sep);
    if (parts.length === n + 1 && parts[n] === '') rest = parts[n - 1];
    out.push(rest);
  }
  while (out.length < n) out.push('');
  return out;
}

// read … < <(ar_jq -r '[…] | join("\u001f")' <<<TEXT), jq's error on stderr.
function lockFields(json, n, filter) {
  const v = input(json);
  let line = '';
  if (v !== NONE && v !== undefined) {
    try {
      line = join(filter(v), '\x1f').replace(/\r/g, '');
    } catch (error) {
      if (!(error instanceof JqError)) throw error;
      process.stderr.write(`jq: error (at <stdin>:${json.split('\n').length}): ${error.message}\n`);
    }
  }
  return readFields(line, n, '\x1f');
}

const held = (v) => field(v, 'state') === 'held';

// ar_put's filter fails on a lock that is no object: nothing is written.
function failed(failedHead) {
  return (v) => {
    if (!isObject(v)) throw Object.assign(new Error('not an object'), { code: 'EJQ' });
    return { ...v, state: 'failed', failedHead: failedHead === '' ? null : failedHead };
  };
}

// ---- lib/finish-lock.sh ----------------------------------------------------

// _fl_primary [PRIMARY]: the primary the lock belongs to, or null.
export function flPrimary(primary = '') {
  if (primary) return primary;
  if (process.env.AR_LOCK_PRIMARY) return process.env.AR_LOCK_PRIMARY;
  return arPrimaryRoot();
}

export function flFile(primary = '') {
  const p = flPrimary(primary);
  return p === null ? null : `${arStateDir(p)}/finish-lock.json`;
}

// The lock's JSON, '' when it is free or unreadable, null with no primary.
export function flJson(primary = '') {
  const file = flFile(primary);
  if (file === null) return null;
  if (!isFile(file)) return '';
  let body;
  try {
    body = fs.readFileSync(fsPath(file), 'utf8');
  } catch {
    return '';
  }
  const v = input(body);
  return isObject(v) ? compact(v) : '';
}

// free, held or failed; null with no primary. An unreadable lock is failed.
export function flState(primary = '') {
  const file = flFile(primary);
  if (file === null) return null;
  if (!isFile(file)) return 'free';
  const state = raw(flJson(primary) ?? '', (v) => {
    const s = field(v, 'state');
    return truthy(s) ? s : undefined;
  });
  return state === 'held' ? 'held' : 'failed';
}

// "run <id>" or "session <id8>" for the lock in JSON, else on disk; '' for none.
export function flHolderText(...args) {
  const json = args.length >= 1 ? args[0] : flJson() ?? '';
  return raw(json, (v) => {
    const holder = field(v, 'holder');
    if (field(holder, 'kind') === 'run') return `run ${text(alt(field(holder, 'id'), ''))}`;
    return `session ${text(first8(alt(field(holder, 'id'), '')))}`;
  });
}

// "run <id>" when AR_SESSION owns an active run of the lock's primary (RUNS
// is its run list), else "session <AR_SESSION>"; '' with no session id.
export function flCaller(...args) {
  const sid = process.env.AR_SESSION || '';
  if (!sid) return '';
  const runs = (args.length >= 1 ? args[0] : arRunsJson(flPrimary() ?? '')) ?? [];
  const run = runs.filter((r) => truthy(r.active) && r.session === sid)[0];
  const id = run === undefined || !truthy(run.id) ? '' : sub(printed(run.id).replace(/\r/g, ''));
  return id ? `run ${id}` : `session ${sid}`;
}

// The lock in JSON is held by CALLER. A run's caller also holds the lock its
// session (AR_SESSION) took. A lock `with` took belongs to that process alone.
export function flIsCaller(json, caller) {
  if (!caller) return false;
  const space = caller.indexOf(' ');
  const kind = space < 0 ? caller : caller.slice(0, space);
  const id = space < 0 ? caller : caller.slice(space + 1);
  const session = process.env.AR_SESSION || '';
  const pid = Number(selfPid());
  const host = hostId();
  return holds(json, (v) => {
    const holderKind = field(field(v, 'holder'), 'kind');
    const holderId = field(field(v, 'holder'), 'id');
    return ((holderKind === kind && holderId === id)
      || (kind === 'run' && session !== '' && holderKind === 'session' && holderId === session))
      && (!has(v, 'with') || (field(field(v, 'with'), 'pid') === pid && field(field(v, 'with'), 'host') === host));
  });
}

export const flBranch = (dir) => gitText(['-C', dir, 'symbolic-ref', '-q', '--short', 'HEAD']);
export const flRev = (dir, ref) => gitText(['-C', dir, 'rev-parse', '-q', '--verify', `${ref}^{commit}`]);

// The process that took a lock with `with` is running; on another host it
// cannot be judged and counts as running.
export function flProcLive(pid, host, start) {
  if (!hostIsSelf(host)) return true;
  if (!/^[0-9]+$/.test(pid)) return false;
  return !holderGone(pid, start);
}

// A file of the run exists, parsed or not.
export function flRunFilePresent(id) {
  const primary = flPrimary();
  if (primary === null) return false;
  if (id === 'legacy') return isFile(`${arStateDir(primary)}/auto-run.json`);
  return isFile(`${arRunDir(primary)}/${id}.json`);
}

// The lock's holder is live: the `with` process of a lock `with` took; else
// the run, active with a live owner session; else the session.
export function flHolderLive(json, given) {
  const runs = given ?? [];
  const [kind, id, w, pid, host, start] = lockFields(json, 6, (v) => [alt(field(field(v, 'holder'), 'kind'), ''),
    alt(field(field(v, 'holder'), 'id'), ''), text(has(v, 'with')), text(alt(field(field(v, 'with'), 'pid'), '')),
    alt(field(field(v, 'with'), 'host'), ''), text(alt(field(field(v, 'with'), 'start'), ''))]);
  if (w === 'true') return flProcLive(pid, host, start);
  if (kind !== 'run') return arRunLive(id);
  const run = runs.filter((r) => r.id === id && truthy(r.active))[0];
  const sid = run === undefined || !truthy(run.session) ? '' : sub(printed(run.session).replace(/\r/g, ''));
  if (sid === '' && !runs.some((r) => r.id === id) && flRunFilePresent(id)) return true;
  return sid !== '' && arRunLive(sid);
}

// The freeing rule for a held lock its holder did not release: frees when the
// lock's checkout has no merge in progress and is on its recorded branch, and
// the base's head is still baseHead, or the lock has no base. failedHead is
// the base's current head (the shell's FL_FAILED_HEAD). Writes nothing.
export function flFrees(json) {
  let failedHead = '';
  const primary = flPrimary();
  if (primary === null) return { frees: false, failedHead };
  let [w, base, baseHead, primaryBranch, checkout, checkoutBranch] = lockFields(json, 6, (v) => [text(has(v, 'with')),
    alt(field(v, 'base'), ''), alt(field(v, 'baseHead'), ''), alt(field(v, 'primaryBranch'), ''), alt(field(v, 'checkout'), ''),
    alt(field(v, 'checkoutBranch'), '')]);
  if (w === 'true' || base === '') return { frees: true, failedHead };
  if (checkout === '') [checkout, checkoutBranch] = [primary, primaryBranch];
  failedHead = flRev(primary, base);
  if (git(['-C', checkout, 'rev-parse', '--git-dir']).status !== 0) return { frees: false, failedHead };
  const merging = git(['-C', checkout, 'rev-parse', '-q', '--verify', 'MERGE_HEAD']).status === 0;
  return { frees: !merging && failedHead === baseHead && flBranch(checkout) === checkoutBranch, failedHead };
}

// flFrees applied: the lock is removed, or failed at the base's current head.
export function flFreeOrFail(json) {
  const file = flFile();
  if (file === null) return 1;
  const { frees, failedHead } = flFrees(json);
  if (!frees) return arPut(file, failed(failedHead));
  try {
    fs.rmSync(fsPath(file), { force: true });
  } catch {
    return 1;
  }
  return 0;
}

// The freeing rule for a held lock whose holder is gone.
export function flSettle(...args) {
  const json = flJson() ?? '';
  if (!json || !holds(json, held)) return 0;
  let runs;
  if (args.length >= 1) runs = args[0];
  else {
    runs = arRunsJson(flPrimary() ?? '');
    if (runs === null) {
      process.stderr.write('finish-lock: could not read the run files; the lock is left as it is\n');
      return 1;
    }
  }
  if (flHolderLive(json, runs)) return 0;
  return flFreeOrFail(json);
}

// The freeing rule for a held lock of the run ID, whatever its liveness.
export function flSettleForRun(id) {
  const json = flJson() ?? '';
  if (!json || !holds(json, (v) => held(v) && field(field(v, 'holder'), 'kind') === 'run' && field(field(v, 'holder'), 'id') === id)) return 0;
  return flFreeOrFail(json);
}

// The lock is failed and records a primaryBranch other than the primary's.
export function flStranded() {
  return flStrandedJson(flJson() ?? '');
}

export function flStrandedJson(json) {
  if (!json || !holds(json, (v) => field(v, 'state') === 'failed')) return false;
  const primaryBranch = raw(json, (v) => alt(field(v, 'primaryBranch'), ''));
  return flBranch(flPrimary() ?? '') !== primaryBranch;
}
