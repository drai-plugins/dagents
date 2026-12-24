// The cockpit's own tests, which Claude Code's kit runs, and the check of its types:
//   node scripts/test-mod.mjs [--types] [--limit <seconds>]
// People download all of plugins/dagents, so the tests stand outside it, in tests/dagents/cockpit.
// Both runs work on a copy in which they lie in tests/ beside hooks/, as their imports expect.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'plugins/dagents');
const TESTS = join(ROOT, 'tests/dagents/cockpit');

function fail(words, code = 1) {
  console.error(`test-mod: ${words}`);
  process.exit(code);
}
let given;
try { given = parseArgs({ options: { types: { type: 'boolean', default: false }, limit: { type: 'string', default: '420' } } }).values; } catch (error) { fail(error.message, 2); }
const { types, limit } = given;
if (!(Number(limit) > 0)) fail('usage: node scripts/test-mod.mjs [--types] [--limit <seconds>]', 2);

const files = readdirSync(TESTS).filter(file => /\.test\.tsx?$/.test(file));
if (files.length === 0) fail('tests/dagents/cockpit has no test file (*.test.ts, *.test.tsx)');
// The tests that the files have at least: one in a loop counts once.
const counted = files.reduce((sum, file) => sum + (readFileSync(join(TESTS, file), 'utf8').match(/^[ \t]*test\(/gm)?.length ?? 0), 0);
if (types && !existsSync(join(PLUGIN, '.claude-plugin/types/tsconfig.json'))) fail('Claude Code lays the types into plugins/dagents/.claude-plugin/types when a session loads the plugin from this folder, and none has yet', 3);

const onWindows = process.platform === 'win32';
let child;
// Ends the program with the children it runs the files in: its tree on Windows, its process group elsewhere.
function end(signal) {
  if (!onWindows) { try { process.kill(-child.pid, signal); } catch {} }
  // Once it has ended, Windows may have given its number to another program.
  else if (child.exitCode === null) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { timeout: 10_000, stdio: 'ignore', windowsHide: true });
}
let cut;
function cutOff(by, code) {
  if (cut !== undefined) return;
  cut = code;
  console.error(`test-mod: cut off by ${by}`);
  end('SIGTERM');
  // Within the ten seconds after which CI's `timeout` kills this program outright.
  setTimeout(end, 5000, 'SIGKILL').unref();
}
// Before the copy is made: a signal that comes meanwhile waits until the program has started.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => cutOff(signal, 128 + constants.signals[signal]));

const dir = mkdtempSync(join(tmpdir(), 'test-mod-'));
// Unless this program is killed outright, its child ends with it, and then the copy goes.
process.on('exit', () => {
  if (child?.exitCode === null && child.signalCode === null) end('SIGKILL');
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const copy = join(dir, 'dagents');
cpSync(PLUGIN, copy, { recursive: true });
cpSync(TESTS, join(copy, 'tests'), { recursive: true });

// On Windows npm's programs are .cmd files, which start only through a shell, and npx.cmd finds itself only by a bare name.
const start = (program, args, env) => (onWindows
  ? spawn([program, ...args].map(one => (/^[\w.@-]+$/.test(one) ? one : `"${one}"`)).join(' '), { shell: true, windowsHide: true, env, stdio: ['ignore', 'pipe', 'inherit'] })
  : spawn(program, args, { detached: true, env, stdio: ['ignore', 'pipe', 'inherit'] }));
const started = Date.now();
if (types) child = start('npx', ['-y', '-p', 'typescript@5', 'tsc', '--noEmit', '--pretty', 'false', '-p', join(copy, '.claude-plugin/types/tsconfig.json')], process.env);
else {
  // A home of its own: the tests neither read nor change the settings of whoever runs them.
  const home = join(dir, 'home');
  mkdirSync(home);
  child = start(process.env.CLAUDE || 'claude', ['plugin', 'test', copy], { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, '.claude') });
}
setTimeout(cutOff, Number(limit) * 1000, `its limit of ${limit} s`, 124).unref();
let said = '';
child.stdout.on('data', chunk => { process.stdout.write(chunk); said += chunk; });
child.on('error', error => fail(error.message, 127));
child.on('exit', () => {
  // What the program left behind would hold its output open.
  end('SIGKILL');
  setTimeout(() => child.stdout.destroy(), 5000).unref();
});
child.on('close', (code, signal) => {
  const failed = cut ?? code ?? 128 + constants.signals[signal];
  if (types || failed !== 0) return void (process.exitCode = failed);
  const [ran, among] = (/^Ran (\d+) tests? across (\d+) files?\b/m.exec(said) ?? [0, 0, 0]).slice(1).map(Number);
  if (ran < counted || among < files.length) {
    console.error(`test-mod: tests run: ${ran}, files: ${among}; there are at least ${counted} tests in ${files.length} files`);
    process.exitCode = 1;
  }
  const took = (Date.now() - started) / 1000;
  const words = `the cockpit's tests took ${Math.round(took)} s of their ${limit} s`;
  console.log(`test-mod: ${words}.`);
  if (took > limit * 0.75) console.log(`::warning::${words}: make them faster, the limit stays.`);
});
