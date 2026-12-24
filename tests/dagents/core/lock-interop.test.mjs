import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { LockBusy, lockBase, locked } from '../../../plugins/dagents/scripts/lib/core/lock.mjs';
import { shellCall } from './core-harness.mjs';

const win32 = process.platform === 'win32';
const darwin = process.platform === 'darwin';
// Git Bash reads C:/x as a path, C:\x not always.
const slash = p => (win32 ? p.replace(/\\/g, '/') : p);
const LIB = slash(fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/lock.sh', import.meta.url)));
const LAUNCH = slash(fileURLToPath(new URL('./fixtures/node-launch.sh', import.meta.url)));
const MODULE = new URL('../../../plugins/dagents/scripts/lib/core/lock.mjs', import.meta.url).href;
const VARS = ['DAGENTS_FLOCK', 'DAGENTS_PAUSE_AT', 'DAGENTS_PAUSE_DIR', 'DAGENTS_WRAPPER_PID', 'DAGENTS_LOCK_TENTHS', 'DAGENTS_LOCK_STALE_SECONDS'];
const NO_FLOCK = { DAGENTS_FLOCK: 'no-such-flock' };
const REFUSAL = 'dagents: no wrapper process id; run through the bash wrapper';

// Both writers take FILE's lock (a FILE ending in / is the base itself, as the
// claims directory's is) for: count (a JSON counter), row (a row appended),
// claim (a file named after the claims already there), hold (pause at
// lock-held, after writing who holds it to INFO), once (one empty command;
// the Node writer leaves the file N, when given, before it asks for the lock
// and prints the milliseconds from then until it had it).
const SHELL_WRITER = `. "$1"; shift
op=$1 file=$2 n=$3 go=$4 who=$5
case $file in */) base=$file ;; *) base=$(dr_lock_base "$file") || exit 1 ;; esac
count_up() {
  local text re='"count":([0-9]+)'
  text=$(cat "$file")
  [[ $text =~ $re ]] || return 1
  printf '{"count":%d}\\n' "$((BASH_REMATCH[1] + 1))" > "$file.$who" && mv -f -- "$file.$who" "$file"
}
row() { { cat "$file"; printf '| %s %s |\\n' "$who" "$step"; } > "$file.$who" && mv -f -- "$file.$who" "$file"; }
claim() { local f k=0; for f in "$file"*; do [ -e "$f" ] && k=$((k + 1)); done; : > "$file$k"; }
case $op in
  hold) printf '{"pid":%s}' "$$" > "$n"; dr_locked "$base" true ;;
  once) dr_locked "$base" true ;;
  *)
    while [ ! -e "$go" ]; do sleep 0.01; done
    case $op in count) fn=count_up ;; *) fn=$op ;; esac
    for ((step = 1; step <= n; step++)); do dr_locked "$base" "$fn" || exit 1; done ;;
esac
`;
const NODE_WRITER = `import fs from 'node:fs';
import { LockFailed, lockBase, locked } from ${JSON.stringify(MODULE)};
const [op, file, n, go, who] = process.argv.slice(2);
const base = file.endsWith('/') ? file : lockBase(file);
const tick = new Int32Array(new SharedArrayBuffer(4));
const ops = {
  count: () => fs.writeFileSync(file, JSON.stringify({ count: JSON.parse(fs.readFileSync(file, 'utf8')).count + 1 }) + '\\n'),
  row: i => fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + '| ' + who + ' ' + i + ' |\\n'),
  claim: () => fs.writeFileSync(file + fs.readdirSync(file).filter(f => !f.startsWith('.')).length, ''),
};
try {
  if (op === 'hold') {
    fs.writeFileSync(n, JSON.stringify({ pid: process.pid, wrapper: process.env.DAGENTS_WRAPPER_PID }));
    locked(base, () => {});
  } else if (op === 'once') {
    const started = Date.now();
    if (n) fs.writeFileSync(n, '');
    locked(base, () => {});
    process.stdout.write(String(Date.now() - started));
  } else {
    while (!fs.existsSync(go)) Atomics.wait(tick, 0, 0, 10);
    for (let i = 1; i <= Number(n); i++) locked(base, () => ops[op](i));
  }
} catch (error) {
  if (!(error instanceof LockFailed)) throw error;
  process.stderr.write(error.message + '\\n');
  process.exitCode = 1;
}
`;
// Asks for FILE's lock once and prints what the wait did: the busy message,
// the milliseconds spent, the sleeps (logged in place of sleeping when ARG
// is `record`; when it is `signal`, slept after MARKER is written before the
// first; when it is `rehost`, the lock's host is rewritten to another
// machine's while held), the reclaim calls and, when it had the lock, the
// time it did.
const PROBE = `import fs from 'node:fs';
import { LockBusy, lockBase, locked, reclaimCountForTest, setLockSleepForTest } from ${JSON.stringify(MODULE)};
const [file, mode, marker] = process.argv.slice(2);
const base = lockBase(file);
const sleeps = [];
const tick = new Int32Array(new SharedArrayBuffer(4));
if (mode === 'record') setLockSleepForTest(ms => { sleeps.push(ms); });
if (mode === 'signal') {
  setLockSleepForTest(ms => {
    if (!fs.existsSync(marker)) fs.writeFileSync(marker, '');
    Atomics.wait(tick, 0, 0, ms);
  });
}
const before = reclaimCountForTest();
const started = Date.now();
let busy = '';
let got = 0;
try {
  locked(base, () => {
    got = Date.now();
    if (mode === 'rehost') fs.writeFileSync(base + '.lockd/host', 'other-host\\n');
  });
} catch (error) {
  if (!(error instanceof LockBusy)) throw error;
  busy = error.message;
}
process.stdout.write(JSON.stringify({ busy, ms: Date.now() - started, sleeps, reclaims: reclaimCountForTest() - before, got }));
`;

let root;
let writer;
let prober;
let repoCount = 0;
const saved = {};
const children = new Set();

function env(extra = {}) {
  const result = { ...process.env };
  for (const key of VARS) delete result[key];
  return { ...result, ...extra };
}

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
}

// A repository holding the four files the writers share, as their writers
// leave them before the first write.
function fixture() {
  const dir = path.join(root, `repo-${++repoCount}`);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q');
  const files = {
    'run-state': ['count', '.dagents/sdd/auto-run/s-1.json', '{"count":0}\n'],
    register: ['row', 'docs/dagents/registers/2026-01-01-x-auto.md', '# register\n'],
    handoff: ['count', '.dagents/handoff/2026-01-01-x.md', '{"count":0}\n'],
    claims: ['claim', '.dagents/handoff/claims/', null],
  };
  return Object.fromEntries(Object.entries(files).map(([kind, [op, rel, text]]) => {
    const file = path.join(dir, rel);
    if (text === null) fs.mkdirSync(file, { recursive: true });
    else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    return [kind, { op, file: slash(file) + (text === null ? '/' : '') }];
  }));
}

function track(child) {
  children.add(child);
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.done = new Promise(resolve => child.on('close', (status, signal) => {
    children.delete(child);
    resolve({ status, signal, stdout, stderr });
  }));
  return child;
}

const shellSide = (args, extra) => track(spawn('bash', ['-c', SHELL_WRITER, '_', LIB, ...args], { env: env(extra), timeout: 240000 }));
const nodeSide = (args, extra) => track(spawn('bash', [LAUNCH, slash(writer), ...args], { env: env(extra), timeout: 240000 }));

async function waitFor(file) {
  for (let i = 0; i < 1500 && !fs.existsSync(file); i++) await delay(20);
  assert.ok(fs.existsSync(file), `${file} never appeared`);
}

// A holder of FILE's lock paused at lock-held: its process, who it is, and
// the go file that lets it finish.
async function holder(side, file, extra = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'pause-'));
  const info = path.join(dir, 'info.json');
  const child = side(['hold', file, slash(info)], { ...extra, DAGENTS_PAUSE_AT: 'lock-held', DAGENTS_PAUSE_DIR: slash(dir) });
  await waitFor(path.join(dir, 'lock-held.reached'));
  return { child, info: JSON.parse(fs.readFileSync(info, 'utf8')), go: path.join(dir, 'lock-held.go') };
}

async function released({ child, go }) {
  fs.writeFileSync(go, '');
  const result = await child.done;
  assert.equal(result.status, 0, result.stderr);
}

// Killed inside the lock. On Git Bash the launcher and node are two Windows
// processes, so node is killed by its own pid too; a shell holder is killed by
// its MSYS pid, since ending the Windows bash leaves the MSYS process running.
async function killed({ child, info }) {
  if (win32 && info.wrapper !== undefined) process.kill(info.pid, 'SIGKILL');
  else if (win32) spawnSync('bash', ['-c', 'kill -9 "$1" 2>/dev/null; exit 0', '_', String(info.pid)], { timeout: 30000 });
  child.kill('SIGKILL');
  await child.done;
}

function lockDir(file) {
  return `${lockBase(file)}.lockd`;
}

// A live process's pid as the shell's judges see it (MSYS's on Git Bash):
// exec keeps the shell's pid.
async function sleeper() {
  const child = track(spawn('bash', ['-c', 'echo $$; exec sleep 60'], { env: env() }));
  const pid = await new Promise(resolve => child.stdout.once('data', chunk => resolve(String(chunk).trim())));
  return { child, pid };
}

async function probe(file, tenths, mode = 'real', marker = '') {
  const child = track(spawn('bash', [LAUNCH, slash(prober), file, mode, marker], { env: env({ ...NO_FLOCK, DAGENTS_LOCK_TENTHS: String(tenths) }), timeout: 240000 }));
  const result = await child.done;
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function readRecord(dir) {
  return Object.fromEntries(fs.readdirSync(dir).sort().map(name => [name, fs.readFileSync(path.join(dir, name), 'utf8')]));
}

before(() => {
  for (const key of ['GIT_CEILING_DIRECTORIES', 'GIT_DIR', 'GIT_WORK_TREE', ...VARS]) saved[key] = process.env[key];
  delete process.env.GIT_DIR;
  delete process.env.GIT_WORK_TREE;
  for (const key of VARS) delete process.env[key];
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'core-lock-interop-')));
  process.env.GIT_CEILING_DIRECTORIES = root;
  writer = path.join(root, 'writer.mjs');
  fs.writeFileSync(writer, NODE_WRITER);
  prober = path.join(root, 'probe.mjs');
  fs.writeFileSync(prober, PROBE);
});

after(() => {
  for (const child of children) child.kill('SIGKILL');
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('writers', { timeout: 480000 }, async t => {
  const modes = [];
  if (!win32 && spawnSync('bash', ['-c', 'command -v flock'], { env: env() }).status === 0) {
    const probe = path.join(root, 'probe');
    const refused = spawnSync('bash', ['-c', 'flock -w 1 -E 75 9 9>>"$1"', '_', probe], { env: env(), timeout: 30000 }).status !== 0;
    if (refused) {
      // A flock without -w or -E: both sides fail alike.
      const file = fixture()['run-state'].file;
      const shell = await shellSide(['once', file], {}).done;
      const node = await nodeSide(['once', file], {}).done;
      assert.equal(node.stderr, shell.stderr);
      assert.equal(node.status, shell.status);
      assert.notEqual(shell.status, 0);
      t.diagnostic('flock refuses -w 1 -E 75: compared the failures');
    } else modes.push(['flock', {}]);
  } else t.diagnostic('no flock here: the flock writers are not run');
  modes.push(['lock directory', NO_FLOCK]);

  for (const [mode, extra] of modes) {
    const files = fixture();
    const go = path.join(root, `go-${repoCount}`);
    const runs = [];
    for (const [kind, { op, file }] of Object.entries(files)) {
      for (const [who, side] of [['sh', shellSide], ['node', nodeSide]]) {
        runs.push([`${mode} ${kind} ${who}`, side([op, file, '50', slash(go), who], extra)]);
      }
    }
    fs.writeFileSync(go, '');
    for (const [name, child] of runs) {
      const result = await child.done;
      assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    }
    const read = kind => fs.readFileSync(files[kind].file, 'utf8');
    assert.equal(read('run-state'), '{"count":100}\n', `${mode}: run-state counter`);
    assert.equal(read('handoff'), '{"count":100}\n', `${mode}: handoff counter`);
    const rows = read('register').split('\n').filter(line => line.startsWith('| ')).sort();
    const wanted = ['sh', 'node'].flatMap(who => Array.from({ length: 50 }, (_, i) => `| ${who} ${i + 1} |`)).sort();
    assert.deepEqual(rows, wanted, `${mode}: register rows`);
    const claims = fs.readdirSync(files.claims.file).filter(name => !name.startsWith('.')).map(Number).sort((a, b) => a - b);
    assert.deepEqual(claims, Array.from({ length: 100 }, (_, i) => i), `${mode}: claims`);
    if (mode === 'lock directory') {
      const locks = path.join(path.dirname(lockBase(files['run-state'].file)));
      assert.deepEqual(fs.readdirSync(locks).filter(name => name.endsWith('.lockd')), [], 'every lock directory released');
      assert.ok(!fs.existsSync(`${files.claims.file}.lockd`), 'the claims lock released');
    }
  }
});

test('dead-holder', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  // A taker that judged the holder alive would wait out 20 s and fail on its
  // status; finishing under half that shows it took the lock without waiting.
  const taker = { ...NO_FLOCK, DAGENTS_LOCK_TENTHS: '200' };

  const node = await holder(nodeSide, file, NO_FLOCK);
  await killed(node);
  assert.ok(fs.existsSync(`${lockDir(file)}/pid`), 'the killed node holder left its lock');
  const started = Date.now();
  const shell = await shellSide(['once', file], taker).done;
  assert.equal(shell.status, 0, shell.stderr);
  assert.ok(Date.now() - started < 10000, `the shell took ${Date.now() - started} ms`);

  const shellHolder = await holder(shellSide, file, NO_FLOCK);
  await killed(shellHolder);
  assert.ok(fs.existsSync(`${lockDir(file)}/pid`), 'the killed shell holder left its lock');
  const taken = await nodeSide(['once', file], taker).done;
  assert.equal(taken.status, 0, taken.stderr);
  assert.ok(Number(taken.stdout) < 10000, `node took ${taken.stdout} ms`);
  assert.ok(!fs.existsSync(lockDir(file)));

  // A pid now naming a process started at another time, and an old lock
  // whose claimer died before writing its pid: both sides take either.
  const live = await sleeper();
  const planted = {
    'a reused pid': { claim: '', host: shellCall('lock', 'dr_host_id').stdout, pid: `${live.pid}\n`, start: '1\n' },
    'an old lock with no pid': { claim: '' },
  };
  for (const [name, record] of Object.entries(planted)) {
    for (const [who, side] of [['shell', shellSide], ['node', nodeSide]]) {
      const dir = lockDir(file);
      fs.mkdirSync(dir);
      for (const [entry, text] of Object.entries(record)) fs.writeFileSync(path.join(dir, entry), text);
      const past = new Date(Date.now() - 60000);
      fs.utimesSync(dir, past, past);
      const started = Date.now();
      const result = await side(['once', file], taker).done;
      assert.equal(result.status, 0, `${name}, ${who}: ${result.stderr}`);
      assert.ok(Date.now() - started < 10000, `${name}, ${who}: took ${Date.now() - started} ms`);
      assert.ok(!fs.existsSync(dir), `${name}, ${who}: released`);
    }
  }
  // Ending the Windows bash would leave its exec'd sleep holding the test's pipes.
  await killed({ child: live.child, info: { pid: live.pid } });
});

test('live-holder', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  const base = shellCall('lock', 'dr_lock_base', [file]).stdout.trim();
  const busy = record => `dagents: ${base} is locked by another process (pid ${record.pid.trim()} on ${record.host.trim()}; if it is gone, remove ${base}.lockd)\n`;
  const waiter = { ...NO_FLOCK, DAGENTS_LOCK_TENTHS: '5' };
  const aged = () => {
    const past = new Date(Date.now() - 60000);
    fs.utimesSync(lockDir(file), past, past);
  };

  for (const [holdSide, waitSide, name] of [[nodeSide, shellSide, 'node holder, shell waiter'], [shellSide, nodeSide, 'shell holder, node waiter']]) {
    const held = await holder(holdSide, file, NO_FLOCK);
    const record = readRecord(lockDir(file));
    aged();
    const started = Date.now();
    const result = await waitSide(['once', file], waiter).done;
    // Five tenths are five waits of a tenth before it gives up.
    assert.ok(Date.now() - started >= 450, `${name}: gave up after ${Date.now() - started} ms`);
    assert.equal(result.status, 1, name);
    assert.equal(result.stderr, busy(record), name);
    assert.deepEqual(readRecord(lockDir(file)), record, `${name}: the lock is untouched`);
    await released(held);
    assert.ok(!fs.existsSync(lockDir(file)), `${name}: released`);
  }
});

test('record', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  const dir = lockDir(file);

  const shellHeld = await holder(shellSide, file, NO_FLOCK);
  const shellRecord = readRecord(dir);
  await released(shellHeld);

  const held = await holder(nodeSide, file, NO_FLOCK);
  const record = readRecord(dir);
  const pid = win32 ? held.info.wrapper : String(held.info.pid);
  if (!win32) assert.equal(held.info.wrapper, pid, 'exec keeps the launcher pid');
  assert.deepEqual(Object.keys(record), Object.keys(shellRecord));
  assert.deepEqual(Object.keys(record), ['claim', 'host', 'pid', 'start']);
  assert.equal(record.claim, '');
  assert.equal(record.host, shellCall('lock', 'dr_host_id').stdout);
  assert.equal(record.pid, `${pid}\n`);
  // Read by a second bash while node runs, as a shell judge reads it.
  assert.equal(record.start, shellCall('lock', 'dr_proc_start', [pid]).stdout);
  assert.match(record.start, /^\S.*\n$/);
  const mtime = name => fs.statSync(path.join(dir, name)).mtimeMs;
  for (const name of ['claim', 'host', 'start']) assert.ok(mtime('pid') >= mtime(name), `pid written after ${name}`);
  await released(held);
});

// A flock that leaves a marker when it runs and exits 0, on PATH and named by
// DAGENTS_FLOCK, as a runnable stand-in is.
function stubFlock() {
  const dir = fs.mkdtempSync(path.join(root, 'stub-flock-'));
  const marker = path.join(dir, 'ran');
  const stub = path.join(dir, 'flock');
  fs.writeFileSync(stub, `#!/bin/sh\n: > '${slash(marker)}'\nexit 0\n`, { mode: 0o755 });
  const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH') || 'PATH';
  return { marker, env: { [pathKey]: `${dir}${path.delimiter}${process.env[pathKey]}`, DAGENTS_FLOCK: slash(stub) } };
}

// dr_locked on BASE under OSTYPE, its command passing when TEST (on $1, the
// base) holds while the lock is held.
function shellLocked(ostype, base, test, extra) {
  return spawnSync('bash', ['-c', `. "$1"; dr_locked "$2" sh -c '${test}' _ "$2"`, '_', LIB, base],
    { env: env({ ...extra, OSTYPE: ostype }), encoding: 'utf8', timeout: 60000 });
}

test('MSYS takes the lock directory even with flock', { timeout: 120000 }, () => {
  for (const ostype of ['msys', 'cygwin']) {
    const { marker, env: stubbed } = stubFlock();
    const base = slash(path.join(fs.mkdtempSync(path.join(root, 'msys-')), 'base'));
    const result = shellLocked(ostype, base, '[ -d "$1.lockd" ] && [ ! -e "$1.lock" ]', stubbed);
    assert.equal(result.status, 0, `${ostype}: the command ran holding ${base}.lockd and no ${base}.lock: ${result.stderr}`);
    assert.ok(!fs.existsSync(marker), `${ostype}: the stub flock never ran`);
    assert.ok(!fs.existsSync(`${base}.lock`), `${ostype}: no ${base}.lock`);
    assert.ok(!fs.existsSync(`${base}.lockd`), `${ostype}: the lock directory released`);
  }
});

test('shell and Node exclude each other under a stub flock', { skip: !win32 && 'win32 only: elsewhere Node runs the stub flock too', timeout: 120000 }, async () => {
  const { env: stubbed } = stubFlock();
  const file = fixture()['run-state'].file;
  const held = await holder(shellSide, file, stubbed);
  const asked = path.join(fs.mkdtempSync(path.join(root, 'once-')), 'asked');
  const waiter = nodeSide(['once', file, slash(asked)], stubbed);
  await waitFor(asked);
  const seen = Date.now();
  await delay(200);
  const freed = Date.now();
  await released(held);
  const result = await waiter.done;
  assert.equal(result.status, 0, result.stderr);
  // The writer asked before `seen`, so a lock had only after `freed` took it at least this long.
  assert.ok(Number(result.stdout) >= freed - seen, `the node writer had the lock after ${result.stdout} ms, less than the ${freed - seen} ms the shell still held it`);
});

test('Linux and macOS choice unchanged', { timeout: 120000 }, () => {
  for (const ostype of ['linux-gnu', 'darwin23']) {
    const { marker, env: stubbed } = stubFlock();
    const base = slash(path.join(fs.mkdtempSync(path.join(root, 'flock-')), 'base'));
    const result = shellLocked(ostype, base, '[ -e "$1.lock" ] && [ -d "$1.lockd" ]', stubbed);
    assert.equal(result.status, 0, `${ostype}: the command ran holding ${base}.lock and ${base}.lockd: ${result.stderr}`);
    assert.ok(fs.existsSync(marker), `${ostype}: flock ran`);
  }
});

test('flock and no-flock processes exclude each other', { timeout: 120000 }, async () => {
  const sides = { shell: shellSide, node: nodeSide };
  for (const [holdName, waitName] of [['shell', 'shell'], ['node', 'node'], ['shell', 'node'], ['node', 'shell']]) {
    const name = `${holdName} holder with flock, ${waitName} waiter without`;
    const { env: stubbed } = stubFlock();
    const file = fixture()['run-state'].file;
    const base = shellCall('lock', 'dr_lock_base', [file]).stdout.trim();
    const waiter = { ...NO_FLOCK, DAGENTS_LOCK_TENTHS: '5' };
    const held = await holder(sides[holdName], file, stubbed);
    const busy = await sides[waitName](['once', file], waiter).done;
    assert.equal(busy.status, 1, `${name}: ${busy.stderr}`);
    assert.ok(busy.stderr.startsWith(`dagents: ${base} is locked by another process (pid `), `${name}: ${busy.stderr}`);
    await released(held);
    const taken = await sides[waitName](['once', file], waiter).done;
    assert.equal(taken.status, 0, `${name}, after the holder resumed: ${taken.stderr}`);
  }
});

const realFlock = !win32 && spawnSync('bash', ['-c', 'command -v flock && flock -w 1 -E 75 9 9>>/dev/null'], { timeout: 30000 }).status === 0;

// An older release's holder: flock on BASE.lock alone for three seconds.
async function flockOnly(base) {
  const ready = path.join(fs.mkdtempSync(path.join(root, 'flock-only-')), 'ready');
  const child = track(spawn('flock', [`${base}.lock`, 'bash', '-c', ': > "$0"; sleep 3', ready], { env: env() }));
  await waitFor(ready);
  return child;
}

test('an older flock-only holder excludes this version', { skip: !realFlock && 'needs a flock that takes -w and -E', timeout: 120000 }, async () => {
  for (const [who, side] of [['shell', shellSide], ['node', nodeSide]]) {
    const file = fixture()['run-state'].file;
    const base = shellCall('lock', 'dr_lock_base', [file]).stdout.trim();

    let raw = await flockOnly(base);
    const started = Date.now();
    const waited = await side(['once', file], { DAGENTS_LOCK_TENTHS: '600' }).done;
    assert.equal(waited.status, 0, `${who}: ${waited.stderr}`);
    assert.ok(Date.now() - started >= 2000, `${who}: had the lock after ${Date.now() - started} ms, while the flock-only holder held it`);
    assert.ok(!fs.existsSync(`${base}.lockd`), `${who}: the lock directory released`);
    await raw.done;

    raw = await flockOnly(base);
    const busy = await side(['once', file], { DAGENTS_LOCK_TENTHS: '10' }).done;
    assert.equal(busy.status, 1, who);
    assert.equal(busy.stderr, `dagents: ${base} is locked by another process (flock)\n`, who);
    assert.ok(!fs.existsSync(`${base}.lockd`), `${who}: the lock directory released on a busy flock`);
    assert.ok(!fs.existsSync(`${base}.flock-busy`), `${who}: no busy marker left`);
    await raw.done;
    const again = await side(['once', file], { DAGENTS_LOCK_TENTHS: '10' }).done;
    assert.equal(again.status, 0, `${who}, after the holder ended: ${again.stderr}`);
  }

  const base = lockBase(fixture()['run-state'].file);
  const raw = await flockOnly(base);
  process.env.DAGENTS_LOCK_TENTHS = '10';
  try {
    assert.throws(() => locked(base, () => assert.fail('the command ran')),
      error => error instanceof LockBusy && error.message === `dagents: ${base} is locked by another process (flock)`);
  } finally {
    delete process.env.DAGENTS_LOCK_TENTHS;
  }
  assert.ok(!fs.existsSync(`${base}.lockd`), 'node in process: the lock directory released on a busy flock');
  await raw.done;
});

test('win32-refuse', { skip: !win32 && 'win32 only: elsewhere the owner is node itself' }, () => {
  const base = path.join(root, 'refused');
  const run = () => locked(base, () => assert.fail('the command ran'));
  delete process.env.DAGENTS_WRAPPER_PID;
  assert.throws(run, { message: REFUSAL });
  process.env.DAGENTS_WRAPPER_PID = execFileSync('bash', ['-c', 'sleep 0 & p=$!; wait $p; echo $p'], { encoding: 'utf8' }).trim();
  assert.throws(run, { message: REFUSAL });
  delete process.env.DAGENTS_WRAPPER_PID;
  assert.ok(!fs.existsSync(`${base}.lockd`));
});

// Runs after win32-refuse: the owner record read here is kept for the process.
test('win32-judge-unavailable', { skip: !win32 && 'win32 only: elsewhere no program judges the holder' }, async t => {
  const file = fixture()['run-state'].file;
  const held = await holder(shellSide, file, NO_FLOCK);
  const pidFile = path.join(lockDir(file), 'pid');
  const holderPid = fs.readFileSync(pidFile, 'utf8').trim();
  const wrapper = await sleeper();
  const realSpawnSync = childProcess.spawnSync;
  try {
    process.env.DAGENTS_WRAPPER_PID = wrapper.pid;
    process.env.DAGENTS_LOCK_TENTHS = '3';
    // The judge's cat cannot be started: the live holder must be kept.
    t.mock.method(childProcess, 'spawnSync', (command, args, options) => (command === 'cat' && args[0] === `/proc/${holderPid}/stat`
      ? { error: Object.assign(new Error('spawnSync cat ENOENT'), { code: 'ENOENT' }) }
      : realSpawnSync.call(childProcess, command, args, options)));
    assert.throws(() => locked(lockBase(file), () => assert.fail('the command ran')), LockBusy);
  } finally {
    t.mock.restoreAll();
    delete process.env.DAGENTS_WRAPPER_PID;
    delete process.env.DAGENTS_LOCK_TENTHS;
  }
  assert.equal(fs.readFileSync(pidFile, 'utf8'), `${holderPid}\n`, 'the holder keeps its lock');
  await released(held);
  // Ending the Windows bash would leave its exec'd sleep holding the test's pipes.
  await killed({ child: wrapper.child, info: { pid: wrapper.pid } });
});

// A stale stop writes the stopping session's full id as stoppedBy, and the
// owner's resume deletes it.
test('stoppedBy', { timeout: 240000 }, () => {
  const plugin = slash(fileURLToPath(new URL('../../../plugins/dagents', import.meta.url)));
  const version = JSON.parse(fs.readFileSync(`${plugin}/.claude-plugin/plugin.json`, 'utf8')).version;
  const owner = 'owner-session-0001';
  const stopper = 'stopper-session-0002';
  for (const [stopImpl, resumeImpl] of [['node', 'node']]) {
    const dir = fs.mkdtempSync(path.join(root, 'stopped-by-'));
    const home = path.join(dir, 'home');
    const repo = path.join(dir, 'repo');
    fs.mkdirSync(home);
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
    git(repo, 'checkout', '-q', '-b', 'feature');
    const base = env({ HOME: home });
    for (const key of ['DAGENTS_NOW', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR', 'AR_SESSION', 'AR_RUN_FILE']) delete base[key];
    const runs = path.join(repo, '.dagents/sdd/auto-run');
    const file = path.join(runs, 'run-x.json');
    fs.mkdirSync(runs, { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({
      runId: 'run-x', active: true, session: owner, rebind: false, stopped: null, startedAt: '2026-12-04T10:00:00Z',
      spec: 'docs/dagents/specs/2026-12-01-widget-design.md', plan: null, register: null, base: 'main', phase: 'execute',
      regime: 'normal', pending: null, decisions: [], rulings: [], setupDue: false, isolation: 'in-place', branch: 'feature',
      workspace: slash(repo), version, root: plugin,
    }, null, 2)}\n`);
    const beats = path.join(home, '.claude/dagents/sessions/cockpit');
    fs.mkdirSync(beats, { recursive: true });
    const beat = age => fs.writeFileSync(path.join(beats, owner), `${Math.floor(Date.now() / 1000) - age}\n`);
    beat(1900);
    const call = (impl, ...args) => spawnSync('bash', [`${plugin}/scripts/auto-run`, ...args], { cwd: repo, env: base, encoding: 'utf8', timeout: 120000 });
    const stop = call(stopImpl, '--session', stopper, 'stop', '--stale');
    assert.equal(stop.status, 0, `${stopImpl} stop: ${stop.stdout}${stop.stderr}`);
    const stopped = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(stopped.active, false, `${stopImpl} stop`);
    assert.equal(stopped.stoppedBy, stopper, `${stopImpl} stop writes stoppedBy`);
    beat(0);
    const resume = call(resumeImpl, '--session', owner, 'resume', '--run', 'run-x');
    assert.equal(resume.status, 0, `${resumeImpl} resume: ${resume.stdout}${resume.stderr}`);
    const resumed = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(resumed.active, true, `${resumeImpl} resume`);
    assert.equal('stoppedBy' in resumed, false, `${resumeImpl} resume deletes stoppedBy`);
  }
});

// A note a shell writer appends under the handoff's lock while next-step holds
// it, paused before its merge, lands after the merge and only once.
test('the late note is written after the merge', { timeout: 240000 }, async t => {
  const plugin = slash(fileURLToPath(new URL('../../../plugins/dagents', import.meta.url)));
  const dir = fs.mkdtempSync(path.join(root, 'late-note-'));
  const home = path.join(dir, 'home');
  const repo = path.join(dir, 'repo');
  const pause = path.join(dir, 'pause');
  for (const d of [home, repo, pause]) fs.mkdirSync(d);
  const plan = 'docs/dagents/plans/2026-11-06-resume.md';
  fs.mkdirSync(path.join(repo, 'docs/dagents/plans'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'docs/dagents/specs'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.gitignore'), '.dagents/\n');
  fs.writeFileSync(path.join(repo, 'docs/dagents/specs/demo.md'), '# Spec\n');
  fs.writeFileSync(path.join(repo, plan), '# 2026-11-06-resume\n\n**Spec:** docs/dagents/specs/demo.md\n'
    + '**Execution:** inline — `claude --model sonnet --effort high` — small\n\n'
    + '### Task 1: One\n\nBody.\n\n### Task 2: Two\n\nBody.\n\n### Task 3: Three\n\nBody.\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'init');
  const ledger = path.join(repo, '.dagents/sdd/2026-11-06-resume/progress.md');
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  fs.writeFileSync(ledger, `# SDD ledger — plan: ${plan}\nTask 1: complete (commits a..b, unreviewed) — done: x\n`
    + 'Task 2: implementer inline (assigned; base abc)\n');
  const handoff = slash(path.join(repo, '.dagents/handoff/2026-11-06-resume.md'));
  fs.mkdirSync(path.dirname(handoff), { recursive: true });
  fs.writeFileSync(handoff, '# Handoff\n\n## Notes\n\nfirst\n\n## Next session\n\nold\n');
  const base = env({ HOME: slash(home), MSYS_NO_PATHCONV: '1', DAGENTS_NO_SETTINGS: '1', DAGENTS_NOW: '1700000000' });
  for (const key of ['DAGENTS_NEXT_STEP_HANDOFF', 'DAGENTS_FAIL_AT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR',
    'CODEX_HOME', 'CLAUDE_PROJECT_DIR', 'AR_SESSION', 'AR_RUN_FILE']) delete base[key];

  const ns = track(spawn('bash', [`${plugin}/scripts/next-step`, plan], {
    cwd: repo, timeout: 120000,
    env: { ...base, CLAUDE_CODE_SESSION_ID: 'a1111111-0000-0000-0000-000000000000', DAGENTS_PAUSE_AT: 'ns-handoff-locked', DAGENTS_PAUSE_DIR: slash(pause) },
  }));
  const reachedFile = path.join(pause, 'ns-handoff-locked.reached');
  for (let i = 0; i < 300 && !fs.existsSync(reachedFile); i++) await delay(50);
  const reached = fs.existsSync(reachedFile);
  // dr_lock_base hands git.exe a /d/... path, which it opens only with path
  // conversion on: under MSYS_NO_PATHCONV the shell would lock beside the file.
  const lateEnv = { ...base };
  delete lateEnv.MSYS_NO_PATHCONV;
  const late = track(spawn('bash', ['-c', `. "$1" && dr_locked "$(dr_lock_base "$2")" sh -c 'printf "late note\\n" >> "$1"' _ "$2"`, '_', LIB, handoff], {
    cwd: repo, env: lateEnv, timeout: 120000,
  }));
  await delay(300);
  fs.writeFileSync(path.join(pause, 'ns-handoff-locked.go'), '');
  await ns.done;
  const lateResult = await late.done;
  const text = fs.readFileSync(handoff, 'utf8');
  const lines = text.split('\n').filter((line, i, all) => i < all.length - 1 || line !== '');

  await t.test("the write pauses under the handoff's lock", () => assert.ok(reached));
  // A wait that ran out exits 1 naming the lock; a lock taken from a live
  // holder exits 0, and the holder's merge then drops the note.
  await t.test('the late writer gets the lock', () => assert.equal(
    `${lateResult.status}${lateResult.stderr.split('\n').filter(Boolean).map(l => ` ${l}`).join('')}`, '0'));
  await t.test('the late note is kept once', () => assert.equal(lines.filter(l => l === 'late note').length, 1));
  await t.test('the late note is written after the merge', () => assert.equal(lines[lines.length - 1], 'late note'));
  await t.test('one Next session block', () => assert.equal(lines.filter(l => l.startsWith('## Next session')).length, 1));
});

test('Node waits obey the totals', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  const held = await holder(shellSide, file, NO_FLOCK);
  try {
    const none = await probe(file, 0);
    assert.match(none.busy, /is locked by another process/);
    assert.ok(none.ms < 500, `no wait took ${none.ms} ms`);
    assert.equal(none.reclaims, 1, 'no wait: one take');
    const tenth = await probe(file, 1);
    assert.match(tenth.busy, /is locked by another process/);
    assert.ok(tenth.ms >= 100 && tenth.ms <= (win32 || darwin ? 3000 : 600), `a 0.1 s wait took ${tenth.ms} ms`);
    const second = await probe(file, 10);
    assert.match(second.busy, /is locked by another process/);
    assert.ok(second.ms >= 900 && second.ms <= (win32 ? 6000 : darwin ? 10000 : 2500), `a 1 s wait took ${second.ms} ms`);
  } finally {
    await released(held);
  }
});

test('the Node poll schedule', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  const held = await holder(shellSide, file, NO_FLOCK);
  const sum = list => list.reduce((a, b) => a + b, 0);
  const onSchedule = ms => (win32 ? ms === 100 : ms >= 10 && ms <= 19);
  try {
    assert.deepEqual((await probe(file, 0, 'record')).sleeps, [], 'no wait: no sleep');
    const tenth = (await probe(file, 1, 'record')).sleeps;
    assert.equal(sum(tenth), 100, `a 0.1 s wait slept ${tenth}`);
    assert.ok(tenth.slice(0, -1).every(onSchedule), `a 0.1 s wait slept ${tenth}`);
    assert.ok(tenth.at(-1) <= (win32 ? 100 : 19), `a 0.1 s wait's last sleep ${tenth.at(-1)}`);
    const second = (await probe(file, 10, 'record')).sleeps;
    assert.equal(sum(second), 1000, `a 1 s wait slept ${second}`);
    const two = (await probe(file, 20, 'record')).sleeps;
    assert.equal(sum(two), 2000, `a 2 s wait slept ${two}`);
    // Before the last sleep: on the schedule until 1000 ms are slept, then 100 ms.
    let slept = 0;
    for (const ms of two.slice(0, -1)) {
      assert.ok(slept >= 1000 ? ms === 100 : onSchedule(ms), `a 2 s wait slept ${ms} ms after ${slept} ms: ${two}`);
      slept += ms;
    }
    assert.ok(two.slice(0, -1).includes(100), `a 2 s wait never slept 100 ms: ${two}`);
  } finally {
    await released(held);
  }
});

test('Node catches a rewritten start', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  const held = await holder(shellSide, file, NO_FLOCK);
  try {
    const polled = path.join(root, `a23-${Date.now()}`);
    const waiting = probe(file, 60, 'signal', slash(polled));
    // The rewrite follows the waiter's first poll, which judged the record live.
    await waitFor(polled);
    await delay(300);
    fs.writeFileSync(path.join(lockDir(file), 'start'), '0\n');
    const rewritten = Date.now();
    const result = await waiting;
    assert.equal(result.busy, '');
    assert.ok(result.reclaims >= 2, `the rewrite was judged by a later check (${result.reclaims} reclaims)`);
    const gap = result.got - rewritten;
    assert.ok(gap >= 500 && gap <= (win32 ? 6000 : darwin ? 8000 : 3000), `had the lock ${gap} ms after the rewrite`);
  } finally {
    await released(held);
  }
});

test('a foreign-host record is busy without a reclaim guard', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  const { child, pid } = await sleeper();
  const dir = lockDir(file);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'start'), '1\n');
  fs.writeFileSync(path.join(dir, 'host'), 'other-host\n');
  fs.writeFileSync(path.join(dir, 'pid'), `${pid}\n`);
  try {
    const result = await probe(file, 2);
    assert.match(result.busy, /on other-host;/);
    assert.equal(result.reclaims, 0, 'no reclaim of another host\'s record');
    assert.ok(fs.existsSync(dir), 'the record stays');
  } finally {
    child.kill('SIGKILL');
    await child.done;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a release leaves another host\'s record alone', { timeout: 120000 }, async () => {
  const file = fixture()['run-state'].file;
  const result = await probe(file, 0, 'rehost');
  assert.equal(result.busy, '');
  assert.ok(fs.existsSync(lockDir(file)), 'the record naming another host stays');
  fs.rmSync(lockDir(file), { recursive: true, force: true });
});
