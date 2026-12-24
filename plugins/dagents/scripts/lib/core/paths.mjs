// Path spellings across Git Bash and native Windows, and line-based files.
import childProcess from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { registerReset } from './reset.mjs';

const native = new Map();
let batched = false;
registerReset(() => { native.clear(); batched = false; });

function cygpath(paths) {
  const result = childProcess.spawnSync('cygpath', ['-m', '--', ...paths], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`cygpath -m failed: ${result.stderr.trim()}`);
  const lines = result.stdout.split(/\r?\n/);
  paths.forEach((p, i) => native.set(p, lines[i]));
}

// Inside nativePaths(FN) the caller guarantees native paths (a hook's input,
// git's output, HOME as Windows hands it to node), so toNative and msysVar
// spell them as cygpath -m would without starting a process. msysDir and
// msysPwd keep their bash: lock names hash that spelling.
let nativeOnly = false;
registerReset(() => { nativeOnly = false; });
export function nativePaths(fn) {
  const was = nativeOnly;
  nativeOnly = true;
  try {
    return fn();
  } finally {
    nativeOnly = was;
  }
}

function nativeSpelling(p) {
  const s = p.replace(/\\/g, '/');
  const drive = /^\/([A-Za-z])(\/|$)/.exec(s);
  return drive ? `${drive[1].toUpperCase()}:/${s.slice(3)}` : s;
}

// The form a native program opens, as dr_native_path gives it. On win32 the
// first call converts every POSIX path in argv, HOME, TMPDIR and
// CLAUDE_PROJECT_DIR with it in one cygpath, so later calls start no process.
export function toNative(posixPath) {
  if (process.platform !== 'win32') return posixPath;
  if (nativeOnly) return nativeSpelling(posixPath);
  if (posixPath === '') {
    // dr_native_path "": cygpath refuses it, so the shell's $(…) is empty.
    process.stderr.write("cygpath: can't convert empty path\n");
    return '';
  }
  if (!native.has(posixPath)) {
    const wanted = new Set([posixPath]);
    if (!batched) {
      batched = true;
      for (const value of [...process.argv.slice(2), process.env.HOME, process.env.TMPDIR, process.env.CLAUDE_PROJECT_DIR]) {
        if (value && value.startsWith('/') && !native.has(value)) wanted.add(value);
      }
    }
    cygpath([...wanted]);
  }
  return native.get(posixPath);
}

const msys = new Map();
registerReset(() => msys.clear());

// The spelling `cd -P DIR && pwd -P` gives in the calling shell, from the
// MSYS bash on PATH with node's environment, so /tmp and the drive's case
// resolve as they do for lib/lock.sh. cygpath -u, process.cwd() and
// realpathSync.native each spell some directory differently on Git Bash.
export function msysDir(dir) {
  if (!msys.has(dir)) {
    const result = childProcess.spawnSync('bash', ['-c', 'cd -P -- "$1" && pwd -P', '_', dir], { encoding: 'utf8' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`cannot resolve the directory ${dir}: ${result.stderr.trim()}`);
    msys.set(dir, result.stdout.replace(/[\r\n]+$/, ''));
  }
  return msys.get(dir);
}

const logical = new Map();
registerReset(() => logical.clear());

// As msysDir, for a shell line that names the directory with plain `pwd`.
export function msysPwd(dir) {
  if (!logical.has(dir)) {
    const result = childProcess.spawnSync('bash', ['-c', 'cd -- "$1" && pwd', '_', dir], { encoding: 'utf8' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`cannot resolve the directory ${dir}: ${result.stderr.trim()}`);
    logical.set(dir, result.stdout.replace(/[\r\n]+$/, ''));
  }
  return logical.get(dir);
}

const MSYS_VARS = ['HOME', 'TMPDIR', 'TMP', 'TEMP'];
const msysValues = new Map();
registerReset(() => msysValues.clear());

// HOME, TMPDIR, TMP or TEMP as bash holds it once its startup turned a Windows
// value into a POSIX one (C:/Users/x/AppData/Local/Temp/y is /tmp/y), for a
// path that is printed, stored or compared; files still open via toNative. One
// bash per set of values, so a test that changes HOME gets its new spelling.
export function msysVar(name) {
  const raw = process.env[name];
  if (nativeOnly && process.platform === 'win32' && raw !== undefined && MSYS_VARS.includes(name)) return nativeSpelling(raw);
  if (process.platform !== 'win32' || raw === undefined || raw.startsWith('/') || !MSYS_VARS.includes(name)) return raw;
  const key = MSYS_VARS.map((n) => process.env[n] ?? '').join('\0');
  if (!msysValues.has(key)) {
    const result = childProcess.spawnSync('bash', ['-c', 'printf "%s\\0" "$HOME" "$TMPDIR" "$TMP" "$TEMP"'], { encoding: 'utf8' });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`cannot read the MSYS environment: ${result.stderr.trim()}`);
    msysValues.set(key, result.stdout.split('\0'));
  }
  return msysValues.get(key)[MSYS_VARS.indexOf(name)];
}

// The path fs opens for a path the shell spells: under Git Bash a POSIX path
// is converted, a path under HOME with HOME's one conversion.
export function fsPath(p) {
  if (process.platform !== 'win32' || !p.startsWith('/')) return p;
  const home = msysVar('HOME');
  if (home && home.startsWith('/') && (p === home || p.startsWith(`${home}/`))) return toNative(home) + p.slice(home.length);
  return toNative(p);
}

// Files a Windows tool wrote end lines with \r\n.
export function readLines(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export function writeText(file, text) {
  writeFileSync(file, text.replace(/\r\n/g, '\n'));
}

const commands = new Map();
registerReset(() => commands.clear());

// The program and leading arguments that run NAME as bash's PATH search would.
// On win32 node's search finds only NAME.exe, while bash takes an extensionless
// script NAME first in each directory, as a test's stand-in is.
function commandFor(name) {
  if (process.platform !== 'win32') return [name, []];
  const pathVar = process.env.PATH || '';
  const key = `${name}\0${pathVar}`;
  if (!commands.has(key)) {
    let found = [name, []];
    for (const entry of pathVar.split(';')) {
      if (!entry) continue;
      const file = `${entry.replace(/\\/g, '/')}/${name}`;
      if (statSync(file, { throwIfNoEntry: false })?.isFile()) {
        found = ['bash', [file]];
        break;
      }
      if (statSync(`${file}.exe`, { throwIfNoEntry: false })?.isFile()) break;
    }
    commands.set(key, found);
  }
  return commands.get(key);
}

// spawnSync of NAME as bash finds it. An MSYS bash started by a native program
// globs its unquoted arguments, braces included (HEAD^{commit} loses them),
// unless MSYS holds noglob.
export function spawnFound(name, args, options = {}) {
  // A no-input command must not allocate a writable stdin pipe. Managed
  // Codex sandboxes can reject that pipe with EPERM even after git succeeds.
  if (options.stdio === undefined && options.input === undefined) options = { ...options, stdio: ['ignore', 'pipe', 'pipe'] };
  const [file, lead] = commandFor(name);
  if (lead.length === 0) return childProcess.spawnSync(file, args, options);
  const env = { ...(options.env ?? process.env) };
  env.MSYS = `${env.MSYS ?? ''} noglob`.trim();
  return childProcess.spawnSync(file, [...lead, ...args], { ...options, env });
}

const STRERROR = {
  EACCES: 'Permission denied', EPERM: 'Operation not permitted', EROFS: 'Read-only file system',
  ENOSPC: 'No space left on device', ENOENT: 'No such file or directory', ENOTDIR: 'Not a directory',
  EISDIR: 'Is a directory',
};

// The text coreutils and bash print after a file name for a failed call.
export function strerror(error) {
  return STRERROR[error?.code] ?? (error instanceof Error ? error.message : String(error));
}
