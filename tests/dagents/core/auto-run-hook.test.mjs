// The auto-run calls a hook makes in process (Contracts §Auto-run functions),
// checked against `bash scripts/auto-run` on the same fixtures.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const slash = (p) => p.replace(/\\/g, '/');
const PLUGIN = slash(fileURLToPath(new URL('../../../plugins/dagents', import.meta.url)));
const entry = `${PLUGIN}/scripts/lib/core/entry.mjs`;
const modules = slash(fileURLToPath(new URL('fixtures/modules', import.meta.url)));
const NOW = 1796000000;
const BASH = spawnSync('bash', ['-c', process.platform === 'win32' ? 'cygpath -m "$(command -v bash)"' : 'command -v bash'], { encoding: 'utf8' }).stdout.trim();

const top = slash(realpathSync.native(mkdtempSync(join(tmpdir(), 'auto-run-hook-'))));
after(() => rmSync(top, { recursive: true, force: true }));
const HOME = `${top}/home`;
mkdirSync(HOME);
process.env.HOME = HOME;
process.env.DAGENTS_NO_SETTINGS = '1';
process.env.DAGENTS_NOW = String(NOW);
for (const name of ['AR_SESSION', 'AR_RESOLVE', 'AR_NO_BUDGET_LINE', 'AR_RUN_FILE', 'AR_RUN_FILE_SESSION', 'CLAUDE_CODE_SESSION_ID']) delete process.env[name];

const { cdPrefix, pending, rulingAdd, stopRun, totalHolds } = await import(`../../../plugins/dagents/scripts/lib/core/auto-run.mjs`);
const { maybePending } = await import(`../../../plugins/dagents/scripts/lib/core/auto-run-quick.mjs`);
const { resetForTest } = await import(`../../../plugins/dagents/scripts/lib/core/reset.mjs`);
beforeEach(() => resetForTest());

const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'ignore' });
let repos = 0;
function repository() {
  const repo = `${top}/repo-${(repos += 1)}`;
  git('init', '-q', '-b', 'main', repo);
  git('-C', repo, 'commit', '-q', '--allow-empty', '-m', 'init');
  return repo;
}
const runFile = (repo, id) => `${repo}/.dagents/sdd/auto-run/${id}.json`;
// A run as tests/retire-shell-implementation.acceptance.test.mjs's w.run writes it.
function run(repo, id, session, extra = {}) {
  mkdirSync(`${repo}/.dagents/sdd/auto-run`, { recursive: true });
  const body = {
    active: true, session, runId: id, rebind: false, stopped: null, startedAt: '2026-12-04T10:00:00Z', spec: 'docs/dagents/specs/2026-12-06-widget-design.md',
    plan: null, register: null, base: 'main', phase: 'execute', regime: 'normal', pending: null, resumePrompt: null, launch: null, failures: 0,
    compactions: 0, resumes: 0, decisions: [], rulings: [], setupDue: false, stalls: 0, stalledAt: null, compactionsSinceTask: 0, progressMark: null,
    compactionsSinceProgress: 0, totals: {}, isolation: 'in-place', branch: null, branchBase: null, carried: null, startCheckout: null, workspace: repo,
    version: JSON.parse(readFileSync(`${PLUGIN}/.claude-plugin/plugin.json`, 'utf8')).version, root: PLUGIN, ...extra,
  };
  writeFileSync(runFile(repo, id), JSON.stringify(body, null, 2));
}
// On win32 a run-file write needs the MSYS pid of a bash that exec'd node
// (lock.mjs's owner record), so the write cases go through a fixture hook
// started as Contracts §Registration string starts one; elsewhere in process.
const AUTO_RUN = { pending, rulingAdd, stopRun, totalHolds };
function call(fn, options) {
  if (process.platform !== 'win32') return AUTO_RUN[fn](options);
  const result = spawnSync(BASH, ['-c', 'DAGENTS_WRAPPER_PID=$$ exec node "$0" hook auto-run-call', entry], {
    input: JSON.stringify({ fn, options }), encoding: 'utf8', timeout: 120000, env: { ...process.env, DAGENTS_CORE_DIR_FOR_TEST: modules },
  });
  assert.equal(result.stderr, '');
  assert.equal(result.status, 0);
  return JSON.parse(result.stdout);
}
const command = (repo, args) => spawnSync(BASH, [`${PLUGIN}/scripts/auto-run`, ...args], {
  cwd: repo, encoding: 'utf8', timeout: 120000,
  env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, TEMP: process.env.TEMP, TMP: process.env.TMP, HOME, DAGENTS_NO_SETTINGS: '1', DAGENTS_NOW: String(NOW) },
});

test('pending states', () => {
  const repo = repository();
  assert.equal(pending({ root: repo, session: 's-1' }), null);
  const unbound = command(repo, ['--session', 's-1', 'pending']);
  assert.deepEqual([unbound.status, unbound.stdout], [3, '']);
  run(repo, 'r-1', 's-1');
  assert.equal(pending({ root: repo, session: 's-1' }), 'none');
  assert.deepEqual([command(repo, ['--session', 's-1', 'pending']).stdout], ['none\n']);
  run(repo, 'r-1', 's-1', { pending: 'clear' });
  assert.equal(pending({ root: repo, session: 's-1' }), 'clear');
  assert.deepEqual([command(repo, ['--session', 's-1', 'pending']).stdout], ['clear\n']);
});

test('pending lookups', () => {
  const a = repository();
  const b = repository();
  run(b, 'r-2', 's-2', { pending: 'resume' });
  mkdirSync(`${HOME}/.claude/dagents/sessions/run`, { recursive: true });
  writeFileSync(`${HOME}/.claude/dagents/sessions/run/s-2.json`, JSON.stringify({ primary: b, nonce: 'n', at: NOW }));
  // dagents' auto-run reads only the working directory's repository: no
  // binding is followed, whatever resolveLocal says.
  assert.equal(pending({ root: a, session: 's-2', resolveLocal: false }), null);
  assert.equal(pending({ root: a, session: 's-2', resolveLocal: true }), null);
  assert.equal(pending({ root: b, session: 's-2' }), 'resume');
});

test('totalHolds', () => {
  const repo = repository();
  const log = `${repo}/.dagents/sdd/auto-run-log.tsv`;
  run(repo, 'r-3', 's-3');
  assert.equal(call('totalHolds', { root: repo, session: 's-3' }), true);
  assert.equal(JSON.parse(readFileSync(runFile(repo, 'r-3'), 'utf8')).totals.holds, 1);
  // dagents' total keeps no run log.
  assert.equal(existsSync(log), false);
  run(repo, 'r-3', 's-3', { active: false });
  const before = readFileSync(runFile(repo, 'r-3'));
  assert.equal(call('totalHolds', { root: repo, session: 's-3' }), false);
  assert.deepEqual(readFileSync(runFile(repo, 'r-3')), before);
  assert.equal(existsSync(log), false);
});

test('stopRun and rulingAdd', () => {
  const repo = repository();
  run(repo, 'r-4', 's-4');
  run(repo, 'r-5', 's-5');
  assert.equal(call('stopRun', { root: repo, session: 's-4', reason: 'r' }), true);
  assert.equal(command(repo, ['--session', 's-5', 'stop', '--reason', 'r']).status, 0);
  const state = (id) => {
    const v = JSON.parse(readFileSync(runFile(repo, id), 'utf8'));
    delete v.session;
    delete v.runId;
    return v;
  };
  assert.equal(state('r-4').stopped, 'r');
  assert.deepEqual(state('r-4'), state('r-5'));
  const refused = command(repo, ['--session', 's-other', 'ruling', 'add', 'x']);
  assert.equal(refused.status, 3);
  assert.deepEqual(call('rulingAdd', { root: repo, session: 's-other', text: 'x', noBudgetLine: true }), { ok: false, error: refused.stderr.replace(/\n+$/, '') });
  run(repo, 'r-6', 's-6');
  assert.deepEqual(call('rulingAdd', { root: repo, session: 's-6', text: 'y', noBudgetLine: true }), { ok: true, error: '' });
  assert.deepEqual(JSON.parse(readFileSync(runFile(repo, 'r-6'), 'utf8')).rulings, ['y']);
});

test('cdPrefix in native mode', () => {
  const repo = repository();
  const wt = `${top}/wt-${repos}`;
  git('-C', repo, 'worktree', 'add', '-q', '-b', 'feat', wt);
  run(repo, 'r-7', 's-7', { workspace: wt });
  mkdirSync(`${HOME}/.claude/dagents/sessions/by-id`, { recursive: true });
  writeFileSync(`${HOME}/.claude/dagents/sessions/by-id/s-7.json`, JSON.stringify({ cwd: repo }));
  const expected = command(repo, ['--session', 's-7', 'cd-prefix']);
  assert.equal(expected.status, 0);
  assert.match(expected.stdout, /^cd '.*' && $/);
  const log = `${top}/spawns.jsonl`;
  const env = { ...process.env, HOME, DAGENTS_CORE_DIR_FOR_TEST: modules, DAGENTS_SPAWN_LOG_FOR_TEST: log };
  const result = spawnSync(process.execPath, [entry, 'hook', 'cd-prefix', repo, 's-7'], { env, encoding: 'utf8', timeout: 60000 });
  assert.equal(result.stderr, '');
  assert.equal(result.status, 0);
  assert.equal(result.stdout, expected.stdout);
  const records = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(records.length >= 1);
  assert.deepEqual(records.filter((r) => r.file === undefined || basename(r.file).replace(/\.exe$/i, '') !== 'git'), []);
});

test('maybePending', () => {
  const primary = `${top}/quick`;
  mkdirSync(primary);
  const sdd = `${primary}/.dagents/sdd`;
  const binding = `${HOME}/.claude/dagents/sessions/run/s-q-1.json`;
  assert.equal(existsSync(binding), false);
  assert.equal(maybePending({ primary, session: 's.q.1' }), false);
  mkdirSync(`${sdd}/auto-run`, { recursive: true });
  assert.equal(maybePending({ primary, session: 's.q.1' }), true);
  rmSync(`${sdd}/auto-run`, { recursive: true });
  writeFileSync(`${sdd}/auto-run.json`, '{}');
  assert.equal(maybePending({ primary, session: 's.q.1' }), true);
  rmSync(`${sdd}/auto-run.json`);
  assert.equal(maybePending({ primary, session: 's.q.1' }), false);
  mkdirSync(`${HOME}/.claude/dagents/sessions/run`, { recursive: true });
  writeFileSync(binding, '{}');
  assert.equal(maybePending({ primary, session: 's.q.1' }), true);
  const source = readFileSync(`${PLUGIN}/scripts/lib/core/auto-run-quick.mjs`, 'utf8');
  const specifiers = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(specifiers.filter((s) => /(^|\/)(auto-run|session)\.mjs$/.test(s)), []);
});
