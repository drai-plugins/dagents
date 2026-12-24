// A feature workspace (lib/workspace.sh): one linked worktree a programme (a
// roadmap or an epic register) owns for its whole life, and the lanes cut
// from it. Which workspace a checkout belongs to, whether it is busy, and
// which workspace's programme owns a document.
import fs from 'node:fs';
import { msysVar, spawnFound, toNative } from './paths.mjs';
import { dagentsNameKey, ledgerDone, ledgerPlan, planPrimaryRoot, planTasks } from './plan.mjs';
import { registerCells, registerCovers, registerRows } from './register.mjs';
import { programmeCell, programmeRegisters, programmeSpec } from './roadmap.mjs';
import { arRunsJson, arSameCheckout, sessionGone } from './session.mjs';

const win32 = process.platform === 'win32';
const STATE = '.dagents';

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

// Every git a hook starts is bounded; a timeout
// throws, which the hook's check isolates.
function git(args) {
  const result = spawnFound('git', args, { encoding: 'utf8', timeout: 30000 });
  if (result.error) throw result.error;
  return result;
}

const sub = (text) => text.replace(/\n+$/, '');

// CMD 2>/dev/null
function quiet(fn) {
  const write = process.stderr.write;
  process.stderr.write = () => true;
  try {
    return fn();
  } finally {
    process.stderr.write = write;
  }
}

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

// IFS=SEP read -r with N names of one line: the last takes the rest, less one
// trailing separator after a single field.
function readFields(line, n, sep) {
  const parts = line.split(sep);
  const out = parts.slice(0, n - 1);
  if (parts.length >= n) out.push(parts.length === n + 1 && parts[n] === '' ? parts[n - 1] : parts.slice(n - 1).join(sep));
  while (out.length < n) out.push('');
  return out;
}

// dr_worktree_list git -C DIR: each NUL-terminated field of
// `worktree list --porcelain -z`, the line form where git refuses -z.
function worktreeFields(dir) {
  const z = git(['-C', dir, 'worktree', 'list', '--porcelain', '-z']);
  const fields = z.status === 0 ? z.stdout.split('\0')
    : git(['-C', dir, 'worktree', 'list', '--porcelain']).stdout.replace(/\r/g, '').split('\n');
  return fields.slice(0, -1);
}

const worktrees = (dir) => worktreeFields(dir).filter((f) => f.startsWith('worktree ')).map((f) => f.slice('worktree '.length));

// ---- what jq reads and prints ----------------------------------------------

class JqError extends Error {}

// The one JSON value FILE holds; undefined for none, or one jq cannot parse.
function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(fsPath(file), 'utf8');
  } catch {
    return undefined;
  }
  if (/^[ \t\r\n]*$/.test(text)) return undefined;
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
  if (!isObject(v)) throw new JqError();
  return Object.hasOwn(v, key) ? v[key] : null;
}

const compact = (v) => JSON.stringify(v).replace(/\x7f/g, '\\u007f');
const text = (v) => (typeof v === 'string' ? v : compact(v));
const printed = (v) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2).replace(/\x7f/g, '\\u007f'));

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

// $(_ws_jq -er FILTER < FILE): what it prints, or null where it fails or
// prints nothing. FILTER returns undefined for `empty`.
function jqOut(file, filter) {
  const v = readJson(file);
  if (v === undefined) return null;
  try {
    const out = filter(v);
    return out === undefined ? null : sub(printed(out).replace(/\r/g, ''));
  } catch (error) {
    if (error instanceof JqError) return null;
    throw error;
  }
}

// ---- lib/workspace.sh ------------------------------------------------------

// The basename without .md and without a leading YYYY-MM-DD-.
export function wsSlug(name) {
  const base = basename(name, '.md');
  const match = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-(.+)$/s.exec(base);
  return match ? match[1] : base;
}

// DIR's checkout top level, or null.
export function wsCheckout(dir = '') {
  const result = git(['-C', dir || '.', 'rev-parse', '--show-toplevel']);
  return result.status === 0 ? sub(result.stdout.replace(/\r/g, '')) : null;
}

export const wsSame = arSameCheckout;

export const wsRecord = (top) => `${top || '.'}/${STATE}/sdd/workspace.json`;
export const wsLaneRecord = (top) => `${top || '.'}/${STATE}/sdd/worktree.json`;

// FIELD of TOP's worktree record when it is a lane record: kind made with a
// workspace.
export function wsLaneField(top, key) {
  const file = wsLaneRecord(top);
  if (!isFile(file)) return null;
  return jqOut(file, (v) => {
    if (!(field(v, 'kind') === 'made' && alt(field(v, 'workspace'), null) !== null)) return undefined;
    const value = field(v, key);
    return truthy(value) ? value : undefined;
  });
}

// NAME as a repository-relative document key.
export function wsPlanKey(name, top) {
  const strip = (s, prefix) => (s.startsWith(prefix) ? s.slice(prefix.length) : s);
  let key = name.replace(/\\/g, '/');
  key = strip(key, `${toNative(top)}/`);
  key = strip(key, `${top}/`);
  key = strip(key, './');
  return dagentsNameKey(key);
}

// The workspace top for DIR's checkout: the checkout itself when it holds a
// workspace record, a lane's workspace while that still does; null for none.
export function wsTop(dir = '') {
  const top = wsCheckout(dir);
  if (!top) return null;
  if (isFile(wsRecord(top))) return wsUntrackedRecord(top) ? toNative(top) : null;
  const ws = wsLaneField(top, 'workspace');
  if (!ws) return null;
  return isFile(wsRecord(ws)) && wsUntrackedRecord(ws) ? ws : null;
}

// TOP's workspace record is not one the repository tracks: only workspace
// create writes a record, and a cloned one could name any branch as the
// target of every finish.
export function wsUntrackedRecord(top) {
  return git(['-C', top, 'ls-files', '--error-unmatch', '--', wsRecord(top)]).status !== 0;
}

// The plan a lane checkout was made for.
export function wsLanePlan(dir = '') {
  const top = wsCheckout(dir);
  return top ? wsLaneField(top, 'madeFor') : null;
}

// The record's path when DIR's workspace record exists but names no
// programme, as while it is being rewritten; null otherwise.
export function wsUnreadable(dir = '') {
  if (dir && !isFile(wsRecord(dir)) && !isFile(wsLaneRecord(dir))) return null;
  const ws = wsTop(dir || '.');
  if (ws === null) return null;
  const file = wsRecord(ws);
  const v = readJson(file);
  if (v !== undefined) {
    try {
      const programme = field(v, 'programme');
      if (typeof programme === 'string' && programme.length > 0) return null;
    } catch (error) {
      if (!(error instanceof JqError)) throw error;
    }
  }
  return file;
}

// One field of the workspace record, or null. The callers read only a record
// that exists, so the shell's redirect error for a missing one never occurs.
export function wsGet(key, top = '') {
  const t = top || wsTop();
  if (!t) return null;
  return jqOut(wsRecord(t), (v) => {
    const value = field(v, key);
    return truthy(value) ? text(value) : undefined;
  });
}

// The ledger's plan is unfinished: completed.md beside the plan does not
// record it, and a task of the plan, or the plan itself, is missing its
// complete line.
export function wsLedgerOpen(file, top) {
  const plan = ledgerPlan(file);
  if (!plan) return false;
  const key = wsPlanKey(plan, top);
  const target = `${top}/${key}`;
  const index = `${dirname(target)}/completed.md`;
  if (isFile(index)) {
    let body = '';
    try {
      body = fs.readFileSync(fsPath(index), 'utf8');
    } catch {}
    if (body.replace(/\r/g, '').includes(`\`${key}\``)) return false;
  }
  if (!isFile(target)) return true;
  const done = ledgerDone(file);
  let n = 0;
  for (const line of planTasks(target)) {
    const num = line.split('\t')[0];
    if (!num) continue;
    n += 1;
    if (!done.includes(num)) return true;
  }
  return n === 0;
}

// BRANCH is the one a plan is cut on in place. The slug matches as text, as
// the shell's quoted slug does.
export function wsOwnBranch(branch, plan) {
  const slug = wsSlug(plan).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^(plan|auto)/${slug}(-[0-9]+)?$`, 's').test(branch);
}

// One reason line when CHECKOUT, a workspace or a lane, is busy; null when
// idle. Each EXCEPT plan's own ledger, branch and auto run do not count.
export function wsBusy(checkout, ...except) {
  const top = wsCheckout(checkout);
  if (!top) return null;
  let keys = '\n';
  for (const e of except) if (e) keys += `${wsPlanKey(e, top)}\n`;
  const [want, what] = isFile(wsRecord(top)) ? [wsGet('branch', top) ?? '', 'workspace branch'] : [wsLaneField(top, 'branch') ?? '', 'lane branch'];
  const branch = sub(git(['-C', top, 'branch', '--show-current']).stdout.replace(/\r/g, ''));
  if (branch !== want && !keys.split('\n').some((k) => k && wsOwnBranch(branch, k))) return `off the ${what} (on ${branch || 'detached'})`;
  const sdd = `${top}/${STATE}/sdd`;
  let names = [];
  try {
    names = fs.readdirSync(fsPath(sdd)).filter((name) => !name.startsWith('.')).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  } catch {}
  for (const name of names) {
    const f = `${sdd}/${name}/progress.md`;
    if (!isFile(f)) continue;
    const plan = ledgerPlan(f);
    if (!plan || keys.includes(`\n${wsPlanKey(plan, top)}\n`)) continue;
    if (wsLedgerOpen(f, top)) return `plan ${plan} has an unfinished ledger`;
  }
  // Runs that cannot be read may hold this checkout: that is busy, not idle.
  const runs = quiet(() => arRunsJson(planPrimaryRoot(top) ?? ''));
  if (runs === null) return `the auto runs of ${planPrimaryRoot(top) ?? ''} cannot be read`;
  let rows = '';
  for (const run of runs) {
    if (!truthy(run.active)) continue;
    try {
      rows += `${join([run.id, alt(run.session, ''), alt(run.workspace, ''), alt(run.plan, '')], '\x1f')}\n`;
    } catch (error) {
      if (!(error instanceof JqError)) throw error;
      process.stderr.write(`jq: error (at <stdin>:1): ${error.message}\n`);
      break;
    }
  }
  for (const row of rows.replace(/\r/g, '').split('\n').slice(0, -1)) {
    const [id, sid, ws, plan] = readFields(row, 4, '\x1f');
    if (!id || !wsSame(ws, top)) continue;
    if (plan && keys.includes(`\n${wsPlanKey(plan, top)}\n`)) continue;
    if (sessionGone(sid) !== null) continue;
    return `auto run ${id} is active here`;
  }
  return null;
}

// "<lane top>\t<plan>\t<branch>" for each lane of TOP.
export function wsLanes(top) {
  return worktrees(top).filter((wt) => wsSame(wsLaneField(wt, 'workspace') ?? '', top))
    .map((wt) => `${toNative(wt)}\t${wsLaneField(wt, 'madeFor') ?? ''}\t${wsLaneField(wt, 'branch') ?? ''}`);
}

// Each workspace top of the repository, or null outside one.
export function wsAll(primary = '') {
  const p = primary || planPrimaryRoot('.');
  if (!p) return null;
  return worktrees(p).filter((wt) => isFile(wsRecord(wt))).map(toNative);
}

// PATH as a document key relative to the checkout TOP.
export const wsRel = (top, path) => wsPlanKey(path, top);

// "<kind>\t<key>" for everything the programme of workspace TOP owns:
// register, spec (a covered or assigned spec) and plan (an assigned plan),
// each as a document key; null when the record cannot be read.
export function wsOwned(top) {
  const programme = wsGet('programme', top);
  return programme === null ? null : wsOwnedProg(top, programme);
}

// The same for a programme read in ROOT.
export function wsOwnedProg(top, programme) {
  const out = [`programme\t${dagentsNameKey(programme)}`];
  for (const reg of programmeRegisters(top, programme)) {
    if (!reg) continue;
    out.push(`register\t${wsRel(top, reg)}`);
    if (!isFile(reg)) continue;
    for (const cov of registerCovers(reg)) out.push(`spec\t${dagentsNameKey(cov)}`);
    for (const row of registerRows(reg)) {
      const cell = programmeCell(readFields(registerCells(row), 6, '\x1f')[2]);
      if (!cell) continue;
      const a = dagentsNameKey(cell);
      out.push(isFile(`${top}/${a}`) && planTasks(`${top}/${a}`).length > 0 ? `plan\t${a}` : `spec\t${a}`);
    }
  }
  return out;
}

// The owned set names the plan KEY, or the Spec of the plan FILE.
export function wsOwnsPlan(owned, key, file) {
  if (owned.includes(`plan\t${key}`)) return true;
  const spec = isFile(file) ? programmeSpec(file) : '';
  return spec !== '' && owned.includes(`spec\t${dagentsNameKey(spec)}`);
}

// The workspace whose programme owns PATH: { out, status } as the shell
// prints and returns them; status 3 names a workspace whose record cannot be
// read, which may own PATH.
export function wsOwner(kind, path, primary = '') {
  if (!['spec', 'register', 'plan', 'programme'].includes(kind)) return { out: null, status: 2 };
  const p = primary || planPrimaryRoot('.');
  if (!p) return { out: null, status: 1 };
  const here = wsCheckout('.') ?? '';
  for (const ws of wsAll(p) ?? []) {
    if (!ws) continue;
    // A path into this workspace names its document the same as a key.
    const key = wsPlanKey(wsPlanKey(path, ws), here || '.');
    const owned = wsOwned(ws);
    if (owned === null) return { out: ws, status: 3 };
    let hit;
    if (kind === 'programme') hit = owned.includes(`programme\t${key}`);
    else if (kind === 'register') hit = owned.includes(`register\t${key}`) || owned.includes(`programme\t${key}`);
    else if (kind === 'spec') hit = owned.includes(`spec\t${key}`);
    else hit = wsOwnsPlan(owned, key, isFile(path) ? path : `${ws}/${key}`);
    if (hit) return { out: ws, status: 0 };
  }
  return { out: null, status: 1 };
}

// The refusal line when a workspace owns PATH and the caller's checkout is
// neither it nor one of its lanes; null otherwise.
export function wsOutside(kind, path) {
  const { out: owner, status } = wsOwner(kind, path);
  if (status === 3) return `cannot read the record of workspace ${owner}, which may own ${path}; repair ${wsRecord(owner)} first`;
  if (status !== 0) return null;
  const here = wsTop('.');
  if (here !== null && wsSame(here, owner)) return null;
  return `${path} belongs to the programme of workspace ${owner} (${wsGet('programme', owner) ?? ''}); run this there`;
}
