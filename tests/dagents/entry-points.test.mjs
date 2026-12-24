// auto-run and next-step as programs: the wrapper, the usage, the message
// without a fitting node, the internal error; and the recordings the core tests
// compare their shell functions with.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname as pathDirname, join as pathJoin, relative as pathRelative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import { guardIsolation } from '../../scripts/suites.mjs';
import { runHook } from './fixtures/hook-run.mjs';

// Git Bash reads a path with forward slashes: with backslashes a script cannot find its own directory.
const slash = p => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);
const join = (...parts) => slash(pathJoin(...parts));
const dirname = p => slash(pathDirname(p));
const relative = (from, to) => slash(pathRelative(from, to));
const ROOT = slash(fileURLToPath(new URL('../../', import.meta.url))).replace(/\/$/, '');
const PLUGINS = [
  { name: 'dagents', P: 'DAGENTS', state: '.dagents', docs: 'docs/dagents', root: join(ROOT, 'plugins/dagents') },
];
const NOW = 1796000000;
// Node on Windows starts a program by its Windows path, not by the /usr/bin spelling Git Bash prints.
const BASH = spawnSync('bash', ['-c', process.platform === 'win32' ? 'cygpath -m "$(command -v bash)"' : 'command -v bash'], { encoding: 'utf8' }).stdout.trim();

const read = path => readFileSync(join(ROOT, path), 'utf8');
const gitRoot = (...args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 60000, maxBuffer: 256 * 1024 * 1024 });
const listTree = dir => gitRoot('ls-files', '--', dir).stdout.split('\n').filter(Boolean);
const version = p => JSON.parse(read(`plugins/${p.name}/.claude-plugin/plugin.json`)).version;

function cleanEnv(extra = {}) {
  const env = {};
  // The last four are what a Windows program needs to start and to find its temporary directory.
  for (const name of ['PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'TERM', ...(process.platform === 'win32' ? ['SYSTEMROOT', 'PATHEXT', 'TEMP', 'TMP'] : [])]) if (process.env[name] !== undefined) env[name] = process.env[name];
  return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', ...extra };
}

function scratch(t, prefix = 'rsi-') {
  const dir = slash(realpathSync.native(mkdtempSync(join(tmpdir(), prefix))));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A repository on main with one commit and a HOME of its own.
// W's Stop hook, through its registration as Claude Code runs it.
const hookStop = (w, o) => runHook('stop', { input: o.input, cwd: w.repo, env: { ...w.env, ...(o.env ?? {}), HOOK_RUN_ROOT: w.p.root } });

function world(t, p, { env = {} } = {}) {
  const dir = scratch(t);
  const home = join(dir, 'home');
  const repo = join(dir, 'repo');
  mkdirSync(home, { recursive: true });
  // Node on Windows ignores HOME: without this the workflow guard reads the real profile's plugins.
  const w = { p, dir, home, repo, env: guardIsolation(cleanEnv({ HOME: home, [`${p.P}_NO_SETTINGS`]: '1', [`${p.P}_NOW`]: String(NOW), ...env }), home) };
  spawnSync('git', ['init', '-q', '-b', 'main', repo], { env: w.env, timeout: 30000 });
  spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo, env: w.env, timeout: 30000 });
  w.runs = join(repo, p.state, 'sdd/auto-run');
  w.beats = join(home, '.claude', p.name, 'sessions', 'cockpit');
  w.spec = `${p.docs}/specs/2026-12-06-widget-design.md`;
  w.script = (name, args = [], o = {}) => spawnSync(BASH, [join(p.root, 'scripts', name), ...args], {
    cwd: o.cwd ?? repo, env: { ...w.env, ...(o.env ?? {}) }, input: o.input ?? '', encoding: 'utf8', timeout: o.timeout ?? 120000, maxBuffer: 64 * 1024 * 1024,
  });
  w.run = (id, session, extra = {}) => {
    mkdirSync(w.runs, { recursive: true });
    const body = {
      active: true, session, runId: id, rebind: false, stopped: null, startedAt: '2026-12-04T10:00:00Z', spec: w.spec, plan: null, register: null,
      base: 'main', phase: 'execute', regime: 'normal', pending: null, resumePrompt: null, launch: null, failures: 0, compactions: 0, resumes: 0,
      decisions: [], rulings: [], setupDue: false, stalls: 0, stalledAt: null, compactionsSinceTask: 0, progressMark: null, compactionsSinceProgress: 0,
      totals: {}, isolation: 'in-place', branch: null, branchBase: null, carried: null, startCheckout: null, workspace: repo, version: version(p), root: p.root, ...extra,
    };
    writeFileSync(join(w.runs, `${id}.json`), JSON.stringify(body, null, 2));
  };
  w.beat = sid => {
    mkdirSync(w.beats, { recursive: true });
    writeFileSync(join(w.beats, sid.replace(/[^A-Za-z0-9]/g, '-')), `${NOW - 2}\n`);
  };
  return w;
}

// path -> content of every file under DIRS, keyed relative to BASEDIR.
function snapshot(baseDir, ...dirs) {
  const out = new Map();
  const walk = d => {
    let names;
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      if (n === '.git') continue;
      const f = join(d, n);
      let st;
      try { st = statSync(f); } catch { continue; }
      if (st.isDirectory()) walk(f);
      else out.set(relative(baseDir, f), readFileSync(f, 'utf8'));
    }
  };
  for (const d of dirs) walk(d);
  return out;
}

// A PATH without node: each directory holding it stands in as a directory of
// links to its other programs.
function nonodePath(dir) {
  const out = [];
  for (const d of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    if (existsSync(join(d, 'node')) || existsSync(join(d, 'node.exe'))) {
      const m = join(dir, 'nonode', d.replace(/[^A-Za-z0-9]/g, '_'));
      mkdirSync(m, { recursive: true });
      for (const n of readdirSync(d)) {
        if (n === 'node' || n === 'node.exe') continue;
        try { symlinkSync(join(d, n), join(m, n)); } catch { /* a duplicate */ }
      }
      out.push(m);
    } else out.push(d);
  }
  return out.join(delimiter);
}

const stdinFor = (sid, cwd) => JSON.stringify({ session_id: sid, cwd, transcript_path: '' });

test('the wrappers hold only the wrapper, with no shell implementation', () => {
  for (const p of PLUGINS) {
    for (const name of ['auto-run', 'next-step']) {
      const path = `plugins/${p.name}/scripts/${name}`;
      const code = read(path).split('\n').filter(l => l.trim() !== '' && !/^\s*#/.test(l));
      const text = code.join('\n');
      assert.ok(code.length <= 35, `${path}: ${code.length} code lines`);
      assert.match(code.at(-1), new RegExp(`^exec node "\\$_w_entry" ${name} "\\$@"$`), `${path}: last line is the exec of node`);
      assert.match(text, /command -v node/, `${path}: checks for node`);
      assert.match(text, /node is required but not on PATH/, `${path}: names the missing node`);
      assert.match(text, /DAGENTS_ROOT_SPELLED/, `${path}: MSYS spelling`);
      assert.match(text, /_PATHCONV_WAS/, `${path}: path conversion`);
      assert.match(text, /_WRAPPER_PID=\$\$/, `${path}: wrapper pid`);
      assert.doesNotMatch(text, /\bjq\b|\bawk\b|\bsed\b|auto-run\.sh|^\s*[a-z_]+\(\)\s*\{|\bsource\b/m, `${path}: no shell implementation`);
      assert.doesNotMatch(text, /\bcase\b[^\n]*\bin\b[^\n]*\n[^\n]*(start|status|resume)\)/, `${path}: no subcommand case list`);
      const sourced = [...text.matchAll(/^\s*\.\s+(\S+)/gm)].map(m => m[1]);
      assert.deepEqual(sourced.filter(s => !/native-path\.sh/.test(s)), [], `${path}: sources only the path helper`);
    }
  }
});

test('every auto-run subcommand and next-step mode starts node on the entry', t => {
  for (const p of PLUGINS) {
    const w = world(t, p);
    const log = join(w.dir, 'node.log');
    const shim = join(w.dir, 'shim');
    mkdirSync(shim);
    const real = slash(process.execPath);
    writeFileSync(join(shim, 'node'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`);
    chmodSync(join(shim, 'node'), 0o755);
    w.env.PATH = `${shim}${delimiter}${w.env.PATH}`;
    const usage = w.script('auto-run', []).stderr;
    const subs = new Set();
    for (const line of usage.split('\n')) {
      const m = /^(?:usage:|\s+) *auto-run (?:\[--session ID\] )?(.*)$/.exec(line);
      if (!m) continue;
      for (const part of m[1].split(' | ')) { const word = /^([a-z][a-z-]*)/.exec(part.trim()); if (word) subs.add(word[1]); }
    }
    for (const must of ['start', 'resume', 'list', 'status', 'pending', 'stop', 'cd-prefix', 'decision', 'ruling', 'counters']) assert.ok(subs.has(must), `${p.name}: usage names ${must}: ${[...subs]}`);
    const calls = [...subs].map(sub => ['auto-run', [sub]]);
    calls.push(['next-step', ['--print', '--adhoc', '--phase', 'build', '--next', 'x']], ['next-step', ['--project', '--print']], ['next-step', ['--target', '--project']],
      ['next-step', ['--print', '--handoff', 'nope.md']], ['next-step', ['--print', 'nope.md']], ['next-step', ['--print', '--draft', 'nope.md', '--next', 'x']], ['next-step', []]);
    for (const [name, args] of calls) {
      writeFileSync(log, '');
      w.script(name, args, { env: { CLAUDE_CODE_SESSION_ID: 's-a1', [`${p.P}_ROOT_SPELLED`]: '' } });
      const entries = readFileSync(log, 'utf8').split('\n').filter(l => /entry\.mjs/.test(l));
      assert.ok(entries.some(l => l.endsWith(`entry.mjs ${name} ${args.join(' ')}`.trim()) || l.includes(`entry.mjs ${name}`)), `${p.name} ${name} ${args.join(' ')}: node ran entry.mjs`);
    }
  }
});

test('without node, or with node below 22, the entry points and hooks stop quietly', t => {
  for (const p of PLUGINS) {
    const w = world(t, p);
    const nonode = nonodePath(w.dir);
    {
      const env = { PATH: nonode };
      assert.equal(spawnSync(BASH, ['-c', 'command -v node'], { env: { ...w.env, ...env }, encoding: 'utf8' }).status, 1, 'the PATH has no node');
      const ar = w.script('auto-run', ['status'], { env });
      assert.equal(ar.status, 2, `${p.name} auto-run`);
      assert.equal(ar.stderr, 'auto-run: node is required but not on PATH\n');
      assert.equal(ar.stdout, '');
      const ns = w.script('next-step', ['--print', '--project'], { env });
      assert.equal(ns.status, 2, `${p.name} next-step`);
      assert.equal(ns.stderr, 'next-step: node is required but not on PATH\n');
      assert.equal(ns.stdout, 'next-step: node is required but not on PATH\n', 'next-step names it on both streams');
      const r = hookStop(w, { input: stdinFor('s-nn', w.repo), env });
      assert.equal(r.status, 0, `${p.name} hook stop`);
      assert.equal(r.stdout + r.stderr, '', `${p.name} hook stop prints nothing`);
    }
    const ss = w.script('session-start.sh', [], { input: stdinFor('s-nn', w.repo), env: { PATH: nonode } });
    assert.equal(ss.status, 0);
    assert.match(JSON.parse(ss.stdout).hookSpecificOutput.additionalContext, new RegExp(`${p.name}: auto-run and next-step need node 22 or newer on PATH`));
  }
});

test('a node below 22 behaves the same with the version named', t => {
  for (const p of PLUGINS) {
    const w = world(t, p);
    {
      const extra = { [`${p.P}_NODE_VERSION_FOR_TEST`]: '20.11.0' };
      const ar = w.script('auto-run', ['status'], { env: extra });
      assert.equal(ar.status, 2);
      assert.equal(ar.stderr, 'auto-run: node 22 or newer is required (found 20.11.0)\n');
      const ns = w.script('next-step', ['--print', '--project'], { env: extra });
      assert.equal(ns.status, 2);
      assert.equal(ns.stderr, 'next-step: node 22 or newer is required (found 20.11.0)\n');
      assert.equal(ns.stdout, 'next-step: node 22 or newer is required (found 20.11.0)\n');
      const ss = w.script('session-start.sh', [], { input: stdinFor('s-old', w.repo), env: extra });
      assert.match(JSON.parse(ss.stdout).hookSpecificOutput.additionalContext, new RegExp(`${p.name}: auto-run and next-step need node 22 or newer on PATH \\(found 20\\.11\\.0\\)`));
      const r = hookStop(w, { input: stdinFor('s-old', w.repo), env: extra });
      assert.equal(r.status, 0, `${p.name} hook stop`);
      assert.equal(r.stdout + r.stderr, '', `${p.name} hook stop prints nothing`);
    }
  }
});

test('auto-run with no, an unknown or an incomplete subcommand prints the usage and leaves no file', t => {
  for (const p of PLUGINS) {
    const w = world(t, p);
    const usage = w.script('auto-run', []).stderr;
    assert.match(usage, /^usage: auto-run /, 'the usage text starts the stderr');
    assert.match(usage, /start --spec/);
    for (const args of [[], ['bogus'], ['--session'], ['--session', 's-x', 'bogus']]) {
      const before = snapshot(w.dir, w.repo, w.home);
      const r = w.script('auto-run', args);
      assert.equal(r.status, 2, `${p.name} auto-run ${args.join(' ')}`);
      assert.equal(r.stdout, '', 'nothing on stdout');
      assert.equal(r.stderr.split('\n')[0], usage.split('\n')[0]);
      assert.ok(r.stderr.startsWith('usage: auto-run '), 'the usage text is on stderr');
      assert.deepEqual(snapshot(w.dir, w.repo, w.home), before, `${p.name} auto-run ${args.join(' ')}: no file written`);
    }
  }
});

function lockWorld(t, p, { flockProgram } = {}) {
  const dir = scratch(t);
  const base = join(dir, 'state', 'run.json');
  mkdirSync(dirname(base), { recursive: true });
  const stub = join(dir, 'stub-flock');
  writeFileSync(stub, `#!/bin/sh\nprintf 'ran\\n' >> '${join(dir, 'flock.calls')}'\nexec ${flockProgram ?? 'flock'} "$@"\n`);
  chmodSync(stub, 0o755);
  const run = (env = {}) => spawnSync(BASH, ['-c', `. '${join(p.root, 'scripts/lib/lock.sh')}'; dr_locked '${base}' sh -c 'ls -A "$(dirname '"'${base}'"')" > '"'${join(dir, 'listing')}'"'; exit 7'`], {
    env: cleanEnv({ HOME: dir, ...env }), encoding: 'utf8', timeout: 60000,
  });
  const listing = () => readFileSync(join(dir, 'listing'), 'utf8').split('\n').filter(Boolean);
  return { dir, base, stub, run, listing, calls: () => (existsSync(join(dir, 'flock.calls')) ? readFileSync(join(dir, 'flock.calls'), 'utf8') : '') };
}
const bashOstype = () => spawnSync(BASH, ['-c', 'printf %s "$OSTYPE"'], { encoding: 'utf8' }).stdout;

test('on Linux and macOS dr_locked takes flock where it can run it', { skip: /^(msys|cygwin)/.test(bashOstype()) }, t => {
  for (const p of PLUGINS) {
    const flockPath = spawnSync(BASH, ['-c', 'command -v flock'], { encoding: 'utf8' }).stdout.trim();
    if (!flockPath) continue;
    // flock is runnable: the lock directory is taken, then flock on BASE.lock inside it.
    let l = lockWorld(t, p);
    let r = l.run();
    assert.equal(r.status, 7, `${p.name}: the command's status comes back`);
    assert.deepEqual(l.listing().sort(), ['run.json.lock', 'run.json.lockd'], `${p.name}: BASE.lockd with BASE.lock inside it`);
    assert.equal(existsSync(`${l.base}.lockd`), false, 'released after the command');
    // A stand-in named by the override is the program run, and its lock is the file.
    l = lockWorld(t, p, { flockProgram: flockPath });
    r = l.run({ [`${p.P}_FLOCK`]: l.stub });
    assert.equal(r.status, 7);
    assert.equal(l.calls(), 'ran\n', `${p.name}: the named program ran once`);
    assert.deepEqual(l.listing().sort(), ['run.json.lock', 'run.json.lockd']);
    assert.equal(existsSync(`${l.base}.lockd`), false, 'released after the command');
    // A name that is no program: the lock directory is taken, no BASE.lock.
    l = lockWorld(t, p);
    r = l.run({ [`${p.P}_FLOCK`]: join(l.dir, 'no-such-flock') });
    assert.equal(r.status, 7);
    assert.deepEqual(l.listing().sort(), ['run.json.lockd'], `${p.name}: BASE.lockd only`);
    assert.equal(existsSync(`${l.base}.lock`), false);
    assert.equal(existsSync(`${l.base}.lockd`), false, 'released after the command');
  }
});

test('under MSYS and Cygwin dr_locked takes BASE.lockd and creates no BASE.lock', { skip: !/^(msys|cygwin)/.test(bashOstype()) && 'needs the Windows runner (Git Bash)' }, t => {
  for (const p of PLUGINS) {
    for (const named of [false, true]) {
      const l = lockWorld(t, p, { flockProgram: 'true' });
      writeFileSync(l.stub, `#!/bin/sh\nprintf 'ran\\n' >> '${join(l.dir, 'flock.calls')}'\nexit 0\n`);
      chmodSync(l.stub, 0o755);
      if (!named) copyFileSync(l.stub, join(l.dir, 'flock'));
      const r = l.run(named ? { [`${p.P}_FLOCK`]: l.stub } : { PATH: `${l.dir}${delimiter}${process.env.PATH}` });
      assert.equal(r.status, 7);
      assert.equal(l.calls(), '', `${p.name}: the stand-in is never run`);
      assert.deepEqual(l.listing().sort(), ['run.json.lockd'], `${p.name}: BASE.lockd only`);
      assert.equal(existsSync(`${l.base}.lock`), false, 'no BASE.lock');
    }
  }
});

test('a shell dr_locked holder and a Node auto-run writer of one run file never overlap', { skip: process.platform !== 'win32' && 'needs the Windows runner' }, async t => {
  for (const p of PLUGINS) {
    const w = world(t, p);
    w.run('r-lock', 's-lock');
    w.beat('s-lock');
    const bin = join(w.dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'flock'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, 'flock'), 0o755);
    const file = join(w.runs, 'r-lock.json');
    const held = join(w.dir, 'held');
    const holder = `. '${join(p.root, 'scripts/lib/lock.sh')}'; dr_locked '${file}' sh -c ": > '${held}'; sleep 3; rm -f '${held}'"`;
    const { spawn } = await import('node:child_process');
    const child = spawn(BASH, ['-c', holder], { env: { ...w.env, PATH: `${bin}${delimiter}${w.env.PATH}` }, stdio: 'ignore' });
    const start = Date.now();
    while (!existsSync(held) && Date.now() - start < 20000) await new Promise(r => setTimeout(r, 50));
    assert.ok(existsSync(held), 'the holder holds the lock');
    const r = w.script('auto-run', ['--session', 's-lock', 'total', 'holds'], { env: { PATH: `${bin}${delimiter}${w.env.PATH}`, DR_LOCK_TENTHS: '100' } });
    assert.equal(existsSync(held), false, `${p.name}: the writer finished only after the holder released (status ${r.status}, ${r.stderr})`);
    await new Promise(res => child.on('close', res));
  }
});

test('every core twin file has a recording for each platform, keyed by case', () => {
  for (const p of PLUGINS) {
    const recorded = listTree(`tests/${p.name}/core/fixtures/recorded`).filter(f => f.endsWith('.json'));
    const byFile = new Map();
    for (const f of recorded) {
      const m = /([\w-]+)\.(linux|darwin|win32)\.json$/.exec(f);
      assert.ok(m, `${f}: named <file>.<platform>.json`);
      if (!byFile.has(m[1])) byFile.set(m[1], new Map());
      byFile.get(m[1]).set(m[2], Object.keys(JSON.parse(read(f))));
    }
    assert.ok(byFile.size >= 7, `${p.name}: recordings of the twin files`);
    for (const [file, platforms] of byFile) {
      assert.deepEqual([...platforms.keys()].sort(), ['darwin', 'linux', 'win32'], `${p.name} ${file}: all three platforms recorded`);
      const [linux, darwin, win32] = ['linux', 'darwin', 'win32'].map(k => platforms.get(k));
      assert.ok(linux.length > 0, `${p.name} ${file}: cases recorded`);
      assert.deepEqual([...darwin].sort(), [...linux].sort(), `${p.name} ${file}: macOS records the cases Linux does`);
      const fns = ids => new Set(ids.map(id => id.split(/[: ]/, 1)[0]));
      assert.deepEqual([...fns(win32)].sort(), [...fns(linux)].sort(), `${p.name} ${file}: Windows records a case of every function`);
      assert.ok(win32.length >= linux.length, `${p.name} ${file}: Windows records at least as many cases`);
    }
  }
});

test('no recording holds a per-run temporary root, a home or a clock value', () => {
  for (const p of PLUGINS) {
    for (const f of listTree(`tests/${p.name}/core/fixtures/recorded`).filter(f => f.endsWith('.json'))) {
      const text = read(f);
      assert.doesNotMatch(text, /\/tmp\/|\/var\/folders\/|\/var\/tmp|Temp\\\\|\/root\/|\/home\/|\/Users\//, `${f}: no machine path`);
    }
  }
});

/** Runs `does` with the real wrapper or in this process, and leaves the choice as it was: `suites.mjs --spawned` makes it from outside. */
async function through(isSpawned, does) {
  const was = process.env.DR_RUN_SPAWNED;
  if (isSpawned) process.env.DR_RUN_SPAWNED = '1';
  else delete process.env.DR_RUN_SPAWNED;
  try { return await does(); } finally { if (was === undefined) delete process.env.DR_RUN_SPAWNED; else process.env.DR_RUN_SPAWNED = was; }
}
const sameEnv = () => JSON.stringify(Object.entries(process.env).sort());

test('an in-process call and a spawned call give the same transcript, and the call restores the process', async t => {
  for (const p of PLUGINS) {
    const H = await import(pathToFileURL(join(ROOT, `tests/${p.name}/core/core-harness.mjs`)).href);
    const w = world(t, p);
    w.run('r-nine', 's-nine', { phase: 'plan' });
    w.beat('s-nine');
    const env = { ...w.env, CLAUDE_CODE_SESSION_ID: 's-nine' };
    const calls = [
      ['auto-run', ['--session', 's-nine', 'status']], ['auto-run', ['--session', 's-nine', 'bound']], ['auto-run', ['list']], ['auto-run', ['bogus']], ['auto-run', []],
      ['auto-run', ['--session', 's-nine', 'ruling', 'add', 'one']], ['auto-run', ['--session', 's-nine', 'counters']], ['next-step', ['--print', '--project']],
      ['next-step', ['--target', '--project']], ['next-step', ['--print', 'missing.md']],
    ];
    const norm = r => ({ ...r, stdout: r.stdout.split(w.dir).join('<TMP>'), stderr: r.stderr.split(w.dir).join('<TMP>') });
    const transcripts = {};
    for (const mode of ['inproc', 'spawned']) {
      transcripts[mode] = [];
      for (const [name, argv] of calls) {
        const before = { env: sameEnv(), cwd: process.cwd(), exitCode: process.exitCode, out: process.stdout.write, err: process.stderr.write };
        const r = await through(mode === 'spawned', () => H.runMain(p.name, name, argv, { cwd: w.repo, env }));
        const after = { env: sameEnv(), cwd: process.cwd(), exitCode: process.exitCode, out: process.stdout.write, err: process.stderr.write };
        assert.deepEqual(after, before, `${p.name} ${mode} ${name} ${argv.join(' ')}: the process is as it was`);
        transcripts[mode].push({ argv: [name, ...argv], ...norm(r) });
      }
    }
    assert.deepEqual(transcripts.inproc, transcripts.spawned, `${p.name}: the two back ends give one transcript`);
    assert.ok(transcripts.inproc.some(c => c.status === 2 && c.stderr.startsWith('usage: auto-run')), 'the transcript has a usage call');
  }
});

test('a value a module assigns to process.env reads back as a string; a throwing module gives status 1 and the line', async t => {
  for (const p of PLUGINS) {
    const H = await import(pathToFileURL(join(ROOT, `tests/${p.name}/core/core-harness.mjs`)).href);
    const w = world(t, p);
    const mods = join(w.dir, 'mods');
    mkdirSync(mods);
    writeFileSync(join(mods, 'auto-run.mjs'), "export function main() { process.env.QA_X = 1; process.stdout.write(`${typeof process.env.QA_X} ${process.env.QA_X}\\n`); return 0; }\n");
    writeFileSync(join(mods, 'next-step.mjs'), "export function main() { throw new Error('boom'); }\n");
    for (const spawned of [false, true]) {
      await through(spawned, async () => {
        const env = { ...w.env, [`${p.P}_CORE_DIR_FOR_TEST`]: mods };
        const a = await H.runMain(p.name, 'auto-run', ['status'], { cwd: w.repo, env });
        assert.deepEqual({ stdout: a.stdout, status: a.status }, { stdout: 'string 1\n', status: 0 }, `${p.name} spawned=${spawned}`);
        assert.equal(process.env.QA_X, undefined, 'the assignment does not leak out of the call');
        const n = await H.runMain(p.name, 'next-step', ['--print', '--project'], { cwd: w.repo, env });
        assert.equal(n.status, 1);
        assert.equal(n.stderr, `next-step ${version(p)}: internal error: boom\n`);
        assert.equal(n.stdout, `next-step ${version(p)}: internal error: boom\n`);
      });
    }
  }
});

test('on Linux a twin case runs the shell live and fails when the shell or the recording disagrees', { skip: process.platform !== 'linux' && 'live twin cases run on Linux' }, t => {
  const dir = scratch(t);
  const copyTree = name => {
    const to = join(dir, name);
    mkdirSync(to);
    for (const top of ['plugins', 'tests', 'scripts']) assert.equal(spawnSync('cp', ['-a', join(ROOT, top), to], { timeout: 120000 }).status, 0);
    return to;
  };
  const run = tree => spawnSync(process.execPath, ['--test', 'tests/dagents/core/git.test.mjs'], { cwd: tree, env: cleanEnv({ HOME: dir }), encoding: 'utf8', timeout: 240000 });
  const clean = copyTree('clean');
  assert.equal(run(clean).status, 0, 'unchanged, the file passes');
  // The shell side changed, module and recording as they were.
  const shellSide = copyTree('shell');
  const lib = join(shellSide, 'plugins/dagents/scripts/lib/dagents-dir.sh');
  writeFileSync(lib, `${readFileSync(lib, 'utf8')}\ndagents_dir() { printf 'mutated\\n'; }\n`);
  const a = run(shellSide);
  assert.notEqual(a.status, 0, 'a shell that disagrees with its recording fails');
  assert.match(a.stdout + a.stderr, /shell differs from its recording|dagents_dir/);
  // The recording changed, shell and module as they were: both disagree with it.
  const recSide = copyTree('recording');
  const rec = join(recSide, 'tests/dagents/core/fixtures/recorded/git.linux.json');
  const data = JSON.parse(readFileSync(rec, 'utf8'));
  const key = Object.keys(data).find(k => k.startsWith('dagents_dir'));
  data[key] = { ...data[key], stdout: 'something else\n' };
  writeFileSync(rec, JSON.stringify(data, null, 2));
  const b = run(recSide);
  assert.notEqual(b.status, 0, 'a recording that disagrees with shell and module fails');
  assert.ok((b.stdout + b.stderr).includes(key), 'the failure names the case');
});

function poisonedWorld(t, p, debug) {
  const w = world(t, p);
  const poison = join(w.dir, 'poison.cjs');
  writeFileSync(poison, `const real = process.stdout.write.bind(process.stdout);\nprocess.stdout.write = function () { process.stdout.write = real; throw new Error('boom'); };\n`);
  return { w, env: { NODE_OPTIONS: `--require ${poison}`, ...(debug ? { [`${p.P}_DEBUG`]: '1' } : {}) } };
}

test('an internal error prints the versioned line, exits 1 and keeps the stack for the debug switch', t => {
  for (const p of PLUGINS) {
    const line = `auto-run ${version(p)}: internal error: boom`;
    const { w, env } = poisonedWorld(t, p, false);
    w.run('r-ie', 's-ie');
    w.beat('s-ie');
    const r = w.script('auto-run', ['--session', 's-ie', 'counters'], { env });
    assert.equal(r.status, 1);
    assert.equal(r.stderr, `${line}\n`, `${p.name}: only the line, no stack`);
    const dbg = poisonedWorld(t, p, true);
    dbg.w.run('r-ie', 's-ie');
    dbg.w.beat('s-ie');
    const d = dbg.w.script('auto-run', ['--session', 's-ie', 'counters'], { env: dbg.env });
    assert.equal(d.status, 1);
    const [first, ...rest] = d.stderr.split('\n');
    assert.equal(first, line, `${p.name}: the line comes first`);
    assert.match(rest.join('\n'), /Error: boom\n\s+at /, `${p.name}: the stack follows with ${p.P}_DEBUG=1`);
  }
});

test('next-step prints the internal error on both streams, target included', t => {
  for (const p of PLUGINS) {
    for (const args of [['--print', '--project'], ['--target', '--project']]) {
      for (const debug of [false, true]) {
        const { w, env } = poisonedWorld(t, p, debug);
        const r = w.script('next-step', args, { env: { ...env, CLAUDE_CODE_SESSION_ID: 's-ns' } });
        const line = `next-step ${version(p)}: internal error: boom`;
        assert.equal(r.status, 1, `${p.name} next-step ${args.join(' ')}`);
        assert.equal(r.stdout, `${line}\n`, 'stdout carries the line');
        assert.equal(r.stderr.split('\n')[0], line, 'stderr carries the line first');
        if (debug) assert.match(r.stderr, /Error: boom\n\s+at /); else assert.equal(r.stderr, `${line}\n`);
      }
    }
  }
});
