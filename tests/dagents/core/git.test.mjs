import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { facts } from '../../../plugins/dagents/scripts/lib/core/git.mjs';
import { canonical, caseEnv, REPO_ROOT, shellCall, twins } from './core-harness.mjs';

const T = twins(import.meta.url, [fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/dagents-dir.sh', import.meta.url))]);

let root, primary, worktree, outside;
// Git for Windows prints C:/x; path.join gives C:\x.
const same = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : p;
const saved = {};

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
}

function repo(name, ...init) {
  const dir = path.join(root, name);
  mkdirSync(dir);
  git(dir, 'init', '-q', ...init);
  return dir;
}

before(() => {
  for (const key of ['GIT_CEILING_DIRECTORIES', 'GIT_DIR', 'GIT_WORK_TREE', 'PATH']) saved[key] = process.env[key];
  delete process.env.GIT_DIR;
  delete process.env.GIT_WORK_TREE;
  // .native: a Windows TEMP can be an 8.3 short name, which git expands.
  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'core-git-')));
  // A scratch directory under a checkout must not be read as inside it.
  process.env.GIT_CEILING_DIRECTORIES = root;
  primary = repo('primary', '-b', 'main');
  git(primary, 'commit', '-q', '--allow-empty', '-m', 'one');
  worktree = path.join(root, 'worktree');
  git(primary, 'worktree', 'add', '-q', '-b', 'side', worktree);
  outside = path.join(root, 'outside');
  mkdirSync(outside);
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

test('facts', () => {
  const linked = facts(worktree);
  assert.equal(same(linked.top), same(worktree));
  assert.equal(same(linked.commonDir), same(path.join(primary, '.git')));
  assert.equal(same(linked.gitDir), same(path.join(primary, '.git', 'worktrees', 'worktree')));
  assert.equal(linked.branch, 'side');
  assert.equal(linked.detachedHead, null);
  assert.equal(linked.objectFormat, 'sha1');

  assert.equal(facts(repo('sha256', '--object-format=sha256')).objectFormat, 'sha256');

  const fresh = facts(repo('fresh', '-b', 'trunk'));
  assert.equal(fresh.branch, 'trunk');
  assert.equal(fresh.detachedHead, null);

  const detached = repo('detached', '-b', 'main');
  git(detached, 'commit', '-q', '--allow-empty', '-m', 'one');
  git(detached, 'checkout', '-q', '--detach');
  const id = git(detached, 'rev-parse', 'HEAD');
  assert.equal(facts(detached).branch, null);
  assert.equal(facts(detached).detachedHead, id);

  assert.equal(facts(outside), null);

  const nested = repo('nested', '-b', 'main');
  const inner = path.join(nested, 'a', 'b');
  mkdirSync(inner, { recursive: true });
  const below = facts(inner);
  assert.equal(below.prefix, 'a/b/');
  assert.equal(same(below.top), same(nested));
  const { prefix, ...shared } = facts(below.top);
  assert.equal(prefix, '');
  const { prefix: _, ...belowShared } = below;
  assert.deepEqual(shared, belowShared);
});

// Node on win32 runs no extensionless script from PATH, so the stub is POSIX only.
test('one-call', { skip: process.platform === 'win32' }, () => {
  const stub = path.join(root, 'stub');
  const log = path.join(root, 'git-calls');
  mkdirSync(stub);
  const real = execFileSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(path.join(stub, 'git'), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`);
  chmodSync(path.join(stub, 'git'), 0o755);
  const dir = repo('counted');
  const seeded = repo('seeded');
  mkdirSync(path.join(seeded, 'sub'));
  process.env.PATH = `${stub}${path.delimiter}${saved.PATH}`;
  try {
    facts(dir);
    facts(dir);
    // A directory's call also answers for its work tree's top.
    facts(facts(path.join(seeded, 'sub')).top);
  } finally {
    process.env.PATH = saved.PATH;
  }
  const calls = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(calls.length, 2, calls.join('\n'));
  assert.match(calls[0], / rev-parse /);
});

test('roots-diff', () => {
  const live = T.shell;
  const ctx = { tmp: root, root: REPO_ROOT };
  // ID's shell side, from CALL when this run needs it, against what git says.
  const check = (id, fn, node, call) => {
    const shell = live ? call() : undefined;
    T.check({ id, fn, node: canonical(node, ctx), shell: shell && canonical(shell, ctx) });
  };
  const line = (r) => ({ stdout: r.stdout.replace(/\n$/, ''), status: r.status });
  for (const [name, dir] of [['primary', primary], ['worktree', worktree]]) {
    const known = facts(dir);
    check(`plan_primary_root ${name}`, 'plan_primary_root', { stdout: path.dirname(known.commonDir), status: 0 },
      () => line(shellCall('dagents-dir', 'plan_primary_root', [dir], { env: caseEnv() })));
    check(`dagents_dir state ${name}`, 'dagents_dir', { stdout: `${known.top}/.dagents` },
      () => ({ stdout: line(shellCall('dagents-dir', 'dagents_dir', ['state', known.top], { env: caseEnv() })).stdout }));
  }
  assert.equal(facts(outside), null);
  check('plan_primary_root outside', 'plan_primary_root', { status: 1 }, () => ({ status: shellCall('dagents-dir', 'plan_primary_root', [outside], { env: caseEnv() }).status }));
});
