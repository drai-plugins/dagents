// Every auto run keeps its own run file under the primary's sdd/auto-run/, so
// several runs share one repository, each in its own execution workspace.
// Once auto-run-runs.test.sh: one node:test per shell check, under its name.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  AR, HERE, S, Y2020, background, beat, both, call, check, edit, exists, git, gitRepo, grepC, jf, json, lines, now, read, runStateFile, runStateId,
  script, setup, sh, skip, sleep, stamp, teardown, touch, trim, unbeat, useHome, win32, write,
} from './auto-run-parts.mjs';

setup();
const TMP = S.TMP;
const REPO = S.REPO;
git('-C', REPO, 'worktree', 'add', '-q', '-b', 'wt', `${TMP}/wt`);

// ar_in DIR ARGS…: auto-run in DIR, the session's cockpit live.
function arIn(dir, args, extra = {}) {
  if (args[0] === '--session') beat(args[1]);
  return call(dir, args, { DAGENTS_BIND_WAIT: undefined, ...extra });
}
const status = async (dir, args, extra) => (await arIn(dir, args, extra)).status;
const err = (r) => trim(r.stderr);

const ts = (v) => (typeof v === 'string' ? v : JSON.stringify(v === undefined ? null : v));
// jq -r '.a, .b' FILE: each key's value as jq -r prints it; none when unreadable.
const get = (file, ...keys) => {
  const v = json(file);
  return v === undefined ? [] : keys.map((k) => ts(v[k]));
};
// jq -r '[.a, .b] | map(tostring) | join(",")'
const joined = (file, ...keys) => get(file, ...keys).join(',');
// jq -r '.a, .b' | paste -sd'|' -
const piped = (file, ...keys) => get(file, ...keys).join('|');
const native = (p) => (win32 ? trim(spawnSync('cygpath', ['-m', p], { encoding: 'utf8' }).stdout) : p);
const top = (dir) => native(trim(git('-C', dir, 'rev-parse', '--show-toplevel')).replace(/\r/g, ''));
// cksum < FILE, as a value to compare.
const content = (file) => (exists(file) ? read(file) : '');
const jsonNames = (dir) => {
  try {
    return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return [];
  }
};
const allCk = (repo) => jsonNames(`${repo}/.dagents/sdd/auto-run`).filter((n) => !n.startsWith('.')).map((n) => read(`${repo}/.dagents/sdd/auto-run/${n}`)).join('');
const nfiles = (repo) => jsonNames(`${repo}/.dagents/sdd/auto-run`).length;
const noLegacy = (repo) => (exists(`${repo}/.dagents/sdd/auto-run.json`) ? 'legacy' : 'none'); // legacy file
const pretty = (v) => `${JSON.stringify(v, null, 2)}\n`;
// grep -A1 NEEDLE | tail -1: the line after the last line holding NEEDLE.
const afterLine = (text, needle) => {
  const ls = lines(text);
  let last = '';
  ls.forEach((l, i) => {
    if (l.includes(needle)) last = i + 1 < ls.length ? ls[i + 1] : l;
  });
  return last;
};

// --- the run-state fixture ---
check('run-state: no run file resolves to the legacy path',
  `${runStateFile(REPO)}|${runStateId(REPO)}`, `${REPO}/.dagents/sdd/auto-run.json|legacy`); // legacy file

write(`${REPO}/.dagents/sdd/auto-run/1-1-1.json`, '{"active":true,"session":"s-fixture-a","runId":"1-1-1"}\n');
touch(`${REPO}/.dagents/sdd/auto-run/1-1-1.json`, Y2020);
write(`${REPO}/.dagents/sdd/auto-run/2-2-2.json`, '{"active":false,"session":"s-fixture-b","runId":"2-2-2"}\n');
check('run-state: the active run file goes before a newer inactive one',
  `${runStateFile(REPO)}|${runStateFile(REPO, 's-fixture-b')}|${runStateId(REPO, 's-fixture-b')}`,
  `${REPO}/.dagents/sdd/auto-run/1-1-1.json|${REPO}/.dagents/sdd/auto-run/2-2-2.json|2-2-2`);
fs.rmSync(`${REPO}/.dagents`, { recursive: true, force: true });

// --- one run file per run ---
const RD = `${REPO}/.dagents/sdd/auto-run`;
const SP = 'docs/dagents/specs';
let r;
let st;
let st1;
let st2;
let st3;
let o;
let out;
let e;

st1 = await status(REPO, ['--session', 's-runs-0001', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree']);
st2 = await status(REPO, ['--session', 's-runs-0002', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree']);
let names = 'ok';
for (const n of jsonNames(RD)) {
  if (path.basename(n, '.json') !== ts(json(`${RD}/${n}`)?.runId)) names = `bad ${RD}/${n}`;
}
const o1 = both(await arIn(REPO, ['--session', 's-runs-0001', 'status']));
const o2 = both(await arIn(REPO, ['--session', 's-runs-0002', 'status']));
check('two starts in the primary both run',
  `${st1}|${st2}|${nfiles(REPO)}|${names}|${grepC(o1, (l) => l.includes(`spec ${SP}/one-design.md`))}|${grepC(o2, (l) => l.includes(`spec ${SP}/two-design.md`))}`,
  '0|0|2|ok|1|1');

st = await status(`${TMP}/wt`, ['--session', 's-runs-0003', 'start', '--spec', `${SP}/three-design.md`]);
const wtTop = top(`${TMP}/wt`);
const f3a = runStateFile(REPO, 's-runs-0003');
check('a start in a linked worktree runs beside them',
  `${st}|${nfiles(REPO)}|${piped(f3a, 'startCheckout', 'workspace')}|${get(runStateFile(REPO, 's-runs-0001'), 'workspace').join('')}`,
  `0|3|${wtTop}|${wtTop}|null`);

const b2 = content(runStateFile(REPO, 's-runs-0002'));
const b3 = content(runStateFile(REPO, 's-runs-0003'));
await arIn(REPO, ['--session', 's-runs-0001', 'ruling', 'add', 'kept']);
await arIn(REPO, ['--session', 's-runs-0001', 'phase', 'plan']);
await arIn(REPO, ['--session', 's-runs-0001', 'stop', '--reason', 'test stop']);
const v1 = json(runStateFile(REPO, 's-runs-0001')) ?? {};
check("one session's commands leave the other run files unchanged",
  `${content(runStateFile(REPO, 's-runs-0002')) === b2 ? 'b2' : 'changed'}|${content(runStateFile(REPO, 's-runs-0003')) === b3 ? 'b3' : 'changed'}|${[v1.rulings?.[0] ?? '', v1.stopped ?? ''].join(',')}`,
  'b2|b3|kept,test stop');

const before = allCk(REPO);
r = await arIn(REPO, ['--session', 's-runs-none', 'total', 'holds']);
check('total from a session that owns no run books nothing',
  `${r.status}|${err(r)}|${allCk(REPO) === before ? 'same' : 'changed'}`, '3|auto-run: no auto run in this checkout|same');

const old2 = runStateFile(REPO, 's-runs-0002');
r = await arIn(REPO, ['--session', 's-runs-0002', 'start', '--spec', `${SP}/four-design.md`]);
check('a second start by the same session is refused', `${r.status}|${err(r)}`,
  `4|auto-run: this session already owns an active auto run (${SP}/two-design.md); stop it with auto-run stop, or pass --force`);

st = await status(REPO, ['--session', 's-runs-0002', 'start', '--spec', `${SP}/four-design.md`, '--force']);
const new2 = runStateFile(REPO, 's-runs-0002');
check("--force replaces the session's own run",
  `${st}|${exists(old2) ? 'kept' : ''}|${joined(old2, 'active', 'stopped')}|${new2 !== old2 ? 'new' : ''}|${joined(new2, 'active', 'spec')}`,
  `0|kept|false,replaced by a new start|new|true,${SP}/four-design.md`);

r = await arIn(REPO, ['--session', 's-runs-none', 'status']);
check("resolver: a session with no run is told so beside another session's run",
  `${err(r)}|${r.status}`, 'auto-run: no auto run is bound to this session|3');

// A legacy state file is a run of its own, used in place.
const L = `${TMP}/legacy`;
gitRepo(L);
let LEG = `${L}/.dagents/sdd/auto-run.json`; // legacy file
write(LEG, pretty({
  active: true, session: 's-legacy-0001', runId: '5-5-5', rebind: false, stopped: null, startedAt: '2026-11-01T00:00:00Z',
  spec: 'docs/leg-design.md', plan: null, register: 'docs/r.md', base: 'main', phase: 'spec', pending: null,
  resumePrompt: null, launch: null, failures: 0, compactions: 0, resumes: 0, decisions: [], rulings: [], setupDue: false,
  stalls: 0, stalledAt: null,
  totals: { compactionSeconds: 0, holds: 0, stalls: 0, apiErrors: 0, reconcilePrompts: 0, panelFailures: 0 },
  isolation: 'worktree', branch: null, branchBase: null, carried: null, startCheckout: null, version: null, root: null,
}));
r = await arIn(L, ['--session', 's-legacy-0001', 'status']);
const s1 = r.status;
o = both(r);
const s2 = await status(L, ['--session', 's-legacy-0001', 'ruling', 'add', 'x']);
const s3 = await status(L, ['--session', 's-legacy-0001', 'phase', 'plan']);
const lck = content(LEG);
const s4 = await status(L, ['--session', 's-runs-0005', 'start', '--spec', `${SP}/five-design.md`, '--isolation', 'worktree']);
const lck2 = content(LEG);
const s5 = await status(L, ['--session', 's-legacy-0001', 'stop']);
check('a legacy run is used in place',
  `${s1}|${grepC(o, (l) => l.includes('docs/leg-design.md'))}|${s2}|${JSON.stringify(json(LEG)?.rulings)}|${s3}|${jf(LEG, 'phase')}|${s4}|${nfiles(L)}|${lck === lck2 ? 'same' : ''}|${s5}|${jf(LEG, 'active')}`,
  '0|1|0|["x"]|0|plan|0|1|same|0|false');

check('no command creates the legacy file', noLegacy(REPO), 'none');

// The resolver reads every run file in one jq pass.
const J = `${TMP}/jqcount`;
gitRepo(J);
await arIn(J, ['--session', 's-runs-0006', 'start', '--spec', `${SP}/six-design.md`, '--isolation', 'worktree']);
// The git and node processes pending starts are counted: these calls run the
// wrapper, as a process count needs.
for (const prog of ['git', 'node']) {
  const real = trim(sh(`command -v ${prog}`).stdout);
  if (!real) continue;
  write(`${TMP}/procbin/${prog}`, `#!/usr/bin/env bash\nprintf "x\\n" >> "${TMP}/proc.count"\nexec "${real}" "$@"\n`);
  fs.chmodSync(`${TMP}/procbin/${prog}`, 0o755);
}
const starts = () => {
  write(`${TMP}/proc.count`, '');
  beat('s-runs-0006');
  sh('procbin=$1; if command -v cygpath >/dev/null 2>&1; then procbin=$(cygpath -u "$procbin"); fi\n'
    + 'cd "$2" && PATH="$procbin:$PATH" bash "$3" --session s-runs-0006 pending >/dev/null 2>&1', [`${TMP}/procbin`, J, AR]);
  return lines(read(`${TMP}/proc.count`)).length;
};
const p1 = both(await arIn(J, ['--session', 's-runs-0006', 'pending']));
const m1 = starts();
for (let i = 1; i <= 19; i++) {
  write(`${J}/.dagents/sdd/auto-run/9-9-${i}.json`,
    `{"active":false,"session":"s-other-${String(i).padStart(4, '0')}","runId":"9-9-${i}","spec":"docs/x.md","startedAt":"2026-01-01T00:00:00Z","stopped":"old"}\n`);
}
const p2 = both(await arIn(J, ['--session', 's-runs-0006', 'pending']));
const m2 = starts();
await arIn(J, ['--session', 's-runs-0007', 'start', '--spec', `${SP}/seven-design.md`, '--isolation', 'worktree']);
o = both(await arIn(J, ['--session', 's-runs-0007', 'status']));
check('pending starts as many git and node processes with twenty run files as with one',
  `${p1 === p2 ? 'same' : ''}|${grepC(o, (l) => l.includes(`spec ${SP}/seven-design.md`))}|${m1 >= 1 && m1 === m2 ? 'bounded' : ''}`,
  'same|1|bounded');

write(`${J}/.dagents/sdd/auto-run/broken.json`, 'not json\n');
r = await arIn(J, ['--session', 's-runs-0006', 'status']);
check('resolver: a run file jq cannot parse hides no other run',
  `${r.status}|${grepC(both(r), (l) => l.includes(`spec ${SP}/six-design.md`))}`, '0|1');

// --- workspace rules: a start is refused only by the run whose workspace it would share ---
let R;
let W1;
let W2;
let NW1;
let NW2;
// fresh NAME: a repository with linked worktrees W1 and W2.
function fresh(name) {
  R = `${TMP}/${name}`;
  W1 = `${TMP}/${name}-w1`;
  W2 = `${TMP}/${name}-w2`;
  gitRepo(R);
  git('-C', R, 'worktree', 'add', '-q', '-b', 'w1', W1);
  git('-C', R, 'worktree', 'add', '-q', '-b', 'w2', W2);
  NW1 = top(W1);
  NW2 = top(W2);
}
const refusalB = (file) => {
  const v = json(file) ?? {};
  return `auto-run: this checkout is the workspace of auto run ${ts(v.runId ?? 'legacy')} (${ts(v.spec)}, phase ${ts(v.phase)}, session ${ts(v.session).slice(0, 8)}); stop it with auto-run stop, or pass --force`;
};
const refusalC = (file) => {
  const v = json(file) ?? {};
  return `auto-run: auto run ${ts(v.runId)} (${ts(v.spec)}, phase ${ts(v.phase)}, session ${ts(v.session).slice(0, 8)}) is writing its spec or plan in the primary checkout; an in-place run here would move it onto another branch`;
};

// (1) an in-place run's checkout, from its start
fresh('ws1');
await arIn(R, ['--session', 's-work-0001', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place']);
let f1 = runStateFile(R, 's-work-0001');
r = await arIn(R, ['--session', 's-work-0002', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree']);
check("a start in an in-place run's checkout is refused", `${r.status}|${err(r)}|${nfiles(R)}`, `4|${refusalB(f1)}|1`);
await arIn(R, ['--session', 's-work-0001', 'stop']);
st = await status(R, ['--session', 's-work-0002', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree']);
check('a refused start goes through once the run in the way has stopped or its owner is gone — stopped',
  `${st}|${jf(runStateFile(R, 's-work-0002'), 'active')}`, '0|true');

// (2) a worktree run's execution worktree, from its phase execute
fresh('ws2');
await arIn(R, ['--session', 's-work-0003', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'worktree']);
const f3 = runStateFile(R, 's-work-0003');
st = await status(W1, ['--session', 's-work-0003', 'phase', 'execute']);
check('phase execute records the workspace', `${st}|${piped(f3, 'workspace', 'phase')}`, `0|${NW1}|execute`);
r = await arIn(W1, ['--session', 's-work-0004', 'start', '--spec', `${SP}/four-design.md`]);
check("a start in a worktree run's execution worktree is refused", `${r.status}|${err(r)}`, `4|${refusalB(f3)}`);
await arIn(R, ['--session', 's-work-0005', 'start', '--spec', `${SP}/five-design.md`, '--isolation', 'worktree']);
const f5 = runStateFile(R, 's-work-0005');
r = await arIn(W1, ['--session', 's-work-0005', 'phase', 'execute']);
check("phase execute in another live run's workspace is refused",
  `${r.status}|${err(r)}|${piped(f5, 'workspace', 'phase')}`,
  `4|auto-run: ${NW1} is the workspace of auto run ${jf(f3, 'runId')} (${SP}/three-design.md)|null|spec`);
r = await arIn(W2, ['--session', 's-work-0003', 'phase', 'execute']);
git('-C', R, 'worktree', 'remove', '--force', W1);
st2 = await status(W2, ['--session', 's-work-0003', 'phase', 'execute']);
check('workspace: phase execute from another checkout names the recorded one',
  `${r.status}|${err(r)}|${st2}|${jf(f3, 'workspace')}`, `4|auto-run: the run's workspace is ${NW1}; run phase execute there|0|${NW2}`);

// (3) task-complete and phase final settle Setup as phase execute does
fresh('ws3');
await arIn(R, ['--session', 's-work-0008', 'start', '--spec', `${SP}/eight-design.md`, '--isolation', 'worktree']);
await arIn(R, ['--session', 's-work-0009', 'start', '--spec', `${SP}/nine-design.md`, '--isolation', 'worktree']);
const f8 = runStateFile(R, 's-work-0008');
const f9 = runStateFile(R, 's-work-0009');
edit(f8, (v) => ({ ...v, phase: 'execute', workspace: null }));
edit(f9, (v) => ({ ...v, phase: 'execute', workspace: null }));
const b9 = content(f9);
st1 = await status(W2, ['--session', 's-work-0008', 'task-complete']);
const a9 = content(f9);
const b8 = content(f8);
st2 = await status(W1, ['--session', 's-work-0009', 'phase', 'final']);
check('workspace: task-complete and phase final record a missing workspace',
  `${st1}|${jf(f8, 'workspace')}|${st2}|${piped(f9, 'workspace', 'phase')}`, `0|${NW2}|0|${NW1}|final`);
check('task-complete leaves the other run files unchanged', a9 === b9 ? 'same' : 'changed', 'same');
check('phase final leaves the other run files unchanged', content(f8) === b8 ? 'same' : 'changed', 'same');
await arIn(R, ['--session', 's-work-0016', 'start', '--spec', `${SP}/sixteen-design.md`, '--isolation', 'worktree']);
const f16 = runStateFile(R, 's-work-0016');
edit(f16, (v) => ({ ...v, phase: 'execute', workspace: null }));
st = await status(R, ['--session', 's-work-0016', 'phase', 'final']);
check('workspace: phase final in the primary records none for a worktree run',
  `${st}|${piped(f16, 'workspace', 'phase')}`, '0|null|final');

// (4) an in-place start in the primary while a worktree run there has no workspace yet
fresh('ws4');
await arIn(R, ['--session', 's-work-0006', 'start', '--spec', `${SP}/six-design.md`, '--isolation', 'worktree']);
let f6 = runStateFile(R, 's-work-0006');
r = await arIn(R, ['--session', 's-work-0007', 'start', '--spec', `${SP}/seven-design.md`, '--isolation', 'in-place']);
check('an in-place start in the primary is refused while a worktree run writes its spec there',
  `${r.status}|${err(r)}|${nfiles(R)}`, `4|${refusalC(f6)}|1`);
beat('s-work-0006', 200);
const b6 = content(f6);
st = await status(R, ['--session', 's-work-0007', 'start', '--spec', `${SP}/seven-design.md`, '--isolation', 'in-place']);
check('a refused start goes through once the run in the way has stopped or its owner is gone — owner gone',
  `${st}|${content(f6) === b6 ? 'same' : ''}|${jf(f6, 'active')}|${jf(runStateFile(R, 's-work-0007'), 'active')}`, '0|same|true|true');

// (5), (6) --force stops the run in the way, in the A3 and the A4 state
fresh('ws5');
await arIn(R, ['--session', 's-work-0021', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place']);
f1 = runStateFile(R, 's-work-0021');
st = await status(R, ['--session', 's-work-0022', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree', '--force']);
check('--force stops the run in the way and starts — workspace',
  `${st}|${exists(f1) ? 'kept' : ''}|${joined(f1, 'active', 'stopped')}|${joined(runStateFile(R, 's-work-0022'), 'active', 'spec')}`,
  `0|kept|false,replaced by session s-work-0's start|true,${SP}/two-design.md`);
fresh('ws6');
await arIn(R, ['--session', 's-work-0026', 'start', '--spec', `${SP}/six-design.md`, '--isolation', 'worktree']);
f6 = runStateFile(R, 's-work-0026');
st = await status(R, ['--session', 's-work-0027', 'start', '--spec', `${SP}/seven-design.md`, '--isolation', 'in-place', '--force']);
check('--force stops the run in the way and starts — spec in the primary',
  `${st}|${exists(f6) ? 'kept' : ''}|${joined(f6, 'active', 'stopped')}|${joined(runStateFile(R, 's-work-0027'), 'active', 'spec')}`,
  `0|kept|false,replaced by session s-work-0's start|true,${SP}/seven-design.md`);

// (7) a run started in a linked worktree occupies it under either isolation
let n = 0;
for (const first of ['worktree', 'in-place']) {
  for (const second of ['worktree', 'in-place']) {
    n++;
    fresh(`ws7-${n}`);
    await arIn(W2, ['--session', `s-work-003${n}`, 'start', '--spec', `${SP}/ten-design.md`, '--isolation', first]);
    const f10 = runStateFile(R, `s-work-003${n}`);
    r = await arIn(W2, ['--session', `s-work-004${n}`, 'start', '--spec', `${SP}/eleven-design.md`, '--isolation', second]);
    check(`a second start in a linked worktree is refused under either isolation — ${first}, then ${second}`,
      `${r.status}|${err(r)}`, `4|${refusalB(f10)}`);
  }
}

// (8) a legacy run's workspace, read from a file without the field
fresh('ws8');
LEG = `${R}/.dagents/sdd/auto-run.json`; // legacy file
write(LEG, pretty({
  active: true, session: 's-legacy-0002', rebind: false, stopped: null, startedAt: '2026-11-01T00:00:00Z',
  spec: 'docs/leg-design.md', plan: null, base: 'w1', phase: 'execute', isolation: 'in-place', branch: 'w1', startCheckout: NW1,
}));
beat('s-legacy-0002');
r = await arIn(W1, ['--session', 's-work-0012', 'start', '--spec', `${SP}/twelve-design.md`]);
st2 = await status(R, ['--session', 's-work-0013', 'start', '--spec', `${SP}/thirteen-design.md`, '--isolation', 'worktree']);
check('legacy workspace: an in-place legacy run started in a linked worktree occupies that worktree',
  `${r.status}|${err(r)}|${st2}`, `4|${refusalB(LEG)}|0`);

fresh('ws8b');
LEG = `${R}/.dagents/sdd/auto-run.json`; // legacy file
write(LEG, pretty({
  active: true, session: 's-legacy-0003', rebind: false, stopped: null, startedAt: '2026-11-01T00:00:00Z',
  spec: 'docs/leg-design.md', plan: 'docs/plans/2026-11-29-leg.md', base: 'main', phase: 'execute', isolation: 'worktree',
  branch: null, startCheckout: null,
}));
write(`${W1}/.dagents/sdd/2026-11-29-leg/progress.md`, '# SDD ledger — plan: docs/plans/2026-11-29-leg.md\n');
beat('s-legacy-0003');
r = await arIn(W1, ['--session', 's-work-0017', 'start', '--spec', `${SP}/seventeen-design.md`]);
st2 = await status(R, ['--session', 's-work-0018', 'start', '--spec', `${SP}/eighteen-design.md`, '--isolation', 'worktree']);
fs.mkdirSync(`${R}/.dagents/sdd/2026-11-29-leg`, { recursive: true });
fs.renameSync(`${W1}/.dagents/sdd/2026-11-29-leg/progress.md`, `${R}/.dagents/sdd/2026-11-29-leg/progress.md`);
st3 = await status(R, ['--session', 's-work-0019', 'start', '--spec', `${SP}/nineteen-design.md`, '--isolation', 'worktree']);
check("legacy workspace: a legacy worktree run with a plan occupies its ledger's worktree",
  `${r.status}|${err(r)}|${st2}|${st3}`, `4|${refusalB(LEG)}|0|0`);

// (9) a clear keeps the run's workspace until its old session's beat is stale
fresh('ws9');
await arIn(R, ['--session', 's-work-0014', 'start', '--spec', `${SP}/fourteen-design.md`, '--isolation', 'in-place']);
const f14 = runStateFile(R, 's-work-0014');
edit(f14, (v) => ({ ...v, rebind: true }));
beat('s-work-0014', 100);
r = await arIn(R, ['--session', 's-work-0015', 'start', '--spec', `${SP}/fifteen-design.md`]);
beat('s-work-0014', 200);
st2 = await status(R, ['--session', 's-work-0015', 'start', '--spec', `${SP}/fifteen-design.md`]);
check('clear: a run waiting for its rebind keeps its workspace', `${r.status}|${err(r)}|${st2}`, `4|${refusalB(f14)}|0`);

// --- list, resume --run, stop --stale, rebind --run, retention ---
const sidFile = (sid) => runStateFile(R, sid);
const sidId = (sid) => runStateId(R, sid);

fresh('ls1');
await arIn(R, ['--session', 's-list-0001', 'start', '--spec', `${SP}/l1-design.md`, '--isolation', 'worktree']);
await arIn(R, ['--session', 's-list-0002', 'start', '--spec', `${SP}/l2-design.md`, '--isolation', 'worktree']);
await arIn(R, ['--session', 's-list-0002', 'stop', '--reason', 'a reason']);
await arIn(R, ['--session', 's-list-0003', 'start', '--spec', `${SP}/l3-design.md`, '--isolation', 'worktree']);
await arIn(R, ['--session', 's-list-0003', 'stop']);
await arIn(R, ['--session', 's-list-0004', 'start', '--spec', `${SP}/l4-design.md`, '--isolation', 'worktree']);
beat('s-list-0004', 200);
write(`${R}/.dagents/sdd/auto-run.json`, pretty({ // legacy file
  active: true, session: 's-list-0005', startedAt: '2026-01-01T00:00:00Z', stopped: null, spec: 'docs/leg-design.md',
  phase: 'plan', isolation: 'worktree', startCheckout: null, plan: null,
}));
beat('s-list-0005');
r = await arIn(R, ['list']);
out = both(r);
const line1 = `${sidId('s-list-0001')} — active — phase spec — isolation worktree — session s-list-0 live — workspace none — spec ${SP}/l1-design.md`;
check('list prints one line per run',
  `${r.status}|${grepC(out, /./)}|${grepC(out, (l) => l === line1)}|${grepC(out, (l) => l.includes(' — stopped — '))}|${grepC(out, (l) => l.includes(' — finished — '))}|${grepC(out, (l) => l.includes(' gone — '))}|${grepC(out, /^legacy — active — phase plan/)}`,
  '0|5|1|1|1|1|1');
fresh('ls0');
r = await arIn(R, ['list']);
check('list prints one line per run — none', `${r.status}|${trim(both(r))}`, '0|');

fresh('ls2');
await arIn(W1, ['--session', 's-list-0012', 'start', '--spec', `${SP}/l12-design.md`, '--isolation', 'in-place']);
await arIn(W1, ['--session', 's-list-0012', 'stop', '--reason', 'x']);
await arIn(W2, ['--session', 's-list-0013', 'start', '--spec', `${SP}/l13-design.md`, '--isolation', 'in-place']);
await arIn(W2, ['--session', 's-list-0013', 'stop', '--reason', 'x']);
const f12 = sidFile('s-list-0012');
const f13 = sidFile('s-list-0013');
const id12 = sidId('s-list-0012');
const id13 = sidId('s-list-0013');
const c12 = content(f12);
const c13 = content(f13);
const listed = async (...ids) => lines((await arIn(R, ['list'])).stdout).filter((l) => ids.some((id) => l.includes(`${id} `))).join('\n');
let want = `auto-run: pass --run <id> to choose the run to resume:\n${await listed(id12, id13)}`;
r = await arIn(R, ['--session', 's-list-0010', 'resume']);
check('resume from elsewhere lists the candidates',
  `${r.status}|${err(r)}|${content(f12) === c12 ? 'c12' : 'changed'}|${content(f13) === c13 ? 'c13' : 'changed'}`, `4|${want}|c12|c13`);
st = await status(W1, ['--session', 's-list-0010', 'resume']);
check("resume from a stopped run's workspace resumes it",
  `${st}|${joined(f12, 'active', 'session')}|${content(f13) === c13 ? 'c13' : 'changed'}`, '0|true,s-list-0010|c13');
want = `auto-run: pass --run <id> to choose the run to resume:\n${await listed(id13)}`;
r = await arIn(R, ['--session', 's-list-0011', 'resume', '--run', 'no-such-id']);
st2 = await status(R, ['--session', 's-list-0011', 'resume', '--run', id13]);
fresh('ls3');
const r3 = await arIn(R, ['--session', 's-list-0014', 'resume']);
check('resume --run resumes the named run',
  `${r.status}|${err(r)}|${st2}|${joined(f13, 'active', 'session')}|${r3.status}|${err(r3)}`,
  `4|${want}|0|true,s-list-0011|4|auto-run: there is no auto run to resume`);
R = `${TMP}/ls2`;
W1 = `${TMP}/ls2-w1`;
await arIn(R, ['--session', 's-list-0015', 'start', '--spec', `${SP}/l15-design.md`, '--isolation', 'worktree']);
await arIn(R, ['--session', 's-list-0015', 'stop', '--reason', 'y']);
const f15 = sidFile('s-list-0015');
const c15 = content(f15);
r = await arIn(R, ['--session', 's-list-0010', 'resume', '--run', sidId('s-list-0015')]);
check('resume by a session that owns an active run is refused', `${r.status}|${err(r)}|${content(f15) === c15 ? 'c15' : 'changed'}`,
  `4|auto-run: this session already owns an active auto run (${SP}/l12-design.md); stop it with auto-run stop, or pass --force|c15`);

fresh('ls4');
await arIn(W1, ['--session', 's-list-0016', 'start', '--spec', `${SP}/l16-design.md`, '--isolation', 'in-place']);
await arIn(W1, ['--session', 's-list-0016', 'stop', '--reason', 'z']);
await arIn(W1, ['--session', 's-list-0017', 'start', '--spec', `${SP}/l17-design.md`, '--isolation', 'in-place']);
r = await arIn(R, ['--session', 's-list-0018', 'resume', '--run', sidId('s-list-0016')]);
check("resume is refused while the run's workspace is another live run's", `${r.status}|${err(r)}`, `4|${refusalB(sidFile('s-list-0017'))}`);

fresh('ls5');
for (const s of ['s-list-0020', 's-list-0021', 's-list-0022']) {
  await arIn(R, ['--session', s, 'start', '--spec', `${SP}/${s}-design.md`, '--isolation', 'worktree']);
}
await arIn(R, ['--session', 's-list-0020', 'ruling', 'add', 'kept ruling']);
beat('s-list-0020', 200);
beat('s-list-0021', 200);
const c22 = content(sidFile('s-list-0022'));
r = await arIn(R, ['--session', 's-list-0023', 'stop', '--stale']);
out = both(r);
const r2 = await arIn(R, ['--session', 's-list-0023', 'stop', '--stale']);
const stopLine = (sid) => `auto-run: stopped ${sidId(sid)} (${SP}/${sid}-design.md) — owner session ${sid} is gone (beat 3m old)`;
check('stop --stale stops the runs whose owner is gone and no other',
  `${r.status}|${grepC(out, (l) => l === stopLine('s-list-0020'))}|${grepC(out, (l) => l === stopLine('s-list-0021'))}|${afterLine(out, 'owner session s-list-0020 is gone')}|${joined(sidFile('s-list-0020'), 'active', 'stopped')}|${joined(sidFile('s-list-0021'), 'active', 'stopped')}|${content(sidFile('s-list-0022')) === c22 ? 'c22' : 'changed'}|${r2.status}|${err(r2)}`,
  '0|1|1|ruling: kept ruling|false,owner session s-list-0020 is gone (beat 3m old; stopped by session s-list-0)|false,owner session s-list-0021 is gone (beat 3m old; stopped by session s-list-0)|c22|3|auto-run: no auto run has a gone owner');

// stop --stale prints each stopped run as one whole block, before the settle,
// from a listing a run file's text cannot forge.
// dead_run ID SESSION FIELDS [FILE]: an active hand-written run whose owner beat 31m ago.
function deadRun(id, sid, fields, file = id) {
  write(`${R}/.dagents/sdd/auto-run/${file}.json`, pretty({
    runId: id, active: true, session: sid, startedAt: '2026-01-01T00:00:00Z', stopped: null,
    spec: 'docs/blk.md', phase: 'execute', isolation: 'worktree', startCheckout: null, plan: null, ...fields,
  }));
  beat(sid, 1860);
}
const stoppedAs = (id, spec, sid) => `auto-run: stopped ${id} (${spec}) — owner session ${sid} is gone (beat 31m old)`;
const stale = async () => (await arIn(R, ['--session', 's-stb-0100', 'stop', '--stale', '--dead'])).stdout;
fresh('stb1');
deadRun('r-blk', 's-stb-0001', {
  decisions: [{ id: 'd1', question: 'q1' }, { id: 'd2', question: 'q2' }],
  rulings: ['a\nauto-run: stopped forged (x) — owner session s is gone (y)'],
});
out = trim(await stale());
check('stop --stale: the block order', out, `${stoppedAs('r-blk', 'docs/blk.md', 's-stb-0001')}
pending decision: {"id":"d1","question":"q1"}
pending decision: {"id":"d2","question":"q2"}
ruling: a auto-run: stopped forged (x) — owner session s is gone (y)
auto-run: end of stop r-blk`);

fresh('stb2');
const long = `r${'0'.repeat(64)}`;
const edge = `r${'0'.repeat(63)}`;
deadRun('r-1 x', 's-stb-0002', {}, 'r-1x');
deadRun(long, 's-stb-0003', {}, 'long');
deadRun(edge, 's-stb-0008', {}, 'edge');
out = await stale();
check('stop --stale: a not-plain id ends without one',
  `${grepC(out, /^auto-run: end of stop/)}|${grepC(out, (l) => l === 'auto-run: end of stop')}|${afterLine(out, stoppedAs('r-1 x', 'docs/blk.md', 's-stb-0002'))}`,
  '3|2|auto-run: end of stop');
check('stop --stale: a 64-character id is plain', grepC(out, (l) => l === `auto-run: end of stop ${edge}`), '1');

fresh('stb3');
write(`${TMP}/victim.json`, '{"keep":1}\n');
fs.copyFileSync(`${TMP}/victim.json`, `${TMP}/victim.orig`);
deadRun('r-frg', 's-stb-0004', {});
edit(`${R}/.dagents/sdd/auto-run/r-frg.json`, (v) => ({ ...v, spec: `x\n${TMP}/victim.json\x1f\x1fr-9\x1fs` }));
deadRun('r-num', 's-stb-0005', { spec: 5 });
await stale();
check('stop --stale: a forged listing record touches no file',
  `${read(`${TMP}/victim.json`) === read(`${TMP}/victim.orig`) ? 'same' : ''}|${jf(`${R}/.dagents/sdd/auto-run/r-frg.json`, 'active')}|${jf(`${R}/.dagents/sdd/auto-run/r-num.json`, 'active')}`,
  'same|false|false');

fresh('stb6');
deadRun('r-ctl', 's-stb-0009', { spec: 'docs/a\u001b[2Jb.md', rulings: ['x\u001b]0;t\u0007y\u009bz\tw'] });
out = trim(await stale());
check("stop --stale: control characters in a run's text are made spaces", out, `${stoppedAs('r-ctl', 'docs/a [2Jb.md', 's-stb-0009')}
ruling: x ]0;t y z w
auto-run: end of stop r-ctl`);

fresh('stb7');
const nl = 'r-nl\nvictim';
let nlAllowed = true;
try {
  fs.writeFileSync(`${TMP}/${nl}`, '');
} catch {
  nlAllowed = false;
}
if (nlAllowed) {
  // Split at its line break, the listing would name two files the run did not
  // choose: the first fails its stop and ends the whole stale stop, the second
  // is ./victim.json.
  write(`${R}/victim.json`, '{"keep":1}\n');
  fs.copyFileSync(`${R}/victim.json`, `${TMP}/victim-nl.orig`);
  deadRun('r-nl', 's-stb-0010', {}, nl);
  deadRun('r-after', 's-stb-0011', { startedAt: '2026-01-02T00:00:00Z' });
  st = await status(R, ['--session', 's-stb-0100', 'stop', '--stale', '--dead']);
  check('stop --stale: a run file whose path holds a line break is left alone',
    `${st}|${read(`${R}/victim.json`) === read(`${TMP}/victim-nl.orig`) ? 'same' : ''}|${jf(`${R}/.dagents/sdd/auto-run/${nl}.json`, 'active')}|${jf(`${R}/.dagents/sdd/auto-run/r-after.json`, 'active')}`,
    '0|same|true|false');
} else {
  skip('stop --stale: a run file whose path holds a line break is left alone', 'a line break in a file name needs a system that allows one');
}

fresh('stb4');
await arIn(R, ['--session', 's-stb-0006', 'start', '--spec', `${SP}/stb4-design.md`, '--isolation', 'worktree']);
script('finish-lock', ['--session', 's-stb-0006', 'take', '--base', 'main'], { cwd: R });
f6 = sidFile('s-stb-0006');
edit(f6, (v) => ({ ...v, decisions: [{ id: 'd1' }, { id: 'd2' }] }));
beat('s-stb-0006', 1860);
// A git that records how many lines stop --stale had written when the run
// first read inactive: the wrapper's stdout is a file here, read as written.
sh(String.raw`mkdir -p "$1/gategit"
cat > "$1/gategit/git" <<GATEGIT_EOF
#!/usr/bin/env bash
if [ ! -e '$1/gate.count' ] && [ "\$(jq -r '.active | tostring' < '$2' | tr -d '\r')" = false ]; then
  wc -l < '$1/stb4.out' | tr -d ' ' > '$1/gate.count'
fi
exec '$(command -v git)' "\$@"
GATEGIT_EOF
chmod +x "$1/gategit/git"`, [TMP, f6]);
beat('s-stb-0100');
sh('gate_path=$1/gategit; if command -v cygpath >/dev/null 2>&1; then gate_path=$(cygpath -u "$gate_path"); fi\n'
  + 'cd "$2" && PATH="$gate_path:$PATH" bash "$3" --session s-stb-0100 stop --stale --dead > "$1/stb4.out" 2>/dev/null', [TMP, R, AR]);
check('stop --stale: the block precedes the settle',
  `${exists(`${TMP}/gate.count`) ? trim(read(`${TMP}/gate.count`)) : ''}|${jf(f6, 'active')}`, '4|false');

fresh('stb5');
deadRun('r-bad', 's-stb-0007', { decisions: 'oops' });
out = await stale();
check('stop --stale: a failed decisions read keeps the stop and end lines and says so',
  `${grepC(out, (l) => l === stoppedAs('r-bad', 'docs/blk.md', 's-stb-0007'))}|${grepC(out, (l) => l === 'auto-run: decisions unreadable')}|${grepC(out, (l) => l === 'auto-run: end of stop r-bad')}|${jf(`${R}/.dagents/sdd/auto-run/r-bad.json`, 'active')}`,
  '1|1|1|false');

fresh('ls6');
await arIn(R, ['--session', 's-list-0024', 'start', '--spec', `${SP}/l24-design.md`, '--isolation', 'worktree']);
await arIn(R, ['--session', 's-list-0025', 'start', '--spec', `${SP}/l25-design.md`, '--isolation', 'worktree']);
const f24 = sidFile('s-list-0024');
const f25 = sidFile('s-list-0025');
const id24 = sidId('s-list-0024');
edit(f24, (v) => ({ ...v, rebind: true }));
edit(f25, (v) => ({ ...v, rebind: true }));
const c25 = content(f25);
st1 = await status(R, ['--session', 's-list-0030', 'rebind', '--to', 's-list-0030', '--run', id24]);
st2 = await status(R, ['--session', 's-list-0030', 'rebind', '--to', 's-list-0030']);
r = await arIn(R, ['--session', 's-list-0031', 'rebind', '--to', 's-list-0031', '--run', id24]);
check('rebind --run binds only the named run',
  `${st1}|${joined(f24, 'session', 'rebind')}|${content(f25) === c25 ? 'c25' : 'changed'}|${st2}|${r.status}|${err(r)}`,
  '0|s-list-0030,false|c25|2|4|auto-run: no clear is waiting for its session');

fresh('ls8');
const ago = (s) => new Date((now() - s) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const ARD = `${R}/.dagents/sdd/auto-run`;
// put_run ID FIELDS: a hand-written run file.
const putRun = (id, fields) => write(`${ARD}/${id}.json`, pretty({
  runId: id, session: `s-old-${id}`, startedAt: '2026-01-01T00:00:00Z', spec: 'docs/old.md', phase: 'spec', isolation: 'worktree', startCheckout: null, plan: null, ...fields,
}));
putRun('r1', { active: false, stopped: null, stoppedAt: ago(172800) });
putRun('r2', { active: false, stopped: 'x', stoppedAt: ago(2678400) });
putRun('r3', { active: false, stopped: 'x', stoppedAt: ago(2505600) });
putRun('r4', { active: false, stopped: null, stoppedAt: ago(43200) });
putRun('r5', { active: false, stopped: 'x' });
putRun('r6', { active: false, stopped: null });
putRun('r7', { active: true, stopped: null });
putRun('r8', { active: true, stopped: null });
putRun('r9', { active: true, stopped: null, session: 's-live-0009' });
putRun('r10', { active: true, stopped: null, session: 's-live-0010' });
beat('s-live-0009');
beat('s-live-0010');
for (const f of ['r5', 'r6', 'r7', 'r10']) touch(`${ARD}/${f}.json`, Y2020);
write(`${R}/.dagents/sdd/auto-run.json`, pretty({ active: false, stopped: null, stoppedAt: ago(172800), session: 's-old-leg', spec: 'docs/old.md' })); // legacy file
write(`${ARD}/r1.json.lock`, '');
fs.mkdirSync(`${ARD}/r2.json.lockd`, { recursive: true });
write(`${ARD}/r3.json.lock`, '');
st = await status(R, ['--session', 's-list-0050', 'start', '--spec', `${SP}/l50-design.md`, '--isolation', 'worktree']);
{
  const left = jsonNames(ARD).filter((x) => !x.startsWith('.'));
  check('a start sweeps the run files past their retention',
    `${st}|${left.filter((x) => !x.startsWith('r')).length}:${left.filter((x) => x.startsWith('r')).map((x) => `${x} `).join('')}|${noLegacy(R)}|${[`${ARD}/r1.json.lock`, `${ARD}/r2.json.lockd`].filter(exists).length}|${exists(`${ARD}/r3.json.lock`) ? 'kept' : ''}`,
    '0|1:r10.json r3.json r4.json r8.json r9.json |none|0|kept');
}

// --- auto-run in a feature workspace or lane ---
const ws = (body, args) => sh(`. "${HERE}/fixtures/workspace.sh"\n${body}`, args);
const FR = `${TMP}/fwr`;
git('init', '-q', '-b', 'main', FR);
const FXP = 'docs/dagents/plans/2026-11-29-x.md';
write(`${FR}/${FXP}`, `# X\n\n**Spec:** ${SP}/data-design.md\n\n### Task 1: One\n\nBody.\n`);
write(`${FR}/.gitignore`, '.dagents/\n');
git('-C', FR, 'add', '-A');
git('-C', FR, 'commit', '-qm', 'init');
git('-C', FR, 'worktree', 'add', '-q', '-b', 'feat/data', `${TMP}/fwr-data`);
const FWS = top(`${TMP}/fwr-data`);
ws('ws_hand "$1" docs/dagents/registers/data.md', [FWS]);
st = await status(FWS, ['--session', 's-fws-0001', 'start', '--spec', `${SP}/data-design.md`, '--isolation', 'in-place']);
let ff = runStateFile(FR, 's-fws-0001');
check('a start in a workspace records the workspace branch as base — the run',
  `${st}|${get(ff, 'base', 'isolation').join(' ')}`, '0|feat/data in-place');
script('plan-worktree', ['cut', 'auto/x', '--plan', FXP], { cwd: FWS });
st = await status(FWS, ['--session', 's-fws-0001', 'setup-branch', 'auto/x']);
// phase execute runs the guard, so its pass is the guard's.
const pst = await status(FWS, ['--session', 's-fws-0001', 'phase', 'execute']);
check('a start in a workspace records the workspace branch as base — setup-branch, the guard and phase execute',
  `${st}|${pst}`, '0|0');
await arIn(FWS, ['--session', 's-fws-0001', 'stop', '--reason', 'test stop']);

r = await arIn(FWS, ['--session', 's-fws-0002', 'start', '--spec', `${SP}/data2-design.md`, '--isolation', 'worktree']);
ff = runStateFile(FR, 's-fws-0002');
check('isolation: --isolation worktree in a workspace records in-place — the run', `${r.status}|${jf(ff, 'isolation')}`, '0|in-place');
check('isolation: --isolation worktree in a workspace records in-place — the notice',
  trim(r.stderr.replace(/\r/g, '')), `auto-run: ${FWS} is a feature workspace; isolation in-place`);
await arIn(FWS, ['--session', 's-fws-0002', 'stop', '--reason', 'test stop']);
const FL = trim(ws('ws_lane_hand "$1" "$2"', [FWS, FXP]).stdout);
st = await status(FL, ['--session', 's-fws-0003', 'start', '--spec', `${SP}/data3-design.md`, '--isolation', 'in-place']);
ff = runStateFile(FR, 's-fws-0003');
const sst = await status(FL, ['--session', 's-fws-0003', 'setup-branch', 'feat/data--x']);
check('a start in a lane records the workspace branch as base', `${st}|${jf(ff, 'base')}|${sst}`, '0|feat/data|0');
await arIn(FL, ['--session', 's-fws-0003', 'stop', '--reason', 'test stop']);

// No beat: the session has no live cockpit.
r = await call(FWS, ['--session', 's-fws-0009', 'start', '--spec', `${SP}/data4-design.md`, '--isolation', 'worktree'], { DAGENTS_BIND_WAIT: undefined });
check('isolation: a start refused for want of a cockpit prints no isolation notice',
  `${r.status}|${trim(r.stderr.replace(/\r/g, ''))}`, '2|auto-run: no live cockpit in this session');

const wsJson = `${FWS}/.dagents/sdd/workspace.json`;
fs.copyFileSync(wsJson, `${TMP}/fws-ws.bak`);
edit(wsJson, (v) => ({ ...v, branch: '' }));
const laneBranch = trim(git('-C', FL, 'symbolic-ref', '--short', 'HEAD').replace(/\r/g, ''));
st = await status(FL, ['--session', 's-fws-0004', 'start', '--spec', `${SP}/data5-design.md`, '--isolation', 'in-place']);
ff = runStateFile(FR, 's-fws-0004');
check('a lane whose workspace record names no branch takes its own branch as base', `${st}|${jf(ff, 'base')}`, `0|${laneBranch}`);
await arIn(FL, ['--session', 's-fws-0004', 'stop', '--reason', 'test stop']);
fs.renameSync(`${TMP}/fws-ws.bak`, wsJson);

// --- The Node checks of the retired node-port-auto-run-runs suite, on their own HOME ---
{
  const NP = `${TMP}/np`;
  useHome(`${NP}/home`);
  const NOW = 1700000000;
  const fixed = { DAGENTS_NOW: String(NOW), AR_NO_BUDGET_LINE: '1', DAGENTS_BIND_WAIT: undefined };
  const SPEC = 'docs/dagents/specs/2026-10-13-widget-design.md';
  const npBeat = (sid) => stamp(sid, 0, NOW);
  const mask = (s) => s.replace(/[0-9]{10}-[0-9]+-[0-9]+/g, 'RUNID');
  // np_ar DIR ARG…: one call, its stdout and stderr masked.
  const npAr = async (dir, args, extra = {}) => {
    const res = await call(dir, args, { ...fixed, ...extra });
    return { out: mask(res.stdout), err: mask(res.stderr), rc: res.status };
  };
  // _rs_field FILE FIELD: the field, empty when null.
  const rsField = (file, key) => {
    const v = json(file)?.[key];
    return v === undefined || v === null ? '' : ts(v);
  };
  const day = new Date(NOW * 1000);
  const nowDate = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;

  const [A, B, C, E, F, G] = ['a', 'b', 'c', 'e', 'f', 'g'].map((x) => `${NP}/${x}`);
  for (const repo of [A, B, C, E, F, G]) gitRepo(repo);
  for (const s of ['s-a', 's-b', 's-c', 's-d', 's-e', 's-f', 's-g', 's-gone']) npBeat(s);

  // start
  let np = await npAr(A, ['--session', 's-a', 'start', '--spec', SPEC, '--isolation', 'in-place']);
  check('start, in-place: the register is printed', trim(np.out), `docs/dagents/registers/${nowDate}-widget-auto.md`);
  check('start, in-place: the run is active', rsField(runStateFile(A, 's-a'), 'active'), 'true');
  np = await npAr(A, ['--session', 's-a', 'start', '--spec', SPEC]);
  check('start, the session owns a run: refused', np.rc, '4');
  await npAr(A, ['--session', 's-a', 'start', '--spec', SPEC, '--force']);
  write(`${B}/docs/dagents/registers/given.md`, '# Given\n\n**Covers:** -\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n');
  await npAr(B, ['--session', 's-b', 'start', '--spec', SPEC, '--register', 'docs/dagents/registers/given.md']);
  check('start --register: Covers is set', grepC(read(`${B}/docs/dagents/registers/given.md`), (l) => l === `**Covers:** ${SPEC}`), '1');
  await npAr(C, ['--session', 's-c', 'start', '--spec', SPEC, '--isolation', 'in-place']);
  np = await npAr(C, ['--session', 's-d', 'start', '--spec', SPEC, '--isolation', 'in-place']);
  check("start, another session's workspace: refused", np.rc, '4');
  await npAr(C, ['--session', 's-d', 'start', '--spec', SPEC, '--isolation', 'in-place', '--force']);
  const runsOfC = jsonNames(`${C}/.dagents/sdd/auto-run`).map((x) => read(`${C}/.dagents/sdd/auto-run/${x}`)).join('');
  check("start --force, another session's workspace: s-c's run stopped",
    grepC(runsOfC, (l) => l.includes('"stopped": "replaced by session s-d')), '1');
  write(`${G}/docs/dagents/registers/given.md`, '# Given\n\n**Covers:** -\n');
  np = await npAr(G, ['--session', 's-g', 'start', '--spec', SPEC, '--register', 'docs/dagents/registers/given.md'], { DAGENTS_FAIL_AT: 'ar-set-covers' });
  check('start, Covers cannot be set: said', grepC(np.err, (l) => l.includes('could not set **Covers:**')), '1');

  // attach
  await npAr(A, ['--session', 's-a', 'attach', '--plan', 'docs/dagents/plans/p.md']);
  check('attach: the plan is recorded', rsField(runStateFile(A, 's-a'), 'plan'), 'docs/dagents/plans/p.md');

  // clear
  write(`${F}/.dagents/handoff/adhoc-0a1b2c3d.md`, [
    '# Handoff', '', 'Launch in `/x`:', '', '```', "cd '/x' && claude --model opus --effort high", '```', '',
    'Paste as the first prompt:', '', '```', 'Resume the work with dagents:resume-execution.', 'Second line.', '```',
    '<!-- next-step: kind=adhoc key=adhoc-0a1b2c3d session=s-f subject=x at=1 -->', '',
  ].join('\n'));
  await npAr(F, ['--session', 's-f', 'start', '--spec', SPEC, '--isolation', 'in-place']);
  await npAr(F, ['--session', 's-f', 'clear']);
  check('clear: pending clear', rsField(runStateFile(F, 's-f'), 'pending'), 'clear');
  await npAr(F, ['--session', 's-f', 'clear', '--phase']);
  await npAr(F, ['--session', 's-f', 'clear']);
  np = await npAr(F, ['--session', 's-f', 'clear']);
  check('clear, third self-resume stops the run: exit 5', np.rc, '5');
  await npAr(F, ['--session', 's-f', 'start', '--spec', SPEC, '--isolation', 'in-place']);
  await npAr(B, ['--session', 's-f', 'clear']);

  // setup-branch
  git('-C', F, 'switch', '-q', '-c', 'feat');
  write(`${F}/scratch.txt`, 'x\n');
  write(`${F}/staged.txt`, 'y\n');
  await npAr(F, ['--session', 's-f', 'setup-branch', 'feat']);
  check('setup-branch: the carried paths', JSON.stringify(json(runStateFile(F, 's-f'))?.carried),
    '[".dagents/handoff/adhoc-0a1b2c3d.md","scratch.txt","staged.txt"]');

  // rebind
  const RUN = runStateFile(A, 's-a');
  const RID = runStateId(A, 's-a');
  edit(RUN, (v) => ({ ...v, rebind: true, pending: 'clear' }));
  await npAr(A, ['--session', 's-new', 'rebind', '--to', 's-new', '--run', RID]);
  check("rebind: the run's session", rsField(RUN, 'session'), 's-new');
  npBeat('s-new');

  // stop, resume
  await npAr(A, ['--session', 's-new', 'stop', '--reason', 'a test stop']);
  check('stop --reason: stopped', rsField(RUN, 'stopped'), 'a test stop');
  await npAr(A, ['--session', 's-new', 'resume', '--run', RID]);
  check('resume --run: active again', rsField(RUN, 'active'), 'true');

  // stop --stale
  await npAr(E, ['--session', 's-gone', 'start', '--spec', SPEC]);
  await npAr(E, ['--session', 's-gone', 'decision', 'add', '--id', 'd1', '--question', 'Which one?']);
  await npAr(E, ['--session', 's-gone', 'ruling', 'add', 'first ruling\nsecond line']);
  unbeat('s-gone');
  np = await npAr(E, ['stop', '--stale']);
  check('stop --stale: the stop line', lines(np.out)[0] ?? '',
    `auto-run: stopped RUNID (${SPEC}) — owner session s-gone is gone (no beat, no transcript)`);
  check('stop --stale: the decision and the ruling', lines(np.out).slice(1).map((l) => l.slice(0, 20)).join('\n'), 'pending decision: {"\nruling: first ruling\nauto-run: end of sto');

  // A ruling add during an attach paused under the run's lock: both are the
  // wrapper, beside each other.
  await npAr(F, ['--session', 's-f', 'phase', 'spec']);
  const PAUSE = `${NP}/pause`;
  fs.mkdirSync(PAUSE, { recursive: true });
  const RUNF = runStateFile(F, 's-f');
  const attach = background(F, ['--session', 's-f', 'attach', '--plan', 'docs/dagents/plans/q.md'],
    { ...fixed, DAGENTS_PAUSE_AT: 'ar-update-locked', DAGENTS_PAUSE_DIR: PAUSE });
  for (let i = 0; i < 300 && !exists(`${PAUSE}/ar-update-locked.reached`); i++) await sleep(50);
  check('concurrent: the Node attach reached the pause', exists(`${PAUSE}/ar-update-locked.reached`) ? 'yes' : '', 'yes');
  const ruling = background(F, ['--session', 's-f', 'ruling', 'add', 'a concurrent ruling'], fixed);
  await sleep(1000);
  write(`${PAUSE}/ar-update-locked.go`, '');
  const attached = await attach;
  const ruled = await ruling;
  check('concurrent: attach exit', attached.status, '0');
  check('concurrent: ruling add exit', ruled.status, '0');
  check('concurrent: the plan is kept', rsField(RUNF, 'plan'), 'docs/dagents/plans/q.md');
  check('concurrent: the ruling is kept', ts(json(RUNF)?.rulings?.[0] ?? null), 'a concurrent ruling');
}

await teardown();
