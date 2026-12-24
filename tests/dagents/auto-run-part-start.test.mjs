// An auto run is one state file in the primary checkout's self-ignoring sdd/
// directory, bound to one session: another session sees no run, a stale run
// gives way, and each command changes only what it names. The start part:
// start, binding, liveness, progress, decisions, clears, rebinds and locks.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  FLOCK, HAS_FLOCK, S, SPEC, Y2020, ar, arBackground, background, beat, both, call, check, edit, exists, field, git, gitRepo, grepC, hold, jf, json,
  lib, line, live, now, read, rid, runStateFile, setup, sh, side, skip, teardown, sleep, stamp, stateFile, storedHandoff, today, touch, trim, unbeat,
  values, waitFor, write,
} from './auto-run-parts.mjs';

setup();
const quiet = async (p) => (await p).status;

// --- start ---
let r = await ar(['start', '--spec', SPEC]);
check('start without a session: exit 2', r.status, '2');
check('start without a session: says why', grepC(both(r), /no session id/), '1');
r = await ar(['--session', 's-1', 'start', '--spec', SPEC]);
check('start: exit 0', r.status, '0');
const reg = `docs/dagents/registers/${today()}-widget-auto.md`;
check('start: prints the register it created', trim(both(r)), reg);
check('start: the register has the table header', grepC(read(`${S.REPO}/${reg}`), (l) => l === '| # | Item | Assigned | Acceptance | State | Note |'), '1');
check('start: the register covers the spec', grepC(read(`${S.REPO}/${reg}`), (l) => l === `**Covers:** ${SPEC}`), '1');
check('start: active, bound, based on main', `${field('active')} ${field('session')} ${field('base')}`, 'true s-1 main');
check('start: phase spec, no regime', `${field('phase')} ${field('regime')}`, 'spec null');
check('start: nothing pending', field('pending'), 'null');
check('start: no stalls', `${field('stalls')}:${field('stalledAt')}`, '0:null');
check('start: no resumes in all', json(stateFile()).totals.resumes, '0');
check('start: the state file is ignored by git', grepC(git('-C', S.REPO, 'status', '--porcelain', '--', '.dagents'), /./), '0');
check('start: sdd ignores everything in it', trim(read(`${S.REPO}/.dagents/sdd/.gitignore`)), '*');

// A cloned repository controls .dagents/sdd/, so its ignore is never written
// through a symbolic link.
gitRepo(`${S.TMP}/linked`);
fs.mkdirSync(`${S.TMP}/linked/.dagents/sdd`, { recursive: true });
fs.mkdirSync(`${S.TMP}/outside`, { recursive: true });
let ignoreLinked = true;
try {
  fs.symlinkSync(`${S.TMP}/outside/planted`, `${S.TMP}/linked/.dagents/sdd/.gitignore`);
} catch {
  ignoreLinked = false;
}
beat('s-link');
await call(`${S.TMP}/linked`, ['--session', 's-link', 'start', '--spec', SPEC]);
if (ignoreLinked) check('start: linked ignore never written through', exists(`${S.TMP}/outside/planted`) ? 'yes' : 'no', 'no');
else skip('start: linked ignore never written through', 'no symbolic link on this host');

// --- binding ---
check('another session: no run (exit 3)', await quiet(ar(['--session', 's-2', 'status'])), '3');
r = await ar(['--session', 's-2', 'stop']);
check('another session cannot stop it', `${r.status}:${field('active')}`, '3:true');
r = await ar(['--session', 's-1', 'status']);
check('status: exit 0', r.status, '0');
check('status: one line', trim(r.stdout), `auto run: spec — pending none — 0 compactions — 0 resumes — 0 pending decisions — spec ${SPEC} — plan none — base main — register ${reg} — isolation worktree`);
check('pending: none', trim((await ar(['--session', 's-1', 'pending'])).stdout), 'none');
check('the environment names the session', trim((await call(S.REPO, ['pending'], { CLAUDE_CODE_SESSION_ID: 's-1' })).stdout), 'none');

// --- a second start: another session's run, live or gone, never blocks one ---
live('s-1');
r = await ar(['--session', 's-2', 'start', '--spec', SPEC, '--register', 'docs/r.md']);
check('a second start beside a live run of another session: exit 0, both active',
  `${r.status}:${jf(runStateFile(S.REPO, 's-1'), 'active')}:${field('session')}`, '0:true:s-2');
live('s-1', 7200);
beat('s-1', 7200);
const s1f = runStateFile(S.REPO, 's-1');
edit(s1f, (v) => ({ ...v, decisions: [{ id: 'd1' }], rulings: ['r1'] }));
r = await ar(['--session', 's-2', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('a start beside a gone owner\'s run holding decisions leaves that run\'s file',
  `${r.status}:${json(s1f)?.decisions?.length}:${json(s1f)?.active}:${field('session')}`, '0:1:true:s-2');
check('a start beside a gone owner\'s run: its own run is the new one', `${r.status}:${field('session')}:${field('register')}`, '0:s-2:docs/r.md');
write(`${S.HOME}/.claude/projects/q/s-2.jsonl`, '{}\n');
unbeat('s-2');
r = await ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md']);
check('a session\'s own active run refuses its start, its owner\'s liveness aside', `${r.status}:${field('session')}`, '4:s-2');
r = await ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('--force replaces a live run', `${r.status}:${field('session')}`, '0:s-1');

// --- a start needs a live cockpit in its session ---
r = await call(S.REPO, ['--session', 's-3', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('start without a cockpit heartbeat: exit 2, the run unchanged', `${r.status}:${field('session')}`, '2:s-1');
check('start without a cockpit heartbeat: says why', grepC(r.stderr, /no live cockpit in this session/), '1');
beat('s-3', 181);
r = await call(S.REPO, ['--session', 's-3', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('a heartbeat older than 180 seconds: exit 2', `${r.status}:${field('session')}`, '2:s-1');
beat('s-1', 181);
r = await ar(['--session', 's-3', 'start', '--spec', SPEC, '--register', 'docs/r.md']);
// A start no longer asks whether another run's owner lives; session_gone,
// which stop --stale and the workspace rules ask, does.
const goneOf = (sid, extra = {}) => trim(lib('session_gone "$1" && echo gone || echo live', [sid], { libs: ['auto-run'], extra }).stdout);
check('a run whose cockpit heartbeat is older than 180 seconds is stale', `${r.status}:${field('session')}:${goneOf('s-1')}`, '0:s-3:gone');

// --- the heartbeat's age, on a clock that stands still ---
// A fixed clock, so the 180-second boundary cannot slip a second between
// writing a heartbeat and reading it.
const NOW = now();
const atNow = (args) => call(S.REPO, args, { DAGENTS_NOW: NOW });
stamp('s-4', 180, NOW);
r = await atNow(['--session', 's-4', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('start with a heartbeat 180 seconds old: exit 0', `${r.status}:${field('session')}`, '0:s-4');
const goneAt = (sid) => goneOf(sid, { DAGENTS_NOW: NOW });
stamp('s-3', 0, NOW);
check('a run whose heartbeat is 180 seconds old is live', goneAt('s-4'), 'live');
stamp('s-4', 181, NOW);
check('a run whose heartbeat is 181 seconds old is gone', goneAt('s-4'), 'gone');
stamp('s-4', -5, NOW);
check('a run whose heartbeat is a few seconds ahead is live', goneAt('s-4'), 'live');
stamp('s-4', -3600, NOW);
check('a run whose heartbeat is an hour ahead is stale', goneAt('s-4'), 'gone');
r = await atNow(['--session', 's-3', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('a forced start beside a run whose heartbeat is an hour ahead', `${r.status}:${field('session')}`, '0:s-3');
r = await atNow(['--session', 's-4', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('start with its own heartbeat an hour ahead: no live cockpit', `${r.status}:${field('session')}`, '2:s-3');
r = await ar(['--session', 's.7', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('the beat helper names the file as ar_beat_file does', `${r.status}:${field('session')}`, '0:s.7');

// --- a start from a linked worktree ---
const SIDE = `${S.TMP}/side`;
git('-C', S.REPO, 'worktree', 'add', '-q', '-b', 'side', SIDE);
beat('s-5');
r = await call(SIDE, ['--session', 's-5', 'start', '--spec', SPEC, '--force']);
check('worktree: the register is created in that checkout', `${r.status}:${exists(`${SIDE}/${reg}`) ? 'yes' : ''}`, '0:yes');
check('worktree: the state stays in the primary checkout', `${field('session')} ${field('base')}`, 's-5 side');
r = await side(['--session', 's-5', 'phase', 'execute']);
check('a run started in a linked worktree: phase execute on its base is refused', `${r.status}:${field('phase')}`, '4:spec');
git('-C', SIDE, 'switch', '-q', '-c', 'auto/side-run');
await side(['--session', 's-5', 'setup-branch', 'auto/side-run']);
r = await side(['--session', 's-5', 'phase', 'execute']);
check('a run started in a linked worktree: phase execute on its own branch passes', `${r.status}:${field('phase')}`, '0:execute');
git('-C', SIDE, 'switch', '-q', 'side');
// setup-branch looks for a recorded branch again under the lock: the wrapper
// records one while the call waits for it. MSYS, or a host without flock,
// takes the lock directory: the test records it while the call holds the lock,
// before the locked read, at the lock-held pause.
beat('s-5');
await call(SIDE, ['--session', 's-5', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--isolation', 'in-place', '--force']);
git('-C', SIDE, 'switch', '-q', 'auto/side-run');
const recordFirst = () => edit(stateFile(), (v) => ({ ...v, branch: 'auto/first' }));
if (HAS_FLOCK) {
  const f = stateFile();
  write(`${S.TMP}/branch-flock`, `#!/usr/bin/env bash
if [ ! -e "${S.TMP}/branch-flock.done" ]; then
  touch "${S.TMP}/branch-flock.done"
  jq '.branch = "auto/first"' "${f}" > "${f}.w" && mv -f "${f}.w" "${f}"
fi
exec flock "$@"
`);
  fs.chmodSync(`${S.TMP}/branch-flock`, 0o755);
  r = await side(['--session', 's-5', 'setup-branch', 'auto/side-run'], { DAGENTS_FLOCK: `${S.TMP}/branch-flock` });
} else {
  const pd = `${S.TMP}/pause-branch`;
  fs.mkdirSync(pd, { recursive: true });
  const held = background(SIDE, ['--session', 's-5', 'setup-branch', 'auto/side-run'], { DAGENTS_PAUSE_AT: 'lock-held', DAGENTS_PAUSE_DIR: pd });
  await waitFor(`${pd}/lock-held.reached`);
  recordFirst();
  write(`${pd}/lock-held.go`, '');
  r = await held;
}
check('setup-branch: a branch recorded while it waited for the lock is kept',
  `${r.status}:${grepC(r.stderr, (l) => l === 'auto-run: the run\'s branch is already recorded: auto/first')}:${field('branch')}`, '4:1:auto/first');
git('-C', SIDE, 'switch', '-q', 'side');
git('-C', S.REPO, 'worktree', 'add', '-q', '--detach', `${S.TMP}/loose`);
beat('s-6');
await call(`${S.TMP}/loose`, ['--session', 's-6', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
check('a detached HEAD has no base', field('base'), 'null');
check('a detached HEAD: status says none', grepC((await ar(['--session', 's-6', 'status'])).stdout, /base none/), '1');
// side is the workspace of s-5's in-place run, started there, until it stops.
await side(['--session', 's-5', 'stop']);
await ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);

// --- progress ---
await ar(['--session', 's-1', 'attach', '--plan', 'docs/plan.md']);
r = await ar(['--session', 's-1', 'phase', 'execute']);
check('phase execute in the primary checkout: exit 4, phase unchanged', `${r.status}:${field('phase')}`, '4:spec');
check('phase execute in the primary checkout: says to make the worktree', grepC(r.stderr, (l) => l.includes('create the execution worktree first (dagents:using-git-worktrees)')), '1');
r = await side(['--session', 's-1', 'phase', 'execute']);
check('phase execute from a linked worktree: exit 0', r.status, '0');
check('attach and phase', `${field('plan')} ${field('phase')}`, 'docs/plan.md execute');
r = await ar(['--session', 's-1', 'phase', 'later']);
check('an unknown phase: exit 2', `${r.status}:${field('phase')}`, '2:execute');

// --- decisions and rulings ---
const decisions = async () => values((await ar(['--session', 's-1', 'decision', 'list'])).stdout);
await ar(['--session', 's-1', 'decision', 'add', '--id', 'd1', '--question', 'Which store?', '--options', 'sqlite | files', '--opus-reason', 'the spec is silent', '--task', '3']);
await ar(['--session', 's-1', 'decision', 'add', '--id', 'd2', '--question', 'Retry count?']);
check('decision list', (await decisions()).map((d) => d.id).join(','), 'd1,d2');
check('a decision keeps its fields', (await decisions()).filter((d) => d.id === 'd1').map((d) => `${d.options}|${d.opusReason}|${d.task}`).join('\n'), 'sqlite | files|the spec is silent|3');
await ar(['--session', 's-1', 'decision', 'add', '--id', 'd1', '--question', 'Which store, again?']);
check('adding an id again replaces it', (await decisions()).filter((d) => d.id === 'd1').map((d) => d.question).join('\n'), 'Which store, again?');
await ar(['--session', 's-1', 'decision', 'clear', '--id', 'd1']);
check('clear one', (await decisions()).map((d) => d.id).join(','), 'd2');
await ar(['--session', 's-1', 'decision', 'clear']);
check('clear all', grepC((await ar(['--session', 's-1', 'decision', 'list'])).stdout, /./), '0');
await ar(['--session', 's-1', 'ruling', 'add', 'Fable: keep the sqlite store — cost if wrong: one migration']);
await ar(['--session', 's-1', 'ruling', 'add', 'Opus: three retries']);
check('ruling list', trim((await ar(['--session', 's-1', 'ruling', 'list'])).stdout).split('\n').join('|'), 'Fable: keep the sqlite store — cost if wrong: one migration|Opus: three retries');

// --- clears ---
r = await ar(['--session', 's-1', 'clear', '--phase']);
check('clear without a handoff file: exit 1, nothing pending', `${r.status}:${field('pending')}`, '1:null');
storedHandoff();
r = await ar(['--session', 's-1', 'clear', '--phase']);
check('clear --phase: exit 0', r.status, '0');
check('clear --phase: pending clear, awaiting a rebind', `${field('pending')} ${field('rebind')}`, 'clear true');
check('clear --phase: the first prompt', field('resumePrompt'), 'Execute docs/plan.md with dagents:subagent-driven-development.');
const launch = () => {
  const l = json(stateFile())?.launch ?? {};
  return `${l.model ?? 'null'} ${l.effort ?? 'null'}`;
};
check('clear --phase: the launch', launch(), 'sonnet high');
check('clear --phase: not a self-resume', field('resumes'), '0');

// --- rebind ---
r = await ar(['--session', 's-1', 'rebind', '--to', 's-9', '--run', rid('s-1')]);
check('rebind: exit 0', r.status, '0');
check('rebind: the cleared session is bound', trim((await ar(['--session', 's-9', 'pending'])).stdout), 'resume');
check('rebind: the old session is not', await quiet(ar(['--session', 's-1', 'status'])), '3');
check('rebind: nothing awaits a rebind', field('rebind'), 'false');
await ar(['--session', 's-9', 'resumed']);
check('resumed: nothing pending', field('pending'), 'null');
r = await ar(['--session', 's-7', 'rebind', '--to', 's-7', '--run', rid('s-9')]);
check('rebind without a clear: exit 4', `${r.status}:${field('session')}`, '4:s-9');
// The cockpit calls rebind from the session that replaced the cleared one.
await ar(['--session', 's-9', 'clear', '--phase']);
r = await ar(['--session', 's-20', 'rebind', '--to', 's-20', '--run', rid('s-9')]);
check('rebind from the new session: exit 0', `${r.status}:${field('session')}:${field('pending')}`, '0:s-20:resume');
await ar(['--session', 's-20', 'resumed']);
await ar(['--session', 's-20', 'clear', '--phase']);
await ar(['--session', 's-9', 'rebind', '--to', 's-9', '--run', rid('s-20')]);
await ar(['--session', 's-9', 'resumed']);

// --- self-resumes ---
const resumed = () => String(json(stateFile()).totals.resumes);
const total = Number(resumed());
check('a phase clear is not in the total', total, 0);
await ar(['--session', 's-9', 'clear']);
await ar(['--session', 's-9', 'rebind', '--to', 's-10', '--run', rid('s-9')]);
check('a clear without --phase counts', field('resumes'), '1');
check('a clear without --phase adds to the total', resumed(), String(total + 1));
await side(['--session', 's-10', 'task-complete']);
check('task-complete resets the count', field('resumes'), '0');
check('task-complete keeps the total', resumed(), String(total + 1));
check('the status line shows the total', grepC((await ar(['--session', 's-10', 'status'])).stdout, (l) => l.includes(` — ${total + 1} resumes — `)), '1');
await ar(['--session', 's-10', 'clear']);
await ar(['--session', 's-10', 'rebind', '--to', 's-11', '--run', rid('s-10')]);
await ar(['--session', 's-11', 'clear']);
await ar(['--session', 's-11', 'rebind', '--to', 's-12', '--run', rid('s-11')]);
r = await ar(['--session', 's-12', 'clear']);
check('the third self-resume in a row stops the run', `${r.status}:${field('active')}`, '5:false');
check('the stop says why', field('stopped'), '3 self-resumes without a completed task');
check('a clear the cap refused is not in the total', resumed(), String(total + 3));

// --- compactions and failures ---
const startS1 = () => ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
await startS1();
await ar(['--session', 's-1', 'compacted']);
check('compacted: counted, nothing pending', `${field('compactions')} ${field('pending')}`, '1 null');
r = await ar(['--session', 's-1', 'failure', '--reason', 'vetoed']);
check('a first failure: exit 0, counted', `${r.status}:${field('failures')}:${field('active')}`, '0:1:true');
await ar(['--session', 's-1', 'compacted']);
check('a compaction leaves the failures', field('failures'), '1');
r = await ar(['--session', 's-1', 'failure', '--reason', 'refused twice']);
check('a second failure in a row stops the run', `${r.status}:${field('active')}:${field('stopped')}`, '5:false:refused twice');

// --- concurrent counts: each increment is read and written under one lock ---
// The first caller pauses between its read of the count and its write, under
// the lock; the second starts meanwhile, so it would read the old value too
// if the two did not queue on the lock. Both run beside the test, so both
// are the wrapper.
async function together(lock, sub) {
  const gate = `${S.TMP}/gate-${lock}-${sub}`;
  fs.rmSync(gate, { recursive: true, force: true });
  fs.mkdirSync(gate, { recursive: true });
  const first = arBackground(['--session', 's-1', sub], { DAGENTS_PAUSE_AT: 'ar-update-locked', DAGENTS_PAUSE_DIR: gate, DAGENTS_FLOCK: lock });
  await waitFor(`${gate}/ar-update-locked.reached`);
  const second = arBackground(['--session', 's-1', sub], { DAGENTS_FLOCK: lock });
  await sleep(1000);
  write(`${gate}/ar-update-locked.go`, '');
  for (const r of await Promise.all([first, second])) if (r.status === 127) console.error(r.stderr);
}
for (const lock of ['flock', 'no-such-flock']) {
  await startS1();
  await together(lock, 'failure');
  check(`${lock}: two failures at once stop the run`, `${field('failures')}:${field('active')}`, '2:false');
  await startS1();
  await together(lock, 'clear');
  check(`${lock}: two clears at once count two self-resumes`, `${field('resumes')}:${field('pending')}`, '2:clear');
}
const lockd = () => `${stateFile()}.lockd`;
const gone = (f) => (exists(f) ? 'left' : 'gone');
const rulings = () => json(stateFile())?.rulings?.length;
const noFlock = { DAGENTS_LOCK_TENTHS: '5', DAGENTS_FLOCK: 'no-such-flock' };
const hostName = spawnSync('uname', ['-n'], { encoding: 'utf8' }).stdout;
check('no flock: the lock directory is gone', gone(lockd()), 'gone');
// An ownerless lock is a claim in progress until it is a minute old.
fs.mkdirSync(lockd());
r = await side(['--session', 's-1', 'ruling', 'add', 'past a fresh claim'], noFlock);
check('no flock: a lock still being claimed is never taken', `${r.status}:${rulings()}`, '1:0');
touch(lockd(), now() - 10);
r = await side(['--session', 's-1', 'ruling', 'add', 'past a stalled claim'], noFlock);
check('no flock: a claim stalled ten seconds keeps its lock', `${r.status}:${rulings()}`, '1:0');
touch(lockd(), now() - 40);
r = await side(['--session', 's-1', 'task-complete'], noFlock);
check('no flock: a lock its holder left behind is taken within the wait', `${r.status}:${field('resumes')}`, '0:0');
check('no flock: and released', gone(lockd()), 'gone');
// A held lock is taken over only from an owner that provably exited: a live
// but slow holder keeps it, and the waiter gives up rather than writing.
// The pid is the shell's $$, as the lock's owner writes it: on Git Bash an
// MSYS pid, which MSYS's /proc judges, not the Windows pid node holds.
fs.mkdirSync(lockd());
const liveHolder = hold('bash', ['-c', 'printf \'%s\\n\' "$$" > "$1.tmp" && mv "$1.tmp" "$1" && exec sleep 30', '_', `${lockd()}/pid`]);
await waitFor(`${lockd()}/pid`);
write(`${lockd()}/host`, hostName);
r = await side(['--session', 's-1', 'ruling', 'add', 'past a live holder'], noFlock);
check('no flock: a live holder\'s lock is never taken', `${r.status}:${rulings()}`, '1:0');
sh('kill "$1"', [trim(read(`${lockd()}/pid`))]);
await liveHolder.done;
r = await side(['--session', 's-1', 'ruling', 'add', 'past a dead holder'], noFlock);
check('no flock: a dead holder\'s lock is taken', `${r.status}:${rulings()}`, '0:1');
check('no flock: and released after', gone(lockd()), 'gone');
fs.mkdirSync(lockd());
write(`${lockd()}/host`, hostName);
touch(lockd(), Y2020);
r = await side(['--session', 's-1', 'ruling', 'add', 'past a claim killed before its pid'], noFlock);
check('no flock: a claim killed before its pid is taken', `${r.status}:${rulings()}`, '0:2');
// A reclaimer killed inside its guard leaves the guard; once old it is no bar.
const deadHolder = trim(sh('sleep 0 & p=$!; wait $p; echo $p').stdout);
fs.mkdirSync(lockd());
write(`${lockd()}/pid`, `${deadHolder}\n`);
write(`${lockd()}/host`, hostName);
fs.mkdirSync(`${stateFile()}.lockd.reclaim`);
r = await side(['--session', 's-1', 'ruling', 'add', 'past a fresh guard'], noFlock);
check('no flock: a fresh reclaim guard holds off a reclaim', `${r.status}:${rulings()}`, '1:2');
touch(`${stateFile()}.lockd.reclaim`, Y2020);
r = await side(['--session', 's-1', 'ruling', 'add', 'past a stale guard'], noFlock);
check('no flock: a stale reclaim guard is cleared', `${r.status}:${rulings()}:${gone(lockd())}:${gone(`${stateFile()}.lockd.reclaim`)}`, '0:3:gone:gone');

// The binding is checked again under the lock, so a caller that passed the
// first check before the run moved to another session changes nothing.
// The run moves as a rebind moves it: its file names another session.
await startS1();
edit(runStateFile(S.REPO, 's-1'), (v) => ({ ...v, session: 's-2' }));
r = await ar(['--session', 's-1', 'stop', '--reason', 'from s-1']);
check('an update for a session the run left is refused', `${r.status}:${field('active')}:${field('session')}`, '3:true:s-2');

// --- a start writes under the same lock as an update ---
// The holder reads the state, keeps the lock two seconds, then writes back what
// it read, as an update does: a start that does not wait for it is lost.
// held(name, holder): waits up to 10 s for the holder to touch the state
// file's .ready, which it does once it holds the lock; on timeout it fails
// NAME and stops the holder, so the case cannot hang.
async function held(name, holder) {
  if (await waitFor(`${stateFile()}.ready`)) return true;
  check(name, 'the holder never took the lock', 'taken');
  spawnSync('pkill', ['-P', String(holder.pid)]);
  holder.kill();
  await holder.done;
  return false;
}
for (const lock of ['flock', 'no-such-flock']) {
  if (lock === 'flock' && !FLOCK) continue;
  await startS1();
  const old = runStateFile(S.REPO, 's-1');
  const f = stateFile();
  fs.rmSync(`${f}.ready`, { force: true });
  let holder;
  if (lock === 'flock') {
    holder = hold('flock', [`${f}.lock`, 'bash', '-c', 'touch "$1.ready"; s=$(cat "$1"); sleep 2; jq ".rulings = [\\"held\\"]" <<<"$s" > "$1.held" && mv -f "$1.held" "$1"', '_', f]);
  } else {
    fs.mkdirSync(`${f}.lockd`);
    write(`${f}.ready`, '');
    holder = hold('bash', ['-c', 's=$(cat "$1"); sleep 2; jq \'.rulings = ["held"]\' <<<"$s" > "$1.held" && mv -f "$1.held" "$1"; rmdir "$1.lockd"', '_', f]);
  }
  if (!(await held(`${lock}: a forced start waits for the lock of the run it replaces`, holder))) continue;
  await ar(['--session', 's-1', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force'], { DAGENTS_FLOCK: lock });
  await holder.done;
  check(`${lock}: a forced start waits for the lock of the run it replaces`,
    `${field('session')}:${field('rulings')}:${JSON.stringify([json(old)?.active, json(old)?.rulings])}`, 's-1:[]:[false,["held"]]');
}

// The refusal is the caller's own status, not a generic failure, from every
// update that follows a cap check or a read.
// One below the cap, the count and the stop take the lock once: the wrapper
// logs each lock taken. Each check is named for the subcommand's ar_ function.
write(`${S.TMP}/count-flock`, `#!/usr/bin/env bash\necho x >> "${S.TMP}/flock.log"\nexec flock "$@"\n`);
fs.chmodSync(`${S.TMP}/count-flock`, 0o755);
for (const sub of ['failure', 'stalled', 'compacted']) {
  const fn = `ar_${sub}`;
  await startS1();
  // s-2 has a run of its own: the run leaves for a session that has none.
  edit(runStateFile(S.REPO, 's-1'), (v) => ({ ...v, session: 's-left' }));
  r = await ar(['--session', 's-1', sub]);
  check(`${fn} for a session the run left: status 3`, `${r.status}:${field('session')}`, '3:s-left');
  // A compaction is only counted: it has no cap to stop at.
  const below = { failure: { failures: 1 }, stalled: { stalls: 2 } }[sub];
  if (below === undefined) continue;
  if (HAS_FLOCK) {
    edit(stateFile(), (v) => ({ ...v, ...below }));
    write(`${S.TMP}/flock.log`, '');
    r = await ar(['--session', 's-left', sub], { DAGENTS_FLOCK: `${S.TMP}/count-flock` });
    check(`${fn}: the cap stop is one locked update`, `${r.status}:${field('active')}:${grepC(read(`${S.TMP}/flock.log`), () => true)}`, '5:false:1');
  } else {
    skip(`${fn}: the cap stop is one locked update`, 'no flock is taken on this host');
  }
}

// A caller that passes the first binding check and then waits for the lock
// finds the run moved to another session meanwhile: it changes nothing.
for (const lock of ['flock', 'no-such-flock']) {
  if (lock === 'flock' && !FLOCK) continue;
  await startS1();
  const f = stateFile();
  fs.rmSync(`${f}.ready`, { force: true });
  let holder;
  if (lock === 'flock') {
    holder = hold('flock', [`${f}.lock`, 'bash', '-c', 'touch "$1.ready"; sleep 2; jq ".session = \\"s-2\\"" "$1" > "$1.held" && mv -f "$1.held" "$1"', '_', f]);
  } else {
    fs.mkdirSync(`${f}.lockd`);
    write(`${f}.ready`, '');
    holder = hold('bash', ['-c', 'sleep 2; jq \'.session = "s-2"\' "$1" > "$1.held" && mv -f "$1.held" "$1"; rmdir "$1.lockd"', '_', f]);
  }
  const name = `${lock}: a caller that waited for the lock finds the run rebound meanwhile`;
  if (!(await held(name, holder))) continue;
  r = await ar(['--session', 's-1', 'ruling', 'add', 'too late'], { DAGENTS_FLOCK: lock });
  await holder.done;
  check(name, `${r.status}:${field('session')}:${rulings()}`, '3:s-2:0');
}

// --- a start that is not forced re-checks for a live run under the lock ---
// s-1's worktree run is stopped, so s-9's first look finds nothing in the way
// of an in-place start in the primary. While s-9's start waits for the run
// directory's lock, the holder makes s-1's run live again, as a start that got
// the lock first would: s-9 must see it (rule c), not start beside it.
// It runs in a repository of its own; the shared one is left as the checks
// after it expect: s-1's run started, stopped and made live again.
await startS1();
await ar(['--session', 's-1', 'stop']);
edit(runStateFile(S.STATE_REPO, 's-1'), (v) => ({ ...v, active: true }));
const SHARED = S.REPO;
S.REPO = `${S.TMP}/recheck`;
gitRepo(S.REPO);
const RDIR = `${S.REPO}/.dagents/sdd/auto-run`;
for (const lock of ['flock', 'no-such-flock']) {
  if (lock === 'flock' && !FLOCK) continue;
  await startS1();
  const s1 = runStateFile(S.REPO, 's-1');
  await ar(['--session', 's-1', 'stop']);
  fs.rmSync(`${S.TMP}/dir.ready`, { force: true });
  let holder;
  if (lock === 'flock') {
    holder = hold('flock', [`${RDIR}/.dir.lock`, 'bash', '-c', 'touch "$2"; sleep 2; jq ".active = true" "$1" > "$1.held" && mv -f "$1.held" "$1"', '_', s1, `${S.TMP}/dir.ready`]);
  } else {
    fs.mkdirSync(`${RDIR}/.dir.lockd`);
    write(`${S.TMP}/dir.ready`, '');
    holder = hold('bash', ['-c', 'sleep 2; jq \'.active = true\' "$1" > "$1.held" && mv -f "$1.held" "$1"; rmdir "$2"', '_', s1, `${RDIR}/.dir.lockd`]);
  }
  await waitFor(`${S.TMP}/dir.ready`);
  r = await ar(['--session', 's-9', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--isolation', 'in-place'], { DAGENTS_FLOCK: lock });
  await holder.done;
  const s9 = fs.readdirSync(RDIR).filter((n) => n.endsWith('.json') && /"session": *"s-9"/.test(read(`${RDIR}/${n}`))).length;
  check(`${lock}: a start that waited for the lock finds the run made live meanwhile`, `${r.status}:${json(s1)?.session} ${json(s1)?.active}:${s9}`, '4:s-1 true:0');
}
S.REPO = SHARED;

// --- a run's identity: an update and a start refused under the lock ---
await startS1();
let rc = lib('AR_SESSION=s-1 AR_RUN_SEEN=r-old ar_write "$1" \'.x = 1\' >/dev/null 2>&1; echo $?', [stateFile()]).stdout.trim();
check('under the lock: an update observed against a replaced run is refused', `${rc}:${field('x')}`, '3:null');
// ar_update reads the run's id before the lock: a run replaced while it waited
// (here, by the lock's holder) is refused.
rc = lib('F=$1; dr_locked() { jq \'.runId = "r-new"\' "$F" > "$F.held" && mv -f "$F.held" "$F"; shift; "$@"; } && AR_SESSION=s-1 ar_update \'.x = 1\' >/dev/null 2>&1; echo $?', [stateFile()]).stdout.trim();
check('under the lock: an update whose run was replaced while it waited is refused', `${rc}:${field('x')}`, '3:null');

beat('s-9');
// s-9's own active run refuses it under the directory lock: refusal a.
await ar(['--session', 's-9', 'start', '--spec', SPEC, '--register', 'docs/r.md', '--force']);
// Its own run is in this checkout, so only the start under the lock refuses it.
r = await ar(['--session', 's-9', 'start', '--spec', 'docs/dagents/specs/2026-10-14-gadget-design.md']);
check('start: a start refused under the lock leaves no register',
  `${r.status}:${exists(`${S.REPO}/docs/dagents/registers/${today()}-gadget-auto.md`) ? 'kept' : 'none'}`, '4:none');

await teardown();
