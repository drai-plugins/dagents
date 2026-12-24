// ui-proof's check under a deadline: git that runs past it ends the check
// with status 2 and timedOut, and a call made after it starts no git at all.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { check } from '../../../plugins/dagents/scripts/lib/core/ui-proof.mjs';

const PLUGIN = 'dagents';
const entry = fileURLToPath(new URL(`../../../plugins/${PLUGIN}/scripts/lib/core/entry.mjs`, import.meta.url));
const modules = fileURLToPath(new URL('fixtures/modules', import.meta.url));
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ui-proof-'))).replace(/\\/g, '/');
after(() => rmSync(root, { recursive: true, force: true }));
const HOME = `${root}/home`;
mkdirSync(HOME);
process.env.HOME = HOME;

const repo = `${root}/repo`;
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', repo, ...args], { stdio: 'ignore' });
execFileSync('git', ['init', '-q', repo]);
mkdirSync(`${repo}/src`);
writeFileSync(`${repo}/src/App.tsx`, 'export const App = () => null;\n');
git('add', '.');
git('commit', '-q', '-m', 'base');
writeFileSync(`${repo}/src/App.tsx`, 'export const App = () => 1;\n');

// A git on PATH that runs DIFF in place of `git diff` and the real git for
// everything else. win32's PATH search finds only git.exe and git.com, never
// this extensionless shim.
function withGit(diff, fn) {
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const dir = `${root}/shim-${Math.random().toString(36).slice(2)}`;
  mkdirSync(dir);
  writeFileSync(`${dir}/git`, `#!/bin/sh\ncase " $* " in *" diff "*) ${diff} ;; esac\nexec "${real}" "$@"\n`);
  chmodSync(`${dir}/git`, 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${dir}:${saved}`;
  try {
    return fn();
  } finally {
    process.env.PATH = saved;
  }
}

test('check honours its deadline', { skip: process.platform === 'win32' }, () => {
  const started = Date.now();
  const late = withGit('exec sleep 5', () => check({ root: repo, base: 'HEAD', active: true, native: true, deadline: Date.now() + 50 }));
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  assert.equal(late.status, 2);
  assert.equal(late.timedOut, true);
  assert.match(late.out, /^ui-proof: FAIL deadline: the check ran past its deadline while /m);

  const failing = withGit('exit 1', () => check({ root: repo, base: 'HEAD', active: true, native: true, deadline: Date.now() + 30000 }));
  assert.equal(failing.timedOut, false);
  assert.equal(failing.status, 1);
  assert.equal(failing.out, 'ui-proof: FAIL scope: cannot list the UI files changed since HEAD');
});

test('changed honours the remaining time', () => {
  const log = `${root}/spawns.jsonl`;
  const env = { ...process.env, HOME, DAGENTS_CORE_DIR_FOR_TEST: modules, DAGENTS_SPAWN_LOG_FOR_TEST: log };
  const result = spawnSync(process.execPath, [entry, 'hook', 'ui-changed', repo, 'HEAD'], { env, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.stderr, '');
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { timedOut: true });
  assert.equal(existsSync(log) ? readFileSync(log, 'utf8') : '', '');
});
