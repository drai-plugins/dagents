// workflow-guard.mjs: which copies of dforge and dagents are on together, in
// Claude Code and in Codex, and from which of their two marketplaces.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const guard = fileURLToPath(new URL('../../plugins/dagents/scripts/workflow-guard.mjs', import.meta.url));

function world(t) {
  const dir = mkdtempSync(join(tmpdir(), 'guard-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claude = join(dir, 'claude'); const managed = join(dir, 'managed'); const project = join(dir, 'project'); const codex = join(dir, 'codex'); const data = join(dir, 'data');
  for (const d of [claude, managed, join(project, '.claude'), join(project, '.codex'), codex, data, join(claude, 'plugins')]) mkdirSync(d, { recursive: true });
  const json = (file, value) => writeFileSync(file, JSON.stringify(value));
  const installs = (entries) => json(join(claude, 'plugins/installed_plugins.json'), { version: 2, plugins: entries });
  const userInstall = (name, marketplace = 'darkraise') => ({ [`${name}@${marketplace}`]: [{ scope: 'user', installPath: '/x', version: '1' }] });
  const env = { ...process.env, WORKFLOW_GUARD_CLAUDE_DIR: claude, WORKFLOW_GUARD_MANAGED_DIR: managed, WORKFLOW_GUARD_PROJECT_DIR: project, CODEX_HOME: codex, CLAUDE_PLUGIN_DATA: data, WORKFLOW_GUARD_CODEX_LIST: join(dir, "native-list.json") };
  const run = (args, input, script = guard) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env, input, timeout: 30000 });
  return { env, dir, claude, managed, project, codex, data, json, installs, userInstall, run };
}

test('one or no workflow plugin is no conflict; two are', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true, 'dagents@darkraise': false } });
  const one = w.run(['--host', 'claude']);
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout, 'dforge@darkraise user\n');
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true, 'dagents@darkraise': true } });
  const two = w.run(['--host', 'claude']);
  assert.equal(two.status, 3);
  assert.equal(two.stdout, 'dagents@darkraise user\ndforge@darkraise user\n');
});

test('scope precedence, defaults and installs decide what is active', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents'), 'dforge@drai-plugins': [{ scope: 'project', projectPath: '/elsewhere', installPath: '/x', version: '1' }] });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true, 'dagents@darkraise': true, 'dforge@drai-plugins': true } });
  w.json(join(w.project, '.claude/settings.json'), { enabledPlugins: { 'dagents@darkraise': false } });
  assert.equal(w.run(['--host', 'claude']).stdout, 'dforge@darkraise user\n', 'project false wins; the other copy is installed for another project');
  w.json(join(w.claude, 'settings.json'), {});
  assert.equal(w.run(['--host', 'claude']).stdout, 'dforge@darkraise default\n', 'installed with no entry anywhere is enabled');
  w.json(join(w.managed, 'managed-settings.json'), { enabledPlugins: { 'dforge@darkraise': false } });
  w.json(join(w.project, '.claude/settings.local.json'), { enabledPlugins: { 'dforge@darkraise': true } });
  assert.equal(w.run(['--host', 'claude']).stdout, '', 'managed false overrides every scope');
});

test('a project or local install for this project, under any spelling of its path, is active', t => {
  const w = world(t);
  const link = join(w.dir, 'link');
  symlinkSync(w.project, link, 'dir');
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true, 'dagents@darkraise': true } });
  for (const [scope, projectPath] of [['project', w.project], ['local', w.project], ['project', link], ['local', `${w.project}/`]]) {
    w.installs({ ...w.userInstall('dforge'), 'dagents@darkraise': [{ scope, projectPath, installPath: '/x', version: '1' }] });
    const out = w.run(['--host', 'claude']);
    assert.deepEqual([out.status, out.stdout], [3, 'dagents@darkraise user\ndforge@darkraise user\n'], `${scope} install at ${projectPath}`);
  }
});

test('a managed drop-in overrides the managed file, and local settings override project settings', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true, 'dagents@darkraise': true } });
  w.json(join(w.project, '.claude/settings.json'), { enabledPlugins: { 'dagents@darkraise': true } });
  w.json(join(w.project, '.claude/settings.local.json'), { enabledPlugins: { 'dagents@darkraise': false } });
  assert.equal(w.run(['--host', 'claude']).stdout, 'dforge@darkraise user\n', 'local false wins over project true');
  rmSync(join(w.project, '.claude/settings.local.json'));
  w.json(join(w.managed, 'managed-settings.json'), { enabledPlugins: { 'dforge@darkraise': true } });
  mkdirSync(join(w.managed, 'managed-settings.d'));
  w.json(join(w.managed, 'managed-settings.d/10-off.json'), { enabledPlugins: { 'dforge@darkraise': false } });
  assert.equal(w.run(['--host', 'claude']).stdout, 'dagents@darkraise project\n', 'a drop-in false wins over the managed file');
});

test('a hook run that cannot read its inputs clears the session marker and stays silent on stdout', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  const marker = join(w.data, 'workflow-guard', 's-1');
  mkdirSync(join(w.data, 'workflow-guard'), { recursive: true });
  writeFileSync(marker, 'earlier conflict\n');
  writeFileSync(join(w.claude, 'settings.json'), '{ not json');
  const out = w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], JSON.stringify({ session_id: 's-1' }));
  assert.deepEqual([out.status, out.stdout], [0, '']);
  assert.equal(out.stderr.trim().split('\n').length, 1);
  assert.match(out.stderr, /^workflow-guard: /);
  assert.equal(existsSync(marker), false, 'the failed check leaves no stand-down behind');
});

test('a hook run whose marker cannot be removed still fails open', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  mkdirSync(join(w.data, 'workflow-guard', 's-3'), { recursive: true });
  writeFileSync(join(w.claude, 'settings.json'), '{ not json');
  const out = w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], JSON.stringify({ session_id: 's-3' }));
  assert.deepEqual([out.status, out.stdout], [0, '']);
  assert.equal(out.stderr.trim().split('\n').length, 1);
  assert.match(out.stderr, /^workflow-guard: /);
});

test('the conflict block tells a managed self how to disable it', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  w.json(join(w.managed, 'managed-settings.json'), { enabledPlugins: { 'dagents@darkraise': true } });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true } });
  const out = w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], JSON.stringify({ session_id: 's-4' }));
  assert.equal(out.status, 3, out.stderr);
  const message = JSON.parse(out.stdout).systemMessage;
  assert.ok(message.includes('- dagents@darkraise: dagents@darkraise is enabled by managed settings; ask your administrator to disable it'), message);
  assert.ok(message.includes('dagents@darkraise (this session)'), message);
  assert.ok(!message.includes('claude plugin disable dagents@darkraise --scope local'), message);
});

test('a marker that cannot be written still announces the conflict', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true, 'dagents@darkraise': true } });
  writeFileSync(join(w.data, 'workflow-guard'), 'a file where the marker directory belongs\n');
  const out = w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], JSON.stringify({ session_id: 's-2' }));
  assert.equal(out.status, 3);
  assert.match(JSON.parse(out.stdout).systemMessage, /dforge@darkraise/);
  assert.match(out.stderr, /^workflow-guard: the stand-down marker could not be written/);
});

test('a malformed file gives one diagnostic and no conflict', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  writeFileSync(join(w.claude, 'settings.json'), '{ not json');
  const out = w.run(['--host', 'claude']);
  assert.equal(out.status, 0);
  assert.equal(out.stderr.trim().split('\n').length, 1);
  assert.match(out.stderr, /^workflow-guard: /);
});

test('the session-start hook returns the block for the user and the model, and keeps its marker in step', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dforge', 'drai-plugins') });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true } });
  w.json(join(w.project, '.claude/settings.json'), { enabledPlugins: { 'dforge@drai-plugins': true } });
  const event = JSON.stringify({ session_id: 'ab/c 1', hook_event_name: 'SessionStart', source: 'startup' });
  const marker = join(w.data, 'workflow-guard', 'ab-c-1');
  const hit = w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], event);
  assert.equal(hit.status, 3);
  const out = JSON.parse(hit.stdout);
  for (const text of [out.systemMessage, out.hookSpecificOutput.additionalContext]) {
    for (const id of ['dagents@drai-plugins', 'dforge@darkraise', 'dforge@drai-plugins']) assert.ok(text.includes(id), id);
    assert.ok(text.indexOf('claude plugin disable dforge@darkraise --scope local') < text.indexOf('claude plugin disable dforge@darkraise --scope user'));
    assert.match(text, /claude plugin disable dforge@drai-plugins --scope project/);
  }
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.ok(existsSync(marker));
  const [old, other] = ['stale', 'another-session'].map(name => join(w.data, 'workflow-guard', name));
  for (const one of [old, other]) writeFileSync(one, '');
  const past = (Date.now() - 8 * 86400 * 1000) / 1000;
  utimesSync(old, past, past);
  w.json(join(w.project, '.claude/settings.json'), { enabledPlugins: { 'dforge@drai-plugins': false } });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': false } });
  const clear = w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], event);
  assert.deepEqual([clear.status, clear.stdout], [0, '']);
  assert.equal(existsSync(marker), false, 'no conflict deletes the marker');
  assert.ok(existsSync(other), 'the marker of another session stays');
  assert.equal(existsSync(old), false, 'markers older than seven days are pruned');
});

test('the guard writes no settings file and no install record', t => {
  const w = world(t);
  w.installs({ ...w.userInstall('dforge'), ...w.userInstall('dagents') });
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true, 'dagents@darkraise': true } });
  const snapshot = () => [join(w.claude, 'settings.json'), join(w.claude, 'plugins/installed_plugins.json'), join(w.project, '.claude/settings.json')]
    .map(f => existsSync(f) ? `${statSync(f).mtimeMs}:${readFileSync(f, 'utf8')}` : 'absent');
  const before = snapshot();
  w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], JSON.stringify({ session_id: 's' }));
  w.run(['--host', 'claude']);
  assert.deepEqual(snapshot(), before);
});

test('Codex reads config.toml and never combines hosts', t => {
  const w = world(t);
  for (const name of ['dforge', 'dagents']) mkdirSync(join(w.codex, 'plugins/cache/darkraise', name), { recursive: true });
  writeFileSync(join(w.codex, 'config.toml'), '[plugins."dforge@darkraise"]\nenabled = true\n\n[plugins."dagents@darkraise"]\nenabled = true\n');
  assert.equal(w.run(['--host', 'codex']).status, 3);
  writeFileSync(join(w.project, '.codex/config.toml'), '[plugins."dagents@darkraise"]\nenabled = false\n');
  assert.equal(w.run(['--host', 'codex']).status, 0, 'the project file wins');
  writeFileSync(join(w.codex, 'config.toml'), '[plugins."dagents@darkraise"]\nenabled = true\n');
  rmSync(join(w.project, '.codex/config.toml'));
  w.installs(w.userInstall('dforge'));
  w.json(join(w.claude, 'settings.json'), { enabledPlugins: { 'dforge@darkraise': true } });
  assert.equal(w.run(['--host', 'claude']).status, 0);
  assert.equal(w.run(['--host', 'codex']).status, 0);
  assert.equal(w.run([]).status, 2);
});

test('Codex: the installed list decides over the cached copies', t => {
  const w = world(t);
  const list = (...ids) => w.json(join(w.dir, 'native-list.json'), { installed: ids.map(pluginId => ({ pluginId, enabled: true })) });
  list('dforge@darkraise', 'dagents@darkraise');
  assert.equal(w.run(['--host', 'codex', '--self', 'dforge']).status, 3);
  list('dforge@darkraise');
  mkdirSync(join(w.codex, 'plugins/cache/darkraise/dagents/1'), { recursive: true });
  writeFileSync(join(w.codex, 'config.toml'), '[plugins."dagents@darkraise"]\nenabled = true\n');
  assert.equal(w.run(['--host', 'codex', '--self', 'dforge']).status, 0, 'the list leaves dagents out, so its cached copy and its key do not count');
});

// Every pair of marketplaces: the two plugins may come from either.
const MARKETPLACES = ['darkraise', 'drai-plugins'];
const PAIRS = MARKETPLACES.flatMap(a => MARKETPLACES.map(b => [`dagents@${a}`, `dforge@${b}`]));

test('Claude Code: dforge and dagents conflict from either marketplace', t => {
  for (const [dagents, dforge] of PAIRS) {
    const w = world(t);
    w.installs({ [dagents]: [{ scope: 'user' }], [dforge]: [{ scope: 'user' }] });
    w.json(join(w.claude, 'settings.json'), { enabledPlugins: { [dagents]: true, [dforge]: true } });
    const cli = w.run(['--host', 'claude']);
    assert.deepEqual([cli.status, cli.stdout], [3, `${dagents} user\n${dforge} user\n`], cli.stderr);
    const hook = w.run(['--host', 'claude', '--self', 'dagents', '--hook', 'session-start'], JSON.stringify({ session_id: 's' }));
    assert.equal(hook.status, 3, hook.stderr);
    const text = JSON.parse(hook.stdout).systemMessage;
    assert.ok(text.includes(`${dagents} (this session)`), text);
    assert.ok(text.includes(`claude plugin disable ${dforge} --scope local`), text);
    assert.ok(text.includes(`claude plugin disable ${dagents} --scope local`), text);
    w.json(join(w.claude, 'settings.json'), { enabledPlugins: { [dagents]: true, [dforge]: false } });
    assert.equal(w.run(['--host', 'claude', '--self', 'dagents']).status, 0);
  }
});

test('Codex: dforge and dagents conflict from either marketplace, by its list and by its config', t => {
  for (const [dagents, dforge] of PAIRS) {
    const w = world(t);
    const file = join(w.dir, 'native-list.json');
    w.json(file, { installed: [{ pluginId: dagents, enabled: true }, { pluginId: dforge, enabled: true }] });
    const listed = w.run(['--host', 'codex', '--self', 'dagents']);
    assert.deepEqual([listed.status, listed.stdout], [3, `${dagents} self\n${dforge} effective\n`], listed.stderr);
    rmSync(file);
    for (const id of [dagents, dforge]) mkdirSync(join(w.codex, 'plugins/cache', id.split('@')[1], id.split('@')[0]), { recursive: true });
    writeFileSync(join(w.codex, 'config.toml'), `[plugins."${dagents}"]\nenabled = true\n\n[plugins."${dforge}"]\nenabled = true\n`);
    const read = w.run(['--host', 'codex', '--self', 'dagents']);
    assert.deepEqual([read.status, read.stdout], [3, `${dagents} self\n${dforge} user\n`], read.stderr);
  }
});

test('Codex is asked for the plugins of every marketplace', { skip: process.platform === 'win32' && 'a script cannot stand in for codex there' }, t => {
  const w = world(t);
  const bin = join(w.dir, 'bin'); mkdirSync(bin);
  writeFileSync(join(bin, 'codex'), `#!/bin/sh\ncase "$*" in "plugin list --json") echo '{"installed":[{"pluginId":"dforge@darkraise","enabled":true},{"pluginId":"dagents@drai-plugins","enabled":true}]}' ;; *) exit 9 ;; esac\n`, { mode: 0o755 });
  const env = { ...w.env, PATH: `${bin}:${process.env.PATH}` }; delete env.WORKFLOW_GUARD_CODEX_LIST;
  const out = spawnSync(process.execPath, [guard, '--host', 'codex', '--self', 'dagents'], { encoding: 'utf8', env, timeout: 30000 });
  assert.deepEqual([out.status, out.stdout], [3, 'dagents@drai-plugins self\ndforge@darkraise effective\n'], out.stderr);
});

test('two copies of one plugin conflict, and each names itself by its own marketplace', t => {
  for (const [own, other] of [MARKETPLACES, [...MARKETPLACES].reverse()]) {
    const w = world(t);
    w.installs({ ...w.userInstall('dagents', own), ...w.userInstall('dagents', other) });
    w.json(join(w.claude, 'settings.json'), { enabledPlugins: { [`dagents@${own}`]: true, [`dagents@${other}`]: true } });
    const scripts = join(w.claude, 'plugins/cache', own, 'dagents/1.0.0/scripts'); mkdirSync(scripts, { recursive: true });
    const copy = join(scripts, 'workflow-guard.mjs'); copyFileSync(guard, copy);
    const out = w.run(['--host', 'claude', '--self', 'dagents'], '', copy);
    assert.equal(out.status, 3, out.stderr);
    assert.deepEqual(out.stdout.trim().split('\n').sort(), [`dagents@${own} self`, `dagents@${other} user`].sort());
    w.json(join(w.claude, 'settings.json'), { enabledPlugins: { [`dagents@${own}`]: true, [`dagents@${other}`]: false } });
    assert.equal(w.run(['--host', 'claude', '--self', 'dagents'], '', copy).status, 0);
  }
});
