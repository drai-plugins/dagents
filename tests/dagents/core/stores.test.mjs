import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as plan from '../../../plugins/dagents/scripts/lib/core/plan.mjs';
import { resetForTest } from '../../../plugins/dagents/scripts/lib/core/reset.mjs';
import * as stores from '../../../plugins/dagents/scripts/lib/core/stores.mjs';

const entry = fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/core/entry.mjs', import.meta.url));
const modules = fileURLToPath(new URL('fixtures/modules', import.meta.url));
const slash = (p) => p.replace(/\\/g, '/');

// Three directories: a repository, a feature workspace (a linked worktree)
// and a subdirectory of the repository.
const root = slash(realpathSync.native(mkdtempSync(join(tmpdir(), 'stores-'))));
after(() => rmSync(root, { recursive: true, force: true }));
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' });
for (const name of ['local', 'primary']) {
  git('init', '-q', '-b', 'main', `${root}/${name}`);
  git('-C', `${root}/${name}`, 'commit', '-q', '--allow-empty', '-m', 'init');
}
git('-C', `${root}/primary`, 'worktree', 'add', '-q', '-b', 'feat', `${root}/feature`);
mkdirSync(`${root}/local/sub`);
mkdirSync(`${root}/home`);

function resolve(dir, options) {
  const saved = process.env.HOME;
  process.env.HOME = `${root}/home`;
  try {
    resetForTest();
    const roots = stores.dagentsStoresInit(dir, options);
    return { docsRoot: roots.docsRoot, ledgerRoot: roots.ledgerRoot };
  } finally {
    process.env.HOME = saved;
  }
}

test('re-export', () => {
  assert.equal(plan.dagentsStoresInit, stores.dagentsStoresInit);
  assert.equal(plan.ExitError, stores.ExitError);
});

// Each expectation is what `bash scripts/dagents-path docs|ledger` printed on
// the same fixture at 1b799959.
test('resolves fixtures', () => {
  assert.deepEqual(resolve(`${root}/local`, { native: true }), { docsRoot: `${root}/local/docs/dagents`, ledgerRoot: `${root}/local/.dagents/sdd` });
  assert.deepEqual(resolve(`${root}/feature`, { native: true }), { docsRoot: `${root}/feature/docs/dagents`, ledgerRoot: `${root}/feature/.dagents/sdd` });
  assert.deepEqual(resolve(`${root}/local/sub`, { native: true }), { docsRoot: `${root}/local/docs/dagents`, ledgerRoot: `${root}/local/.dagents/sdd` });
});

test('native mode starts only git', () => {
  const log = `${root}/spawns.jsonl`;
  const env = { ...process.env, HOME: `${root}/home`, DAGENTS_CORE_DIR_FOR_TEST: modules, DAGENTS_SPAWN_LOG_FOR_TEST: log };
  const result = spawnSync(process.execPath, [entry, 'hook', 'stores', `${root}/local/sub`], { env, encoding: 'utf8', timeout: 30000 });
  assert.equal(result.stderr, '');
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).docsRoot, `${root}/local/docs/dagents`);
  const records = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(records.length >= 1);
  assert.deepEqual(records.filter((r) => r.file === undefined || basename(r.file).replace(/\.exe$/i, '') !== 'git'), []);
});

test('the CLI form resolves a /c/… path', { skip: process.platform !== 'win32' }, () => {
  const posix = `${root}/local`.replace(/^([A-Za-z]):/, (m, drive) => `/${drive.toLowerCase()}`);
  assert.equal(resolve(posix).docsRoot, `${root}/local/docs/dagents`);
});
