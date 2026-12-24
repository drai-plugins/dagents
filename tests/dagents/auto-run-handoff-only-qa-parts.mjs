// The setup and helpers both dagents auto-run-handoff-only QA suites share.
// Importing this module runs setup(): each suite file is its own process, so
// each gets its own temporary home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { after } from 'node:test';
import { S, call, edit, git, gitRepo, json, lines, now, runStateFile, script, setup, teardown, trim, write } from './auto-run-parts.mjs';

setup();
after(teardown);
export const TMP = S.TMP;
// A compaction window of 800,000 and a pinned task budget of 300,000: task
// budget 300k, plan limit 450k, final-phase limit 680k, a wave of 2 reserves 140k.
fs.mkdirSync(`${S.HOME}/.claude/dagents/sessions/by-id`, { recursive: true });
write(`${S.HOME}/.claude/settings.json`, '{"autoCompactWindow":800000}\n');
export const E = (extra = {}) => ({ LC_ALL: 'C', DAGENTS_BUDGET: '300000', DAGENTS_BIND_WAIT: undefined, CLAUDE_PLUGIN_DATA: undefined, ...extra });

export const SPEC = 'docs/dagents/specs/2026-12-07-widget-design.md';
export const PLAN = 'docs/dagents/plans/2026-12-07-widget.md';
export const LEDGER = '.dagents/sdd/2026-12-07-widget/progress.md';
export const PHASES = ['spec', 'plan', 'execute', 'final', 'finish'];

export function repo(tasks = 6) {
  const d = fs.mkdtempSync(`${TMP}/r.`).replace(/\\/g, '/');
  fs.rmdirSync(d);
  gitRepo(d);
  write(`${d}/${SPEC}`, '# Spec\n');
  let text = `# Widget Implementation Plan\n\n**Spec:** \`${SPEC}\`\n\n`;
  text += '**Execution:** inline — `claude --model sonnet --effort high` — Task 1 scores 4\n\n## Task index\n\n';
  for (let i = 1; i <= tasks; i++) text += `${i}. Task ${i}\n`;
  for (let i = 1; i <= tasks; i++) text += `\n### Task ${i}: Task ${i}\n\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\nBody.\n`;
  write(`${d}/${PLAN}`, text);
  git('-C', d, 'add', '-A');
  git('-C', d, 'commit', '-q', '-m', 'plan');
  return d;
}
export const beat = (sid) => write(`${S.HOME}/.claude/dagents/sessions/cockpit/${sid.replace(/[^A-Za-z0-9]/g, '-')}`, `${now()}\n`);
export function ar(d, s, args, extra = {}) {
  beat(s);
  return call(d, ['--session', s, ...args], E({ CLAUDE_CODE_SESSION_ID: s, ...extra }));
}
export const nextStep = (d, s, args) => call(d, args, E({ CLAUDE_CODE_SESSION_ID: s }), 'next-step');
export const state = (d) => json(runStateFile(d));
export const setState = (d, fn) => edit(runStateFile(d), fn);
export async function ok(pending, what) {
  const r = await pending;
  assert.equal(r.status, 0, `${what}: ${r.stdout}${r.stderr}`);
  return r;
}
let runs = 0;
// A run of its own in PHASE; the phase is written into the run file for the
// budget checks. With plan: true, a plan is attached on a branch of its own.
export async function started(phase, { plan = false } = {}) {
  const d = repo();
  const s = `s-${phase}-${++runs}`;
  await ok(ar(d, s, ['start', '--spec', SPEC, '--isolation', 'in-place']), 'start');
  if (plan || phase === 'execute') {
    await ok(ar(d, s, ['phase', 'plan']), 'phase plan');
    await ok(ar(d, s, ['attach', '--plan', PLAN]), 'attach');
    git('-C', d, 'checkout', '-q', '-b', 'auto/widget');
    await ok(ar(d, s, ['setup-branch', 'auto/widget']), 'setup-branch');
    if (phase === 'execute') await ok(ar(d, s, ['phase', 'execute']), 'phase execute');
  }
  if (state(d).phase !== phase) setState(d, (v) => { v.phase = phase; });
  assert.equal(state(d).phase, phase);
  return { d, s };
}
// size SESSION TOKENS CWD: the session's record and a transcript at that size
export function size(sid, tokens, cwd) {
  const tp = `${TMP}/tr-${sid}.jsonl`;
  write(tp, `${JSON.stringify({ type: 'assistant', isSidechain: false, message: { model: 'claude-opus-5-5', usage: { input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })}\n`);
  write(`${S.HOME}/.claude/dagents/sessions/by-id/${sid}.json`, `${JSON.stringify({ session_id: sid, transcript_path: tp, cwd })}\n`);
}
// "<status>|<line without its source>"
export function ctx(d, s, tokens, args = [], extra = {}) {
  size(s, tokens, d);
  const r = script('context-size', args, { cwd: d, extra: E({ CLAUDE_CODE_SESSION_ID: s, ...extra }) });
  return `${r.status}|${body(trim(r.stdout))}`;
}
export function body(out) {
  const at = out.indexOf(' — source: ');
  return at >= 0 ? out.slice(0, at) : out;
}
export const lastLine = (text) => lines(trim(text)).at(-1) ?? '';
// An unbound session in a repository of its own, the control of the comparisons.
export const control = () => ({ d: repo(), s: `s-none-${++runs}` });

export const KINDS = [[], ['--final'], ['--tail', '1'], ['--tail', '2'], ['--plan'], ['--wave', '1'], ['--wave', '2']];
export const SIZES = [100000, 239000, 260000, 320000, 400000];

export async function executeRun() {
  return started('execute');
}
export function ledger(d, done) {
  let text = `# SDD ledger — plan: ${PLAN}\n`;
  for (let i = 1; i <= done; i++) text += `Task ${i}: complete (commit abc123${i})\n`;
  write(`${d}/${LEDGER}`, text);
}
export function brief(d, s, tokens, task, extra = {}) {
  size(s, tokens, d);
  const r = script('task-brief', [PLAN, String(task)], { cwd: d, extra: E({ CLAUDE_CODE_SESSION_ID: s, ...extra }) });
  return body(lastLine(r.stdout));
}
