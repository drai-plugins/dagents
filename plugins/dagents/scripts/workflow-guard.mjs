#!/usr/bin/env node
// workflow-guard.mjs --host claude|codex [--self <name>] [--hook session-start]
//
// dforge and dagents each own a whole workflow: their hooks, skills and state
// collide when both run in one session. This check reads the host's own
// settings to find which of them are active and, as a SessionStart hook, tells
// the user and the model when more than one is. A plugin may come from either
// marketplace, and two copies of one collide too.
//
// Exit: 0 at most one active (or a file could not be read: fail open), 3 two
// or more, 2 bad usage. It never writes a settings file or the install record.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIBLINGS = ['dforge', 'dagents'];
// The marketplace of today first: a self that no file names is one from there.
const MARKETPLACE = 'drai-plugins';
const PLUGINS = [
  ...SIBLINGS.map(name => plugin(name, MARKETPLACE)),
  ...SIBLINGS.map(name => plugin(name, 'darkraise')),
];
const MARKER_DAYS = 7;
const USAGE = 'usage: workflow-guard.mjs --host claude|codex [--self <name>] [--hook session-start]';

function plugin(name, marketplace) {
  return { name, marketplace, id: `${name}@${marketplace}` };
}

class Unreadable extends Error {}

// The hook's marker, once known, so a failure can clear it as no conflict does.
let hookMarker = null;

function parseArgs(argv) {
  const options = { host: null, self: null, hook: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!['--host', '--self', '--hook'].includes(flag) || value === undefined) return null;
    options[flag.slice(2)] = value;
    index += 1;
  }
  if (!['claude', 'codex'].includes(options.host)) return null;
  if (options.self !== null && !SIBLINGS.includes(options.self)) return null;
  if (options.hook !== null && options.hook !== 'session-start') return null;
  return options;
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw new Unreadable(`${file}: ${error.message}`);
  }
}

function readJson(file) {
  const text = readText(file);
  if (text === null) return null;
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Unreadable(`${file}: ${error.message}`);
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Unreadable(`${file}: not a JSON object`);
  return data;
}

function samePath(a, b) {
  const real = file => {
    try {
      return realpathSync.native(file);
    } catch {
      return resolve(file);
    }
  };
  const x = real(a);
  const y = real(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

function managedDefault() {
  if (process.platform === 'darwin') return '/Library/Application Support/ClaudeCode';
  if (process.platform === 'win32') return 'C:\\Program Files\\ClaudeCode';
  return '/etc/claude-code';
}

function projectDir(env) {
  if (env.WORKFLOW_GUARD_PROJECT_DIR) return env.WORKFLOW_GUARD_PROJECT_DIR;
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  // Inside the 5 s every caller gives the whole check.
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] });
  return top.status === 0 && top.stdout.trim() ? top.stdout.trim() : process.cwd();
}

const enabledIn = settings => (settings && settings.enabledPlugins && typeof settings.enabledPlugins === 'object' && !Array.isArray(settings.enabledPlugins) ? settings.enabledPlugins : {});

// The managed file first, then every visible *.json drop-in in name order,
// each later one replacing the keys it sets.
function managedPlugins(dir) {
  const merged = { ...enabledIn(readJson(join(dir, 'managed-settings.json'))) };
  const dropins = join(dir, 'managed-settings.d');
  let names = [];
  try {
    names = readdirSync(dropins).filter(name => name.endsWith('.json') && !name.startsWith('.')).sort();
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw new Unreadable(`${dropins}: ${error.message}`);
  }
  for (const name of names) Object.assign(merged, enabledIn(readJson(join(dropins, name))));
  return merged;
}

function installedHere(record, id, project) {
  const installs = record?.plugins?.[id];
  if (!Array.isArray(installs)) return false;
  return installs.some(install => install && (install.scope === 'user' || install.scope === 'managed'
    || ((install.scope === 'project' || install.scope === 'local') && typeof install.projectPath === 'string' && samePath(install.projectPath, project))));
}

function claudeActive(env) {
  const claudeDir = env.WORKFLOW_GUARD_CLAUDE_DIR || env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
  const managedDir = env.WORKFLOW_GUARD_MANAGED_DIR || managedDefault();
  const project = projectDir(env);
  const scopes = [
    ['managed', managedPlugins(managedDir)],
    ['local', enabledIn(readJson(join(project, '.claude', 'settings.local.json')))],
    ['project', enabledIn(readJson(join(project, '.claude', 'settings.json')))],
    ['user', enabledIn(readJson(join(claudeDir, 'settings.json')))],
  ];
  const installs = readJson(join(claudeDir, 'plugins', 'installed_plugins.json'));
  const active = [];
  for (const candidate of PLUGINS) {
    const { id } = candidate;
    if (!installedHere(installs, id, project)) continue;
    const decided = scopes.find(([, plugins]) => typeof plugins[id] === 'boolean');
    if (!decided) active.push({ ...candidate, scope: 'default' });
    else if (decided[1][id]) active.push({ ...candidate, scope: decided[0] });
  }
  return active;
}

// The subset of TOML Codex's config uses for plugins: [plugins."<id>"] tables
// holding an enabled boolean. Any other line is skipped.
function tomlPlugins(file) {
  const text = readText(file);
  const plugins = {};
  if (text === null) return plugins;
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const table = line.match(/^\[\s*plugins\s*\.\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))\s*\]$/);
    if (table) {
      current = table[1] ?? table[2] ?? table[3];
      continue;
    }
    if (line === '[plugins]') { current = '@plugins'; continue; }
    if (current === '@plugins') {
      const inline = line.match(/^["']([^"']+)["']\s*=\s*\{\s*enabled\s*=\s*(true|false)\s*,?\s*\}$/);
      if (inline) plugins[inline[1]] = inline[2] === 'true';
    }
    if (line.startsWith('[')) {
      current = null;
      continue;
    }
    const enabled = line.match(/^enabled\s*=\s*(true|false)$/);
    if (current !== null && enabled) plugins[current] = enabled[1] === 'true';
  }
  return plugins;
}

// Let Codex parse its complete TOML configuration and installation records.
// A supplied fixture is the same JSON contract, without invoking the client.
function codexInstalled(env) {
  try {
    const result = env.WORKFLOW_GUARD_CODEX_LIST
      ? JSON.parse(readText(env.WORKFLOW_GUARD_CODEX_LIST) || 'null')
      : (() => {
        const call = spawnSync('codex', ['plugin', 'list', '--json'],
          { env, cwd: projectDir(env), encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] });
        if (call.error || call.status !== 0) return null;
        return JSON.parse(call.stdout);
      })();
    return Array.isArray(result?.installed) ? result.installed : null;
  } catch { return null; }
}

function codexActive(env) {
  const scopes = [
    ['project', tomlPlugins(join(projectDir(env), '.codex', 'config.toml'))],
    ['user', tomlPlugins(join(env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml'))],
  ];
  const installed = codexInstalled(env);
  const active = [];
  for (const candidate of PLUGINS) {
    const { name, marketplace, id } = candidate;
    if (installed !== null) {
      if (installed.find(item => item.pluginId === id)?.enabled === true) active.push({ ...candidate, scope: 'effective' });
      continue;
    }
    if (!existsSync(join(env.CODEX_HOME || join(homedir(), '.codex'), 'plugins', 'cache', marketplace, name))) continue;
    const decided = scopes.find(([, plugins]) => typeof plugins[id] === 'boolean');
    if (decided && decided[1][id]) active.push({ ...candidate, scope: decided[0] });
  }
  return active;
}

// An installed copy runs from <home>/plugins/cache/<marketplace>/<name>/…; one
// loaded from a folder says nothing about its marketplace.
function ownMarketplace(self) {
  const [, marketplace, name] = fileURLToPath(import.meta.url).match(/[\\/]plugins[\\/]cache[\\/]([^\\/]+)[\\/]([^\\/]+)[\\/]/) ?? [];
  return name === self ? marketplace : undefined;
}

function activePlugins(env, options) {
  const found = options.host === 'claude' ? claudeActive(env) : codexActive(env);
  if (options.self) {
    // This session's plugin keeps the scope that enables it, so its disable
    // steps are the real ones; 'self' when nothing found enables it.
    const own = ownMarketplace(options.self);
    const self = found.find(entry => entry.name === options.self && (own === undefined || entry.marketplace === own));
    if (self) self.self = true;
    else found.push({ ...plugin(options.self, own ?? MARKETPLACE), scope: 'self', self: true });
  }
  return found.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function disableSteps({ id, scope }, host) {
  if (host === 'codex') return [`set enabled = false under [plugins."${id}"] in the Codex config.toml that enables it`];
  if (scope === 'managed') return [`${id} is enabled by managed settings; ask your administrator to disable it`];
  const steps = [`claude plugin disable ${id} --scope local`];
  if (scope === 'user' || scope === 'project') steps.push(`claude plugin disable ${id} --scope ${scope}`);
  return steps;
}

function conflictBlock(active, host) {
  const names = active.map(entry => `${entry.id} (${entry.self ? 'this session' : entry.scope})`);
  const lines = [
    `Workflow plugins conflict: ${names.join(', ')} are enabled together. Each owns a whole workflow, so only one may be enabled. Keep one and disable the others:`,
  ];
  for (const entry of active) lines.push(`- ${entry.id}: ${disableSteps(entry, host).join(', then ')}`);
  lines.push('Then start a new session.');
  return lines.join('\n');
}

const markerName = session => session.replace(/[^A-Za-z0-9]/g, '-');

function pruneMarkers(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  const cutoff = Date.now() - MARKER_DAYS * 86400 * 1000;
  for (const name of names) {
    const file = join(dir, name);
    try {
      if (statSync(file).mtimeMs < cutoff) rmSync(file, { force: true });
    } catch {
      // Gone already, or not ours to remove.
    }
  }
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function hookRun(env, options) {
  const text = readStdin();
  let event = {};
  if (text.trim()) {
    try {
      event = JSON.parse(text);
    } catch (error) {
      throw new Unreadable(`the hook event on stdin is not JSON: ${error.message}`);
    }
  }
  const session = typeof event?.session_id === 'string' ? event.session_id : '';
  const markers = env.CLAUDE_PLUGIN_DATA ? join(env.CLAUDE_PLUGIN_DATA, 'workflow-guard') : null;
  if (markers) pruneMarkers(markers);
  const marker = markers && session ? join(markers, markerName(session)) : null;
  hookMarker = marker;
  const active = activePlugins(env, options);
  if (active.length < 2) {
    if (marker) rmSync(marker, { force: true });
    return 0;
  }
  const block = conflictBlock(active, options.host);
  const others = active.map(entry => entry.id).join(', ');
  const relay = `Show the block above to the user as it is, before anything else. Until only one of ${others} is enabled, use no skill, command or agent of any of them.`;
  process.stdout.write(`${JSON.stringify({ systemMessage: block, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: `${block}\n\n${relay}` } })}\n`);
  if (marker) {
    try {
      mkdirSync(markers, { recursive: true });
      writeFileSync(marker, `${new Date().toISOString()}\n`);
    } catch (error) {
      process.stderr.write(`workflow-guard: the stand-down marker could not be written, so this plugin's other hooks keep running: ${String(error?.message ?? error).split('\n')[0]}\n`);
    }
  }
  return 3;
}

function main(argv, env) {
  const options = parseArgs(argv);
  if (!options) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    if (options.hook) return hookRun(env, options);
    const active = activePlugins(env, options);
    for (const entry of active) process.stdout.write(`${entry.id} ${entry.self ? 'self' : entry.scope}\n`);
    return active.length >= 2 ? 3 : 0;
  } catch (error) {
    process.stderr.write(`workflow-guard: ${String(error?.message ?? error).split('\n')[0]}\n`);
    if (hookMarker) {
      try {
        rmSync(hookMarker, { force: true });
      } catch {
        // A marker that cannot be removed must not turn the fail-open into a crash.
      }
    }
    return 0;
  }
}

process.exitCode = main(process.argv.slice(2), process.env);
