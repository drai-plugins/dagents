// The fixtures of the next-step-*.test.mjs files (once next-step.test.sh): a
// temporary HOME and the shared repository with its demo plan, the run the
// shell suite made through run(), and the fixtures it sourced. Each check is
// one node:test of the shell check's name, asserting on the value the shell
// compared, built the same way.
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
export const SCRIPT = `${PROOT}/scripts/next-step`;
export const win32 = process.platform === 'win32';
export const S = { TMP: '', HOME: '' };
let BASE = {};
const children = new Set();

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const read = (file) => fs.readFileSync(file, 'utf8');
export const readOr = (file) => {
  try {
    return read(file);
  } catch {
    return '';
  }
};
export const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
export const exists = (file) => fs.existsSync(file);
export const isFile = (file) => fs.existsSync(file) && fs.statSync(file).isFile();
export const rm = (...files) => {
  for (const f of files) fs.rmSync(f, { recursive: true, force: true });
};
export const mkdir = (...dirs) => {
  for (const d of dirs) fs.mkdirSync(d, { recursive: true });
};
// What $(…) keeps of a command's output.
export const trim = (s) => s.replace(/\n+$/, '');
export const lines = (s) => (s === '' ? [] : s.replace(/\n$/, '').split('\n'));
// grep -c: the lines PRED (a RegExp or a function) matches.
export const grepC = (s, pred) => lines(s).filter((l) => (pred instanceof RegExp ? pred.test(l) : pred(l))).length;
export const grepFile = (file, pred) => (exists(file) ? grepC(read(file), pred) : 0);
export const yesNo = (file) => (isFile(file) ? 'yes' : 'no');

export function check(name, got, want) {
  test(name, () => assert.equal(String(got), String(want)));
}
export function skip(name, why) {
  test(name, { skip: why }, () => {});
}
export function has(name, haystack, needle) {
  test(name, () => assert.ok(haystack.includes(needle), `missing: [${needle}]\nin: [${haystack}]`));
}
export function lacks(name, haystack, needle) {
  test(name, () => assert.ok(!haystack.includes(needle), `unexpected: [${needle}]`));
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
  const r = spawnSync('git', args, { env: BASE, encoding: 'utf8', timeout: 120000, maxBuffer: 64 << 20 });
  if (r.error || r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.error ?? r.stderr}`);
  return r.stdout;
}
export const gitTop = (dir) => trim(git('-C', dir, 'rev-parse', '--show-toplevel'));
// bash -c SCRIPT with ARGS as $1…, in the suite's environment.
export function sh(script, args = [], { cwd = S.TMP, extra = {}, input } = {}) {
  const r = spawnSync('bash', ['-c', script, '_', ...args], { cwd, env: env(extra), encoding: 'utf8', timeout: 300000, input, maxBuffer: 64 << 20 });
  if (r.error) throw r.error;
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}
// A script of the plugin other than next-step and auto-run, run as the shell did.
export function script(name, args, { cwd = S.TMP, extra = {} } = {}) {
  const r = spawnSync('bash', [`${PROOT}/scripts/${name}`, ...args], { cwd, env: { ...env(extra), PWD: cwd }, encoding: 'utf8', timeout: 300000 });
  if (r.error) throw r.error;
  return { stdout: r.stdout, stderr: r.stderr, status: r.status };
}

// One next-step call from DIR: main() in process, or the wrapper under
// DR_RUN_SPAWNED=1; the output as $(…) keeps it.
export async function ns(dir, args, extra = {}, name = 'next-step') {
  const r = await runMain('dagents', name, args, { cwd: dir, env: env(extra) });
  return { out: trim(r.stdout), err: trim(r.stderr), stdout: r.stdout, stderr: r.stderr, status: r.status };
}
// run DIR ARGS…: next-step's stdout in R.out, its exit in R.status, its stderr in R.err.
export const R = { out: '', status: 0, err: '' };
export async function run(dir, args, extra = {}) {
  const r = await ns(dir, args, extra);
  R.out = r.out;
  R.status = r.status;
  R.err = r.err;
  return r;
}
// A call that runs beside the test: always the wrapper, in the background.
export function background(cwd, file, args, extra = {}) {
  return new Promise((resolve) => {
    const child = spawn('bash', [file, ...args], { cwd, env: { ...env(extra), PWD: cwd }, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (error) => {
      children.delete(child);
      resolve({ stdout, stderr: `${stderr}${error.message}`, status: 127 });
    });
    child.on('close', (status) => {
      children.delete(child);
      resolve({ stdout, stderr, status });
    });
  });
}
export async function waitFor(file, tries = 100, ms = 100) {
  for (let i = 0; i < tries; i++) {
    if (exists(file)) return true;
    await sleep(ms);
  }
  return false;
}

// write_plan FILE EXECUTION PROGRAM [TASK3_RISK]: the demo plan, three tasks and a fenced heading.
export function writePlan(file, exec, prog, risk = 0) {
  let t = '# Demo Implementation Plan\n\n**Spec:** `docs/specs/demo.md`\n\n';
  t += `${exec}\n\n`;
  if (prog) t += `${prog}\n\n`;
  t += '## Task index\n\n1. First\n2. Second\n3. Third\n\n';
  t += '### Task 1: First thing\n\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\nBody.\n\n```bash\n### Task 9: fenced, not a task\n```\n\n';
  t += '### Task 2: Second thing\n\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\nBody.\n\n';
  // Scored so that review-route grades every task review=group: a held task
  // is then followed by one that can still be dispatched.
  t += `### Task 3: Third thing\n\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk ${risk} = ${risk + 1}\n\nBody.\n`;
  write(file, t);
}
export const EXEC_SUB = '**Execution:** subagent — `claude --model sonnet --effort high` — Task 2 scores 4';
export const PROG_NEXT = '**Program:** `docs/specs/program.md` — sub-project 2 of 5 — next: Session budget';
// The session the adhoc and project cases run as.
export const S0 = 'a0000000-0000-0000-0000-000000000000';
export const PLAN_REL = 'docs/plans/2026-01-01-demo.md';

// inflight_live SESSION: the record and the transcript of SESSION under HOME,
// with one live agent launch.
export function inflightLive(sid, home = S.HOME) {
  const dir = `${home}/.claude/dagents/sessions`;
  const tp = `${dir}/transcripts/${sid}.jsonl`;
  write(`${dir}/by-id/${sid}.json`, `${JSON.stringify({ session_id: sid, transcript_path: tp }, null, 2)}\n`);
  write(tp, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_live', name: 'Agent', input: { description: 'Background work' } }] } })}\n`
    + `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_live', content: 'Async agent launched successfully.\nagentId: a-live (internal ID)' }] } })}\n`);
}

export async function teardown() {
  for (const child of children) child.kill();
  rm(S.TMP);
}

// The shared repository: one commit holding the demo plan, as every part starts.
export function setup() {
  S.TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'next-step-'))).replace(/\\/g, '/');
  S.HOME = `${S.TMP}/home`;
  mkdir(S.HOME);
  BASE = {
    ...process.env, HOME: S.HOME, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  for (const key of ['CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'AR_SESSION', 'NODE_TEST_CONTEXT']) delete BASE[key];
  // node:test ends the root test before a file's top-level await settles: a
  // part calls teardown() as its last step.
  process.on('exit', () => {
    for (const child of children) child.kill();
    rm(S.TMP);
  });
  const REPO = `${S.TMP}/repo`;
  git('init', '-q', REPO);
  const ROOT = gitTop(REPO);
  const PLAN = `${REPO}/${PLAN_REL}`;
  mkdir(`${REPO}/docs/plans`);
  writePlan(PLAN, EXEC_SUB, PROG_NEXT);
  git('-C', REPO, 'add', '-A');
  git('-C', REPO, 'commit', '-qm', 'init');
  const LEDGER_DIR = `${REPO}/.dagents/sdd/2026-01-01-demo`;
  return {
    TMP: S.TMP, HOME: S.HOME, REPO, ROOT, PLAN, LEDGER_DIR,
    LEDGER_SHOWN: `${ROOT}/.dagents/sdd/2026-01-01-demo/progress.md`,
    HANDOFF: `${REPO}/.dagents/handoff/2026-01-01-demo.md`,
    AD_H: `${ROOT}/.dagents/handoff/adhoc-a0000000.md`,
    DRAFT_H: `${ROOT}/.dagents/handoff/draft.md`,
    // ledger LINE…: the demo plan's ledger, its identity line first.
    ledger: (...ls) => write(`${LEDGER_DIR}/progress.md`, `# SDD ledger — plan: ${PLAN_REL}\n${ls.map((l) => `${l}\n`).join('')}`),
  };
}
