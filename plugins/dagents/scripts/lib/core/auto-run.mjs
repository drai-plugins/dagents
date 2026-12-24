// auto-run, every subcommand: scripts/auto-run is only the node entry that
// runs main(argv) here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  ctxLine, ctxPlanMode, ctxPrimaryRoot, subshell,
} from './context.mjs';
import { failAt, isoNow, now } from './env.mjs';
import { flCaller, flFile, flIsCaller, flJson, flSettle, flSettleForRun, flState } from './finish-lock.mjs';
import { lockBase, replace } from './lock.mjs';
import { msysVar, nativePaths, spawnFound, strerror, toNative } from './paths.mjs';
import {
  ExitError, basenameOf, dagentsDocsRoot, dagentsHandoffFiles, dagentsName, dagentsResolve, dagentsStoresInit, planLedger,
  planLedgerAny, planLocate,
} from './plan.mjs';
import { registerField } from './register.mjs';
import { specPlanFiles } from './route.mjs';
import {
  arBeatAge, arBlockers, arBound, arCreate, arDirLocked, arFilePrimary, arGet, arHere, arInPrimary, arLockNotice,
  arLockRefusal, arPath, arPathCache, arPluginRoot, arPluginVersion, arPrimaryRoot, arPut, arRefusal, arRunDir, arRunId,
  arRunLive, arRunPrimary, arRunsJson, arSameCheckout, arSettleWorkspace, arState, arUpdate, arUseFile, arVersionCheck,
  arWriteOk, AR_BEAT_SECONDS, fsPath, jqCompare, jqPretty, lockedStatus, rawField, readJson, sameFile, sessionDead,
  sessionGone, sessionSafe,
} from './session.mjs';
import { planRoots, target as nextStepTarget } from './next-step.mjs';
import { umMark, umMarkRequest, umPlanRel } from './usage-marker.mjs';
import { wsGet, wsLanePlan, wsOutside, wsTop } from './workspace.mjs';

const USAGE = `usage: auto-run [--session ID] start --spec P [--register R] [--isolation worktree|in-place] [--force]
       auto-run [--session ID] resume [--run ID]
       auto-run list
       auto-run [--session ID] cd-prefix [--dir DIR]
       auto-run [--session ID] status | pending | task-complete | resumed | switch | stalled | carried
       auto-run [--session ID] setup-branch NAME
       auto-run [--session ID] compacted [--seconds N]
       auto-run [--session ID] attach --plan P
       auto-run [--session ID] phase spec|plan|execute|final|finish
       auto-run [--session ID] clear [--phase]
       auto-run [--session ID] rebind --to ID --run RUN
       auto-run [--session ID] failure [--reason TEXT]
       auto-run [--session ID] decision add --id ID --question Q [--options O] [--opus-reason R] [--task N]
       auto-run [--session ID] decision list | decision clear [--id ID]
       auto-run [--session ID] ruling add TEXT | ruling list
       auto-run [--session ID] stop [--reason TEXT] | stop --stale [--dead] [--run ID]... [--dry-run]
       auto-run [--session ID] review-skip FAMILY [--until EPOCH] | review-skipped FAMILY
       auto-run [--session ID] api-error [--clear]
       auto-run [--session ID] total compactionSeconds|holds|stalls|apiErrors|reconcilePrompts|panelFailures
       auto-run [--session ID] counters
pending prints clear, resume, switch or none.
clear --phase is for a phase transition (the switch, finishing, or a plan that
      left inline mode before this change: a ledger executing-plans' recovery.md
      sends to subagent-driven-development) and never a self-resume; a plain
      clear is one, and the run stops (exit 5) at the third in a row without a
      completed task (execute) or without progress (other phases), or at the
      sixth in one phase outside execute.
stop --stale stops every run here whose owner session is gone, from any
      session but never the caller's own, and prints each one's pending
      decisions and rulings; exit 3 when no owner is gone.
      --dead stops only runs whose owner is surely dead (session_dead).
      --run ID considers only the runs named; one whose beat is unreadable stays,
      and an ID that names no run is said on stderr.
      --dry-run prints what it would stop and changes nothing.
cd-prefix prints "cd '<checkout>' && " when the run's checkout (or DIR) is
      outside the directory this session started in, and nothing otherwise;
      with --dir it needs no run. The checkout must be a top-level checkout
      of the working directory's repository: otherwise exit 4 and no cd. The
      cd names git's top level.
list prints one line per run of this repository: its id, state, phase,
      isolation, owner session and liveness, workspace and spec.
resume resumes the stopped run whose workspace (its home while it has none)
      is this checkout, or the run --run names; exit 4 lists the candidates.
api-error counts a turn that ended on an API error; the tenth in a row stops
      the run (exit 5). --clear and task-complete reset the count.
total adds one to a run total of an active run, bound or not (hooks book
      them); counters prints the totals, bound or not.
review-skipped exits 0 while the review family is skipped after a quota
      failure (review-skip records one), 1 when it is not.
Exit: 0 done; 1 failed (no handoff file, or node failed); 2 usage; 3 no run bound to this session;
      4 refused; 5 the run stopped.
`;

const out = (text) => process.stdout.write(text);
const warn = (text) => process.stderr.write(`${text}\n`);

function usage() {
  process.stderr.write(USAGE);
  return 2;
}

// ---- what jq reads and prints ----------------------------------------------

// A // B
const alt = (v, fallback) => (v === undefined || v === null || v === false ? fallback : v);
const field = (state, key) => (Object.hasOwn(state, key) ? state[key] : null);

// jq's text for a value in \(…): a string raw, anything else as jq -c prints it.
function jqText(v) {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'object') return JSON.stringify(v).replace(/\x7f/g, '\\u007f');
  return String(v);
}

// jq's length; undefined where jq fails (a boolean has none).
function jqLength(v) {
  if (v === null) return 0;
  if (typeof v === 'boolean') return undefined;
  if (typeof v === 'number') return Math.abs(v);
  if (typeof v === 'string') return [...v].length;
  return Array.isArray(v) ? v.length : Object.keys(v).length;
}

// ---- the subcommands --------------------------------------------------------

// The action the run waits on: clear, resume or switch. Anything else a state
// file holds, as one written before compactions stopped being booked, is none.
function pendingOf(state) {
  const pending = field(state, 'pending');
  return pending === 'clear' || pending === 'resume' || pending === 'switch' ? pending : null;
}

// ar_status: the run's line, null where jq fails on the state.
function statusLine(state) {
  const f = (key) => field(state, key);
  const decisions = jqLength(f('decisions'));
  if (decisions === undefined) return null;
  return `auto run: ${jqText(f('phase'))} — pending ${pendingOf(state) ?? 'none'}`
    + ` — ${jqText(f('compactions'))} compactions — ${jqText(alt(jqField(alt(f('totals'), {}), 'resumes'), 0))} resumes — ${decisions} pending decisions`
    + ` — spec ${jqText(f('spec'))} — plan ${jqText(alt(f('plan'), 'none'))} — base ${jqText(alt(f('base'), 'none'))}`
    + ` — register ${jqText(f('register'))} — isolation ${jqText(alt(f('isolation'), 'worktree'))}`
    + `${alt(f('branch'), null) !== null ? ` — branch ${jqText(f('branch'))}` : ''}${f('setupDue') === true ? ' — setup due' : ''}`;
}

function status(args) {
  if (args.length !== 0) return usage();
  if (!arBound()) {
    warn('auto-run: no auto run is bound to this session');
    return 3;
  }
  return arStatus();
}

// ar_status: the run's line.
function arStatus() {
  const state = arState();
  if (state === null) return 1;
  const line = statusLine(state);
  if (line === null) return 5;
  // jq -r … | tr -d '\r'
  out(`${line}\n`.replace(/\r/g, ''));
  return 0;
}

// ---- the read-only subcommands ---------------------------------------------

function bound() {
  if (arBound()) return true;
  warn('auto-run: no auto run is bound to this session');
  return false;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// .KEY: null on null, undefined (jq's error) on a value that has no keys.
function jqField(v, key) {
  if (v === null) return null;
  return isObject(v) ? field(v, key) : undefined;
}

// .[]: an array's elements, an object's values; undefined where jq fails.
function jqEach(v) {
  if (Array.isArray(v)) return v;
  return isObject(v) ? Object.values(v) : undefined;
}

// jq -r's text for one output: a string raw, anything else as jq prints it.
const rawText = (v) => (typeof v === 'string' ? v : jqPretty(v).replace(/\n$/, ''));
// jq -c's text for one output.
const compactText = (v) => JSON.stringify(v).replace(/\x7f/g, '\\u007f');

// jq's lines through tr -d '\r'.
function print(lines) {
  out(lines.map((line) => `${line}\n`).join('').replace(/\r/g, ''));
}

// What a pipeline from ar_state prints: a state that is gone fails it
// (status 1) with nothing printed.
function fromState(each) {
  const state = arState();
  if (state === null) return 1;
  const lines = [];
  const rc = each(state, lines);
  print(lines);
  return rc;
}

function pendingCmd(args) {
  if (args.length !== 0) return usage();
  if (!bound()) return 3;
  return fromState((state, lines) => {
    lines.push(pendingOf(state) ?? 'none');
    return 0;
  });
}

// ---- the calls a hook makes in process ---------------------------------------

// FN as the command runs it for a hook: ROOT in place of the working
// directory, SESSION of --session, and NATIVE for a caller whose paths are
// all native. dagents resolves runs only in the working directory's
// repository and prints no budget line, so the resolveLocal and noBudgetLine
// options change nothing here. An option left undefined keeps what the
// process has. The version check runs as the command runs it, except for
// stop. What FN prints is kept from the hook's own output: [FN's value, its
// stdout, its stderr].
function scoped({ root, session, native = false }, fn, { versionCheck = true } = {}) {
  const vars = { AR_SESSION: session ?? process.env.AR_SESSION ?? process.env.CLAUDE_CODE_SESSION_ID ?? '' };
  for (const name of ['AR_RUN_FILE', 'AR_RUN_FILE_SESSION']) vars[name] = process.env[name];
  const kept = Object.fromEntries(Object.keys(vars).map((name) => [name, process.env[name]]));
  const cwd = process.cwd();
  const said = { out: '', err: '' };
  const { write: outWrite } = process.stdout;
  const { write: errWrite } = process.stderr;
  const set = (values) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  try {
    set(vars);
    process.stdout.write = (text) => { said.out += text; return true; };
    process.stderr.write = (text) => { said.err += text; return true; };
    if (root !== undefined) process.chdir(root);
    const value = (native ? nativePaths : (f) => f())(() => {
      arPathCache();
      if (versionCheck) arVersionCheck();
      return fn();
    });
    return [value, said.out, said.err];
  } finally {
    process.stdout.write = outWrite;
    process.stderr.write = errWrite;
    if (root !== undefined) process.chdir(cwd);
    set(kept);
  }
}

// The bound run's pending action, 'none' with none, or null when no run is
// bound to SESSION (the command's exit 3).
export function pending(options = {}) {
  const [rc, printed] = scoped(options, () => pendingCmd([]));
  return rc === 0 ? sub(printed) : null;
}

// (.KEY // [])[] printed by TEXT, each line; 5 where jq fails.
function listed(key, text) {
  return fromState((state, lines) => {
    const items = jqEach(alt(field(state, key), []));
    if (items === undefined) return 5;
    for (const item of items) lines.push(text(item));
    return 0;
  });
}

const DECISION_FLAGS = { '--id': 'id', '--question': 'question', '--options': 'options', '--opus-reason': 'opus', '--task': 'task' };

function decision(args) {
  if (args.length < 1) return usage();
  const [subcommand, ...rest] = args;
  if (subcommand === 'list') {
    if (rest.length !== 0) return usage();
    if (!bound()) return 3;
    return listed('decisions', compactText);
  }
  if (subcommand === 'add') {
    const given = { id: '', question: '', options: '', opus: '', task: '' };
    for (let i = 0; i < rest.length; i += 2) {
      if (i + 1 >= rest.length || !Object.hasOwn(DECISION_FLAGS, rest[i])) return usage();
      given[DECISION_FLAGS[rest[i]]] = rest[i + 1];
    }
    if (!given.id || !given.question) return usage();
    if (!bound()) return 3;
    for (const key of Object.keys(given)) given[key] = jqArgPath(given[key]);
    return arUpdate((s) => {
      s.decisions = [...jqEach(alt(s.decisions, [])).filter((d) => !jqIs(jqField(d, 'id'), given.id)), {
        id: given.id, question: given.question, options: given.options, opusReason: given.opus,
        task: given.task === '' ? null : given.task,
      }];
      return s;
    });
  }
  if (subcommand === 'clear') {
    let id;
    if (rest.length === 0) id = '';
    else if (rest.length === 2 && rest[0] === '--id') id = jqArgPath(rest[1]);
    else return usage();
    if (!bound()) return 3;
    return arUpdate((s) => {
      s.decisions = id ? jqEach(alt(s.decisions, [])).filter((d) => !jqIs(jqField(d, 'id'), id)) : [];
      return s;
    });
  }
  return usage();
}

// ruling add TEXT as the command makes it: ok, or the refusal it prints on
// stderr as error, its trailing newlines cut as $(…) cuts them.
export function rulingAdd({ text, ...options }) {
  const [rc, , said] = scoped(options, () => ruling(['add', text]));
  return { ok: rc === 0, error: rc === 0 ? '' : sub(said) };
}

function ruling(args) {
  if (args.length === 2 && args[0] === 'add') {
    if (!args[1]) return usage();
    if (!bound()) return 3;
    return arUpdate((s) => {
      s.rulings = [...jqEach(alt(s.rulings, [])), jqArgPath(args[1])];
      return s;
    });
  }
  if (args.length !== 1 || args[0] !== 'list') return usage();
  if (!bound()) return 3;
  return listed('rulings', rawText);
}

// counters, bound or not: any failure reads as no run in this checkout.
function counters(args) {
  if (args.length !== 0) return usage();
  const state = arState();
  const lines = [];
  let ok = state !== null;
  if (ok) {
    const t = alt(field(state, 'totals'), {});
    if (!isObject(t)) {
      ok = false;
    } else {
      const total = (key) => jqText(alt(field(t, key), 0));
      lines.push(`compactions: ${jqText(alt(field(state, 'compactions'), 0))} (${total('compactionSeconds')} s)`,
        `resumes: ${total('resumes')}`, `holds: ${total('holds')}`, `stalls: ${total('stalls')}`, `API errors: ${total('apiErrors')}`,
        `reconcile prompts: ${total('reconcilePrompts')}`, `panel failures: ${total('panelFailures')}`);
      const m = field(state, 'mismatch');
      if (m !== null) {
        if (isObject(m)) {
          const f = (key) => jqText(field(m, key));
          lines.push(`version mismatch: ${f('run')} at ${f('root')} vs ${f('call')} at ${f('callRoot')}`);
        } else {
          ok = false;
        }
      }
    }
  }
  print(lines);
  if (ok) return 0;
  warn('auto-run: no auto run in this checkout');
  return 3;
}

// jq's join: null as nothing, a string raw, anything else as JSON.
const joinText = (v) => (v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));

// list: one line per run of this repository, oldest first, read back as
// the shell's read loop splits jq's lines.
function list(args) {
  if (args.length !== 0) return usage();
  const runs = arRunsJson();
  if (runs === null) return 1;
  out(listLines(runs).map((line) => `${line}\n`).join(''));
  return 0;
}

// listLines: the list line of each run in RUNS.
function listLines(runs) {
  const sorted = [...runs].sort((a, b) => jqCompare(alt(a.startedAt, ''), alt(b.startedAt, '')));
  const text = sorted.map((run) => {
    const stopped = alt(run.stopped, '');
    const state = run.active ? 'active' : typeof stopped === 'string' && stopped === '' ? 'finished' : 'stopped';
    return [run.id, state, alt(run.phase, 'none'), alt(run.isolation, 'none'), alt(run.session, ''),
      alt(run.workspace, ''), alt(run.spec, 'none')].map(joinText).join('\x1f');
  }).join('\n').replace(/\r/g, '');
  const lines = [];
  for (const line of text === '' ? [] : text.split('\n')) {
    const parts = line.split('\x1f');
    const [id = '', state = '', phase = '', iso = '', sid = '', ws = ''] = parts;
    if (!id) continue;
    const live = arRunLive(sid) ? 'live' : 'gone';
    lines.push(`${id} — ${state} — phase ${phase} — isolation ${iso} — session ${[...sid].slice(0, 8).join('')} ${live}`
      + ` — workspace ${ws || 'none'} — spec ${parts.slice(6).join('\x1f')}`);
  }
  return lines;
}

const quote = (s) => `'${s.replace(/'/g, "'\\''")}'`;

// arCheckout: where the run's steps run — its recorded workspace while that
// exists, else the worktree holding the plan's ledger, else the run's primary.
function arCheckout() {
  const primary = arRunPrimary();
  if (primary === null) return null;
  const ws = get('workspace');
  if (ws && isDir(ws)) return ws;
  const plan = get('plan');
  if (plan) {
    let found = null;
    try {
      found = quiet(() => planLedgerAny(primary, plan));
    } catch (error) {
      if (!(error instanceof ExitError)) throw error;
    }
    if (found !== null && found[1]) return found[1];
  }
  return primary;
}

// checkoutTop: CHECKOUT's top level, as a native path, when CHECKOUT is
// PRIMARY's repository's main checkout or one of its linked worktrees, at its
// top; else null, naming both. A directory posing as a git dir (it names the
// common dir and itself as its work tree) has itself as its git dir, which is
// neither the common dir nor one of its worktrees.
function checkoutTop(checkout, primary) {
  const revParse = (dir, args) => git(['-C', toNative(dir), 'rev-parse', ...args], { quietErr: true }).stdout.replace(/\r/g, '');
  const [top = '', common = '', gitdir = ''] = sub(revParse(checkout,
    ['--show-toplevel', '--path-format=absolute', '--git-common-dir', '--absolute-git-dir'])).split('\n');
  const pcommon = sub(revParse(primary, ['--path-format=absolute', '--git-common-dir']));
  const slash = gitdir.lastIndexOf('/');
  const gitdirUp = slash < 0 ? gitdir : gitdir.slice(0, slash);
  if (top && arSameCheckout(top, checkout) && common && pcommon && sameFile(common, pcommon)
      && gitdir && (sameFile(gitdir, common) || sameFile(gitdirUp, `${common}/worktrees`))) return toNative(top);
  warn(`auto-run: ${checkout.replace(/[\x00-\x1f\x7f]/g, ' ')} is not a checkout of ${primary}`);
  return null;
}

// cdPrefixText: "cd '<DIR>' && " when DIR (the run's checkout by default) is
// outside the directory the caller's session started in; nothing when inside
// it or when that directory is unknown. The cd names git's top level of DIR,
// which must be a top-level checkout of the working directory's repository;
// otherwise null and no cd.
function cdPrefixText(dir) {
  const sid = process.env.AR_SESSION || process.env.CLAUDE_CODE_SESSION_ID || '';
  const rec = `${msysVar('HOME') || ''}/.claude/dagents/sessions/by-id/${sessionSafe(sid)}.json`;
  if (!isFile(rec)) return '';
  let record;
  try {
    record = JSON.parse(fs.readFileSync(fsPath(rec), 'utf8'));
  } catch {
    return '';
  }
  // .cwd // empty | strings
  const value = jqField(record, 'cwd');
  if (value === undefined || typeof value !== 'string') return '';
  let cwd = sub(value.replace(/\r/g, ''));
  if (!cwd) return '';
  const checkout = dir || arCheckout();
  if (!checkout) return '';
  cwd = toNative(cwd);
  const spelled = toNative(checkout);
  if (spelled === cwd || spelled.startsWith(`${cwd}/`)) return '';
  // Another spelling of the same directory (an 8.3 short name under Git Bash,
  // a symlink) matches by identity: the checkout or one of its parents.
  if (isDir(cwd)) {
    let d = checkout;
    while (d) {
      // A bare drive is its root to MSYS; node would stat its own working
      // directory on that drive.
      if (sameFile(win32 && /^[A-Za-z]:$/.test(d) ? `${d}/` : d, cwd)) return '';
      const i = d.lastIndexOf('/');
      const up = i < 0 ? d : d.slice(0, i);
      if (up === d) break;
      d = up;
    }
  }
  const primary = arPrimaryRoot();
  if (!primary) {
    warn(`auto-run: no repository to check ${checkout.replace(/[\x00-\x1f\x7f]/g, ' ')} against`);
    return null;
  }
  const top = checkoutTop(checkout, primary);
  return top === null ? null : `cd ${quote(top)} && `;
}

function cdPrefixCmd(args) {
  if (!(args.length === 0 || (args.length === 2 && args[0] === '--dir' && args[1]))) return usage();
  // A named directory needs no run: the pane's Resume button asks from a
  // session that owns none.
  if (args.length !== 2 && !bound()) return 3;
  const text = cdPrefixText(args[1] || '');
  if (text === null) return 4;
  out(text);
  return 0;
}

// The bound run's cd prefix, or '' where the command prints none or fails.
export function cdPrefix(options = {}) {
  const [rc, printed] = scoped(options, () => cdPrefixCmd([]));
  return rc === 0 ? printed : '';
}

// reviewSkipped: 0 while FAMILY's recorded skip lasts, 1 when it does
// not, 5 where jq fails on the state.
function reviewSkipped(args) {
  if (args.length !== 1 || !args[0]) return usage();
  if (!bound()) return 3;
  const state = arState();
  if (state === null) return 4;
  const items = jqEach(alt(field(state, 'reviewSkips'), []));
  if (items === undefined) return 5;
  const at = now();
  for (const item of items) {
    const family = jqField(item, 'family');
    if (family === undefined) return 5;
    if (typeof family !== 'string' || family !== jqArgPath(args[0])) continue;
    const until = jqField(item, 'until');
    if (until === undefined) return 5;
    if (until === null || jqCompare(until, at) > 0) return 0;
  }
  return 1;
}

// $(…) cuts every trailing newline.
const sub = (text) => text.replace(/\n+$/, '');
const jqIs = (v, text) => typeof v === 'string' && v === text;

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

function stat(file) {
  try {
    return fs.statSync(fsPath(file));
  } catch {
    return null;
  }
}

// arWsIsolation ISOLATION: in-place in a feature workspace, which runs in
// place, else ISOLATION.
function arWsIsolation(isolation) {
  if (isolation === 'worktree') {
    const ws = quiet(() => wsTop('.'));
    if (ws) {
      warn(`auto-run: ${ws} is a feature workspace; isolation in-place`);
      return 'in-place';
    }
  }
  return isolation;
}

// ---- the subcommands that start, resume, bind and stop a run ---------------

const NO_SESSION = 'auto-run: no session id; CLAUDE_CODE_SESSION_ID is unset and no --session was given';
const AR_RESUME_CAP = 3;
const AR_RESUME_CEILING = 6;
const win32 = process.platform === 'win32';
const sessionId = () => process.env.AR_SESSION || '';
const isFile = (file) => Boolean(stat(file)?.isFile());
const isDir = (dir) => Boolean(stat(dir)?.isDirectory());
// ar_get through ar_jq: \r taken out, trailing newlines cut.
const get = (key) => sub((arGet(key) ?? '').replace(/\r/g, ''));
const first8 = (s) => Array.from(s).slice(0, 8).join('');

// rm -f FILE, or rm -rf for a directory: false, with rm's message, where it fails.
function remove(file) {
  try {
    fs.rmSync(fsPath(file), { force: true, recursive: true });
    return true;
  } catch (error) {
    warn(`rm: cannot remove '${file}': ${strerror(error)}`);
    return false;
  }
}

// git as the shell calls it: stderr shown, or dropped with QUIET.
function git(args, { cwd, quietErr = false } = {}) {
  const result = spawnFound('git', args, {
    encoding: 'utf8', cwd: cwd === undefined ? undefined : fsPath(cwd), stdio: ['ignore', 'pipe', quietErr ? 'ignore' : 'inherit'],
  });
  if (result.error) throw result.error;
  return result;
}

// FN with the environment variables of VARS set, then put back.
function withEnv(vars, fn) {
  const kept = {};
  for (const [key, value] of Object.entries(vars)) {
    kept[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(kept)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

// A value handed to jq.exe as an argument: MSYS rewrites a POSIX path to its
// Windows spelling unless MSYS_NO_PATHCONV is set.
function jqArgPath(value) {
  if (!win32 || process.env.MSYS_NO_PATHCONV !== undefined || !value.startsWith('/') || value.startsWith('//')) return value;
  return toNative(value);
}

// dr_date +%Y-%m-%d: the local date, of DAGENTS_NOW when set.
function localDate() {
  const d = new Date(now() * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// jq's fromdateiso8601, null where it fails.
function fromIso(v) {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/.exec(v);
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) / 1000 : null;
}

// The update arStop and arStopFile make; arStopFile's also keeps BY, the
// stopping session, as stoppedBy, and deletes the field when BY is empty.
const stopUpdate = (reason, kind, at, by) => (state) => {
  state.active = false;
  state.stopped = reason === '' ? null : jqArgPath(reason);
  state.pending = null;
  state.stoppedAt = at;
  state.stoppedKind = kind === '' ? null : kind;
  if (by === '') delete state.stoppedBy;
  else if (by !== undefined) state.stoppedBy = jqArgPath(by);
  return state;
};

// arStopFile: stop the run in FILE whoever owns it, under the file's lock,
// and settle a held finish lock of the run. STOPPER is kept as stoppedBy.
// SAID is printed once the stop is written, before the settle, so a caller
// killed while git settles the lock still said the stop. The caller holds the
// run directory's lock.
function arStopFile(file, reason, kind = '', stopper = '', said = '') {
  const rc = lockedStatus(file, () => arPut(file, stopUpdate(reason, kind, isoNow(), stopper)));
  if (rc !== 0) return rc;
  if (said) out(`${said}\n`);
  if (withEnv({ AR_LOCK_PRIMARY: arFilePrimary(file) }, () => flSettleForRun(arRunId(file))) !== 0) {
    warn(`auto-run: could not settle the finish lock of run ${arRunId(file)}; see finish-lock status`);
  }
  return 0;
}

// settleRunLock: a held finish lock of the run in FILE settled, under
// its primary's run directory lock; a failure is said.
function settleRunLock(file) {
  if (!file) return 0;
  const primary = arFilePrimary(file);
  if (!isFile(flFile(primary))) return 0;
  const id = arRunId(file);
  const rc = withEnv({ AR_LOCK_PRIMARY: primary }, () => arDirLocked(() => flSettleForRun(id)));
  if (rc !== 0) warn(`auto-run: could not settle the finish lock of run ${id}; see finish-lock status`);
  return 0;
}

function arStop(reason, kind = '') {
  const path = arPath() ?? '';
  const rc = arUpdate(stopUpdate(reason, kind, isoNow()));
  if (rc !== 0) return rc;
  return settleRunLock(path);
}

// ownRun: refusal a for the session's active run in PRIMARY, or with
// FORCE its stop. The caller holds PRIMARY's directory lock.
function ownRun(primary, force) {
  const runs = arRunsJson(primary);
  if (runs === null) return 1;
  const mine = runs.find((run) => run.session === sessionId() && run.active);
  const file = mine === undefined ? '' : sub(jqText(mine.file).replace(/\r/g, ''));
  if (!file) return 0;
  if (force !== '1') {
    warn(`auto-run: this session already owns an active auto run (${rawField(file, 'spec').replace(/\r/g, '')}); stop it with auto-run stop, or pass --force`);
    return 4;
  }
  return arStopFile(file, 'replaced by a new start');
}

// The lines of a `[…] | join("\u001f")` read back by `read -r a b … rest`.
function joined(rows) {
  const text = rows.map((row) => row.map(joinText).join('\x1f')).join('\n').replace(/\r/g, '');
  return text === '' ? [] : text.split('\n').map((line) => line.split('\x1f'));
}
const rest = (parts, n) => parts.slice(n).join('\x1f');

// ---- start ------------------------------------------------------------------

// sweepRuns: retention. The caller holds the run directory's lock.
function sweepRuns() {
  const primary = process.env.AR_LOCK_PRIMARY || arPrimaryRoot();
  if (!primary) return 1;
  const runs = arRunsJson(primary);
  if (runs === null) return 1;
  if (runs.length === 0) return 0;
  const at = now();
  const rows = runs.map((run) => {
    const t = fromIso(alt(run.stoppedAt, ''));
    const kind = run.active ? 'active' : alt(run.stopped, '') === '' ? 'finished' : 'stopped';
    return [run.file, kind, run.active || t === null ? '' : String(Math.floor(at - t)), alt(run.session, '')];
  });
  for (const parts of joined(rows)) {
    const [file = '', kind = ''] = parts;
    let age = parts[2] ?? '';
    const sid = rest(parts, 3);
    if (!file || !isFile(file)) continue;
    if (!age || kind === 'active') {
      const st = stat(file);
      if (st === null) continue;
      age = String(at - Math.floor(st.mtimeMs / 1000));
    }
    const n = Number(age);
    const gone = kind === 'finished' ? n > 86400 : kind === 'stopped' ? n > 2592000 : n > 2592000 && sessionGone(sid) !== null;
    if (!gone) continue;
    if (!remove(file)) continue;
    remove(`${file}.lock`);
    remove(`${file}.lockd`);
  }
  return 0;
}

// createRun: under the run directory's lock, the refusals a to e (FORCE
// overrides a to c by stopping those runs), then FILE with STATE.
function createRun(force, iso, file, state) {
  if (sweepRuns() !== 0) return 1;
  if (flSettle() !== 0) return 1;
  const primary = arPrimaryRoot();
  if (!primary) return 1;
  const here = arHere();
  if (here === null) return 1;
  if (force !== '1') {
    const rc = ownRun(primary, '0');
    if (rc !== 0) return rc;
  }
  const blockers = arBlockers(here, iso);
  if (blockers === null) return 1;
  const each = blockers.map((line) => line.split('\t')).filter(([, f = '']) => f);
  if (force !== '1' && each.length > 0) {
    const refusal = arRefusal(each[0][0], each[0][1]);
    if (refusal !== null) warn(refusal);
    return 4;
  }
  const line = arLockRefusal(here, iso);
  if (line !== null) {
    warn(line);
    return 4;
  }
  if (force === '1') {
    const rc = ownRun(primary, '1');
    if (rc !== 0) return rc;
    for (const [, f] of each) {
      if (arStopFile(f, `replaced by session ${first8(sessionId())}'s start`) !== 0) return 1;
    }
  }
  const notice = arLockNotice();
  if (notice !== null) warn(`auto-run: ${notice}`);
  // A finish of another holder may have switched the primary: its base is the
  // branch the lock recorded for the primary, not HEAD.
  let pbranch = '';
  if (arSameCheckout(here, primary) && flState() === 'held') {
    const json = flJson() ?? '';
    if (!flIsCaller(json, flCaller())) {
      const v = json ? JSON.parse(json) : null;
      pbranch = sub(jqText(alt(isObject(v) ? field(v, 'primaryBranch') : null, '')).replace(/\r/g, ''));
    }
  }
  if (arCreate(file, state) !== 0) return 1;
  if (pbranch && arPut(file, (s) => {
    s.base = pbranch;
    return s;
  }) !== 0) {
    remove(file);
    return 1;
  }
  return 0;
}

// setCovers: under the register's lock, an empty Covers becomes SPEC.
function setCovers(file, spec) {
  if (registerField(file, 'Covers') !== '-') return 0;
  if (failAt('ar-set-covers')) return 1;
  try {
    let text = fs.readFileSync(fsPath(file), 'utf8');
    // Git Bash's awk drops the \r before each newline.
    if (win32) text = text.replace(/\r\n/g, '\n');
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    let done = false;
    const body = lines.map((line) => {
      if (done || !/^\*\*Covers:\*\*[ \t]*-[ \t\r]*$/.test(line)) return line;
      done = true;
      return `**Covers:** ${spec}`;
    });
    replace(file, body.map((line) => `${line}\n`).join(''));
    return 0;
  } catch {
    return 1;
  }
}

// A start after its checks: the register, then the run under the run
// directory's lock.
function startBound(spec, given, force, iso) {
  let register = given;
  const top = sub(git(['rev-parse', '--show-toplevel']).stdout.replace(/\r/g, ''));
  let regfile = '';
  let made = false;
  if (!register) {
    const slug = basenameOf(spec, '.md').replace(/-design$/, '').replace(/^[0-9]{4}-[0-9]{2}-[0-9]{2}-/, '');
    register = `${dagentsName(dagentsDocsRoot(top), top)}/registers/${localDate()}-${slug}-auto.md`;
    regfile = dagentsResolve(register, top);
    if (!isFile(regfile)) {
      const regdir = regfile.slice(0, regfile.lastIndexOf('/'));
      try {
        fs.mkdirSync(fsPath(regdir), { recursive: true });
      } catch (error) {
        warn(`mkdir: cannot create directory '${regdir}': ${strerror(error)}`);
        return 1;
      }
      try {
        fs.writeFileSync(fsPath(regfile), `# Auto run: ${slug}\n\n**Source:** items the auto run for \`${spec}\` deferred\n**Covers:** ${spec}\n\n`
          + '| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n');
      } catch (error) {
        warn(`${regfile}: ${strerror(error)}`);
        return 1;
      }
      made = true;
    }
  }
  const headBranch = () => sub(git(['symbolic-ref', '--short', '-q', 'HEAD'], { quietErr: true }).stdout.replace(/\r/g, ''));
  let base = headBranch();
  // A lane's work merges into its workspace branch, so that is the run's base.
  if (quiet(() => wsLanePlan(top))) {
    const lws = quiet(() => wsTop(top));
    if (lws) base = quiet(() => wsGet('branch', lws)) || headBranch();
  }
  const primary = arPrimaryRoot();
  if (!primary) return 1;
  // A start from a linked worktree is recorded: its plan may exist only there.
  const started = arSameCheckout(top, primary) ? '' : toNative(top);
  const workspace = started || (iso === 'in-place' ? toNative(primary) : '');
  const rdir = arRunDir(primary);
  if (rdir === null) return 1;
  const runId = `${now()}-${process.env.DAGENTS_WRAPPER_PID || process.pid}-${crypto.randomInt(32768)}`;
  const version = arPluginVersion() ?? '';
  const state = {
    active: true, session: sessionId(), runId, rebind: false, stopped: null, startedAt: isoNow(),
    spec: jqArgPath(spec), plan: null, register: jqArgPath(register), base: base === '' ? null : base,
    phase: 'spec', pending: null, resumePrompt: null, launch: null,
    failures: 0, compactions: 0, resumes: 0, decisions: [], rulings: [],
    setupDue: false, stalls: 0, stalledAt: null,
    progressMark: null, resumePhase: null, phaseResumes: 0,
    totals: { compactionSeconds: 0, resumes: 0, holds: 0, stalls: 0, apiErrors: 0, reconcilePrompts: 0, panelFailures: 0 },
    isolation: iso, branch: null, branchBase: null, carried: null,
    startCheckout: started === '' ? null : started,
    workspace: workspace === '' ? null : workspace,
    version, root: jqArgPath(arPluginRoot()),
  };
  const file = `${rdir}/${runId}.json`;
  // Under the run directory's lock, so two starts of one session never both
  // find no run of it.
  const rc = arDirLocked(() => createRun(force, iso, file, state));
  if (rc !== 0) {
    if (made) remove(regfile);
    return rc;
  }
  arUseFile(file);
  // A register opened at the spec review before the spec existed may still
  // cover nothing, and next-step finds a register only through its Covers.
  if (!regfile && register) regfile = dagentsResolve(register, top);
  if (regfile && isFile(regfile) && registerField(regfile, 'Covers') === '-') {
    let rcc = 1;
    try {
      const base2 = lockBase(regfile);
      rcc = lockedStatus(base2, () => setCovers(regfile, spec));
    } catch {}
    if (rcc !== 0) warn(`auto-run: could not set **Covers:** in ${regfile} to ${spec}; set it by hand, or next-step finds no register`);
  }
  out(`${register}\n`);
  return 0;
}

function arStart(spec, register, force, isoGiven) {
  const primary = arPrimaryRoot();
  if (!primary) {
    warn('auto-run: not inside a git repository');
    return 2;
  }
  // Nothing would compact, switch or wake the run without the cockpit.
  const age = arBeatAge(sessionId());
  if (age === null || age > AR_BEAT_SECONDS) {
    warn('auto-run: no live cockpit in this session');
    return 2;
  }
  const iso = arWsIsolation(isoGiven);
  delete process.env.AR_RUN_FILE;
  delete process.env.AR_RUN_FILE_SESSION;
  return startBound(spec, register, force, iso);
}

function start(argv) {
  const args = [...argv];
  let spec = '';
  let register = '';
  let force = '0';
  let iso = 'worktree';
  while (args.length > 0) {
    const flag = args[0];
    if (flag === '--force') {
      force = '1';
      args.shift();
      continue;
    }
    if (!['--spec', '--register', '--isolation'].includes(flag) || args.length < 2) return usage();
    if (flag === '--spec') spec = args[1];
    else if (flag === '--register') register = args[1];
    else iso = args[1];
    args.splice(0, 2);
  }
  if (!spec) return usage();
  if (iso !== 'worktree' && iso !== 'in-place') {
    warn('auto-run: --isolation must be worktree or in-place');
    return 2;
  }
  const outside = quiet(() => wsOutside('spec', spec));
  if (outside !== null) {
    warn(`auto-run: ${outside}`);
    return 4;
  }
  if (!sessionId()) {
    warn(NO_SESSION);
    return 2;
  }
  return arStart(spec, register, force, iso);
}

// ---- resume -----------------------------------------------------------------

// The rule a task step here would break (1 the run's base, 2 off an in-place
// run's branch, 3 a worktree run's primary), or 0.
function arGuard() {
  const iso = get('isolation');
  const head = sub(git(['symbolic-ref', '--short', '-q', 'HEAD'], { quietErr: true }).stdout.replace(/\r/g, ''));
  const base = get('base');
  if (iso !== 'in-place' && arInPrimary()) return 3;
  if ((base && head === base) || (!base && !head)) return 1;
  if (iso === 'in-place') {
    const branch = get('branch');
    if (!branch || head !== branch) return 2;
  }
  return 0;
}

// arCarriedHit: { status 0 and the first carried path committed since
// branchBase | 1 none | 2 git cannot tell }.
function arCarriedHit() {
  const bb = get('branchBase');
  if (!bb) return { status: 1 };
  const state = arState();
  if (state === null) return { status: 2 };
  const items = jqEach(alt(field(state, 'carried'), []));
  if (items === undefined) return { status: 2 };
  const carried = sub(items.map((item) => `${rawText(item)}\n`).join('').replace(/\r/g, ''));
  if (!carried) return { status: 1 };
  const lines = new Set(carried.split('\n'));
  // -m diffs a merge against each parent: a resolution can change a path alone.
  const log = git(['log', '-m', '--no-renames', '--name-only', '-z', '--format=', `${bb}..HEAD`]);
  if (log.status !== 0) return { status: 2 };
  const paths = log.stdout.split('\0');
  paths.pop();
  for (const path of paths) {
    if (path && lines.has(path)) return { status: 0, path };
  }
  return { status: 1 };
}

function resumeLocked(path) {
  const v = readJson(path);
  if (isObject(v) && v.active === true) {
    warn('auto-run: the run is active, not stopped');
    return 4;
  }
  const stopped = get('stopped');
  if (!stopped) {
    warn('auto-run: the run finished; there is nothing to resume');
    return 4;
  }
  let kind = get('stoppedKind');
  // A run stopped before stoppedKind existed is known by the reasons
  // taskComplete writes.
  if (!kind) {
    if (stopped.startsWith('a task was completed ')) kind = 'guard';
    else if ((stopped.startsWith('carried path ') && stopped.endsWith(' was committed') && stopped.length >= 27)
      || stopped === 'git could not check the carried paths') kind = 'carried';
  }
  if (kind === 'guard') {
    warn(`auto-run: the run stopped on a workspace guard (${stopped}) and cannot resume`);
    return 4;
  }
  if (kind === 'carried') {
    warn(`auto-run: the run stopped on a carried path (${stopped}) and cannot resume`);
    return 4;
  }
  const hit = arCarriedHit();
  if (hit.status === 0) {
    warn(`auto-run: carried path ${hit.path} was committed; the run cannot resume`);
    return 4;
  }
  if (hit.status === 2) {
    warn('auto-run: git could not check the carried paths; the run cannot resume');
    return 4;
  }
  const phase = get('phase');
  if ((phase === 'execute' && get('setupDue') !== 'true') || phase === 'final') {
    const rule = arGuard();
    if (rule !== 0) {
      if (rule === 1) warn("auto-run: HEAD is the run's base branch; resume from the run's workspace");
      else if (rule === 2) warn(`auto-run: HEAD is off the run's branch ${get('branch')}; resume on it`);
      else warn('auto-run: this is the primary checkout of a worktree run; resume from its worktree');
      return 4;
    }
    if (get('isolation') === 'in-place') {
      const branch = get('branch');
      if (git(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).status !== 0) {
        warn(`auto-run: the run's branch ${branch} is gone`);
        return 4;
      }
    } else {
      const plan = get('plan');
      const top = sub(git(['rev-parse', '--show-toplevel']).stdout.replace(/\r/g, ''));
      let found = null;
      if (plan) {
        try {
          found = planLedgerAny(top, plan);
        } catch (error) {
          if (!(error instanceof ExitError)) throw error;
        }
      }
      // Until Setup writes the ledger the worktree's path is not recorded, so
      // any checkout holding the plan is taken for it.
      const there = found !== null ? isDir(found[1]) : Boolean(plan) && isFile(dagentsResolve(plan, top));
      if (!there) {
        warn(`auto-run: the plan's worktree is gone (plan ${plan || 'none'})`);
        return 4;
      }
    }
  }
  const version = arPluginVersion() ?? '';
  const root = jqArgPath(arPluginRoot());
  const at = isoNow();
  return arPut(path, (s) => {
    s.active = true;
    s.session = sessionId();
    s.rebind = false;
    s.stopHistory = [...alt(s.stopHistory, []), { reason: field(s, 'stopped'), at: alt(field(s, 'stoppedAt'), null), resumedAt: at }];
    delete s.stoppedBy;
    Object.assign(s, {
      stopped: null, stoppedAt: null, stoppedKind: null, stalls: 0, resumes: 0, failures: 0, apiErrors: 0,
      progressMark: null, stalledAt: null, pending: null,
      resumePhase: null, phaseResumes: 0, resumePrompt: null, launch: null, version, root,
    });
    return s;
  });
}

// resumeChecked: under the run directory's lock, refusals a to e for
// the run's workspace (its home while it has none), then the resume.
function resumeChecked(path) {
  if (flSettle() !== 0) return 1;
  const own = ownRun(arPrimaryRoot() ?? '', '0');
  if (own !== 0) return own;
  const runs = arRunsJson();
  const mine = (runs ?? []).find((run) => run.file === path) ?? {};
  const [occ = '', iso = '', home = ''] = runs === null ? []
    : joined([[alt(alt(mine.workspace, mine.home), ''), alt(mine.isolation, 'worktree'), alt(mine.home, '')]])[0] ?? [];
  const blockers = arBlockers(occ, iso, path);
  if (blockers === null) return 1;
  for (const line of blockers) {
    const [rule, f = ''] = line.split('\t');
    if (!f) continue;
    const refusal = arRefusal(rule, f);
    if (refusal !== null) warn(refusal);
    return 4;
  }
  const line = arLockRefusal(home, iso);
  if (line !== null) {
    warn(line);
    return 4;
  }
  return lockedStatus(path, () => resumeLocked(path));
}

function arResume(want) {
  const primary = arPrimaryRoot();
  if (!primary) {
    warn('auto-run: not inside a git repository');
    return 2;
  }
  const age = arBeatAge(sessionId());
  if (age === null || age > AR_BEAT_SECONDS) {
    warn('auto-run: no live cockpit in this session');
    return 2;
  }
  delete process.env.AR_RUN_FILE;
  delete process.env.AR_RUN_FILE_SESSION;
  const runs = arRunsJson(primary);
  if (runs === null) return 1;
  const cands = runs.filter((run) => alt(run.stopped, '') !== '');
  if (cands.length === 0) {
    warn('auto-run: there is no auto run to resume');
    return 4;
  }
  let path = '';
  if (want) {
    const hit = cands.find((run) => run.id === want);
    path = hit === undefined ? '' : sub(jqText(alt(hit.file, '')).replace(/\r/g, ''));
  } else {
    // The stopped run whose workspace, or home while it has none, is here.
    const here = arHere() ?? '';
    let n = 0;
    for (const parts of joined(cands.map((run) => [run.file, alt(alt(run.workspace, run.home), '')]))) {
      const file = parts[0] ?? '';
      if (!file || !arSameCheckout(rest(parts, 1), here)) continue;
      path = file;
      n += 1;
    }
    if (n !== 1) path = '';
  }
  if (!path || !isFile(path)) {
    warn('auto-run: pass --run <id> to choose the run to resume:');
    process.stderr.write(listLines(cands).map((line) => `${line}\n`).join(''));
    return 4;
  }
  arUseFile(path);
  const rc = arDirLocked(() => resumeChecked(path));
  if (rc !== 0) return rc;
  return arStatus();
}

function resume(args) {
  if (!(args.length === 0 || (args.length === 2 && args[0] === '--run' && args[1]))) return usage();
  if (!sessionId()) {
    warn(NO_SESSION);
    return 2;
  }
  return arResume(args[1] || '');
}

// ---- attach, setup-branch, stop, rebind -------------------------------------

function attach(args) {
  if (!(args.length === 2 && args[0] === '--plan' && args[1])) return usage();
  if (!bound()) return 3;
  return arUpdate((s) => {
    s.plan = jqArgPath(args[1]);
    return s;
  });
}

function setupBranch(args) {
  if (!(args.length === 1 && args[0])) return usage();
  if (!bound()) return 3;
  const name = args[0];
  const recorded = get('branch');
  if (recorded) {
    warn(`auto-run: the run's branch is already recorded: ${recorded}`);
    return 4;
  }
  if (name === get('base')) {
    warn(`auto-run: ${name} is the run's base branch`);
    return 4;
  }
  if (sub(git(['symbolic-ref', '--short', '-q', 'HEAD'], { quietErr: true }).stdout) !== name) {
    warn(`auto-run: HEAD is not on ${name}`);
    return 4;
  }
  const headRun = git(['rev-parse', 'HEAD']);
  const head = sub(headRun.stdout);
  if (headRun.status !== 0 || !head) return 1;
  const topRun = git(['rev-parse', '--show-toplevel']);
  if (topRun.status !== 0) return 1;
  const top = sub(topRun.stdout);
  let register = dagentsResolve(get('register'), top);
  if (register.startsWith(`${top}/`)) register = register.slice(top.length + 1);
  const statusRun = git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (statusRun.status !== 0) return 1;
  const entries = statusRun.stdout.split('\0');
  entries.pop();
  const staged = [];
  const paths = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const xy = entry.slice(0, 2);
    const path = entry.slice(3);
    if (xy[0] !== ' ' && xy[0] !== '?') staged.push(path);
    if (path !== register) paths.push(path);
    if (/[RC]/.test(xy) && i + 1 < entries.length) {
      i += 1;
      if (entries[i] !== register) paths.push(entries[i]);
    }
  }
  if (staged.length > 0) {
    warn(`auto-run: staged changes in this checkout: ${staged.join(' ')}`);
    return 4;
  }
  const carried = paths.map((p) => p.replace(/\r/g, '')).filter((p) => p !== '');
  const state = arPath();
  if (state === null) return 1;
  const seen = rawField(state, 'runId');
  return lockedStatus(state, () => {
    const ok = arWriteOk(state, seen);
    if (ok !== 0) return ok;
    const again = rawField(state, 'branch').replace(/\r/g, '');
    if (again) {
      warn(`auto-run: the run's branch is already recorded: ${again}`);
      return 4;
    }
    return arPut(state, (s) => {
      s.branch = name;
      s.branchBase = head;
      s.carried = carried;
      return s;
    });
  });
}

// jq's gsub("[[:cntrl:]]+"; " ") on a value's tostring.
const fold = (v) => (typeof v === 'string' ? v : compactText(v)).replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ');

// $(…)'s lines: every trailing newline cut, nothing when empty.
const subLines = (items) => {
  const text = sub(items.map((item) => `${item}\n`).join(''));
  return text === '' ? [] : text.split('\n');
};

// staleBlock: what stop --stale says for the run in FILE, printed whole
// before the settle: STOPLINE, a line per pending decision and per ruling,
// then an end line naming the id only when it is plain. A failed decisions
// read is said, so the count is never taken as none.
function staleBlock(file, stopLine) {
  const v = readJson(file);
  const each = (key) => {
    const value = jqField(v, key);
    return value === undefined ? undefined : jqEach(alt(value, []));
  };
  const decisions = each('decisions');
  const rulings = each('rulings');
  const lines = [stopLine];
  if (decisions !== undefined) for (const line of subLines(decisions.map(compactText))) lines.push(`pending decision: ${line}`);
  else lines.push('auto-run: decisions unreadable');
  if (rulings !== undefined) for (const line of subLines(rulings.map(fold))) lines.push(`ruling: ${line}`);
  const rid = arRunId(file);
  lines.push(rid.length <= 64 && /^[A-Za-z0-9._-]+$/.test(rid) ? `auto-run: end of stop ${rid}` : 'auto-run: end of stop');
  return lines.join('\n');
}

// Stop, from any session, every active run here whose owner is gone, and
// print what each leaves undecided. The caller's own run is
// never stopped. DEAD stops only a surely dead owner's run; NAMED, each --run
// id padded with spaces (AR_STALE_RUNS), limits the runs considered and keeps
// a named run whose beat is unreadable; DRY says what would stop and changes
// nothing. 3 when no run stopped or would.
function stopStale(dead, dry, named) {
  const wants = named.split(/[ \t\n]+/).filter(Boolean);
  return arDirLocked(() => {
    const runs = arRunsJson();
    if (runs === null) return 1;
    const caller = process.env.AR_SESSION || '';
    const by = caller.slice(0, 8);
    for (const id of wants) if (!runs.some((run) => run.id === id)) warn(`auto-run: no auto run ${id} here`);
    // Git Bash writes a control character of a file name as U+F000 plus its code,
    // which is what node reads back: the shell still sees the line break.
    const breaks = win32 ? /[\n\r\x1f\uf00a\uf00d\uf01f]/ : /[\n\r\x1f]/;
    const listed = runs.filter((run) => run.active && !breaks.test(run.file))
      .sort((a, b) => jqCompare(alt(a.startedAt, ''), alt(b.startedAt, '')));
    let n = 0;
    for (const parts of joined(listed.map((run) => [run.file, fold(alt(run.session, '')), fold(run.id), fold(alt(run.spec, 'none'))]))) {
      const [file = '', sid = '', id = ''] = parts;
      const spec = rest(parts, 3);
      if (!file) continue;
      if (sid !== '' && sid === caller) continue;
      if (named && !named.includes(` ${id} `)) continue;
      let why;
      const judged = dead ? sessionDead(sid, file) : null;
      if (judged?.dead) why = judged.reason;
      else {
        why = sessionGone(sid);
        if (why === null) continue;
        if (dead || (named && why === 'beat unreadable')) {
          out(`auto-run: gone, not dead: ${id} (${spec}) — owner session ${sid}, ${why}\n`);
          continue;
        }
      }
      n += 1;
      if (dry) {
        out(`auto-run: would stop ${id} (${spec}) — owner session ${sid} is gone (${why})\n`);
        continue;
      }
      const reason = by ? `owner session ${sid} is gone (${why}; stopped by session ${by})` : `owner session ${sid} is gone (${why})`;
      const said = staleBlock(file, `auto-run: stopped ${id} (${spec}) — owner session ${sid} is gone (${why})`);
      if (arStopFile(file, reason, '', caller, said) !== 0) return 1;
    }
    if (n > 0) return 0;
    warn('auto-run: no auto run has a gone owner');
    return 3;
  });
}

function stop(args) {
  if (args[0] === '--stale') {
    let dead = false;
    let dry = false;
    let runs = '';
    for (let i = 1; i < args.length; i += 1) {
      if (args[i] === '--dead') dead = true;
      else if (args[i] === '--dry-run') dry = true;
      else if (args[i] === '--run' && i + 1 < args.length && args[i + 1] !== '') runs += ` ${args[(i += 1)]} `;
      else return usage();
    }
    return stopStale(dead, dry, runs);
  }
  let reason = '';
  if (args[0] === '--reason') {
    if (args.length !== 2) return usage();
    reason = args[1];
  } else if (args.length !== 0) return usage();
  if (!bound()) return 3;
  return arStop(reason);
}

// stop --reason REASON on the bound run: true when it stopped.
export function stopRun({ reason, ...options }) {
  return scoped(options, () => stop(['--reason', reason]), { versionCheck: false })[0] === 0;
}

// The cockpit rebinds from the session that replaced the cleared one, so no
// session check applies: the waiting clear is what authorises the rebind.
function rebind(args) {
  if (!(args.length === 4 && args[0] === '--to' && args[1] && args[2] === '--run' && args[3])) return usage();
  const [, id, , runId] = args;
  const hit = (arRunsJson() ?? []).find((run) => jqIs(run.id, runId) && run.active && run.rebind === true);
  const path = hit === undefined ? '' : sub(jqText(alt(hit.file, '')).replace(/\r/g, ''));
  if (!path) {
    warn('auto-run: no clear is waiting for its session');
    return 4;
  }
  arUseFile(path);
  return lockedStatus(path, () => {
    const v = readJson(path);
    if (!(isObject(v) && v.active === true && v.rebind === true)) {
      warn('auto-run: no clear is waiting for its session');
      return 4;
    }
    return arPut(path, (s) => {
      Object.assign(s, { session: id, rebind: false, pending: 'resume', failures: 0 });
      return s;
    });
  });
}

// ---- clear ------------------------------------------------------------------

// The lines of FILE's first fence after the line that starts with HEADING.
export function fenced(file, heading) {
  let text;
  try {
    text = fs.readFileSync(fsPath(file), 'utf8');
  } catch {
    return '';
  }
  if (win32) text = text.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const kept = [];
  let seen = false;
  let open = false;
  for (const line of lines) {
    if (!seen) {
      if (line.startsWith(heading)) seen = true;
      continue;
    }
    if (!open) {
      if (line.startsWith('```')) open = true;
      continue;
    }
    if (line.startsWith('```')) break;
    kept.push(line);
  }
  return sub(kept.map((line) => `${line}\n`).join(''));
}

// ownerHandoff DIR SID: the newest handoff whose next-step marker
// carries session=SID.
function ownerHandoff(dir, sid) {
  if (!sid) return '';
  let best = '';
  let bestMt = -1;
  for (const f of dagentsHandoffFiles(dir)) {
    if (!isFile(f)) continue;
    let text = '';
    try {
      text = fs.readFileSync(fsPath(f), 'utf8').replace(/\r/g, '');
    } catch {}
    const markers = text.split('\n').filter((line) => /^<!-- next-step: .* -->$/.test(line));
    let m = markers.length > 0 ? markers[markers.length - 1].slice('<!-- next-step: '.length) : '';
    const cut = m.indexOf(' subject=');
    if (cut >= 0) m = m.slice(0, cut);
    if (!m.split(/[ \t\n]+/).includes(`session=${sid}`)) continue;
    const st = stat(f);
    const mt = st === null ? 0 : Math.floor(st.mtimeMs / 1000);
    if (mt > bestMt) {
      best = f;
      bestMt = mt;
    }
  }
  return best;
}

// planCheckout HERE PLAN: HERE when PLAN exists there, else the checkout
// the run started in when it holds it, else HERE.
function planCheckout(here, plan) {
  for (const c of [here, get('startCheckout')]) {
    if (!c || !isDir(c)) continue;
    if (isFile(dagentsResolve(plan, c))) return c;
  }
  return here;
}

// arHandoff: { status, prompt, model, effort } from the handoff next-step
// just wrote; status 5 when another live session holds the plan's handoff.
function arHandoff() {
  const primary = arPrimaryRoot();
  if (!primary) return { status: 1 };
  const top = git(['rev-parse', '--show-toplevel'], { quietErr: true });
  let here = top.status === 0 ? sub(top.stdout.replace(/\r/g, '')) : primary;
  const plan = get('plan');
  let latest = '';
  let why = '';
  if (plan) {
    here = planCheckout(here, plan);
    const ns = nextStepTarget(plan, here);
    const said = ns.stderr.split('\n').filter((line) => /^next-step( \S+)?: /.test(line));
    // 7: another live session holds the plan's handoff, and next-step has
    // stopped this session's run; its line names the holder.
    if (ns.status === 7) {
      process.stderr.write(said.map((line) => `${line}\n`).join(''));
      return { status: 5 };
    }
    if (ns.status === 0) latest = sub(ns.stdout);
    else {
      why = said[0] ?? '';
      if (process.env.DAGENTS_DEBUG === '1') process.stderr.write(ns.stderr);
    }
  } else {
    latest = ownerHandoff(here, get('session'));
  }
  const prompt = latest && isFile(latest) ? fenced(latest, 'Paste as the first prompt:') : '';
  if (!prompt) {
    warn(`auto-run: no first prompt in ${latest || 'any handoff of this run'}; run scripts/next-step first${why ? ` (${why})` : ''}`);
    return { status: 1 };
  }
  const launch = fenced(latest, 'Launch in ').split('\n')[0];
  const m = /claude --model ([^ ]+) --effort ([^ ]+)/.exec(launch);
  return { status: 0, prompt, model: m ? m[1] : '', effort: m ? m[2] : '' };
}

// promptNamesPlan: PROMPT names PLAN's file as a whole word.
function promptNamesPlan(prompt, plan) {
  const name = basenameOf(plan.replace(/\/+$/, '') || plan);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^A-Za-z0-9._-])${escaped}($|[^A-Za-z0-9_-])`).test(prompt);
}

// capped UPDATE: arUpdate with UPDATE(state, capStop), where
// capStop(n, cap, reason) stops the run once n reaches cap; 5 when this
// update stopped the run.
function capped(update) {
  const at = isoNow();
  const capStop = (s, n, cap, reason) => {
    if (n >= cap) Object.assign(s, { active: false, stopped: reason, stoppedAt: at, stoppedKind: null, pending: null });
    return s;
  };
  const rc = arUpdate((s) => update(s, capStop));
  if (rc !== 0) return rc;
  const state = arState();
  if (!(state !== null && state.active === false && state.stoppedAt === at)) return 0;
  settleRunLock(arPath() ?? '');
  return 5;
}

function arClear(isPhase) {
  const h = arHandoff();
  if (h.status !== 0) return h.status;
  // The plan's checkout may hold a block another session left there for
  // another plan; storing its prompt would resume the wrong plan.
  const plan = get('plan');
  if (plan && !promptNamesPlan(h.prompt, plan)) {
    warn(`auto-run: the handoff's first prompt names another plan than ${plan}; run scripts/next-step ${plan} again`);
    return 4;
  }
  if (!isPhase) {
    const mark = get('phase') === 'execute' ? '' : progressMark();
    const rc = capped((s, capStop) => {
      if (field(s, 'resumePhase') !== s.phase) Object.assign(s, { resumes: 0, phaseResumes: 0, resumePhase: s.phase });
      if (s.phase === 'execute') {
        s.resumes = alt(s.resumes, 0) + 1;
        return capStop(s, s.resumes, AR_RESUME_CAP, `${AR_RESUME_CAP} self-resumes without a completed task`);
      }
      const phase = jqText(field(s, 'phase'));
      s.phaseResumes = alt(s.phaseResumes, 0) + 1;
      s.resumes = s.progressMark === mark ? alt(s.resumes, 0) + 1 : 1;
      s.progressMark = mark;
      // Without progress wins when both limits are reached at once.
      if (s.resumes >= AR_RESUME_CAP) return capStop(s, s.resumes, AR_RESUME_CAP, `${AR_RESUME_CAP} self-resumes in ${phase} without progress`);
      return capStop(s, s.phaseResumes, AR_RESUME_CEILING, `${AR_RESUME_CEILING} self-resumes in ${phase}`);
    });
    if (rc === 5) warn(`auto-run: stopped — ${get('stopped')}`);
    if (rc !== 0) return rc;
  }
  return arUpdate((s) => {
    if (!isPhase) addTotal(s, 'resumes', 1);
    s.pending = 'clear';
    s.rebind = true;
    s.resumePrompt = h.prompt;
    s.launch = h.model === '' ? null : { model: h.model, effort: h.effort };
    return s;
  });
}

function clear(args) {
  let isPhase;
  if (args.length === 0) isPhase = false;
  else if (args.length === 1 && args[0] === '--phase') isPhase = true;
  else return usage();
  if (!bound()) return 3;
  return arClear(isPhase);
}

// ---- the subcommands that move a run through its phases and tasks -----------

const AR_FAILURE_CAP = 2;
const AR_STALL_CAP = 3;
const AR_API_ERROR_CAP = 10;
const PHASES = ['spec', 'plan', 'execute', 'final', 'finish'];
const DIGITS = /^[0-9]+$/;

// (.KEY // 0) + 1
const plusOne = (v) => alt(v, 0) + 1;

// .totals.KEY = ((.totals.KEY // 0) + K)
function addTotal(s, key, k) {
  if (s.totals === null || s.totals === undefined) s.totals = {};
  s.totals[key] = alt(s.totals[key], 0) + k;
  return s;
}

// setPhase: 4 where the workspace Setup prepares is missing (execute) or
// a carried path was committed (final, finish).
function setPhase(p) {
  if (p === 'execute') {
    const rule = arGuard();
    if (rule !== 0) {
      warn(rule === 3
        ? 'auto-run: this is the primary checkout; create the execution worktree first (dagents:using-git-worktrees), then run auto-run phase execute from it'
        : "auto-run: HEAD is not on the run's branch; follow dagents:using-git-worktrees Step 0 for the run, then run auto-run phase execute again");
      return 4;
    }
    const rc = arSettleWorkspace('1');
    if (rc !== 0) return rc;
  }
  if (p === 'final' || p === 'finish') {
    const hit = arCarriedHit();
    if (hit.status === 0) {
      warn(`auto-run: carried path ${hit.path} was committed; stop the run`);
      return 4;
    }
    if (hit.status === 2) {
      warn("auto-run: git could not list the commits since the run's branch base; stop the run");
      return 4;
    }
  }
  // After the carried-path check: a refused final phase records no workspace.
  if (p === 'final') {
    const rc = arSettleWorkspace('0');
    if (rc !== 0) return rc;
  }
  return arUpdate((s) => {
    s.phase = p;
    if (p === 'execute' || p === 'final') s.setupDue = false;
    return s;
  });
}

function phase(args) {
  if (args.length !== 1 || !PHASES.includes(args[0])) return usage();
  if (!bound()) return 3;
  return setPhase(args[0]);
}

// The records awk reads from FILE: Git Bash's gawk drops the \r before each \n.
function awkRows(file) {
  const text = fs.readFileSync(fsPath(file), 'utf8');
  const rows = (win32 ? text.replace(/\r\n/g, '\n') : text).split('\n');
  if (rows[rows.length - 1] === '') rows.pop();
  return rows;
}

// sweepCloses: a close marker for every complete task the marker file
// lacks one for; never fails.
function sweepCloses() {
  let plan = get('plan');
  if (!plan) return;
  plan = planLocate(plan);
  if (!isFile(plan)) return;
  const ledger = planLedger(plan) ?? '';
  if (!ledger || !isFile(ledger)) return;
  const markers = `${quiet(() => ctxPrimaryRoot()) || '.'}/.dagents/sdd/usage-markers.tsv`;
  const rel = umPlanRel(plan);
  const closed = new Set();
  if (isFile(markers)) {
    for (const row of awkRows(markers)) {
      const f = row.replace(/\r$/, '').split('\t');
      if (f[1] === 'close' && (f[5] ?? '') === rel) closed.add(f[6] ?? '');
    }
  }
  // read -r stops at the last newline: a last line without one is not read.
  const lines = fs.readFileSync(fsPath(ledger), 'utf8').replace(/\r/g, '').split('\n');
  lines.pop();
  for (const line of lines) {
    const m = /^Task ([0-9]+): complete \((.*)/.exec(line);
    if (!m || closed.has(m[1])) continue;
    let range = '';
    let deferred = '';
    if (m[2].startsWith('commits ')) range = m[2].slice('commits '.length).replace(/[,)][^]*$/, '');
    else if (m[2].startsWith('deferred by the auto run)')) deferred = '1';
    umMark('close', plan, m[1], '', 'auto-run:task-complete', range, deferred);
  }
}

// The kind and count of the run's own line: those of its phase. In execute
// the attached plan's remaining tasks decide; a plan that is not attached or
// cannot be read gives none.
function lineKind(phase) {
  if (phase === 'spec' || phase === 'plan') return ['plan'];
  if (phase === 'final' || phase === 'finish') return ['final'];
  const stored = phase === 'execute' ? get('plan') : '';
  if (!stored) return [];
  try {
    const plan = planLocate(stored);
    return isFile(plan) ? ctxPlanMode(plan, planLedger(plan) ?? '') : [];
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    return [];
  }
}

// taskComplete: the progress counts start again, then the run's budget
// line; 5 when the task landed where the run must not commit, or a carried
// path was committed.
function taskComplete() {
  const p = get('phase');
  let reason = '';
  let kind;
  const rule = p === 'execute' || p === 'final' ? arGuard() : 0;
  if (rule !== 0) {
    kind = 'guard';
    if (rule === 1) reason = "a task was completed on the run's base branch";
    else if (rule === 2) reason = "a task was completed off the run's branch";
    else reason = 'a task was completed in the primary checkout';
  } else {
    kind = 'carried';
    const hit = arCarriedHit();
    if (hit.status === 0) reason = `carried path ${hit.path} was committed`;
    else if (hit.status === 2) reason = 'git could not check the carried paths';
  }
  if (reason) {
    const rc = arStop(reason, kind);
    if (rc !== 0) return rc;
    warn(`auto-run: ${reason}; the run has stopped. End as reference/auto-run.md §Stopping says.`);
    return 5;
  }
  if (p === 'execute' || p === 'final') {
    const rc = arSettleWorkspace('0');
    if (rc !== 0) return rc;
  }
  const rc = arUpdate((s) => Object.assign(s, {
    resumes: 0, stalls: 0, stalledAt: null, apiErrors: 0, setupDue: false,
  }));
  if (rc !== 0) return rc;
  sweepCloses();
  // The run's budget line last, so a handoff verdict is the last thing the
  // session reads; its verdict never changes this exit, and printing it never
  // moves the phase.
  // scripts/context-size, read in process: its line, then its usage mark.
  quiet(() => subshell(() => {
    try {
      process.env.CLAUDE_CODE_SESSION_ID = process.env.CLAUDE_CODE_SESSION_ID || process.env.AR_SESSION || '';
      const [kind = '', count = ''] = lineKind(p);
      out(`${ctxLine(kind, count, { moveToFinal: false }).line}\n`);
      umMarkRequest(process.env.CTX_TOKENS || '');
    } catch {
      // context-size 2>/dev/null: its failure never changes this exit.
    }
  }));
  return 0;
}

function taskCompleteCmd(args) {
  if (args.length !== 0) return usage();
  if (!bound()) return 3;
  return taskComplete();
}

// progressMark: "<ledger lines>|<HEAD>|<newest mtime>" — the attached
// plan's ledger line count, HEAD of the run's checkout, and the newest
// modification time of the spec and of the plans whose Spec line names it.
function progressMark() {
  const primary = arRunPrimary() ?? '';
  const plan = get('plan');
  const spec = get('spec');
  const checkout = quiet(() => arCheckout()) ?? '';
  const rev = git(['-C', checkout, 'rev-parse', 'HEAD'], { quietErr: true });
  const head = rev.status === 0 ? sub(rev.stdout.replace(/\r/g, '')) : '';
  let lines = 0;
  if (!primary) return `${lines}|${head}|`;
  if (plan) {
    let found = null;
    try {
      found = quiet(() => planLedgerAny(primary, plan));
    } catch (error) {
      if (!(error instanceof ExitError)) throw error;
    }
    const file = found === null ? '' : found[0];
    if (file && isFile(file)) lines = fs.readFileSync(fsPath(file)).reduce((n, byte) => n + (byte === 10), 0);
  }
  let newest = '';
  if (spec) {
    // The spec's plan files; an exit ends the list where it stands.
    const files = [];
    try {
      quiet(() => {
        files.push(dagentsResolve(spec, primary));
        dagentsStoresInit(primary);
        for (const row of specPlanFiles(primary, spec, planRoots(primary))) files.push(row.split('\t')[1] ?? '');
      });
    } catch (error) {
      if (!(error instanceof ExitError)) throw error;
    }
    for (const file of files) {
      if (!file || !isFile(file)) continue;
      const mt = Math.floor(stat(file).mtimeMs / 1000);
      if (newest === '' || newest < mt) newest = mt;
    }
  }
  return `${lines}|${head}|${newest}`;
}

// compacted: count a compaction and its seconds; nothing else in the run changes.
function compacted(args) {
  let secs = 0;
  if (args.length === 2 && args[0] === '--seconds') {
    if (!DIGITS.test(args[1])) return usage();
    secs = Number(args[1]);
  } else if (args.length !== 0) {
    return usage();
  }
  if (!bound()) return 3;
  return arUpdate((s) => {
    s.compactions = alt(s.compactions, null) + 1; // null + 1 is 1, as in jq
    addTotal(s, 'compactionSeconds', secs);
    return s;
  });
}

// [--reason TEXT]: the reason, or null for usage.
function reasonArg(args) {
  if (args[0] === '--reason') return args.length === 2 ? args[1] : null;
  return args.length === 0 ? '' : null;
}

function failure(args) {
  const reason = reasonArg(args);
  if (reason === null) return usage();
  if (!bound()) return 3;
  return capped((s, capStop) => {
    s.failures = plusOne(s.failures);
    return capStop(s, s.failures, AR_FAILURE_CAP, jqArgPath(reason || 'the cockpit could not compact or clear'));
  });
}

function stalled(args) {
  if (args.length !== 0) return usage();
  if (!bound()) return 3;
  const at = now();
  return capped((s, capStop) => {
    s.stalls = plusOne(s.stalls);
    s.stalledAt = at;
    addTotal(s, 'stalls', 1);
    return capStop(s, s.stalls, AR_STALL_CAP, `${AR_STALL_CAP} stalls without a completed task`);
  });
}

function apiError(args) {
  if (args.length === 1 && args[0] === '--clear') {
    if (!bound()) return 3;
    return arUpdate((s) => Object.assign(s, { apiErrors: 0 }));
  }
  if (args.length !== 0) return usage();
  if (!bound()) return 3;
  return capped((s, capStop) => {
    s.apiErrors = plusOne(s.apiErrors);
    addTotal(s, 'apiErrors', 1);
    return capStop(s, s.apiErrors, AR_API_ERROR_CAP, `${AR_API_ERROR_CAP} API errors in a row`);
  });
}

const TOTALS = ['compactionSeconds', 'holds', 'stalls', 'apiErrors', 'reconcilePrompts', 'panelFailures'];

// arTotal: no binding check, so a hook of the owning session books even while
// the binding moves; a stopped or finished run is left as it is.
// ACTIVEONLY leaves the file of a run already inactive unwritten; COUNTED,
// when given, is set once the total moved.
function arTotal(name, { activeOnly = false, counted = {} } = {}) {
  const path = arPath();
  if (path === null || !isFile(path)) return 1;
  if (activeOnly && readJson(path)?.active !== true) return 0;
  return lockedStatus(path, () => arPut(path, (s) => {
    if (s.active !== true) return s;
    counted.yes = true;
    return addTotal(s, name, 1);
  }));
}

function total(args) {
  if (args.length !== 1 || !TOTALS.includes(args[0])) return usage();
  if (arTotal(args[0]) === 0) return 0;
  warn('auto-run: no auto run in this checkout');
  return 3;
}

// total holds: true when the hold was counted, false for no run or one no
// longer active, whose file is left as it is.
export function totalHolds(options = {}) {
  const counted = {};
  scoped(options, () => arTotal('holds', { activeOnly: true, counted }));
  return counted.yes === true;
}

// reviewSkip: skipped until UNTIL, or for 5 hours; a second quota failure
// of the family skips it for the rest of the run.
function reviewSkip(args) {
  if (args.length < 1 || !args[0]) return usage();
  const [given, ...rest] = args;
  const family = jqArgPath(given);
  let until = null;
  if (rest.length > 0) {
    if (!(rest.length === 2 && rest[0] === '--until' && DIGITS.test(rest[1]))) return usage();
    until = Number(rest[1]);
  }
  if (!bound()) return 3;
  const at = now();
  return arUpdate((s) => {
    const skips = alt(s.reviewSkips, []);
    s.reviewSkips = jqEach(skips).some((x) => jqIs(jqField(x, 'family'), family))
      ? jqEach(skips).map((x) => (jqIs(jqField(x, 'family'), family) ? Object.assign(x, { failedAt: at, until: null }) : x))
      : [...skips, { family, failedAt: at, until: alt(until, at + 18000), kind: 'quota' }];
    return s;
  });
}

function resumed(args) {
  if (args.length !== 0) return usage();
  if (!bound()) return 3;
  return arUpdate((s) => {
    s.failures = 0;
    if (s.pending === 'resume') s.pending = null;
    return s;
  });
}

function carried(args) {
  if (args.length !== 0) return usage();
  if (!bound()) return 3;
  return listed('carried', rawText);
}

// switchCmd: at plan saved, the move to execution, with the first prompt and
// launch as arClear reads them. Setup is due until the execution workspace.
function switchCmd(args) {
  if (args.length !== 0) return usage();
  if (!bound()) return 3;
  const plan = get('plan');
  if (!plan) {
    warn('auto-run: no plan is attached; run auto-run attach --plan first');
    return 4;
  }
  const h = arHandoff();
  if (h.status !== 0) return h.status;
  if (!promptNamesPlan(h.prompt, plan)) {
    warn(`auto-run: the handoff's first prompt names another plan than ${plan}; run scripts/next-step ${plan} again`);
    return 4;
  }
  return arUpdate((s) => Object.assign(s, {
    pending: 'switch', phase: 'execute', setupDue: true, resumePrompt: h.prompt,
    launch: h.model === '' ? null : { model: h.model, effort: h.effort },
  }));
}

const COMMANDS = {
  status, pending: pendingCmd, counters, list, 'cd-prefix': cdPrefixCmd, decision, ruling, 'review-skipped': reviewSkipped,
  start, resume, attach, 'setup-branch': setupBranch, clear, rebind, stop, phase, 'task-complete': taskCompleteCmd,
  compacted, failure, stalled, 'api-error': apiError, total, 'review-skip': reviewSkip, resumed, carried,
  switch: switchCmd,
};

export function main(argv) {
  const args = [...argv];
  let session = process.env.CLAUDE_CODE_SESSION_ID || '';
  if (args[0] === '--session') {
    if (args.length < 2 || !args[1]) return usage();
    session = args[1];
    args.splice(0, 2);
  }
  process.env.AR_SESSION = session;
  if (args.length < 1) return usage();
  const cmd = args.shift();
  arPathCache();
  if (!['start', 'stop', 'resume'].includes(cmd)) arVersionCheck();
  try {
    return Object.hasOwn(COMMANDS, cmd) ? COMMANDS[cmd](args) : usage();
  } catch (error) {
    // Where the shell exits with bash's own message, as on an ended marker
    // its arithmetic cannot read: no internal error.
    if (!(error instanceof ExitError)) throw error;
    if (error.message) warn(error.message);
    return error.status;
  }
}
