// The fixtures of the auto-run-part-*.test.mjs files (once auto-run.test.sh):
// a temporary HOME and repository, the calls the shell suite made through ar
// and side, and fixtures/run-state.sh in Node.
// Each check is one node:test of the shell check's name, asserting on the
// value the shell compared, built the same way.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { REPO_ROOT, runMain } from './core/core-harness.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, '/');
export const PROOT = `${REPO_ROOT.replace(/\\/g, '/')}/plugins/dagents`;
export const AR = `${PROOT}/scripts/auto-run`;
export const SPEC = 'docs/dagents/specs/2026-10-13-widget-design.md';
export const win32 = process.platform === 'win32';
const flockOnPath = !spawnSync('flock', ['--version'], { stdio: 'ignore' }).error;
// command -v flock, and the shell's `! msys && command -v flock`.
export const FLOCK = flockOnPath;
export const HAS_FLOCK = !win32 && flockOnPath;

// The shared state the shell kept in variables: REPO and STATE_REPO move.
export const S = { TMP: '', HOME: '', REPO: '', STATE_REPO: '' };
let BASE = {};
const children = new Set();

export const now = () => Math.floor(Date.now() / 1000);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const read = (file) => fs.readFileSync(file, 'utf8');
export const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
export const exists = (file) => fs.existsSync(file);
// What $(…) keeps of a command's output.
export const trim = (s) => s.replace(/\n+$/, '');
export const both = (r) => r.stdout + r.stderr;
export const lines = (s) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
// grep -c: the lines PRED (a RegExp or a function) matches.
export const grepC = (s, pred) => lines(s).filter((l) => (pred instanceof RegExp ? pred.test(l) : pred(l))).length;
export const line = (s, n) => lines(s)[n - 1] ?? '';
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function check(name, got, want) {
  test(name, () => assert.equal(String(got), String(want)));
}
export function skip(name, why) {
  test(name, { skip: why }, () => {});
}

export const env = (extra = {}) => {
  const e = { ...BASE };
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) delete e[key];
    else e[key] = String(value);
  }
  return e;
};

export function git(...args) {
  const r = spawnSync('git', args, { env: BASE, encoding: 'utf8', timeout: 60000 });
  if (r.error || r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.error ?? r.stderr}`);
  return r.stdout;
}
// A git call whose failure the suite let pass, as the shell did.
export function gitTry(...args) {
  return spawnSync('git', args, { env: BASE, encoding: 'utf8', timeout: 60000 }).status;
}
export function gitRepo(dir) {
  git('init', '-q', '-b', 'main', dir);
  git('-C', dir, 'commit', '-q', '--allow-empty', '-m', 'init');
}

// bash -c SCRIPT with ARGS as $1…, in the suite's environment and options.
export function sh(script, args = [], { cwd = S.TMP, extra = {} } = {}) {
  const r = spawnSync('bash', ['-c', `set -uo pipefail\n${script}`, '_', ...args], { cwd, env: env(extra), encoding: 'utf8', timeout: 120000 });
  if (r.error) throw r.error;
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}
// A script of the plugin other than auto-run and next-step, run as the shell did.
export function script(name, args, { cwd, extra = {}, root = PROOT } = {}) {
  const r = spawnSync('bash', [`${root}/scripts/${name}`, ...args], { cwd, env: { ...env(extra), PWD: cwd }, encoding: 'utf8', timeout: 120000 });
  if (r.error) throw r.error;
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

// One call of auto-run (or next-step) from CWD: main() in process, or the
// wrapper under DR_RUN_SPAWNED=1.
export function call(cwd, args, extra = {}, name = 'auto-run') {
  return runMain('dagents', name, args, { cwd, env: env(extra) });
}
// A call that runs beside the test: always the wrapper, in the background.
export function background(cwd, args, extra = {}) {
  return new Promise((resolve) => {
    const child = spawn('bash', [AR, ...args], { cwd, env: { ...env(extra), PWD: cwd }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (error) => {
      children.delete(child);
      resolve({ stdout, stderr: `${stderr}${error.message} (cwd ${cwd})`, status: 127 });
    });
    child.on('close', (status) => {
      children.delete(child);
      resolve({ stdout, stderr, status });
    });
  });
}
// A helper process the test keeps (a lock holder, a live pid).
export function hold(command, args, opts = {}) {
  const child = spawn(command, args, { env: env(), stdio: 'ignore', ...opts });
  children.add(child);
  child.done = new Promise((resolve) => {
    child.on('error', () => resolve(127));
    child.on('close', (status) => {
      children.delete(child);
      resolve(status);
    });
  });
  return child;
}
export async function waitFor(file, tenths = 100) {
  for (let i = 0; i < tenths; i++) {
    if (exists(file)) return true;
    await sleep(100);
  }
  return false;
}

const cockpitFile = (sid) => `${S.HOME}/.claude/dagents/sessions/cockpit/${sid.replace(/[^A-Za-z0-9]/g, '-')}`;
// beat SESSION [AGE]: the heartbeat a live cockpit writes, AGE seconds old.
export const beat = (sid, age = 0) => write(cockpitFile(sid), `${now() - age}\n`);
// stamp SESSION SECONDS: the heartbeat SECONDS before AT.
export const stamp = (sid, seconds, at) => write(cockpitFile(sid), `${at - seconds}\n`);
export const unbeat = (sid) => fs.rmSync(cockpitFile(sid), { force: true });
// live SESSION [AGO]: a by-id record and its transcript, AGO seconds old.
export function live(sid, ago) {
  const rec = `${S.HOME}/.claude/dagents/sessions/by-id/${sid}.json`;
  const tp = `${S.HOME}/.claude/projects/p/${sid}.jsonl`;
  write(tp, '{}\n');
  if (ago !== undefined) touch(tp, now() - ago);
  write(rec, `${JSON.stringify({ transcript_path: tp }, null, 2)}\n`);
}
export const touch = (file, epoch) => fs.utimesSync(file, epoch, epoch);
// touch -t 202001010000: local time.
export const Y2020 = new Date(2020, 0, 1, 0, 0, 0).getTime() / 1000;

// jq's type of a value.
export const jqType = (v) => (v === undefined || v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'object' ? 'object' : typeof v);
// jq -c '[.a, .b, …]': each key's value, null when absent.
export const pick = (v, keys) => JSON.stringify(keys.map((k) => (v?.[k] === undefined ? null : v[k])));
const tostring = (v) => (typeof v === 'string' ? v : JSON.stringify(v === undefined ? null : v));
export function json(file) {
  try {
    return JSON.parse(read(file));
  } catch {
    return undefined;
  }
}
// jq -r '.KEY' FILE (and '.KEY | tostring'): empty when the file is unreadable.
export function jf(file, key) {
  const v = json(file);
  return v === undefined ? '' : tostring(v[key]);
}
export function edit(file, fn) {
  const v = json(file);
  const out = fn(v) ?? v;
  write(file, `${JSON.stringify(out, null, 2)}\n`);
}
// A stream of JSON values (jq's output), one value at a time.
export function values(text) {
  const out = [];
  let depth = 0;
  let start = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    if ('{['.includes(c) && depth++ === 0) start = i;
    if ('}]'.includes(c) && --depth === 0) {
      out.push(JSON.parse(text.slice(start, i + 1)));
    }
  }
  return out;
}

// run_state_file REPO [SESSION]: the run file of SESSION in REPO (any
// session without one): the active one when exactly one is active, else the
// newest; with no run file, the legacy file's path.
export function runStateFile(repo, session = '') {
  const dir = `${repo}/.dagents/sdd/auto-run`;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.'));
  } catch {}
  const files = names
    .map((n) => ({ n, f: `${dir}/${n}`, m: fs.statSync(`${dir}/${n}`, { bigint: true }).mtimeNs }))
    .sort((a, b) => (a.m === b.m ? (a.n < b.n ? -1 : 1) : a.m > b.m ? -1 : 1))
    .map((x) => x.f);
  const kept = [];
  let active = '';
  let n = 0;
  for (const f of files) {
    const v = json(f);
    const str = (x) => (x === null || x === undefined ? '' : tostring(x));
    if (session && (!v || str(v.session) !== session)) continue;
    kept.push(f);
    if (v && str(v.active) === 'true') {
      active = f;
      n++;
    }
  }
  if (!kept.length) return `${repo}/.dagents/sdd/auto-run.json`;
  return n === 1 ? active : kept[0];
}
export function runStateId(repo, session) {
  const f = runStateFile(repo, session);
  const id = exists(f) ? json(f)?.runId : undefined;
  return id === undefined || id === null || id === '' ? 'legacy' : tostring(id);
}
export const stateFile = () => runStateFile(S.STATE_REPO);
export const field = (f) => jf(stateFile(), f);
export const rid = (sid) => runStateId(S.STATE_REPO, sid);

// ar ARGS…: a call from REPO, with a live cockpit in the session it names. A
// clearing session's handoff names it, as next-step writes it: a design-phase
// clear reads the one whose marker names the run's session, and with a plan
// attached the clear reads the keyed file next-step --target names.
export function arPrepare(args) {
  if (args[0] !== '--session') return;
  beat(args[1]);
  const h = `${S.REPO}/.dagents/handoff/stored.md`;
  if ((args[2] === 'clear' || args[2] === 'switch') && exists(h)) {
    const kept = lines(read(h)).filter((l) => !l.startsWith('<!-- next-step: '));
    write(h, `${[...kept, `<!-- next-step: kind=adhoc session=${args[1]} done=0 closed=0 subject=- at=${now()} -->`].join('\n')}\n`);
    const plan = json(stateFile())?.plan;
    if (plan && exists(`${S.REPO}/${plan}`)) fs.copyFileSync(h, `${S.REPO}/.dagents/handoff/${path.basename(plan)}`);
  }
}
export function ar(args, extra = {}) {
  arPrepare(args);
  return call(S.REPO, args, extra);
}
export function arBackground(args, extra = {}) {
  arPrepare(args);
  return background(S.REPO, args, extra);
}
// The same, from the linked worktree TMP/side: where an auto run's execution happens.
export const side = (args, extra = {}) => call(`${S.TMP}/side`, args, extra);

// stored_handoff: the handoff a clear reads, and the plans a run attaches.
export function storedHandoff() {
  write(`${S.REPO}/.dagents/handoff/stored.md`, [
    '# Handoff', '', '## Next session', '', '**Status:** plan saved', '**Next:** execute the plan', '',
    'Launch in `/work/repo`:', '', '```', 'claude --model sonnet --effort high', '```', '',
    'Paste as the first prompt:', '', '```', 'Execute docs/plan.md with dagents:subagent-driven-development.', '```', '',
  ].join('\n'));
  for (const f of ['plan', 'other']) if (!exists(`${S.REPO}/docs/${f}.md`)) write(`${S.REPO}/docs/${f}.md`, '# Plan\n\n### Task 1: One\n');
}
// The measured session: its settings, record and transcript.
export const transcript = () => `${S.HOME}/.claude/projects/p/s-1.jsonl`;
export const asst = (n) => `{"type":"assistant","isSidechain":false,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":${n}}}}\n`;
export function measuredSession() {
  write(`${S.HOME}/.claude/settings.json`, '{"autoCompactWindow": 800000}\n');
  live('s-1');
}
// part_fixtures NAME…: each named fixture a part run alone makes for itself.
// s-1's record is two hours old where the start part leaves off, and its
// transcript holds 700k tokens where the budget part does.
export function partFixtures(...names) {
  for (const name of names) {
    if (name === 'side' && !exists(`${S.TMP}/side`)) git('-C', S.REPO, 'worktree', 'add', '-q', '-b', 'side', `${S.TMP}/side`);
    if (name === 'stored' && !exists(`${S.REPO}/.dagents/handoff/stored.md`)) storedHandoff();
    if (name === 'session' && !exists(`${S.HOME}/.claude/dagents/sessions/by-id/s-1.json`)) live('s-1', 7200);
    if (name === 'measured' && !exists(`${S.HOME}/.claude/settings.json`)) {
      measuredSession();
      write(transcript(), asst(700000));
    }
  }
}

// A shell library function of the plugin, sourced as the suite sourced it.
export function lib(body, args = [], { cwd = S.REPO, extra = {}, libs = ['context', 'auto-run'] } = {}) {
  const sources = libs.map((l) => `. "${PROOT}/scripts/lib/${l}.sh"`).join(' && ');
  // Sourced with no arguments, as the suite sourced them; BODY gets ARGS.
  return sh(`__args=("$@"); set --; ${sources} && set -- "\${__args[@]}" && ${body}`, args, { cwd, extra });
}

export async function teardown() {
  for (const child of children) child.kill();
  fs.rmSync(S.TMP, { recursive: true, force: true });
}

// A HOME of its own for the checks after it.
export function useHome(home) {
  fs.mkdirSync(home, { recursive: true });
  S.HOME = home;
  BASE.HOME = home;
}

export function setup() {
  S.TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'auto-run-'))).replace(/\\/g, '/');
  S.HOME = `${S.TMP}/home`;
  fs.mkdirSync(S.HOME, { recursive: true });
  BASE = {
    ...process.env, HOME: S.HOME, MSYS_NO_PATHCONV: '1', DAGENTS_NO_SETTINGS: '1', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  for (const key of ['DAGENTS_BUDGET', 'DAGENTS_JQ', 'DAGENTS_FLOCK', 'DR_SUPERPOWERS_BUDGET', 'DR_SUPERPOWERS_JQ', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME',
    'CLAUDE_CODE_SESSION_ID', 'AR_SESSION', 'CLAUDE_PROJECT_DIR', 'DAGENTS_NOW', 'DAGENTS_PAUSE_AT', 'DAGENTS_PAUSE_DIR', 'DAGENTS_FAIL_AT',
    'AR_VERSION_CHECKED', 'AR_NO_BUDGET_LINE', 'NODE_TEST_CONTEXT']) delete BASE[key];
  // node:test ends the root test, and runs its after hooks, before a file's
  // top-level await settles: a part calls teardown() as its last step.
  process.on('exit', () => {
    for (const child of children) child.kill();
    fs.rmSync(S.TMP, { recursive: true, force: true });
  });
  S.REPO = `${S.TMP}/repo`;
  gitRepo(S.REPO);
  S.STATE_REPO = S.REPO;
}
