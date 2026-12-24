// An auto run that only hands off, looked at a second time and from outside: its scripts. context-size
// and the task line are in auto-run-handoff-only-qa-budget.acceptance.test.mjs, the cockpit's side in
// cockpit/auto-run-handoff-only-qa.acceptance.test.ts. Every test builds its own temporary repository.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PROOT, env, git, lines, read, script, trim, write } from './auto-run-parts.mjs';
import { TMP, E, SPEC, PLAN, repo, beat, ar, nextStep, state, setState, ok, started, size, ctx, body, lastLine, control, KINDS, ledger, brief } from './auto-run-handoff-only-qa-parts.mjs';

test('printing a budget line leaves the run pending as it was', async () => {
  for (const pending of ['switch', 'resume', 'clear']) {
    for (const phase of ['plan', 'execute', 'final', 'finish']) {
      const run = await started(phase);
      setState(run.d, (v) => { v.pending = pending; });
      for (const kind of KINDS) {
        for (const tokens of [100000, 260000, 320000, 400000]) {
          ctx(run.d, run.s, tokens, kind);
          assert.equal(state(run.d).pending, pending, `${pending} ${phase} ${kind} ${tokens}`);
        }
      }
      if (phase === 'execute') {
        brief(run.d, run.s, 400000, 1);
        assert.equal(state(run.d).pending, pending, `${pending} task lines`);
      }
      const r = await ar(run.d, run.s, ['ruling', 'add', 'a ruling']);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(state(run.d).pending, pending, `${pending} ${phase} ruling add`);
      assert.equal(trim((await ar(run.d, run.s, ['pending'])).stdout), pending);
    }
  }
});

test('auto-run after-compact and due are unknown subcommands, and the usage names neither', async () => {
  const run = await started('plan');
  const c = control();
  for (const [d, s] of [[run.d, run.s], [c.d, c.s]]) {
    for (const sub of ['after-compact', 'due', 'verdict']) {
      const r = await ar(d, s, [sub]);
      assert.equal(r.status, 2, `${sub}: ${r.stdout}${r.stderr}`);
    }
  }
  for (const args of [['--help'], ['help'], ['nonesuch']]) {
    const r = spawnSync('bash', [`${PROOT}/scripts/auto-run`, ...args], { cwd: run.d, env: { ...env(E({ CLAUDE_CODE_SESSION_ID: run.s })), PWD: run.d }, encoding: 'utf8', timeout: 60000 });
    const text = r.stdout + r.stderr;
    assert.ok(/usage: auto-run/.test(text), `${args}: ${text}`);
    assert.ok(!/after-compact/.test(text), `${args}: ${text}`);
    assert.ok(!/\bdue\b/.test(text), `${args}: ${text}`);
    assert.ok(!/regime/i.test(text), `${args}: ${text}`);
    assert.ok(!/\bverdict\b/.test(text), `${args}: ${text}`);
  }
});

// The line task-complete prints takes the kind of the run's phase (dagents prints none from phase or ruling add).
test('the line auto-run prints takes the kind of the run phase and the plan remaining tasks', async () => {
  for (const tokens of [100000, 320000, 400000]) {
    for (const [phase, done, kind] of [
      ['spec', null, ['--plan']], ['plan', null, ['--plan']],
      ['execute', 1, []], ['execute', 4, ['--tail', '2']], ['execute', 5, ['--tail', '1']], ['execute', 6, ['--final']],
      ['final', null, ['--final']], ['finish', null, ['--final']],
    ]) {
      const run = await started(phase, { plan: phase === 'final' || phase === 'finish' });
      if (done !== null) ledger(run.d, done);
      const ctl = control();
      const want = ctx(ctl.d, ctl.s, tokens, kind).split('|')[1];
      size(run.s, tokens, run.d);
      const r = await ar(run.d, run.s, ['task-complete']);
      assert.equal(r.status, 0, `${phase} ${done}: ${r.stdout}${r.stderr}`);
      assert.equal(body(lastLine(r.stdout)), want, `${phase} ${done} ${tokens}: ${r.stdout}`);
      assert.equal(state(run.d).phase, phase, `${phase} ${done}`);
    }
  }
});

// --- handoff files and clears ---
const WRITING = 'Continue dagents:writing-plans for the auto run `scripts/auto-run status` names';
let notesN = 0;
// Writes the handoff a cleared session resumes from: a draft before a plan is
// attached, the plan's handoff after. Returns the handoff file's path.
async function handoffFor(run, draft) {
  const notes = `${TMP}/notes-${++notesN}.md`;
  write(notes, '## State\n- stopped for the test\n');
  if (draft) {
    const file = trim((await ok(nextStep(run.d, run.s, ['--target', '--draft', draft, '--next', WRITING]), 'next-step --target')).stdout);
    await ok(nextStep(run.d, run.s, ['--notes', notes, '--draft', draft, '--next', WRITING]), 'next-step --draft');
    return file;
  }
  const file = trim((await ok(nextStep(run.d, run.s, ['--target', PLAN]), 'next-step --target')).stdout);
  await ok(nextStep(run.d, run.s, ['--notes', notes, PLAN]), 'next-step');
  return file;
}
function firstPrompt(file) {
  const ls = lines(read(file));
  const open = ls.indexOf('```', ls.indexOf('Paste as the first prompt:'));
  return ls.slice(open + 1, ls.indexOf('```', open + 1)).join('\n');
}
// A run in PHASE with its handoff written: drafts for spec and an unattached plan.
async function handedOff(phase, { attached = phase !== 'spec' && phase !== 'plan' } = {}) {
  const run = await started(phase, { plan: attached });
  const draft = attached ? null : phase === 'spec' ? SPEC : PLAN;
  run.handoff = await handoffFor(run, draft);
  run.clear = (args = []) => ar(run.d, run.s, ['clear', ...args]);
  return run;
}
const commit = (d) => git('-C', d, 'commit', '-q', '--allow-empty', '-m', 'progress');

test('compacted --seconds N counts one compaction and N seconds, and changes nothing else', async () => {
  for (const pending of ['none', 'clear', 'resume', 'switch']) {
    const run = await started('execute');
    setState(run.d, (v) => {
      v.pending = pending === 'none' ? null : pending;
      v.failures = 2;
    });
    const before = state(run.d);
    const r = await ar(run.d, run.s, ['compacted', '--seconds', '37']);
    assert.equal(r.status, 0, r.stderr);
    const after = state(run.d);
    assert.equal(after.compactions, (before.compactions ?? 0) + 1);
    assert.equal(after.totals.compactionSeconds, (before.totals?.compactionSeconds ?? 0) + 37);
    const strip = (v) => {
      const c = JSON.parse(JSON.stringify(v));
      delete c.compactions;
      if (c.totals) delete c.totals.compactionSeconds;
      return c;
    };
    const a = strip(after);
    const b = strip(before);
    assert.equal(a.failures, 2);
    assert.equal(a.pending, b.pending);
    assert.equal(a.pending ?? null, pending === 'none' ? null : pending);
    for (const k of Object.keys(b)) {
      if (['updated', 'updatedAt', 'lastActivity', 'log'].includes(k)) continue;
      assert.deepEqual(a[k], b[k], `${pending}: ${k} changed`);
    }
    assert.equal(trim((await ar(run.d, run.s, ['pending'])).stdout), pending);
    for (let i = 2; i <= 4; i++) {
      const again = await ar(run.d, run.s, ['compacted', '--seconds', '5']);
      assert.equal(again.status, 0, `call ${i}: ${again.stderr}`);
    }
    const last = state(run.d);
    assert.equal(last.compactions, (before.compactions ?? 0) + 4);
    assert.equal(last.totals.compactionSeconds, (before.totals?.compactionSeconds ?? 0) + 37 + 15);
    assert.equal(last.failures, 2);
    const counters = trim((await ar(run.d, run.s, ['counters'])).stdout);
    assert.match(counters, new RegExp(`^compactions: ${last.compactions} \\(${last.totals.compactionSeconds} s\\)$`, 'm'));
  }
});

for (const [phase, attached] of [['spec', false], ['plan', false], ['plan', true], ['execute', true], ['final', true], ['finish', true]]) {
  test(`auto-run clear after the handoff files: exit 0 and pending clear (${phase}${phase === 'plan' ? (attached ? ', attached' : ', no plan') : ''})`, async () => {
    const run = await handedOff(phase, { attached });
    const r = await run.clear();
    assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
    assert.equal(trim((await ar(run.d, run.s, ['pending'])).stdout), 'clear');
    assert.ok(firstPrompt(run.handoff).length > 0, 'the handoff has a first prompt');
  });
}

const stoppedText = async (run) => {
  const r = await ar(run.d, run.s, ['status']);
  return r.stdout + r.stderr;
};
for (const phase of ['spec', 'plan', 'final', 'finish']) {
  test(`the third plain clear without progress stops the run (${phase})`, async () => {
    const run = await handedOff(phase);
    assert.equal((await run.clear()).status, 0);
    assert.equal((await run.clear()).status, 0);
    const r = await run.clear();
    assert.equal(r.status, 5);
    assert.ok((r.stdout + r.stderr).includes(`3 self-resumes in ${phase} without progress`), r.stdout + r.stderr);
    assert.equal(state(run.d).active, false);
    assert.ok((await stoppedText(run)).includes(`3 self-resumes in ${phase} without progress`) || state(run.d).stopped === `3 self-resumes in ${phase} without progress`);
  });
}

test('progress between two clears restarts the count; the sixth plain clear stops the run whatever happened', async () => {
  const run = await handedOff('final');
  const got = [];
  for (const step of ['clear', 'clear', 'commit', 'clear', 'clear', 'commit', 'clear', 'commit']) {
    if (step === 'commit') commit(run.d);
    else got.push((await run.clear()).status);
  }
  assert.deepEqual(got, [0, 0, 0, 0, 0], 'five clears with progress between: none stops the run');
  const r = await run.clear();
  assert.equal(r.status, 5);
  assert.ok((r.stdout + r.stderr).includes('6 self-resumes in final'), r.stdout + r.stderr);
  assert.ok(!(r.stdout + r.stderr).includes('without progress'), r.stdout + r.stderr);
  assert.equal(state(run.d).active, false);
});

test('a phase change restarts the ceiling', async () => {
  const run = await handedOff('final');
  for (let i = 0; i < 5; i++) {
    assert.equal((await run.clear()).status, 0, `final clear ${i + 1}`);
    commit(run.d);
  }
  await ok(ar(run.d, run.s, ['phase', 'finish']), 'phase finish');
  assert.equal(state(run.d).phase, 'finish');
  for (let i = 0; i < 5; i++) {
    assert.equal((await run.clear()).status, 0, `finish clear ${i + 1}`);
    commit(run.d);
  }
  const r = await run.clear();
  assert.equal(r.status, 5);
  assert.ok((r.stdout + r.stderr).includes('6 self-resumes in finish'), r.stdout + r.stderr);
});

test('a phase change restarts the count without progress', async () => {
  const run = await handedOff('final');
  assert.equal((await run.clear()).status, 0);
  assert.equal((await run.clear()).status, 0);
  await ok(ar(run.d, run.s, ['phase', 'finish']), 'phase finish');
  assert.equal((await run.clear()).status, 0, 'first clear in finish');
  assert.equal((await run.clear()).status, 0, 'second clear in finish');
  const r = await run.clear();
  assert.equal(r.status, 5);
  assert.ok((r.stdout + r.stderr).includes('3 self-resumes in finish without progress'), r.stdout + r.stderr);
});

test('in execute the cap is unchanged: the third plain clear without a completed task stops the run', async () => {
  const run = await handedOff('execute');
  assert.equal((await run.clear()).status, 0);
  commit(run.d);
  assert.equal((await run.clear()).status, 0);
  commit(run.d);
  const r = await run.clear();
  assert.equal(r.status, 5, `${r.stdout}${r.stderr}`);
  assert.equal(state(run.d).active, false);
});

test('a run file with an old pending or regime is read without an error', async () => {
  for (const pending of ['compact', 'after-compact', 'handoff']) {
    const run = await started('execute');
    setState(run.d, (v) => {
      v.pending = pending;
      v.regime = 'high';
      v.compactionsSinceTask = 3;
      v.compactionsSinceProgress = 2;
    });
    const p = await ar(run.d, run.s, ['pending']);
    assert.equal(p.status, 0, p.stderr);
    assert.equal(trim(p.stdout), 'none', pending);
    const st = await ar(run.d, run.s, ['status']);
    assert.equal(st.status, 0, st.stderr);
    assert.ok(!/regime/i.test(st.stdout + st.stderr), st.stdout);
    for (const args of [['counters']]) assert.notEqual((await ar(run.d, run.s, args)).status, 2, args.join(' '));
    assert.match(ctx(run.d, run.s, 320000, []), /^5\|budget: 320k of 300k \(106%\) — handoff$/);
  }
  const run = await started('plan');
  setState(run.d, (v) => {
    v.regime = 'high';
  });
  assert.ok(!/regime/i.test((await ar(run.d, run.s, ['status'])).stdout));
});

test('status prints no regime and counters prints the compactions line', async () => {
  const run = await started('plan');
  const st = await ar(run.d, run.s, ['status']);
  assert.equal(st.status, 0, st.stderr);
  assert.ok(!/regime/i.test(st.stdout + st.stderr), st.stdout);
  assert.match(trim((await ar(run.d, run.s, ['counters'])).stdout), /^compactions: 0 \(0 s\)$/m);
  await ok(ar(run.d, run.s, ['compacted', '--seconds', '12']), 'compacted');
  await ok(ar(run.d, run.s, ['compacted', '--seconds', '30']), 'compacted');
  assert.match(trim((await ar(run.d, run.s, ['counters'])).stdout), /^compactions: 2 \(42 s\)$/m);
  const start = await ar(repo(), 's-fresh-1', ['start', '--spec', SPEC, '--isolation', 'in-place']);
  assert.ok(!/regime/i.test(start.stdout + start.stderr));
});

test('with no run bound every budget line and exit status is the attended one', async () => {
  const c = control();
  const table = [
    [100000, [], '0|budget: 100k of 300k (33%) — ok'],
    [260000, [], '0|budget: 260k of 300k (86%) — ok'],
    [320000, [], '5|budget: 320k of 300k (106%) — handoff'],
    [320000, ['--tail', '2'], '0|budget (last 2 tasks): 320k of 300k (106%) — ok'],
    [320000, ['--final'], '0|budget (final): 320k of 300k (106%) — ok'],
    [320000, ['--plan'], '0|budget (plan): 320k of 450k (71%) — ok'],
    [400000, ['--tail', '2'], '0|budget (last 2 tasks): 400k of 300k (133%) — ok'],
    [400000, ['--final'], '0|budget (final): 400k of 300k (133%) — ok'],
    [400000, ['--plan'], '0|budget (plan): 400k of 450k (88%) — ok'],
    [260000, ['--wave', '2'], '5|budget (wave of 2): 260k of 160k (162%) — handoff'],
    [320000, ['--wave', '1'], '5|budget (wave of 1): 320k of 300k (106%) — handoff'],
    [100000, ['--wave', '2'], '0|budget (wave of 2): 100k of 160k (62%) — ok'],
  ];
  for (const [tokens, kind, want] of table) assert.equal(ctx(c.d, c.s, tokens, kind), want, `${tokens} ${kind}`);
  assert.equal(brief(c.d, c.s, 240000, 1), 'budget: 240k of 300k (80%) — ok');
  assert.equal(brief(c.d, c.s, 320000, 1), 'budget: 320k of 300k (106%) — handoff');
  // Outside a run the two removed subcommands are unknown subcommands.
  for (const sub of ['after-compact', 'due', 'verdict']) {
    const r = await ar(c.d, c.s, [sub]);
    assert.equal(r.status, 2, `${sub}: ${r.stdout}${r.stderr}`);
  }
});

// The Stop registration's command, run as Claude Code runs it.
const STOP_HOOK = JSON.parse(readFileSync(`${PROOT}/hooks/hooks.json`, 'utf8')).hooks.Stop[0].hooks.map((h) => h.command).find((c) => c.endsWith(' hook stop'));
// --- the Stop hook ---
function hook(run, message) {
  beat(run.s);
  const r = spawnSync('bash', ['-c', STOP_HOOK], {
    cwd: TMP, env: { ...env(E()), CLAUDE_PLUGIN_ROOT: PROOT }, encoding: 'utf8', timeout: 120000,
    input: `${JSON.stringify({ hook_event_name: 'Stop', session_id: run.s, cwd: run.d, last_assistant_message: message })}\n`,
  });
  if (r.error) throw r.error;
  return trim(r.stdout);
}
test('the Stop hook holds a turn ending on Auto run: compacting as a turn without a sentinel', async () => {
  for (const phase of ['execute', 'plan', 'final']) {
    const run = await started(phase);
    const plain = JSON.parse(hook(run, 'Task 2 is done.'));
    const held = JSON.parse(hook(run, 'Task 2 is done.\n\nAuto run: compacting'));
    assert.equal(held.decision, 'block', phase);
    assert.equal(held.reason, plain.reason, `${phase}: same hold as a turn without a sentinel`);
    assert.ok(!/compact/i.test(held.reason), held.reason);
    // The sentinel that remains is passed once a clear is pending.
    setState(run.d, (v) => { v.pending = 'clear'; });
    assert.equal(hook(run, 'Cleared.\n\nAuto run: clearing'), '', phase);
  }
});

test('the Stop hook gives its default hold for a run file with an old pending', async () => {
  const run = await started('execute');
  const plain = JSON.parse(hook(run, 'done'));
  assert.equal(plain.decision, 'block');
  for (const pending of ['compact', 'after-compact', 'handoff']) {
    setState(run.d, (v) => {
      v.pending = pending;
      v.regime = 'high';
    });
    const held = JSON.parse(hook(run, 'done'));
    assert.equal(held.decision, 'block', pending);
    assert.equal(held.reason, plain.reason, `${pending}: the default hold`);
    assert.ok(held.reason.includes('pending: none'), held.reason);
    assert.ok(!/compact/i.test(held.reason), held.reason);
  }
});
