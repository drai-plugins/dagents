// The merged Stop hook (Contracts §Combination, §Stop snapshot): the turn-end
// check and the UI check run in one process, each isolated, and print at most
// one JSON object between them.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runHook } from '../fixtures/hook-run.mjs';

const slash = (p) => p.replace(/\\/g, '/');
const PLUGIN = slash(fileURLToPath(new URL('../../../plugins/dagents', import.meta.url)));
const VERSION = JSON.parse(readFileSync(`${PLUGIN}/.claude-plugin/plugin.json`, 'utf8')).version;
const BASH = spawnSync('bash', ['-c', process.platform === 'win32' ? 'cygpath -m "$(command -v bash)"' : 'command -v bash'], { encoding: 'utf8' }).stdout.trim();

const top = slash(realpathSync.native(mkdtempSync(join(tmpdir(), 'stop-merge-'))));
after(() => rmSync(top, { recursive: true, force: true }));
const HOME = `${top}/home`;
mkdirSync(HOME);
process.env.HOME = HOME;
process.env.DAGENTS_NO_SETTINGS = '1';
for (const name of ['CLAUDE_PLUGIN_DATA', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_PROJECT_DIR', 'AR_SESSION', 'AR_RESOLVE', 'DAGENTS_BUDGET',
  'DAGENTS_FAIL_AT', 'DAGENTS_TRACE_FOR_TEST', 'DAGENTS_STOP_ONLY_FOR_TEST', 'DAGENTS_NOW']) delete process.env[name];

const { combine } = await import('../../../plugins/dagents/scripts/lib/core/hooks/stop.mjs');

const jq = (value) => `${JSON.stringify(value, null, 2)}\n`;
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { stdio: 'ignore' });
const turns = `${HOME}/.claude/dagents/sessions/turns`;

let repos = 0;
// A checkout with a UI profile and one committed UI file.
function repository() {
  const repo = `${top}/repo-${(repos += 1)}`;
  git('init', '-q', '-b', 'main', repo);
  mkdirSync(`${repo}/src`);
  mkdirSync(`${repo}/docs/dagents/ui-ux`, { recursive: true });
  writeFileSync(`${repo}/src/App.tsx`, 'export const App = () => <main>Hi</main>;\n');
  writeFileSync(`${repo}/docs/dagents/ui-ux/profile.md`, '# UI profile\n\n**Platform:** web\n');
  writeFileSync(`${repo}/.gitignore`, '.dagents/\n');
  git('-C', repo, 'add', '.');
  git('-C', repo, 'commit', '-q', '-m', 'base');
  return repo;
}

// The turn's start as turn-start.sh records it, its stamp set back so a file
// written next counts as written this turn.
function prompt(repo, session) {
  const result = spawnSync(BASH, [`${PLUGIN}/scripts/turn-start.sh`], {
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd: repo, prompt: 'go' }), encoding: 'utf8', timeout: 120000,
  });
  assert.equal(result.status, 0, result.stderr);
  const past = new Date(Date.now() - 20000);
  utimesSync(`${turns}/${session}`, past, past);
}
const uiChange = (repo) => appendFileSync(`${repo}/src/App.tsx`, '// change\n');
function ledger(repo) {
  mkdirSync(`${repo}/.dagents/sdd/p`, { recursive: true });
  writeFileSync(`${repo}/.dagents/sdd/p/progress.md`, '# SDD ledger — plan: docs/p.md\nTask 1: complete (commits a..b, unreviewed)\n');
}
function transcript(name) {
  const file = `${top}/${name}.jsonl`;
  writeFileSync(file, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } })}\n`);
  return file;
}
// A run as tests/dagents/core/auto-run-hook.test.mjs writes it.
function run(repo, session, extra = {}) {
  mkdirSync(`${repo}/.dagents/sdd/auto-run`, { recursive: true });
  const body = {
    active: true, session, runId: 'r-1', rebind: false, stopped: null, startedAt: '2026-12-04T10:00:00Z', spec: 'docs/dagents/specs/2026-12-06-widget-design.md',
    plan: null, register: null, base: 'main', phase: 'execute', regime: 'normal', pending: 'clear', resumePrompt: null, launch: null, failures: 0,
    compactions: 0, resumes: 0, decisions: [], rulings: [], setupDue: false, stalls: 0, stalledAt: null, compactionsSinceTask: 0, progressMark: null,
    compactionsSinceProgress: 0, totals: {}, isolation: 'in-place', branch: null, branchBase: null, carried: null, startCheckout: null, workspace: repo,
    version: VERSION, root: PLUGIN, ...extra,
  };
  writeFileSync(`${repo}/.dagents/sdd/auto-run/r-1.json`, JSON.stringify(body, null, 2));
  return `${repo}/.dagents/sdd/auto-run/r-1.json`;
}
function stop(repo, session, { message = 'Done.', tp = '', env = {} } = {}) {
  const input = JSON.stringify({ hook_event_name: 'Stop', session_id: session, cwd: repo, transcript_path: tp, stop_hook_active: false, last_assistant_message: message });
  return runHook('stop', { input, env, cwd: repo });
}
const parsed = (stdout) => JSON.parse(stdout);
const LEDGER = /^Plan docs\/p\.md advanced without a next step\./;
const UI = /^Run the dagents:ui-ux Prove phase/;
const ERROR = new RegExp(`^dagents hook stop ${VERSION.replace(/\./g, '\\.')}: internal error: `);

const A = jq({ decision: 'block', reason: 'RA', systemMessage: 'MA' });
const B = jq({ decision: 'block', reason: 'RB', systemMessage: 'MB' });
const none = { stdout: '', stderr: '', error: '' };

test('combine', () => {
  assert.deepEqual(combine({ ...none, stdout: A }, { ...none, stdout: B }),
    { stdout: jq({ decision: 'block', reason: 'RA\n\nRB', systemMessage: 'MA\n\nMB' }), stderr: '', status: 0 });
  assert.deepEqual(combine({ ...none, stdout: '{"systemMessage":"Q"}' }, { ...none, stdout: B }),
    { stdout: jq({ decision: 'block', reason: 'RB', systemMessage: 'Q\n\nMB' }), stderr: '', status: 0 });
  assert.deepEqual(combine({ ...none, stdout: '{"systemMessage":"Q"}' }, none), { stdout: '{"systemMessage":"Q"}', stderr: '', status: 0 });
  assert.deepEqual(combine({ ...none, error: 'E' }, { ...none, stdout: B }),
    { stdout: jq({ decision: 'block', reason: 'RB', systemMessage: 'MB\n\nE' }), stderr: 'E', status: 0 });
  assert.deepEqual(combine({ ...none, stdout: A }, { ...none, error: 'E' }),
    { stdout: jq({ decision: 'block', reason: 'RA', systemMessage: 'MA\n\nE' }), stderr: 'E', status: 0 });
  assert.deepEqual(combine({ ...none, error: 'E' }, none), { stdout: '', stderr: 'E', status: 1 });
  assert.deepEqual(combine({ ...none, error: 'E' }, { ...none, error: 'F' }), { stdout: '', stderr: 'E\nF', status: 1 });
  assert.deepEqual(combine(none, none), { stdout: '', stderr: '', status: 0 });
});

test('both hold, read once each', () => {
  const repo = repository();
  prompt(repo, 'b-1');
  uiChange(repo);
  ledger(repo);
  const trace = `${top}/b-1.trace`;
  writeFileSync(trace, '');
  const result = stop(repo, 'b-1', { tp: transcript('b-1'), env: { DAGENTS_TRACE_FOR_TEST: trace } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  const out = parsed(result.stdout);
  assert.equal(out.decision, 'block');
  const [first, second, ...rest] = out.reason.split('\n\n');
  assert.match(first, LEDGER);
  assert.match(second, UI);
  assert.deepEqual(rest, []);
  assert.equal(out.systemMessage, 'dagents held the stop: plan docs/p.md advanced, and the message ends without the next step\n\n'
    + 'dagents: Claude is proving the UI changes before it stops; nothing is needed from you.');
  const words = readFileSync(trace, 'utf8').split('\n');
  assert.equal(words.filter((w) => w === 'message-read').length, 1, words.join(','));
  assert.equal(words.filter((w) => w === 'inflight-scan').length, 1, words.join(','));
});

test('isolation', () => {
  const repo = repository();
  prompt(repo, 'i-1');
  uiChange(repo);
  ledger(repo);
  const uiFails = stop(repo, 'i-1', { env: { DAGENTS_FAIL_AT: 'ui-check' } });
  assert.equal(uiFails.status, 0);
  const line = uiFails.stderr.replace(/\n$/, '');
  assert.match(line, ERROR);
  const held = parsed(uiFails.stdout);
  assert.match(held.reason, LEDGER);
  assert.ok(!held.reason.includes('\n\n'));
  assert.equal(held.systemMessage, `dagents held the stop: plan docs/p.md advanced, and the message ends without the next step\n\n${line}`);

  const turnEndFails = stop(repo, 'i-1', { env: { DAGENTS_FAIL_AT: 'turn-end-check' } });
  assert.equal(turnEndFails.status, 0);
  const line2 = turnEndFails.stderr.replace(/\n$/, '');
  assert.match(line2, ERROR);
  const uiHeld = parsed(turnEndFails.stdout);
  assert.match(uiHeld.reason, UI);
  assert.equal(uiHeld.systemMessage, `dagents: Claude is proving the UI changes before it stops; nothing is needed from you.\n\n${line2}`);

  const lookupFails = stop(repo, 'i-1', { env: { DAGENTS_FAIL_AT: 'stop-snapshot-ui' } });
  assert.equal(lookupFails.status, 0);
  assert.equal(lookupFails.stderr, '');
  const both = parsed(lookupFails.stdout).reason.split('\n\n');
  assert.equal(both.length, 2);
  assert.match(both[0], LEDGER);
  assert.match(both[1], UI);
});

// node's PATH search on win32 finds only git.exe or git.com, never a shim.
test('one deadline', { skip: process.platform === 'win32' && 'a git shim on PATH is not found on win32' }, () => {
  const repo = repository();
  prompt(repo, 'd-1');
  uiChange(repo);
  ledger(repo);
  const shims = `${top}/slow-git`;
  mkdirSync(shims);
  const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
  writeFileSync(`${shims}/git`, `#!/bin/sh\nfor a in "$@"; do case $a in diff|ls-files) exec sleep 40 ;; esac; done\nexec "${real}" "$@"\n`);
  chmodSync(`${shims}/git`, 0o755);
  const started = Date.now();
  const result = stop(repo, 'd-1', { env: { PATH: `${shims}:${process.env.PATH}` } });
  const took = Date.now() - started;
  assert.equal(result.stderr, '');
  assert.equal(result.status, 0);
  const out = parsed(result.stdout);
  assert.match(out.reason, LEDGER);
  assert.ok(!out.reason.includes('\n\n'), out.reason);
  assert.ok(took < 70000, `took ${took} ms`);
});

test('reads before writes', () => {
  const repo = repository();
  prompt(repo, 'w-1');
  uiChange(repo);
  const file = run(repo, 'w-1');
  // A hold count that cannot be kept counts as the cap, so this stop stops the run.
  mkdirSync(`${turns}/w-1.holds`);
  const result = stop(repo, 'w-1');
  assert.equal(result.status, 0, result.stderr);
  const out = parsed(result.stdout);
  assert.match(out.reason, /^The auto run stopped: /);
  assert.ok(!out.reason.includes('Prove phase'), out.reason);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).active, false);
});

// dagents binds a run to the repository it runs in: a run of the session in
// another repository stands neither check down here.
test('run in another repository', () => {
  const a = repository();
  const b = repository();
  prompt(a, 'x-1');
  uiChange(a);
  run(b, 'x-1');
  mkdirSync(`${HOME}/.claude/dagents/sessions/run`, { recursive: true });
  writeFileSync(`${HOME}/.claude/dagents/sessions/run/x-1.json`, JSON.stringify({ primary: b, nonce: 'n', at: Math.floor(Date.now() / 1000) }));
  const ui = stop(a, 'x-1', { env: { DAGENTS_STOP_ONLY_FOR_TEST: 'ui' } });
  assert.equal(ui.status, 0, ui.stderr);
  assert.match(parsed(ui.stdout).reason, UI);
  const full = stop(a, 'x-1');
  assert.equal(full.status, 0, full.stderr);
  assert.equal(full.stdout, ui.stdout);
});
