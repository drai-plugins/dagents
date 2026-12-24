// scripts/suites.mjs: which suites it finds, how it shares them out, and that a red or endless one is told and ended.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';
import { SUITES, guardIsolation, jobsOf, shardOf } from '../scripts/suites.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const base = mkdtempSync(join(tmpdir(), 'suites-test-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
let count = 0;
/** A repository of `files`, whose own table of suites is `table`. */
function world(files, table = '') {
  const repo = join(base, `w${count += 1}`);
  for (const dir of ['scripts', 'tests/dagents/fixtures', 'tests/dagents/cockpit']) mkdirSync(join(repo, dir), { recursive: true });
  copyFileSync(join(ROOT, 'scripts/suites.mjs'), join(repo, 'scripts/suites.mjs'));
  const text = readFileSync(join(repo, 'scripts/suites.mjs'), 'utf8').replace(/(export const SUITES = \{\n)[\s\S]*?\n(\};)/, (all, start, end) => `${start}${table}\n${end}`);
  writeFileSync(join(repo, 'scripts/suites.mjs'), text);
  for (const [path, words] of Object.entries(files)) writeFileSync(join(repo, 'tests', path), words);
  const runWith = (env, ...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/suites.mjs', ...args], { cwd: repo, encoding: 'utf8', timeout: 60_000, env: { ...process.env, CODEX_THREAD_ID: 'mine', ...env } });
    return { status, out: stdout, said: stderr };
  };
  return { repo, runWith, run: (...args) => runWith({}, ...args) };
}

test('every suite of the folder is a job, one with parts several, and neither a sample nor a cockpit test is', () => {
  const { repo } = world({ 'a.test.mjs': '', 'dagents/b.test.sh': '', 'dagents/c.acceptance.sh': '', 'dagents/d.sh': '', 'dagents/fixtures/e.test.sh': '', 'dagents/cockpit/f.test.ts': '' });
  const jobs = jobsOf(repo, { 'b.test.sh': { parts: { 'x y': 5, z: 7 }, limit: 20 } });
  assert.deepEqual(jobs.map(({ path, args, seconds, limit }) => [path, args.join('+'), seconds, limit]), [
    ['tests/a.test.mjs', '', 10, 600], ['tests/dagents/b.test.sh', 'x+y', 5, 20], ['tests/dagents/b.test.sh', 'z', 7, 20], ['tests/dagents/c.acceptance.sh', '', 10, 600],
  ]);
  assert.throws(() => jobsOf(repo, { 'gone.test.sh': {} }), /names what is not there: gone\.test\.sh/);
});

test('the shards hold each job once, in about the same length', () => {
  const jobs = jobsOf(ROOT);
  for (const n of [4, 8]) {
    const shards = Array.from({ length: n }, (_, k) => shardOf(jobs, k + 1, n));
    assert.deepEqual(shards.flat().map(one => jobs.indexOf(one)).sort((a, b) => a - b), jobs.map((_, index) => index));
    const lengths = shards.map(shard => shard.reduce((sum, { seconds }) => sum + seconds, 0));
    assert.ok(Math.max(...lengths) - Math.min(...lengths) < Math.max(...jobs.map(({ seconds }) => seconds)), lengths.join());
  }
});

test('a part that the table names is one the suite knows', () => {
  for (const [name, { parts }] of Object.entries(SUITES)) {
    if (parts === undefined) continue;
    const text = readFileSync(join(ROOT, 'tests/dagents', name), 'utf8');
    for (const part of Object.keys(parts).flatMap(one => one.split(' '))) assert.match(text, new RegExp(`\\b${part}\\b`), `${name}: ${part}`);
  }
});

test('a red suite is told with its words, an endless one ended at its limit, and the good ones named', () => {
  const w = world({
    'good.test.mjs': '', 'dagents/red.test.sh': 'echo why it broke; exit 3\n',
    'dagents/endless.test.sh': 'sleep 20\n',
    // What a session or the settings of whoever runs it would say does not reach a suite.
    'dagents/alone.test.sh': '[ -z "${CODEX_THREAD_ID-}" ] && [ -d "$WORKFLOW_GUARD_CLAUDE_DIR" ] && [ -z "$(ls -A "$WORKFLOW_GUARD_CLAUDE_DIR")" ]\n',
  }, "  'endless.test.sh': { limit: 1 },");
  const { status, out } = w.run();
  assert.equal(status, 1, out);
  for (const words of [/^ok tests\/good\.test\.mjs, \d+ s$/m, /^ok tests\/dagents\/alone\.test\.sh/m, /^why it broke$/m, /^FAILED tests\/dagents\/red\.test\.sh, \d+ s$/m,
    /^FAILED tests\/dagents\/endless\.test\.sh, [1-9] s: ended at its limit of [12] s$/m, /^suites: 4 ran, 2 failed: tests\/dagents\/endless\.test\.sh, tests\/dagents\/red\.test\.sh$/m]) assert.match(out, words);
  assert.equal(w.run('good', 'alone').status, 0);
});

test('what stands in for one system runs on that one alone', () => {
  const jobs = jobsOf(ROOT);
  const onOf = name => jobs.filter(({ path }) => path.endsWith(`/${name}`)).map(({ on }) => on);
  // The first is a Mac to look at only where bash itself says so; the other traces with strace.
  assert.deepEqual([onOf('macos-portability.acceptance.test.sh'), onOf('node-processes.test.sh')], [['darwin'], ['linux']]);
});

test('called wrongly it runs nothing', () => {
  const w = world({ 'good.test.mjs': '' });
  for (const args of [['nothing-like-it'], ['--shard', '3/2'], ['--shard', '1'], ['--jobs', '0'], ['--none']]) assert.deepEqual([w.run(...args).status, w.run(...args).out], [2, ''], args.join(' '));
  assert.equal(w.run('--list').out, 'tests/good.test.mjs\n');
});

test('the workflow guard gets an empty folder in place of anybody\'s settings, unless a suite gives its own', () => {
  assert.deepEqual(guardIsolation({ CODEX_SESSION_ID: 'x', A: '1' }, 'E'), { WORKFLOW_GUARD_CLAUDE_DIR: 'E', WORKFLOW_GUARD_MANAGED_DIR: 'E', WORKFLOW_GUARD_PROJECT_DIR: 'E', A: '1' });
  assert.equal(guardIsolation({ WORKFLOW_GUARD_CLAUDE_DIR: 'own' }, 'E').WORKFLOW_GUARD_CLAUDE_DIR, 'own');
});

test('a suite finds its own stand-in first, also when the shell that called said its folder as D:/...', () => {
  const w = world({ 'dagents/own.test.sh': 'here="$(cd "$(dirname "$0")" && pwd)"; PATH="$here/fixtures:$PATH"; [ "$(command -v agy)" = "$here/fixtures/agy" ]\n' });
  writeFileSync(join(w.repo, 'tests/dagents/fixtures/agy'), '#!/usr/bin/env bash\n', { mode: 0o755 });
  const { status, out } = w.runWith({ PWD: w.repo.replaceAll('\\', '/') });
  assert.equal(status, 0, out);
});

test('no suite reaches an installed agy, codex or claude, nor the home of whoever runs it', () => {
  const w = world({ 'dagents/reach.test.sh': 'agy; codex; claude; touch "$HOME/was-here"; [ "$(ls -A "$USERPROFILE")" = was-here ]\n' });
  const home = join(w.repo, 'home'), mark = join(w.repo, 'started');
  // One folder holds nothing else; the other also what the suites need, as /usr/local/bin does.
  const [alone, shared] = ['alone', 'shared'].map(name => join(w.repo, name));
  for (const dir of [home, alone, shared]) mkdirSync(dir);
  for (const dir of [alone, shared]) for (const name of ['agy', 'codex', 'claude']) writeFileSync(join(dir, name), `#!/usr/bin/env bash\necho ${name} >> '${mark.replaceAll('\\', '/')}'\n`, { mode: 0o755 });
  writeFileSync(join(shared, 'jq'), '#!/usr/bin/env bash\n', { mode: 0o755 });
  const path = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH');
  const { status, out } = w.runWith({ [path]: [alone, shared, process.env[path]].join(delimiter), HOME: home, USERPROFILE: home });
  assert.equal(existsSync(mark), false, 'an installed program was started');
  assert.equal(existsSync(join(home, 'was-here')), false, 'the home was written to');
  assert.equal(status, 0, out);
});

test('a suite hears nothing of the session it was started from, and no program finds an installed one through a shell of Windows', () => {
  const w = world({ 'dagents/session.test.sh': `[ -z "$(env | grep -E '^(CLAUDE|CODEX|DAGENTS)')" ] || { env | grep -oE '^(CLAUDE|CODEX|DAGENTS)[A-Z_]*'; exit 1; }
node -e 'for (const one of ["agy", "codex", "claude"]) require("node:child_process").spawnSync(one, { shell: true, timeout: 10000 })'\n` });
  const shared = join(w.repo, 'shared'), mark = join(w.repo, 'started');
  mkdirSync(shared);
  for (const name of ['agy', 'codex', 'claude']) {
    writeFileSync(join(shared, name), `#!/usr/bin/env bash\necho ${name} >> '${mark.replaceAll('\\', '/')}'\n`, { mode: 0o755 });
    writeFileSync(join(shared, `${name}.cmd`), `@echo ${name}>> "${mark}"\r\n`);
  }
  writeFileSync(join(shared, 'jq'), '#!/usr/bin/env bash\n', { mode: 0o755 });
  const path = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH');
  const { status, out } = w.runWith({ [path]: [shared, process.env[path]].join(delimiter), CLAUDE_CONFIG_DIR: w.repo, CLAUDE_CODE_SESSION_ID: 'mine', CODEX_HOME: w.repo, DAGENTS_AGY_SESSION_DIR: w.repo, CLAUDE: join(shared, 'claude') });
  assert.equal(existsSync(mark), false, 'an installed program was started');
  assert.equal(status, 0, out);
});
