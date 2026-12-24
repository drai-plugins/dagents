import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as FL from '../../../plugins/dagents/scripts/lib/core/finish-lock.mjs';
import * as R from '../../../plugins/dagents/scripts/lib/core/roadmap.mjs';
import * as S from '../../../plugins/dagents/scripts/lib/core/session.mjs';
import * as W from '../../../plugins/dagents/scripts/lib/core/workspace.mjs';
import { canonical, caseEnv, FIXED_NOW, HOSTS, inProcess, REPO_ROOT, runBatch, twins, VERSION, wrapperSleeper } from './core-harness.mjs';

const win32 = process.platform === 'win32';
const slash = (p) => (win32 ? p.replace(/\\/g, '/') : p);
const LIB = slash(fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/', import.meta.url)));

// Every lib/finish-lock.sh and lib/workspace.sh function the inventory places
// in finish-lock.mjs or workspace.mjs, the finish-lock reads of lib/auto-run.sh,
// and the lib/roadmap.sh functions ws_owner reaches.
const FUNCTIONS = `_fl_primary fl_file fl_json fl_state fl_holder_text fl_caller _fl_is_caller _fl_branch _fl_rev _fl_proc_live
_fl_run_file_present _fl_holder_live fl_frees _fl_free_or_fail fl_settle fl_settle_for_run fl_stranded
_fl_stranded_json _ar_lock_json _ar_lock_stranded ar_lock_refusal ar_lock_notice ws_slug _ws_checkout _ws_same _ws_record
_ws_lane_record _ws_lane_field _ws_plan_key ws_top _ws_untracked_record ws_lane_plan ws_unreadable ws_get _ws_ledger_open
_ws_own_branch ws_busy ws_lanes ws_all _ws_rel _ws_owned _ws_owned_prog _ws_owns_plan ws_owner ws_outside _roadmap_is_roadmap
roadmap_rows roadmap_registers _programme_cell _programme_spec programme_registers`.split(/\s+/);

const NOW = FIXED_NOW;
let tmp;
const F = {};
const L = {};
let BASE;
let sleeper;
let wrapper;

const write = (file, text) => {
  fs.mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  fs.writeFileSync(file, text);
  fs.utimesSync(file, NOW, NOW);
};
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
// The environment's identity outranks -c user.*, so both it and the dates are set here: a recorded commit id holds wherever the suite runs.
const GIT_COMMIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_AUTHOR_DATE: `@${FIXED_NOW} +0000`, GIT_COMMITTER_DATE: `@${FIXED_NOW} +0000` };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_COMMIT } }).trim();
const shell = (script, ...args) => spawnSync('bash', ['-c', `. "${LIB}lock.sh"; ${script}`, '_', ...args], { encoding: 'utf8' }).stdout.replace(/\n+$/, '');
const table = (header, rows) => `${header}\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}\n`;
const register = (covers, rows) => `# Register\n\n${covers}\n\n${table('| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|', rows)}`;

before(() => {
  tmp = slash(fs.realpathSync(fs.mkdtempSync(`${os.tmpdir()}/finish-ws-`)));
  const home = (F.home = `${tmp}/home`);
  const main = (F.main = `${tmp}/main`);
  fs.mkdirSync(main);
  git(main, 'init', '-q');
  const docs = `${main}/docs/dagents`;
  write(`${docs}/plans/2026-01-01-a.md`, '# A\n\n**Spec:** `docs/dagents/specs/s1.md`\n\n### Task 1: one\n\n### Task 2: two\n');
  write(`${docs}/plans/2026-01-01-b.md`, '# B\n\n**Spec:** `docs/dagents/specs/s2.md` (approved)\n\n### Task 1: one\n');
  write(`${docs}/plans/2026-01-01-c.md`, '# C\n\n### Task 1: one\n');
  write(`${docs}/plans/2026-01-01-d.md`, '# D\n\n### Task 1: one\n');
  write(`${docs}/plans/2026-01-01-f.md`, '# F, no tasks\n\n**Spec:**   plain-spec.md tail\n');
  write(`${docs}/plans/2026-01-01-g.md`, '# G\n\n**Spec:** `a`b\n\n### Task 1: one\n');
  write(`${docs}/plans/completed.md`, '- `docs/dagents/plans/2026-01-01-d.md`\r\n');
  for (const s of ['s1', 's2', 's3']) write(`${docs}/specs/${s}.md`, `# ${s}\n`);
  write(`${docs}/registers/epic.md`, register('**Covers:** `docs/dagents/specs/s1.md`, docs/dagents/specs/s0.md', [
    ['1', 'item one', '`docs/dagents/plans/2026-01-01-a.md`', 'acc', 'doing', '-'],
    ['2', 'item two', '`docs/dagents/specs/s2.md`', 'acc', 'open', '-'],
    ['3', 'item three', '-', 'acc', 'open', '-'],
    ['4', 'item four', 'docs/dagents/plans/2026-01-01-f.md', 'acc', 'open', '-'],
    ['5', 'item five', '`docs/dagents/plans/2026-01-01-g.md`', 'acc', 'open', '-'],
  ]));
  write(`${docs}/registers/s2-reg.md`, register('**Covers:** `docs/dagents/specs/s2.md`', [['1', 'x', '-', 'a', 'open', '-']]));
  write(`${docs}/registers/s3-reg.md`, register('**Covers:** docs/dagents/specs/s3.md', [['1', 'x', '`docs/dagents/specs/s1.md`', 'a', 'open', '-']]));
  write(`${docs}/registers/m1.md`, register('', [['1', 'epic', '`docs/dagents/specs/s3.md`', 'a', 'open', '-'],
    ['2', 'e2', '`docs/dagents/specs/s2.md`', 'a', 'deferred', 'later'], ['3', 'e3', '`-`', 'a', 'open', '-']]));
  write(`${docs}/roadmap.md`, `# Roadmap\n\n${table('| M | Name | Exit | Register | State | Note |\n|---|---|---|---|---|---|', [
    ['M1', 'one', 'x', '`docs/dagents/registers/m1.md`', 'open', '-'], ['M2', 'two', 'x', '-', 'open', '-'],
    ['M3', 'three', 'x', 'docs/dagents/registers/epic.md', 'closed', '-'], ['X4', 'no', 'x', 'docs/dagents/registers/s2-reg.md', 'open', '-'],
    ['M5', 'short', 'x', 'docs/dagents/registers/s2-reg.md', 'open']])}\n\`\`\`\n| M9 | fenced | x | docs/dagents/registers/s3-reg.md | open | - |\n\`\`\`\n`);
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'docs');
  git(main, 'branch', 'base');
  F.head = git(main, 'rev-parse', 'HEAD');

  const add = (name, branch) => {
    F[name] = `${tmp}/${name}`;
    git(main, 'worktree', 'add', '-q', F[name], '-b', branch);
  };
  add('wt', 'wt');
  add('ws', 'feat/ws');
  add('wsr', 'feat/wsr');
  add('lane', 'lane/a');
  add('lane2', 'plan/a');
  add('lane3', 'lane/c');
  add('lane4', 'lane/d');
  add('tracked', 'tracked');
  const record = (top, v) => write(`${top}/.dagents/sdd/workspace.json`, typeof v === 'string' ? v : json(v));
  const laneRecord = (top, v) => write(`${top}/.dagents/sdd/worktree.json`, typeof v === 'string' ? v : json(v));
  record(F.ws, { programme: 'docs/dagents/registers/epic.md', branch: 'feat/ws', n: 5, o: { a: [1] }, f: false });
  record(F.wsr, { programme: 'docs/dagents/roadmap.md', branch: 'feat/other' });
  record(F.tracked, { programme: 'docs/dagents/registers/s2-reg.md', branch: 'tracked' });
  git(F.tracked, 'add', '-f', '.dagents/sdd/workspace.json');
  git(F.tracked, 'commit', '-q', '-m', 'record');
  laneRecord(F.lane, { kind: 'made', workspace: F.ws, madeFor: 'docs/dagents/plans/2026-01-01-a.md', branch: 'lane/a', extra: { a: [1, 2] } });
  laneRecord(F.lane2, { kind: 'made', workspace: F.ws, madeFor: 'docs/dagents/plans/2026-01-01-a.md', branch: 'lane/x' });
  laneRecord(F.lane3, { kind: 'made', workspace: `${tmp}/gone`, madeFor: 'p\r', branch: 'lane/c' });
  laneRecord(F.lane4, { kind: 'adopted', workspace: F.ws });
  const ledger = (top, slug, ...done) => write(`${top}/.dagents/sdd/${slug}/progress.md`,
    `# SDD ledger — plan: docs/dagents/plans/${slug}.md\n${done.map((n) => `Task ${n}: complete (commits a..b)\n`).join('')}`);
  ledger(F.ws, '2026-01-01-a', 1);
  ledger(F.ws, '2026-01-01-c', 1);
  ledger(F.ws, '2026-01-01-d');
  ledger(F.ws, '2026-01-01-e');
  ledger(F.ws, '2026-01-01-f');
  write(`${F.ws}/.dagents/sdd/.hidden/progress.md`, '# SDD ledger — plan: docs/dagents/plans/2026-01-01-h.md\n');
  write(`${F.ws}/.dagents/sdd/x-noplan/progress.md`, 'Task 1: complete\n');
  // A merge stopped half-way in wt.
  fs.writeFileSync(`${main}/.git/worktrees/wt/MERGE_HEAD`, `${F.head}\n`);

  F.r2 = `${tmp}/r2`;
  fs.mkdirSync(F.r2);
  git(F.r2, 'init', '-q');
  git(F.r2, 'commit', '-q', '--allow-empty', '-m', 'r2');
  F.r2ws = `${tmp}/r2ws`;
  git(F.r2, 'worktree', 'add', '-q', F.r2ws, '-b', 'r2');
  record(F.r2ws, { branch: 'r2' });
  F.outside = `${tmp}/outside`;
  fs.mkdirSync(F.outside);

  // Runs, and the sessions that own them.
  const runs = `${main}/.dagents/sdd/auto-run`;
  const run = (name, v) => write(`${runs}/${name}.json`, json({ active: true, ...v }));
  run('r1', { runId: 'r1', session: 'live1', workspace: F.ws, plan: 'docs/dagents/plans/2026-01-01-b.md', base: 'base' });
  run('r2', { runId: 'r2', session: 'dead1', workspace: F.ws });
  run('r3', { runId: 7, session: 'live2', workspace: F.ws });
  run('r4', { runId: 'r4', active: false, session: 'live1', workspace: F.ws });
  run('r5', { runId: 'r5', session: 'dead1', plan: 'p', base: 'base' });
  run('r6', { runId: 'r6', session: { x: 1 }, workspace: F.wsr });
  write(`${runs}/bad.json`, '{');
  const beat = (sid, at) => write(`${home}/.claude/dagents/sessions/cockpit/${sid}`, `${at}\n`);
  for (const sid of ['live1', 'live2', 'live3', 'live4-abcdefghij']) beat(sid, NOW);
  beat('dead1', NOW - 4000);
  F.lock = `${main}/.dagents/sdd/finish-lock.json`;

  // A live process, and one that has exited.
  sleeper = spawn('sleep', ['600'], { stdio: 'ignore' });
  F.livePid = sleeper.pid;
  F.liveStart = shell('dr_proc_start "$1"', String(F.livePid));
  F.deadPid = spawnSync('true').pid;
  F.host = shell('dr_host_id');

  const at = '2026-01-01T00:00:00Z';
  const lock = (more) => ({ state: 'held', holder: { kind: 'session', id: 'dead1' }, session: 'dead1', plan: 'docs/dagents/plans/2026-01-01-a.md',
    base: 'base', baseHead: F.head, primaryBranch: 'main', checkout: main, checkoutBranch: 'main', at, ...more });
  Object.assign(L, {
    heldLive: lock({ holder: { kind: 'session', id: 'live4-abcdefghij' }, session: 'live4-abcdefghij' }),
    heldFrees: lock({}),
    heldStale: lock({ baseHead: '0'.repeat(40) }),
    heldNoBase: lock({ base: null }),
    heldOld: (({ checkout, checkoutBranch, ...rest }) => rest)(lock({})),
    heldOldOff: (({ checkout, checkoutBranch, ...rest }) => rest)(lock({ primaryBranch: 'other' })),
    heldMerge: lock({ checkout: F.wt, checkoutBranch: 'wt' }),
    heldNowhere: lock({ checkout: `${tmp}/nowhere` }),
    heldBadBase: lock({ base: 'nosuch' }),
    heldRunLive: lock({ holder: { kind: 'run', id: 'r1' } }),
    heldRunDead: lock({ holder: { kind: 'run', id: 'r5' }, baseHead: '1'.repeat(40) }),
    heldRunFile: lock({ holder: { kind: 'run', id: 'bad' } }),
    heldRunGone: lock({ holder: { kind: 'run', id: 'nope' } }),
    heldRunNum: lock({ holder: { kind: 'run', id: 7 } }),
    withLive: lock({ with: { pid: F.livePid, host: F.host, start: F.liveStart || null }, base: null }),
    withDead: lock({ with: { pid: F.deadPid, host: F.host, start: 'x' }, base: null }),
    withOther: lock({ with: { pid: 1, host: 'elsewhere.example', start: null }, base: null }),
    withBadPid: lock({ with: { pid: 'x', host: F.host }, base: null }),
    withMismatch: lock({ with: { pid: F.livePid, host: F.host, start: '1' }, base: null }),
    // read drops a single trailing separator from its last field.
    withSeparator: lock({ with: { pid: F.livePid, host: F.host, start: `${F.liveStart}\x1f` }, base: null }),
    callerSession: lock({ holder: { kind: 'session', id: 'live3' }, session: 'live3' }),
    callerRun: lock({ holder: { kind: 'run', id: 'r1' }, session: 'live1' }),
    callerWith: lock({ holder: { kind: 'session', id: 'live3' }, with: { pid: 1, host: F.host }, base: null }),
    failed: lock({ state: 'failed', failedHead: F.head }),
    stranded: lock({ state: 'failed', failedHead: F.head, primaryBranch: 'gone', plan: 'p\r' }),
    strandedDetached: lock({ state: 'failed', primaryBranch: null }),
    failedBare: { state: 'failed' },
    oddHolder: { state: 'held', holder: 'str' },
    oddIds: { state: 'held', holder: { kind: 5, id: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] } },
    unicode: { state: 'held', holder: { kind: 'session', id: 'éèêëēėęě-more' } },
    objectId: { state: 'held', holder: { kind: 'session', id: { a: 1 } } },
    runObjectId: { state: 'held', holder: { kind: 'run', id: { a: 1 } } },
    oddState: { state: ['held'] },
    crlf: { state: 'held\r', holder: { kind: 'run', id: 'r\r1' } },
  });
  for (const [k, v] of Object.entries(L)) L[k] = JSON.stringify(v);
  Object.assign(L, { garbage: '{', array: '[1]', empty: '', spaces: ' \n' });

  BASE = caseEnv({ HOME: home, DAGENTS_NOW: String(NOW), TZ: 'UTC' });
  wrapper = wrapperSleeper();
  if (wrapper) BASE.DAGENTS_WRAPPER_PID = wrapper.pid;
});

after(() => {
  wrapper?.stop();
  sleeper?.kill();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const ln = (v) => (v === null ? '' : `${v}\n`);
const shapes = {
  // A line, or nothing with status 1.
  found: (v) => ({ stdout: ln(v), status: v === null ? 1 : 0 }),
  // A line or nothing; status 0.
  opt: (v) => ({ stdout: v === null || v === '' ? '' : `${v}\n`, status: 0 }),
  // Always a line.
  always: (v) => ({ stdout: `${v}\n`, status: 0 }),
  // '' prints nothing, null fails.
  json: (v) => ({ stdout: v ? `${v}\n` : '', status: v === null ? 1 : 0 }),
  lines: (v) => ({ stdout: (v ?? []).map((l) => `${l}\n`).join(''), status: v === null ? 1 : 0 }),
  bool: (v) => ({ stdout: '', status: v ? 0 : 1 }),
  status: (v) => ({ stdout: '', status: v }),
  owner: (v) => ({ stdout: ln(v.out), status: v.status }),
  text: (v) => ({ stdout: v, status: 0 }),
};
// The shell's side of a shape: statuses no caller reads beyond success are
// read as 0 or 1.
const tail = { found: ' || exit 1', bool: ' || exit 1', lines: ' || exit 1', opt: ' || true' };

// Every file and directory under DIRS: path -> [mode, bytes].
function tree(dirs, as = dirs) {
  const out = {};
  const walk = (dir, name) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = `${dir}/${entry.name}`;
      const mode = win32 ? 0 : fs.lstatSync(full).mode & 0o777;
      if (entry.isDirectory()) {
        out[`${name}/${entry.name}`] = [mode, null];
        walk(full, `${name}/${entry.name}`);
      } else out[`${name}/${entry.name}`] = [mode, fs.readFileSync(full, 'latin1')];
    }
  };
  dirs.forEach((dir, i) => walk(dir, as[i]));
  return out;
}

function restore(dirs, saved) {
  const now = tree(dirs);
  for (const file of Object.keys(now).sort().reverse()) if (!(file in saved)) fs.rmSync(file, { recursive: true, force: true });
  for (const [file, [mode, bytes]] of Object.entries(saved)) {
    if (bytes === null) fs.mkdirSync(file, { recursive: true });
    else if (!(file in now) || now[file][1] !== bytes || now[file][0] !== mode) {
      fs.writeFileSync(file, bytes, 'latin1');
      if (!win32) fs.chmodSync(file, mode);
    }
  }
}

function nodeCall(fn, shape) {
  let stderr = '';
  const write = process.stderr.write;
  process.stderr.write = (chunk) => {
    stderr += chunk;
    return true;
  };
  try {
    return { ...shapes[shape](fn()), stderr };
  } finally {
    process.stderr.write = write;
  }
}

const WRITES = new Set(['_fl_free_or_fail', 'fl_settle', 'fl_settle_for_run']);
const covered = new Set();

// CASES from CWD: one bash sources the libraries once and runs each case in a
// subshell; a case that may write leaves its state directory for the
// comparison and gets the one before it back. Each case first puts its lock
// in place (`-` for none), so a read case needs no restore. The module runs
// each case in process the same way: output, status and files must be equal.
// The values a case's result holds that differ from one run to the next.
const CTX = () => ({ tmp, home: F.home, pids: [wrapper?.pid, sleeper?.pid, F.deadPid].filter(Boolean), starts: [F.liveStart], host: HOSTS, version: VERSION, root: REPO_ROOT });
const T = twins(import.meta.url, ['auto-run', 'workspace', 'roadmap'].map((lib) => `${LIB}${lib}.sh`));

function compareMany(cases, cwd, extra = {}) {
  const env = { ...BASE, ...extra };
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k];
  const dir = slash(fs.mkdtempSync(`${tmp}/batch-`));
  const state = `${F.main}/.dagents`;
  const prelude = `lock=${q(F.lock)}
put() { if [ "$1" = - ]; then rm -f "$lock"; else printf '%s' "$1" > "$lock"; fi; }`;
  const scripts = cases.map(([label, lock, script, , shape]) => `${WRITES.has(label) ? '' : '#pure\n'}put ${q(lock ?? '-')}; ${script}${tail[shape] ?? ''}`);
  const live = T.shell;
  if (live) runBatch([`${LIB}auto-run.sh`, `${LIB}workspace.sh`, `${LIB}roadmap.sh`], scripts, { cwd, env: { ...env, PWD: cwd }, dir, watched: [state], prelude });
  fs.rmSync(F.lock, { force: true });
  const saved = tree([state]);
  cases.forEach(([label, lock, script, fn, shape], i) => {
    covered.add(label);
    // Some bash builds (Ubuntu's 5.2.21, not Debian's 5.2.37) print their own
    // regcomp error for a slug that leaves a bracket open; node has no such line.
    // Node words jq errors as jq 1.7 does; jq 1.8 (Homebrew) brackets the key.
    // jq.exe ends its message with \r\n, which node does not write.
    const rawErr = live ? fs.readFileSync(`${dir}/${i}.err`, 'utf8') : '';
    const shErr = (win32 ? rawErr.replace(/\r\n/g, '\n') : rawErr).replace(/^.*: line \d+: \[\[: invalid regular expression .*\n/gm, '')
      .replace(/^(jq: error \(at [^)]*\): Cannot index \w+ with \w+) \((.*)\)$/gm, '$1 $2');
    const sh = live ? { stdout: fs.readFileSync(`${dir}/${i}.out`, 'utf8'), stderr: shErr, status: Number(fs.readFileSync(`${dir}/${i}.st`, 'utf8')) } : undefined;
    if (lock === null) fs.rmSync(F.lock, { force: true });
    else fs.writeFileSync(F.lock, lock);
    const node = inProcess(cwd, env, () => nodeCall(fn, shape));
    if (WRITES.has(label)) {
      if (sh) sh.files = tree([`${dir}/${i}.f0`], [state]);
      node.files = tree([state]);
      restore([state], saved);
    }
    T.check({ id: canonical(`${label}: ${script} in ${cwd} with ${JSON.stringify(extra)} and lock ${lock}`, CTX()), fn: label, node: canonical(node, CTX()), shell: sh && canonical(sh, CTX()) });
  });
  fs.rmSync(F.lock, { force: true });
  fs.rmSync(dir, { recursive: true, force: true });
}

// [label, lock, script, fn, shape]: SCRIPT is the shell call, FN the module's.
const k = (label, lock, script, fn, shape) => [label, lock, script, fn, shape];
const runs = '"$(ar_runs_json)"';

// The reads of the lock on disk, for each lock; FULL adds the calls that
// read the run files themselves.
const FULL = new Set(['free', 'heldLive', 'heldStale', 'heldRunDead', 'withDead', 'failed', 'stranded', 'garbage']);
function diskCases(name) {
  const lock = name === 'free' ? null : L[name];
  const full = FULL.has(name);
  return [
    k('fl_json', lock, 'fl_json', () => FL.flJson(), 'json'),
    k('fl_state', lock, 'fl_state', () => FL.flState(), 'found'),
    k('fl_holder_text', lock, 'fl_holder_text', () => FL.flHolderText(), 'opt'),
    ...(full ? [k('fl_settle', lock, 'fl_settle', () => FL.flSettle(), 'status')] : []),
    k('fl_settle', lock, `fl_settle ${runs}`, () => FL.flSettle(S.arRunsJson()), 'status'),
    ...(full || name.startsWith('heldRun') ? ['r1', 'r5'].map((id) => k('fl_settle_for_run', lock, `fl_settle_for_run ${id}`, () => FL.flSettleForRun(id), 'status')) : []),
    k('fl_stranded', lock, 'fl_stranded', () => FL.flStranded(), 'bool'),
    k('_ar_lock_json', lock, '_ar_lock_json', () => S.arLockJson(), 'always'),
    k('ar_lock_notice', lock, 'ar_lock_notice', () => S.arLockNotice(), 'found'),
    ...(full ? ['in-place', 'worktree'] : ['in-place']).map((iso) => k('ar_lock_refusal', lock, `ar_lock_refusal "$PWD" ${iso}`, () => S.arLockRefusal(process.env.PWD, iso), 'found')),
    ...(full ? [k('ar_lock_refusal', lock, `ar_lock_refusal ${q(F.wt)} in-place`, () => S.arLockRefusal(F.wt, 'in-place'), 'found')] : []),
  ];
}

// The functions given a lock's JSON, with no lock on disk.
const PARSED = (name) => name !== 'garbage';
function jsonCases(name) {
  const j = L[name];
  const held = name.startsWith('held') || name.startsWith('with');
  return [
    k('fl_holder_text', null, `fl_holder_text ${q(j)}`, () => FL.flHolderText(j), 'opt'),
    k('_fl_is_caller', null, `_fl_is_caller ${q(j)} "$(fl_caller)"`, () => FL.flIsCaller(j, FL.flCaller()), 'bool'),
    ...(PARSED(name) ? [k('_fl_holder_live', null, `_fl_holder_live ${q(j)} ${runs}`, () => FL.flHolderLive(j, S.arRunsJson()), 'bool')] : []),
  ].concat(!PARSED(name) ? [] : [
    k('fl_frees', null, `fl_frees ${q(j)}; echo "$? $FL_FAILED_HEAD"`, () => {
      const { frees, failedHead } = FL.flFrees(j);
      return `${frees ? 0 : 1} ${failedHead}\n`;
    }, 'text'),
  ], held ? [k('_fl_free_or_fail', j, `_fl_free_or_fail ${q(j)}`, () => FL.flFreeOrFail(j), 'status')] : [], [
    k('_fl_stranded_json', null, `_fl_stranded_json ${q(j)}`, () => FL.flStrandedJson(j), 'bool'),
    k('_ar_lock_stranded', null, `_ar_lock_stranded ${q(j)}`, () => S.arLockStranded(j), 'bool'),
  ]);
}

const LOCKS = () => ['free', ...Object.keys(L)];

test('diff: the finish lock on disk, for each lock', () => {
  compareMany(LOCKS().flatMap(diskCases), F.main);
  compareMany(['free', 'callerSession', 'callerRun', 'callerWith', 'heldLive', 'heldRunLive', 'failed', 'stranded', 'garbage'].flatMap(diskCases), F.main, { AR_SESSION: 'live1' });
  compareMany(['callerSession', 'callerRun', 'callerWith', 'heldLive'].flatMap(diskCases), F.main, { AR_SESSION: 'live3' });
  compareMany(['free', 'heldLive', 'heldFrees', 'stranded', 'garbage'].flatMap(diskCases), F.wt);
  compareMany(['heldLive', 'heldStale', 'stranded'].flatMap(diskCases), F.outside, { AR_LOCK_PRIMARY: F.main });
  compareMany(['free', 'heldLive'].flatMap(diskCases), F.outside);
});

test('diff: the finish lock given as JSON', () => {
  compareMany(Object.keys(L).flatMap(jsonCases), F.main);
  compareMany(['callerSession', 'callerRun', 'callerWith', 'heldLive', 'empty'].flatMap(jsonCases), F.main, { AR_SESSION: 'live3' });
  compareMany(['callerSession', 'callerRun', 'heldRunLive'].flatMap(jsonCases), F.main, { AR_SESSION: 'live1' });
  compareMany(['heldMerge', 'stranded'].flatMap(jsonCases), F.wt);
});

test('diff: the lock helpers', () => {
  const cases = [
    k('_fl_primary', null, '_fl_primary', () => FL.flPrimary(), 'found'),
    k('_fl_primary', null, '_fl_primary /x', () => FL.flPrimary('/x'), 'found'),
    k('fl_file', null, 'fl_file', () => FL.flFile(), 'found'),
    k('fl_file', null, `fl_file ${q(F.r2)}`, () => FL.flFile(F.r2), 'found'),
    k('fl_json', null, `fl_json ${q(F.r2)}`, () => FL.flJson(F.r2), 'json'),
    k('fl_state', null, `fl_state ${q(F.r2)}`, () => FL.flState(F.r2), 'found'),
    k('fl_caller', null, 'fl_caller', () => FL.flCaller(), 'opt'),
    k('fl_caller', null, `fl_caller ${runs}`, () => FL.flCaller(S.arRunsJson()), 'opt'),
    k('fl_caller', null, `fl_caller '[]'`, () => FL.flCaller([]), 'opt'),
    ...[F.main, F.wt, F.ws, `${tmp}/nowhere`, ''].map((dir) => k('_fl_branch', null, `_fl_branch ${q(dir)}`, () => FL.flBranch(dir), 'opt')),
    ...['base', 'nosuch', 'HEAD~1', F.head].map((ref) => k('_fl_rev', null, `_fl_rev ${q(F.main)} ${q(ref)}`, () => FL.flRev(F.main, ref), 'opt')),
    ...['r1', 'bad', 'nope', 'legacy', '7'].map((id) => k('_fl_run_file_present', null, `_fl_run_file_present ${id}`, () => FL.flRunFilePresent(id), 'bool')),
    ...[[F.livePid, F.host, F.liveStart], [F.livePid, F.host, ''], [F.livePid, F.host, '1'], [F.deadPid, F.host, ''], [F.livePid, 'elsewhere', '1'],
      ['x', F.host, ''], ['', '', ''], [`0${F.livePid}`, F.host, '']]
      .map(([pid, host, start]) => k('_fl_proc_live', null, `_fl_proc_live ${q(pid)} ${q(host)} ${q(start)}`, () => FL.flProcLive(String(pid), host, start), 'bool')),
  ];
  for (const [cwd, extra] of [[F.main, {}], [F.main, { AR_SESSION: 'live1' }], [F.main, { AR_SESSION: 'live2' }], [F.wt, { AR_SESSION: 'live9' }],
    [F.outside, {}], [F.outside, { AR_LOCK_PRIMARY: F.main, AR_SESSION: 'live1' }]]) compareMany(cases, cwd, extra);
  // A run's caller also holds a lock its session took: callerSession and
  // callerWith are held by session live3, callerRun by run r1.
  const callers = ['callerSession', 'callerRun', 'callerWith'].flatMap((name) => ['run r1', 'session live3'].map((caller) =>
    k('_fl_is_caller', null, `_fl_is_caller ${q(L[name])} ${q(caller)}`, () => FL.flIsCaller(L[name], caller), 'bool')));
  for (const session of ['live3', 'live9']) compareMany(callers, F.main, { AR_SESSION: session });
  assert.equal(inProcess(F.main, { ...BASE, AR_SESSION: 'live3' }, () => FL.flIsCaller(L.callerSession, 'run r1')), true);
  assert.equal(inProcess(F.main, { ...BASE, AR_SESSION: 'live9' }, () => FL.flIsCaller(L.callerSession, 'run r1')), false);
});

// The workspace functions from CWD.
function workspaceCases() {
  const cases = [];
  const add = (label, script, fn, shape) => cases.push(k(label, null, script, fn, shape));
  for (const name of ['2026-01-01-a.md', 'docs/x/2026-01-01-b-c.md', 'plain.md', 'dir/', '', '2026-1-01-x.md', 'x.md.md', '/', '2026-01-01-.md']) {
    add('ws_slug', `ws_slug ${q(name)}`, () => W.wsSlug(name), 'always');
  }
  for (const dir of ['', '.', F.ws, F.lane, `${F.main}/.git`, F.outside]) add('_ws_checkout', `_ws_checkout ${q(dir)}`, () => W.wsCheckout(dir), 'found');
  for (const [a, b] of [[F.ws, F.ws], [F.ws, `${F.ws}/`], [F.ws, F.lane], ['', F.ws], [F.ws, '']]) add('_ws_same', `_ws_same ${q(a)} ${q(b)}`, () => W.wsSame(a, b), 'bool');
  for (const top of [F.ws, '']) {
    add('_ws_record', `_ws_record ${q(top)}`, () => W.wsRecord(top), 'always');
    add('_ws_lane_record', `_ws_lane_record ${q(top)}`, () => W.wsLaneRecord(top), 'always');
  }
  for (const top of [F.lane, F.lane3, F.lane4, F.ws, F.main]) {
    for (const key of ['workspace', 'madeFor', 'branch', 'extra', 'nosuch']) add('_ws_lane_field', `_ws_lane_field ${q(top)} ${key}`, () => W.wsLaneField(top, key), 'found');
  }
  for (const [name, top] of [['docs/dagents/plans/x.md', F.ws], [`${F.ws}/docs/dagents/plans/x.md`, F.ws], ['./docs/superpowers/plans/y.md', F.ws],
    ['docs\\dagents\\plans\\z.md', F.ws], ['/abs/x.md', ''], ['././docs/dagents/plans/w.md', F.ws], ['./a/./b', '.'], [`${F.ws}/x`, `${F.ws}/`]]) {
    add('_ws_plan_key', `_ws_plan_key ${q(name)} ${q(top)}`, () => W.wsPlanKey(name, top), 'always');
    add('_ws_rel', `_ws_rel ${q(top)} ${q(name)}`, () => W.wsRel(top, name), 'always');
  }
  for (const dir of ['', F.ws, F.lane, F.lane2, F.lane3, F.lane4, F.tracked, F.r2ws, F.main]) {
    // Every caller reads ws_top through $(…): under Git Bash its record branch
    // prints cygpath's line end and then its own.
    add('ws_top', `t=$(ws_top ${q(dir)}) && printf '%s\\n' "$t"`, () => W.wsTop(dir), 'found');
    add('ws_lane_plan', `ws_lane_plan ${q(dir)}`, () => W.wsLanePlan(dir), 'found');
    add('ws_unreadable', `ws_unreadable ${q(dir)}`, () => W.wsUnreadable(dir), 'found');
  }
  for (const top of [F.ws, F.tracked, F.main]) add('_ws_untracked_record', `_ws_untracked_record ${q(top)}`, () => W.wsUntrackedRecord(top), 'bool');
  for (const [key, top] of [['programme', ''], ['branch', F.ws], ['n', F.ws], ['o', F.ws], ['f', F.ws], ['nosuch', F.ws], ['branch', F.r2ws], ['programme', F.r2ws]]) {
    add('ws_get', `ws_get ${key} ${q(top)}`, () => W.wsGet(key, top), 'found');
  }
  for (const slug of ['2026-01-01-a', '2026-01-01-c', '2026-01-01-d', '2026-01-01-e', '2026-01-01-f', 'x-noplan']) {
    const file = `${F.ws}/.dagents/sdd/${slug}/progress.md`;
    add('_ws_ledger_open', `_ws_ledger_open ${q(file)} ${q(F.ws)}`, () => W.wsLedgerOpen(file, F.ws), 'bool');
  }
  for (const [branch, plan] of [['plan/a', '2026-01-01-a.md'], ['auto/a-2', 'docs/dagents/plans/2026-01-01-a.md'], ['auto/a-x', '2026-01-01-a.md'],
    ['feat/a', '2026-01-01-a.md'], ['auto/aXb', '2026-01-01-a.b.md'], ['plan/a.b', '2026-01-01-a.b.md'], ['plan/(', '2026-01-01-(.md'],
    ['plan/aaaaaaaaaaaaaaaaaaaaaaaaaX', '2026-01-01-(a+)+$.md'], ['plan/(a+)+$-2', '2026-01-01-(a+)+$.md'], ['', ''], ['plan/', '']]) {
    add('_ws_own_branch', `_ws_own_branch ${q(branch)} ${q(plan)}`, () => W.wsOwnBranch(branch, plan), 'bool');
  }
  const a = 'docs/dagents/plans/2026-01-01-a.md';
  for (const [dir, ...except] of [[F.ws], [F.ws, a], [F.ws, a, 'docs/dagents/plans/2026-01-01-e.md'],
    [F.ws, a, './docs/dagents/plans/2026-01-01-e.md', 'docs/dagents/plans/2026-01-01-f.md'],
    [F.ws, a, 'docs/dagents/plans/2026-01-01-e.md', 'docs/dagents/plans/2026-01-01-f.md', 'docs/dagents/plans/2026-01-01-b.md'],
    [F.wsr], [F.lane], [F.lane2], [F.lane2, a], [F.main], [F.outside], ['']]) {
    add('ws_busy', `ws_busy ${[dir, ...except].map(q).join(' ')}`, () => W.wsBusy(dir, ...except), 'found');
  }
  for (const top of [F.ws, F.main, '']) add('ws_lanes', `ws_lanes ${q(top)}`, () => W.wsLanes(top), 'lines');
  // Every caller skips blank lines: under Git Bash dr_native_path ends each line
  // through cygpath before ws_all's own echo.
  for (const primary of ['', F.main, F.r2]) add('ws_all', `ws_all ${q(primary)} | grep -v '^$'; (exit "\${PIPESTATUS[0]}")`, () => W.wsAll(primary), 'lines');
  for (const top of [F.ws, F.wsr, F.tracked, F.r2ws]) add('_ws_owned', `_ws_owned ${q(top)}`, () => W.wsOwned(top), 'lines');
  for (const [top, prog] of [[F.ws, 'docs/dagents/registers/epic.md'], [F.main, 'docs/dagents/roadmap.md'], [F.main, 'docs/dagents/registers/none.md']]) {
    add('_ws_owned_prog', `_ws_owned_prog ${q(top)} ${q(prog)}`, () => W.wsOwnedProg(top, prog), 'lines');
  }
  for (const [key, file] of [[a, `${F.ws}/${a}`], ['docs/dagents/plans/2026-01-01-b.md', `${F.ws}/docs/dagents/plans/2026-01-01-b.md`],
    ['docs/dagents/plans/2026-01-01-g.md', `${F.ws}/docs/dagents/plans/2026-01-01-g.md`], ['docs/dagents/plans/2026-01-01-c.md', `${F.ws}/docs/dagents/plans/2026-01-01-c.md`],
    ['docs/dagents/plans/x.md', `${F.ws}/missing.md`]]) {
    add('_ws_owns_plan', `_ws_owns_plan "$(_ws_owned ${q(F.ws)})" ${q(key)} ${q(file)}`, () => W.wsOwnsPlan(W.wsOwned(F.ws), key, file), 'bool');
  }
  for (const [kind, path, primary = ''] of [['programme', 'docs/dagents/registers/epic.md'], ['register', 'docs/dagents/registers/s2-reg.md'],
    ['register', 'docs/dagents/roadmap.md'], ['register', 'docs/dagents/registers/m1.md'], ['spec', 'docs/dagents/specs/s1.md'], ['spec', 'docs/dagents/specs/s3.md'],
    ['spec', 'docs/dagents/specs/none.md'], ['plan', a], ['plan', `${F.ws}/${a}`], ['plan', 'docs/dagents/plans/2026-01-01-b.md'], ['plan', 'docs/dagents/plans/2026-01-01-c.md'],
    ['task', a], ['plan', a, F.r2], ['spec', 'docs/dagents/specs/s1.md', F.main]]) {
    add('ws_owner', `ws_owner ${kind} ${q(path)} ${q(primary)}`, () => W.wsOwner(kind, path, primary), 'owner');
  }
  for (const [kind, path] of [['plan', a], ['spec', 'docs/dagents/specs/s3.md'], ['register', 'docs/dagents/registers/none.md'], ['task', a]]) {
    add('ws_outside', `ws_outside ${kind} ${q(path)}`, () => W.wsOutside(kind, path), 'found');
  }
  return cases;
}

// The lib/roadmap.sh functions ws_owner reaches.
function roadmapCases() {
  const cases = [];
  const add = (label, script, fn, shape) => cases.push(k(label, null, script, fn, shape));
  for (const name of ['docs/dagents/roadmap.md', './docs/dagents/roadmap.md', 'docs/forge/roadmap.md', 'docs/dagents/roadmaps/x.md', 'docs/dagents/roadmaps/',
    'docs/dagents/registers/epic.md', 'roadmap.md']) add('_roadmap_is_roadmap', `_roadmap_is_roadmap ${q(name)}`, () => R.roadmapIsRoadmap(name), 'bool');
  for (const file of [`${F.main}/docs/dagents/roadmap.md`, `${F.main}/docs/dagents/registers/m1.md`]) add('roadmap_rows', `roadmap_rows ${q(file)}`, () => R.roadmapRows(file), 'lines');
  for (const reg of ['docs/dagents/registers/m1.md', 'docs/dagents/registers/epic.md', 'docs/dagents/registers/none.md']) {
    add('roadmap_registers', `roadmap_registers ${q(F.main)} ${q(reg)}`, () => R.roadmapRegisters(F.main, reg), 'lines');
  }
  for (const cell of ['`x`', '-', '', '`-`', 'x', '``', '`', 'a`b']) add('_programme_cell', `_programme_cell ${q(cell)}`, () => R.programmeCell(cell), 'opt');
  for (const p of ['a', 'b', 'c', 'f', 'g']) {
    const file = `${F.main}/docs/dagents/plans/2026-01-01-${p}.md`;
    add('_programme_spec', `_programme_spec ${q(file)}`, () => R.programmeSpec(file), 'always');
  }
  for (const [root, prog] of [[F.main, 'docs/dagents/registers/epic.md'], [F.main, 'docs/dagents/roadmap.md'], [F.ws, 'docs/dagents/roadmap.md'],
    [F.main, 'docs/dagents/registers/none.md'], [F.main, 'docs/dagents/roadmaps/none.md']]) {
    add('programme_registers', `programme_registers ${q(root)} ${q(prog)}`, () => R.programmeRegisters(root, prog), 'lines');
  }
  return cases;
}

test('diff: workspaces, lanes and what a programme owns', () => {
  compareMany([...workspaceCases(), ...roadmapCases()], F.main);
  const some = workspaceCases().filter(([label, , script]) => ['ws_top', 'ws_unreadable', 'ws_outside'].includes(label) && !/ws_(top|unreadable) '\//.test(script)
    || (label === 'ws_get' && script.startsWith("ws_get programme ''")) || (label === 'ws_all' && script.startsWith("ws_all ''"))
    || (label === 'ws_owner' && script.startsWith('ws_owner plan')));
  for (const cwd of [F.ws, F.lane, F.r2ws, F.outside]) compareMany(some, cwd);
});

test('diff: every listed function has a case', () => {
  assert.deepEqual(FUNCTIONS.filter((name) => !covered.has(name)), []);
});
