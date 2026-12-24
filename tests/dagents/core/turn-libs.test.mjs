import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'turn-libs-'))).replace(/\\/g, '/');
after(() => rmSync(root, { recursive: true, force: true }));
const HOME = `${root}/home`;
const TURNS = `${HOME}/.claude/dagents/sessions/turns`;
const TRACE = `${root}/trace`;
mkdirSync(TURNS, { recursive: true });
process.env.HOME = HOME;
process.env.DAGENTS_TRACE_FOR_TEST = TRACE;
delete process.env.CLAUDE_PLUGIN_DATA;

const { readHookInput, standDownActive, stampPath } = await import(`../../../plugins/dagents/scripts/lib/core/hook-input.mjs`);
const { askMarkerPath, askMarkerReleased, endingField, endingReleasedAny, endingTurnRecord, lastMessage, questionLines } = await import(`../../../plugins/dagents/scripts/lib/core/endings.mjs`);
const { turnBase, turnPrimary } = await import(`../../../plugins/dagents/scripts/lib/core/turn-refs.mjs`);
const { fastModeOn } = await import(`../../../plugins/dagents/scripts/lib/core/fast-mode.mjs`);
const cases = JSON.parse(readFileSync(fileURLToPath(new URL('../cockpit/fixtures/fast-mode/cases.json', import.meta.url)), 'utf8'));

beforeEach(() => writeFileSync(TRACE, ''));
const traced = () => readFileSync(TRACE, 'utf8').split('\n').filter(Boolean);
const at = (file, secs) => utimesSync(file, secs, secs);
const write = (file, text, secs) => {
  mkdirSync(file.replace(/\/[^/]*$/, ''), { recursive: true });
  writeFileSync(file, text);
  if (secs !== undefined) at(file, secs);
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'ignore' });
const said = (text, timestamp) => `${JSON.stringify({ type: 'assistant', timestamp, message: { role: 'assistant', content: [{ type: 'text', text }] } })}\n`;

test('readHookInput', () => {
  const text = '{"session_id":"s-1","cwd":"/r","transcript_path":"/t","stop_hook_active":true,"tool_name":"Edit","tool_input":{"file_path":"/r/a.tsx"}}';
  assert.deepEqual(readHookInput(text), {
    raw: text, sessionId: 's-1', cwd: '/r', transcriptPath: '/t', isRetry: true, toolName: 'Edit', toolInput: { file_path: '/r/a.tsx' }, lastAssistantMessage: '',
  });
  assert.equal(readHookInput('not json'), null);
  assert.equal(readHookInput('{"session_id":"s-1"}').isRetry, false);
});

test('stampPath', () => {
  assert.equal(stampPath('a.b/c'), `${HOME}/.claude/dagents/sessions/turns/a-b-c`);
});

test('standDownActive', () => {
  const data = `${root}/data`;
  write(`${data}/workflow-guard/s-1`, '');
  write(`${data}/workflow-guard/a-b`, '');
  try {
    process.env.CLAUDE_PLUGIN_DATA = data;
    assert.equal(standDownActive('s-1'), true);
    assert.equal(standDownActive('s-2'), false);
    assert.equal(standDownActive('a.b'), true);
    delete process.env.CLAUDE_PLUGIN_DATA;
    assert.equal(standDownActive('s-1'), false);
  } finally {
    delete process.env.CLAUDE_PLUGIN_DATA;
  }
});

test('lastMessage', () => {
  const transcript = `${root}/last.jsonl`;
  write(transcript, `${said('hello')}${JSON.stringify({ type: 'user', message: { content: 'q' } })}\n${said('bye')}`);
  assert.equal(lastMessage({ lastAssistantMessage: 'hi', transcriptPath: transcript }), 'hi');
  assert.equal(traced().filter((w) => w === 'transcript-read').length, 0);
  writeFileSync(TRACE, '');
  assert.equal(lastMessage({ lastAssistantMessage: '', transcriptPath: transcript }), 'bye');
  assert.equal(traced().filter((w) => w === 'transcript-read').length, 1);
  assert.equal(lastMessage({ lastAssistantMessage: '', transcriptPath: '' }), '');
  const early = `${root}/early.jsonl`;
  write(early, `${said('first')}${`${JSON.stringify({ type: 'user' })}\n`.repeat(450)}`);
  assert.equal(lastMessage({ lastAssistantMessage: '', transcriptPath: early }), 'first');
});

test('questionLines', () => {
  const message = 'Intro.\n```\nIs it right?\n```\nShip it?  \nNot a question.\n## Next session\nLater?\n';
  assert.deepEqual(questionLines(message), ['Ship it?']);
});

test('endingTurnRecord', () => {
  assert.equal(endingTurnRecord(''), '');
  assert.equal(endingTurnRecord('a.b'), `${HOME}/.claude/dagents/sessions/turns/a-b.next`);
  assert.equal(endingTurnRecord('s/1'), `${HOME}/.claude/dagents/sessions/turns/s-1.next`);
});

test('endingReleasedAny', () => {
  const repo = `${root}/ending-repo`;
  git('init', '-q', '-b', 'main', repo);
  const stamp = `${TURNS}/e-1`;
  write(stamp, '', 1000);
  write(`${TURNS}/e-1.next`, 'status=Plan p\r\nnext=Run the plan\r\n', 2000);
  assert.equal(endingReleasedAny('Done.\nRun the plan', stamp, 'e-1', repo), true);
  at(`${TURNS}/e-1.next`, 500);
  assert.equal(endingReleasedAny('Done.\nRun the plan', stamp, 'e-1', repo), false);
  const handoff = `${repo}/.dagents/handoff/h1.md`;
  write(handoff, '# Handoff\n\n## Next session\n\n**Status:** S1\n**Next:** N1\n\n## Other\n', 2000);
  assert.equal(endingField('**Next:** ', handoff), 'N1');
  assert.equal(endingReleasedAny('**Status:** S1\n**Next:** N1', stamp, 'e-2', repo), true);
  assert.equal(endingReleasedAny('**Next:** N1', stamp, 'e-2', repo), false);
});

test('askMarkerReleased', () => {
  const stamp = `${TURNS}/q-1`;
  const ledger = `${root}/ask/sdd`;
  const docs = `${root}/ask/docs`;
  assert.equal(askMarkerPath('q.1'), `${TURNS}/q-1.asked`);
  write(stamp, '', 1000);
  write(`${stamp}.asked`, '', 2000);
  mkdirSync(ledger, { recursive: true });
  mkdirSync(docs, { recursive: true });
  assert.equal(askMarkerReleased(stamp, ledger, docs), true);
  write(`${ledger}/p/progress.md`, '', 3000);
  assert.equal(askMarkerReleased(stamp, ledger, docs), false);
  at(`${ledger}/p/progress.md`, 1500);
  write(`${docs}/plans/completed.md`, '', 3000);
  assert.equal(askMarkerReleased(stamp, ledger, docs), false);
  at(`${docs}/plans/completed.md`, 1500);
  write(`${docs}/roadmap.md`, '', 3000);
  assert.equal(askMarkerReleased(stamp, ledger, docs), false);
  assert.equal(askMarkerReleased(stamp, ledger, docs, ''), true);
  at(`${stamp}.asked`, 500);
  assert.equal(askMarkerReleased(stamp, ledger, docs, ''), false);
});

test('turnPrimary', () => {
  assert.equal(turnPrimary(`${root}/ending-repo/.git`), `${root}/ending-repo`);
  // A bare repository's common dir: git lists the bare directory first.
  git('init', '-q', '--bare', '-b', 'main', `${root}/store.git`);
  git('-C', `${root}/ending-repo`, 'commit', '-q', '--allow-empty', '-m', 'init');
  git('-C', `${root}/ending-repo`, 'push', '-q', `${root}/store.git`, 'main');
  git(`--git-dir=${root}/store.git`, 'worktree', 'add', '-q', '-b', 'side', `${root}/linked`);
  assert.equal(turnPrimary(`${root}/store.git`), `${root}/store.git`);
  assert.equal(turnPrimary(`${root}/gone/.git`), '');
  assert.equal(turnPrimary(''), '');
});

test('turnBase', () => {
  const stamp = `${root}/refs-stamp`;
  write(`${stamp}.refs`, 'gitdir\r\nx\r\nabc\t/other\r\ndef\t/repo\r\n');
  assert.equal(turnBase(stamp, '/repo'), 'def');
  assert.equal(turnBase(stamp, '/none'), '');
  assert.equal(turnBase(`${root}/no-stamp`, '/repo'), '');
});

const BEFORE = '2020-01-01T00:00:00.000Z';
const AFTER = '2020-01-01T00:02:00.000Z';
const STAMPED = Date.UTC(2020, 0, 1, 0, 1, 0) / 1000;

test('fastModeOn: request and session scope', () => {
  cases.forEach((c, i) => {
    const sid = `fm-${i + 1}`;
    const transcript = `${root}/${sid}.jsonl`;
    let text = c.before.map((t) => said(t, BEFORE)).join('');
    rmSync(`${TURNS}/${sid}`, { force: true });
    rmSync(`${TURNS}/${sid}.fast`, { force: true });
    if (c.after !== null && c.after !== undefined) {
      write(`${TURNS}/${sid}`, '', STAMPED);
      text += c.after.map((t) => said(t, AFTER)).join('');
    }
    write(transcript, text);
    assert.equal(fastModeOn(transcript), c.on, c.name);
  });
  assert.equal(fastModeOn('', 'Done.\nProcess: fast — tweak'), true);
  assert.equal(fastModeOn('', 'Process: fast — x\nProcess: bounded — y'), false);
});

test('fastModeOn: the pre-stamp verdict is cached for the turn', () => {
  const transcript = `${root}/fm-cache.jsonl`;
  write(transcript, said('Process: fast (session) — spikes', BEFORE));
  write(`${TURNS}/fm-cache`, '', STAMPED);
  assert.equal(fastModeOn(transcript), true);
  assert.equal(readFileSync(`${TURNS}/fm-cache.fast`, 'utf8'), 'on\n');
  writeFileSync(transcript, said('Process: bounded — no trigger', BEFORE));
  writeFileSync(TRACE, '');
  assert.equal(fastModeOn(transcript), true);
  assert.equal(readFileSync(`${TURNS}/fm-cache.fast`, 'utf8'), 'on\n');
  assert.deepEqual(traced().filter((w) => w === 'transcript-read'), ['transcript-read']);
});

test('fastModeOn: a 64 MiB transcript answers from its end', () => {
  const transcript = `${root}/fm-big.jsonl`;
  const fd = openSync(transcript, 'w');
  writeSync(fd, Buffer.alloc(64 << 20, 0x20), 0, 64 << 20, 0);
  writeSync(fd, `\n${said('Process: fast (session) — spikes', BEFORE)}${said('ok', AFTER)}`);
  closeSync(fd);
  write(`${TURNS}/fm-big`, '', STAMPED);
  const start = Date.now();
  assert.equal(fastModeOn(transcript), true);
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
});

test('the cockpit tests read the same fast-mode cases', async () => {
  assert.deepEqual((await import('../cockpit/fixtures/fast-mode/cases.mjs')).default, cases);
});
