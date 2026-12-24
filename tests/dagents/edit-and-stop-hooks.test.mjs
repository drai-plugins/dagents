// The PostToolUse and Stop hooks through their registrations: which processes
// they start, what they print when two holds are due, when node is missing, old
// or failing, and when a check throws or overruns.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = fileURLToPath(new URL('../../', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '');
const WIN = process.platform === 'win32';
const fwd = (p) => p.replace(/\\/g, '/');

const PLUGINS = ['dagents'].map((name) => ({
  name,
  upper: name.toUpperCase(),
  root: `${REPO}/plugins/${name}`,
  version: JSON.parse(readFileSync(`${REPO}/plugins/${name}/.claude-plugin/plugin.json`, 'utf8')).version,
}));

function findOnPath(name) {
  for (const dir of (process.env.PATH ?? process.env.Path ?? '').split(delimiter)) {
    for (const file of WIN ? [`${name}.exe`] : [name]) {
      const full = join(dir, file);
      if (dir && existsSync(full)) return full;
    }
  }
  throw new Error(`${name} is not on PATH`);
}
const BASH = findOnPath('bash');

const cleanup = [];
after(() => {
  for (const dir of cleanup) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

function tmpDir(prefix = 'nhqa-') {
  const dir = fwd(realpathSync.native(mkdtempSync(join(tmpdir(), prefix))));
  cleanup.push(dir);
  return dir;
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(sleeper, 0, 0, ms);

const GIT_ENV = {
  GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
};

function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env: { ...process.env, ...GIT_ENV }, timeout: 60000 });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

const put = (file, text) => {
  mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  writeFileSync(file, text);
};

// A checkout the way hook-budget's and ui-hooks' fixtures build it: a UI file,
// a plain file, and with `profile` a committed UI profile so the UI gate is on.
function makeWorld(p, { profile = false } = {}) {
  const tmp = tmpDir();
  const home = `${tmp}/home`;
  mkdirSync(home, { recursive: true });
  const repo = `${tmp}/repo`;
  mkdirSync(repo);
  git(repo, 'init', '-q');
  git(repo, 'config', 'core.autocrlf', 'false');
  put(`${repo}/src/App.tsx`, 'export const App = () => <main>Hi</main>;\n');
  put(`${repo}/README.md`, '# readme\n');
  if (profile) put(`${repo}/docs/${p.name}/ui-ux/profile.md`, '# UI profile\n\n**Platform:** web\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'base');
  return { p, tmp, home, repo, state: `${repo}/.${p.name}`, turns: `${home}/.claude/${p.name}/sessions/turns` };
}

function pathKey(env) {
  return Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
}

function envFor(w, extra = {}) {
  const env = { ...process.env, ...GIT_ENV };
  for (const key of Object.keys(env)) {
    if (/^(DFORGE|DAGENTS)_/.test(key) || ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID', 'AR_SESSION', 'CLAUDE_PROJECT_DIR', 'CLAUDE_PLUGIN_DATA'].includes(key)) delete env[key];
  }
  Object.assign(env, {
    HOME: w.home,
    WORKFLOW_GUARD_CLAUDE_DIR: `${w.tmp}/workflow-guard`,
    WORKFLOW_GUARD_MANAGED_DIR: `${w.tmp}/workflow-guard`,
    WORKFLOW_GUARD_PROJECT_DIR: `${w.tmp}/workflow-guard`,
  });
  return Object.assign(env, extra);
}

function registration(p, name, rootDir = p.root) {
  const hooks = JSON.parse(readFileSync(`${rootDir}/hooks/hooks.json`, 'utf8')).hooks;
  const entry = Object.values(hooks).flat().flatMap((e) => e.hooks).map((h) => h.command).find((c) => c.endsWith(` hook ${name}`));
  assert.ok(entry, `${p.name}: a registration ending in " hook ${name}"`);
  return entry;
}

// runHook(w, name, input, {env, root, timeout}) → {status, stdout, stderr}
function runHook(w, name, input, { env = {}, root, timeout = 120000 } = {}) {
  const command = registration(w.p, name);
  const r = spawnSync(BASH, ['-c', command], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    timeout,
    cwd: w.tmp,
    env: envFor(w, { CLAUDE_PLUGIN_ROOT: root ?? w.p.root, ...env }),
  });
  // A hook that exits before reading its input (the failing node) closes the
  // pipe under the write: EPIPE on Linux, EOF on Windows. The child's status
  // and output are still collected, so only other errors are the test's.
  if (r.error && r.error.code !== 'EPIPE' && r.error.code !== 'EOF') throw r.error;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function runHookAsync(w, name, input, { env = {}, timeout = 150000 } = {}) {
  const command = registration(w.p, name);
  return new Promise((resolve, reject) => {
    const child = spawn(BASH, ['-c', command], { cwd: w.tmp, env: envFor(w, { CLAUDE_PLUGIN_ROOT: w.p.root, ...env }), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`hook ${name} timed out after ${timeout} ms`)); }, timeout);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input));
  });
}

const editInput = (w, file, session = 'e-1', extra = {}) => ({
  hook_event_name: 'PostToolUse', session_id: session, cwd: w.repo, transcript_path: '', tool_name: 'Edit', tool_input: { file_path: file }, ...extra,
});
const stopInput = (w, session, message, extra = {}) => ({
  hook_event_name: 'Stop', session_id: session, cwd: w.repo, transcript_path: '', stop_hook_active: false, last_assistant_message: message, ...extra,
});

// The turn stamp scripts/turn-start.sh writes when the user's prompt arrives.
function prompt(w, session, cwd = w.repo) {
  const r = spawnSync(BASH, [`${w.p.root}/scripts/turn-start.sh`], {
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: session, cwd, prompt: 'go' }),
    encoding: 'utf8', timeout: 120000, cwd: w.tmp, env: envFor(w),
  });
  assert.equal(r.status, 0, `turn-start: ${r.stderr}`);
  sleep(1100);
}

const WS = '2026-10-08-example';
// A ledger written after the turn's stamp, last line `Task 1: complete`.
function writeLedger(w, text = 'Task 1: complete (commits a..b, review clean)') {
  put(`${w.state}/sdd/${WS}/progress.md`, `# SDD ledger — plan: docs/dagents/plans/${WS}.md\n${text}\n`);
}
function commitUiChange(w, note = 'ui change') {
  writeFileSync(`${w.repo}/src/App.tsx`, `${readFileSync(`${w.repo}/src/App.tsx`, 'utf8')}// ${note}\n`);
  git(w.repo, 'commit', '-q', '-am', note);
}

const TE_MESSAGE = 'Task 1 is done. Everything looks good.';
let sessions = 0;
const nextSession = (prefix = 's') => `${prefix}-${process.pid}-${++sessions}`;

// A world whose turn left a ledger written without the finishing block (the
// turn-end hold), UI changes without a proof (the UI hold), or both.
function stopWorld(p, { turnEnd = false, ui = false }) {
  const w = makeWorld(p, { profile: true });
  const session = nextSession();
  prompt(w, session);
  if (turnEnd) writeLedger(w);
  if (ui) commitUiChange(w);
  return { w, session, input: stopInput(w, session, turnEnd ? TE_MESSAGE : 'Done.') };
}

const only = (p, which) => ({ [`${p.upper}_STOP_ONLY_FOR_TEST`]: which });

function spawnLog(w, name, input, env = {}) {
  const log = `${w.tmp}/spawns-${name}-${++sessions}.log`;
  writeFileSync(log, '');
  const r = runHook(w, name, input, { env: { [`${w.p.upper}_SPAWN_LOG_FOR_TEST`]: log, ...env } });
  const programs = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => {
    const record = JSON.parse(line);
    return (record.file ?? `exec:${record.command}`).replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');
  });
  return { ...r, programs };
}

const parse = (text) => JSON.parse(text);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function assertJsonOrNothing(out, label) {
  if (out.stdout === '') return;
  let value;
  assert.doesNotThrow(() => { value = JSON.parse(out.stdout); }, `${label}: stdout is one JSON document, got ${JSON.stringify(out.stdout)}`);
  assert.ok(isObject(value), `${label}: stdout is one JSON object`);
}

for (const p of PLUGINS) {
  const current = JSON.parse(readFileSync(`${p.root}/hooks/hooks.json`, 'utf8')).hooks;
  const NODE_COMMAND = (name) => new RegExp(`^command -v node >/dev/null 2>&1 \\|\\| exit 0; (?:[A-Z_]+=\\S+ )?exec node "\\$\\{CLAUDE_PLUGIN_ROOT\\}/scripts/lib/core/entry\\.mjs" hook ${name}$`);

  test(`${p.name} PostToolUse registration runs hook edit behind the node guard with its matcher and timeout`, () => {
    assert.equal(current.PostToolUse.length, 1);
    const entry = current.PostToolUse[0];
    assert.equal(entry.matcher, 'Edit|Write');
    assert.equal(entry.hooks.length, 1);
    const [hook] = entry.hooks;
    assert.match(hook.command, NODE_COMMAND('edit'));
    assert.equal(hook.shell, 'bash');
    assert.equal(hook.async, false);
    assert.equal(hook.timeout, 30);
  });

  test(`${p.name} the node guard before node is builtin-only`, () => {
    for (const name of ['edit', 'stop']) {
      const command = registration(p, name);
      const guard = command.slice(0, command.indexOf('exec node') >= 0 ? command.indexOf('exec node') : command.indexOf('node "'));
      const words = guard.replace(/[A-Z_]+=\S+ /g, '').trim();
      assert.equal(words, 'command -v node >/dev/null 2>&1 || exit 0;', `${p.name} ${name}: the guard`);
    }
  });

  test(`${p.name} has one sync Stop registration running hook stop with a timeout of 120 s`, () => {
    const hooks = current.Stop.flatMap((e) => e.hooks);
    const syncOnes = hooks.filter((h) => h.async !== true);
    assert.equal(syncOnes.length, 1, 'one sync Stop registration');
    assert.match(syncOnes[0].command, NODE_COMMAND('stop'));
    assert.equal(syncOnes[0].shell, 'bash');
    assert.equal(syncOnes[0].timeout, 120);
    for (const h of hooks) assert.doesNotMatch(h.command, /turn-end\.sh|ui-turn-end\.sh|ui-edit-hook\.sh/);
  });

  // The spellings CLAUDE_PLUGIN_ROOT can take on a Windows machine.
  test(`${p.name} the edit and stop registrations run under each spelling of the plugin root`, () => {
    const spellings = [['forward slashes', p.root, {}]];
    if (WIN) {
      spellings.push(['native backslashes', p.root.replace(/\//g, '\\'), {}]);
      spellings.push(['/x/ drive prefix', p.root.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`), {}]);
      spellings.push(['forward slashes with MSYS_NO_PATHCONV=1', p.root, { MSYS_NO_PATHCONV: '1' }]);
      spellings.push(['native backslashes with MSYS_NO_PATHCONV=1', p.root.replace(/\//g, '\\'), { MSYS_NO_PATHCONV: '1' }]);
    }
    for (const [label, root, extra] of spellings) {
      const w = makeWorld(p, { profile: true });
      writeFileSync(`${w.repo}/src/Bad.tsx`, '<img src="a.png">\n');
      const edit = runHook(w, 'edit', editInput(w, `${w.repo}/src/Bad.tsx`), { root, env: extra });
      assert.equal(edit.status, 0, `${label}: edit status; stderr ${edit.stderr}`);
      assert.match(parse(edit.stdout).hookSpecificOutput.additionalContext, /src\/Bad\.tsx:1: img-alt/, `${label}: edit ran`);
      const session = nextSession();
      prompt(w, session);
      writeLedger(w);
      const stop = runHook(w, 'stop', stopInput(w, session, TE_MESSAGE), { root, env: extra });
      assert.equal(stop.status, 0, `${label}: stop status; stderr ${stop.stderr}`);
      assert.equal(parse(stop.stdout).decision, 'block', `${label}: stop ran`);
    }
  });
}

for (const p of PLUGINS) {
  const allGit = (programs, label) => assert.ok(programs.every((x) => x === 'git'), `${p.name} ${label}: every child is git, got ${programs.join(',')}`);

  test(`${p.name} an edit of a non-UI file starts at most 1 child, all git`, () => {
    for (const profile of [false, true]) {
      const w = makeWorld(p, { profile });
      const out = spawnLog(w, 'edit', editInput(w, `${w.repo}/README.md`));
      assert.equal(out.status, 0);
      assert.equal(out.stdout, '');
      assert.ok(out.programs.length <= 1, `profile=${profile}: ${out.programs.length} children (${out.programs.join(',')})`);
      allGit(out.programs, 'edit');
    }
  });

  test(`${p.name} a Stop with a non-UI change starts at most 4 children, all git`, () => {
    for (const profile of [false, true]) {
      const w = makeWorld(p, { profile });
      const session = nextSession('b');
      prompt(w, session);
      writeFileSync(`${w.repo}/README.md`, '# readme\nmore\n');
      const out = spawnLog(w, 'stop', stopInput(w, session, 'Done.'));
      assert.equal(out.status, 0);
      assert.equal(out.stdout, '');
      assert.ok(out.programs.length <= 4, `profile=${profile}: ${out.programs.length} children (${out.programs.join(',')})`);
      allGit(out.programs, 'stop non-UI');
    }
  });

  test(`${p.name} a Stop with a stamp, no ledger and no question starts at most 4 children, all git`, () => {
    for (const profile of [false, true]) {
      const w = makeWorld(p, { profile });
      const session = nextSession('b');
      prompt(w, session);
      const out = spawnLog(w, 'stop', stopInput(w, session, 'Done.'));
      assert.equal(out.status, 0);
      assert.equal(out.stdout, '');
      assert.ok(out.programs.length <= 4, `profile=${profile}: ${out.programs.length} children (${out.programs.join(',')})`);
      allGit(out.programs, 'stop quiet');
    }
  });
}

for (const p of PLUGINS) {
  const blockOf = (out) => { assert.equal(out.status, 0, out.stderr); return parse(out.stdout); };

  test(`${p.name} with both holds due the Stop hook prints exactly one block, turn-end's reason first`, () => {
    const { w, session, input } = stopWorld(p, { turnEnd: true, ui: true });
    const a = blockOf(runHook(w, 'stop', input, { env: only(p, 'turn-end') }));
    const b = blockOf(runHook(w, 'stop', stopInput(w, session, TE_MESSAGE), { env: only(p, 'ui') }));
    assert.equal(a.decision, 'block');
    assert.equal(b.decision, 'block');
    assert.match(a.reason, /next-step/);
    assert.match(b.reason, /ui-proof/);
    const out = runHook(w, 'stop', input);
    assert.equal(out.status, 0, out.stderr);
    const both = parse(out.stdout);
    assert.equal(both.decision, 'block');
    assert.equal(both.reason, `${a.reason}\n\n${b.reason}`);
    assert.equal(both.systemMessage, `${a.systemMessage}\n\n${b.systemMessage}`);
    assert.deepEqual(Object.keys(both).sort(), ['decision', 'reason', 'systemMessage']);
    assert.ok(both.reason.indexOf(a.reason) < both.reason.indexOf(b.reason));
  });

  test(`${p.name} with only the turn-end hold due it prints that check's output unchanged`, () => {
    const { w, input } = stopWorld(p, { turnEnd: true, ui: false });
    const alone = runHook(w, 'stop', input, { env: only(p, 'turn-end') });
    const merged = runHook(w, 'stop', input);
    assert.equal(parse(merged.stdout).decision, 'block');
    assert.equal(merged.stdout, alone.stdout);
    assert.equal(merged.status, 0);
  });

  test(`${p.name} with only the UI hold due it prints that check's output unchanged`, () => {
    const { w, input } = stopWorld(p, { turnEnd: false, ui: true });
    const alone = runHook(w, 'stop', input, { env: only(p, 'ui') });
    const merged = runHook(w, 'stop', input);
    assert.equal(parse(merged.stdout).decision, 'block');
    assert.match(parse(merged.stdout).reason, /ui-proof/);
    assert.equal(merged.stdout, alone.stdout);
    assert.equal(merged.status, 0);
  });

  test(`${p.name} a turn-end check that throws still lets the UI hold through, exit 0`, () => {
    const { w, input } = stopWorld(p, { turnEnd: true, ui: true });
    const ui = blockOf(runHook(w, 'stop', stopInput(w, input.session_id, TE_MESSAGE), { env: only(p, 'ui') }));
    const out = runHook(w, 'stop', input, { env: { [`${p.upper}_FAIL_AT`]: 'turn-end-check' } });
    assert.equal(out.status, 0, out.stderr);
    const merged = parse(out.stdout);
    assert.equal(merged.decision, 'block');
    assert.equal(merged.reason, ui.reason);
    assert.match(out.stderr, new RegExp(`^${p.name} hook stop ${p.version.replace(/\./g, '\\.')}: internal error: `, 'm'));
    assert.match(merged.systemMessage, /internal error/);
  });

  test(`${p.name} a UI check that throws still lets the turn-end hold through, exit 0`, () => {
    const { w, input } = stopWorld(p, { turnEnd: true, ui: true });
    const te = blockOf(runHook(w, 'stop', input, { env: only(p, 'turn-end') }));
    const out = runHook(w, 'stop', input, { env: { [`${p.upper}_FAIL_AT`]: 'ui-check' } });
    assert.equal(out.status, 0, out.stderr);
    const merged = parse(out.stdout);
    assert.equal(merged.decision, 'block');
    assert.equal(merged.reason, te.reason);
    assert.match(out.stderr, new RegExp(`^${p.name} hook stop ${p.version.replace(/\./g, '\\.')}: internal error: `, 'm'));
    assert.match(merged.systemMessage, /internal error/);
  });

  test(`${p.name} the question-recording message of turn-end comes first in the UI block's systemMessage`, async () => {
    const { combine } = await import(pathToFileURL(`${p.root}/scripts/lib/core/hooks/stop.mjs`).href);
    const note = `${p.name} could not record a question asked at a clear: Which one?`;
    const uiBlock = { decision: 'block', reason: 'UI reason', systemMessage: 'UI message' };
    const merged = combine(
      { stdout: `${JSON.stringify({ systemMessage: note }, null, 2)}\n`, stderr: '', error: '' },
      { stdout: `${JSON.stringify(uiBlock, null, 2)}\n`, stderr: '', error: '' },
    );
    const value = parse(merged.stdout);
    assert.equal(value.decision, 'block');
    assert.equal(value.reason, 'UI reason');
    assert.ok(value.systemMessage.startsWith(note), value.systemMessage);
    assert.ok(value.systemMessage.indexOf(note) < value.systemMessage.indexOf('UI message'));
    assert.equal(merged.status, 0);
  });
}

function fakeNode(w, body) {
  const dir = `${w.tmp}/fakebin`;
  put(`${dir}/node`, `#!/bin/sh\n${body}\n`);
  spawnSync('chmod', ['+x', `${dir}/node`]);
  return dir;
}
const pathWith = (env, dir) => ({ [pathKey(env)]: `${WIN ? dir.replace(/\//g, '\\') : dir}${delimiter}${env[pathKey(env)]}` });

for (const p of PLUGINS) {
  const uiEdit = (w) => {
    writeFileSync(`${w.repo}/src/Bad.tsx`, '<img src="a.png">\n');
    return editInput(w, `${w.repo}/src/Bad.tsx`);
  };
  const stopHold = (w) => {
    const session = nextSession();
    prompt(w, session);
    writeLedger(w);
    return stopInput(w, session, TE_MESSAGE);
  };

  test(`${p.name} with no node on PATH the edit and stop hooks print nothing and exit 0`, () => {
    const w = makeWorld(p, { profile: true });
    const empty = `${w.tmp}/emptybin`;
    mkdirSync(empty);
    const inputs = { edit: uiEdit(w), stop: stopHold(w) };
    // Without the guard these inputs print a hook output; the control proves they would.
    assert.notEqual(runHook(w, 'edit', inputs.edit).stdout, '');
    assert.notEqual(runHook(w, 'stop', inputs.stop).stdout, '');
    for (const name of ['edit', 'stop']) {
      const out = runHook(w, name, inputs[name], { env: { [pathKey(process.env)]: WIN ? empty.replace(/\//g, '\\') : empty } });
      assert.equal(out.stdout, '', `${name} stdout`);
      assert.equal(out.status, 0, `${name} status; stderr ${out.stderr}`);
    }
  });

  test(`${p.name} with node below 22 the edit and stop hooks print nothing and exit 0`, () => {
    const w = makeWorld(p, { profile: true });
    const inputs = { edit: uiEdit(w), stop: stopHold(w) };
    for (const name of ['edit', 'stop']) {
      assert.notEqual(runHook(w, name, inputs[name]).stdout, '', `${name} control`);
      for (const version of ['21.9.0', '20.19.0', '18.0.0']) {
        const out = runHook(w, name, inputs[name], { env: { [`${p.upper}_NODE_VERSION_FOR_TEST`]: version } });
        assert.equal(out.stdout, '', `${name} on node ${version}: stdout`);
        assert.equal(out.status, 0, `${name} on node ${version}: status; stderr ${out.stderr}`);
      }
    }
  });

  // With exec, a node that fails before it prints anything is a hook error that
  // blocks nothing: a status other than 0 and 2, which Claude Code reads as a block.
  test(`${p.name} with a node that fails before printing the edit and stop hooks print nothing and never block`, () => {
    const w = makeWorld(p, { profile: true });
    const inputs = { edit: uiEdit(w), stop: stopHold(w) };
    const env = pathWith(envFor(w), fakeNode(w, 'echo "node: failed to start" >&2\nexit 1'));
    for (const name of ['edit', 'stop']) {
      const out = runHook(w, name, inputs[name], { env });
      assert.equal(out.stdout, '', `${name} stdout`);
      assert.match(out.stderr, /node: failed to start/, `${name}: the fake node ran`);
      assert.notEqual(out.status, 2, `${name}: exit 2 would block`);
    }
  });
}

for (const p of PLUGINS) {
  const ERROR = (name) => new RegExp(`^${p.name} hook ${name} ${p.version.replace(/\./g, '\\.')}: internal error: .+`, 'm');

  test(`${p.name} a throw inside the edit hook prints nothing on stdout, the internal error line on stderr, exit 1`, () => {
    const w = makeWorld(p, { profile: true });
    const control = runHook(w, 'edit', editInput(w, `${w.repo}/src/App.tsx`, 'e-control'));
    assert.equal(control.status, 0);
    assert.notEqual(control.stdout, '');
    const out = runHook(w, 'edit', editInput(w, `${w.repo}/src/App.tsx`, 'e-failing'), { env: { [`${p.upper}_FAIL_AT`]: 'edit-before-output' } });
    assert.equal(out.stdout, '');
    assert.match(out.stderr, ERROR('edit'));
    assert.equal(out.status, 1);
  });

  test(`${p.name} a throw inside the stop hook with no other output prints nothing on stdout, the internal error line on stderr, exit 1`, () => {
    for (const point of ['turn-end-check', 'ui-check']) {
      const w = makeWorld(p, { profile: true });
      const session = nextSession();
      prompt(w, session);
      const out = runHook(w, 'stop', stopInput(w, session, 'Done.'), { env: { [`${p.upper}_FAIL_AT`]: point } });
      assert.equal(out.stdout, '', `${point}: stdout`);
      assert.match(out.stderr, ERROR('stop'), `${point}: stderr`);
      assert.equal(out.status, 1, `${point}: status`);
    }
  });

  test(`${p.name} unreadable or non-JSON stdin stays a silent exit 0`, () => {
    const w = makeWorld(p, { profile: true });
    for (const name of ['edit', 'stop']) {
      for (const stdin of ['', 'nope', '[1,2]', '"text"', '{"session_id":', '\u0000\u0001']) {
        const out = runHook(w, name, stdin);
        assert.equal(out.stdout, '', `${name} ${JSON.stringify(stdin)}: stdout`);
        assert.equal(out.stderr, '', `${name} ${JSON.stringify(stdin)}: stderr`);
        assert.equal(out.status, 0, `${name} ${JSON.stringify(stdin)}: status`);
      }
    }
  });
}

function runScript(w, script, args, { env = {}, cwd = w.repo, input = '' } = {}) {
  const r = spawnSync(BASH, [`${w.p.root}/scripts/${script}`, ...args], { cwd, input, encoding: 'utf8', timeout: 120000, env: envFor(w, env) });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const emptyPath = (w) => {
  const dir = `${w.tmp}/emptybin`;
  mkdirSync(dir, { recursive: true });
  return { [pathKey(process.env)]: WIN ? dir.replace(/\//g, '\\') : dir };
};

for (const p of PLUGINS) {
  test(`${p.name} ui-lint prints findings as file:line: rule, exit 1, and exit 0 for a clean file`, () => {
    const w = makeWorld(p, { profile: true });
    writeFileSync(`${w.repo}/src/Bad.tsx`, '<img src="a.png">\n');
    const bad = runScript(w, 'ui-lint', ['src/Bad.tsx']);
    assert.equal(bad.status, 1, bad.stderr);
    assert.match(bad.stdout, /^src\/Bad\.tsx:1: img-alt /);
    const good = runScript(w, 'ui-lint', ['src/App.tsx']);
    assert.equal(good.status, 0);
    assert.equal(good.stdout, '');
    assert.equal(runScript(w, 'ui-lint', []).status, 2);
  });

  test(`${p.name} ui-lint runs its node port: node below 22 prints the node line and exits 2, and so does no node`, () => {
    const w = makeWorld(p, { profile: true });
    writeFileSync(`${w.repo}/src/Bad.tsx`, '<img src="a.png">\n');
    const old = runScript(w, 'ui-lint', ['src/Bad.tsx'], { env: { [`${p.upper}_NODE_VERSION_FOR_TEST`]: '20.1.0' } });
    assert.equal(old.status, 2);
    assert.equal(old.stdout, '');
    assert.match(old.stderr, /node 22 or newer is required/);
    const none = runScript(w, 'ui-lint', ['src/Bad.tsx'], { env: emptyPath(w) });
    assert.equal(none.status, 2);
    assert.equal(none.stdout, '');
    assert.match(none.stderr, /node/);
  });

  test(`${p.name} ui-proof paths, fingerprint, changed and check run on node; check holds a UI change without a proof`, () => {
    const w = makeWorld(p, { profile: true });
    const base = git(w.repo, 'rev-parse', 'HEAD');
    commitUiChange(w, 'ui change');
    const paths = runScript(w, 'ui-proof', ['paths']);
    assert.equal(paths.status, 0, paths.stderr);
    assert.ok(paths.stdout.split('\n').includes('*.tsx'), paths.stdout);
    const fp = runScript(w, 'ui-proof', ['fingerprint']);
    assert.equal(fp.status, 0, fp.stderr);
    assert.match(fp.stdout.trim(), /^[0-9a-f]{8,}$/);
    const changed = runScript(w, 'ui-proof', ['changed', '--base', base]);
    assert.equal(changed.status, 0, changed.stderr);
    assert.ok(changed.stdout.split('\n').includes('src/App.tsx'), changed.stdout);
    const check = runScript(w, 'ui-proof', ['check', '--base', base]);
    assert.equal(check.status, 1);
    assert.match(check.stdout, /^ui-proof: FAIL /m);
    assert.equal(runScript(w, 'ui-proof', ['check', '--base', git(w.repo, 'rev-parse', 'HEAD')]).status, 0);
    assert.equal(runScript(w, 'ui-proof', ['frobnicate']).status, 2);
  });

  test(`${p.name} ui-proof runs its node port: node below 22 prints the node line and exits 2, and so does no node`, () => {
    const w = makeWorld(p, { profile: true });
    for (const args of [['paths'], ['fingerprint'], ['check', '--base', 'HEAD']]) {
      const old = runScript(w, 'ui-proof', args, { env: { [`${p.upper}_NODE_VERSION_FOR_TEST`]: '20.1.0' } });
      assert.equal(old.status, 2, args.join(' '));
      assert.equal(old.stdout, '');
      assert.match(old.stderr, /node 22 or newer is required/);
      const none = runScript(w, 'ui-proof', args, { env: emptyPath(w) });
      assert.equal(none.status, 2, args.join(' '));
      assert.equal(none.stdout, '');
      assert.match(none.stderr, /node/);
    }
  });

  for (const suite of ['ui-lint', 'ui-proof']) {
  }
}

for (const p of PLUGINS) {
  const shown = (text) => {
    const found = [];
    for (const m of text.matchAll(/bash "([^"]*)\/scripts\/[a-z-]+"/g)) found.push(m[1]);
    return found;
  };

  test(`${p.name} every Stop and edit output is one JSON object or nothing`, () => {
    const outs = [];
    const w = makeWorld(p, { profile: true });
    writeFileSync(`${w.repo}/src/Bad.tsx`, '<img src="a.png">\n');
    outs.push(['edit finding', runHook(w, 'edit', editInput(w, `${w.repo}/src/Bad.tsx`, nextSession('e')))]);
    outs.push(['edit non-UI', runHook(w, 'edit', editInput(w, `${w.repo}/README.md`, nextSession('e')))]);
    outs.push(['edit bad stdin', runHook(w, 'edit', 'nope')]);
    for (const [label, opts] of [['turn-end', { turnEnd: true }], ['ui', { ui: true }], ['both', { turnEnd: true, ui: true }]]) {
      const s = stopWorld(p, opts);
      outs.push([`stop ${label}`, runHook(s.w, 'stop', s.input)]);
      outs.push([`stop ${label} retry`, runHook(s.w, 'stop', { ...s.input, stop_hook_active: true })]);
      outs.push([`stop ${label} internal error`, runHook(s.w, 'stop', s.input, { env: { [`${p.upper}_FAIL_AT`]: 'ui-check' } })]);
    }
    outs.push(['stop quiet', (() => { const q = makeWorld(p); const sid = nextSession(); prompt(q, sid); return runHook(q, 'stop', stopInput(q, sid, 'Done.')); })()]);
    outs.push(['stop bad stdin', runHook(w, 'stop', '{')]);
    let objects = 0;
    for (const [label, out] of outs) {
      assertJsonOrNothing(out, label);
      if (out.stdout) objects++;
    }
    assert.ok(objects >= 6, `the scenarios produced ${objects} objects`);
  });

  test(`${p.name} paths in hold messages are spelled with a drive letter and forward slashes, as cygpath -m prints them`, () => {
    for (const spelling of WIN ? ['forward', 'backslash'] : ['forward']) {
      const root = spelling === 'forward' ? p.root : p.root.replace(/\//g, '\\');
      const s = stopWorld(p, { turnEnd: true, ui: true });
      const out = runHook(s.w, 'stop', s.input, { root });
      const value = parse(out.stdout);
      const texts = [value.reason, value.systemMessage];
      const roots = shown(value.reason);
      assert.ok(roots.length >= 2, `${spelling}: the reason names the plugin's scripts: ${value.reason}`);
      for (const r of roots) {
        assert.equal(r, p.root, `${spelling}: ${r}`);
        assert.doesNotMatch(r, /\\/);
        assert.doesNotMatch(r, /^\/[a-z]\//);
        if (WIN) assert.match(r, /^[A-Za-z]:\//);
      }
      for (const t of texts) {
        assert.doesNotMatch(t, /[A-Za-z]:\\/, `${spelling}: a backslash path in ${t}`);
        assert.doesNotMatch(t, /(^|[\s"`])\/[a-z]\/(Users|Repositories)/i, `${spelling}: an MSYS /x/ path in ${t}`);
      }
    }
  });
}

// The UI check's git calls refresh the index, which runs core.fsmonitor; a
// command that sleeps past the check's 60 s bound stands in for a hung git.
// The turn-end check reads no index, so only the UI check overruns.
for (const p of PLUGINS) {
  test(`${p.name} a UI check whose git child overruns costs only its own check: the turn-end hold is still printed`, async () => {
    const { w, input } = stopWorld(p, { turnEnd: true, ui: true });
    const alone = runHook(w, 'stop', input, { env: only(p, 'turn-end') });
    assert.equal(parse(alone.stdout).decision, 'block');
    git(w.repo, 'config', 'core.fsmonitor', 'sleep 75 #');
    const started = Date.now();
    const out = await runHookAsync(w, 'stop', input, { timeout: 118000 });
    const elapsed = Date.now() - started;
    assert.ok(elapsed >= 55000, `the UI check's child did hang (${elapsed} ms)`);
    assert.ok(elapsed < 118000, `the hook ended inside its 120 s registration timeout (${elapsed} ms)`);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stdout, alone.stdout);
    assert.doesNotMatch(out.stderr, /internal error/);
  });
}

test('the hooks name dagents: the reminder, the internal error line, the state directory and the seams', () => {
  const p = PLUGINS.find((x) => x.name === 'dagents');
  const w = makeWorld(p, { profile: true });
  const edit = runHook(w, 'edit', editInput(w, `${w.repo}/src/App.tsx`, 'a8-1'));
  assert.match(parse(edit.stdout).hookSpecificOutput.additionalContext, /Load dagents:ui-ux/);
  const failing = runHook(w, 'edit', editInput(w, `${w.repo}/src/App.tsx`, 'a8-2'), { env: { DAGENTS_FAIL_AT: 'edit-before-output' } });
  assert.match(failing.stderr, new RegExp(`^dagents hook edit ${p.version.replace(/\./g, '\\.')}: internal error: `, 'm'));
  const { w: sw, session, input } = stopWorld(p, { turnEnd: true, ui: true });
  assert.ok(existsSync(`${sw.home}/.claude/dagents/sessions/turns/${session}`), 'the stamp is under ~/.claude/dagents');
  const stop = runHook(sw, 'stop', input);
  const value = parse(stop.stdout);
  assert.match(value.systemMessage, /dagents/);
  assert.ok(existsSync(`${sw.home}/.claude/dagents`));
  const log = spawnLog(sw, 'stop', input);
  assert.ok(log.programs.length >= 1, 'DAGENTS_SPAWN_LOG_FOR_TEST is read');
});
