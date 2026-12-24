// The budget part of the auto-run checks: stop, the switch and finishing's
// clear; then the
// cd-prefix --dir checks and those of the retired node-port-auto-run suite,
// which ran after every part of the shell suite and run once, here.
import fs from 'node:fs';
import {
  AR, FLOCK, PROOT, S, SPEC, ar, arBackground, background, beat, both, call, check, edit, field, git, gitRepo, grepC, json, line, lines,
  partFixtures, read, rid, runStateFile, setup, sh, skip, sleep, stateFile, teardown, trim, useHome, waitFor, write,
} from './auto-run-parts.mjs';

setup();
partFixtures('side', 'stored', 'session');
const quiet = async (p) => (await p).status;
const startS1 = () => ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
let r;

// --- stop ---
await startS1();
await ar(['--session', 's-1', 'stop', '--reason', 'owner asked']);
check('stop: inactive with the reason', `${field('active')}:${field('stopped')}`, 'false:owner asked');
check('stop: no run is bound any more', await quiet(ar(['--session', 's-1', 'status'])), '3');
check('a stopped run never blocks a start', await quiet(ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md'])), '0');
await ar(['--session', 's-1', 'stop']);
check('stop without a reason: finished', field('stopped'), 'null');

await startS1();
check('verdict is no subcommand', await quiet(ar(['--session', 's-1', 'verdict', '--tokens', '1', '--budget', '1', '--window', '1'])), '2');

// --- a rebind leaves a resume pending until the cockpit confirms it ---
await ar(['--session', 's-1', 'clear', '--phase']);
await ar(['--session', 's-1', 'rebind', '--to', 's-1', '--run', rid('s-1')]);
check('rebind: a resume is pending', field('pending'), 'resume');
await ar(['--session', 's-1', 'resumed']);

// --- concurrent updates ---
if (FLOCK) {
  await ar(['--session', 's-1', 'stop']);
  await startS1();
  await Promise.all(Array.from({ length: 12 }, (_, i) => arBackground(['--session', 's-1', 'ruling', 'add', `r${i + 1}`])));
  check('concurrent updates all land', grepC((await ar(['--session', 's-1', 'ruling', 'list'])).stdout, /./), '12');
}

// --- resumed ends the failure count ---
await ar(['--session', 's-1', 'clear', '--phase']);
await ar(['--session', 's-1', 'rebind', '--to', 's-1', '--run', rid('s-1')]);
await ar(['--session', 's-1', 'failure', '--reason', 'model refused']);
check('a failure after a rebind is counted', field('failures'), '1');
await ar(['--session', 's-1', 'resumed']);
check('resumed resets the failures', `${field('failures')}:${field('pending')}`, '0:null');

// --- the switch (reference/auto-run.md §The switch) ---
const stored = `${S.REPO}/.dagents/handoff/stored.md`;
const launch = () => {
  const l = json(stateFile())?.launch ?? {};
  return `${l.model ?? 'null'} ${l.effort ?? 'null'}`;
};
await ar(['--session', 's-1', 'stop']);
await startS1();
r = await ar(['--session', 's-1', 'switch']);
check('switch without a plan: exit 4, nothing pending', `${r.status}:${field('pending')}`, '4:null');
await ar(['--session', 's-1', 'attach', '--plan', 'docs/other.md']);
r = await ar(['--session', 's-1', 'switch']);
check('switch: a first prompt naming another plan: exit 4', `${r.status}:${field('pending')}`, '4:null');
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
await ar(['--session', 's-1', 'phase', 'plan']);
let kept = read(stored);
write(stored, lines(kept).map((l) => l.replace('Execute docs/plan.md', 'Execute docs/myplan.md')).join('\n') + '\n');
r = await ar(['--session', 's-1', 'switch']);
check('switch: a first prompt naming myplan.md is another plan', `${r.status}:${field('pending')}:${field('phase')}`, '4:null:plan');
write(stored, kept);
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
await ar(['--session', 's-1', 'phase', 'plan']);
r = await ar(['--session', 's-1', 'switch']);
check('switch: exit 0, switch pending', `${r.status}:${field('pending')}`, '0:switch');
check('switch: the phase moves to execute', field('phase'), 'execute');
check('switch: the first prompt', field('resumePrompt'), 'Execute docs/plan.md with dagents:subagent-driven-development.');
check('switch: the launch', launch(), 'sonnet high');
check('switch: not a self-resume, no rebind', `${field('resumes')}:${field('rebind')}`, '0:false');
check('pending prints switch', trim((await ar(['--session', 's-1', 'pending'])).stdout), 'switch');
r = await ar(['--session', 's-1', 'compacted', '--switch']);
check('compacted --switch: a usage error, nothing booked', `${r.status}:${field('compactions')}:${field('pending')}`, '2:0:switch');
const usage = both(await ar(['--session', 's-1', 'compacted', '--what']));
check('usage: compacted has no --switch', grepC(usage, /--switch/), '0');
check('usage: no switch-resume', grepC(usage, /switch-resume/), '0');
r = await ar(['--session', 's-1', 'clear', '--phase']);
check('the switch\'s clear: exit 0, clear pending', `${r.status}:${field('pending')}`, '0:clear');
check('the switch\'s clear: phase execute, setup due, no self-resume', `${field('phase')}:${field('setupDue')}:${field('resumes')}`, 'execute:true:0');
check('status after the switch\'s clear: execute and setup due', grepC((await ar(['--session', 's-1', 'status'])).stdout, /^auto run: execute .* — 0 resumes .* — setup due$/), '1');
await startS1();
check('compacted with another flag: exit 2', await quiet(ar(['--session', 's-1', 'compacted', '--what'])), '2');

// --- finishing in a clean session: phase finish first, then a phase clear ---
await startS1();
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
await ar(['--session', 's-1', 'phase', 'final']);
await ar(['--session', 's-1', 'phase', 'finish']);
// The prompt next-step writes for a clean final review (next-step-plan.test.mjs).
const finishPrompt = 'Resume `docs/plan.md` with dagents:resume-execution. Run dagents:finishing-a-development-branch.';
kept = read(stored);
write(stored, lines(kept).map((l) => (l === 'Execute docs/plan.md with dagents:subagent-driven-development.' ? finishPrompt : l)).join('\n') + '\n');
r = await ar(['--session', 's-1', 'clear', '--phase']);
check('finishing\'s clear: exit 0, phase finish, clear pending', `${r.status}:${field('phase')}:${field('pending')}`, '0:finish:clear');
check('finishing\'s clear: no self-resume', field('resumes'), '0');
check('finishing\'s clear: next-step\'s finishing prompt', field('resumePrompt'), finishPrompt);
write(stored, kept);
await startS1();

// --- a final-phase compaction records no exemption ---
await startS1();
await ar(['--session', 's-1', 'phase', 'final']);
await ar(['--session', 's-1', 'compacted']);
check('a final-phase compaction records no exemption', field('finalCompacted'), 'null');

// --- cd-prefix --dir (the Resume button's prompt) ---
{
  // gtop DIR: git's top level of DIR, the form cd-prefix prints.
  const gtop = (dir) => trim(sh('. "$1" && dr_native_path "$(git -C "$2" rev-parse --show-toplevel | tr -d \'\\r\')"', [`${PROOT}/scripts/lib/native-path.sh`, dir]).stdout);
  let out = '';
  let st = 0;
  let err = '';
  // cdp DIR ARGS…: auto-run from DIR.
  const cdp = async (dir, args) => {
    if (args[0] === '--session') beat(args[1]);
    const res = await call(dir, args);
    out = trim(res.stdout);
    st = res.status;
    err = trim(res.stderr);
  };
  const named = (p) => (err.includes(`${p} is not a checkout of`) ? 'named' : err);
  const cdrec = (sid) => write(`${S.HOME}/.claude/dagents/sessions/by-id/${sid}.json`, `${JSON.stringify({ cwd: `${S.TMP}/cd-start` }, null, 2)}\n`);
  // K3's fixtures: R a repository with linked worktrees W and Q outside the
  // starting directory, S2 a second repository, P a plain directory, L a
  // symlink to W, and G a directory shipped in a clone that poses as a git dir.
  const R = `${S.TMP}/cd-r`;
  const S2 = `${S.TMP}/cd-s`;
  const W = `${S.TMP}/cd-w`;
  const Q = `${S.TMP}/cd q'x`;
  const P = `${S.TMP}/cd-other`;
  const L = `${S.TMP}/a b && c`;
  const GS = `${S.TMP}/gsrc`;
  const GC = `${S.TMP}/gclone`;
  for (const repo of [R, S2]) gitRepo(repo);
  git('-C', R, 'worktree', 'add', '-q', '-b', 'cd-w', W);
  git('-C', R, 'worktree', 'add', '-q', '-b', 'cd-q', Q);
  const CDREC = `${S.HOME}/.claude/dagents/sessions/by-id/s-cd.json`;
  for (const dir of [`${S.TMP}/cd-start/sub`, `${W}/sub`, P]) fs.mkdirSync(dir, { recursive: true });
  git('init', '-q', '-b', 'main', GS);
  write(`${GS}/g/HEAD`, 'ref: refs/heads/main\n');
  write(`${GS}/g/commondir`, '../.git\n');
  write(`${GS}/g/config.worktree`, '[core]\n\tworktree = .\n');
  git('-C', GS, 'add', 'g');
  git('-C', GS, 'commit', '-qm', 'g');
  git('clone', '-q', GS, GC);
  git('-C', GC, 'config', 'extensions.worktreeConfig', 'true');
  cdrec('s-cd');
  const results = [];
  for (const dir of [W, `${S.TMP}/cd-start/sub`, Q]) {
    await cdp(R, ['--session', 's-cd', 'cd-prefix', '--dir', dir]);
    results.push(out, st);
  }
  fs.rmSync(CDREC, { force: true });
  await cdp(R, ['--session', 's-cd', 'cd-prefix', '--dir', W]);
  results.push(out, st);
  const qt = gtop(Q);
  check('cd-prefix: --dir outside the starting directory is named, inside it is not, a quote is escaped, no record names nothing',
    results.join('|'), `cd '${gtop(W)}' && |0||0|cd '${qt.replace(/\/[^/]*$/, '')}/cd q'\\''x' && |0||0`);
  check('cd-prefix: --dir with no directory is a usage error', (await call(`${S.TMP}/cd-start`, ['--session', 's-cd', 'cd-prefix', '--dir'])).status, '2');

  cdrec('s-cd');
  let got = '';
  for (const d of [P, S2, `${W}/sub`]) {
    await cdp(R, ['--session', 's-cd', 'cd-prefix', '--dir', d]);
    got += `[${out}|${st}|${named(d)}]`;
  }
  check('cd-prefix --dir: refusals', got, '[|4|named][|4|named][|4|named]');
  await cdp(R, ['--session', 's-cd', 'cd-prefix', '--dir', `${P}/e\x1b[2Jx`]);
  check('cd-prefix --dir: a refusal names the path with its control characters made spaces',
    `${out}|${st}|${named(`${P}/e [2Jx`)}|${grepC(err, /\x1b/)}`, '|4|named|0');
  // G's top is itself and its common dir the clone's, so only the git-dir test
  // can refuse it.
  const poses = trim(sh('{ [ "$(git -C "$1/g" rev-parse --show-toplevel | tr -d \'\\r\')" -ef "$1/g" ] && [ "$(git -C "$1/g" rev-parse --path-format=absolute --git-common-dir | tr -d \'\\r\')" -ef "$1/.git" ]; } 2>/dev/null && echo poses', [GC]).stdout);
  await cdp(GC, ['--session', 's-cd', 'cd-prefix', '--dir', `${GC}/g`]);
  check('cd-prefix --dir: a shipped git dir is refused by the git-dir test', `${poses}|${out}|${st}|${named(`${GC}/g`)}`, 'poses||4|named');
  let linked = false;
  try {
    fs.symlinkSync(W, L);
    linked = fs.lstatSync(L).isSymbolicLink();
  } catch {}
  if (linked) {
    await cdp(R, ['--session', 's-cd', 'cd-prefix', '--dir', L]);
    check('cd-prefix --dir: a symlink names the real top', `${out}|${st}`, `cd '${gtop(W)}' && |0`);
  } else {
    skip('cd-prefix --dir: a symlink names the real top', 'a symlink needs a symlink this system does not make');
  }
  await cdp(S.TMP, ['--session', 's-cd', 'cd-prefix', '--dir', W]);
  check('cd-prefix --dir: no repository', `${out}|${st}|${err}`, `|4|auto-run: no repository to check ${W} against`);
  fs.rmSync(CDREC, { force: true });
  // dagents finds a session's run only in the working directory's repository,
  // so each half runs where its run lives.
  const cdws = async (repo, sid) => {
    cdrec(sid);
    await cdp(repo, ['--session', sid, 'start', '--spec', SPEC]);
    edit(runStateFile(repo, sid), (v) => ({ ...v, workspace: W }));
  };
  await cdws(S2, 's-cds');
  await cdp(S2, ['--session', 's-cds', 'cd-prefix']);
  const [o1, s1, e1] = [out, st, named(W)];
  await cdws(R, 's-cdr');
  await cdp(R, ['--session', 's-cdr', 'cd-prefix']);
  check('cd-prefix: no --dir checks the working directory\'s repository', `${o1}|${s1}|${e1}|${out}|${st}`, `|4|named|cd '${gtop(W)}' && |0`);
}

// --- The Node checks of the retired node-port-auto-run suite, on their own HOME ---
{
  const NP = `${S.TMP}/np`;
  useHome(`${NP}/home`);
  let npEnv = {};
  const npBeat = (sid) => write(`${S.HOME}/.claude/dagents/sessions/cockpit/${sid.replace(/[^A-Za-z0-9]/g, '-')}`, `${npEnv.DAGENTS_NOW ?? Math.floor(Date.now() / 1000)}\n`);
  // One call: its stdout, stderr and exit.
  const npAr = (dir, args, extra = {}) => call(dir, args, { ...npEnv, ...extra });
  // A fixture step.
  const npStep = (dir, args) => npAr(dir, args);
  const npStart = async (dir, sid) => {
    npBeat(sid);
    await npStep(dir, ['--session', sid, 'start', '--spec', SPEC]);
  };
  const rsField = (file, key) => {
    const value = json(file)?.[key];
    return value === undefined || value === null ? '' : String(value);
  };
  const REPO = `${NP}/repo`;
  const OTHER = `${NP}/other`;
  const STOPPED = `${NP}/stopped`;
  gitRepo(REPO);
  await npStart(REPO, 's-1');
  check('fixture: s-1\'s run is active', rsField(runStateFile(REPO, 's-1'), 'active'), 'true');
  git('-C', REPO, 'worktree', 'add', '-q', '-b', 'side', `${NP}/side`);
  gitRepo(OTHER);
  await npStart(OTHER, 's-2');
  for (const sid of ['s-1', 's-2']) npBeat(sid);
  r = await npAr(REPO, ['--session', 's-1', 'status']);
  check('status, bound run: one line', grepC(r.stdout, /./), '1');
  r = await npAr(`${NP}/side`, ['--session', 's-1', 'status']);
  check('status, bound run from a linked worktree: answered', r.status, '0');
  r = await npAr(REPO, ['--session', 's-2', 'status']);
  check('status, run in another repository: not bound here', r.status, '3');

  // A reader that closes its end early is a pipe, so the wrapper runs.
  sh('cd "$1" && bash "$2" --session s-1 status 2> "$3" | :', [REPO, AR, `${NP}/epipe.err`]);
  check('status, a reader that closes early: nothing on stderr', trim(read(`${NP}/epipe.err`)), '');

  const RUN = runStateFile(REPO, 's-1');
  const orig = read(RUN);
  edit(RUN, (s) => ({ ...s, version: '0.0.1-test' }));
  await npAr(REPO, ['--session', 's-1', 'status'], { DAGENTS_NOW: '1700000000' });
  check('version mismatch: recorded', `${json(RUN)?.mismatch?.run} ${json(RUN)?.mismatch?.at}`, '0.0.1-test 2023-11-14T22:13:20Z');
  r = await npAr(REPO, ['--session', 's-1', 'status'], { AR_VERSION_CHECKED: '1' });
  check('version mismatch, already checked: no warning', trim(r.stderr), '');
  write(RUN, orig);

  // The read-only subcommands.
  gitRepo(STOPPED);
  await npStart(STOPPED, 's-3');
  await npStep(STOPPED, ['--session', 's-3', 'total', 'holds']);
  await npStep(STOPPED, ['--session', 's-3', 'stop', '--reason', 'a test stop']);
  check('fixture: s-3\'s run is stopped', rsField(runStateFile(STOPPED, 's-3'), 'active'), 'false');
  await npStep(REPO, ['--session', 's-1', 'review-skip', 'codex']);
  await npStep(REPO, ['--session', 's-1', 'review-skip', 'agy', '--until', '1000']);
  for (const sid of ['s-1', 's-2', 's-3']) npBeat(sid);
  check('bound run: codex is skipped, agy is not',
    `${(await npAr(REPO, ['--session', 's-1', 'review-skipped', 'codex'])).status}${(await npAr(REPO, ['--session', 's-1', 'review-skipped', 'agy'])).status}`, '01');
  check('stopped run: counters still read it', line((await npAr(STOPPED, ['--session', 's-3', 'counters'])).stdout, 3), 'holds: 1');
  edit(RUN, (s) => ({ ...s, version: '0.0.1-test' }));
  r = await npAr(REPO, ['--session', 's-1', 'counters'], { DAGENTS_NOW: '1700000000' });
  check('version mismatch: counters name the recorded one', grepC(r.stdout, /^version mismatch: 0\.0\.1-test at /), '1');
  write(RUN, orig);

  // The task, phase and budget subcommands.
  npEnv = { DAGENTS_NOW: '1700000000' };
  const D = `${NP}/d`;
  gitRepo(D);
  await npStart(D, 's-4');
  // setf FN: a fixture edit of D's run.
  const setf = (fn) => edit(runStateFile(D, 's-4'), (v) => ({ ...v, ...fn }));
  const npTranscript = (tokens) => {
    const tp = `${S.HOME}/.claude/projects/p/s-4.jsonl`;
    write(tp, `{"type":"assistant","isSidechain":false,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":${tokens}}}}\n`);
    write(`${S.HOME}/.claude/dagents/sessions/by-id/s-4.json`, `${JSON.stringify({ session_id: 's-4', transcript_path: tp }, null, 2)}\n`);
  };
  npTranscript(100000);
  const PLAN = 'docs/dagents/plans/2026-10-14-widget.md';
  write(`${D}/${SPEC}`, '# Widget\n');
  write(`${D}/${PLAN}`, `# Widget Plan\n\n**Spec:** \`${SPEC}\`\n**Execution:** inline — \`claude --model opus --effort high\` — small\n\n### Task 1: One\n\nBody.\n\n### Task 2: Two\n\nBody.\n\n### Task 3: Three\n\nBody.\n`);
  write(`${D}/.dagents/sdd/2026-10-14-widget/progress.md`, `# SDD ledger — plan: ${PLAN}\nTask 1: complete (commits abc1234..def5678, unreviewed) — done: one\nTask 2: complete (deferred by the auto run) — x\n`);
  npBeat('s-4');

  await npAr(D, ['--session', 's-4', 'phase', 'spec']);
  await npAr(D, ['--session', 's-4', 'phase', 'plan']);
  r = await npAr(D, ['--session', 's-4', 'phase', 'execute']);
  check('phase execute, no branch recorded: refused', r.status, '4');
  await npAr(D, ['--session', 's-4', 'ruling', 'add', 'a ruling\non two lines']);
  setf({ pending: 'resume', failures: 1 });
  await npAr(D, ['--session', 's-4', 'resumed']);
  await npAr(D, ['--session', 's-4', 'failure']);
  r = await npAr(D, ['--session', 's-4', 'failure', '--reason', 'the cockpit gave up']);
  check('failure, the cap stops the run: exit 5', r.status, '5');
  await npStart(D, 's-4');
  setf({ stalls: 2 });
  r = await npAr(D, ['--session', 's-4', 'stalled']);
  check('stalled, the third stops the run: exit 5', r.status, '5');
  await npStart(D, 's-4');
  await npStep(D, ['--session', 's-4', 'attach', '--plan', PLAN]);
  await call(D, [PLAN], { ...npEnv, CLAUDE_CODE_SESSION_ID: 's-4' }, 'next-step');
  await npAr(D, ['--session', 's-4', 'switch']);
  check('switch: pending switch', rsField(runStateFile(D, 's-4'), 'pending'), 'switch');
  setf({ pending: null, phase: 'final' });
  await npAr(D, ['--session', 's-4', 'compacted', '--seconds', '30']);
  const counted = () => {
    const v = json(runStateFile(D, 's-4'));
    return `${v.compactions}:${v.totals.compactionSeconds}:${v.phase}:${v.active}:${v.finalCompacted ?? 'none'}`;
  };
  check('compacted, in final: counted, no exemption recorded', counted(), '1:30:final:true:none');
  setf({ phase: 'execute' });
  await npAr(D, ['--session', 's-4', 'compacted']);
  r = await npAr(D, ['--session', 's-4', 'compacted']);
  check('compacted, the third without a task: no cap, exit 0', `${r.status}:${counted()}`, '0:3:30:execute:true:none');
  await npStart(D, 's-4');
  await npStep(D, ['--session', 's-4', 'attach', '--plan', PLAN]);
  write(`${D}/scratch.txt`, 'scratch\n');
  git('-C', D, 'switch', '-q', '-c', 'auto/w');
  setf({ isolation: 'in-place' });
  await npStep(D, ['--session', 's-4', 'setup-branch', 'auto/w']);
  await npAr(D, ['--session', 's-4', 'phase', 'execute']);
  setf({ resumes: 2, setupDue: true });
  r = await npAr(D, ['--session', 's-4', 'task-complete']);
  check('task-complete: close markers for tasks 1 and 2', grepC(read(`${D}/.dagents/sdd/usage-markers.tsv`), (l) => (l.split('\t')[1] ?? '').startsWith('close')), '2');
  check('task-complete: the budget line last', lines(r.stdout).map((l) => l.slice(0, 19)).join('\n'), 'budget (last task):');
  await npAr(D, ['--session', 's-4', 'phase', 'final']);
  git('-C', D, 'add', 'scratch.txt');
  git('-C', D, 'commit', '-q', '-m', 'scratch');
  await npAr(D, ['--session', 's-4', 'phase', 'finish']);
  setf({ phase: 'execute' });
  r = await npAr(D, ['--session', 's-4', 'task-complete']);
  check('task-complete, a carried path committed: exit 5', r.status, '5');
  await npStart(D, 's-4');

  // An attach during a ruling add paused under the run's lock: both run
  // beside the test, so both are the wrapper.
  const PAUSE = `${NP}/pause`;
  fs.mkdirSync(PAUSE, { recursive: true });
  const RUND = runStateFile(D, 's-4');
  const ruling = background(D, ['--session', 's-4', 'ruling', 'add', 'a paused ruling'], { ...npEnv, DAGENTS_PAUSE_AT: 'ar-update-locked', DAGENTS_PAUSE_DIR: PAUSE });
  const reached = await waitFor(`${PAUSE}/ar-update-locked.reached`, 150);
  check('concurrent: the Node ruling add reached the pause', reached ? 'yes' : '', 'yes');
  const attach = background(D, ['--session', 's-4', 'attach', '--plan', 'docs/dagents/plans/q.md'], npEnv);
  await sleep(1000);
  write(`${PAUSE}/ar-update-locked.go`, '');
  const [rr, ra] = await Promise.all([ruling, attach]);
  check('concurrent: ruling add exit', rr.status, '0');
  check('concurrent: attach exit', ra.status, '0');
  check('concurrent: the ruling is kept', json(RUND)?.rulings?.at(-1), 'a paused ruling');
  check('concurrent: the plan is kept', rsField(RUND, 'plan'), 'docs/dagents/plans/q.md');
}

await teardown();
