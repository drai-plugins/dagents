// The stores resolver of lib/roots.sh and the path primitives it stands on,
// read in process. Every root lies in the checkout. With
// { native: true } the caller passes native paths and the resolver starts only
// git: no cygpath and no bash.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { facts } from './git.mjs';
import { fsPath, toNative } from './paths.mjs';
import { registerReset } from './reset.mjs';

const win32 = process.platform === 'win32';

// What a shell function prints on stderr before it exits, or returns, with
// STATUS. The caller decides, as the shell's caller did with the status.
export class ExitError extends Error {
  constructor(status, message = '') {
    super(message);
    this.status = status;
  }
}

export function warn(text) {
  process.stderr.write(`${text}\n`);
}

export function stat(file) {
  try {
    return fs.statSync(fsPath(file));
  } catch {
    return null;
  }
}

export const isFile = (file) => Boolean(stat(file)?.isFile());
export const exists = (file) => stat(file) !== null;

// [ A -ef B ]
export function sameFile(a, b) {
  const x = stat(a);
  const y = stat(b);
  return Boolean(x && y && x.dev === y.dev && x.ino === y.ino);
}

// The shell's $PWD: the logical directory the calling shell exported when it
// names this directory, as bash itself takes PWD at start.
export function pwd() {
  const env = process.env.PWD;
  if (win32) return env || process.cwd().replace(/\\/g, '/');
  if (env && env.startsWith('/') && sameFile(env, '.')) return env;
  return process.cwd();
}

const cygpaths = new Map();
registerReset(() => cygpaths.clear());

export function cygpath(args, p) {
  const key = `${args.join(' ')}\0${p}`;
  if (!cygpaths.has(key)) {
    const result = childProcess.spawnSync('cygpath', [...args, p], { encoding: 'utf8' });
    cygpaths.set(key, result.status === 0 ? result.stdout.replace(/\n+$/, '') : p);
  }
  return cygpaths.get(key);
}

// dr_native_path
export function nativePath(p) {
  return win32 ? toNative(p) : p;
}

// `git -C DIR rev-parse --show-toplevel`, or null. facts() caches by the
// directory's spelling, so a relative one is made absolute first.
export function topOf(dir, { native = false } = {}) {
  const absolute = dir.startsWith('/') || /^[A-Za-z]:/.test(dir) ? dir : `${process.cwd().replace(/\\/g, '/')}/${dir}`;
  return facts(absolute, { native })?.top ?? null;
}

// ---- lib/dagents-dir.sh -----------------------------------------------------

export const LEAF = { state: '.dagents', docs: 'docs/dagents' };

export function dagentsDir(kind, root) {
  return `${root || '.'}/${LEAF[kind]}`;
}

// ---- lib/roots.sh ----------------------------------------------------------

const EMPTY = Object.freeze({ key: '', asked: '', top: '', docsRoot: '', ledgerRoot: '', handoffDir: '' });

// The _DAGENTS_* variables of the calling shell. A function the shell calls
// inside $(…) cannot change them, so every exported reader runs in scope().
let current = EMPTY;
registerReset(() => { current = EMPTY; });

function scope(fn) {
  const saved = current;
  try {
    return fn();
  } finally {
    current = saved;
  }
}

// The roots the calling shell holds ($_DAGENTS_TOP, $_DAGENTS_DOCS_ROOT, …), and
// FN run as in a subshell, which leaves them as they were.
export const dagentsRoots = () => current;
export const dagentsSubshell = scope;

export function dagentsPath(p) {
  return win32 ? dagentsLong(cygpath(['-m'], p)) : p;
}

export function dagentsLong(p) {
  let head = p;
  let tail = '';
  while (head !== '' && !exists(head)) {
    const i = head.lastIndexOf('/');
    if (i < 0) head = '';
    else {
      tail = `${head.slice(i)}${tail}`;
      head = head.slice(0, i);
    }
  }
  return head === '' ? p : `${cygpath(['-m', '-l'], head)}${tail}`;
}

function localRoots(dir, top) {
  const base = top || dir;
  const state = dagentsDir('state', base);
  return { docsRoot: dagentsDir('docs', base), ledgerRoot: `${state}/sdd`, handoffDir: `${state}/handoff` };
}

// dagents_stores_init [DIR]: the roots for DIR's checkout, also left in place
// for the calls that follow, as the shell's variables are.
export function dagentsStoresInit(dir, { native = false } = {}) {
  const d = dir || pwd();
  const home = process.env.HOME || '';
  const mode = native ? 'native' : 'shell';
  const asked = `${mode}|${home}|${pwd()}|${d}`;
  if (current.key && current.asked === asked) return current;
  const top = topOf(native ? d : nativePath(d), { native }) ?? '';
  const key = `${mode}|${home}|${top || `nogit:${d}`}`;
  if (current.key === key) {
    current = { ...current, asked };
    return current;
  }
  current = { ...localRoots(d, top), top, key, asked };
  return current;
}

export const dagentsDocsRoot = (dir) => scope(() => dagentsStoresInit(dir).docsRoot);
export const dagentsLedgerDir = (slug, dir) => scope(() => `${dagentsStoresInit(dir).ledgerRoot}/${slug}`);
