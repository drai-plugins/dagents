// When a session of Codex counts as gone, which window a session is measured
// against, how the shell lock waits and gives up, and which records next-step
// leaves alone.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
const PLUGINS = ['dagents'];
const win32 = process.platform === 'win32';
const darwin = process.platform === 'darwin';
const POSIX_ONLY = win32 ? 'needs a POSIX shell and /proc or ps' : false;
const lib = (plugin, name) => join(ROOT, 'plugins', plugin, 'scripts/lib', name);
const core = (plugin, name) => pathToFileURL(join(ROOT, 'plugins', plugin, 'scripts/lib/core', name)).href;
const script = (plugin, name) => join(ROOT, 'plugins', plugin, 'scripts', name);
const VARS = {
  dagents: { tenths: 'DAGENTS_LOCK_TENTHS', sleep: 'DAGENTS_LOCK_SLEEP' },
};

// The environment a program sees when nothing of the host leaks in.
function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name === 'NODE_TEST_CONTEXT' || name === 'CLAUDE_CONFIG_DIR' || name === 'CLAUDE_PROJECT_DIR' || name === 'CLAUDE_CODE_SESSION_ID'
      || name === 'AR_SESSION' || name === 'CODEX_HOME' || name === 'CODEX_THREAD_ID' || name === 'CODEX_SESSION_ID'
      || name.startsWith('DFORGE_') || name.startsWith('DAGENTS_') || name.startsWith('CI_SCOPE_') || name.startsWith('CTX_')
      || (name.startsWith('DR_') && !name.startsWith('DR_TEST_'))) delete env[name];
  }
  env.GIT_CONFIG_NOSYSTEM = '1';
  env.GIT_AUTHOR_NAME = env.GIT_COMMITTER_NAME = 'Tester';
  env.GIT_AUTHOR_EMAIL = env.GIT_COMMITTER_EMAIL = 'tester@example.invalid';
  env.MSYS_NO_PATHCONV = '1';
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

function run(command, args, { cwd = ROOT, env = cleanEnv(), input, timeout = 120000 } = {}) {
  const started = performance.now();
  const r = spawnSync(command, args, { cwd, env, input, encoding: 'utf8', timeout, maxBuffer: 64 << 20 });
  return { status: r.status, signal: r.signal, stdout: r.stdout ?? '', stderr: r.stderr ?? '', ms: performance.now() - started };
}
// A shell script run as `bash -c SCRIPT _ ARGS…`.
const sh = (body, args = [], options = {}) => run('bash', ['-c', body, '_', ...args], options);
// An ES module's body run as `node --input-type=module -e`.
const mjs = (body, options = {}) => run(process.execPath, ['--input-type=module', '-e', body], options);

function scratch(t, label = 'hrl') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `${label}-`)));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
function git(dir, ...args) {
  const r = run('git', ['-C', dir, ...args], { timeout: 60000 });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const epoch = () => Math.floor(Date.now() / 1000);
function ago(file, seconds) {
  const when = (Date.now() / 1000) - seconds;
  utimesSync(file, when, when);
}

// ---------------------------------------------------------------------------
// how a Codex session reads to the session readers

const CODEX_ID = '01900000-1111-7111-8111-111111111111';
const codexWorld = t => {
  const dir = scratch(t, 'codex');
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  return { dir, home };
};
function rollout(home, minutesAgo, id = CODEX_ID, day = '2026/12/10') {
  const file = join(home, '.codex/sessions', day, `rollout-2026-12-10T00-00-00-${id}.jsonl`);
  write(file, '{}\n');
  ago(file, minutesAgo * 60);
  return file;
}

// What session_gone / session_dead (shell) and sessionGone / sessionDead (Node)
// answer for SID, as { shell: { gone: [status, reason], dead: [status, reason] },
// node: { gone, dead } }.
function readers(plugin, home, sid, runfile = '') {
  const env = cleanEnv({ HOME: home });
  const shell = sh('. "$1/session-live.sh"; session_gone "$2"; g=$?; gr=$SESSION_GONE_REASON; session_dead "$2" "$3"; d=$?; dr=$SESSION_GONE_REASON; printf "%s|%s\\n%s|%s\\n" "$g" "$gr" "$d" "$dr"',
    [join(ROOT, 'plugins', plugin, 'scripts/lib'), sid, runfile], { env });
  assert.equal(shell.status, 0, shell.stderr);
  const [g, d] = shell.stdout.split('\n');
  const split = line => { const at = line.indexOf('|'); return [Number(line.slice(0, at)), line.slice(at + 1)]; };
  const node = mjs(`const S = await import(process.env.QA_MODULE);  // portability: ok — it holds a file URL
    console.log(JSON.stringify({ gone: S.sessionGone(process.env.QA_SID), dead: S.sessionDead(process.env.QA_SID, process.env.QA_RUN) }));`,
  { env: { ...env, QA_MODULE: core(plugin, 'session.mjs'), QA_SID: sid, QA_RUN: runfile } });
  assert.equal(node.status, 0, node.stderr);
  return { shell: { gone: split(g), dead: split(d) }, node: JSON.parse(node.stdout) };
}
function assertGone(r, reason, label) {
  assert.deepEqual(r.shell.gone, [0, reason], `${label}: shell session_gone`);
  assert.deepEqual(r.shell.dead, [0, reason], `${label}: shell session_dead`);
  assert.equal(r.node.gone, reason, `${label}: Node sessionGone`);
  assert.deepEqual(r.node.dead, { dead: true, reason }, `${label}: Node sessionDead`);
}
function assertLive(r, label) {
  assert.deepEqual(r.shell.gone, [1, ''], `${label}: shell session_gone`);
  assert.deepEqual(r.shell.dead, [1, ''], `${label}: shell session_dead`);
  assert.equal(r.node.gone, null, `${label}: Node sessionGone`);
  assert.deepEqual(r.node.dead, { dead: false, reason: '' }, `${label}: Node sessionDead`);
}

for (const plugin of PLUGINS) {
  test(`${plugin}: a Codex rollout idle past 240 minutes reads as gone and dead, by default`, { skip: POSIX_ONLY }, t => {
    const w = codexWorld(t);
    rollout(w.home, 242);
    assertGone(readers(plugin, w.home, `codex-${CODEX_ID}`), 'no beat, rollout idle 4h', 'idle 242 minutes');
  });

  test(`${plugin}: a Codex rollout written 90 minutes ago reads as live; with no rollout it is live to sessionGone and dead only by the orphan run file rule`, { skip: POSIX_ONLY }, t => {
    const w = codexWorld(t);
    const sid = `codex-${CODEX_ID}`;
    rollout(w.home, 90);
    assertLive(readers(plugin, w.home, sid), 'idle 90 minutes');
    rmSync(join(w.home, '.codex'), { recursive: true });
    rollout(w.home, 600, '01900000-0000-0000-0000-000000000000');
    const none = readers(plugin, w.home, sid);
    assertLive(none, 'no rollout, no run file');
    const run25 = join(w.dir, 'run-25h.json');
    write(run25, '{}\n');
    ago(run25, 25 * 3600);
    const orphan = readers(plugin, w.home, sid, run25);
    assert.deepEqual(orphan.shell.gone, [1, ''], 'no rollout reads live to session_gone');
    assert.equal(orphan.node.gone, null, 'no rollout reads live to sessionGone');
    assert.deepEqual(orphan.shell.dead, [0, 'orphan run file'], 'shell: a run file 25 hours old');
    assert.deepEqual(orphan.node.dead, { dead: true, reason: 'orphan run file' }, 'Node: a run file 25 hours old');
    const run1 = join(w.dir, 'run-1h.json');
    write(run1, '{}\n');
    ago(run1, 3600);
    const fresh = readers(plugin, w.home, sid, run1);
    assert.deepEqual(fresh.shell.dead, [1, ''], 'shell: a run file 1 hour old');
    assert.deepEqual(fresh.node.dead, { dead: false, reason: '' }, 'Node: a run file 1 hour old');
  });

  test(`${plugin}: with heavyRunWait 14400 the bound is 302 minutes`, { skip: POSIX_ONLY }, t => {
    const w = codexWorld(t);
    const set = run('bash', [script(plugin, `${plugin}-config`), 'set', 'heavyRunWait', '14400'], { env: cleanEnv({ HOME: w.home }) });
    assert.equal(set.status, 0, set.stderr);
    rollout(w.home, 300);
    assertLive(readers(plugin, w.home, `codex-${CODEX_ID}`), 'idle 300 minutes');
    rollout(w.home, 305);
    assertGone(readers(plugin, w.home, `codex-${CODEX_ID}`), 'no beat, rollout idle 5h', 'idle 305 minutes');
  });
}

// ---------------------------------------------------------------------------
// the window a session state file gives, and the budget line

const BSID = 'qa-budget-1';
// A home with a session's transcript (one assistant entry of 20000 tokens
// naming TRANSCRIPT_MODEL when given) and its state file (naming FILE_MODEL
// when given, with WINDOW), and a git repository to run in.
function budgetWorld(t, plugin, { fileModel, window, transcriptModel }) {
  const dir = scratch(t, 'budget');
  const home = join(dir, 'home');
  const repo = join(dir, 'repo');
  mkdirSync(home, { recursive: true });
  git(dir, 'init', '-q', repo);
  const message = { usage: { input_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 20000 } };
  if (transcriptModel !== undefined) message.model = transcriptModel;
  write(join(home, '.claude/projects/proj', `${BSID}.jsonl`), `${JSON.stringify({ type: 'assistant', isSidechain: false, message })}\n`);
  const state = join(home, '.claude', plugin, 'sessions/state', `${BSID}.json`);
  const body = { session: BSID, updated: Date.now(), window, partial: false, launches: [] };
  if (fileModel !== undefined) body.model = fileModel;
  write(state, `${JSON.stringify(body)}\n`);
  return { dir, home, repo, state, env: cleanEnv({ HOME: home, CLAUDE_CODE_SESSION_ID: BSID }) };
}

// What each reader answers for the scenario: the direct lookup, the primed
// (cached) lookup with the state file moved away, and the budget line. Each is
// 'source|window|dropped' or the line.
function budgetAnswers(plugin, w, model) {
  const shell = sh(`. "$1/context.sh"; M=$2; S=$3
    show() { printf '%s|%s|%s|%s\\n' "$1" "\${CTX_WINDOW_SOURCE-}" "\${CTX_WINDOW_FOUND-}" "\${CTX_WINDOW_DROPPED-}"; }
    ctx_model_window "$M" "$CLAUDE_CODE_SESSION_ID" > /dev/null 2>&1; show direct
    ctx_window_prime "$M"; mv "$S" "$S.aside"
    ctx_model_window "$M" > /dev/null 2>&1; show primed
    mv "$S.aside" "$S"
    ctx_line; printf 'rc=%s\\n' "$?"`, [join(ROOT, 'plugins', plugin, 'scripts/lib'), model, w.state], { cwd: w.repo, env: w.env });
  assert.equal(shell.status, 0, shell.stderr);
  const lines = shell.stdout.split('\n').filter(Boolean);
  const node = mjs(`const C = await import(process.env.QA_MODULE);  // portability: ok — it holds a file URL
    const fs = await import('node:fs');
    const M = process.env.QA_MODEL; const S = process.env.QA_STATE;
    const show = () => [process.env.CTX_WINDOW_SOURCE, process.env.CTX_WINDOW_FOUND, process.env.CTX_WINDOW_DROPPED].join('|');
    const out = {};
    C.ctxModelWindow(M, process.env.CLAUDE_CODE_SESSION_ID); out.direct = show();
    C.ctxWindowPrime(M); fs.renameSync(S, S + '.aside');
    C.ctxModelWindow(M); out.primed = show();
    fs.renameSync(S + '.aside', S);
    const r = C.ctxLine(); out.line = r.line; out.status = r.status;
    console.log(JSON.stringify(out));`,
  { cwd: w.repo, env: { ...w.env, QA_MODULE: core(plugin, 'context.mjs'), QA_MODEL: model, QA_STATE: w.state } });
  assert.equal(node.status, 0, node.stderr);
  const n = JSON.parse(node.stdout);
  return {
    shell: { direct: lines[0], primed: lines[1], line: lines[2], rc: lines[3] },
    node: { direct: n.direct, primed: n.primed, line: n.line, rc: `rc=${n.status}` },
  };
}

for (const plugin of PLUGINS) {
  for (const fileModel of ['claude-opus-5-5', 'opus']) {
    test(`${plugin}: a state file of ${fileModel} and a transcript of claude-haiku-5-5 gives the table's 200000 window`, { skip: POSIX_ONLY, timeout: 120000 }, t => {
      const w = budgetWorld(t, plugin, { fileModel, window: 1000000, transcriptModel: 'claude-haiku-5-5' });
      const answers = budgetAnswers(plugin, w, 'claude-haiku-5-5');
      const line = `budget: 20k of 46k (43%) — ok — source: record, window table (session file names ${fileModel})`;
      for (const [reader, a] of Object.entries(answers)) {
        const prefix = reader === 'shell' ? n => `${n}|` : () => '';
        assert.equal(a.direct, `${prefix('direct')}table|200000|${fileModel}`, `${reader}: direct lookup`);
        assert.equal(a.primed, `${prefix('primed')}table|200000|${fileModel}`, `${reader}: primed lookup`);
        assert.equal(a.line, line, `${reader}: budget line`);
        assert.equal(a.rc, 'rc=0', `${reader}: status`);
      }
    });
  }
}

// [file model, file window, transcript model, expected window, expected budget text]
const KEEPS = [
  ['claude-opus-5-5', 1000000, 'claude-opus-5-5'],
  ['opus', 1000000, 'claude-opus-5-5'],
  ['claude-opus-5-5[1m]', 1000000, 'claude-opus-5-5'],
  ['default', 1000000, 'claude-opus-5-5'],
  [undefined, 1000000, 'claude-opus-5-5'],
  ['claude-opus-5-5', 1000000, undefined],
  ['claude-opus-5-5-20261101', 1000000, 'claude-opus-5-5'],
  ['claude-opus-5-5', 1000000, 'claude-opus-5-5-20261101'],
  ['opusplan', 1000000, 'claude-sonnet-5-5'],
  ['claude-next', 400000, 'claude-opus-5-5'],
  ['claude-next', 400000, 'claude-next'],
];
// dagents' line names only a dropped file's model, so a kept window adds nothing to it.
const KEPT_LINE = window => `budget: 20k of ${window === 1000000 ? '790k (2%)' : '232k (8%)'} — ok — source: record`;

for (const plugin of PLUGINS) {
  test(`${plugin}: a state file whose model agrees with the transcript keeps its window`, { skip: POSIX_ONLY, timeout: 240000 }, t => {
    for (const [fileModel, window, transcriptModel] of KEEPS) {
      const label = `file ${fileModel ?? '(no model)'}, transcript ${transcriptModel ?? '(no model)'}`;
      const w = budgetWorld(t, plugin, { fileModel, window, transcriptModel });
      const answers = budgetAnswers(plugin, w, transcriptModel ?? '');
      for (const [reader, a] of Object.entries(answers)) {
        const prefix = reader === 'shell' ? n => `${n}|` : () => '';
        assert.equal(a.direct, `${prefix('direct')}session file|${window}|`, `${label}: ${reader}: direct lookup`);
        assert.equal(a.primed, `${prefix('primed')}session file|${window}|`, `${label}: ${reader}: primed lookup`);
        assert.equal(a.line, KEPT_LINE(window), `${label}: ${reader}: budget line`);
        assert.equal(a.rc, 'rc=0', `${label}: ${reader}: status`);
      }
    }
  });
}

// ---------------------------------------------------------------------------
// The lock fixtures

const lockWorld = t => {
  const dir = scratch(t, 'lock');
  const home = join(dir, 'home');
  mkdirSync(home, { recursive: true });
  return { dir, home, base: join(dir, 'state') };
};
const hostName = () => run('uname', ['-n']).stdout.trim();
// This machine's id as the plugin's shell library records it, and the start
// time it records for PID.
function libFacts(plugin, pid) {
  const r = sh('. "$1"; dr_proc_start "$2"; printf "@@\\n"; dr_host_id', [lib(plugin, 'lock.sh'), String(pid)]);
  assert.equal(r.status, 0, r.stderr);
  const [start, host] = r.stdout.split('@@\n');
  return { start, host: host.replace(/\n$/, '') };
}
function liveHolder(t) {
  const child = spawn('sleep', ['120'], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  assert.ok(child.pid, 'the holder started');
  return child.pid;
}
function deadPid() {
  const pid = run('sh', ['-c', 'echo $$']).stdout.trim();
  assert.match(pid, /^[0-9]+$/);
  return pid;
}
// The owner record dr_lock_claim writes, as files in BASE.lockd.
function record(base, { pid, host, start }) {
  mkdirSync(`${base}.lockd`);
  writeFileSync(`${base}.lockd/start`, start);
  writeFileSync(`${base}.lockd/host`, `${host}\n`);
  writeFileSync(`${base}.lockd/pid`, `${pid}\n`);
}
const lockedShell = (plugin, w, command = 'true', env = {}) => run('bash', ['-c', '. "$1"; dr_locked "$2" bash -c "$3"', '_', lib(plugin, 'lock.sh'), w.base, command],
  { env: cleanEnv({ HOME: w.home, ...env }), timeout: 60000 });
const lockedNode = (plugin, w, body = "'got'", env = {}) => mjs(`import fs from 'node:fs';
  const { locked } = await import(process.env.QA_MODULE);  // portability: ok — it holds a file URL
  try { console.log(locked(process.env.QA_BASE, () => { ${body.startsWith('{') ? body.slice(1, -1) : `return ${body}`} })); }
  catch (error) { console.error(error.message); process.exitCode = 1; }`,
{ env: cleanEnv({ HOME: w.home, QA_MODULE: core(plugin, 'lock.mjs'), QA_BASE: w.base, ...env }), timeout: 60000 });
// Node's lock wait with the sleeps handed to a hook that does not sleep.
function nodeWaitSleeps(plugin, w, tenths) {
  const r = mjs(`const { locked, setLockSleepForTest, reclaimCountForTest } = await import(process.env.QA_MODULE);  // portability: ok — it holds a file URL
    const sleeps = []; setLockSleepForTest(ms => { sleeps.push(ms); });
    let message = ''; try { locked(process.env.QA_BASE, () => 1); } catch (error) { message = error.message; }
    console.log(JSON.stringify({ sleeps, reclaims: reclaimCountForTest(), message }));`,
  { env: cleanEnv({ HOME: w.home, QA_MODULE: core(plugin, 'lock.mjs'), QA_BASE: w.base, [VARS[plugin].tenths]: String(tenths) }), timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

// ---------------------------------------------------------------------------
// reclaiming and giving up

const A9_MAX = darwin ? 10000 : 2500;

for (const plugin of PLUGINS) {
  test(`${plugin}: a lock whose recorded holder has exited is reclaimed within 1.5 s`, { skip: POSIX_ONLY, timeout: 60000 }, t => {
    const facts = libFacts(plugin, process.pid);
    const w = lockWorld(t);
    record(w.base, { pid: deadPid(), host: facts.host, start: '12345\n' });
    const shell = lockedShell(plugin, w);
    assert.equal(shell.status, 0, shell.stderr);
    assert.ok(shell.ms < 1500, `shell: took ${shell.ms.toFixed(0)} ms`);
    const w2 = lockWorld(t);
    record(w2.base, { pid: deadPid(), host: facts.host, start: '12345\n' });
    const node = lockedNode(plugin, w2);
    assert.equal(node.status, 0, node.stderr);
    assert.equal(node.stdout, 'got\n');
    assert.ok(node.ms < 1500, `Node: took ${node.ms.toFixed(0)} ms`);
  });

  test(`${plugin}: a lock whose holder is alive but started at another time is reclaimed within 2 s`, { skip: POSIX_ONLY, timeout: 60000 }, t => {
    const pid = liveHolder(t);
    const facts = libFacts(plugin, pid);
    const w = lockWorld(t);
    record(w.base, { pid, host: facts.host, start: 'not-the-start\n' });
    const shell = lockedShell(plugin, w);
    assert.equal(shell.status, 0, shell.stderr);
    assert.ok(shell.ms < 2000, `shell: took ${shell.ms.toFixed(0)} ms`);
    const w2 = lockWorld(t);
    record(w2.base, { pid, host: facts.host, start: 'not-the-start\n' });
    const node = lockedNode(plugin, w2);
    assert.equal(node.status, 0, node.stderr);
    assert.ok(node.ms < 2000, `Node: took ${node.ms.toFixed(0)} ms`);
  });

  test(`${plugin}: a lock held for the whole wait gives up after 0.9 to ${A9_MAX / 1000} s with the holder named`, { skip: POSIX_ONLY, timeout: 60000 }, t => {
    const pid = liveHolder(t);
    const facts = libFacts(plugin, pid);
    const busy = base => `${plugin}: ${base} is locked by another process (pid ${pid} on ${facts.host}; if it is gone, remove ${base}.lockd)`;
    const w = lockWorld(t);
    record(w.base, { pid, host: facts.host, start: facts.start });
    const shell = lockedShell(plugin, w, 'true', { [VARS[plugin].tenths]: '10' });
    assert.equal(shell.status, 1, 'shell: status 1');
    assert.equal(shell.stderr, `${busy(w.base)}\n`, 'shell: the busy line');
    assert.ok(shell.ms >= 900 && shell.ms <= A9_MAX, `shell: gave up after ${shell.ms.toFixed(0)} ms`);
    const w2 = lockWorld(t);
    record(w2.base, { pid, host: facts.host, start: facts.start });
    const node = lockedNode(plugin, w2, "'got'", { [VARS[plugin].tenths]: '10' });
    assert.equal(node.status, 1, 'Node: status 1');
    assert.equal(node.stderr, `${busy(w2.base)}\n`, 'Node: the busy line');
    assert.ok(node.ms >= 900 && node.ms <= A9_MAX, `Node: gave up after ${node.ms.toFixed(0)} ms`);
  });
}

// ---------------------------------------------------------------------------
// a busy flock, the exit 75 of a command, a record of another host

const HAS_FLOCK = run('bash', ['-c', 'command -v flock']).status === 0 ? false : 'no flock on PATH';
function flockHolder(t, base) {
  // One process holds the lock and is the one killed, so no sleep outlives the test.
  const child = spawn('bash', ['-c', 'exec 9>"$1" && flock 9 && exec sleep 60', '_', `${base}.lock`], { stdio: 'ignore' });
  t.after(() => child.kill('SIGKILL'));
  for (let i = 0; i < 100; i++) {
    if (run('flock', ['-n', `${base}.lock`, 'true']).status !== 0) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  }
  assert.fail('the flock holder never took the lock');
}

for (const plugin of PLUGINS) {
  test(`${plugin}: a flock busy past the wait prints one busy line, after the directory is released, and leaves no marker`, { skip: POSIX_ONLY || HAS_FLOCK, timeout: 60000 }, t => {
    const w = lockWorld(t);
    flockHolder(t, w.base);
    const order = join(w.dir, 'order');
    const r = run('bash', ['-c', `. "$1"; BASE=$2; ORDER=$3
      echo() { if [ -d "$BASE.lockd" ]; then printf 'present\\n' >> "$ORDER"; else printf 'absent\\n' >> "$ORDER"; fi; builtin echo "$@"; }
      dr_locked "$BASE" true; printf 'rc=%s\\n' "$?"`, '_', lib(plugin, 'lock.sh'), w.base, order], { env: cleanEnv({ HOME: w.home, [VARS[plugin].tenths]: '10' }), timeout: 60000 });
    assert.equal(r.stdout, 'rc=1\n');
    assert.equal(r.stderr, `${plugin}: ${w.base} is locked by another process (flock)\n`, 'exactly one busy line');
    const seen = existsSync(order) ? readFileSync(order, 'utf8').split('\n').filter(Boolean) : [];
    assert.ok(!seen.includes('present'), `BASE.lockd was still there when the line was printed: ${seen}`);
    assert.ok(!existsSync(`${w.base}.lockd`), 'BASE.lockd is absent afterwards');
    assert.ok(!existsSync(`${w.base}.flock-busy`), 'no BASE.flock-busy file');
    const w2 = lockWorld(t);
    flockHolder(t, w2.base);
    const node = lockedNode(plugin, w2, "'got'", { [VARS[plugin].tenths]: '10' });
    assert.equal(node.status, 1);
    assert.equal(node.stderr, `${plugin}: ${w2.base} is locked by another process (flock)\n`, 'Node: the busy message');
    assert.ok(!existsSync(`${w2.base}.lockd`), 'Node: BASE.lockd is absent once the busy error is thrown');
    assert.ok(!existsSync(`${w2.base}.flock-busy`), 'Node: no BASE.flock-busy file');
  });

  test(`${plugin}: a command that exits 75 itself returns 75 with no busy line`, { skip: POSIX_ONLY, timeout: 60000 }, t => {
    const w = lockWorld(t);
    const r = lockedShell(plugin, w, 'exit 75', { [VARS[plugin].tenths]: '10' });
    assert.equal(r.status, 75);
    assert.equal(r.stderr, '');
  });

  test(`${plugin}: a lock directory naming this pid on another host is not removed by a release`, { skip: POSIX_ONLY, timeout: 60000 }, t => {
    const w = lockWorld(t);
    const r = sh(`. "$1"; d="$2.lockd"; mkdir "$d"; printf '%s\\n' "$$" > "$d/pid"; printf 'some-other-host\\n' > "$d/host"
      dr_lock_release "$d"; rc=$?; [ -d "$d" ] && printf 'foreign:present:%s\\n' "$rc" || printf 'foreign:absent:%s\\n' "$rc"
      dr_host_id > "$d/host"; dr_lock_release "$d"; [ -d "$d" ] && printf 'own:present\\n' || printf 'own:absent\\n'`,
    [lib(plugin, 'lock.sh'), w.base], { env: cleanEnv({ HOME: w.home }) });
    const lines = r.stdout.split('\n').filter(Boolean);
    assert.match(lines[0], /^foreign:present:[1-9]/, 'the record of another host is kept and the release fails');
    assert.equal(lines[1], 'own:absent', 'a record of this host is released');
    const w2 = lockWorld(t);
    const node = lockedNode(plugin, w2, `{ fs.writeFileSync(process.env.QA_BASE + '.lockd/host', 'some-other-host\\n'); return 1; }`);
    assert.equal(node.status, 0, node.stderr);
    assert.ok(existsSync(`${w2.base}.lockd/pid`), 'Node: the record of another host is not removed');
    const w3 = lockWorld(t);
    assert.equal(lockedNode(plugin, w3).status, 0);
    assert.ok(!existsSync(`${w3.base}.lockd`), 'Node: a record of this host is released');
  });
}

// ---------------------------------------------------------------------------
// the wait schedule

for (const plugin of PLUGINS) {
  test(`${plugin}: the wait takes once for 0 tenths and its sleeps add up to the wait for 1 and 10`, { skip: POSIX_ONLY, timeout: 120000 }, t => {
    const pid = liveHolder(t);
    const facts = libFacts(plugin, pid);
    const shellSleeps = (w, tenths) => {
      const log = join(w.dir, 'sleeps');
      const fake = join(w.dir, 'fake-sleep');
      write(fake, '#!/bin/sh\nprintf \'%s\\n\' "$1" >> "$QA_SLEEP_LOG"\n');
      chmodSync(fake, 0o755);
      write(log, '');
      const r = sh(`. "$1"; BASE=$2
        eval "$(declare -f dr_lock_reclaim | sed '1s/dr_lock_reclaim/qa_orig_reclaim/')"
        dr_lock_reclaim() { printf 'x\\n' >> "$QA_RECLAIM_LOG"; qa_orig_reclaim "$@"; }
        dr_locked "$BASE" true; printf 'rc=%s\\n' "$?"`, [lib(plugin, 'lock.sh'), w.base],
      { env: cleanEnv({ HOME: w.home, [VARS[plugin].tenths]: String(tenths), [VARS[plugin].sleep]: fake, QA_SLEEP_LOG: log, QA_RECLAIM_LOG: join(w.dir, 'reclaims') }) });
      assert.equal(r.stdout, 'rc=1\n', r.stderr);
      const sleeps = readFileSync(log, 'utf8').split('\n').filter(Boolean).map(s => Math.round(Number(s) * 1000));
      const reclaims = existsSync(join(w.dir, 'reclaims')) ? readFileSync(join(w.dir, 'reclaims'), 'utf8').split('\n').filter(Boolean).length : 0;
      return { sleeps, reclaims };
    };
    for (const tenths of [0, 1, 10]) {
      const w = lockWorld(t);
      record(w.base, { pid, host: facts.host, start: facts.start });
      const s = shellSleeps(w, tenths);
      const total = s.sleeps.reduce((a, b) => a + b, 0);
      assert.equal(total, tenths * 100, `shell, ${tenths} tenths: sleeps ${s.sleeps.join(',')}`);
      assert.ok(s.sleeps.every(ms => ms >= 1 && ms <= 19), `shell, ${tenths} tenths: first-second sleeps are 10-19 ms, the last clipped: ${s.sleeps.join(',')}`);
      assert.ok(s.sleeps.slice(0, -1).every(ms => ms >= 10), `shell, ${tenths} tenths: only the last sleep is clipped: ${s.sleeps.join(',')}`);
      if (tenths === 0) {
        assert.deepEqual(s.sleeps, [], 'shell: 0 tenths sleeps none');
        assert.equal(s.reclaims, 1, 'shell: 0 tenths makes one take');
      }
      const w2 = lockWorld(t);
      record(w2.base, { pid, host: facts.host, start: facts.start });
      const n = nodeWaitSleeps(plugin, w2, tenths);
      assert.equal(n.sleeps.reduce((a, b) => a + b, 0), tenths * 100, `Node, ${tenths} tenths: sleeps ${n.sleeps.join(',')}`);
      assert.ok(n.sleeps.every(ms => ms >= 1 && ms <= 19), `Node, ${tenths} tenths: ${n.sleeps.join(',')}`);
      assert.ok(n.sleeps.slice(0, -1).every(ms => ms >= 10), `Node, ${tenths} tenths: only the last sleep is clipped: ${n.sleeps.join(',')}`);
      assert.match(n.message, /is locked by another process/, 'Node: the wait ends busy');
      if (tenths === 0) {
        assert.deepEqual(n.sleeps, [], 'Node: 0 tenths sleeps none');
        assert.equal(n.reclaims, 1, 'Node: 0 tenths makes one take');
      }
    }
  });
}

// ---------------------------------------------------------------------------
// dr_proc_start against a sed | awk pipeline

const HAS_PROC = existsSync('/proc/self/stat') ? false : 'no /proc';
for (const plugin of PLUGINS) {
  test(`${plugin}: dr_proc_start matches the old pipeline for a command name with ") " and spaces, and a waiter leaves that holder's lock`, { skip: POSIX_ONLY || HAS_PROC, timeout: 60000 }, t => {
    const dir = scratch(t, 'proc');
    const named = join(dir, 'a) b c d');
    copyFileSync(run('bash', ['-c', 'command -v bash']).stdout.trim(), named);
    chmodSync(named, 0o755);
    const child = spawn(named, ['-c', 'sleep 120; :'], { stdio: 'ignore', detached: true });
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } });
    const pid = child.pid;
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    assert.ok(stat.includes('(a) b c d)'), `the holder's command name holds ") " and spaces: ${stat.slice(0, 60)}`);
    const oldPipeline = run('bash', ['-c', "sed 's/^.*) //' \"/proc/$1/stat\" 2>/dev/null | awk '{print $20}'", '_', String(pid)]).stdout;
    const field = stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/ +/)[19];
    assert.equal(oldPipeline, `${field}\n`, 'the old pipeline reads the 22nd field of the stat line');
    const out = join(dir, 'start');
    const facts = sh('. "$1"; dr_proc_start "$2" > "$3"', [lib(plugin, 'lock.sh'), String(pid), out]);
    assert.equal(facts.status, 0, facts.stderr);
    assert.deepEqual(readFileSync(out), Buffer.from(oldPipeline), 'dr_proc_start prints the old pipeline\'s bytes');
    const host = libFacts(plugin, pid).host;
    const w = lockWorld(t);
    record(w.base, { pid, host, start: oldPipeline });
    const shell = lockedShell(plugin, w, 'true', { [VARS[plugin].tenths]: '12' });
    assert.equal(shell.status, 1, `shell: the waiter gives up busy: ${shell.stderr}`);
    assert.equal(readFileSync(`${w.base}.lockd/pid`, 'utf8'), `${pid}\n`, 'shell: the holder\'s lock is in place');
    const w2 = lockWorld(t);
    record(w2.base, { pid, host, start: oldPipeline });
    const node = lockedNode(plugin, w2, "'got'", { [VARS[plugin].tenths]: '12' });
    assert.equal(node.status, 1, `Node: the waiter gives up busy: ${node.stderr}`);
    assert.equal(readFileSync(`${w2.base}.lockd/pid`, 'utf8'), `${pid}\n`, 'Node: the holder\'s lock is in place');
  });
}

// ---------------------------------------------------------------------------
// the host id in an owner record

for (const plugin of PLUGINS) {
  test(`${plugin}: the host id in an owner record is uname -n whatever HOSTNAME is`, { skip: POSIX_ONLY || (darwin ? 'macOS records LocalHostName' : false), timeout: 60000 }, t => {
    const uname = hostName();
    assert.notEqual(uname, '');
    for (const hostnameVar of [undefined, 'some-other-name', '']) {
      const label = `HOSTNAME ${hostnameVar === undefined ? 'unset' : JSON.stringify(hostnameVar)}`;
      const env = { HOSTNAME: hostnameVar };
      const w = lockWorld(t);
      const read = run('bash', ['-c', `. "$1"; dr_locked "$2" bash -c 'cat "$1.lockd/host"' _ "$2"`, '_', lib(plugin, 'lock.sh'), w.base], { env: cleanEnv({ HOME: w.home, ...env }) });
      assert.equal(read.stdout, `${uname}\n`, `${label}: shell`);
      const node = lockedNode(plugin, w, "{ return fs.readFileSync(process.env.QA_BASE + '.lockd/host', 'utf8').trim(); }", env);
      assert.equal(node.stdout, `${uname}\n`, `${label}: Node: ${node.stderr}`);
      const stateless = sh('. "$1"; dr_host_is_self "$2" && echo self || echo other', [lib(plugin, 'lock.sh'), uname], { env: cleanEnv({ HOME: w.home, ...env }) });
      assert.equal(stateless.stdout, 'self\n', `${label}: a record written by an earlier release reads as this host's`);
    }
  });
}

// ---------------------------------------------------------------------------
// a holder whose start file changes during the wait loses the lock

const A23_MAX = darwin ? 8000 : win32 ? 6000 : 3000;
async function waitFor(file, ms = 10000) {
  const until = Date.now() + ms;
  while (!existsSync(file)) {
    assert.ok(Date.now() < until, `${file} never appeared`);
    await sleep(5);
  }
}
for (const plugin of PLUGINS) {
  for (const kind of ['shell', 'node']) {
    test(`${plugin}: ${kind}: a live holder whose start file is rewritten during the wait loses the lock 0.5 to ${A23_MAX / 1000} s later`, { skip: POSIX_ONLY, timeout: 60000 }, async t => {
      const pid = liveHolder(t);
      const facts = libFacts(plugin, pid);
      const w = lockWorld(t);
      record(w.base, { pid, host: facts.host, start: facts.start });
      const polled = join(w.dir, 'polled');
      const acquired = join(w.dir, 'acquired');
      let child;
      if (kind === 'shell') {
        const hook = join(w.dir, 'hook');
        write(hook, '#!/bin/sh\n[ -e "$QA_POLLED" ] || : > "$QA_POLLED"\nexec sleep "$@"\n');
        chmodSync(hook, 0o755);
        child = spawn('bash', ['-c', '. "$1"; dr_locked "$2" bash -c \': > "$QA_ACQUIRED"\'', '_', lib(plugin, 'lock.sh'), w.base],
          { env: cleanEnv({ HOME: w.home, [VARS[plugin].sleep]: hook, QA_POLLED: polled, QA_ACQUIRED: acquired }), stdio: ['ignore', 'pipe', 'pipe'] });
      } else {
        child = spawn(process.execPath, ['--input-type=module', '-e', `
          const { locked, setLockSleepForTest } = await import(process.env.QA_MODULE);  // portability: ok — it holds a file URL
          const fs = await import('node:fs');
          const pause = new Int32Array(new SharedArrayBuffer(4));
          setLockSleepForTest(ms => { if (!fs.existsSync(process.env.QA_POLLED)) fs.writeFileSync(process.env.QA_POLLED, ''); Atomics.wait(pause, 0, 0, ms); });
          locked(process.env.QA_BASE, () => fs.writeFileSync(process.env.QA_ACQUIRED, ''));`],
        { env: cleanEnv({ HOME: w.home, QA_MODULE: core(plugin, 'lock.mjs'), QA_BASE: w.base, QA_POLLED: polled, QA_ACQUIRED: acquired }), stdio: ['ignore', 'pipe', 'pipe'] });
      }
      t.after(() => child.kill('SIGKILL'));
      let stderr = '';
      child.stderr.on('data', d => { stderr += d; });
      child.stdout.resume();
      const exited = new Promise(resolve => child.on('close', resolve));
      await waitFor(polled);
      writeFileSync(`${w.base}.lockd/start`, 'rewritten-start\n');
      const rewritten = Date.now();
      assert.equal(await exited, 0, `the waiter got the lock: ${stderr}`);
      // The acquired file's mtime is the acquisition time: BSD date has no %N.
      const later = Math.round(statSync(acquired).mtimeMs) - rewritten;
      assert.ok(later >= 500 && later <= A23_MAX, `the waiter took the lock ${later} ms after the rewrite`);
    });
  }
}

// ---------------------------------------------------------------------------
// the caller's noclobber option

for (const plugin of PLUGINS) {
  for (const noclobber of [false, true]) {
    test(`${plugin}: the caller's noclobber option stays ${noclobber ? 'on' : 'off'} through every lock path`, { skip: POSIX_ONLY, timeout: 60000 }, t => {
      const pid = liveHolder(t);
      const facts = libFacts(plugin, pid);
      const w = lockWorld(t);
      const base = n => `${w.base}-${n}`;
      record(base('busy'), { pid, host: facts.host, start: facts.start });
      record(base('dead'), { pid: deadPid(), host: facts.host, start: '12345\n' });
      record(base('takebusy'), { pid, host: facts.host, start: facts.start });
      const r = sh(`. "$1"; B=$2
        ${noclobber ? 'set -C' : 'set +C'}
        state() { case $- in *C*) printf 'on' ;; *) printf 'off' ;; esac; }
        printf 'start:%s\\n' "$(state)"
        dr_locked "$B-free" true; printf 'taken:%s:%s\\n' "$?" "$(state)"
        dr_locked "$B-busy" true 2>/dev/null; printf 'busy:%s:%s\\n' "$?" "$(state)"
        dr_locked "$B-dead" true; printf 'reclaimed:%s:%s\\n' "$?" "$(state)"
        dr_lock_take "$B-take.lockd"; printf 'take:%s:%s\\n' "$?" "$(state)"
        dr_lock_take "$B-takebusy.lockd"; printf 'takebusy:%s:%s\\n' "$?" "$(state)"`,
      [lib(plugin, 'lock.sh'), w.base], { env: cleanEnv({ HOME: w.home, [VARS[plugin].tenths]: '1' }) });
      assert.equal(r.status, 0, r.stderr);
      const want = noclobber ? 'on' : 'off';
      assert.deepEqual(r.stdout.split('\n').filter(Boolean), [
        `start:${want}`, `taken:0:${want}`, `busy:1:${want}`, `reclaimed:0:${want}`, `take:0:${want}`, `takebusy:1:${want}`,
      ]);
    });
  }
}

// ---------------------------------------------------------------------------
// finish-choice ownership of a no-plan record

function findRecord(dir, parentName) {
  const found = [];
  const walk = d => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const p = join(d, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name === 'finish.json' && basename(dirname(p)) === parentName) found.push(p);
    }
  };
  walk(dir);
  return found;
}
function fcWorld(t, plugin) {
  const dir = scratch(t, 'finish');
  const home = join(dir, 'home');
  const repo = join(dir, 'repo');
  mkdirSync(home, { recursive: true });
  git(dir, 'init', '-q', repo);
  write(join(repo, 'docs/plans/q.md'), '# Plan\n');
  const fc = (args, sid) => run('bash', [script(plugin, 'finish-choice'), ...args], { cwd: repo, env: cleanEnv({ HOME: home, ...(sid ? { CLAUDE_CODE_SESSION_ID: sid } : {}) }), timeout: 60000 });
  const beat = (sid, text) => write(join(home, '.claude', plugin, 'sessions/cockpit', sid), text);
  const recordFile = () => {
    const files = findRecord(repo, 'sdd');
    assert.equal(files.length, 1, `one no-plan record: ${files}`);
    return files[0];
  };
  return { dir, home, repo, fc, beat, recordFile };
}

for (const plugin of PLUGINS) {
  test(`${plugin}: another live session's no-plan record is left alone and named`, { skip: POSIX_ONLY, timeout: 180000 }, t => {
    for (const beatKind of ['fresh', 'unreadable']) {
      for (const blocked of [false, true]) {
        const w = fcWorld(t, plugin);
        w.beat('S-A', beatKind === 'fresh' ? `${epoch()}\n` : 'not-a-number\n');
        assert.equal(w.fc(['set', 'merge'], 'S-A').status, 0);
        if (blocked) assert.equal(w.fc(['answer', 'merge', '--blocked', 'lock', 'held'], 'S-A').status, 0);
        const file = w.recordFile();
        const before = readFileSync(file);
        assert.equal(JSON.parse(before).session, 'S-A');
        assert.equal(Boolean(JSON.parse(before).blocked), blocked, 'the record is blocked when asked');
        for (const caller of ['S-B', undefined]) {
          const who = `${beatKind} beat, ${blocked ? 'blocked' : 'plain'} record, caller ${caller ?? 'with no session id'}`;
          for (const args of [['set', 'pr'], ['get'], ['answer', 'keep'], ['answer', 'merge', '--blocked', 'lock', 'other'], ['clear']]) {
            const r = w.fc(args, caller);
            assert.equal(r.status, 4, `${who}: ${args.join(' ')} exits 4: ${r.stderr}`);
            assert.ok(r.stderr.includes('S-A'), `${who}: ${args.join(' ')} names the owner: ${r.stderr}`);
            assert.ok(r.stderr.includes(file), `${who}: ${args.join(' ')} names the record's path ${file}: ${r.stderr}`);
            assert.deepEqual(readFileSync(file), before, `${who}: ${args.join(' ')} leaves the record's bytes`);
          }
          const next = w.fc(['next'], caller);
          assert.equal(next.status, 0, `${who}: next exits 0`);
          assert.deepEqual(next.stdout.split('\n').filter(Boolean), ['menu', 'owner S-A'], `${who}: next`);
          assert.deepEqual(readFileSync(file), before, `${who}: next leaves the record's bytes`);
        }
      }
    }
  });

  test(`${plugin}: a record with no session, the caller's own or a gone session's behaves as before; --plan records are untouched by the rule`, { skip: POSIX_ONLY, timeout: 180000 }, t => {
    const cases = [
      ['no session', { action: 'merge', base: null, chosenAt: 1 }, undefined],
      ['the caller\'s own session', { action: 'merge', base: null, chosenAt: 1, session: 'S-B' }, undefined],
      ['a gone session', { action: 'merge', base: null, chosenAt: 1, session: 'S-A' }, `${epoch() - 3600}\n`],
    ];
    for (const [name, rec, beatText] of cases) {
      const w = fcWorld(t, plugin);
      w.beat('S-B', `${epoch()}\n`);
      if (beatText) w.beat('S-A', beatText);
      assert.equal(w.fc(['set', 'keep'], 'S-B').status, 0);
      const file = w.recordFile();
      const reset = () => writeFileSync(file, `${JSON.stringify(rec)}\n`);
      reset();
      let r = w.fc(['get'], 'S-B');
      assert.equal(r.status, 0, `${name}: get: ${r.stderr}`);
      assert.equal(JSON.parse(r.stdout).action, 'merge', `${name}: get prints the record`);
      r = w.fc(['next'], 'S-B');
      assert.equal(r.stdout.split('\n')[0], 'merge', `${name}: next prints the recorded action`);
      assert.equal(r.status, 0);
      r = w.fc(['set', 'pr'], 'S-B');
      assert.equal(r.status, 0, `${name}: set: ${r.stderr}`);
      assert.deepEqual([JSON.parse(readFileSync(file, 'utf8')).action, JSON.parse(readFileSync(file, 'utf8')).session], ['pr', 'S-B'], `${name}: set records the choice for the caller`);
      reset();
      r = w.fc(['answer', 'keep'], 'S-B');
      assert.equal(r.status, 0, `${name}: answer: ${r.stderr}`);
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).answer, 'keep', `${name}: answer records the answer`);
      reset();
      r = w.fc(['clear'], 'S-B');
      assert.equal(r.status, 0, `${name}: clear: ${r.stderr}`);
      assert.ok(!existsSync(file), `${name}: clear forgets the choice`);
    }
    const w = fcWorld(t, plugin);
    w.beat('S-A', `${epoch()}\n`);
    const planned = ['set', 'merge', '--plan', 'docs/plans/q.md'];
    assert.equal(w.fc(planned, 'S-A').status, 0);
    const planFile = findRecord(w.repo, 'q')[0];
    assert.ok(planFile, 'the plan record exists');
    write(planFile, `${JSON.stringify({ action: 'merge', base: null, chosenAt: 1, session: 'S-A' })}\n`);
    let r = w.fc(['get', '--plan', 'docs/plans/q.md'], 'S-B');
    assert.equal(r.status, 0, `--plan get: ${r.stderr}`);
    r = w.fc(['next', '--plan', 'docs/plans/q.md'], 'S-B');
    assert.equal(r.stdout.split('\n')[0], 'merge', '--plan next');
    r = w.fc(['set', 'pr', '--plan', 'docs/plans/q.md'], 'S-B');
    assert.equal(r.status, 0, `--plan set: ${r.stderr}`);
    assert.equal(JSON.parse(readFileSync(planFile, 'utf8')).action, 'pr');
    r = w.fc(['answer', 'keep', '--plan', 'docs/plans/q.md'], undefined);
    assert.equal(r.status, 0, `--plan answer: ${r.stderr}`);
    r = w.fc(['clear', '--plan', 'docs/plans/q.md'], undefined);
    assert.equal(r.status, 0, `--plan clear: ${r.stderr}`);
    assert.ok(!existsSync(planFile), '--plan clear forgets the choice');
  });
}

// ---------------------------------------------------------------------------
// a dagents wave whose reserve leaves no budget

test('a dagents wave whose reserve leaves no budget names the reserve and the budget', { skip: POSIX_ONLY, timeout: 120000 }, t => {
  const w = budgetWorld(t, 'dagents', { fileModel: 'claude-opus-5-5', window: 1000000, transcriptModel: 'claude-opus-5-5' });
  write(join(w.home, '.claude/settings.json'), `${JSON.stringify({ autoCompactWindow: 650000 })}\n`);
  const cli = run('bash', [script('dagents', 'context-size'), '--wave', '5'], { cwd: w.repo, env: w.env });
  const line = 'budget (wave of 5): 20k measured — handoff — the wave\'s reserve of 560k exceeds the 465k budget';
  assert.equal(cli.stdout, `${line}\n`, `context-size --wave 5: ${cli.stderr}`);
  assert.equal(cli.status, 5, 'the verdict stays a handoff');
  assert.ok(!/of 0k/.test(cli.stdout), 'no budget line says "of 0k"');
  const node = mjs(`const C = await import(process.env.QA_MODULE); const r = C.ctxLine('wave', '5'); console.log(JSON.stringify(r));`,  // portability: ok — it holds a file URL
    { cwd: w.repo, env: { ...w.env, QA_MODULE: core('dagents', 'context.mjs') } });
  assert.equal(node.status, 0, node.stderr);
  assert.deepEqual(JSON.parse(node.stdout), { line, status: 5 }, 'Node ctxLine');
  const fits = run('bash', [script('dagents', 'context-size'), '--wave', '2'], { cwd: w.repo, env: w.env });
  assert.equal(fits.stdout, 'budget (wave of 2): 20k of 325k (6%) — ok — source: record\n', 'a wave that fits keeps its budget line');
  assert.equal(fits.status, 0);
});
