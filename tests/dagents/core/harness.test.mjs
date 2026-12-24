import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { after, before, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as C from '../../../plugins/dagents/scripts/lib/core/context.mjs';
import * as S from '../../../plugins/dagents/scripts/lib/core/session.mjs';
import { canonical, caseEnv, FIXED_NOW, inProcess, runBatch, runMain, shellCall, twins, VERSION, wrapperSleeper } from './core-harness.mjs';

const slash = (p) => p.replace(/\\/g, '/');
let tmp;
before(() => { tmp = slash(fs.mkdtempSync(`${os.tmpdir()}/harness-`)); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

test('many: 400 scripts over 40,000 characters each leave their files', () => {
  const dir = `${tmp}/many`;
  fs.mkdirSync(dir);
  const scripts = Array.from({ length: 400 }, (_, i) => `#pure\n: ${'x'.repeat(100)}; printf '%s' ${i}; printf e >&2; exit ${i % 3}`);
  assert.ok(scripts.join('').length > 40000);
  runBatch([], scripts, { cwd: tmp, dir });
  scripts.forEach((_, i) => {
    assert.equal(fs.readFileSync(`${dir}/${i}.out`, 'utf8'), String(i));
    assert.equal(fs.readFileSync(`${dir}/${i}.err`, 'utf8'), 'e');
    assert.equal(fs.readFileSync(`${dir}/${i}.st`, 'utf8'), `${i % 3}\n`);
  });
});

test('bytes: a fixture with \\r reaches the shell byte for byte', () => {
  const dir = `${tmp}/bytes`;
  fs.mkdirSync(dir);
  const fixtures = { a: Buffer.from('12\r'), b: Buffer.from('\r12') };
  runBatch([], ['#pure\ncp "$d/in/a" "$d/copy-a"', '#pure\ncp "$d/in/b" "$d/copy-b"'], { cwd: tmp, dir, fixtures });
  assert.deepEqual(fs.readFileSync(`${dir}/copy-a`), fixtures.a);
  assert.deepEqual(fs.readFileSync(`${dir}/copy-b`), fixtures.b);
});

test('watched: a writing script leaves a copy and the path is restored', () => {
  const dir = `${tmp}/watched`;
  const w = `${tmp}/w`;
  fs.mkdirSync(dir);
  fs.writeFileSync(w, 'before');
  runBatch([], [`printf after > ${w}`, `#pure\ncat ${w}`], { cwd: tmp, dir, watched: [w] });
  assert.equal(fs.readFileSync(`${dir}/0.f0`, 'utf8'), 'after');
  assert.equal(fs.readFileSync(`${dir}/1.out`, 'utf8'), 'before');
  assert.equal(fs.existsSync(`${dir}/1.f0`), false);
  assert.equal(fs.readFileSync(w, 'utf8'), 'before');
});

test('timeout: the whole tree is ended', () => {
  const dir = `${tmp}/timeout`;
  const marker = `${tmp}/marker`;
  fs.mkdirSync(dir);
  const t0 = Date.now();
  assert.throws(() => runBatch([], [`#pure\nsleep 5; touch ${marker}`], { cwd: tmp, dir, timeoutMs: 2000 }), /timed out/);
  const left = 8000 - (Date.now() - t0);
  if (left > 0) spawnSync(process.execPath, ['-e', `setTimeout(() => {}, ${left})`]);
  assert.equal(fs.existsSync(marker), false);
});

test('wrapper-pid: a live MSYS pid on win32, null elsewhere', async () => {
  const sleeper = wrapperSleeper();
  if (process.platform !== 'win32') {
    assert.equal(sleeper, null);
    return;
  }
  const alive = () => spawnSync('bash', ['-c', 'kill -0 "$1"', '_', sleeper.pid]).status === 0;
  try {
    assert.ok(alive());
    const lock = await import(pathToFileURL(fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/core/lock.mjs', import.meta.url))).href);
    const saved = process.env.DAGENTS_WRAPPER_PID;
    process.env.DAGENTS_WRAPPER_PID = sleeper.pid;
    try {
      assert.equal(lock.locked(lock.lockBase(`${tmp}/locked-file`), () => 'ran'), 'ran');
    } finally {
      if (saved === undefined) delete process.env.DAGENTS_WRAPPER_PID;
      else process.env.DAGENTS_WRAPPER_PID = saved;
    }
  } finally {
    sleeper.stop();
  }
  assert.equal(alive(), false);
});

test('canonical maps each volatile value to its own placeholder', () => {
  assert.equal(canonical('pid 041 start 77 041x 1041', { pids: [41], starts: [77] }), 'pid 0<PID1> start <START1> 041x 1041');
  const result = { stdout: '/tmp/a-1/x /tmp/a-1/y pid 41 pid 42', stderr: '', status: 0, files: { '/tmp/a-1/f': [0, 'pid 42'] } };
  assert.deepEqual(canonical(result, { tmp: '/tmp/a-1', pids: [41, 42] }),
    { stdout: '<TMP>/x <TMP>/y pid <PID1> pid <PID2>', stderr: '', status: 0, files: { '<TMP>/f': [0, 'pid <PID2>'] } });
  assert.equal(canonical('mac-1.local mac-1 mac-12', { host: ['mac-1.local', 'mac-1'] }), '<HOST> <HOST> mac-12');
});

// A context case and a session case from a root under BASE, each side canonical.
function twinCases(base) {
  const root = slash(fs.realpathSync(fs.mkdtempSync(`${base}/twin-`)));
  const home = `${root}/home`;
  const main = `${root}/main`;
  const key = (p) => Buffer.from(p, 'utf8').toString('latin1').replace(/[^A-Za-z0-9]/g, '-');
  const transcript = `${home}/.claude/projects/${key(main)}/t1.jsonl`;
  fs.mkdirSync(main, { recursive: true });
  fs.mkdirSync(transcript.slice(0, transcript.lastIndexOf('/')), { recursive: true });
  fs.writeFileSync(transcript, '{}\n');
  fs.utimesSync(transcript, FIXED_NOW - 30, FIXED_NOW - 30);
  const env = caseEnv({ HOME: home, TMPDIR: base, DAGENTS_NOW: String(FIXED_NOW), TZ: 'UTC', DAGENTS_NO_SETTINGS: '1' });
  const ctx = { tmp: root, home };
  const out = [];
  for (const [lib, script, fn] of [
    ['context', `ctx_find_transcript; printf '%s|%s|%s\\n' $? "$CTX_TRANSCRIPT" "$CTX_SOURCE"`,
      () => { const found = C.ctxFindTranscript(); return `${found ? 0 : 1}|${process.env.CTX_TRANSCRIPT}|${process.env.CTX_SOURCE}\n`; }],
    ['auto-run', 'session_beat_file s1', () => `${S.sessionBeatFile('s1')}\n`],
  ]) {
    const shell = shellCall(lib, 'eval', [`set -uo pipefail; ${script}`], { cwd: main, env: { ...env, PWD: main } });
    const node = inProcess(main, env, () => ({ stdout: fn(), stderr: '', status: 0 }));
    assert.deepEqual(canonical(node, ctx), canonical(shell, ctx), script);
    out.push(canonical(shell, ctx));
  }
  return out;
}

test('twin cases pass from two temporary roots', () => {
  const [a, b] = ['ta', 'tb'].map((name) => {
    fs.mkdirSync(`${tmp}/${name}`);
    return twinCases(`${tmp}/${name}`);
  });
  // Git Bash prints HOME under its /tmp mount of TEMP, and the modules read it from bash.
  const home = process.platform === 'win32' ? '<HOME:usertemp>' : '<HOME>';
  assert.match(a[0].stdout, new RegExp(`^0\\|${home}/\\.claude/projects/<TMP:key>-main/t1\\.jsonl\\|`));
  assert.equal(a[1].stdout, `${home}/.claude/dagents/sessions/cockpit/s1\n`);
  assert.deepEqual(a, b);
});

// PROCESS.ENV with VARS for the length of FN; an undefined value unsets.
function withEnv(vars, fn) {
  const saved = { ...process.env };
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

// A scratch library defining twin_echo, and a recording directory of its own.
function recordScratch(name) {
  const dir = `${tmp}/${name}`;
  fs.mkdirSync(`${dir}/rec`, { recursive: true });
  fs.writeFileSync(`${dir}/lib.sh`, 'twin_echo() { printf "echo %s\\n" "$1"; }\n');
  return { lib: `${dir}/lib.sh`, rec: `${dir}/rec`, empty: fs.mkdtempSync(`${dir}/nobash-`) };
}

// One twin case of FN from LIB with argument a: bash runs only when twins()
// asks for the shell side. Returns what it printed on stderr.
function twinCase(lib, fn, node, vars) {
  return withEnv({ DR_SHELL_RECORD: undefined, ...vars }, () => {
    const t = twins('scratch.test.mjs', [lib]);
    let shell;
    if (t.shell) {
      const r = spawnSync('bash', ['-c', '. "$1"; shift; "$@"', '_', lib, fn, 'a'], { encoding: 'utf8', timeout: 30000 });
      if (r.error) throw r.error;
      shell = { stdout: r.stdout, stderr: r.stderr, status: r.status };
    }
    let err = '';
    const write = process.stderr.write;
    process.stderr.write = (chunk) => { err += chunk; return true; };
    try {
      t.check({ id: `${fn}: a`, fn, node, shell });
    } finally {
      process.stderr.write = write;
    }
    return err;
  });
}

const ECHO = { stdout: 'echo a\n', stderr: '', status: 0 };

test('record writes then replay reads', () => {
  const { lib, rec, empty } = recordScratch('record');
  twinCase(lib, 'twin_echo', ECHO, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux', DR_SHELL_RECORD: '1' });
  const text = fs.readFileSync(`${rec}/scratch.linux.json`, 'utf8');
  assert.deepEqual(JSON.parse(text), { 'twin_echo: a': { status: 0, stderr: '', stdout: 'echo a\n' } });
  twinCase(lib, 'twin_echo', ECHO, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux' });
  assert.throws(() => twinCase(lib, 'twin_echo', { ...ECHO, stdout: 'echo b\n' }, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux' }), /twin_echo: a/);
  // No bash on PATH: replaying a win32 recording must not need one.
  fs.writeFileSync(`${rec}/scratch.win32.json`, text);
  twinCase(lib, 'twin_echo', ECHO, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'win32', PATH: empty });
});

test('a missing recording fails naming the case', () => {
  const { lib, rec, empty } = recordScratch('missing');
  const replay = () => twinCase(lib, 'twin_echo', ECHO, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'win32', PATH: empty });
  const missing = /^AssertionError.*no recording for twin_echo: a$/m;
  // No file for the platform, then a file without the case.
  assert.throws(replay, missing);
  fs.writeFileSync(`${rec}/scratch.win32.json`, '{ "twin_echo: b": { "status": 0, "stderr": "", "stdout": "echo b\\n" } }\n');
  assert.throws(replay, missing);
});

test('record keeps the entry of an undefined shell function', () => {
  const { lib, rec } = recordScratch('kept');
  const stored = { 'twin_gone: a': { status: 0, stderr: '', stdout: 'gone a\n' } };
  fs.writeFileSync(`${rec}/scratch.linux.json`, `${JSON.stringify(stored, null, 2)}\n`);
  const err = twinCase(lib, 'twin_gone', { stdout: 'gone a\n', stderr: '', status: 0 }, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux', DR_SHELL_RECORD: '1' });
  assert.equal(err, 'kept recording: twin_gone: a (shell function gone)\n');
  const after = fs.readFileSync(`${rec}/scratch.linux.json`, 'utf8');
  assert.deepEqual(JSON.parse(after), stored);
  assert.doesNotMatch(after, /command not found/);
});

test('Linux live twin fails when shell and recording disagree', { skip: process.platform !== 'linux' && 'the shell runs live on Linux only' }, () => {
  const { lib, rec } = recordScratch('live');
  twinCase(lib, 'twin_echo', ECHO, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux', DR_SHELL_RECORD: '1' });
  const edited = fs.readFileSync(`${rec}/scratch.linux.json`, 'utf8').replace('echo a', 'echo A');
  fs.writeFileSync(`${rec}/scratch.linux.json`, edited);
  fs.writeFileSync(`${rec}/scratch.win32.json`, edited);
  // The module agrees with the edited recording: only the shell differs.
  const node = { ...ECHO, stdout: 'echo A\n' };
  twinCase(lib, 'twin_echo', node, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'win32' });
  assert.throws(() => twinCase(lib, 'twin_echo', node, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux' }), /the shell differs from its recording/);
});

test('a library that does not source fails the case', { skip: process.platform !== 'linux' && 'the shell runs live on Linux only' }, () => {
  const { lib, rec } = recordScratch('unsourced');
  twinCase(lib, 'twin_echo', ECHO, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux', DR_SHELL_RECORD: '1' });
  fs.appendFileSync(lib, 'return 1\n');
  assert.throws(() => twinCase(lib, 'twin_echo', ECHO, { DR_RECORD_DIR: rec, DR_RECORD_PLATFORM: 'linux' }), /cannot source .*\(bash exit 97\)/);
});

const MODULES = fileURLToPath(new URL('fixtures/modules/', import.meta.url));

test('runMain restores the globals', async () => {
  const cwd = fs.mkdtempSync(`${tmp}/globals-`);
  const before = { env: process.env, vars: { ...process.env }, cwd: process.cwd(), argv: process.argv, args: [...process.argv], exitCode: process.exitCode, out: process.stdout.write, err: process.stderr.write };
  const result = await runMain('dagents', 'auto-run', ['status'], { cwd, env: caseEnv({ HOME: cwd, DAGENTS_NOW: String(FIXED_NOW) }) });
  assert.equal(result.status, 3);
  assert.equal(process.env, before.env);
  assert.deepEqual({ ...process.env }, before.vars);
  assert.equal(process.cwd(), before.cwd);
  assert.equal(process.argv, before.argv);
  assert.deepEqual(process.argv, before.args);
  assert.equal(process.exitCode, before.exitCode);
  assert.equal(process.stdout.write, before.out);
  assert.equal(process.stderr.write, before.err);
});

test('env assignments read back as strings', async () => {
  const result = await runMain('dagents', 'assigns-env', [], { cwd: tmp, env: caseEnv({ DAGENTS_CORE_DIR_FOR_TEST: MODULES }) });
  assert.deepEqual(result, { stdout: 'string 1\n', stderr: '', status: 0 });
  assert.equal(process.env.X, undefined);
});

test('a throw gives status 1 and the internal-error line', async () => {
  const result = await runMain('dagents', 'throws', [], { cwd: tmp, env: caseEnv({ DAGENTS_CORE_DIR_FOR_TEST: MODULES }) });
  assert.deepEqual(result, { stdout: '', stderr: `throws ${VERSION}: internal error: boom\n`, status: 1 });
});

// Ten calls from a fresh repository: a run started, read, ruled on and
// stopped, and next-step before and after its handoff exists.
async function transcript(spawned) {
  const root = slash(fs.realpathSync(fs.mkdtempSync(`${tmp}/both-`)));
  const home = `${root}/home`;
  const repo = `${root}/repo`;
  const env = caseEnv({ HOME: home, TZ: 'UTC', DAGENTS_NOW: String(FIXED_NOW), DAGENTS_NO_SETTINGS: '1', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' });
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: repo, env, encoding: 'utf8', timeout: 30000 }).status, 0);
  const plan = 'docs/dagents/plans/2026-01-01-widget.md';
  const spec = 'docs/dagents/specs/2026-01-01-widget-design.md';
  fs.mkdirSync(`${repo}/docs/dagents/plans`, { recursive: true });
  fs.mkdirSync(`${repo}/docs/dagents/specs`);
  fs.writeFileSync(`${repo}/${plan}`, '# Widget Implementation Plan\n\n### Task 1: One\n\n- [ ] **Step 1: do**\n\n### Task 2: Two\n\n- [ ] **Step 1: do**\n');
  fs.writeFileSync(`${repo}/${spec}`, '# Widget design\n');
  // The cockpit's heartbeat for the session, as of the fixed clock.
  fs.mkdirSync(`${home}/.claude/dagents/sessions/cockpit`, { recursive: true });
  fs.writeFileSync(`${home}/.claude/dagents/sessions/cockpit/s-h1`, `${FIXED_NOW}\n`);
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const calls = [
    ['auto-run', ['status']],
    ['auto-run', ['--session', 's-h1', 'start', '--spec', spec, '--isolation', 'in-place']],
    ['auto-run', ['--session', 's-h1', 'status']],
    ['auto-run', ['--session', 's-h1', 'ruling', 'add', 'one ruling']],
    ['auto-run', ['--session', 's-h1', 'ruling', 'list']],
    ['auto-run', ['--session', 's-h1', 'frob']],
    ['next-step', ['--print', plan]],
    ['next-step', [plan]],
    ['auto-run', ['--session', 's-h1', 'stop', '--reason', 'done']],
    ['auto-run', ['list']],
  ];
  const saved = process.env.DR_RUN_SPAWNED;
  if (spawned) process.env.DR_RUN_SPAWNED = '1';
  else delete process.env.DR_RUN_SPAWNED;
  const out = [];
  try {
    for (const [name, argv] of calls) out.push({ name, argv, ...(await runMain('dagents', name, argv, { cwd: repo, env })) });
  } finally {
    if (saved === undefined) delete process.env.DR_RUN_SPAWNED;
    else process.env.DR_RUN_SPAWNED = saved;
  }
  // A run id holds the starting pid and a random number.
  const runs = fs.readdirSync(`${repo}/.dagents/sdd/auto-run`).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
  assert.equal(runs.length, 1);
  return canonical(JSON.parse(JSON.stringify(out).split(runs[0]).join('<RUN1>')), { tmp: root, home });
}

test('both back ends give the same transcript', { skip: process.platform !== 'linux' && 'Linux only' }, async () => {
  const here = await transcript(false);
  assert.match(here[2].stdout, /^auto run: spec — /);
  assert.equal(here[4].stdout, 'one ruling\n');
  assert.match(here[9].stdout, /^<RUN1> — stopped — /);
  assert.deepEqual(await transcript(true), here);
});
