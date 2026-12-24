import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const entry = fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/core/entry.mjs', import.meta.url));
const fixtures = fileURLToPath(new URL('fixtures', import.meta.url));
const plugin = fileURLToPath(new URL('../../../plugins/dagents', import.meta.url));
const pluginVersion = JSON.parse(readFileSync(join(plugin, '.claude-plugin/plugin.json'), 'utf8')).version;
const modules = fileURLToPath(new URL('fixtures/modules', import.meta.url));
const LAUNCH = fileURLToPath(new URL('fixtures/node-launch.sh', import.meta.url)).replace(/\\/g, '/');
// Git Bash reads C:/x as a path, C:\x not always.
const slash = p => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);

function run(args, env = {}) {
  const base = { ...process.env };
  for (const key of ['DAGENTS_NODE_VERSION_FOR_TEST', 'DAGENTS_CORE_DIR_FOR_TEST', 'DAGENTS_DEBUG', 'DAGENTS_SPAWN_LOG_FOR_TEST']) delete base[key];
  const result = spawnSync(process.execPath, [entry, ...args], { env: { ...base, ...env }, encoding: 'utf8', timeout: 15000 });
  assert.ifError(result.error);
  return result;
}

test('floor', () => {
  const old = run(['x'], { DAGENTS_NODE_VERSION_FOR_TEST: '20.11.0' });
  assert.equal(old.stderr, 'x: node 22 or newer is required (found 20.11.0)\n');
  assert.equal(old.stdout, '');
  assert.equal(old.status, 2);
  const nextStep = run(['next-step'], { DAGENTS_NODE_VERSION_FOR_TEST: '20.11.0' });
  assert.equal(nextStep.stdout, 'next-step: node 22 or newer is required (found 20.11.0)\n');
  assert.equal(nextStep.stderr, nextStep.stdout);
  assert.equal(nextStep.status, 2);
});

test('internal-error', () => {
  const result = run(['throws', 'a'], { DAGENTS_CORE_DIR_FOR_TEST: fixtures });
  assert.equal(result.stderr, `throws ${pluginVersion}: internal error: boom\n`);
  assert.equal(result.stdout, '');
  assert.equal(result.status, 1);
});

test('exit-code', () => {
  const result = run(['five'], { DAGENTS_CORE_DIR_FOR_TEST: fixtures });
  assert.equal(result.stderr, '');
  assert.equal(result.status, 5);
});

test('old-syntax', () => {
  for (const file of [entry, join(dirname(entry), 'run.mjs'), join(dirname(entry), 'reset.mjs')]) {
    const source = readFileSync(file, 'utf8');
    assert.ok(!source.includes('?.'), `${file}: optional chaining`);
    assert.ok(!source.includes('??'), `${file}: nullish coalescing`);
    assert.ok(!/\bawait\b/.test(source), `${file}: await`);
  }
});

test('an internal error names the version', () => {
  const autoRun = run(['auto-run', 'status'], { DAGENTS_CORE_DIR_FOR_TEST: modules });
  assert.equal(autoRun.stderr, `auto-run ${pluginVersion}: internal error: boom\n`);
  assert.equal(autoRun.stdout, '');
  assert.equal(autoRun.status, 1);
  const nextStep = run(['next-step', '--print'], { DAGENTS_CORE_DIR_FOR_TEST: modules });
  assert.equal(nextStep.stderr, `next-step ${pluginVersion}: internal error: boom\n`);
  assert.equal(nextStep.stdout, nextStep.stderr);
  assert.equal(nextStep.status, 1);
});

test('DAGENTS_DEBUG prints the stack', () => {
  const result = run(['auto-run', 'status'], { DAGENTS_CORE_DIR_FOR_TEST: modules, DAGENTS_DEBUG: '1' });
  const [line, ...stack] = result.stderr.split('\n');
  assert.equal(line, `auto-run ${pluginVersion}: internal error: boom`);
  assert.equal(stack[0], 'Error: boom');
  assert.match(stack[1], /^ {4}at .*auto-run\.mjs/);
  assert.equal(result.stdout, '');
  assert.equal(result.status, 1);
});

// A core directory whose auto-run.mjs imports FILE from SOURCE, every other
// module being the real one, and a repository holding run-x; run() calls
// auto-run there as session s-1.
function fakeCore(file, source, { plan = null } = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'entry-internal-error-')));
  const core = join(plugin, 'scripts/lib/core');
  const url = pathToFileURL(core).href;
  const fake = join(root, 'fake-core');
  mkdirSync(fake);
  writeFileSync(join(fake, file), source(url));
  writeFileSync(join(fake, 'auto-run.mjs'), readFileSync(join(core, 'auto-run.mjs'), 'utf8')
    .replace(/'\.\/([a-z-]+\.mjs)'/g, (match, name) => (name === file ? match : `'${url}/${name}'`))
    .replace(/'\.\.\/([a-z-]+\.mjs)'/g, `'${url}/../$1'`));
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'init');
  const runs = join(repo, '.dagents/sdd/auto-run');
  mkdirSync(runs, { recursive: true });
  writeFileSync(join(runs, 'run-x.json'), `${JSON.stringify({
    runId: 'run-x', active: true, session: 's-1', rebind: false, stopped: null, startedAt: '2023-11-14T22:00:00Z',
    spec: 'docs/dagents/specs/2026-10-13-widget-design.md', plan, register: null, base: 'main', phase: 'execute',
    regime: 'normal', pending: null, decisions: [], rulings: [], setupDue: false, isolation: 'in-place', branch: null,
    workspace: slash(repo), version: pluginVersion, root: slash(plugin),
  }, null, 2)}\n`);
  const base = { ...process.env };
  for (const key of ['DAGENTS_NODE_VERSION_FOR_TEST', 'DAGENTS_DEBUG', 'DAGENTS_FAIL_AT', 'DAGENTS_PAUSE_AT',
    'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CONFIG_DIR', 'AR_SESSION', 'AR_RUN_FILE', 'AR_RUN_FILE_SESSION', 'AR_RESOLVE']) delete base[key];
  return {
    root,
    repo,
    // Through the launcher, as the wrapper starts node: a lock on win32 needs its pid.
    run(args, env = {}) {
      const result = spawnSync('bash', [LAUNCH, slash(entry), 'auto-run', '--session', 's-1', ...args], {
        cwd: repo, encoding: 'utf8', timeout: 60000,
        env: { ...base, HOME: slash(home), DAGENTS_NO_SETTINGS: '1', DAGENTS_NOW: '1700000000', AR_NO_BUDGET_LINE: '1', DAGENTS_CORE_DIR_FOR_TEST: slash(fake), ...env },
      });
      assert.ifError(result.error);
      return result;
    },
  };
}

// next-step's in-process target() run in a directory that is not there, so the
// real target() meets a throw.
test('a handoff step names the internal error of the in-process next-step', () => {
  const w = fakeCore('next-step.mjs', (url) => `import { target as real } from '${url}/next-step.mjs';
export * from '${url}/next-step.mjs';
export function target(plan, dir) {
  const r = real(plan, dir + '/gone');
  process.stderr.write('target stdout: ' + r.stdout);
  return r;
}
`, { plan: 'docs/dagents/plans/2026-10-13-widget.md' });
  try {
    const line = `next-step ${pluginVersion}: internal error: `;
    const plain = w.run(['switch']);
    const [echoed, warned, ...rest] = plain.stderr.split('\n').filter(Boolean);
    assert.ok(echoed.startsWith(`target stdout: ${line}`), echoed);
    assert.ok(warned.includes(`run scripts/next-step first (${line}`), warned);
    assert.deepEqual(rest, []);
    assert.equal(plain.status, 1);
    const debug = w.run(['switch'], { DAGENTS_DEBUG: '1' });
    assert.ok(debug.stderr.includes(`run scripts/next-step first (${line}`), debug.stderr);
    assert.match(debug.stderr, /\n {4}at .*next-step\.mjs/);
    assert.doesNotMatch(plain.stderr, /\n {4}at /);
    assert.equal(debug.status, 1);
  } finally {
    rmSync(w.root, { recursive: true, force: true });
  }
});

function runInput(args, input, env = {}) {
  const base = { ...process.env };
  for (const key of ['DAGENTS_NODE_VERSION_FOR_TEST', 'DAGENTS_CORE_DIR_FOR_TEST', 'DAGENTS_DEBUG', 'DAGENTS_SPAWN_LOG_FOR_TEST']) delete base[key];
  // The spawn-log hook starts fourteen children, which a loaded Windows box
  // can take well over 15 s to start.
  const result = spawnSync(process.execPath, [entry, ...args], { input, env: { ...base, ...env }, encoding: 'utf8', timeout: 120000 });
  assert.ifError(result.error);
  return result;
}

test('hook dispatches to hooks/<name>.mjs', () => {
  const result = runInput(['hook', 'echo'], '{"a":1}', { DAGENTS_CORE_DIR_FOR_TEST: modules });
  assert.equal(result.stdout, '{"a":1}');
  assert.equal(result.stderr, '');
  assert.equal(result.status, 3);
});

test('hook below the floor is silent', () => {
  const result = run(['hook', 'stop'], { DAGENTS_NODE_VERSION_FOR_TEST: '20.0.0' });
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '');
  assert.equal(result.status, 0);
});

test('hook internal error names the hook', () => {
  const result = run(['hook', 'throws'], { DAGENTS_CORE_DIR_FOR_TEST: modules });
  assert.equal(result.stderr, `dagents hook throws ${pluginVersion}: internal error: boom\n`);
  assert.equal(result.stdout, '');
  assert.equal(result.status, 1);
});

test('unknown hook', () => {
  for (const name of ['nope', '../five', 'Echo']) {
    const result = run(['hook', name], { DAGENTS_CORE_DIR_FOR_TEST: modules });
    assert.equal(result.stderr, `dagents hook: unknown hook ${name}\n`);
    assert.equal(result.stdout, '');
    assert.equal(result.status, 1);
  }
});

test('spawn log records every API', () => {
  const dir = mkdtempSync(join(tmpdir(), 'entry-spawn-log-'));
  try {
    const log = join(dir, 'spawns.jsonl');
    const result = runInput(['hook', 'spawns'], '', { DAGENTS_CORE_DIR_FOR_TEST: modules, DAGENTS_SPAWN_LOG_FOR_TEST: log });
    assert.equal(result.stderr, '');
    assert.equal(result.status, 0);
    const lines = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    const records = lines.map((line) => JSON.parse(line));
    const program = (file) => basename(file).replace(/\.exe$/i, '');
    const once = [
      ['spawn', 'git'],
      ['spawnSync', 'node'],
      ['execFile', 'git'],
      ['execFileSync', 'git'],
      ['exec', 'git --version'],
      ['execSync', 'git --version'],
      ['fork', 'noop.mjs'],
    ];
    assert.deepEqual(records.map((r) => [r.api, r.command === undefined ? program(r.file) : r.command]), [...once, ...once]);
    assert.deepEqual(records[0].args, ['--version']);
    assert.deepEqual(records[1].args, ['-e', '0', 'a\nb']);
    assert.equal(lines.length, 14);
    assert.equal(runInput(['hook', 'spawns'], '', { DAGENTS_CORE_DIR_FOR_TEST: modules }).status, 0);
    assert.deepEqual(readdirSync(dir), ['spawns.jsonl']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
