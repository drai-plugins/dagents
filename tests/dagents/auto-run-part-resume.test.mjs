// The resume part of the auto-run checks: Setup after the switch, the
// compaction count and the stall cap, Covers, clears that read a handoff, stop --stale, the scan
// of the suites, keyed handoffs, resume, plugin versions and counters.
import fs from 'node:fs';
import {
  AR, HAS_FLOCK, HERE, PROOT, S, SPEC, ar, background, beat, both, call, check, edit, exists, field, git, gitRepo, gitTry, grepC, jf,
  jqType, json, lines, live, now, partFixtures, pick, read, runStateFile, runStateId, script, setup, sh, side, sleep, stateFile, teardown, touch,
  trim, waitFor, write,
} from './auto-run-parts.mjs';

setup();
partFixtures('side', 'stored', 'measured');
const startS1 = () => ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
let r;

// --- Setup after the switch: setupDue and the primary-checkout guard ---
await startS1();
check('start: setup is not due', field('setupDue'), 'false');
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
await ar(['--session', 's-1', 'phase', 'plan']);
await ar(['--session', 's-1', 'switch']);
check('switch: setup is due', field('setupDue'), 'true');
check('status: says setup is due', grepC((await ar(['--session', 's-1', 'status'])).stdout, / — setup due$/), '1');
r = await ar(['--session', 's-1', 'phase', 'execute']);
check('phase execute in the primary checkout keeps setup due', `${r.status}:${field('setupDue')}`, '4:true');
await side(['--session', 's-1', 'phase', 'execute']);
check('phase execute from a worktree settles Setup', field('setupDue'), 'false');
check('status: no setup note once settled', grepC((await ar(['--session', 's-1', 'status'])).stdout, /setup due/), '0');
await ar(['--session', 's-1', 'switch']);
r = await side(['--session', 's-1', 'task-complete']);
check('task-complete in a worktree: exit 0, Setup settled', `${r.status}:${field('setupDue')}:${field('active')}`, '0:false:true');
await ar(['--session', 's-1', 'switch']);
await ar(['--session', 's-1', 'phase', 'final']);
check('phase final settles Setup', field('setupDue'), 'false');
r = await ar(['--session', 's-1', 'task-complete']);
check('task-complete in the primary checkout stops the run', `${r.status}:${field('active')}:${field('stopped')}`, '5:false:a task was completed in the primary checkout');
check('task-complete in the primary checkout: says to end as Stopping says', grepC(r.stderr, (l) => l.includes('the run has stopped. End as reference/auto-run.md §Stopping says.')), '1');
for (const phase of ['spec', 'plan']) {
  await startS1();
  await ar(['--session', 's-1', 'phase', phase]);
  await ar(['--session', 's-1', 'stalled']);
  r = await ar(['--session', 's-1', 'task-complete']);
  check(`task-complete in the primary checkout in the ${phase} phase: the run goes on`, `${r.status}:${field('active')}:${field('stalls')}`, '0:true:0');
}
await startS1();
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
await ar(['--session', 's-1', 'phase', 'plan']);
await ar(['--session', 's-1', 'switch']);
r = await ar(['--session', 's-1', 'task-complete']);
check('task-complete in the primary checkout in the execute phase stops the run', `${r.status}:${field('phase')}:${field('active')}`, '5:execute:false');

// --- compactions are counted and stop no run; stalls without a completed task do ---
await startS1();
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
await ar(['--session', 's-1', 'phase', 'plan']);
await ar(['--session', 's-1', 'switch']);
await side(['--session', 's-1', 'phase', 'execute']);
await ar(['--session', 's-1', 'compacted']);
await ar(['--session', 's-1', 'compacted']);
check('two execute compactions: counted, the run goes on', `${field('compactions')}:${field('active')}`, '2:true');
await side(['--session', 's-1', 'task-complete']);
await ar(['--session', 's-1', 'compacted']);
await ar(['--session', 's-1', 'compacted']);
r = await ar(['--session', 's-1', 'compacted']);
check('a third execute compaction without a completed task: counted, the run goes on', `${r.status}:${field('active')}:${field('compactions')}`, '0:true:5');
await startS1();
const before = now();
r = await ar(['--session', 's-1', 'stalled']);
const afterS = now();
const firstAt = Number(field('stalledAt'));
check('stalled: exit 0, counted', `${r.status}:${field('stalls')}`, '0:1');
check('stalled: stalledAt is the epoch seconds of the call', firstAt >= before && firstAt <= afterS ? 'within' : `outside ${before}..${afterS}`, 'within');
await sleep(1000);
await ar(['--session', 's-1', 'stalled']);
check('a later stall refreshes stalledAt', Number(field('stalledAt')) > firstAt ? 'later' : 'same', 'later');
await side(['--session', 's-1', 'task-complete']);
check('task-complete resets the stalls', `${field('stalls')}:${field('stalledAt')}`, '0:null');
await ar(['--session', 's-1', 'stalled']);
await ar(['--session', 's-1', 'stalled']);
r = await ar(['--session', 's-1', 'stalled']);
check('the third stall without a completed task stops the run', `${r.status}:${field('active')}:${field('stopped')}`, '5:false:3 stalls without a completed task');
check('stalled with no run bound: exit 3', (await ar(['--session', 's-1', 'stalled'])).status, '3');

// --- the progress fields: a state written before them, and the final phases ---
await startS1();
await side(['--session', 's-1', 'phase', 'execute']);
edit(stateFile(), (v) => {
  delete v.stalls;
  delete v.stalledAt;
  delete v.compactions;
});
r = await ar(['--session', 's-1', 'stalled']);
check('a state without the progress fields: a stall counts from zero', `${r.status}:${field('stalls')}`, '0:1');
r = await ar(['--session', 's-1', 'compacted']);
check('a state without the progress fields: a compaction counts from zero', `${r.status}:${field('compactions')}`, '0:1');

// --- start --register fills an empty Covers (row 54) ---
const covers = (file) => grepC(read(file), (l) => l === `**Covers:** ${SPEC}`);
write(`${S.REPO}/docs/r-covers.md`, '# Register\n\n**Source:** a review\n**Covers:** -\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n');
await ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r-covers.md', '--force']);
check('start --register fills an empty Covers', covers(`${S.REPO}/docs/r-covers.md`), '1');
write(`${S.REPO}/docs/r-tmp.md`, '# Register\n\n**Source:** a review\n**Covers:** -\n');
write(`${S.REPO}/docs/r-tmp.md.tmp`, 'other\n');
await ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r-tmp.md', '--force']);
check('start: the Covers rewrite leaves another file\'s .tmp alone', `${covers(`${S.REPO}/docs/r-tmp.md`)}:${trim(read(`${S.REPO}/docs/r-tmp.md.tmp`))}`, '1:other');
write(`${S.REPO}/docs/r-stuck.md`, '# Register\n\n**Source:** a review\n**Covers:** -\n');
// The Covers rewrite fails at its seam, as when its awk failed.
r = await ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r-stuck.md', '--force'], { DAGENTS_FAIL_AT: 'ar-set-covers' });
check('start --register says when it cannot fill Covers',
  `${grepC(r.stderr, (l) => l.includes('could not set **Covers:**'))}:${grepC(read(`${S.REPO}/docs/r-stuck.md`), (l) => l === '**Covers:** -')}`, '1:1');
// --- clear checks whose prompt it stores (row 32) ---
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
const prompt = (p) => `# Handoff\n\n## Next session\n\nPaste as the first prompt:\n\n\`\`\`\n${p}\n\`\`\`\n`;
write(`${S.REPO}/.dagents/handoff/stored.md`, prompt('Resume `docs/other.md` with dagents:resume-execution.'));
const pendingBefore = field('pending');
const resumesBefore = field('resumes');
r = await ar(['--session', 's-1', 'clear']);
check('clear: another plan\'s prompt is refused, nothing booked', `${r.status}:${field('pending')}:${field('resumes')}`, `4:${pendingBefore}:${resumesBefore}`);
write(`${S.REPO}/.dagents/handoff/stored.md`, prompt('Resume `docs/myplan.md` with dagents:resume-execution.'));
r = await ar(['--session', 's-1', 'clear']);
check('clear: a plan whose name only ends in this one\'s is another plan', `${r.status}:${field('pending')}:${field('resumes')}`, `4:${pendingBefore}:${resumesBefore}`);
// --- clear reads the attached plan's handoff ---
write(`${S.REPO}/docs/wplan.md`, '# P\n\n**Execution:** inline — `claude --model sonnet --effort high` — x\n\n## Task index\n\n1. One\n\n### Task 1: One\n\nBody.\n');
git('-C', S.REPO, 'add', 'docs/wplan.md');
git('-C', S.REPO, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'wplan');
const ARW = `${S.TMP}/ar-wt`;
git('-C', S.REPO, 'worktree', 'add', '-q', '-b', 'ar-wt', ARW);
fs.mkdirSync(`${S.REPO}/.dagents/sdd/wplan`, { recursive: true });
write(`${ARW}/.dagents/sdd/wplan/progress.md`, '# SDD ledger — plan: docs/wplan.md\nTask 1: in progress\n');
write(`${ARW}/.dagents/handoff/wplan.md`, prompt('Resume `docs/wplan.md` with dagents:resume-execution. From W.'));
write(`${S.REPO}/.dagents/handoff/wplan.md`, prompt('Continue `docs/wplan.md` with dagents:subagent-driven-development. From the primary.'));
await ar(['--session', 's-1', 'attach', '--plan', 'docs/wplan.md']);
r = await ar(['--session', 's-1', 'clear', '--phase']);
check('clear in the primary reads the worktree\'s handoff', `${r.status}:${field('resumePrompt')}`, '0:Resume `docs/wplan.md` with dagents:resume-execution. From W.');
r = await call(ARW, ['--session', 's-1', 'clear', '--phase']);
check('clear in the worktree reads its own handoff', `${r.status}:${field('resumePrompt')}`, '0:Resume `docs/wplan.md` with dagents:resume-execution. From W.');
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
// --- clear: a handoff another live session holds (row 75) ---
live('s-9');
beat('s-9');
write(`${S.REPO}/.dagents/handoff/claims/plan`, `session=s-9\nat=${now()}\n`);
r = await ar(['--session', 's-1', 'clear'], { CLAUDE_CODE_SESSION_ID: 's-1' });
check('clear: a handoff held by another live session stops with exit 5',
  `${r.status}:${grepC(r.stderr, /handoff plan is held by s-9/)}:${field('active')}`, '5:1:false');
fs.rmSync(`${S.REPO}/.dagents/handoff/claims/plan`, { force: true });
await startS1();
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
// s-1's run alone is active, as when the repository held one run.
const runDir = `${S.REPO}/.dagents/sdd/auto-run`;
for (const n of fs.readdirSync(runDir).filter((x) => x.endsWith('.json') && !x.startsWith('.'))) {
  const v = json(`${runDir}/${n}`);
  if (!(v.session !== 's-1' && v.active === true)) continue;
  edit(`${runDir}/${n}`, (x) => ({ ...x, active: false, stopped: 'test: one run at a time here' }));
}
// --- stop --stale (row 33) ---
r = await ar(['--session', 's-2', 'stop', '--stale']);
check('stop --stale: refused while the owner lives', `${r.status}:${field('active')}`, '3:true');
beat('s-1', 100000);
r = await ar(['--session', 's-2', 'stop', '--stale']);
check('stop --stale: a dead owner\'s run stops', `${r.status}:${field('active')}`, '0:false');
check('stop --stale: records when it stopped', `${jqType(json(stateFile())?.stoppedAt)}:${json(stateFile())?.stoppedKind ?? 'null'}`, 'string:null');
// A run started with --force between the check and the locked write is left
// alone: the fake flock swaps it in just before the lock is taken; with the
// lock directory, the test swaps it in at the lock-held pause, before the
// locked read.
await startS1();
beat('s-1', 100000);
const swapTo = stateFile();
write(`${S.TMP}/swap.json`, `${JSON.stringify({ ...json(swapTo), session: 's-3' }, null, 2)}\n`);
beat('s-3');
if (HAS_FLOCK) {
  write(`${S.TMP}/swap-flock`, `#!/usr/bin/env bash\n[ ! -f "${S.TMP}/swap.json" ] || mv -f "${S.TMP}/swap.json" "${swapTo}"\nexec flock "$@"\n`);
  fs.chmodSync(`${S.TMP}/swap-flock`, 0o755);
  r = await ar(['--session', 's-2', 'stop', '--stale'], { DAGENTS_FLOCK: `${S.TMP}/swap-flock` });
} else {
  const pd = `${S.TMP}/pause-swap`;
  fs.mkdirSync(pd, { recursive: true });
  beat('s-2');
  const held = background(S.REPO, ['--session', 's-2', 'stop', '--stale'], { DAGENTS_PAUSE_AT: 'lock-held', DAGENTS_PAUSE_DIR: pd });
  await waitFor(`${pd}/lock-held.reached`);
  fs.renameSync(`${S.TMP}/swap.json`, swapTo);
  write(`${pd}/lock-held.go`, '');
  r = await held;
}
check('stop --stale: a run that replaced the stale one meanwhile keeps running', `${r.status}:${field('session')}:${field('active')}`, '3:s-3:true');

// --- stop --stale --dead, --run, --dry-run and stoppedBy (T3) ---
// Each row in its own repository; a run's owner beat is aged after its start.
let t3n = 0;
let T3R = '';
const t3Repo = () => {
  t3n++;
  T3R = `${S.TMP}/t3-${t3n}`;
  gitRepo(T3R);
};
const t3 = (args) => call(T3R, args);
const t3Spec = (sid) => `docs/dagents/specs/2026-12-04-${sid}-design.md`;
const t3Start = async (...sids) => {
  for (const sid of sids) {
    beat(sid);
    await t3(['--session', sid, 'start', '--spec', t3Spec(sid), '--isolation', 'worktree']);
  }
};
const t3File = (sid) => runStateFile(T3R, sid);
const t3Id = (sid) => runStateId(T3R, sid);
const t3Active = (sid) => jf(t3File(sid), 'active');
const t3Unreadable = (sid) => write(`${S.HOME}/.claude/dagents/sessions/cockpit/${sid}`, 'abc\n');
const t3Sums = () => {
  const dir = `${T3R}/.dagents/sdd/auto-run`;
  return fs.readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.')).sort().map((n) => read(`${dir}/${n}`)).join('\0');
};
const has = (text, want) => grepC(text, (l) => l === want);

// (a) --dead stops the dead owner's run alone; gone runs stay, each said
t3Repo();
await t3Start('t3a-dead', 't3a-gone', 't3a-unread');
beat('t3a-dead', 1800);
beat('t3a-gone', 181);
t3Unreadable('t3a-unread');
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--dead']);
check('stop --stale --dead (a): stops the run whose owner is dead',
  `${r.status}|${has(r.stdout, `auto-run: stopped ${t3Id('t3a-dead')} (${t3Spec('t3a-dead')}) — owner session t3a-dead is gone (beat 30m old)`)}|${t3Active('t3a-dead')}`, '0|1|false');
check('stop --stale --dead (a): a gone, not dead owner\'s runs stay active, each said',
  `${has(r.stdout, `auto-run: gone, not dead: ${t3Id('t3a-gone')} (${t3Spec('t3a-gone')}) — owner session t3a-gone, beat 3m old`)}|${has(r.stdout, `auto-run: gone, not dead: ${t3Id('t3a-unread')} (${t3Spec('t3a-unread')}) — owner session t3a-unread, beat unreadable`)}|${t3Active('t3a-gone')}|${t3Active('t3a-unread')}`,
  '1|1|true|true');
t3Repo();
await t3Start('t3a-only');
beat('t3a-only', 181);
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--dead']);
check('stop --stale --dead (a): only a gone owner exits 3', `${r.status}|${trim(r.stderr)}|${t3Active('t3a-only')}`, '3|auto-run: no auto run has a gone owner|true');
r = await t3(['--session', 't3-caller', 'stop', '--stale']);
check('stop --stale (a): the plain stop takes the gone owner\'s run',
  `${r.status}|${has(r.stdout, `auto-run: stopped ${t3Id('t3a-only')} (${t3Spec('t3a-only')}) — owner session t3a-only is gone (beat 3m old)`)}|${t3Active('t3a-only')}`, '0|1|false');

// (b) the caller's own run is never stopped, its owner dead or not
t3Repo();
await t3Start('t3b-own');
beat('t3b-own', 100000);
const st1 = (await t3(['--session', 't3b-own', 'stop', '--stale'])).status;
const st2 = (await t3(['--session', 't3b-own', 'stop', '--stale', '--dead'])).status;
r = await t3(['--session', 't3b-own', 'stop', '--stale', '--run', t3Id('t3b-own')]);
check('stop --stale (b): the caller\'s own run stays active', `${st1}|${st2}|${r.status}|${trim(r.stdout)}|${t3Active('t3b-own')}`, '3|3|3||true');

// (c) --run takes only the runs it names
t3Repo();
await t3Start('t3c-a', 't3c-b', 't3c-u');
// Run IDs can share a prefix; exercise that case instead of depending on RNG.
for (const [sid, id] of [['t3c-a', '100-1-12'], ['t3c-b', '100-1-1']]) {
  const file = t3File(sid);
  edit(file, (v) => { v.runId = id; });
  fs.renameSync(file, `${T3R}/.dagents/sdd/auto-run/${id}.json`);
}
beat('t3c-a', 1800);
beat('t3c-b', 1800);
t3Unreadable('t3c-u');
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--run', t3Id('t3c-a')]);
check('stop --stale --run (c): stops the named run and says nothing of another',
  `${r.status}|${t3Active('t3c-a')}|${t3Active('t3c-b')}|${grepC(r.stdout, (l) => l.split(/\s+/).includes(t3Id('t3c-b')))}|${grepC(r.stdout, /t3c-b/)}`, '0|false|true|0|0');
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--run', t3Id('t3c-u')]);
check('stop --stale --run (c): a named run whose beat is unreadable stays, said',
  `${r.status}|${t3Active('t3c-u')}|${trim(r.stdout)}`, `3|true|auto-run: gone, not dead: ${t3Id('t3c-u')} (${t3Spec('t3c-u')}) — owner session t3c-u, beat unreadable`);

// (d) --dry-run says what it would do and changes nothing
t3Repo();
await t3Start('t3d-dead', 't3d-gone', 't3d-unread');
beat('t3d-dead', 1800);
beat('t3d-gone', 181);
t3Unreadable('t3d-unread');
const sums = t3Sums();
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--dead', '--dry-run']);
check('stop --stale --dead --dry-run (d): would stop the dead owner\'s run, says the gone ones',
  `${r.status}|${has(r.stdout, `auto-run: would stop ${t3Id('t3d-dead')} (${t3Spec('t3d-dead')}) — owner session t3d-dead is gone (beat 30m old)`)}|${grepC(r.stdout, /^auto-run: gone, not dead: /)}|${grepC(r.stdout, /^auto-run: stopped /)}`, '0|1|2|0');
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--dry-run']);
check('stop --stale --dry-run (d): would stop every gone owner\'s run',
  `${r.status}|${has(r.stdout, `auto-run: would stop ${t3Id('t3d-gone')} (${t3Spec('t3d-gone')}) — owner session t3d-gone is gone (beat 3m old)`)}|${grepC(r.stdout, /^auto-run: would stop /)}`, '0|1|3');
check('stop --stale --dry-run (d): every run file is byte-identical', t3Sums(), sums);

// (e) the stopper is recorded, and resume clears it
t3Repo();
await t3Start('t3e-own');
beat('t3e-own', 1800);
r = await t3(['--session', 's-abcdef12xyz', 'stop', '--stale']);
const ef = t3File('t3e-own');
const reason = 'owner session t3e-own is gone (beat 30m old; stopped by session s-abcdef)';
check('stop --stale (e): the reason and stoppedBy name the stopping session', `${r.status}|${json(ef)?.stopped}|${json(ef)?.stoppedBy}`, `0|${reason}|s-abcdef12xyz`);
beat('t3e-new');
r = await t3(['--session', 't3e-new', 'resume', '--run', t3Id('t3e-own')]);
check('stop --stale (e): resume clears stoppedBy', `${r.status}|${json(ef)?.active}|${Object.hasOwn(json(ef) ?? {}, 'stoppedBy')}`, '0|true|false');

// (f) no beat, no transcript: an orphan run file a day old is dead
t3Repo();
await t3Start('t3f-old', 't3f-new');
for (const sid of ['t3f-old', 't3f-new']) fs.rmSync(`${S.HOME}/.claude/dagents/sessions/cockpit/${sid}`, { force: true });
touch(t3File('t3f-old'), now() - 25 * 3600);
touch(t3File('t3f-new'), now() - 300);
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--dead']);
check('stop --stale --dead (f): a 25 h orphan run file stops, a 5 min one stays',
  `${r.status}|${t3Active('t3f-old')}|${t3Active('t3f-new')}|${grepC(r.stdout, /is gone \(orphan run file\)/)}`, '0|false|true|1');

// (g) a --run ID that names no run says so, apart from a run with no gone owner
t3Repo();
await t3Start('t3g-live');
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--run', 'no-such-run']);
check('stop --stale --run (g): an id that names no run is said',
  `${r.status}|${has(r.stderr, 'auto-run: no auto run no-such-run here')}|${t3Active('t3g-live')}`, '3|1|true');
r = await t3(['--session', 't3-caller', 'stop', '--stale', '--run', t3Id('t3g-live')]);
check('stop --stale --run (g): a named run with a live owner says only the plain line', `${r.status}|${trim(r.stderr)}`, '3|auto-run: no auto run has a gone owner');

// (h) with no calling session the reason names no stopper and stoppedBy stays unset
t3Repo();
await t3Start('t3h-own');
beat('t3h-own', 1800);
r = await t3(['stop', '--stale']);
const hf = json(t3File('t3h-own'));
check('stop --stale (h): no calling session, no stopper in the reason or stoppedBy',
  `${r.status}|${hf.stopped}|${Object.hasOwn(hf, 'stoppedBy')}`, '0|owner session t3h-own is gone (beat 30m old)|false');

// --- every suite that runs the run-control scripts names its own session ---
// A subagent's shell carries the controller's CLAUDE_CODE_SESSION_ID, so a
// suite run there that leaves it set binds to the live auto run. A line runs a
// script when the path follows bash, "$, $ or starts a command; a line that
// only names it in quoted text, as a grep needle does, is not a match. The
// scan reads the shell suites, so it stays a shell function.
const SCAN = `names='(context-size|auto-run|task-brief|review-package|repo-audit)([^[:alnum:]-]|$)'
runs='(bash[[:space:]]+|"\\$|\\$)[^[:space:]'"'"'\`]*scripts/'"$names"'|(^|[;&|(])[[:space:]]*"?(\\./)?scripts/'"$names"
sources='(^|[[:space:];&(])(\\.|source)[[:space:]]+[^[:space:]]*scripts/lib/(auto-run|context)\\.sh'
is_run() { grep -Eq "$runs|$sources" <<<"$1" && echo run || echo no; }
named() {
  grep -Eq "^[[:space:]]*(export[[:space:]](.*[[:space:]])?$2=|unset[[:space:]](.*[[:space:]])?$2([;[:space:]]|\\$))" "$1"
}
`;
const isRun = (text) => trim(sh(`${SCAN}is_run "$1"`, [text]).stdout);
check('scan: bash and a path variable is a run', isRun('out=$(bash "$P/scripts/task-brief" docs/plan.md 1)'), 'run');
check('scan: a path kept in a variable is a run', isRun('AR="$HERE/../../plugins/dagents/scripts/auto-run"'), 'run');
check('scan: a command that starts with the path is a run', isRun('(cd "$REPO" && scripts/context-size --final)'), 'run');
check('scan: sourcing context.sh is a run', isRun('. "$HERE/../../plugins/dagents/scripts/lib/context.sh"'), 'run');
check('scan: a grep needle is not a run', isRun('names "x" "$F" \'`scripts/auto-run switch` and end the turn\''), 'no');
check('scan: another script of a similar name is not a run', isRun('bash "$P/scripts/auto-run-probe"'), 'no');
const named = (text) => {
  write(`${S.TMP}/named.sh`, text);
  return trim(sh(`${SCAN}named "$1" AR_SESSION && echo named || echo unnamed`, [`${S.TMP}/named.sh`]).stdout);
};
check('scan: a bare export leaves the inherited value', named('export AR_SESSION\n'), 'unnamed');
check('scan: an export that assigns names the variable', named('export X=1 AR_SESSION=t\n'), 'named');
check('scan: an unset names the variable', named('unset X AR_SESSION\n'), 'named');
const scan = sh(`${SCAN}found="" unnamed=""
for suite in "$1"/*.sh; do
  lines=$(grep -E "$runs|$sources" "$suite") || continue
  found="$found $(basename "$suite")"
  named "$suite" AR_SESSION && named "$suite" CLAUDE_CODE_SESSION_ID && continue
  # Or every such line passes both on its command line.
  [ -n "$(grep -v 'AR_SESSION=' <<<"$lines"; grep -v 'CLAUDE_CODE_SESSION_ID=' <<<"$lines")" ] || continue
  unnamed="$unnamed $(basename "$suite")"
done
printf '%s\\n%s\\n' "$found " "\${unnamed# }"`, [HERE]).stdout.split('\n');
// This suite is Node now: the scan is shown to find a shell suite that
// stays, auto-run-worktree-setting-qa.acceptance.test.sh.
check('scan: this suite is found', scan[0].includes(' auto-run-worktree-setting-qa.acceptance.test.sh ') ? 'found' : 'missed', 'found');
check('every suite that runs the run-control scripts sets or unsets both session variables', scan[1], '');

// --- keyed handoffs: the clear reads the run's own, a held claim
// stops the run ---
const SA = 'abcdef01-0000-4000-8000-000000000001';
const OTHER = 'fedcba98-0000-4000-8000-000000000002';
const khandoff = (file, sid, p) => write(file,
  `# Handoff\n\n## Next session\n\n**Status:** s\n**Next:** n\n\nLaunch in \`/work\`:\n\n\`\`\`\nclaude --model opus --effort high\n\`\`\`\n\nPaste as the first prompt:\n\n\`\`\`\n${p}\n\`\`\`\n<!-- next-step: kind=adhoc key=${file.replace(/^.*\//, '').replace(/\.md$/, '')} session=${sid} done=0 closed=0 subject=- at=${now()} -->\n`);
S.REPO = `${S.TMP}/keyed`;
git('init', '-q', '-b', 'main', S.REPO);
write(`${S.REPO}/.gitignore`, '.dagents/\n');
write(`${S.REPO}/docs/k.md`, '# K\n\n### Task 1: One\n');
git('-C', S.REPO, 'add', '-A');
git('-C', S.REPO, 'commit', '-qm', 'init');
S.STATE_REPO = S.REPO;
const startSA = () => ar(['--session', SA, 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
const handoffs = `${S.REPO}/.dagents/handoff`;
// clear_reads_keyed_plan_handoff
await startSA();
await ar(['--session', SA, 'attach', '--plan', 'docs/k.md']);
const target = trim((await call(S.REPO, ['--target', 'docs/k.md'], {}, 'next-step')).stdout);
khandoff(target, SA, 'Resume docs/k.md (KEYED-PLAN-PROMPT).');
khandoff(`${handoffs}/adhoc-abcdef01.md`, SA, 'NEWER-ADHOC-PROMPT');
touch(target, now() - 3600);
r = await ar(['--session', SA, 'clear', '--phase']);
check('with a plan, clear reads the next-step --target file', `${r.status}:${field('resumePrompt')}`, '0:Resume docs/k.md (KEYED-PLAN-PROMPT).');
// clear_without_plan_reads_owner_handoff
await startSA();
fs.rmSync(target, { force: true });
touch(`${handoffs}/adhoc-abcdef01.md`, now() - 3600);
khandoff(`${handoffs}/adhoc-fedcba98.md`, OTHER, 'OTHER-SESSION-PROMPT');
r = await ar(['--session', SA, 'clear', '--phase']);
check('without a plan, clear reads the handoff whose marker names the owner', `${r.status}:${field('resumePrompt')}`, '0:NEWER-ADHOC-PROMPT');
fs.rmSync(`${handoffs}/adhoc-abcdef01.md`, { force: true });
await startSA();
r = await ar(['--session', SA, 'clear', '--phase']);
check('another session\'s handoff is never read', `${r.status}:${field('pending')}`, '1:null');
// held_claim_stops_run
beat(OTHER);
write(`${handoffs}/claims/adhoc-fedcba98`, `session=${OTHER}\nat=${now()}\n`);
await startSA();
r = script('handoff', ['claim', `${handoffs}/adhoc-fedcba98.md`], { cwd: S.REPO, extra: { CLAUDE_CODE_SESSION_ID: SA, AR_SESSION: SA } });
check('handoff claim of a live-held key exits 3', r.status, '3');
check('and stops the run with the key and holder', `${field('active')}:${field('stopped')}`, 'false:handoff adhoc-fedcba98 is held by fedcba98');
write(`${handoffs}/claims/adhoc-abcdef01`, `session=${OTHER}\nat=${now()}\n`);
await startSA();
r = await call(S.REPO, ['--adhoc', '--phase', 'build', '--next', 'x'], { CLAUDE_CODE_SESSION_ID: SA, AR_SESSION: SA }, 'next-step');
check('next-step on a live-held key exits 7', r.status, '7');
check('and stops the run with the key and holder', `${field('active')}:${field('stopped')}`, 'false:handoff adhoc-abcdef01 is held by fedcba98');

// --- resume: each case in its own repository on branch b, based on main ---
// The plugin root as the shell spells it.
const PROOT_SH = trim(sh('cd "$1" && pwd', [PROOT]).stdout);
const PVERSION = json(`${PROOT}/.claude-plugin/plugin.json`).version;
// rs_repo DIR; a second call on one directory fails as the shell's did.
const rsRepo = (dir) => {
  gitTry('init', '-q', '-b', 'main', dir);
  gitTry('-C', dir, 'commit', '-q', '--allow-empty', '-m', 'init');
  gitTry('-C', dir, 'switch', '-q', '-c', 'b');
  fs.mkdirSync(`${dir}/.dagents/sdd`, { recursive: true });
};
// rs_state DIR FN: a run of session s1, changed by FN, in DIR's run file.
const rsState = (dir, fn = (v) => v) => {
  const v = {
    active: true, session: 's1', rebind: true, stopped: null, startedAt: '2026-01-01T00:00:00Z', spec: SPEC, plan: 'docs/p.md', register: 'docs/r.md',
    base: 'main', phase: 'execute', pending: 'clear', resumePrompt: 'p', launch: { at: 1 }, failures: 1, compactions: 7, resumes: 2,
    decisions: [], rulings: [], setupDue: false, stalls: 3, stalledAt: '2026-01-01T00:00:00Z', apiErrors: 4,
    isolation: 'in-place', branch: 'b', branchBase: null, carried: null,
  };
  write(runStateFile(dir), `${JSON.stringify(fn(v) ?? v, null, 2)}\n`);
};
const rs = (d, args) => {
  beat(args[1]);
  return call(d, args);
};
// rs_resume DIR [ARGS…]: resume from s2 with a live beat.
const rsResume = (d, ...args) => {
  beat('s2');
  return call(d, ['--session', 's2', 'resume', ...args]);
};
const said = (res) => (res.stderr ? 'said' : 'silent');

// --- resume_reactivates ---
let D = `${S.TMP}/rs1`;
rsRepo(D);
rsState(D);
await rs(D, ['--session', 's1', 'stop', '--reason', 'x']);
r = await rsResume(D);
check('resume_reactivates: exit 0', r.status, '0');
check('resume_reactivates: prints the status line', grepC(r.stdout, /^auto run: execute — /), '1');
let st = json(runStateFile(D));
check('resume_reactivates: the run is kept and bound to s2', pick(st, ['active', 'session', 'phase', 'base', 'plan', 'register', 'isolation', 'compactions', 'branch']),
  '[true,"s2","execute","main","docs/p.md","docs/r.md","in-place",7,"b"]');
check('resume_reactivates: the cap counters reset',
  pick(st, ['stalls', 'resumes', 'failures', 'apiErrors', 'stalledAt', 'pending', 'resumePrompt', 'launch', 'rebind', 'stopped']),
  '[0,0,0,0,null,null,null,null,false,null]');
const sh0 = st.stopHistory?.[0] ?? {};
check('resume_reactivates: the stop moves to stopHistory',
  JSON.stringify([(st.stopHistory ?? []).length, sh0.reason ?? null, jqType(sh0.at), jqType(sh0.resumedAt)]), '[1,"x","string","string"]');
check('resume_reactivates: the calling plugin\'s version and root', `${st.version} ${st.root}`, `${PVERSION} ${PROOT_SH}`);

// --- resume_refusals ---
D = `${S.TMP}/rs2`;
rsRepo(D);
rsState(D);
r = await rsResume(D);
check('resume_refusals: an active run: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
rsState(D, (v) => ({ ...v, active: false }));
r = await rsResume(D);
check('resume_refusals: a finished run: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
rsState(D);
git('-C', D, 'switch', '-q', 'main');
await rs(D, ['--session', 's1', 'task-complete']);
check('resume_refusals: a task completed on the base records a guard stop', jf(runStateFile(D), 'stoppedKind'), 'guard');
git('-C', D, 'switch', '-q', 'b');
r = await rsResume(D);
check('resume_refusals: a guard stop: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
rsState(D, (v) => ({ ...v, active: false, stopped: 'a task was completed on the run\'s base branch' }));
r = await rsResume(D);
check('resume_refusals: an older guard stop, by its reason: exit 4', `${r.status}:${said(r)}`, '4:said');
rsState(D, (v) => ({ ...v, active: false, stopped: 'x', branch: 'gone' }));
r = await rsResume(D);
check('resume_refusals: the run\'s branch is gone: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
rsState(D, (v) => ({ ...v, active: false, stopped: 'carried path c was committed', stoppedKind: 'carried' }));
r = await rsResume(D);
check('resume_refusals: a carried stop: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
const head = (dir) => git('-C', dir, 'rev-parse', 'HEAD').trim();
rsState(D, (v) => ({ ...v, active: false, stopped: 'x', phase: 'plan', carried: ['c.txt'] }));
edit(runStateFile(D), (v) => ({ ...v, branchBase: head(D) }));
write(`${D}/c.txt`, 'c\n');
git('-C', D, 'add', 'c.txt');
git('-C', D, 'commit', '-q', '-m', 'c');
r = await rsResume(D);
check('resume_refusals: a carried path committed since the stop: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
git('-C', D, 'rm', '-q', 'c.txt');
git('-C', D, 'commit', '-q', '-m', 'revert c');
r = await rsResume(D);
check('resume_refusals: a carried path committed then reverted: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
D = `${S.TMP}/rs4`;
rsRepo(D);
rsState(D, (v) => ({ ...v, active: false, stopped: 'x', phase: 'plan', carried: ['c.txt'] }));
edit(runStateFile(D), (v) => ({ ...v, branchBase: head(D) }));
git('-C', D, 'switch', '-q', '-c', 'side');
write(`${D}/s.txt`, 's\n');
git('-C', D, 'add', 's.txt');
git('-C', D, 'commit', '-q', '-m', 's');
git('-C', D, 'switch', '-q', 'b');
git('-C', D, 'merge', '-q', '--no-ff', '--no-commit', 'side');
write(`${D}/c.txt`, 'c\n');
git('-C', D, 'add', 'c.txt');
git('-C', D, 'commit', '-q', '-m', 'merge');
r = await rsResume(D);
check('resume_refusals: a carried path changed only in a merge commit: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
D = `${S.TMP}/rs3`;
rsRepo(D);
git('-C', D, 'switch', '-q', 'main');
git('-C', D, 'worktree', 'add', '-q', `${S.TMP}/rs3-wt`, '-b', 'w');
rsState(D, (v) => ({ ...v, active: false, stopped: 'x', isolation: 'worktree', branch: null }));
git('-C', D, 'worktree', 'remove', '--force', `${S.TMP}/rs3-wt`);
r = await rsResume(D);
check('resume_refusals: a worktree run whose worktree is gone: exit 4 with the reason', `${r.status}:${said(r)}`, '4:said');
check('resume_refusals: no live beat: exit 2', (await call(D, ['--session', 's9', 'resume'])).status, '2');

// --- resume_early_phase ---
D = `${S.TMP}/rs4`;
rsRepo(D);
gitTry('-C', D, 'switch', '-q', 'main');
rsState(D, (v) => ({ ...v, active: false, stopped: 'x', isolation: 'worktree', branch: null, phase: 'plan', plan: null }));
r = await rsResume(D);
check('resume_early_phase: a worktree run stopped in the plan phase resumes from the primary', r.status, '0');
D = `${S.TMP}/rs5`;
rsRepo(D);
rsState(D, (v) => ({ ...v, active: false, stopped: 'x', phase: 'spec', plan: null, branch: 'gone' }));
r = await rsResume(D);
check('resume_early_phase: an in-place run stopped in the spec phase resumes without its branch', r.status, '0');
D = `${S.TMP}/rs6`;
rsRepo(D);
git('-C', D, 'switch', '-q', 'main');
const W = `${S.TMP}/rs6-wt`;
git('-C', D, 'worktree', 'add', '-q', W, '-b', 'w');
write(`${W}/docs/wplan.md`, '# W\n');
rsState(D, (v) => ({ ...v, active: false, stopped: 'x', isolation: 'worktree', branch: null, plan: 'docs/wplan.md' }));
// Its home is the primary until Setup records a workspace, so W names it by id.
r = await rsResume(W, '--run', 'legacy');
check('resume_early_phase: a worktree run stopped before its ledger exists resumes from its worktree', `${r.status}:${jf(runStateFile(D), 'active')}`, '0:true');

// --- one plugin version per run: copies of this plugin at other roots ---
// A copy at another root runs as that root's wrapper, so these calls spawn it.
const vcopy = (dir, version) => {
  fs.mkdirSync(`${dir}/.claude-plugin`, { recursive: true });
  for (const sub of ['scripts', 'reference', 'agents', 'criteria', 'config']) fs.cpSync(`${PROOT}/${sub}`, `${dir}/${sub}`, { recursive: true });
  write(`${dir}/.claude-plugin/plugin.json`, `${JSON.stringify({ ...json(`${PROOT}/.claude-plugin/plugin.json`), version }, null, 2)}\n`);
};
vcopy(`${S.TMP}/R2`, '5.2.0');
vcopy(`${S.TMP}/R3`, '5.1.1');
const R2 = trim(sh('cd "$1" && pwd', [`${S.TMP}/R2`]).stdout);
const R3 = trim(sh('cd "$1" && pwd', [`${S.TMP}/R3`]).stdout);
write(`${S.TMP}/gate-stub`, '#!/usr/bin/env bash\necho "codex-gate usable=false reason=off review=false lane=false resets_at=- source=cache"\n');
// vrepo DIR [FN]: a repository on branch b with a two-task plan and a run of s1 recorded at 5.1.1 in R1.
const vrepo = (dir, fn = (v) => v) => {
  rsRepo(dir);
  write(`${dir}/docs/p.md`, `# V\n\n**Goal:** v.\n\n**Execution:** subagent — \`claude --model sonnet --effort high\` — v\n\n## Global Constraints\n\n- None.\n\n## Contracts\n\n- None.\n${[1, 2].map((t) => `\n### Task ${t}: t${t}\n\n**Implementer:** dagents:impl-sonnet-low\n**Evaluation:** files 0 - spec 0 - coupling 0 - risk 0 = 0\n\nBody.\n`).join('')}`);
  git('-C', dir, 'add', 'docs/p.md');
  git('-C', dir, 'commit', '-q', '-m', 'plan');
  rsState(dir, (v) => fn({ ...v, pending: null, launch: null, stalls: 0, version: '5.1.1', root: 'R1' }));
};
// vcall DIR ROOT SCRIPT ARGS…: its stdout, stderr and the count of warnings.
const vcall = (d, root, name, args) => {
  beat('s1');
  const res = script(name, args, { cwd: d, root, extra: { CLAUDE_CODE_SESSION_ID: 's1', DAGENTS_CODEX_SESSION_DIR: `${S.TMP}/sessions`, TASK_STEP_CODEX_GATE: `${S.TMP}/gate-stub` } });
  return { ...res, warned: grepC(res.stderr, /^auto run: plugin version mismatch/) };
};
const WARN = `auto run: plugin version mismatch — run 5.1.1 at R1, this call 5.2.0 at ${R2}`;

// --- version_mismatch_warns_once ---
D = `${S.TMP}/v1`;
vrepo(D);
let vc = vcall(D, R2, 'task-step', ['start', 'docs/p.md', '1']);
check('version_mismatch_warns_once: task-step start warns once', vc.warned, '1');
check('version_mismatch_warns_once: task-step start opened the task', exists(`${D}/.dagents/sdd/p/progress.md`) ? grepC(read(`${D}/.dagents/sdd/p/progress.md`), /^Task 1: /) : '', '1');
check('version_mismatch_warns_once: the warning names both versions and roots', lines(vc.stderr).filter((l) => l.startsWith('auto run: plugin')).join('\n'), WARN);
const mm = () => json(runStateFile(D)).mismatch ?? {};
check('version_mismatch_warns_once: the first mismatch is recorded',
  JSON.stringify([mm().run ?? null, mm().root ?? null, mm().call ?? null, mm().callRoot ?? null, jqType(mm().at)]), `["5.1.1","R1","5.2.0","${R2}","string"]`);
const firstMismatch = mm().at;
vc = vcall(D, R2, 'auto-run', ['status']);
check('version_mismatch_warns_once: a direct auto-run call warns once', vc.warned, '1');
check('version_mismatch_warns_once: a later call keeps the first record', mm().at, firstMismatch);
vc = vcall(D, R2, 'task-brief', ['docs/p.md', '2']);
check('version_mismatch_warns_once: task-brief for task 2 warns once', vc.warned, '1');
vc = vcall(D, R2, 'auto-run', ['stop', '--reason', 'x']);
check('version_mismatch_warns_once: stop does not check', vc.warned, '0');

// --- same_version_other_root_silent ---
D = `${S.TMP}/v2`;
vrepo(D);
vc = vcall(D, R3, 'task-step', ['start', 'docs/p.md', '1']);
check('same_version_other_root_silent: task-step start prints nothing', vc.warned, '0');
vc = vcall(D, R3, 'auto-run', ['status']);
check('same_version_other_root_silent: auto-run status prints nothing', vc.warned, '0');
check('same_version_other_root_silent: no mismatch recorded', Object.hasOwn(json(runStateFile(D)), 'mismatch'), 'false');

// --- legacy_run_skips ---
D = `${S.TMP}/v3`;
vrepo(D, (v) => {
  delete v.version;
  delete v.root;
  return v;
});
vc = vcall(D, R2, 'auto-run', ['status']);
check('legacy_run_skips: a run with no version prints nothing', vc.warned, '0');
check('legacy_run_skips: and records nothing', Object.hasOwn(json(runStateFile(D)), 'mismatch'), 'false');

// --- api_error_counts_apart ---
D = `${S.TMP}/ae1`;
rsRepo(D);
rsState(D, (v) => ({ ...v, pending: null, stalls: 1, apiErrors: 0 }));
for (let i = 0; i < 9; i++) await rs(D, ['--session', 's1', 'api-error']);
check('api_error_counts_apart: nine API errors count 9, apart from stalls, and the run goes on', pick(json(runStateFile(D)), ['apiErrors', 'stalls', 'active']), '[9,1,true]');
r = await rs(D, ['--session', 's1', 'api-error']);
check('api_error_counts_apart: the tenth exits 5 and stops the run', `${r.status}:${pick(json(runStateFile(D)), ['active', 'stopped'])}`, '5:[false,"10 API errors in a row"]');
rsState(D, (v) => ({ ...v, pending: null, apiErrors: 4 }));
r = await rs(D, ['--session', 's1', 'api-error', '--clear']);
check('api_error_counts_apart: --clear resets the count', `${r.status}:${jf(runStateFile(D), 'apiErrors')}`, '0:0');
rsState(D, (v) => ({ ...v, pending: null, apiErrors: 4 }));
await rs(D, ['--session', 's1', 'task-complete']);
check('api_error_counts_apart: task-complete resets the count', jf(runStateFile(D), 'apiErrors'), '0');

// --- counters_after_events ---
D = `${S.TMP}/ct1`;
rsRepo(D);
rsState(D, (v) => {
  delete v.totals;
  return { ...v, pending: null, compactions: 0, stalls: 0, apiErrors: 0 };
});
await rs(D, ['--session', 's1', 'compacted', '--seconds', '120']);
await rs(D, ['--session', 's1', 'stalled']);
await rs(D, ['--session', 's1', 'api-error']);
for (const t of ['holds', 'reconcilePrompts', 'panelFailures']) await rs(D, ['--session', 's1', 'total', t]);
await rs(D, ['--session', 's1', 'task-complete']);
await rs(D, ['--session', 's1', 'stop', '--reason', 'x']);
r = await rsResume(D);
check('counters_after_events: resumed', r.status, '0');
r = await rs(D, ['--session', 's2', 'counters']);
check('counters_after_events: task-complete and resume keep the totals', `${r.status}:${trim(both(r))}`,
  '0:compactions: 1 (120 s)\nresumes: 0\nholds: 1\nstalls: 1\nAPI errors: 1\nreconcile prompts: 1\npanel failures: 1');
edit(runStateFile(D), (v) => ({ ...v, mismatch: { run: '5.1.1', root: 'R1', call: '5.2.0', callRoot: 'R2', at: '2026-01-01T00:00:00Z' } }));
check('counters_after_events: a recorded mismatch adds the version line', lines(both(await rs(D, ['--session', 's2', 'counters']))).slice(7).join('\n'), 'version mismatch: 5.1.1 at R1 vs 5.2.0 at R2');
r = await rs(D, ['--session', 's9', 'counters']);
check('counters_after_events: counters from a session that owns no run exits 3', `${r.status}|${trim(r.stderr)}`, '3|auto-run: no auto run in this checkout');
await rs(D, ['--session', 's2', 'stop', '--reason', 'y']);
await rs(D, ['--session', 's2', 'total', 'holds']);
check('counters_after_events: total leaves a stopped run as it is', String(json(runStateFile(D)).totals?.holds ?? 'null'), '1');
check('counters_after_events: an unknown total is a usage error', (await rs(D, ['--session', 's2', 'total', 'bogus'])).status, '2');

await teardown();
