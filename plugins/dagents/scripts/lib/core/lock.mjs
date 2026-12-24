// Lock names and atomic replacement, as lib/lock.sh gives them, so a Node
// process and a shell lock the same file under the same name.
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { failAt, naming, pause } from './env.mjs';
import { facts } from './git.mjs';
import { msysDir, spawnFound, strerror, toNative } from './paths.mjs';
import { registerReset } from './reset.mjs';

const win32 = process.platform === 'win32';
// The variables lib/lock.sh reads.
const FLOCK = 'DAGENTS_FLOCK';
const WRAPPER_PID = 'DAGENTS_WRAPPER_PID';
const TENTHS = 'DAGENTS_LOCK_TENTHS';
const STALE_SECONDS = 'DAGENTS_LOCK_STALE_SECONDS';

// dr_link_target: FILE with its symbolic links followed, spelled as the shell
// builds it; the file need not exist. Fails on a loop.
function linkTarget(file) {
  for (let hops = 0; ; hops++) {
    const stat = fs.lstatSync(toNative(file), { throwIfNoEntry: false });
    if (!stat || !stat.isSymbolicLink()) return file;
    if (hops >= 40) throw new Error(`too many symbolic links: ${file}`);
    const target = fs.readlinkSync(toNative(file));
    // On win32 a link read natively names C:\x, which is absolute too.
    file = target.startsWith('/') || path.isAbsolute(target) ? target : `${path.dirname(file)}/${target}`;
  }
}

// `cd -P DIR && pwd -P`: on win32 only the MSYS shell spells it as lib/lock.sh
// sees it; elsewhere it is the real path.
function physicalDir(dir) {
  return win32 ? msysDir(dir) : fs.realpathSync(dir);
}

// The git common directory and object format for DIR, as
// `git rev-parse --git-common-dir` answers them; it also answers inside a git
// directory, where facts(), which needs a work tree, gives null.
function repository(dir) {
  const known = facts(dir);
  if (known) return { commonDir: known.commonDir, objectFormat: known.objectFormat };
  const result = spawnFound('git', ['-C', toNative(dir), 'rev-parse', '--path-format=absolute', '--git-common-dir', '--show-object-format'], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) return null;
  const [commonDir, objectFormat] = result.stdout.split(/\r?\n/);
  return { commonDir, objectFormat };
}

// lockBase(file) — the path dr_lock_base prints: inside the git common
// directory for a file in a repository, else a dotfile beside the file.
export function lockBase(file) {
  const target = linkTarget(file);
  const dir = physicalDir(path.dirname(target));
  const name = path.basename(target);
  const repo = repository(dir);
  if (!repo) return `${dir}/.${name}`;
  // What `printf '%s' "$dir/$name" | git hash-object --stdin` prints.
  const content = Buffer.from(`${dir}/${name}`, 'utf8');
  const key = crypto.createHash(repo.objectFormat === 'sha256' ? 'sha256' : 'sha1')
    .update(`blob ${content.length}\0`).update(content).digest('hex');
  const locks = `${repo.commonDir}/${naming.locksDir}`;
  fs.mkdirSync(locks, { recursive: true });
  return `${locks}/${name}.${key.slice(0, 12)}`;
}

// renameOver(from, to) — rename FROM over TO. On win32 MoveFileEx will not
// replace a file another process holds open, as an unlocked reader (the
// shell's read of a run file, a session start listing handoffs) does, where
// MSYS mv replaces it. Retry for up to 5 s, as such a read ends within it.
const RENAME_BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
export function renameOver(from, to) {
  for (let waited = 0; ; waited += 10) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (!win32 || !RENAME_BUSY.has(error.code) || waited >= 5000) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

// replace(file, text) — dr_replace: write a dotfile beside the file, then
// rename it over the file, so a reader never sees a partial file. A link is
// written through to its target, and an existing file keeps its mode.
export function replace(file, text) {
  const target = toNative(linkTarget(file));
  const old = fs.statSync(target, { throwIfNoEntry: false });
  const prefix = path.join(path.dirname(target), `.${path.basename(target)}.`);
  let tmp;
  let fd;
  for (let tries = 0; fd === undefined; tries++) {
    tmp = prefix + crypto.randomBytes(6).toString('base64url').slice(0, 6);
    try {
      fd = fs.openSync(tmp, 'wx', 0o600);
    } catch (error) {
      if (error.code !== 'EEXIST' || tries >= 100) throw error;
    }
  }
  try {
    try {
      if (old) fs.fchmodSync(fd, old.mode & 0o7777);
      fs.writeFileSync(fd, text);
    } finally {
      fs.closeSync(fd);
    }
    renameOver(tmp, target);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

// A lock not had: its message is what dr_locked prints before returning 1.
export class LockFailed extends Error {
  constructor(message) {
    super(message);
    this.name = 'LockFailed';
  }
}

// DETAIL, when given, follows the message in parentheses: the holder of a
// lock directory, or `flock` for a flock had by another process.
export class LockBusy extends LockFailed {
  constructor(base, detail) {
    super(`${naming.plugin}: ${base} is locked by another process${detail ? ` (${detail})` : ''}`);
    this.name = 'LockBusy';
  }
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));
const sleep = ms => Atomics.wait(sleeper, 0, 0, ms);
let lockSleep = sleep;
let reclaims = 0;
registerReset(() => { lockSleep = sleep; reclaims = 0; });

// Test seams: fn receives each wait sleep in milliseconds in place of
// sleeping (null restores the real sleep); the count of reclaim calls since
// the module loaded or its last test reset.
export function setLockSleepForTest(fn) {
  lockSleep = fn || sleep;
}

export function reclaimCountForTest() {
  return reclaims;
}

// A shell arithmetic value: a word that is no number counts as 0.
function count(name, fallback) {
  const value = Number(process.env[name] || fallback);
  return Number.isInteger(value) ? value : 0;
}

function isFile(file, executable) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (executable) fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Whether bash's `command -v NAME` answers for a program: a name with a slash
// when it is an executable file; else an executable file on PATH, or failing
// that a plain file there, which bash reports too (running it then fails).
function commandAnswers(name) {
  if (name.includes('/')) return isFile(name, true);
  let plain = false;
  for (const dir of (process.env.PATH || '').split(':')) {
    const file = path.join(dir || '.', name);
    if (isFile(file, true)) return true;
    plain = plain || isFile(file, false);
  }
  return plain;
}

// The status bash gives a command it ran.
function exitStatus(result) {
  if (result.error) {
    if (result.error.code === 'ENOENT') return 127;
    if (result.error.code === 'EACCES') return 126;
    throw result.error;
  }
  if (result.signal) return 128 + os.constants.signals[result.signal];
  return result.status;
}

function flockLocked(flock, base, fn) {
  let fd;
  try {
    fd = fs.openSync(`${base}.lock`, 'a');
  } catch (error) {
    throw new LockFailed(`${base}.lock: ${strerror(error)}`);
  }
  try {
    // flock locks the open file, which this process keeps after flock exits.
    const stdio = ['inherit', 'inherit', 'inherit', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', 'ignore', fd];
    const wait = String(Math.floor((count(TENTHS, '100') + 9) / 10));
    // 75 is no code flock itself uses, so only a timeout reads as a busy lock.
    const status = exitStatus(childProcess.spawnSync(flock, ['-w', wait, '-E', '75', '9'], { stdio }));
    if (status === 75) throw new LockBusy(base, 'flock');
    if (status !== 0) throw new LockFailed(`${naming.plugin}: cannot lock ${base} (flock exited ${status})`);
    pause('lock-held');
    return fn();
  } finally {
    fs.closeSync(fd);
  }
}

// The field dr_proc_start prints from a /proc/PID/stat line: the 22nd,
// counted after the command name's last ")", which may hold spaces.
function statStart(text) {
  const line = text.split(/\r?\n/)[0];
  const at = line.lastIndexOf(') ');
  const fields = (at < 0 ? line : line.slice(at + 2)).split(/[ \t]+/).filter(Boolean);
  return fields[19] ?? '';
}

function psStart(pid) {
  const result = childProcess.spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' });
  return result.stdout || '';
}

// dr_proc_start PID as $(…) gives it; on win32 from MSYS's /proc, null when
// it has no such process. A cat that cannot be started throws: it says
// nothing about the process.
function procStart(pid) {
  if (win32) {
    const result = childProcess.spawnSync('cat', [`/proc/${pid}/stat`], { encoding: 'utf8' });
    if (result.error) throw result.error;
    return result.status === 0 && result.stdout ? statStart(result.stdout) : null;
  }
  let stat;
  try {
    stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  } catch {
    return psStart(pid).replace(/\n+$/, '');
  }
  return statStart(stat);
}

// The process id the shell's $$ names: node's own, or on win32 the bash
// wrapper's MSYS pid.
export function selfPid() {
  return win32 ? process.env[WRAPPER_PID] || '' : String(process.pid);
}

let owner;
registerReset(() => { owner = undefined; });

// This process's pid and start as dr_lock_claim records them. On win32 the
// owner is the bash wrapper, whose MSYS pid the shell's judges see, with the
// start its /proc gives after it exec'd node: read once, before any lock
// directory is taken, and kept only when read.
function ownerRecord() {
  if (owner) return owner;
  if (win32) {
    const pid = process.env[WRAPPER_PID] || '';
    const start = /^[0-9]+$/.test(pid) ? procStart(pid) : null;
    if (start === null) throw new LockFailed(`${naming.plugin}: no wrapper process id; run through the bash wrapper`);
    owner = { pid, start: `${start}\n` };
  } else {
    let start;
    try {
      start = `${statStart(fs.readFileSync(`/proc/${process.pid}/stat`, 'utf8'))}\n`;
    } catch {
      start = psStart(process.pid);
    }
    owner = { pid: String(process.pid), start };
  }
  return owner;
}

let hostName;
registerReset(() => { hostName = undefined; });

// dr_host_id: on macOS LocalHostName, which stays put when the network
// renames the machine; elsewhere the kernel's hostname from /proc, which is
// what the shell reads, else uname -n's.
export function hostId() {
  if (hostName === undefined) {
    let name = '';
    if (process.platform === 'darwin') {
      const result = childProcess.spawnSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' });
      if (!result.error && result.status === 0) name = result.stdout.replace(/\n+$/, '');
    } else {
      name = readValue('/proc/sys/kernel/hostname').split(/\r?\n/)[0];
    }
    hostName = name || os.hostname();
  }
  return hostName;
}

export function hostIsSelf(host) {
  return host !== '' && (host === hostId() || host === os.hostname());
}

// A file's text as $(cat FILE) gives it: '' when it cannot be read.
function readValue(file) {
  try {
    return fs.readFileSync(file, 'utf8').replace(/\n+$/, '');
  } catch {
    return '';
  }
}

const tryRun = action => {
  try {
    action();
    return true;
  } catch {
    return false;
  }
};
const makeDir = dir => tryRun(() => fs.mkdirSync(dir));
const removeDir = dir => tryRun(() => fs.rmdirSync(dir));
// bash's noclobber create: only one process creates the file.
const createClaim = dir => tryRun(() => fs.closeSync(fs.openSync(`${dir}/claim`, 'wx')));
// rm -f: a file that will not go (held open on win32) does not stop the rest.
const removeFiles = (dir, ...names) => names.forEach(name => tryRun(() => fs.rmSync(`${dir}/${name}`, { force: true })));

// dr_lock_old: DIR last changed more than the stale age ago, by the real clock.
function isOld(dir) {
  const stat = fs.statSync(dir, { throwIfNoEntry: false });
  if (!stat) return false;
  return Math.floor(Date.now() / 1000) - Math.floor(stat.mtimeMs / 1000) > count(STALE_SECONDS, '30');
}

// The holder of a record is provably gone: no such process, or one started
// at another time. On win32 MSYS's /proc decides, since the pid is MSYS's.
export function holderGone(pid, start) {
  let now;
  if (win32) {
    // A holder that cannot be judged is kept: the waiter then fails busy.
    try {
      now = procStart(pid);
    } catch {
      return false;
    }
    if (now === null) return true;
  } else {
    let signalled = true;
    try {
      process.kill(Number(pid), 0);
    } catch {
      signalled = false;
    }
    if (fs.existsSync('/proc/self')) {
      if (!signalled && !fs.existsSync(`/proc/${pid}`)) return true;
      now = procStart(pid);
    } else {
      // One ps answers both: no start means no such process.
      now = psStart(pid).replace(/\n+$/, '');
      if (!signalled && now === '') return true;
    }
  }
  return start !== '' && now !== '' && now !== start;
}

// dr_lock_reclaim: remove LOCK when its owner provably exited, under the
// LOCK.reclaim guard, so one reclaimer cannot remove a lock another just took.
function reclaim(lock) {
  reclaims++;
  const guard = `${lock}.reclaim`;
  if (!makeDir(guard)) {
    // Set aside before it is judged, so a guard taken since is given back.
    const aside = `${guard}.stale-${process.pid}`;
    if (!isOld(guard) || !tryRun(() => fs.renameSync(guard, aside))) return false;
    if (!isOld(aside)) {
      if (!fs.existsSync(guard)) tryRun(() => fs.renameSync(aside, guard));
      return false;
    }
    removeFiles(aside, 'claim');
    removeDir(aside);
    if (!(makeDir(guard) && createClaim(guard))) return false;
  } else if (!createClaim(guard)) {
    return false;
  }
  const pid = readValue(`${lock}/pid`);
  const host = readValue(`${lock}/host`);
  const start = readValue(`${lock}/start`);
  let stale = false;
  if (pid === '' && fs.statSync(lock, { throwIfNoEntry: false })?.isDirectory()) {
    stale = isOld(lock);
  } else if (/^[0-9]+$/.test(pid) && hostIsSelf(host)) {
    stale = holderGone(pid, start);
  }
  // Only the instance judged is removed: its owner may have released it and
  // another process taken it since.
  if (stale && readValue(`${lock}/pid`) !== pid) stale = false;
  if (stale) {
    removeFiles(lock, 'pid', 'start', 'host', 'claim');
    stale = removeDir(lock);
  }
  removeFiles(guard, 'claim');
  removeDir(guard);
  return stale;
}

// dr_lock_claim: the owner record, pid last; a lock without one is unowned.
function claim(dir, record) {
  tryRun(() => fs.writeFileSync(`${dir}/start`, record.start));
  if (tryRun(() => {
    fs.writeFileSync(`${dir}/host`, `${hostId()}\n`);
    fs.writeFileSync(`${dir}/pid`, `${record.pid}\n`);
  })) return true;
  removeFiles(dir, 'start', 'host', 'pid', 'claim');
  removeDir(dir);
  return false;
}

// The holder answers a signal probe (EPERM: alive, another user's). On win32
// the pid is MSYS's, which node cannot probe, so it counts as answering.
function answers(pid) {
  if (win32) return true;
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

// dr_lock_wait: take DIR within the wait, as lib/lock.sh does: mkdir only
// while DIR is absent; the full reclaim on the first poll, a changed or
// incomplete record, a holder that does not answer, or once per 1000 ms
// slept; a complete record of another host never. Sleeps 10-19 ms for the
// first second, then 100 ms (100 ms on win32); the last is clipped.
function waitTake(dir) {
  const limit = count(TENTHS, '100') * 100;
  let slept = 0;
  let checked = -1000;
  let seen = '';
  for (;;) {
    if (!fs.existsSync(dir) && makeDir(dir) && createClaim(dir)) return true;
    const pid = readValue(`${dir}/pid`);
    const host = readValue(`${dir}/host`);
    const complete = pid !== '' && host !== '';
    if (complete && !hostIsSelf(host)) {
      // Another machine's holder is never judged here.
    } else if (complete && pid === seen && slept - checked < 1000 && answers(pid)) {
      // A live holder, judged recently.
    } else {
      seen = pid;
      checked = slept;
      if (reclaim(dir) && makeDir(dir) && createClaim(dir)) return true;
    }
    if (slept >= limit) return false;
    const step = Math.min(win32 || slept >= 1000 ? 100 : 10 + Math.floor(Math.random() * 10), limit - slept);
    lockSleep(step);
    slept += step;
  }
}

function release(dir, record) {
  if (readValue(`${dir}/pid`) !== record.pid || !hostIsSelf(readValue(`${dir}/host`))) return;
  removeFiles(dir, 'pid', 'start', 'host', 'claim');
  removeDir(dir);
}

function directoryLocked(base, fn) {
  const record = ownerRecord();
  // One conversion for every path under the lock directory.
  const dir = `${toNative(base.replace(/\/+$/, ''))}${base.endsWith('/') ? '/' : ''}.lockd`;
  // mkdir fails here for a reason no wait cures; read as busy, it would wait.
  if (!fs.existsSync(path.dirname(dir))) throw new LockFailed(`${base}.lockd: No such file or directory`);
  if (!waitTake(dir) || !claim(dir, record)) {
    // dr_lock_busy: the holder's pid and host, when its owner record reads.
    const pid = readValue(`${dir}/pid`);
    const host = readValue(`${dir}/host`);
    throw new LockBusy(base, pid && host ? `pid ${pid} on ${host}; if it is gone, remove ${base}.lockd` : '');
  }
  try {
    return fn();
  } finally {
    release(dir, record);
  }
}

// locked(base, fn) — dr_locked: run fn holding BASE's lock: the directory
// BASE.lockd with its owner record always, then, holding it, flock on
// BASE.lock where the flock program answers (never on win32, where bash
// never takes it). An older release locks with flock alone, so the inner
// flock still excludes it, while every process of this release meets on the
// directory whatever its PATH. Returns fn's value; throws LockBusy when
// either lock is not had within the wait (a busy flock after the directory
// is released), LockFailed when flock fails otherwise and when DAGENTS_FAIL_AT
// is `lock`, before either lock is tried.
export function locked(base, fn) {
  if (failAt('lock')) throw new LockFailed(`${naming.plugin}: cannot lock ${base} (DAGENTS_FAIL_AT)`);
  const flock = process.env[FLOCK] || 'flock';
  const inner = !win32 && commandAnswers(flock);
  return directoryLocked(base, () => {
    if (inner) return flockLocked(flock, base, fn);
    pause('lock-held');
    return fn();
  });
}
