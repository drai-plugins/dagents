import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const name = 'dagents';
const plugin = fileURLToPath(new URL(`../../plugins/${name}/`, import.meta.url));
function world(t) {
  // The long name: Windows hands out TEMP in its 8.3 form, git prints the long one.
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'statusline-')));
  const cwd = path.join(home, 'repo'); fs.mkdirSync(cwd);
  const children = [];
  // Hooks run in the order registered, and Windows refuses to remove a live process's working directory.
  t.after(async () => {
    await Promise.all(children.map(child => child.exitCode !== null || child.signalCode !== null ? null
      : new Promise(resolve => { child.once('exit', resolve); child.kill(); })));
    fs.rmSync(home, { recursive: true, force: true });
  });
  const env = { ...process.env, HOME: home, CODEX_THREAD_ID: 'native-a', CODEX_HOME: path.join(home, 'codex') };
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID', 'CLAUDE_CONFIG_DIR']) delete env[k];
  const run = (cmd, args, dir = cwd, extra = {}) => spawnSync(cmd, args, { cwd: dir, env: { ...env, ...extra }, encoding: 'utf8', timeout: 20000 });
  const git = (...args) => { const r = run('git', args); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git('init', '-q'); git('config', 'user.name', 'Test'); git('config', 'user.email', 'test@example.invalid'); git('commit', '--allow-empty', '-qm', 'fixture');
  const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
  const state = path.join(cwd, `.${name}`);
  const plan = put(path.join(cwd, `docs/${name}/plans/demo.md`), '# Demo\n\n### Task 1: First\n### Task 2: Second\n```md\n### Task 99: Example\n```\n');
  const ledger = put(path.join(state, 'sdd/demo/progress.md'), `# SDD ledger — plan: docs/${name}/plans/demo.md\nTask 1: complete — verified\nTask 2: implementer inline (assigned; base abcdef0)\n`);
  const call = (args = [], dir = cwd, extra) => run('bash', [path.join(plugin, 'scripts/codex-statusline'), ...args], dir, extra);
  return { home, cwd, state, plan, ledger, call, put, git, env, children };
}
function client(t, w) {
  const child = spawn(process.execPath, [path.join(plugin, 'scripts/lib/codex-statusline.mjs')], { cwd: w.cwd, env: { ...w.env, PWD: w.home }, stdio: ['pipe', 'pipe', 'pipe'] });
  let seq = 0, buffer = '', errors = ''; const pending = new Map();
  child.stderr.on('data', chunk => { errors += chunk; });
  child.stdout.on('data', chunk => {
    buffer += chunk;
    while (buffer.includes('\n')) {
      const index = buffer.indexOf('\n'), line = buffer.slice(0, index); buffer = buffer.slice(index + 1);
      const reply = JSON.parse(line); const callback = pending.get(reply.id);
      if (callback) { pending.delete(reply.id); callback.resolve(reply); }
    }
  });
  child.on('exit', () => { for (const p of pending.values()) p.reject(new Error(`provider exited: ${errors}`)); pending.clear(); });
  w.children.push(child);
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; const timer = setTimeout(() => { pending.delete(id); reject(new Error(`MCP ${method} timed out`)); }, 6000);
    pending.set(id, { resolve: x => { clearTimeout(timer); resolve(x); }, reject: e => { clearTimeout(timer); reject(e); } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const read = async (cwd = w.cwd, id = 'native-a', extra = {}) => {
    const state = { app: { cli_version: '0.175.0' }, thread: { id, workspace: { cwd }, model: { display_name: 'Test model' }, agent: { state: 'working' }, usage: { context: { used_percentage: 42 } } }, ...extra };
    const reply = await call('resources/read', { uri: `ui://${name}/statusline`, _meta: { 'com.openai/codex-statusline-state': state } });
    assert.ok(reply.result, JSON.stringify(reply));
    assert.equal(reply.result.contents.length, 1); assert.equal(reply.result.contents[0].mimeType, 'application/json');
    return JSON.parse(reply.result.contents[0].text);
  };
  return { call, read, child };
}
const leaves = node => typeof node === 'string' ? node : (node?.children || []).map(leaves).join(' ');
test('MCP discovers the native footer and renders only the displayed workspace', async t => {
  const w = world(t); const c = client(t, w);
  assert.equal((await c.call('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  const tools = (await c.call('tools/list')).result.tools;
  assert.deepEqual(tools[0]._meta['openai/ui'].entrypoints, [{ type: 'statusline', resourceUri: `ui://${name}/statusline` }]);
  let tree = await c.read(); assert.equal(tree.type, 'col');
  assert.match(leaves(tree), /Test model.*working.*Context 42%/);
  assert.match(leaves(tree), /No plan selected/);
  assert.equal(fs.existsSync(path.join(w.state, 'cockpit')), false);
  tree = await c.read(w.home, 'other'); assert.match(leaves(tree), /Workflow unavailable/);
  assert.doesNotMatch(leaves(tree), /Changed 2/);
  assert.equal((await c.call('resources/read', { uri: 'ui://wrong' })).error.code, -32602);
  assert.equal((await c.call('unknown')).error.code, -32601);
  tree = await c.read(w.cwd, 'native-a', { app: { cli_version: '0.150.0' } });
  assert.equal(typeof tree, 'string');
});
test('plan bindings survive provider restart, remain thread scoped and refresh progress', async t => {
  const w = world(t);
  assert.equal(w.call(['--select-plan', w.plan]).status, 0);
  const c = client(t, w);
  assert.match(leaves(await c.read()), /Tasks 1\/2 complete/);
  assert.match(leaves(await c.read(w.cwd, 'native-b')), /No plan selected/);
  fs.appendFileSync(w.ledger, 'Task 2: waiting — Choose target\n');
  assert.match(leaves(await c.read()), /1 question/);
  fs.appendFileSync(w.ledger, 'Task 2: complete\n');
  assert.match(leaves(await c.read()), /Tasks 2\/2 complete/);
  const restarted = client(t, w); assert.match(leaves(await restarted.read()), /Tasks 2\/2 complete/);
  assert.equal(w.call(['--clear-plan']).status, 0);
  assert.match(leaves(await c.read()), /No plan selected/);
});
test('plan selection refuses tracked files and output symlinks', t => {
  const w = world(t);
  const key = crypto.createHash('sha256').update('native-a').digest('hex').slice(0, 32);
  const file = w.put(path.join(w.state, 'statusline', `${key}.json`), 'preserve');
  w.git('add', '-f', file);
  assert.equal(w.call(['--select-plan', w.plan]).status, 2);
  assert.equal(w.call(['--clear-plan']).status, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), 'preserve');
  w.git('rm', '--cached', '-f', file);
  fs.rmSync(file);
  const victim = w.put(path.join(w.home, 'victim'), 'unchanged');
  try { fs.symlinkSync(victim, file); }
  catch (error) { if (process.platform === 'win32') { t.skip(error.message); return; } throw error; }
  assert.equal(w.call(['--select-plan', w.plan]).status, 2);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'unchanged');
});
test('invalid stored selection fails closed and native metrics remain available', async t => {
  const w = world(t); assert.equal(w.call(['--select-plan', w.plan]).status, 0);
  const dir = path.join(w.state, 'statusline');
  const file = fs.readdirSync(dir).find(n => n.endsWith('.json'));
  fs.writeFileSync(path.join(dir, file), 'PRIVATE_INVALID_JSON');
  const c = client(t, w); const output = leaves(await c.read());
  assert.match(output, /Workflow unavailable.*Test model.*Context 42%/);
  assert.doesNotMatch(output, /PRIVATE_INVALID|Tasks 1\/2/);
});
test('optional metrics and untrusted text stay bounded without invented values', async t => {
  const w = world(t); const c = client(t, w);
  const tree = await c.read(w.cwd, 'native-a', { thread: { id: 'native-a', workspace: { cwd: w.cwd }, model: { display_name: '\x1b[31m' + 'x'.repeat(10000) }, usage: {} }, account: { rate_limits: [{ limit_name: 'Daily', primary_limit: { used_percent: 120 } }] } });
  const text = leaves(tree); assert.doesNotMatch(text, /\x1b/); assert.doesNotMatch(text, /Context 0|undefined|NaN/);
  assert.match(text, /Context unavailable/); assert.match(text, /Daily 120% used/); assert.ok(JSON.stringify(tree).length < 16000);
});
test('manifest supplies a plugin-relative MCP server without Claude hooks', t => {
  const manifest = JSON.parse(fs.readFileSync(path.join(plugin, '.codex-plugin/plugin.json')));
  const config = JSON.parse(fs.readFileSync(path.join(plugin, manifest.mcpServers)));
  const server = config.mcpServers[`${name}-statusline`];
  assert.equal(server.command, 'node'); assert.equal(server.cwd, '.');
  assert.ok(fs.existsSync(path.join(plugin, server.args[0])));
  assert.equal(fs.existsSync(path.join(plugin, 'scripts/codex-cockpit')), false);
});
test('JSON inspection has no output writes and no plan is silently selected', t => {
  const w = world(t);
  w.put(path.join(path.dirname(w.plan), 'completed.md'), '# Index');
  fs.mkdirSync(path.join(path.dirname(w.plan), 'directory.md'));
  const r = w.call(['--json']); assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.plan, null); assert.ok(data.plans.includes(w.plan));
  assert.equal(data.plans.length, 1);
  assert.equal(fs.existsSync(path.join(w.state, 'cockpit')), false);
  assert.equal(data.telemetry, null);
  assert.equal(w.call(['--json', '--plan', 'missing.md']).status, 2);
  assert.equal(w.call(['--unexpected']).status, 2);
});
test('change count includes each file in an untracked directory', t => {
  const w = world(t);
  w.put(path.join(w.cwd, 'new/first.txt'), 'first');
  w.put(path.join(w.cwd, 'new/second.txt'), 'second');
  const r = w.call(['--json']); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).repository.changedFiles, 4);
});
test("a linked checkout uses its plan's ledger and never another checkout's questions", t => {
  const w = world(t);
  w.git('add', 'docs'); w.git('commit', '-qm', 'plan');
  const linked = path.join(w.home, 'linked'); w.git('worktree', 'add', '-qb', 'linked', linked);
  const localPlan = path.join(linked, `docs/${name}/plans/demo.md`);
  w.put(path.join(linked, `.${name}/sdd/demo/progress.md`), `# SDD ledger — plan: docs/${name}/plans/demo.md\nTask 2: complete\n`);
  w.put(path.join(w.state, 'handoff/demo.md'), '## Open questions\n- PRIMARY ONLY\n');
  const r = w.call(['--plan', localPlan, '--json'], linked); assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout); assert.equal(data.repository.branch, 'linked');
  assert.equal(data.plan.tasks.find(x => x.id === '2').state, 'complete');
  assert.doesNotMatch(r.stdout, /PRIMARY ONLY/);
  assert.equal(w.call(['--plan', localPlan, '--json']).status, 2, 'a sibling checkout plan cannot use current-checkout state');
});
test('missing or malformed ledgers never claim completion', t => {
  const w = world(t); fs.writeFileSync(w.ledger, '# SDD ledger — plan: another.md\nTask 1: complete\n');
  w.put(path.join(w.state, 'handoff/demo.md'), '## Open questions\n- OTHER PLAN QUESTION\n');
  w.put(path.join(w.state, 'sdd/demo/report.md'), 'OTHER PLAN REPORT');
  const r = w.call(['--plan', w.plan, '--json']); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).plan.tasks.filter(x => x.state === 'complete').length, 0);
  assert.deepEqual(JSON.parse(r.stdout).questions, []);
  assert.deepEqual(JSON.parse(r.stdout).reports, []);
  fs.writeFileSync(w.ledger, '# invalid ledger\nTask 1: complete');
  let data = JSON.parse(w.call(['--plan', w.plan, '--json']).stdout);
  assert.ok(data.warnings.length); assert.equal(data.plan.tasks[0].state, 'unrecorded');
  fs.writeFileSync(w.ledger, 'x'.repeat(1024 * 1024 + 1));
  data = JSON.parse(w.call(['--plan', w.plan, '--json']).stdout);
  assert.ok(data.warnings.some(x => /1 MiB/.test(x))); assert.deepEqual(data.handoffs, []);
});
test('selected files outside the project are rejected', t => {
  const w = world(t); const foreign = w.put(path.join(w.home, 'elsewhere/demo.md'), '# Foreign');
  assert.equal(w.call(['--plan', foreign, '--json']).status, 2);
});
test('current ledger questions and review transitions are visible; old questions do not return', t => {
  const w = world(t);
  fs.appendFileSync(w.ledger, 'Task 2: waiting — Which target should Codex use?\n');
  let r = w.call(['--plan', w.plan, '--json']); assert.equal(r.status, 0, r.stderr);
  let data = JSON.parse(r.stdout); assert.ok(data.questions.some(q => q.question === 'Which target should Codex use?' && q.source === w.ledger));
  fs.appendFileSync(w.ledger, 'Task 2: awaiting group review\n');
  r = w.call(['--plan', w.plan, '--json']); data = JSON.parse(r.stdout);
  assert.deepEqual(data.questions, []); assert.equal(data.plan.tasks[1].state, 'awaiting-review');
});
test('execution handoff questions are included once and require ledger identity', t => {
  const w = world(t);
  w.put(path.join(w.state, 'sdd/demo/handoff.md'), '## Open questions\n- Choose deployment target\n');
  let r = w.call(['--json', '--plan', w.plan]); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).questions.length, 1);
  w.put(path.join(w.state, 'handoff/demo.md'), '## Open questions\n- Choose deployment target\n');
  r = w.call(['--json', '--plan', w.plan]); assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).questions.length, 1);
  fs.unlinkSync(w.ledger);
  r = w.call(['--json', '--plan', w.plan]); assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).questions, []);
  assert.deepEqual(JSON.parse(r.stdout).handoffs, []);
});
