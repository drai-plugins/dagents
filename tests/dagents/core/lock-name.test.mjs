import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { LockFailed, lockBase, locked, replace } from '../../../plugins/dagents/scripts/lib/core/lock.mjs';
import { shellCall } from './core-harness.mjs';

const KINDS = {
  register: 'docs/dagents/registers/2026-01-01-x-auto.md',
  handoff: '.dagents/handoff/2026-01-01-x.md',
  'run-state': '.dagents/sdd/auto-run/s-1.json',
};
let root;
const saved = {};
// Git Bash's cygpath, for the win32 spellings of one path.
const spell = (flag, p) => execFileSync('bash', ['-c', 'cygpath "$1" "$2"', '_', flag, p], { encoding: 'utf8' }).trim();

function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { encoding: 'utf8' }).trim();
}

function repo(name, ...init) {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  git(dir, 'init', '-q', ...init);
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'one');
  return dir;
}

function place(top) {
  return Object.fromEntries(Object.entries(KINDS).map(([kind, rel]) => {
    const file = path.join(top, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${kind}\n`);
    return [kind, file];
  }));
}

function shellBase(file) {
  const result = shellCall('lock', 'dr_lock_base', [file]);
  assert.equal(result.status, 0, `${file}: ${result.stderr}`);
  return result.stdout.trim();
}

before(() => {
  for (const key of ['GIT_CEILING_DIRECTORIES', 'GIT_DIR', 'GIT_WORK_TREE']) saved[key] = process.env[key];
  delete process.env.GIT_DIR;
  delete process.env.GIT_WORK_TREE;
  // On win32 the scratch root sits under the MSYS /tmp mount, spelled in
  // its long form (.native: TEMP can be an 8.3 short name), so the /tmp
  // spelling row always applies.
  const base = process.platform === 'win32' ? fs.realpathSync.native(spell('-w', '/tmp')) : os.tmpdir();
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(base, 'core-lock-')));
  process.env.GIT_CEILING_DIRECTORIES = root;
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

test('same-path', t => {
  const sha1 = repo('sha1', '-b', 'main');
  const worktree = path.join(root, 'worktree');
  git(sha1, 'worktree', 'add', '-q', '-b', 'side', worktree);
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  const places = {
    'sha1 repository': place(sha1),
    'sha256 repository': place(repo('sha256', '--object-format=sha256')),
    'linked worktree': place(worktree),
    'second repository': place(repo('second')),
    'outside any repository': place(outside),
  };
  const links = {};
  try {
    for (const [kind, file] of Object.entries(places['sha1 repository'])) {
      links[kind] = path.join(outside, `link-${kind}`);
      fs.symlinkSync(file, links[kind]);
    }
    places['through a symbolic link'] = links;
  } catch (error) {
    // Windows grants symbolic links only with developer mode or as admin.
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    t.diagnostic('symbolic links not permitted: that row is not checked');
  }
  // The shell's rev-parse answers inside the git directory too.
  places['inside the git directory'] = { 'git-dir file': path.join(sha1, '.git', 'description') };

  for (const [where, files] of Object.entries(places)) {
    for (const [kind, file] of Object.entries(files)) {
      assert.equal(lockBase(file), shellBase(file), `${kind} ${where}`);
    }
  }
  const outsideBase = shellBase(places['outside any repository'].register);
  assert.ok(outsideBase.endsWith('/.2026-01-01-x-auto.md'), outsideBase);
  assert.match(shellBase(places['sha256 repository'].register), /\/dagents\/locks\/2026-01-01-x-auto\.md\.[0-9a-f]{12}$/);

  if (process.platform === 'win32') {
    // Task 1's Path spellings: the MSYS /tmp mount, git's C:/ form and
    // another letter case all name one directory to the shell.
    const tmpNative = spell('-m', fs.realpathSync.native(spell('-w', '/tmp')));
    for (const [kind, file] of Object.entries(places['sha1 repository'])) {
      const mixed = spell('-m', file);
      const unix = spell('-u', file);
      assert.ok(mixed.toLowerCase().startsWith(`${tmpNative.toLowerCase()}/`), `${mixed} is not under /tmp (${tmpNative})`);
      const rows = {
        'C:/ spelling': mixed,
        'other letter case': `${path.posix.dirname(unix).toUpperCase()}/${path.posix.basename(unix)}`,
        '/tmp mount': `/tmp${mixed.slice(tmpNative.length)}`,
      };
      for (const [row, spelled] of Object.entries(rows)) assert.equal(lockBase(spelled), shellBase(spelled), `${kind} ${row}`);
    }
  }
});

test('locks-dir', () => {
  const dir = repo('fresh');
  const common = path.join(dir, '.git');
  assert.ok(!fs.existsSync(path.join(common, 'dagents', 'locks')));
  lockBase(path.join(dir, 'f'));
  assert.ok(fs.statSync(path.join(common, 'dagents', 'locks')).isDirectory());
});

test('replace', t => {
  const dir = path.join(root, 'replace');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'f');
  replace(file, 'x\n');
  assert.equal(fs.readFileSync(file, 'utf8'), 'x\n');
  assert.deepEqual(fs.readdirSync(dir), ['f']);

  if (process.platform !== 'win32') {
    fs.chmodSync(file, 0o640);
    replace(file, 'y\n');
    assert.equal(fs.statSync(file).mode & 0o777, 0o640, 'keeps its mode');
    fs.symlinkSync(file, path.join(dir, 'link'));
    replace(path.join(dir, 'link'), 'z\n');
    assert.ok(fs.lstatSync(path.join(dir, 'link')).isSymbolicLink(), 'the link stays');
    assert.equal(fs.readFileSync(file, 'utf8'), 'z\n');
    fs.rmSync(path.join(dir, 'link'));
  }

  const before = fs.readFileSync(file, 'utf8');
  t.mock.method(fs, 'writeFileSync', () => {
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  });
  assert.throws(() => replace(file, 'lost\n'), /no space left/);
  t.mock.restoreAll();
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(dir), ['f']);
});

const noFlock = process.platform === 'win32' || spawnSync('flock', ['--version'], { stdio: 'ignore' }).status !== 0;
test('a lock whose parent directory is missing fails with its reason', { skip: noFlock && 'no flock on PATH' }, () => {
  const kept = process.env.DAGENTS_FLOCK;
  delete process.env.DAGENTS_FLOCK;
  try {
    const base = path.join(root, 'no-such-dir', 'x');
    let ran = false;
    assert.throws(() => locked(base, () => {
      ran = true;
    }), (error) => error instanceof LockFailed && error.message === `${base}.lockd: No such file or directory`);
    assert.equal(ran, false);
  } finally {
    if (kept !== undefined) process.env.DAGENTS_FLOCK = kept;
  }
});

test('flock: a lock file that cannot be opened fails the lock with its reason', { skip: noFlock && 'no flock on PATH' }, () => {
  const kept = process.env.DAGENTS_FLOCK;
  delete process.env.DAGENTS_FLOCK;
  try {
    const base = path.join(root, 'eisdir', 'x');
    fs.mkdirSync(`${base}.lock`, { recursive: true });
    let ran = false;
    assert.throws(() => locked(base, () => {
      ran = true;
    }), (error) => error instanceof LockFailed && error.message === `${base}.lock: Is a directory`);
    assert.equal(ran, false);
    assert.equal(fs.existsSync(`${base}.lockd`), false, 'the lock directory is released');
  } finally {
    if (kept !== undefined) process.env.DAGENTS_FLOCK = kept;
  }
});
