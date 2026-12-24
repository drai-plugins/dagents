// An auto run that only hands off, looked at a second time and from outside: context-size and the task
// line. The rest is in auto-run-handoff-only-qa.acceptance.test.mjs, the cockpit's side in
// cockpit/auto-run-handoff-only-qa.acceptance.test.ts. Every test builds its own temporary repository.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { S, script, trim } from './auto-run-parts.mjs';
import { E, PHASES, ar, setState, ok, started, size, ctx, lastLine, control, KINDS, SIZES, executeRun, ledger, brief } from './auto-run-handoff-only-qa-parts.mjs';

test('with a run bound, context-size and each kind print what they print with no run', async () => {
  const ctl = control();
  const seen = [];
  // The line with no run bound has no phase, so each kind and size is read once.
  const wants = new Map();
  for (const phase of PHASES) {
    for (const kind of KINDS) {
      const run = await started(phase);
      for (const tokens of SIZES) {
        const key = `${kind.join(' ')}|${tokens}`;
        if (!wants.has(key)) wants.set(key, ctx(ctl.d, ctl.s, tokens, kind));
        const want = wants.get(key);
        setState(run.d, (v) => { v.phase = phase; });
        const got = ctx(run.d, run.s, tokens, kind);
        assert.equal(got, want, `${phase} ${kind.join(' ')} ${tokens}`);
        seen.push(got);
      }
    }
  }
  // Literals of the attended rule at this window and budget.
  assert.equal(ctx(ctl.d, ctl.s, 320000, []), '5|budget: 320k of 300k (106%) — handoff');
  assert.equal(ctx(ctl.d, ctl.s, 320000, ['--tail', '2']), '0|budget (last 2 tasks): 320k of 300k (106%) — ok');
  assert.equal(ctx(ctl.d, ctl.s, 100000, ['--plan']), '0|budget (plan): 100k of 450k (22%) — ok');
  assert.equal(ctx(ctl.d, ctl.s, 260000, ['--wave', '2']), '5|budget (wave of 2): 260k of 160k (162%) — handoff');
  assert.equal(ctx(ctl.d, ctl.s, 320000, ['--wave', '1']), '5|budget (wave of 1): 320k of 300k (106%) — handoff');
  assert.ok(seen.some((x) => x.startsWith('5|')) && seen.some((x) => x.startsWith('0|')));
});

test('a run with an unknown size says unknown, exit 3, as with no run', async () => {
  const run = await started('plan');
  fs.rmSync(`${S.HOME}/.claude/dagents/sessions/by-id/${run.s}.json`, { force: true });
  const r = script('context-size', [], { cwd: run.d, extra: E({ CLAUDE_CODE_SESSION_ID: `${run.s}-nobody` }) });
  const c = control();
  const r0 = script('context-size', [], { cwd: c.d, extra: E({ CLAUDE_CODE_SESSION_ID: `${c.s}-nobody` }) });
  assert.equal(r.status, 3);
  assert.equal(r0.status, 3);
  assert.match(trim(r.stdout), /^budget: unknown.* — unknown — /);
  assert.equal(trim(r.stdout), trim(r0.stdout));
});

test('no budget line says compact, no exit is 6, pending prints only clear, resume, switch or none', async () => {
  for (const phase of PHASES) {
    const run = await started(phase);
    for (const kind of KINDS) {
      for (const tokens of [100000, 320000, 400000, 700000]) {
        size(run.s, tokens, run.d);
        const r = script('context-size', kind, { cwd: run.d, extra: E({ CLAUDE_CODE_SESSION_ID: run.s }) });
        assert.notEqual(r.status, 6, `${phase} ${kind} ${tokens}`);
        assert.ok(!/\bcompact\b/i.test(r.stdout), r.stdout);
        assert.match(trim((await ar(run.d, run.s, ['pending'])).stdout), /^(clear|resume|switch|none)$/);
      }
    }
  }
});

test('dagents has no early boundary: a plain task line says ok below the budget and handoff past it', async () => {
  const run = await executeRun();
  assert.equal(brief(run.d, run.s, 260000, 1), 'budget: 260k of 300k (86%) — ok');
  assert.equal(brief(run.d, run.s, 299000, 1), 'budget: 299k of 300k (99%) — ok');
  assert.equal(brief(run.d, run.s, 320000, 1), 'budget: 320k of 300k (106%) — handoff');
});

test('in strict mode a --final or --tail line never says handoff, with a run bound or not', async () => {
  const ctl = control();
  for (const phase of ['spec', 'plan', 'execute', 'final', 'finish']) {
    const run = await started(phase);
    for (const kind of [['--final'], ['--tail', '1'], ['--tail', '2']]) {
      for (const tokens of [100000, 260000, 320000, 400000, 600000, 900000]) {
        // The line with no run bound has no phase: it is read in the first phase only.
        for (const [d, s, who] of phase === 'spec' ? [[run.d, run.s, 'run'], [ctl.d, ctl.s, 'no run']] : [[run.d, run.s, 'run']]) {
          const line = ctx(d, s, tokens, kind);
          assert.match(line, /^0\|budget .*— ok$/, `${who} ${phase} ${kind} ${tokens}: ${line}`);
          assert.ok(!/handoff/.test(line), line);
        }
      }
    }
  }
  // The line auto-run task-complete prints for the last two tasks and the final phases.
  for (const [phase, done] of [['execute', 4], ['execute', 5], ['execute', 6], ['final', null], ['finish', null]]) {
    for (const tokens of [320000, 500000, 900000]) {
      const run = await started(phase, { plan: phase === 'final' || phase === 'finish' });
      if (done !== null) ledger(run.d, done);
      size(run.s, tokens, run.d);
      const r = await ar(run.d, run.s, ['task-complete']);
      assert.equal(r.status, 0, `${phase} ${done}: ${r.stdout}${r.stderr}`);
      assert.match(lastLine(r.stdout), /^budget .* — ok — /, `${phase} ${done} ${tokens}: ${r.stdout}`);
    }
  }
  // The last two tasks and the final review through task-brief.
  const run = await executeRun();
  ledger(run.d, 4);
  for (const tokens of [320000, 500000, 900000]) assert.match(brief(run.d, run.s, tokens, 5), /^budget \(last 2 tasks\): .* — ok$/, `${tokens}`);
  ledger(run.d, 6);
  assert.match(brief(run.d, run.s, 500000, 6), /— ok$/);
});
