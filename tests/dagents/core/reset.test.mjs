// resetForTest() returns every module-level cache of the core modules to its
// first value, so a main() run in process sees what a fresh process would.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CORE = fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/core/', import.meta.url));
// The plugin root as session.mjs spells it.
const ROOT = fileURLToPath(new URL('../../../plugins/dagents/', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '');
const win32 = process.platform === 'win32';
const load = (name) => import(pathToFileURL(path.join(CORE, `${name}.mjs`)).href);
// Top-level names no reset clears: a Set nothing adds to, and the list of
// resets itself.
const CONSTANT = ['RENAME_BUSY', 'resets'];

function restoreEnv(saved) {
  for (const key of Object.keys(process.env)) if (!Object.hasOwn(saved, key)) delete process.env[key];
  Object.assign(process.env, saved);
}

test('resetForTest clears every listed cache', async (t) => {
  const { resetForTest } = await load('reset');
  const [git, paths, plan, session] = await Promise.all(['git', 'paths', 'plan', 'session'].map(load));
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'reset-')));
  const cwd = process.cwd();
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE']) delete process.env[key];
  t.after(() => {
    process.chdir(cwd);
    restoreEnv(env);
    resetForTest();
    rmSync(root, { recursive: true, force: true });
  });
  const repo = path.join(root, 'repo');
  mkdirSync(repo);
  const gitIn = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: 30000 });
  gitIn('init', '-q');

  await t.test('git.mjs cache: facts sees the branch switched since', () => {
    gitIn('symbolic-ref', 'HEAD', 'refs/heads/one');
    assert.equal(git.facts(repo).branch, 'one');
    gitIn('symbolic-ref', 'HEAD', 'refs/heads/two');
    assert.equal(git.facts(repo).branch, 'one');
    resetForTest();
    assert.equal(git.facts(repo).branch, 'two');
  });

  await t.test('paths.mjs msys and logical: a relative directory follows the working directory', () => {
    for (const dir of ['a/sub', 'b/sub']) mkdirSync(path.join(root, dir), { recursive: true });
    for (const fn of [paths.msysDir, paths.msysPwd]) {
      process.chdir(path.join(root, 'a'));
      const first = fn('sub');
      assert.match(first, /\/a\/sub$/);
      process.chdir(path.join(root, 'b'));
      assert.equal(fn('sub'), first);
      resetForTest();
      assert.match(fn('sub'), /\/b\/sub$/);
    }
    process.chdir(cwd);
  });

  await t.test('session.mjs rootSpelled: the plugin root is spelled anew', () => {
    resetForTest();
    process.env.DAGENTS_ROOT_SPELLED = `/spelled/one\n${ROOT}`;
    assert.equal(session.arPluginRoot(), '/spelled/one');
    process.env.DAGENTS_ROOT_SPELLED = `/spelled/two\n${ROOT}`;
    assert.equal(session.arPluginRoot(), '/spelled/one');
    resetForTest();
    assert.equal(session.arPluginRoot(), '/spelled/two');
  });

  await t.test('plan.mjs current: the roots a stores-init left are gone', () => {
    process.env.HOME = root;
    assert.notEqual(plan.dagentsStoresInit(repo).key, '');
    assert.notEqual(plan.dagentsRoots().key, '');
    resetForTest();
    assert.equal(plan.dagentsRoots().key, '');
  });

  await t.test('paths.mjs commands: a stand-in put on PATH since is found', { skip: !win32 && 'the PATH search is cached on win32 only' }, () => {
    const bin = path.join(root, 'bin');
    mkdirSync(bin);
    // process.env, not the copy: a copy keeps the key's own case, Path under pwsh.
    process.env.PATH = `${bin};${process.env.PATH}`;
    const name = 'reset-stand-in';
    const found = () => paths.spawnFound(name, [], { encoding: 'utf8', timeout: 30000 });
    assert.equal(found().error?.code, 'ENOENT');
    writeFileSync(path.join(bin, name), '#!/usr/bin/env bash\necho found\n');
    assert.equal(found().error?.code, 'ENOENT');
    resetForTest();
    assert.equal(found().stdout.trim(), 'found');
  });

  // The rest hold what cannot change within one process on the platform the
  // test runs on (cygpath's spelling, the lock owner, the host name, the
  // plugin version), or what main() restores after each call (auto-run's
  // command): each must be cleared by a reset its module registers.
  await t.test('every module-level cache is cleared by a reset its module registers', () => {
    let seen = 0;
    for (const file of readdirSync(CORE).filter((name) => name.endsWith('.mjs')).sort()) {
      const text = readFileSync(path.join(CORE, file), 'utf8');
      const names = [...text.matchAll(/^(?:(?:let|var) (\w+)|const (\w+) = (?:new (?:Weak)?(?:Map|Set)\(|\{\}|\[\]|Object\.create\(null\)))/gm)].map((m) => m[1] || m[2]).filter((name) => !CONSTANT.includes(name));
      const resets = [...text.matchAll(/^registerReset\((.*)\);$/gm)].map((m) => m[1]).join('\n');
      for (const name of names) {
        assert.match(resets, new RegExp(`\\b${name}(\\.clear\\(\\)| = )`), `${file}: ${name} is not reset`);
        seen++;
      }
    }
    assert.ok(seen >= 13, `only ${seen} caches found`);
  });
});

test('no module reads env or argv at import', () => {
  const modules = readdirSync(CORE).filter((name) => name.endsWith('.mjs') && name !== 'entry.mjs').sort().map((name) => path.join(CORE, name));
  // Every core module is imported after the proxies are in place: a static
  // import would run first.
  const script = `
    import { pathToFileURL } from 'node:url';
    const modules = JSON.parse(process.argv[1]);
    const reads = new Set();
    let importing = '';
    const note = (what) => reads.add(importing + ': ' + what);
    // Node's own reads: its NODE_* keys, and the one its module loader makes
    // on every import.
    const own = (key) => typeof key !== 'string' || /^NODE_/.test(key) || key === 'WATCH_REPORT_DEPENDENCIES';
    const env = process.env;
    process.env = new Proxy(env, {
      get: (target, key) => { if (!own(key)) note('env.' + key); return Reflect.get(target, key); },
      has: (target, key) => { if (!own(key)) note('env.' + key); return Reflect.has(target, key); },
      ownKeys: (target) => { note('the keys of env'); return Reflect.ownKeys(target); },
    });
    const argv = process.argv;
    // The run-as-a-script guard of the lib/*.mjs CLIs core modules import
    // compares argv[1] with its own file once; an in-process run's argv[1] is
    // entry.mjs, which is none of theirs.
    const guard = (key) => key === '1' && (new Error().stack.split('\\n')[3] || '').trim().startsWith('at isMain (');
    process.argv = new Proxy(argv, { get: (target, key) => { if (!guard(key)) note('argv[' + String(key) + ']'); return Reflect.get(target, key); } });
    for (const file of modules) {
      importing = file.replace(/^.*[\\\\/]/, '');
      await import(pathToFileURL(file).href);
    }
    process.stdout.write([...reads].join('\\n'));
    process.exitCode = reads.size ? 1 : 0;
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(modules)], { encoding: 'utf8', timeout: 60000 });
  assert.equal(result.error, undefined);
  assert.equal(result.stderr, '');
  assert.deepEqual({ status: result.status, reads: result.stdout }, { status: 0, reads: '' });
});
