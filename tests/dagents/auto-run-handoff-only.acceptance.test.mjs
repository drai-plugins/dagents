// An auto run that only hands off: its scripts (the cockpit's side is in
// cockpit/auto-run-handoff-only.acceptance.test.ts). auto-run and next-step calls go through runMain.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { PROOT, S, beat, call, edit, env, git, gitRepo, json, lines, now, read, runStateFile, runStateId, script, setup, teardown, touch, trim, write } from './auto-run-parts.mjs';

setup();
after(teardown);
const TMP = S.TMP;
// The budget fixture: a compaction window of 800,000 and a pinned task budget
// of 300,000 give a task budget of 300k, a plan limit of 450k and a final-phase
// limit of 680k; a wave of 2 reserves 140k. Relaxed mode is read only by a call
// that drops DAGENTS_NO_SETTINGS.
fs.mkdirSync(`${S.HOME}/.claude/dagents/sessions/by-id`, { recursive: true });
write(`${S.HOME}/.claude/settings.json`, '{"autoCompactWindow":800000}\n');
write(`${S.HOME}/.dagents/config.json`, '{"handoffMode":"relaxed"}\n');
const RELAXED = { DAGENTS_NO_SETTINGS: undefined };
const E = (extra = {}) => ({ LC_ALL: 'C', DAGENTS_BUDGET: '300000', DAGENTS_BIND_WAIT: undefined, CLAUDE_PLUGIN_DATA: undefined, ...extra });

const SPEC = 'docs/dagents/specs/2026-12-07-widget-design.md';
const PLAN = 'docs/dagents/plans/2026-12-07-widget.md';
const WRITING = 'Continue dagents:writing-plans for the auto run `scripts/auto-run status` names';

// repo TASKS: a fresh repository holding the spec and a plan of that many tasks, committed
function repo(tasks) {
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
// ar DIR SESSION ARGS: auto-run for the session, from dir
function ar(d, s, args) {
  beat(s);
  return call(d, ['--session', s, ...args], E({ CLAUDE_CODE_SESSION_ID: s }));
}
const nextStep = (d, s, args) => call(d, args, E({ CLAUDE_CODE_SESSION_ID: s }), 'next-step');
const state = (d) => json(runStateFile(d));
const commit = (d) => git('-C', d, 'commit', '-q', '--allow-empty', '-m', 'progress');
// The fenced block under `Paste as the first prompt:` of a handoff file.
function firstPrompt(file) {
  const ls = lines(read(file));
  const open = ls.indexOf('```', ls.indexOf('Paste as the first prompt:'));
  return ls.slice(open + 1, ls.indexOf('```', open + 1)).join('\n');
}
async function ok(pending, what) {
  const r = await pending;
  assert.equal(r.status, 0, `${what}: ${r.stdout}${r.stderr}`);
  return r;
}

// started PHASE: a run of its own in that phase with a readable handoff: a
// draft handoff before a plan is attached, the plan's handoff after. The
// phase command moves a run where the case gives it what it needs; elsewhere the
// state's phase is set, since no case here exercises the workspace. A run that
// is resumed or completes tasks works on a branch of its own.
let runs = 0;
async function started(phase, { draft = null, isBranch = false, tasks = 2 } = {}) {
  const d = repo(tasks);
  const s = `s-${phase}-${++runs}`;
  const notes = `${TMP}/notes-${runs}.md`;
  write(notes, '## State\n- stopped for the test\n');
  await ok(ar(d, s, ['start', '--spec', SPEC, '--isolation', 'in-place']), 'start');
  if (phase !== 'spec') await ok(ar(d, s, ['phase', 'plan']), 'phase plan');
  let handoff;
  if (draft !== null) {
    handoff = trim((await ok(nextStep(d, s, ['--target', '--draft', draft, '--next', WRITING]), 'next-step --target')).stdout);
    await ok(nextStep(d, s, ['--notes', notes, '--draft', draft, '--next', WRITING]), 'next-step --draft');
  } else {
    await ok(ar(d, s, ['attach', '--plan', PLAN]), 'attach');
    if (isBranch || phase === 'execute') {
      git('-C', d, 'checkout', '-q', '-b', 'auto/widget');
      await ok(ar(d, s, ['setup-branch', 'auto/widget']), 'setup-branch');
    }
    if (phase === 'execute') {
      await ok(ar(d, s, ['phase', 'execute']), 'phase execute');
    } else if (phase !== 'plan') {
      edit(runStateFile(d), (v) => {
        v.phase = phase;
      });
    }
    handoff = trim((await ok(nextStep(d, s, ['--target', PLAN]), 'next-step --target')).stdout);
    await ok(nextStep(d, s, ['--notes', notes, PLAN]), 'next-step');
  }
  assert.equal(state(d).phase, phase);
  return { d, s, handoff, clear: (args = []) => ar(d, s, ['clear', ...args]) };
}
// size SESSION TOKENS CWD: the session's record and a transcript at that size
function size(sid, tokens, cwd) {
  const tp = `${TMP}/tr-${sid}.jsonl`;
  write(tp, `${JSON.stringify({ type: 'assistant', isSidechain: false, message: { model: 'claude-opus-5-5', usage: { input_tokens: tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })}\n`);
  write(`${S.HOME}/.claude/dagents/sessions/by-id/${sid}.json`, `${JSON.stringify({ session_id: sid, transcript_path: tp, cwd })}\n`);
}
// ctx DIR SESSION TOKENS ARGS: context-size as that session at that size, "<status>|<line>"
function ctx(d, s, tokens, args = [], extra = {}) {
  size(s, tokens, d);
  const r = script('context-size', args, { cwd: d, extra: E({ CLAUDE_CODE_SESSION_ID: s, ...extra }) });
  return `${r.status}|${trim(r.stdout)}`;
}
// The line before its source, which the fixture decides.
function body(out) {
  const at = out.indexOf(' — source: ');
  assert.ok(at >= 0, out);
  return out.slice(0, at);
}
const draftOf = (phase) => (phase === 'spec' ? { draft: SPEC } : phase === 'plan' ? { draft: PLAN } : {});
const counts = (d) => {
  const v = state(d);
  return `${v.resumes}:${v.phaseResumes}`;
};

// --- a cleared session can resume the run from every phase ---
test('a draft handoff clears a run in spec and in plan before attach', async () => {
  for (const [phase, draft] of [['spec', SPEC], ['plan', PLAN]]) {
    const run = await started(phase, { draft });
    assert.equal((await run.clear()).status, 0, phase);
    assert.equal(trim((await ar(run.d, run.s, ['pending'])).stdout), 'clear', phase);
    const prompt = firstPrompt(run.handoff);
    assert.equal(state(run.d).resumePrompt, prompt, phase);
    assert.ok(prompt.includes(`Continue from \`${draft}\` (the authority):`), `${phase}: ${prompt}`);
  }
});

test('a plan handoff clears a run in plan, execute, final and finish', async () => {
  for (const phase of ['plan', 'execute', 'final', 'finish']) {
    const run = await started(phase);
    assert.equal((await run.clear()).status, 0, phase);
    assert.equal(trim((await ar(run.d, run.s, ['pending'])).stdout), 'clear', phase);
    const prompt = firstPrompt(run.handoff);
    assert.equal(state(run.d).resumePrompt, prompt, phase);
    assert.ok(prompt.includes(path.basename(PLAN)), `${phase}: ${prompt}`);
  }
});

// --- the self-resume cap ---
for (const phase of ['spec', 'plan', 'final', 'finish']) {
  test(`the third plain clear without progress stops the run (${phase})`, async () => {
    const run = await started(phase, phase === 'spec' ? { draft: SPEC } : phase === 'plan' ? { draft: PLAN } : {});
    assert.equal((await run.clear()).status, 0);
    assert.equal(state(run.d).resumes, 1);
    assert.equal((await run.clear()).status, 0);
    assert.equal(state(run.d).resumes, 2);
    const r = await run.clear();
    assert.equal(r.status, 5);
    assert.equal(trim(r.stderr), `auto-run: stopped — 3 self-resumes in ${phase} without progress`);
    assert.equal(state(run.d).active, false);
    assert.equal(state(run.d).stopped, `3 self-resumes in ${phase} without progress`);
  });
}

test('progress restarts the count and the sixth plain clear stops the run', async () => {
  const run = await started('final');
  const got = [];
  for (const step of ['clear', 'clear', 'commit', 'clear', 'clear', 'commit', 'clear']) {
    if (step === 'commit') commit(run.d);
    else got.push(`${(await run.clear()).status}:${counts(run.d)}`);
  }
  assert.deepEqual(got, ['0:1:1', '0:2:2', '0:1:3', '0:2:4', '0:1:5']);
  commit(run.d);
  const r = await run.clear();
  assert.equal(r.status, 5);
  assert.equal(trim(r.stderr), 'auto-run: stopped — 6 self-resumes in final');
  assert.equal(state(run.d).active, false);
  assert.equal(state(run.d).stopped, '6 self-resumes in final');
});

// A ledger line or a newer saved draft is progress as much as a commit is.
for (const [name, phase, progress] of [
  ['a new ledger line', 'final', (run, n) => ledger(run.d, n)],
  ['a newer saved spec draft', 'spec', (run, n) => touch(`${run.d}/${SPEC}`, now() + 3600 * n)],
  ['a newer saved plan draft', 'plan', (run, n) => touch(`${run.d}/${PLAN}`, now() + 3600 * n)],
]) {
  test(`${name} restarts the count (${phase})`, async () => {
    const run = await started(phase, draftOf(phase));
    const got = [];
    for (const step of ['clear', 'clear', 1, 'clear', 'clear', 2, 'clear']) {
      if (step === 'clear') got.push(`${(await run.clear()).status}:${counts(run.d)}`);
      else progress(run, step);
    }
    assert.deepEqual(got, ['0:1:1', '0:2:2', '0:1:3', '0:2:4', '0:1:5']);
    assert.equal(state(run.d).active, true);
  });
}

test('without progress is the reason when both limits are reached at once', async () => {
  const run = await started('final');
  for (const step of ['clear', 'clear', 'commit', 'clear', 'commit', 'clear', 'clear']) {
    if (step === 'commit') commit(run.d);
    else assert.equal((await run.clear()).status, 0);
  }
  assert.equal(counts(run.d), '2:5');
  const r = await run.clear();
  assert.equal(r.status, 5);
  assert.equal(state(run.d).stopped, '3 self-resumes in final without progress');
});

test('a new run has counted nothing, and resume of a stopped run starts the counts again', async () => {
  const run = await started('final', { isBranch: true });
  const fields = () => {
    const v = state(run.d);
    return JSON.stringify([v.resumes, v.phaseResumes, v.resumePhase, v.progressMark]);
  };
  assert.equal(fields(), '[0,0,null,null]');
  for (const step of ['clear', 'commit', 'clear', 'commit', 'clear', 'commit', 'clear', 'commit', 'clear', 'commit']) {
    if (step === 'commit') commit(run.d);
    else assert.equal((await run.clear()).status, 0);
  }
  assert.equal((await run.clear()).status, 5);
  await ok(ar(run.d, run.s, ['resume']), 'resume');
  assert.equal(fields(), '[0,0,null,null]');
  assert.equal((await run.clear()).status, 0);
  assert.equal(counts(run.d), '1:1');
});

test('a phase change restarts both counts, and clear --phase counts nothing', async () => {
  const run = await started('plan');
  await run.clear();
  await run.clear();
  assert.equal(counts(run.d), '2:2');
  edit(runStateFile(run.d), (v) => {
    v.phase = 'final';
  });
  assert.equal((await run.clear()).status, 0);
  assert.equal(`${counts(run.d)}:${state(run.d).resumePhase}`, '1:1:final');
  assert.equal((await run.clear(['--phase'])).status, 0);
  assert.equal(`${counts(run.d)}:${state(run.d).resumePhase}`, '1:1:final');
});

test('execute keeps its cap and has no ceiling', async () => {
  const stopping = await started('execute');
  assert.equal((await stopping.clear()).status, 0);
  assert.equal((await stopping.clear()).status, 0);
  const r = await stopping.clear();
  assert.equal(r.status, 5);
  assert.equal(trim(r.stderr), 'auto-run: stopped — 3 self-resumes without a completed task');
  assert.equal(state(stopping.d).stopped, '3 self-resumes without a completed task');

  const working = await started('execute');
  const got = [];
  for (let i = 0; i < 7; i++) {
    await ok(ar(working.d, working.s, ['task-complete']), 'task-complete');
    got.push((await working.clear()).status);
  }
  assert.deepEqual(got, [0, 0, 0, 0, 0, 0, 0]);
  assert.equal(state(working.d).active, true);
});

test('the progress mark names the ledger, HEAD and the newest draft', async () => {
  const run = await started('final');
  const ledger = `${run.d}/.dagents/sdd/${path.basename(PLAN, '.md')}/progress.md`;
  write(ledger, `# SDD ledger — plan: ${PLAN}\nRuling: one — why — none\nRuling: two — why — none\n`);
  const at = now() + 3600;
  touch(`${run.d}/${PLAN}`, at);
  assert.equal((await run.clear()).status, 0);
  assert.equal(state(run.d).progressMark, `3|${trim(git('-C', run.d, 'rev-parse', 'HEAD'))}|${at}`);
});

// --- a run reads the attended budget line ---
const KINDS = [[], ['--tail', '2'], ['--final'], ['--plan'], ['--wave', '2']];
// Each kind at each size, in a run of each phase, against the same call from a session with no run bound.
async function sameAsNoRun(sizes, extra, literal) {
  const none = `s-none-${++runs}`;
  const attended = new Map();
  for (const phase of ['spec', 'plan', 'execute', 'final', 'finish']) {
    const run = await started(phase, draftOf(phase));
    for (const kind of KINDS) {
      for (const tokens of sizes) {
        const cell = `${kind.join(' ')} at ${tokens}`;
        if (!attended.has(cell)) attended.set(cell, ctx(run.d, none, tokens, kind, extra));
        const want = attended.get(cell);
        assert.match(want, /^[05]\|budget[^|]*: \d+k of \d+k \(\d+%\) — (ok|handoff) — source: /, cell);
        assert.equal(ctx(run.d, run.s, tokens, kind, extra), want, `${phase}: ${cell}`);
      }
    }
    assert.equal(`${state(run.d).phase}:${state(run.d).pending}`, `${phase}:null`);
  }
  for (const [cell, want] of Object.entries(literal)) assert.equal(body(attended.get(cell)), want, cell);
}

test('with a run bound each kind prints the no-run line', async () => {
  await sameAsNoRun([250000, 380000], {}, {
    ' at 250000': '0|budget: 250k of 300k (83%) — ok',
    ' at 380000': '5|budget: 380k of 300k (126%) — handoff',
    '--final at 380000': '0|budget (final): 380k of 300k (126%) — ok',
    '--plan at 380000': '0|budget (plan): 380k of 450k (84%) — ok',
  });
  await sameAsNoRun([600000, 690000], RELAXED, {
    ' at 600000': '0|budget (relaxed): 600k of 680k (88%) — ok',
    ' at 690000': '5|budget (relaxed): 690k of 680k (101%) — handoff',
  });
});

test('a wave line keeps its attended limit and says handoff', async () => {
  const run = await started('execute');
  assert.equal(body(ctx(run.d, run.s, 170000, ['--wave', '2'])), '5|budget (wave of 2): 170k of 160k (106%) — handoff');
  assert.equal(body(ctx(run.d, run.s, 150000, ['--wave', '2'])), '0|budget (wave of 2): 150k of 160k (93%) — ok');
});

test('a final or tail line never hands off in strict mode', async () => {
  for (const phase of ['execute', 'final']) {
    const run = await started(phase);
    for (const tokens of [380000, 790000]) {
      for (const kind of [['--final'], ['--tail', '2']]) {
        const got = ctx(run.d, run.s, tokens, kind);
        assert.match(got, /^0\|budget \((final|last 2 tasks)\): \d+k of 300k \(\d+%\) — ok — source: /, `${phase}: ${kind.join(' ')} at ${tokens}`);
        assert.equal(got, ctx(run.d, 's-none-a18', tokens, kind), `${phase}: ${kind.join(' ')} at ${tokens}`);
      }
    }
  }
});

test('there is no early boundary', async () => {
  const run = await started('execute');
  assert.equal(body(ctx(run.d, run.s, 250000, [], { DAGENTS_BUDGET_CALLER: 'task-brief:1' })), '0|budget: 250k of 300k (83%) — ok');
});

// --- a budget line writes nothing to the run ---
test('a budget line leaves pending as it was', async () => {
  for (const pending of ['switch', 'resume', 'clear', null]) {
    const run = await started('execute');
    edit(runStateFile(run.d), (v) => {
      v.pending = pending;
    });
    for (const tokens of [100000, 400000]) {
      for (const kind of [[], ['--final']]) {
        assert.match(ctx(run.d, run.s, tokens, kind), /^[05]\|budget/);
        assert.equal(state(run.d).pending, pending, `${pending}: ${kind.join(' ')} at ${tokens}`);
      }
    }
  }
});

// --- the run's own line takes the kind of its phase ---
// ledger DIR DONE: the plan's ledger with that many tasks complete
function ledger(d, done) {
  let text = `# SDD ledger — plan: ${PLAN}\n`;
  for (let i = 1; i <= done; i++) text += `Task ${i}: complete (commits a..b, unreviewed) — done: x\n`;
  write(`${d}/.dagents/sdd/${path.basename(PLAN, '.md')}/progress.md`, text);
}

test("task-complete's line takes the kind of the run's phase", async () => {
  for (const [phase, opts, done, kind, want] of [
    ['spec', draftOf('spec'), null, ['--plan'], 'budget (plan): 360k of 450k (80%) — ok'],
    ['plan', draftOf('plan'), null, ['--plan'], 'budget (plan): 360k of 450k (80%) — ok'],
    ['execute', { tasks: 5 }, 1, [], 'budget: 360k of 300k (120%) — handoff'],
    ['execute', { tasks: 5 }, 3, ['--tail', '2'], 'budget (last 2 tasks): 360k of 300k (120%) — ok'],
    ['execute', {}, 2, ['--final'], 'budget (final): 360k of 300k (120%) — ok'],
    ['final', { isBranch: true }, null, ['--final'], 'budget (final): 360k of 300k (120%) — ok'],
    ['finish', {}, null, ['--final'], 'budget (final): 360k of 300k (120%) — ok'],
  ]) {
    const run = await started(phase, opts);
    const cell = `${phase}, ${done} complete`;
    if (done !== null) ledger(run.d, done);
    size(run.s, 360000, run.d);
    const got = lines(trim((await ok(ar(run.d, run.s, ['task-complete']), 'task-complete')).stdout)).at(-1) ?? '';
    assert.equal(body(got), want, cell);
    assert.equal(state(run.d).phase, phase, cell);
    assert.equal(got, ctx(run.d, run.s, 360000, kind).replace(/^\d\|/, ''), `${cell}: context-size ${kind.join(' ')}`);
  }
});

// --- the subcommands, the run's state and the Stop hook ---
// fresh: a run just started, in spec, with nothing pending
async function fresh() {
  const d = repo(1);
  const s = `s-fresh-${++runs}`;
  await ok(ar(d, s, ['start', '--spec', SPEC, '--isolation', 'in-place']), 'start');
  return { d, s };
}
const pend = (run, fields) => edit(runStateFile(run.d), (v) => Object.assign(v, fields));
// The Stop registration's command, run as Claude Code runs it.
const STOP_HOOK = JSON.parse(readFileSync(`${PROOT}/hooks/hooks.json`, 'utf8')).hooks.Stop[0].hooks.map((h) => h.command).find((c) => c.endsWith(' hook stop'));
// hook RUN MESSAGE: the Stop hook's output for a turn of the run's session ending on that message
function hook(run, message) {
  const r = spawnSync('bash', ['-c', STOP_HOOK], {
    cwd: TMP, env: { ...env(E()), CLAUDE_PLUGIN_ROOT: PROOT }, encoding: 'utf8', timeout: 120000,
    input: `${JSON.stringify({ hook_event_name: 'Stop', session_id: run.s, cwd: run.d, last_assistant_message: message })}\n`,
  });
  if (r.error) throw r.error;
  return trim(r.stdout);
}
const HOLD_FIRST = (pending) => `An auto run is bound to this session (pending: ${pending}; see reference/auto-run.md), so its turns end only on a sentinel line.`;
const HOLD_HEAD = (pending) => `${HOLD_FIRST(pending)} Do not stop: carry on with the phase \`auto-run status\` names. When a budget line said handoff, finish the step in hand, record it and hand off as reference/auto-run.md §Clears says. After \`auto-run clear\` exits 0, end with \`Auto run: clearing\`. After \`auto-run switch\` exits 0, end with \`Auto run: switching\`. If the run must stop (your human partner asked, or a stop the reference names), run \`bash "`;
const HOLD_TAIL = '/scripts/auto-run" stop --reason "<why>"` first, then end as the attended flow would.';
const statusLine = async (run) => lines((await ok(ar(run.d, run.s, ['status']), 'status')).stdout)[0];

test('after-compact and verdict are unknown subcommands', async () => {
  const run = await fresh();
  for (const [d, s] of [[run.d, run.s], [repo(1), 's-unbound']]) {
    for (const args of [['after-compact'], ['verdict', '--tokens', '1', '--budget', '1', '--window', '1']]) {
      const r = await ar(d, s, args);
      const what = `${s}: ${args.join(' ')}`;
      assert.equal(r.status, 2, what);
      assert.match(r.stderr, /^usage: auto-run /, what);
      assert.doesNotMatch(r.stderr, /after-compact|\bverdict\b|6 compact/, what);
      assert.ok(r.stderr.includes('\npending prints clear, resume, switch or none.\n'), what);
    }
  }
});

test('compacted only counts', async () => {
  const run = await started('final', { isBranch: true });
  pend(run, { pending: 'switch', failures: 1, resumes: 2 });
  // The state without the two numbers a compaction adds to.
  const rest = () => {
    const v = state(run.d);
    const counted = [v.compactions, v.totals.compactionSeconds];
    delete v.compactions;
    delete v.totals.compactionSeconds;
    return { counted, v };
  };
  const before = rest();
  for (let i = 1; i <= 4; i++) assert.equal((await ar(run.d, run.s, ['compacted', '--seconds', '7'])).status, 0, `call ${i}`);
  let now = rest();
  assert.deepEqual(now.counted, [4, 28]);
  assert.deepEqual(now.v, before.v);
  assert.deepEqual([now.v.pending, now.v.failures, now.v.resumes, now.v.phase, now.v.active], ['switch', 1, 2, 'final', true]);
  assert.ok(!Object.hasOwn(now.v, 'finalCompacted'));
  assert.equal((await ar(run.d, run.s, ['compacted'])).status, 0, 'a call without --seconds');
  now = rest();
  assert.deepEqual(now.counted, [5, 28]);
  assert.deepEqual(now.v, before.v);
});

test('pending prints only clear, resume, switch or none', async () => {
  const run = await fresh();
  for (const [stored, want] of [
    ['clear', 'clear'], ['resume', 'resume'], ['switch', 'switch'], [null, 'none'],
    ['compact', 'none'], ['after-compact', 'none'], ['handoff', 'none'],
  ]) {
    pend(run, { pending: stored });
    const r = await ar(run.d, run.s, ['pending']);
    assert.equal(`${r.status}|${trim(r.stdout)}`, `0|${want}`, `stored ${stored}`);
  }
});

test('an old state file is read as none with no regime', async () => {
  const run = await fresh();
  for (const old of ['compact', 'after-compact', 'handoff']) {
    pend(run, { pending: old, regime: 'high', compactionsSinceTask: 2, finalCompacted: true });
    const line = await statusLine(run);
    assert.ok(line.includes(' — pending none — '), `${old}: ${line}`);
    assert.ok(!line.includes('regime'), `${old}: ${line}`);
    await ok(ar(run.d, run.s, ['counters']), `${old}: counters`);
    const held = JSON.parse(hook(run, 'done'));
    assert.equal(held.decision, 'block', old);
    assert.ok(held.reason.startsWith(HOLD_FIRST('none')), `${old}: ${held.reason}`);
    assert.doesNotMatch(held.reason, /after-compact|compacting/, old);
  }
});

test('status prints no regime and counters print the compaction total', async () => {
  const run = await fresh();
  const absent = (what) => {
    const v = state(run.d);
    for (const key of ['regime', 'compactionsSinceTask', 'finalCompacted']) assert.ok(!Object.hasOwn(v, key), `${what}: ${key}`);
  };
  absent('a new run');
  const line = await statusLine(run);
  assert.ok(line.startsWith(`auto run: spec — pending none — 0 compactions — 0 resumes — 0 pending decisions — spec ${SPEC} — `), line);
  await ok(ar(run.d, run.s, ['compacted', '--seconds', '5']), 'compacted');
  assert.ok(lines((await ok(ar(run.d, run.s, ['counters']), 'counters')).stdout).includes('compactions: 1 (5 s)'));
  absent('after a compaction');
  pend(run, { rebind: true });
  await ok(ar(run.d, run.s, ['rebind', '--to', run.s, '--run', runStateId(run.d, run.s)]), 'rebind');
  assert.equal(state(run.d).pending, 'resume');
  absent('after rebind');
});

test('a turn ending on the compacting line is held as a turn without a sentinel', async () => {
  const run = await fresh();
  for (const [stored, shown] of [[null, 'none'], ['clear', 'clear']]) {
    pend(run, { pending: stored });
    const held = JSON.parse(hook(run, 'Task 2 is done.\n\nAuto run: compacting'));
    assert.equal(held.decision, 'block', shown);
    const { reason } = held;
    assert.ok(reason.startsWith(HOLD_HEAD(shown)) && reason.endsWith(HOLD_TAIL), `${shown}: ${reason}`);
    assert.match(reason.slice(HOLD_HEAD(shown).length, -HOLD_TAIL.length), /^[^"`]*plugins\/dagents$/, shown);
  }
  assert.equal(hook(run, 'Cleared.\n\nAuto run: clearing'), '');
});

test('the references and skills name no compact flow', () => {
  const files = [
    'reference/auto-run.md', 'reference/session-budget.md', 'reference/final-review.md', 'reference/parallel-waves.md',
    'skills/subagent-driven-development/SKILL.md', 'skills/subagent-driven-development/references/budget.md',
    'skills/executing-plans/SKILL.md', 'skills/handoff/SKILL.md', 'skills/resume-execution/SKILL.md',
    '../../docs/sessions.md', '../../docs/cockpit.md',
  ];
  const found = [];
  for (const file of files) {
    const text = read(`${PROOT}/${file}`);
    for (const gone of ['Auto run: compacting', 'after-compact']) if (text.includes(gone)) found.push(`${file}: ${gone}`);
  }
  assert.deepEqual(found, []);
});
