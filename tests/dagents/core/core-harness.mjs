// shellCall(lib, fn, args, opts) — FN from plugins/dagents/scripts/lib/LIB.sh,
// run in bash: what a library-level differential test compares a core
// module's function with. opts: cwd, env.
//
// runBatch(libs, scripts, opts) — the shell side of a batched differential
// test; wrapperSleeper() — a live MSYS pid for in-process locking on win32.
//
// inProcess(cwd, env, fn) — FN called with process.env and the working
// directory those of a call from CWD with ENV; collectStderr(fn) — what FN
// returns and what it wrote on stderr.
//
// runMain(plugin, name, argv, { cwd, env }) — { stdout, stderr, status } of
// the command NAME (auto-run, next-step, or a module under
// <PLUGIN>_CORE_DIR_FOR_TEST): main() in this process, or the real wrapper
// spawned when DR_RUN_SPAWNED=1.
//
// FIXED_NOW, caseEnv(extra) and canonical(result, ctx) make a case's result
// independent of the day, the host environment and the temporary root;
// twins(file, libs) checks a core file's cases against recordings of the shell.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

const libDir = fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/', import.meta.url));

export const FIXED_NOW = 1796000000;

// The checkout these tests run from, which a plugin path names.
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url)).replace(/[\\/]$/, '');

export const VERSION = JSON.parse(fs.readFileSync(new URL('../../../plugins/dagents/.claude-plugin/plugin.json', import.meta.url), 'utf8')).version;
// Every name this host goes by: a Mac's lock records carry its LocalHostName
// (dr_host_id, hostId), which differs from os.hostname().
export const HOSTS = [os.hostname()];
if (process.platform === 'darwin') {
  const r = spawnSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8', timeout: 30000 });
  const name = r.status === 0 ? r.stdout.trim() : '';
  if (name && !HOSTS.includes(name)) HOSTS.push(name);
}

const ENV_KEYS = new Set(['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'SYSTEMROOT', 'SYSTEMDRIVE', 'USERPROFILE', 'PATHEXT',
  'COMSPEC', 'MSYS_NO_PATHCONV', 'DAGENTS_NOW', 'DAGENTS_PAUSE_AT', 'DAGENTS_PAUSE_DIR', 'DAGENTS_FAIL_AT']);

// The environment a case runs in: the allowlisted variables of this process,
// then EXTRA, where an undefined value removes the variable.
export function caseEnv(extra = {}) {
  const env = {};
  // Windows keeps the spelling a variable was set with (Path, SystemRoot).
  for (const [key, value] of Object.entries(process.env)) if (ENV_KEYS.has(process.platform === 'win32' ? key.toUpperCase() : key)) env[key] = value;
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

// Every way a path can be printed, each with its tag: as given (no tag),
// with forward or back slashes, in the MSYS /c/ form, with the other drive
// letter case; each of those for its real and long (8.3-expanded) forms and
// for the short form a system TEMP names; on Windows, under /tmp, where Git
// Bash mounts the user's TEMP and prints HOME (usertemp); and as the project
// key Claude Code names a transcript directory after. The first tag of a
// spelling wins.
function spellings(p) {
  const out = new Map();
  const put = (s, tag) => {
    if (s && !out.has(s)) out.set(s, tag);
  };
  const variants = (s, source) => {
    const tag = (form) => [source, form].filter(Boolean).join('-');
    put(s, tag(''));
    const fwd = s.replace(/\\/g, '/');
    put(fwd, tag('fwd'));
    const drive = /^([A-Za-z]):\/(.*)$/.exec(fwd);
    if (!drive) return;
    const other = drive[1] === drive[1].toUpperCase() ? drive[1].toLowerCase() : drive[1].toUpperCase();
    put(fwd.replace(/\//g, '\\'), tag('bs'));
    put(`/${drive[1].toLowerCase()}/${drive[2]}`, tag('msys'));
    put(`${other}:/${drive[2]}`, tag('drive'));
    put(`${other}:/${drive[2]}`.replace(/\//g, '\\'), tag('drive-bs'));
  };
  variants(p, '');
  for (const [real, source] of [[fs.realpathSync, 'real'], [fs.realpathSync.native, 'long']]) {
    try {
      variants(real(p), source);
    } catch {}
  }
  try {
    const sys = os.tmpdir();
    const long = fs.realpathSync.native(sys).replace(/\\/g, '/');
    const target = fs.realpathSync.native(p).replace(/\\/g, '/');
    if (target.startsWith(`${long}/`) && sys.replace(/\\/g, '/') !== long) variants(`${sys.replace(/\\/g, '/')}${target.slice(long.length)}`, 'short');
  } catch {}
  if (process.platform === 'win32') {
    try {
      const temp = fs.realpathSync.native(process.env.TEMP || os.tmpdir()).replace(/\\/g, '/');
      const target = fs.realpathSync.native(p).replace(/\\/g, '/');
      if (target.toLowerCase().startsWith(`${temp.toLowerCase()}/`)) variants(`/tmp${target.slice(temp.length)}`, 'usertemp');
    } catch {}
  }
  for (const [s, tag] of [...out]) if (/^[/A-Za-z]/.test(s)) put(s.replace(/[^A-Za-z0-9]/g, '-'), tag ? `${tag}-key` : 'key');
  return out;
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// RESULT ({ stdout, stderr, status, files }) with each volatile value CTX
// names replaced by its own placeholder, in every string and object key:
// ctx.tmp <TMP>, ctx.home <HOME>, ctx.root <ROOT>, ctx.rootW <ROOT_W>, and the
// lists ctx.pids <PID1>… (a pid keeps the zeros written before it),
// ctx.commits <COMMIT1>…, ctx.locks <LOCK1>…, ctx.starts <START1>… (process
// start times), with ctx.host (a name or a list) <HOST> and the plugin version ctx.version
// <VERSION>. A path printed in another spelling than the one given keeps
// that spelling's tag (<TMP:msys>), so a module that prints the wrong
// spelling still differs from the shell. A longer path is replaced before the
// one it lies under.
export function canonical(result, ctx = {}) {
  const pairs = [];
  const seen = new Set();
  const path = (value, name) => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    for (const [s, tag] of spellings(value)) pairs.push([new RegExp(`${escape(s)}(?![A-Za-z0-9_])`, 'g'), tag ? name.replace('>', `:${tag}>`) : name, s.length]);
  };
  const token = (value, name, zeros = false) => {
    if (value === undefined || value === null || value === '' || seen.has(String(value))) return;
    seen.add(String(value));
    pairs.push([new RegExp(`(?<![A-Za-z0-9_])${zeros ? '(0*)' : '()'}${escape(String(value))}(?![A-Za-z0-9_])`, 'g'), `$1${name}`, String(value).length]);
  };
  path(ctx.home, '<HOME>');
  path(ctx.rootW, '<ROOT_W>');
  path(ctx.root, '<ROOT>');
  path(ctx.tmp, '<TMP>');
  (ctx.pids ?? []).forEach((v, i) => token(v, `<PID${i + 1}>`, true));
  (ctx.commits ?? []).forEach((v, i) => token(v, `<COMMIT${i + 1}>`));
  (ctx.locks ?? []).forEach((v, i) => token(v, `<LOCK${i + 1}>`));
  (ctx.starts ?? []).forEach((v, i) => token(v, `<START${i + 1}>`));
  for (const host of [].concat(ctx.host ?? [])) token(host, '<HOST>');
  token(ctx.version, '<VERSION>');
  pairs.sort((a, b) => b[2] - a[2]);
  const text = (s) => pairs.reduce((acc, [re, name]) => acc.replace(re, name), s);
  const walk = (v) => {
    if (typeof v === 'string') return text(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)]));
    return v;
  };
  return walk(result);
}

const recordedDir = fileURLToPath(new URL('./fixtures/recorded/', import.meta.url));

function sorted(v) {
  if (Array.isArray(v)) return v.map(sorted);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]));
  return v;
}

// A result as its recording holds it: JSON values, keys sorted.
const plain = (v) => (v === undefined ? undefined : sorted(JSON.parse(JSON.stringify(v))));

// Parsed once per text, so a file edited under the same name is read again.
const loaded = new Map();
function readRecording(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const hit = loaded.get(file);
  if (hit && hit.text === text) return hit.data;
  const data = JSON.parse(text);
  loaded.set(file, { text, data });
  return data;
}

function writeRecording(file, data) {
  const text = `${JSON.stringify(sorted(data), null, 2)}\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  loaded.set(file, { text, data });
}

// The Windows recordings come from GitHub's machine, whose TEMP is a short (8.3) name of a longer path: what a script prints
// and finds depends on that. A Windows without short names counts the cases that differ and says so; GitHub's judges them.
let unlike = 0;
const hasOtherTemp = () => process.platform === 'win32' && !process.env.DR_RECORD_DIR && !process.env.DR_RECORD_PLATFORM && fs.realpathSync.native(os.tmpdir()) === os.tmpdir();
process.on('exit', () => { if (unlike > 0) console.log(`not judged here: ${unlike} cases differ from the recordings, whose TEMP is a short (8.3) name; GitHub's Windows judges them`); });

// The twin cases of one core FILE (its name or URL), whose shell side sources
// LIBS. `shell` says whether this run needs a case's shell result at all;
// check({ id, fn, node, shell }) takes both sides canonical, FN being the
// shell function the case calls (the first word of its label) or a boolean
// saying whether its shell still exists.
// - DR_SHELL_RECORD=1: the shell result is stored under ID in
//   fixtures/recorded/<file>.<platform>.json (DR_RECORD_DIR,
//   DR_RECORD_PLATFORM); a case whose function is gone keeps its entry.
// - Otherwise the module must equal the recording, and on Linux, while FN is
//   defined, so must the shell, run live.
// A repeated ID is numbered: the second is "<id> #2".
export function twins(file, libs = []) {
  const name = path.basename(String(file)).replace(/\.test\.mjs$/, '');
  const counts = new Map();
  let functions = null;
  const platform = () => process.env.DR_RECORD_PLATFORM || process.platform;
  const target = () => path.join(process.env.DR_RECORD_DIR || recordedDir, `${name}.${platform()}.json`);
  const recording = () => process.env.DR_SHELL_RECORD === '1';
  const live = () => platform() === 'linux' && process.platform === 'linux';
  const defined = (fn) => {
    if (typeof fn === 'boolean') return fn;
    if (!functions) {
      // A library that does not source would read as "function gone" and turn the live comparison off.
      const r = spawnSync('bash', ['-c', 'for l; do . "$l" >/dev/null 2>&1 || { printf "%s\\n" "$l" >&2; exit 97; }; done; declare -F', '_', ...libs], { env: caseEnv(), encoding: 'utf8', timeout: 30000 });
      if (r.error) throw r.error;
      if (r.status !== 0) throw new Error(`twins: cannot source ${r.stderr.trim() || 'a library'} (bash exit ${r.status})`);
      functions = new Set(r.stdout.split('\n').map((line) => line.trim().split(' ')[2]).filter(Boolean));
    }
    return functions.has(String(fn).split(' ')[0]);
  };
  return {
    get shell() {
      return recording() || live();
    },
    check({ id, fn, node, shell }) {
      const n = (counts.get(id) ?? 0) + 1;
      counts.set(id, n);
      const key = n > 1 ? `${id} #${n}` : id;
      const file = target();
      if (recording()) {
        const data = { ...(readRecording(file) ?? {}) };
        if (defined(fn)) {
          data[key] = plain(shell);
          writeRecording(file, data);
        } else if (Object.hasOwn(data, key)) {
          process.stderr.write(`kept recording: ${key} (shell function gone)\n`);
        } else {
          assert.fail(`no recording for ${key} (shell function ${fn} is not defined)`);
        }
        return;
      }
      const stored = readRecording(file) ?? {};
      if (!Object.hasOwn(stored, key)) assert.fail(`no recording for ${key}`);
      if (live() && defined(fn)) assert.deepEqual(plain(shell), stored[key], `${key}: the shell differs from its recording`);
      if (hasOtherTemp() && !isDeepStrictEqual(plain(node), stored[key])) return void (unlike += 1);
      assert.deepEqual(plain(node), stored[key], key);
    },
  };
}

export function shellCall(lib, fn, args = [], opts = {}) {
  const result = spawnSync('bash', ['-c', '. "$1"; shift; "$@"', '_', `${libDir}${lib}.sh`, fn, ...args], {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    encoding: 'utf8',
    timeout: 30000,
  });
  if (result.error) throw result.error;
  return { stdout: result.stdout, stderr: result.stderr, status: result.status };
}

// Each script runs in a subshell; its stdout, stderr and status land in
// DIR/<i>.out, .err and .st, i counting across chunks. Every watched path is
// copied to DIR/<i>.f<k> after a script not starting '#pure' and restored to
// its state before the chunk. The scripts reach bash through a NUL-separated
// file, since a Windows command line holds 32,767 characters and drops a \r;
// a script copies bytes that must hold a \r from DIR/in/<name> (fixtures).
// A script reads /dev/null, never the rest of the case list.
const BODY = `set -uo pipefail
d=$1 start=$2 n=$3; shift 3
w=("\${@:1:n}"); shift "$n"
printf '%s' "$$" > "$d/pid"
for lib in "$@"; do . "$lib"; done
eval "$(cat "$d/prelude")"
k=0; for x in \${w[@]+"\${w[@]}"}; do [ ! -e "$x" ] || cp -a "$x" "$d/snap$k"; k=$((k + 1)); done
i=$start
while IFS= read -r -d '' s; do
  ( eval "$s" ) </dev/null >"$d/$i.out" 2>"$d/$i.err"; echo $? >"$d/$i.st"
  case $s in
    '#pure'*) ;;
    *) k=0
       for x in \${w[@]+"\${w[@]}"}; do
         [ ! -e "$x" ] || cp -a "$x" "$d/$i.f$k"; rm -rf "$x"; [ ! -e "$d/snap$k" ] || cp -a "$d/snap$k" "$x"; k=$((k + 1))
       done ;;
  esac
  i=$((i + 1))
done < "$d/cases"
k=0; for x in \${w[@]+"\${w[@]}"}; do rm -rf "$d/snap$k"; k=$((k + 1)); done`;

// Run by a node child so runBatch stays synchronous: the timer ends the whole
// tree, which a spawnSync timeout does not reach (the subshells outlive bash).
const RUNNER = `const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const cfg = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const win32 = process.platform === 'win32';
const child = spawn('bash', ['-c', cfg.body, '_', ...cfg.args], { cwd: cfg.cwd, env: cfg.env, stdio: ['ignore', 'pipe', 'pipe'], detached: !win32 });
let stdout = '', stderr = '', timedOut = false;
child.stdout.on('data', (b) => { stdout += b; });
child.stderr.on('data', (b) => { stderr += b; });
const done = (r) => { clearTimeout(timer); fs.writeFileSync(cfg.result, JSON.stringify({ stdout, stderr, timedOut, ...r })); };
const timer = setTimeout(() => {
  timedOut = true;
  if (win32) {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)]);
    let pid = '';
    try { pid = fs.readFileSync(cfg.pidFile, 'utf8').trim(); } catch {}
    if (pid) spawnSync('bash', ['-c', 'kill -9 -- -"$1" 2>/dev/null; kill -9 "$1" 2>/dev/null; exit 0', '_', pid]);
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch {}
  }
}, cfg.timeoutMs);
child.on('error', (e) => done({ status: null, error: String(e) }));
child.on('close', (status, signal) => done({ status, signal }));`;

export function runBatch(libs, scripts, opts = {}) {
  const { cwd, env = process.env, dir, watched = [], prelude = '', fixtures = {}, chunk = 25, timeoutMs = 300000 } = opts;
  fs.mkdirSync(`${dir}/in`, { recursive: true });
  for (const [name, bytes] of Object.entries(fixtures)) fs.writeFileSync(`${dir}/in/${name}`, bytes);
  fs.writeFileSync(`${dir}/prelude`, prelude);
  for (let start = 0; start < scripts.length; start += chunk) {
    fs.writeFileSync(`${dir}/cases`, scripts.slice(start, start + chunk).map((s) => `${s}\0`).join(''));
    fs.rmSync(`${dir}/pid`, { force: true });
    const cfg = {
      body: BODY,
      args: [dir, String(start), String(watched.length), ...watched, ...libs],
      cwd,
      env,
      timeoutMs,
      pidFile: `${dir}/pid`,
      result: `${dir}/result.json`,
    };
    fs.writeFileSync(`${dir}/runner.json`, JSON.stringify(cfg));
    fs.rmSync(cfg.result, { force: true });
    const run = spawnSync(process.execPath, ['-e', RUNNER, `${dir}/runner.json`], { encoding: 'utf8', timeout: timeoutMs + 120000 });
    let r;
    try {
      r = JSON.parse(fs.readFileSync(cfg.result, 'utf8'));
    } catch {
      throw new Error(`runBatch: the runner left no result (status ${run.status}, ${run.error ?? ''}): ${run.stderr}`);
    }
    if (r.timedOut) {
      let at = start;
      while (at < scripts.length && fs.existsSync(`${dir}/${at}.st`)) at++;
      throw new Error(`runBatch: timed out after ${timeoutMs} ms in scripts ${start}..${start + chunk - 1}, running ${at}: ${scripts[at] ?? ''}: ${r.stderr}`);
    }
    if (r.status !== 0) throw new Error(`runBatch: batch exited ${r.status}${r.signal ? ` (${r.signal})` : ''}${r.error ? ` (${r.error})` : ''}: ${r.stderr}`);
  }
}

// process.env is changed in place, never replaced: the real object folds the
// case of names on win32 and turns assigned values into strings.
export function inProcess(cwd, env, fn) {
  const saved = { ...process.env };
  const savedCwd = process.cwd();
  const reset = (to) => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, to);
  };
  reset({ ...env, PWD: cwd });
  process.chdir(cwd);
  try {
    return fn();
  } finally {
    process.chdir(savedCwd);
    reset(saved);
  }
}

export function collectStderr(fn) {
  let stderr = '';
  const write = process.stderr.write;
  process.stderr.write = (chunk) => {
    stderr += chunk;
    return true;
  };
  try {
    return { value: fn(), stderr };
  } finally {
    process.stderr.write = write;
  }
}

// win32: a backgrounded MSYS sleep whose pid stands in for the bash wrapper's
// DAGENTS_WRAPPER_PID; null elsewhere, where node's own pid is the owner.
export function wrapperSleeper() {
  if (process.platform !== 'win32') return null;
  const r = spawnSync('bash', ['-c', 'sleep 3600 </dev/null >/dev/null 2>&1 & echo $!'], { encoding: 'utf8', timeout: 30000 });
  const pid = (r.stdout || '').trim();
  if (!/^[0-9]+$/.test(pid)) throw new Error(`wrapperSleeper: no pid (${r.stderr})`);
  return { pid, stop: () => spawnSync('bash', ['-c', 'kill -9 "$1" 2>/dev/null; exit 0', '_', pid], { timeout: 30000 }) };
}

// One owner pid serves every in-process call of a suite: node's own, or on
// win32 one sleeper standing in for the wrapper's MSYS pid. A check that needs
// the owner to exit stays spawned.
let sleeper;
function ownerPid() {
  if (process.platform !== 'win32') return String(process.pid);
  if (!sleeper) {
    sleeper = wrapperSleeper();
    process.once('exit', () => sleeper.stop());
  }
  return sleeper.pid;
}

// win32: the plugin root as the wrapper spells it, from the wrapper's own
// lines, run once per plugin. Its path-conversion values need no stand-in:
// entry.mjs restores the caller's MSYS_NO_PATHCONV before main runs.
const spelled = new Map();
function rootSpelled(plugin, prefix) {
  if (process.platform !== 'win32') return undefined;
  if (!spelled.has(plugin)) {
    const wrapper = fileURLToPath(new URL(`../../../plugins/${plugin}/scripts/auto-run`, import.meta.url));
    const text = fs.readFileSync(wrapper, 'utf8');
    const block = /^_w_dir=\.$[\s\S]*?^esac$/m.exec(text);
    if (!block) throw new Error(`runMain: no spelling block in ${wrapper}`);
    const script = `${block[0].split('BASH_SOURCE[0]').join('1')}\nprintf '%s' "\${${prefix}_ROOT_SPELLED-}"`;
    const r = spawnSync('bash', ['-c', script, '_', wrapper], { encoding: 'utf8', timeout: 30000 });
    if (r.error || r.status !== 0 || !r.stdout) throw new Error(`runMain: the spelling block failed (${r.error ?? r.status}): ${r.stderr}`);
    spelled.set(plugin, r.stdout);
  }
  return spelled.get(plugin);
}

function collector(sink, key) {
  return (chunk, encoding, callback) => {
    sink[key] += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    const done = typeof encoding === 'function' ? encoding : callback;
    if (typeof done === 'function') done();
    return true;
  };
}

function spawned(plugin, name, argv, cwd, env) {
  const scripts = fileURLToPath(new URL(`../../../plugins/${plugin}/scripts/`, import.meta.url));
  const wrapper = path.join(scripts, name);
  const [command, args] = fs.existsSync(wrapper) ? ['bash', [wrapper, ...argv]] : [process.execPath, [path.join(scripts, 'lib', 'core', 'entry.mjs'), name, ...argv]];
  const r = spawnSync(command, args, { cwd, env: { ...env, PWD: cwd }, encoding: 'utf8', timeout: 120000 });
  if (r.error) throw r.error;
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

export async function runMain(plugin, name, argv = [], { cwd = process.cwd(), env = process.env } = {}) {
  const prefix = plugin.toUpperCase();
  if (process.env.DR_RUN_SPAWNED === '1') return spawned(plugin, name, argv, cwd, env);
  const core = new URL(`../../../plugins/${plugin}/scripts/lib/core/`, import.meta.url);
  // URLs, not paths: the core modules' own, so resetForTest() clears the instance main() uses.
  const [{ resetForTest }, { reportInternalError, runEntry }] = await Promise.all([import(new URL('reset.mjs', core).href), import(new URL('run.mjs', core).href)]); // portability: ok — a file URL from import.meta.url
  const vars = { ...env, PWD: cwd, [`${prefix}_WRAPPER_PID`]: ownerPid() };
  const root = rootSpelled(plugin, prefix);
  if (root !== undefined) vars[`${prefix}_ROOT_SPELLED`] = root;
  const dir = vars[`${prefix}_CORE_DIR_FOR_TEST`];
  const url = dir ? pathToFileURL(path.resolve(dir, `${name}.mjs`)).href : new URL(`${name}.mjs`, core).href;

  const saved = { env: { ...process.env }, cwd: process.cwd(), argv: process.argv, exitCode: process.exitCode, out: process.stdout.write, err: process.stderr.write };
  const setEnv = (to) => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, to);
  };
  const sink = { stdout: '', stderr: '' };
  let status;
  try {
    setEnv(vars);
    process.chdir(cwd);
    process.argv = [process.execPath, fileURLToPath(new URL('entry.mjs', core)), name, ...argv];
    process.exitCode = undefined;
    process.stdout.write = collector(sink, 'stdout');
    process.stderr.write = collector(sink, 'stderr');
    resetForTest();
    try {
      const module = await import(url); // portability: ok — url is a file URL, built by pathToFileURL or from import.meta.url
      status = await runEntry(name, module.main, argv);
    } catch (error) {
      status = reportInternalError(name, error);
    }
  } finally {
    process.stdout.write = saved.out;
    process.stderr.write = saved.err;
    process.exitCode = saved.exitCode;
    process.argv = saved.argv;
    process.chdir(saved.cwd);
    setEnv(saved.env);
  }
  return { stdout: sink.stdout, stderr: sink.stderr, status: status === undefined || status === null ? 0 : status };
}
