// What a session start and the doctor repair by themselves, and what they only
// report.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PLUGINS = {
  dagents: { name: 'dagents', root: join(ROOT, 'plugins/dagents'), state: '.dagents', docs: 'docs/dagents', home: '.dagents', cfg: 'dagents-config' },
};
const version = p => JSON.parse(readFileSync(join(p.root, '.claude-plugin/plugin.json'), 'utf8')).version;
const SID = { a: 'ownerAAAA-1111', b: 'ownerBBBB-2222', c: 'ownerCCCC-3333', d: 'ownerDDDD-4444', caller: 'callerCCCC-9999' };
const now = () => Math.floor(Date.now() / 1000);
const REAL_NODE = process.execPath;
const REAL_JQ = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim();

function cleanEnv(extra = {}) {
  const env = {};
  for (const name of ['PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'TERM']) if (process.env[name] !== undefined) env[name] = process.env[name];
  return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', ...extra };
}

// A repository on main with one commit, a HOME of its own and a git identity.
function world(t, plugin = 'dagents') {
  const p = PLUGINS[plugin];
  // The long name: Windows hands out TEMP in its 8.3 form, git prints the long one.
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'selfheal-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'home');
  const repo = join(dir, 'repo');
  for (const d of ['gc', 'gm', 'gp']) mkdirSync(join(dir, d));
  mkdirSync(home, { recursive: true });
  const base = { HOME: home, WORKFLOW_GUARD_CLAUDE_DIR: join(dir, 'gc'), WORKFLOW_GUARD_MANAGED_DIR: join(dir, 'gm'), WORKFLOW_GUARD_PROJECT_DIR: join(dir, 'gp') };
  const w = { p, dir, home, repo, env: cleanEnv(base), base };
  spawnSync('git', ['init', '-q', '-b', 'main', repo], { env: w.env, timeout: 30000 });
  spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo, env: w.env, timeout: 30000 });
  w.runs = join(repo, p.state, 'sdd/auto-run');
  w.beats = join(home, '.claude', p.name, 'sessions/cockpit');
  w.config = join(home, p.home, 'config.json');
  w.spec = `${p.docs}/specs/2026-12-01-widget-design.md`;
  w.script = (name, args = [], o = {}) => spawnSync('bash', [join(p.root, 'scripts', name), ...args], { cwd: o.cwd ?? repo, env: { ...w.env, ...(o.env ?? {}) }, input: o.input ?? '', encoding: 'utf8', timeout: o.timeout ?? 120000, maxBuffer: 64 * 1024 * 1024 });
  w.ar = (session, ...args) => w.script('auto-run', session ? ['--session', session, ...args] : args);
  w.doctor = (args = [], o = {}) => w.script('doctor', args, o);
  w.cfgRun = (args = [], o = {}) => w.script(p.cfg, args, o);
  w.runFile = id => join(w.runs, `${id}.json`);
  w.read = id => JSON.parse(readFileSync(w.runFile(id), 'utf8'));
  w.active = id => w.read(id).active;
  w.run = (id, session, extra = {}) => {
    mkdirSync(w.runs, { recursive: true });
    const body = {
      active: true, session, runId: id, rebind: false, stopped: null, startedAt: '2026-12-04T10:00:00Z', spec: w.spec, plan: null, register: null,
      base: 'main', phase: 'execute', regime: 'normal', pending: null, resumePrompt: null, launch: null, failures: 0, compactions: 0, resumes: 0,
      decisions: [{ id: 'd1', question: 'Which one?', options: 'a|b', opusReason: '', task: '3' }], rulings: ['rule one'], setupDue: false, stalls: 0, stalledAt: null,
      compactionsSinceTask: 0, progressMark: null, compactionsSinceProgress: 0, totals: {}, isolation: 'in-place', branch: null, branchBase: null, carried: null,
      startCheckout: null, workspace: repo, version: version(p), root: p.root, ...extra,
    };
    writeFileSync(w.runFile(id), JSON.stringify(body, null, 2));
  };
  const safe = sid => sid.replace(/[^A-Za-z0-9]/g, '-');
  // A cockpit beat `age` seconds old; `ended` is the age of the ended marker.
  w.beat = (sid, age, { ended, raw } = {}) => {
    mkdirSync(w.beats, { recursive: true });
    const file = join(w.beats, safe(sid));
    if (raw !== undefined) writeFileSync(file, raw);
    else if (ended !== undefined) writeFileSync(file, `${now() - age}\nended ${now() - ended}\n`);
    else writeFileSync(file, `${now() - age}\n`);
    return file;
  };
  w.writeConfig = value => {
    mkdirSync(join(home, p.home), { recursive: true });
    writeFileSync(w.config, typeof value === 'string' ? value : JSON.stringify(value));
  };
  w.configJson = () => JSON.parse(readFileSync(w.config, 'utf8'));
  w.backups = () => readdirSync(join(home, p.home)).filter(n => /^config\.json\.\d+\.bak$/.test(n)).sort();
  return w;
}

const lines = text => text.split('\n').filter(l => l !== '');
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
// path -> content hash and mtime of every file under the given directories.
function snapshot(...dirs) {
  const out = new Map();
  const walk = dir => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    out.set(`${dir}/`, 'dir');
    for (const e of entries) {
      const path = join(dir, e.name);
      if (e.isDirectory()) walk(path);
      else if (e.isFile()) out.set(path, `${sha(path)}:${statSync(path).mtimeMs}`);
    }
  };
  for (const dir of dirs) walk(dir);
  return out;
}
function changed(before, after) {
  const paths = new Set([...before.keys(), ...after.keys()]);
  return [...paths].filter(path => before.get(path) !== after.get(path)).sort();
}
const runSnapshot = w => new Map([...snapshot(w.runs)].filter(([path]) => path.endsWith('.json')));

// A directory of every command on PATH except the named ones, so that a tool
// is missing without hiding the rest. `stubs` maps a name to its script.
function toolDir(w, { without = [], stubs = {} } = {}) {
  const bin = join(w.dir, `bin-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(bin);
  const skip = new Set(without);
  for (const dir of ['/usr/bin', '/bin', '/usr/local/bin', '/usr/sbin', '/sbin']) {
    let names;
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (skip.has(name) || name in stubs || existsSync(join(bin, name))) continue;
      try { symlinkSync(join(dir, name), join(bin, name)); } catch { /* raced */ }
    }
  }
  // A runner's /usr/local/bin may hold a node other than the one running
  // these tests, already linked above.
  if (!skip.has('node') && !('node' in stubs)) {
    rmSync(join(bin, 'node'), { force: true });
    symlinkSync(REAL_NODE, join(bin, 'node'));
  }
  for (const [name, body] of Object.entries(stubs)) {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return bin;
}
// A stub that appends one line to LOG on each start, then runs the real tool.
const recorder = (log, real, extra = '') => `echo "$0 $*" >> '${log}'\n${extra}\nexec '${real}' "$@"`;

const schemaOf = async p => import(pathToFileURL(join(p.root, 'config/schema.mjs')).href);

const HOSTNAME = spawnSync('uname', ['-n'], { encoding: 'utf8' }).stdout.trim();
const deadPid = () => spawnSync('sleep', ['0']).pid;
const gitIn = (w, ...args) => spawnSync('git', args, { cwd: w.repo, env: w.env, encoding: 'utf8', timeout: 30000 });
// A path as the doctor prints it, from git: forward slashes on Windows too.
const asShown = path => process.platform === 'win32' ? path.replace(/\\/g, '/') : path;
const escRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const locksDir = w => join(w.repo, '.git', w.p.name, 'locks');
function lockDir(path, { pid, host = HOSTNAME, start } = {}) {
  mkdirSync(path, { recursive: true });
  if (pid !== undefined) writeFileSync(join(path, 'pid'), `${pid}\n`);
  if (host !== undefined) writeFileSync(join(path, 'host'), `${host}\n`);
  if (start !== undefined) writeFileSync(join(path, 'start'), `${start}\n`);
}
// A missing worktree record: a linked worktree whose directory is gone.
function missingWorktree(w, name, { lock = false } = {}) {
  const dir = join(w.dir, name);
  gitIn(w, 'worktree', 'add', '-q', ...(lock ? ['--lock'] : []), '-b', name, dir);
  rmSync(dir, { recursive: true, force: true });
  return dir;
}
function finishLock(w, state, holder = SID.a, extra = {}) {
  mkdirSync(join(w.repo, w.p.state, 'sdd'), { recursive: true });
  const file = join(w.repo, w.p.state, 'sdd/finish-lock.json');
  writeFileSync(file, JSON.stringify({ state, holder: { kind: 'session', id: holder }, session: holder, plan: null, base: null, baseHead: null, primaryBranch: 'main', checkout: w.repo, checkoutBranch: 'main', at: '2026-12-04T10:00:00Z', ...extra }, null, 2));
  return file;
}
// Every kind of finding at once.
function messyWorld(t, plugin = 'dagents') {
  const w = world(t, plugin);
  w.run('run-dead', SID.a); w.beat(SID.a, 1900);
  w.run('run-180', SID.b); w.beat(SID.b, 181);
  w.run('run-unreadable', SID.c); w.beat(SID.c, 0, { raw: 'garbage\n' });
  w.writeConfig({ density: 'x', bogus: 1, handoffMode: 'strict' });
  w.missing = asShown(missingWorktree(w, 'wt-missing'));
  w.lockPath = asShown(join(locksDir(w), 'old.lockd'));
  lockDir(w.lockPath, { pid: deadPid() });
  w.flock = finishLock(w, 'held', SID.d);
  w.beat(SID.d, 1900);
  return w;
}
const fixedLines = out => lines(out).filter(l => l.startsWith('fixed:'));
const leftLines = out => lines(out).filter(l => l.startsWith('left:'));

// stop --stale reads run files without jq, so the jq recorder is shown to log
// a start itself.
function recorderControl(jqLog, bin) {
  assert.equal(existsSync(jqLog), false, existsSync(jqLog) ? readFileSync(jqLog, 'utf8') : '');
  // Through bash, as the doctor starts it: on Windows node cannot run the
  // recorder script or read a colon-separated PATH.
  spawnSync('bash', ['-c', 'jq -n 1'], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(existsSync(jqLog), true);
}

function sessionStart(w, source, sid = 'new-session-0001', o = {}) {
  const r = w.script('session-start.sh', [], { input: JSON.stringify({ session_id: sid, source, cwd: w.repo, transcript_path: join(w.dir, 't.jsonl') }), ...o });
  let context = '';
  try { context = JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { /* reported by the caller */ }
  const prefix = `${w.p.name} doctor: `;
  return { ...r, context, doctor: lines(context).filter(l => l.startsWith(prefix)).map(l => l.slice(prefix.length)) };
}
const stoppedRun = w => w.run('run-dead', SID.a, { branch: null });

test('dagents doctor --auto, with a stopped run file and no active one and no config.json, starts no jq and no node', t => {
  const w = world(t, 'dagents');
  w.run('run-stopped', SID.a, { active: false, stopped: 'stopped by hand', stoppedAt: '2026-12-04T10:00:00Z' });
  const jqLog = join(w.dir, 'jq.log'); const nodeLog = join(w.dir, 'node.log');
  const bin = toolDir(w, { stubs: { jq: recorder(jqLog, REAL_JQ), node: recorder(nodeLog, REAL_NODE) } });
  const r = w.doctor(['--auto', '--session', SID.caller], { env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(existsSync(jqLog), false, existsSync(jqLog) ? readFileSync(jqLog, 'utf8') : '');
  assert.equal(existsSync(nodeLog), false);
  // the recorders do see a start when there is something to read
  w.run('run-live', SID.b); w.beat(SID.b, 5);
  w.writeConfig({});
  w.doctor(['--auto', '--session', SID.caller], { env: { PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(existsSync(nodeLog), true);
  recorderControl(jqLog, bin);
});

test('dagents auto-run stop --stale has --dead, --run, --dry-run, the reason and stoppedBy', t => {
  const w = world(t, 'dagents');
  w.run('run-dead', SID.a); w.beat(SID.a, 1900);
  w.run('run-181', SID.b); w.beat(SID.b, 181);
  w.run('run-unreadable', SID.c); w.beat(SID.c, 0, { raw: 'garbage\n' });
  w.run('run-live', SID.d); w.beat(SID.d, 5);
  const before = runSnapshot(w);
  const esc = escRe(w.spec);
  const dry = w.ar(SID.caller, 'stop', '--stale', '--dead', '--dry-run');
  assert.match(dry.stdout, new RegExp(`^auto-run: would stop run-dead \\(${esc}\\) — owner session ${SID.a} is gone`, 'm'), dry.stdout + dry.stderr);
  assert.match(dry.stdout, new RegExp(`^auto-run: gone, not dead: run-181 \\(${esc}\\) — owner session ${SID.b}, `, 'm'));
  assert.deepEqual(changed(before, runSnapshot(w)), []);
  const named = w.ar(SID.caller, 'stop', '--stale', '--run', 'run-unreadable');
  assert.equal(w.active('run-unreadable'), true, named.stdout);
  const dead = w.ar(SID.caller, 'stop', '--stale', '--dead');
  assert.equal(dead.status, 0, dead.stdout + dead.stderr);
  assert.equal(w.active('run-dead'), false);
  for (const id of ['run-181', 'run-unreadable', 'run-live']) assert.equal(w.active(id), true, id);
  assert.match(w.read('run-dead').stopped, new RegExp(`^owner session ${SID.a} is gone \\(.+; stopped by session ${SID.caller.slice(0, 8)}\\)$`));
  assert.equal(w.read('run-dead').stoppedBy, SID.caller);
  const one = w.ar(SID.caller, 'stop', '--stale', '--run', 'run-181');
  assert.equal(one.status, 0, one.stderr);
  assert.equal(w.active('run-181'), false);
  assert.equal(w.active('run-live'), true);
  const none = w.ar(SID.caller, 'stop', '--stale', '--dead');
  assert.equal(none.status, 3);
  w.run('run-mine', SID.caller); w.beat(SID.caller, 3600);
  w.ar(SID.caller, 'stop', '--stale', '--dead');
  assert.equal(w.active('run-mine'), true);
});

test('dagents-config repair removes retired settings, and no retired name is a setting', async t => {
  const w = world(t, 'dagents');
  const { RETIRED, default: schema } = await schemaOf(PLUGINS.dagents);
  assert.ok(RETIRED.length > 0);
  for (const name of RETIRED) assert.equal(Object.hasOwn(schema, name), false, name);
  assert.equal(RETIRED.includes('codexLane') || RETIRED.includes('executionStrategy'), false, 'live dagents settings are not retired');
  const retired = Object.fromEntries(RETIRED.map(name => [name, 'x']));
  w.writeConfig({ ...retired, codexLane: false, executionStrategy: 'parallel', bogus: 1, layout: 'wide' });
  const auto = w.cfgRun(['repair', '--auto']);
  const fixed = fixedLines(auto.stdout);
  assert.equal(fixed.length, RETIRED.length, auto.stdout);
  for (const line of fixed) assert.match(line, /backup ~\/\.dagents\/config\.json\.\d+\.bak$/);
  for (const name of RETIRED) assert.ok(fixed.some(l => l.includes(name)), name);
  assert.equal(auto.status, 1);
  assert.ok(leftLines(auto.stdout).every(l => / — run \/dagents:doctor$/.test(l)), auto.stdout);
  assert.deepEqual(w.configJson(), { codexLane: false, executionStrategy: 'parallel', bogus: 1, layout: 'wide' });
  const full = w.cfgRun(['repair']);
  assert.equal(full.status, 0, full.stdout + full.stderr);
  assert.deepEqual(w.configJson(), { codexLane: false, executionStrategy: 'parallel' });
  const clean = readFileSync(w.config, 'utf8');
  const again = w.cfgRun(['repair']);
  assert.equal(again.stdout, '');
  assert.equal(readFileSync(w.config, 'utf8'), clean);
  assert.equal(w.backups().length, 2);
});

test('the doctor repairs what it can prove and reports the dforge 4.x layout as a left: line', t => {
  const w = messyWorld(t, 'dagents');
  mkdirSync(join(w.repo, '.dforge'), { recursive: true });
  const r = w.doctor(['--session', SID.caller]);
  const fixed = fixedLines(r.stdout); const left = leftLines(r.stdout);
  assert.ok(fixed.some(l => /run-dead/.test(l)), r.stdout);
  assert.ok(left.some(l => /beat 3m old/.test(l) && /run \/dagents:doctor and confirm/.test(l)), r.stdout);
  assert.ok(left.some(l => /beat unreadable/.test(l)), r.stdout);
  assert.ok(fixed.some(l => /density/.test(l) && /~\/\.dagents\/config\.json\.\d+\.bak/.test(l)), r.stdout);
  assert.ok(fixed.some(l => l.includes(w.missing)), r.stdout);
  assert.ok(fixed.some(l => l.includes(w.lockPath)), r.stdout);
  assert.ok(fixed.some(l => /finish lock/.test(l)), r.stdout);
  assert.ok(left.some(l => /dforge 4\.x layout found/.test(l) && /\/dagents:migrate/.test(l)), r.stdout);
  assert.equal(r.stdout.trim().split('\n').at(-1), `doctor: ${fixed.length} fixed, ${left.length} left`);
  assert.equal(r.status, 1);
  // POSIX PATH surgery: doctor.test.sh covers the node-missing doctor on every host.
  if (process.platform === 'win32') return;
  // no darkmem check: no node with stores applied still raises nothing about darkmem
  const w2 = world(t, 'dagents');
  const repoReal = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: w2.repo, encoding: 'utf8' }).stdout.trim();
  mkdirSync(join(w2.home, '.dforge'), { recursive: true });
  writeFileSync(join(w2.home, '.dforge/stores.json'), JSON.stringify({ [repoReal]: { documents: 'darkmem', progress: 'darkmem', project: 'p', mirror: join(w2.home, '.dforge/mirror/p') } }));
  const bin = toolDir(w2, { without: ['node'] });
  const r2 = w2.doctor(['--session', SID.caller], { env: { PATH: bin } });
  assert.doesNotMatch(r2.stdout, /darkmem|stores/i, r2.stdout);
});

test('a session start runs the doctor, bounded where GNU timeout is missing', t => {
  const w = world(t, 'dagents');
  stoppedRun(w); w.beat(SID.a, 1900);
  const ok = sessionStart(w, 'startup');
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(w.active('run-dead'), false);
  assert.equal(w.read('run-dead').stoppedBy, 'new-session-0001');
  assert.ok(ok.doctor.some(l => l.startsWith('fixed: stopped auto run run-dead')), ok.context.slice(-800));
  assert.ok(ok.doctor.includes('fixed: stopped auto run run-dead — its owner session is gone; 1 pending decision'), ok.doctor.join('\n'));
  assert.ok(!ok.doctor.some(l => l.startsWith('pending decision:')), ok.doctor.join('\n'));
  const w1 = world(t, 'dagents');
  stoppedRun(w1); w1.beat(SID.a, 1900);
  assert.equal(sessionStart(w1, 'compact').doctor.length, 0);
  assert.equal(w1.active('run-dead'), true);
  // POSIX PATH surgery: stand-down.test.sh bounds the doctor without GNU timeout on every host.
  if (process.platform === 'win32') return;
  // GNU timeout under neither name: the doctor is still bounded to 10 s
  const w2 = world(t, 'dagents');
  stoppedRun(w2); w2.beat(SID.a, 1900);
  w2.writeConfig({ density: 'x' });
  const pidFile = join(w2.dir, 'sleeper.pid');
  const bin = toolDir(w2, { without: ['timeout', 'gtimeout'], stubs: { node: `case "$*" in *dagents-config.mjs*repair*) echo $$ > '${pidFile}'; exec sleep 30 ;; esac\nexec '${REAL_NODE}' "$@"` } });
  t.after(() => { try { const pid = Number(readFileSync(pidFile, 'utf8')); if (pid && /sleep/.test(readFileSync(`/proc/${pid}/cmdline`, 'utf8'))) process.kill(pid, 'SIGKILL'); } catch { /* gone */ } });
  const t0 = Date.now();
  const r = sessionStart(w2, 'startup', 'new-session-0001', { env: { PATH: bin }, timeout: 90000 });
  const elapsed = Date.now() - t0;
  assert.equal(r.status, 0, r.stderr);
  assert.equal(w2.active('run-dead'), false);
  assert.ok(r.doctor.some(l => l.startsWith('fixed: stopped auto run run-dead')), r.doctor.join('\n'));
  assert.ok(r.doctor.includes('timed out after 10 s; run /dagents:doctor'), r.doctor.join('\n'));
  assert.ok(elapsed >= 9000 && elapsed < 20000, `session start took ${elapsed} ms: the bound did not release it`);
});

test('dagents\' migration takes a key it defines from the newest ~/.dforge/config.json.*.bak when the live file lacks it, and the live value when both hold it', t => {
  const migrate = live => {
    const w = world(t, 'dagents');
    mkdirSync(join(w.repo, 'docs/dforge/plans'), { recursive: true });
    writeFileSync(join(w.repo, 'docs/dforge/plans/p.md'), '# P\n\n### Task 1: one\n\n**Implementer:** dforge:impl-sonnet-low\n');
    gitIn(w, 'add', 'docs'); gitIn(w, 'commit', '-q', '-m', 'docs');
    mkdirSync(join(w.home, '.dforge'), { recursive: true });
    writeFileSync(join(w.home, '.dforge/config.json'), JSON.stringify(live));
    writeFileSync(join(w.home, '.dforge/config.json.100.bak'), '{"codexLane":true,"executionStrategy":"ask"}');
    writeFileSync(join(w.home, '.dforge/config.json.200.bak'), '{"codexLane":false,"executionStrategy":"parallel"}');
    writeFileSync(join(w.home, '.dforge/config.json.30.bak'), '{"codexLane":true,"executionStrategy":"ask"}');
    const r = w.script('dagents-migrate', []);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    return JSON.parse(readFileSync(join(w.home, '.dagents/config.json'), 'utf8'));
  };
  const fromBackup = migrate({});
  assert.equal(fromBackup.codexLane, false);
  assert.equal(fromBackup.executionStrategy, 'parallel');
  const both = migrate({ codexLane: true });
  assert.equal(both.codexLane, true);
  assert.equal(both.executionStrategy, 'parallel');
});
