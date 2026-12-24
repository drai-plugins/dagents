// One auto run per execution workspace, through scripts/auto-run and scripts/finish-lock in throwaway
// repositories. --test-name-pattern picks some of them.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  AR, PROOT, S, beat, call, check, edit, env, exists, git, gitRepo, gitTry, grepC, hold, json, lines, now, read, runStateFile, runStateId, script, setup,
  sh, teardown, touch, trim, win32, write,
} from './auto-run-parts.mjs';

setup();
const TMP = S.TMP;
const SP = 'docs/dagents/specs';
const PL = 'docs/dagents/plans/p1.md';
const STATE = '.dagents';
let REPO = '';
let W1 = '';
let W2 = '';
let RD = '';
let ST = 0;
let OUT = '';
let ERR = '';

const crTrim = (s) => trim(s.replace(/\r/g, ''));
const ts = (v) => (typeof v === 'string' ? v : JSON.stringify(v === undefined ? null : v));
const native = (p) => (win32 ? trim(spawnSync('cygpath', ['-m', p], { encoding: 'utf8' }).stdout) : p);
// ar DIR SESSION ARGS…: auto-run as SESSION in DIR with its cockpit live → ST OUT ERR
async function ar(d, s, ...args) {
  beat(s);
  const r = await call(d, ['--session', s, ...args], { DAGENTS_BIND_WAIT: undefined });
  ST = r.status;
  OUT = crTrim(r.stdout);
  ERR = crTrim(r.stderr);
}
// fl DIR SESSION ARGS…: finish-lock as SESSION in DIR → ST OUT ERR
function fl(d, s, ...args) {
  beat(s);
  const r = script('finish-lock', ['--session', s, ...args], { cwd: d, extra: { DAGENTS_BIND_WAIT: undefined } });
  ST = r.status;
  OUT = crTrim(r.stdout);
  ERR = crTrim(r.stderr);
}
// mk NAME: a repository on main with two linked worktrees → REPO W1 W2 RD
function mk(name) {
  REPO = `${TMP}/${name}`;
  W1 = `${TMP}/${name}-w1`;
  W2 = `${TMP}/${name}-w2`;
  RD = `${TMP}/${name}/${STATE}/sdd/auto-run`;
  gitRepo(REPO);
  git('-C', REPO, 'worktree', 'add', '-q', '-b', 'w1', W1);
  git('-C', REPO, 'worktree', 'add', '-q', '-b', 'w2', W2);
}
// jf FILE FIELD
const jf = (file, field) => {
  const v = json(file);
  if (v === undefined) return '';
  return v[field] === undefined || v[field] === null ? 'null' : ts(v[field]);
};
const rid = (repo, s) => runStateId(repo, s);
const rp = (repo, id) => `${repo}/${STATE}/sdd/auto-run/${id}.json`;
const content = (file) => (exists(file) ? read(file) : '');
const runck = (repo, id) => content(rp(repo, id));
const jsonNames = (dir) => {
  try {
    return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort();
  } catch {
    return [];
  }
};
const allck = (repo) => jsonNames(`${repo}/${STATE}/sdd/auto-run`).filter((n) => !n.startsWith('.')).map((n) => read(`${repo}/${STATE}/sdd/auto-run/${n}`)).join('');
const nfiles = (repo) => jsonNames(`${repo}/${STATE}/sdd/auto-run`).length;
const top = (dir) => native(crTrim(git('-C', dir, 'rev-parse', '--show-toplevel')));
const lockFile = () => `${REPO}/${STATE}/sdd/finish-lock.json`;
const lockck = () => (exists(lockFile()) ? read(lockFile()) : 'nolock');
const lockf = (field) => jf(lockFile(), field);
const lockstate = () => (exists(lockFile()) ? lockf('state') : 'none');
const isoOf = (epoch) => new Date(epoch * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const DAY = 86400;
// age_run REPO ID SECONDS: stoppedAt and the file's modification time SECONDS ago
function ageRun(repo, id, seconds) {
  const epoch = now() - seconds;
  edit(rp(repo, id), (v) => ({ ...v, stoppedAt: isoOf(epoch) }));
  touch(rp(repo, id), epoch);
}
// has_all TEXT TOKEN…: yes when every token occurs in TEXT, in any order
const hasAll = (text, ...tokens) => {
  for (const t of tokens) if (!text.includes(t)) return `missing:${t}`;
  return 'yes';
};
// in_order LINE TOKEN…: yes when the tokens appear in LINE from left to right
const inOrder = (line, ...tokens) => {
  let rest = line;
  for (const t of tokens) {
    const at = rest.indexOf(t);
    if (at < 0) return `missing:${t}`;
    rest = rest.slice(at + t.length);
  }
  return 'yes';
};
// inplace_exec DIR SESSION BRANCH: an in-place run at DIR goes plan, attach, branch, execute
async function inplaceExec(d, s, branch) {
  await ar(d, s, 'phase', 'plan');
  await ar(d, s, 'attach', '--plan', PL);
  git('-C', d, 'checkout', '-q', '-b', branch);
  await ar(d, s, 'setup-branch', branch);
  await ar(d, s, 'phase', 'execute');
}

// blocker KIND TAG: a repository TAG with session S1's run in the way →
// CDIR (where the second session starts), CARGS (its start flags), BID (the run).
let SEQ = 0;
let S1;
let S2;
let S3;
let CDIR;
let CARGS;
let BID;
// fresh session ids: a binding outlives its repository
function sess() {
  SEQ++;
  S1 = `qb${SEQ}-1`;
  S2 = `qb${SEQ}-2`;
  S3 = `qb${SEQ}-3`;
}
async function blocker(kind, tag) {
  mk(tag);
  sess();
  if (kind === 'inplace-primary') {
    await ar(REPO, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place');
    CDIR = REPO;
    CARGS = ['--isolation', 'worktree'];
  } else if (kind === 'inplace-wt') {
    await ar(W1, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place');
    CDIR = W1;
    CARGS = [];
  } else if (kind === 'exec-wt') {
    await ar(REPO, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
    await ar(REPO, S1, 'phase', 'plan');
    await ar(REPO, S1, 'attach', '--plan', PL);
    await ar(W1, S1, 'phase', 'execute');
    CDIR = W1;
    CARGS = [];
  } else if (kind === 'nowork-primary') {
    await ar(REPO, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
    CDIR = REPO;
    CARGS = ['--isolation', 'in-place'];
  }
  BID = rid(REPO, S1);
}
const lineCount = (text, needle) => grepC(text, (l) => l.includes(needle));
let s1;
let s2;
let st;
let o1;
let o2;
let r1;
let r2;
let r3;
let r4;
let r5;
let r7;
let b2;
let b3;
let b4;
let before;
let msg;
let t0;
let t1;
let pb;

mk('a1');
await ar(REPO, 'qa01-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
s1 = ST;
await ar(REPO, 'qa01-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
s2 = ST;
await ar(REPO, 'qa01-1', 'status');
o1 = OUT + ERR;
await ar(REPO, 'qa01-2', 'status');
o2 = OUT + ERR;
check("two worktree starts from the primary: exits, files and each session's own spec",
  `${s1}|${s2}|${nfiles(REPO)}|${lineCount(o1, `${SP}/one-design.md`)}|${lineCount(o1, `${SP}/two-design.md`)}|${lineCount(o2, `${SP}/two-design.md`)}|${lineCount(o2, `${SP}/one-design.md`)}`,
  '0|0|2|1|0|1|0');

mk('a1b');
await ar(REPO, 'qa01-3', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
s1 = ST;
await ar(W1, 'qa01-4', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
s2 = ST;
await ar(REPO, 'qa01-3', 'status');
o1 = OUT + ERR;
await ar(W1, 'qa01-4', 'status');
o2 = OUT + ERR;
check('one start from the primary and one from a linked worktree',
  `${s1}|${s2}|${nfiles(REPO)}|${lineCount(o1, `${SP}/one-design.md`)}|${lineCount(o1, `${SP}/two-design.md`)}|${lineCount(o2, `${SP}/two-design.md`)}|${lineCount(o2, `${SP}/one-design.md`)}`,
  '0|0|2|1|0|1|0');

mk('a2');
await ar(W1, 'qa02-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place');
await ar(REPO, 'qa02-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
await ar(REPO, 'qa02-3', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'worktree');
r1 = rid(REPO, 'qa02-1');
r2 = rid(REPO, 'qa02-2');
r3 = rid(REPO, 'qa02-3');
b2 = runck(REPO, r2);
b3 = runck(REPO, r3);
git('-C', W1, 'checkout', '-q', '-b', 'run2');
for (const step of ['ruling add kept', 'phase plan', `attach --plan ${PL}`, 'setup-branch run2', 'phase execute', 'task-complete', 'stop --reason qa-stop']) {
  const b1 = runck(REPO, r1);
  await ar(W1, 'qa02-1', ...step.split(' '));
  st = ST;
  const changed = runck(REPO, r1) !== b1 ? 'changed' : 'same';
  const wantChanged = /^(task-complete|attach|setup-branch)/.test(step) ? changed : 'changed';
  check(`'${step}' by one session leaves the other run files unchanged`,
    `${st}|${changed}|${runck(REPO, r2) === b2 ? 'b2' : 'changed'}|${runck(REPO, r3) === b3 ? 'b3' : 'changed'}`, `0|${wantChanged}|b2|b3`);
}
before = allck(REPO);
await ar(REPO, 'qa02-none', 'total', 'holds');
check('total from a session that owns no run changes no run file and exits 3',
  `${ST}|${allck(REPO) === before ? 'same' : 'changed'}`, '3|same');

for (const kind of ['inplace-primary', 'inplace-wt', 'exec-wt']) {
  await blocker(kind, `a3-${kind}`);
  before = allck(REPO);
  await ar(CDIR, S2, 'start', '--spec', `${SP}/two-design.md`, ...CARGS);
  check(`start in the workspace of a live run exits 4 and names it (${kind})`,
    `${ST}|${(ERR + OUT).includes(BID) ? 'named' : ''}|${nfiles(REPO)}|${allck(REPO) === before ? 'same' : 'changed'}`, '4|named|1|same');
}
mk('a3-ctl');
sess();
await ar(REPO, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
await ar(REPO, S1, 'phase', 'plan');
await ar(REPO, S1, 'attach', '--plan', PL);
await ar(W1, S2, 'start', '--spec', `${SP}/two-design.md`);
check('a worktree run has no workspace before its phase execute, so a start in the checkout it will use exits 0', ST, '0');

await blocker('nowork-primary', 'a4');
before = allck(REPO);
await ar(REPO, S2, 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
check('an in-place start in the primary exits 4 while a worktree run there has no workspace',
  `${ST}|${(ERR + OUT).includes(BID) ? 'named' : ''}|${nfiles(REPO)}|${allck(REPO) === before ? 'same' : 'changed'}`, '4|named|1|same');
await ar(REPO, S3, 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'worktree');
check('a worktree start in the primary still exits 0 beside it', `${ST}|${nfiles(REPO)}`, '0|2');

for (const kind of ['inplace-primary', 'exec-wt', 'nowork-primary']) {
  for (const how of ['stop', 'gone']) {
    await blocker(kind, `a5-${kind}-${how}`);
    if (how === 'stop') await ar(REPO, S1, 'stop', '--reason', 'qa-stop');
    else beat(S1, 200);
    await ar(CDIR, S2, 'start', '--spec', `${SP}/two-design.md`, ...CARGS);
    check(`the start exits 0 once the run in the way has ${how} (${kind})`, `${ST}|${nfiles(REPO)}`, '0|2');
  }
}

mk('a6');
await ar(REPO, 'qa06-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
const old = rid(REPO, 'qa06-1');
await ar(W1, 'qa06-3', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'in-place');
r3 = rid(REPO, 'qa06-3');
await ar(W1, 'qa06-3', 'stop', '--reason', 'qa-stop');
await ar(REPO, 'qa06-1', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
check('a second start by the session that owns an active run exits 4', `${ST}|${nfiles(REPO)}|${jf(rp(REPO, old), 'active')}`, '4|2|true');
await ar(W1, 'qa06-1', 'resume', '--run', r3);
check('resume by the session that owns an active run exits 4',
  `${ST}|${jf(rp(REPO, r3), 'active')}|${jf(rp(REPO, old), 'active')}|${jf(rp(REPO, old), 'session')}`, '4|false|true|qa06-1');
await ar(REPO, 'qa06-1', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree', '--force');
st = ST;
let fresh = rid(REPO, 'qa06-1');
check("start --force leaves the replaced run's file, inactive with its reason, and starts the new run",
  `${st}|${exists(rp(REPO, old)) ? 'kept' : ''}|${jf(rp(REPO, old), 'active')}|${jf(rp(REPO, old), 'stopped')}|${fresh !== old ? 'new' : ''}|${jf(rp(REPO, fresh), 'active')}|${jf(rp(REPO, fresh), 'spec')}`,
  `0|kept|false|replaced by a new start|new|true|${SP}/two-design.md`);
await ar(REPO, 'qa06-1', 'stop', '--reason', 'qa-stop');
await ar(W1, 'qa06-1', 'resume', '--run', r3);
check('the same resume exits 0 once the session owns no active run', `${ST}|${jf(rp(REPO, r3), 'active')}`, '0|true');

for (const kind of ['inplace-primary', 'exec-wt', 'nowork-primary']) {
  await blocker(kind, `a7-${kind}`);
  await ar(CDIR, S2, 'start', '--spec', `${SP}/two-design.md`, ...CARGS, '--force');
  st = ST;
  fresh = rid(REPO, S2);
  check(`start --force replaces the run in the way and names the caller's session (${kind})`,
    `${st}|${exists(rp(REPO, BID)) ? 'kept' : ''}|${jf(rp(REPO, BID), 'active')}|${lineCount(jf(rp(REPO, BID), 'stopped'), S2)}|${fresh !== BID ? 'new' : ''}|${jf(rp(REPO, fresh), 'active')}|${nfiles(REPO)}`,
    '0|kept|false|1|new|true|2');
}

mk('a8');
await ar(REPO, 'qa08-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
await ar(REPO, 'qa08-1', 'phase', 'plan');
await ar(REPO, 'qa08-1', 'attach', '--plan', PL);
r1 = rid(REPO, 'qa08-1');
check('before phase execute the run has no workspace', jf(rp(REPO, r1), 'workspace'), 'null');
await ar(W1, 'qa08-1', 'phase', 'execute');
check('phase execute from W records the workspace W', `${ST}|${jf(rp(REPO, r1), 'workspace')}|${jf(rp(REPO, r1), 'phase')}`, `0|${top(W1)}|execute`);

mk('a8b');
await ar(W2, 'qa08-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
r2 = rid(REPO, 'qa08-2');
await ar(REPO, 'qa08-3', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'worktree');
await ar(REPO, 'qa08-3', 'phase', 'plan');
await ar(REPO, 'qa08-3', 'attach', '--plan', PL);
r3 = rid(REPO, 'qa08-3');
b2 = runck(REPO, r2);
await ar(W2, 'qa08-3', 'phase', 'execute');
check("phase execute from another live run's workspace exits 4, names it and records nothing",
  `${ST}|${(ERR + OUT).includes(r2) ? 'named' : ''}|${jf(rp(REPO, r3), 'workspace')}|${jf(rp(REPO, r3), 'phase')}|${runck(REPO, r2) === b2 ? 'b2' : 'changed'}`,
  '4|named|null|plan|b2');

// legacy_from SESSION: SESSION's worktree run in the primary, moved to the legacy path
async function legacyFrom(s) {
  await ar(REPO, s, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
  fs.renameSync(runStateFile(REPO, s), `${REPO}/${STATE}/sdd/auto-run.json`);
  fs.rmSync(RD, { recursive: true, force: true });
}
mk('legacy-a9');
await legacyFrom('qa09-1');
let LF = `${REPO}/${STATE}/sdd/auto-run.json`;
await ar(REPO, 'qa09-1', 'status');
check('status by the bound session reads the legacy file', `${ST}|${(OUT + ERR).includes(`${SP}/one-design.md`) ? 'spec' : ''}`, '0|spec');
await ar(REPO, 'qa09-1', 'ruling', 'add', 'legacy ruling');
check('ruling add acts on the legacy file in place',
  `${ST}|${(json(LF)?.rulings ?? []).join(',')}|${exists(RD) ? 'dir' : 'nodir'}`, '0|legacy ruling|nodir');
await ar(REPO, 'qa09-1', 'phase', 'plan');
check('phase plan acts on the legacy file in place', `${ST}|${jf(LF, 'phase')}|${exists(RD) ? 'dir' : 'nodir'}`, '0|plan|nodir');
await ar(REPO, 'qa09-1', 'stop', '--reason', 'qa-stop');
check('stop acts on the legacy file in place', `${ST}|${jf(LF, 'active')}|${jf(LF, 'stopped')}|${exists(RD) ? 'dir' : 'nodir'}`, '0|false|qa-stop|nodir');

mk('legacy-a9b');
await legacyFrom('qa09-3');
LF = `${REPO}/${STATE}/sdd/auto-run.json`;
before = content(LF);
await ar(REPO, 'qa09-4', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
check("a second session's worktree start in the primary exits 0, creates a run file and leaves the legacy file's bytes",
  `${ST}|${nfiles(REPO)}|${content(LF) === before ? 'same' : 'changed'}`, '0|1|same');

mk('a10');
await ar(REPO, 'qa10-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
await ar(W1, 'qa10-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
await ar(REPO, 'qa10-1', 'phase', 'plan');
await ar(REPO, 'qa10-1', 'attach', '--plan', PL);
await ar(W2, 'qa10-1', 'phase', 'execute');
await ar(W2, 'qa10-1', 'task-complete');
await ar(REPO, 'qa10-1', 'ruling', 'add', 'x');
await ar(REPO, 'qa10-1', 'decision', 'add', '--id', 'd1', '--question', 'q');
await ar(REPO, 'qa10-3', 'total', 'holds');
await ar(REPO, 'qa10-3', 'stop', '--stale');
await ar(REPO, 'qa10-1', 'stop', '--reason', 'qa-stop');
await ar(W2, 'qa10-1', 'resume');
await ar(REPO, 'qa10-1', 'start', '--spec', `${SP}/three-design.md`, '--force');
await ar(REPO, 'qa10-4', 'start', '--spec', `${SP}/four-design.md`, '--isolation', 'worktree');
beat('qa10-4', 200);
await ar(REPO, 'qa10-3', 'stop', '--stale');
await ar(REPO, 'qa10-3', 'list');
await ar(REPO, 'qa10-3', 'counters');
await ar(REPO, 'qa10-3', 'pending');
fl(REPO, 'qa10-1', 'take');
fl(REPO, 'qa10-1', 'release');
check('no command created the legacy file',
  `${exists(`${REPO}/${STATE}/sdd/auto-run.json`) ? 'legacy' : 'none'}|${exists(RD) ? 'dir' : ''}`, 'none|dir');

mk('a11');
await ar(W1, 'qa11-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place');
r1 = rid(REPO, 'qa11-1');
await ar(W1, 'qa11-1', 'stop', '--reason', 'qa-one');
await ar(W2, 'qa11-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
r2 = rid(REPO, 'qa11-2');
await ar(W2, 'qa11-2', 'stop', '--reason', 'qa-two');
await ar(REPO, 'qa11-3', 'resume');
check('resume from a checkout that is neither workspace exits 4 and lists both runs',
  `${ST}|${(OUT + ERR).includes(r1) ? 'one' : ''}|${(OUT + ERR).includes(r2) ? 'two' : ''}|${jf(rp(REPO, r1), 'active')}|${jf(rp(REPO, r2), 'active')}`,
  '4|one|two|false|false');
await ar(W1, 'qa11-3', 'resume');
check('resume from the workspace of one resumes that one',
  `${ST}|${jf(rp(REPO, r1), 'active')}|${jf(rp(REPO, r1), 'session')}|${jf(rp(REPO, r2), 'active')}`, '0|true|qa11-3|false');
await ar(W1, 'qa11-3', 'stop', '--reason', 'qa-three');
await ar(REPO, 'qa11-3', 'resume', '--run', r2);
check('resume --run resumes the named run',
  `${ST}|${jf(rp(REPO, r2), 'active')}|${jf(rp(REPO, r2), 'session')}|${jf(rp(REPO, r1), 'active')}`, '0|true|qa11-3|false');

mk('a12');
await ar(REPO, 'qa12-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
r1 = rid(REPO, 'qa12-1');
await ar(W1, 'qa12-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
r2 = rid(REPO, 'qa12-2');
await ar(REPO, 'qa12-3', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'worktree');
r3 = rid(REPO, 'qa12-3');
await ar(W2, 'qa12-4', 'start', '--spec', `${SP}/four-design.md`, '--isolation', 'in-place');
r4 = rid(REPO, 'qa12-4');
await ar(W2, 'qa12-4', 'stop', '--reason', 'qa-four');
beat('qa12-1', 200);
beat('qa12-2', 200);
b3 = runck(REPO, r3);
b4 = runck(REPO, r4);
await ar(REPO, 'qa12-5', 'stop', '--stale');
check('stop --stale stops every run whose owner is gone and prints each',
  `${ST}|${jf(rp(REPO, r1), 'active')}|${jf(rp(REPO, r2), 'active')}|${OUT.includes(r1) && OUT.includes(r2) ? 'both' : ''}|${OUT.includes(r3) ? 'livelisted' : ''}`,
  '0|false|false|both|');
check('stop --stale leaves the run whose owner lives and the stopped run as they were',
  `${jf(rp(REPO, r3), 'active')}|${runck(REPO, r3) === b3 ? 'b3' : 'changed'}|${runck(REPO, r4) === b4 ? 'b4' : 'changed'}`, 'true|b3|b4');
await ar(REPO, 'qa12-5', 'stop', '--stale');
check('stop --stale exits 3 when no owner is gone', `${ST}|${jf(rp(REPO, r3), 'active')}`, '3|true');

mk('a13');
await ar(REPO, 'qa13-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
r1 = rid(REPO, 'qa13-1');
await ar(REPO, 'qa13-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
r2 = rid(REPO, 'qa13-2');
for (const r of [r1, r2]) edit(rp(REPO, r), (v) => ({ ...v, rebind: true, pending: 'clear' }));
b2 = runck(REPO, r2);
await ar(REPO, 'qa13-x', 'rebind', '--to', 'qa13-x');
check('rebind without --run exits 2 and changes no run', `${ST}|${runck(REPO, r2) === b2 ? 'b2' : 'changed'}|${jf(rp(REPO, r1), 'session')}`, '2|b2|qa13-1');
await ar(REPO, 'qa13-x', 'rebind', '--to', 'qa13-x', '--run', r1);
check('rebind --to X --run R binds R to X and leaves the other run waiting',
  `${ST}|${jf(rp(REPO, r1), 'session')}|${jf(rp(REPO, r2), 'session')}|${jf(rp(REPO, r2), 'rebind')}|${runck(REPO, r2) === b2 ? 'b2' : 'changed'}`,
  '0|qa13-x|qa13-2|true|b2');

mk('a14');
await ar(REPO, 'qa14-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
r1 = rid(REPO, 'qa14-1');
await ar(W1, 'qa14-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
r2 = rid(REPO, 'qa14-2');
await ar(W2, 'qa14-3', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'in-place');
r3 = rid(REPO, 'qa14-3');
await ar(W2, 'qa14-3', 'stop');
await ar(REPO, 'qa14-4', 'start', '--spec', `${SP}/four-design.md`, '--isolation', 'worktree');
r4 = rid(REPO, 'qa14-4');
await ar(REPO, 'qa14-4', 'stop', '--reason', 'qa-four');
beat('qa14-2', 200);
await ar(REPO, 'qa14-9', 'list');
const lineOf = (needle) => lines(OUT).find((l) => l.includes(needle)) ?? '';
check('list exits 0 and prints one line per run', `${ST}|${grepC(OUT, /./)}`, '0|4');
check("the active worktree run's line", inOrder(lineOf(r1), r1, 'active', 'spec', 'worktree', 'qa14-1', 'live', 'none', `${SP}/one-design.md`), 'yes');
check("the gone in-place run's line names its workspace",
  inOrder(lineOf(r2), r2, 'active', 'spec', 'in-place', 'qa14-2', 'gone', top(W1), `${SP}/two-design.md`), 'yes');
check('a run stopped with no reason is finished', inOrder(lineOf(r3), r3, 'finished', 'spec', 'in-place', 'qa14-3', top(W2), `${SP}/three-design.md`), 'yes');
check('a run stopped with a reason is stopped', inOrder(lineOf(r4), r4, 'stopped', 'spec', 'worktree', 'qa14-4', 'none', `${SP}/four-design.md`), 'yes');

mk('legacy-a14b');
await ar(REPO, 'qa14-5', 'list');
check('list prints nothing and exits 0 when there is no run', `${ST}|${OUT}`, '0|');
await ar(REPO, 'qa14-6', 'start', '--spec', `${SP}/five-design.md`, '--isolation', 'worktree');
{
  const v = json(runStateFile(REPO, 'qa14-6'));
  delete v.runId;
  write(`${REPO}/${STATE}/sdd/auto-run.json`, `${JSON.stringify(v, null, 2)}\n`);
  fs.rmSync(RD, { recursive: true, force: true });
}
await ar(REPO, 'qa14-5', 'list');
check('the legacy file without a run id is listed as legacy',
  `${ST}|${inOrder(OUT, 'legacy', 'active', 'spec', 'worktree', 'qa14-6', `${SP}/five-design.md`)}|${grepC(OUT, /./)}`, '0|yes|1');

mk('a16');
{
  const ids = [];
  for (let i = 1; i <= 9; i++) {
    await ar(REPO, `qa16-${i}`, 'start', '--spec', `${SP}/s${i}-design.md`, '--isolation', 'worktree');
    ids[i] = rid(REPO, `qa16-${i}`);
  }
  for (let i = 1; i <= 8; i++) await ar(REPO, `qa16-${i}`, 'stop'); // finished: no reason
  for (let i = 3; i <= 8; i++) edit(rp(REPO, ids[i]), (v) => ({ ...v, stopped: 'qa-reason' })); // stopped with a reason
  ageRun(REPO, ids[1], 2 * DAY); // finished 2 days ago: deleted
  ageRun(REPO, ids[2], 20 * 3600); // finished 20 hours ago: kept
  ageRun(REPO, ids[3], 31 * DAY); // stopped 31 days ago: deleted
  ageRun(REPO, ids[4], 29 * DAY); // stopped 29 days ago: kept
  ageRun(REPO, ids[5], 2 * DAY); // stopped 2 days ago: kept
  const noStoppedAt = (id, fn = (v) => v) => edit(rp(REPO, id), (v) => {
    const w = fn({ ...v });
    delete w.stoppedAt;
    return w;
  });
  noStoppedAt(ids[6]);
  touch(rp(REPO, ids[6]), now() - 31 * DAY); // no stoppedAt: modification time 31 days: deleted
  noStoppedAt(ids[7]);
  touch(rp(REPO, ids[7]), now() - 29 * DAY); // modification time 29 days: kept
  noStoppedAt(ids[8], (v) => ({ ...v, stopped: null }));
  touch(rp(REPO, ids[8]), now() - 3 * DAY); // finished, no stoppedAt, modified 3 days ago: deleted
  touch(rp(REPO, ids[9]), now() - 40 * DAY); // an active run of a live owner, old file: kept
  await ar(REPO, 'qa16-new', 'start', '--spec', `${SP}/new-design.md`, '--isolation', 'worktree');
  st = ST;
  const have = (id) => (exists(rp(REPO, id)) ? 'y' : 'n');
  check('a start deletes runs that finished over a day ago or stopped with a reason over 30 days ago',
    `${st}|${have(ids[1])}|${have(ids[3])}|${have(ids[6])}|${have(ids[8])}`, '0|n|n|n|n');
  check('a start keeps active runs and runs that ended later',
    `${have(ids[2])}|${have(ids[4])}|${have(ids[5])}|${have(ids[7])}|${have(ids[9])}|${have(rid(REPO, 'qa16-new'))}`, 'y|y|y|y|y|y');
}

mk('a20');
git('-C', REPO, 'branch', 'dev');
for (const [p1, p2] of [['main', 'dev'], ['dev', 'main'], ['main', 'main']]) {
  fl(REPO, 'qa20-1', 'take', '--plan', 'docs/dagents/plans/p1.md', '--base', p1);
  s1 = ST;
  fl(REPO, 'qa20-2', 'take', '--wait', '0', '--plan', 'docs/dagents/plans/p2.md', '--base', p2);
  s2 = ST;
  msg = OUT + ERR;
  check(`the second session's take exits 4 and names the holder and its plan (bases ${p1} / ${p2})`,
    `${s1}|${s2}|${msg.includes('qa20-1') ? 'holder' : ''}|${msg.includes('docs/dagents/plans/p1.md') ? 'plan' : ''}`, '0|4|holder|plan');
  fl(REPO, 'qa20-1', 'release');
  fl(REPO, 'qa20-2', 'take', '--plan', 'docs/dagents/plans/p2.md', '--base', p2);
  check(`after release the second take exits 0 (bases ${p1} / ${p2})`, `${ST}|${lockf('holder').replace(/\n/g, '')}`, '0|{"kind":"session","id":"qa20-2"}');
  fl(REPO, 'qa20-2', 'release');
}
fl(REPO, 'qa20-1', 'take');
fl(REPO, 'qa20-2', 'take', '--wait', '0');
s2 = ST;
beat('qa20-1', 200);
fl(REPO, 'qa20-2', 'take');
check('once the holder is gone the second take exits 0', `${s2}|${ST}|${lockf('session')}`, '4|0|qa20-2');

// A release one second from now, beside the call the test makes.
const releaseSoon = (session) => hold('bash', ['-c', 'sleep 1; cd "$1" && bash "$2" --session "$3" release >/dev/null 2>&1', '_', REPO, `${PROOT}/scripts/finish-lock`, session]);

mk('a21');
fl(REPO, 'qa21-1', 'take');
{
  const rel = releaseSoon('qa21-1');
  t0 = now();
  fl(REPO, 'qa21-2', 'take', '--wait', '20');
  st = ST;
  t1 = now();
  await rel.done;
}
check('take --wait 20 exits 0 within 20 seconds when the holder releases meanwhile', `${st}|${t1 - t0 <= 20 ? 'in-time' : ''}|${lockf('session')}`, '0|in-time|qa21-2');
fl(REPO, 'qa21-2', 'release');

await ar(REPO, 'qa21-3', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
fl(REPO, 'qa21-3', 'take');
const held = lockstate();
await ar(REPO, 'qa21-3', 'stop', '--reason', 'qa-stop');
fl(REPO, 'qa21-3', 'status');
check('auto-run stop releases a held lock of its run whose base has not moved', `${held}|${lockstate()}|${OUT}`, 'held|none|finish-lock: free');

for (const iso1 of ['in-place', 'worktree']) {
  for (const phase of ['spec', 'execute']) {
    mk(`a27-${iso1}-${phase}`);
    sess();
    await ar(W1, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', iso1);
    if (phase === 'execute') {
      if (iso1 === 'in-place') await inplaceExec(W1, S1, 'run27');
      else {
        await ar(W1, S1, 'phase', 'plan');
        await ar(W1, S1, 'attach', '--plan', PL);
        await ar(W1, S1, 'phase', 'execute');
      }
    }
    for (const iso2 of ['in-place', 'worktree']) {
      before = allck(REPO);
      await ar(W1, S2, 'start', '--spec', `${SP}/two-design.md`, '--isolation', iso2);
      check(`a second ${iso2} start in the worktree exits 4 beside a live ${iso1} run in its ${phase} phase`,
        `${ST}|${nfiles(REPO)}|${allck(REPO) === before ? 'same' : 'changed'}`, '4|1|same');
    }
  }
}

mk('a28');
await ar(REPO, 'qa28-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place');
fl(REPO, 'qa28-2', 'take');
{
  const st2 = ST;
  const l2 = lockstate();
  fl(REPO, 'qa28-1', 'take');
  check("take exits 4 while the primary is another live run's workspace, and 0 for that run itself", `${st2}|${l2}|${ST}|${lockstate()}`, '4|none|0|held');
}
fl(REPO, 'qa28-1', 'release');
await ar(REPO, 'qa28-1', 'stop', '--reason', 'qa-stop');

mk('a28b');
fl(REPO, 'qa28-3', 'take');
await ar(REPO, 'qa28-4', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
s1 = ST;
await ar(REPO, 'qa28-4', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place', '--force');
s2 = ST;
check('an in-place start in the primary exits 4, with or without --force, while another session holds a held lock',
  `${s1}|${s2}|${nfiles(REPO)}|${lockstate()}`, '4|4|0|held');

mk('a29');
await ar(REPO, 'qa29-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
fl(REPO, 'qa29-1', 'take', '--plan', 'docs/dagents/plans/p1.md');
{
  const head = crTrim(git('-C', REPO, 'rev-parse', 'HEAD'));
  fl(REPO, 'qa29-1', 'fail');
  const sf = ST;
  t0 = now();
  fl(REPO, 'qa29-2', 'take', '--wait', '40');
  s2 = ST;
  msg = OUT + ERR;
  t1 = now();
  check('after fail another session\'s take exits 5 at once and prints the plan and the failed head',
    `${sf}|${s2}|${t1 - t0 < 30 ? 'at-once' : ''}|${msg.includes('docs/dagents/plans/p1.md') ? 'plan' : ''}|${msg.includes(head.slice(0, 7)) ? 'head' : ''}|${lockstate()}`,
    '0|5|at-once|plan|head|failed');
}
before = lockck();
await ar(REPO, 'qa29-1', 'stop', '--reason', 'qa-stop');
check('auto-run stop by the holder leaves the failed lock as it is', `${lockck() === before ? 'same' : 'changed'}|${lockstate()}`, 'same|failed');
fl(REPO, 'qa29-3', 'clear');
check('clear removes a failed lock from any session', `${ST}|${lockstate()}`, '0|none');
fl(REPO, 'qa29-4', 'take');
fl(REPO, 'qa29-5', 'clear');
check('clear on a held lock exits 4 and leaves it', `${ST}|${lockstate()}`, '4|held');

mk('a30');
await ar(REPO, 'qa30-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
r1 = rid(REPO, 'qa30-1');
fl(REPO, 'qa30-1', 'take');
{
  const bh = lockf('baseHead');
  pb = lockf('primaryBranch');
  git('-C', REPO, 'checkout', '-q', '-b', 'other');
  git('-C', REPO, 'commit', '-q', '--allow-empty', '-m', 'moved');
  edit(rp(REPO, r1), (v) => ({ ...v, rebind: true, pending: 'clear' }));
  await ar(REPO, 'qa30-new', 'rebind', '--to', 'qa30-new', '--run', r1);
  const sr = ST;
  fl(REPO, 'qa30-new', 'take');
  check('a run rebound to a new session still holds the lock: take exits 0 and keeps baseHead and primaryBranch',
    `${sr}|${ST}|${lockf('baseHead')}|${lockf('primaryBranch')}|${lockstate()}`, `0|0|${bh}|${pb}|held`);
}
fl(REPO, 'qa30-new', 'release');
check('release from the new session removes the lock', `${ST}|${lockstate()}`, '0|none');

mk('a31');
fl(REPO, 'qa31-1', 'take');
before = lockck();
fl(W1, 'qa31-2', 'with', '--', 'touch', `${TMP}/a31-wt`);
st = ST;
check('with runs COMMAND at once in a linked worktree beside another holder, leaving the lock',
  `${st}|${exists(`${TMP}/a31-wt`) ? 'ran' : ''}|${lockck() === before ? 'same' : 'changed'}`, '0|ran|same');
fl(W1, 'qa31-2', 'with', '--', 'bash', '-c', 'exit 3');
check("with exits with COMMAND's status", ST, '3');
fl(REPO, 'qa31-1', 'with', '--', 'touch', `${TMP}/a31-mine`);
st = ST;
check('with runs COMMAND when the caller holds the lock, which stays held',
  `${st}|${exists(`${TMP}/a31-mine`) ? 'ran' : ''}|${lockstate()}|${lockf('session')}`, '0|ran|held|qa31-1');
t0 = now();
fl(REPO, 'qa31-2', 'with', '--wait', '2', '--', 'touch', `${TMP}/a31-wait`);
st = ST;
msg = OUT + ERR;
t1 = now();
check('in the primary with another holder, with waits, exits 4 and does not run COMMAND',
  `${st}|${exists(`${TMP}/a31-wait`) ? 'ran' : 'not-run'}|${t1 - t0 >= 2 ? 'waited' : ''}|${msg.includes('qa31-1') ? 'holder' : ''}|${lockf('session')}`,
  '4|not-run|waited|holder|qa31-1');
{
  const rel = releaseSoon('qa31-1');
  t0 = now();
  fl(REPO, 'qa31-2', 'with', '--wait', '20', '--', 'touch', `${TMP}/a31-after`);
  st = ST;
  t1 = now();
  await rel.done;
}
check('with takes the lock when the holder releases, runs COMMAND and releases the lock it took',
  `${st}|${exists(`${TMP}/a31-after`) ? 'ran' : ''}|${t1 - t0 <= 20 ? 'in-time' : ''}|${lockstate()}`, '0|ran|in-time|none');

fl(REPO, 'qa31-3', 'take');
fl(REPO, 'qa31-3', 'fail');
fl(REPO, 'qa31-4', 'with', '--', 'touch', `${TMP}/a31-failed`);
st = ST;
check('with runs COMMAND at once on a failed lock, in the primary', `${st}|${exists(`${TMP}/a31-failed`) ? 'ran' : ''}|${lockstate()}`, '0|ran|failed');

// The processes pending starts are counted: these calls run the wrapper.
for (const prog of ['git', 'node']) {
  const real = trim(sh(`command -v ${prog}`).stdout);
  if (!real) continue;
  write(`${TMP}/procbin/${prog}`, `#!/usr/bin/env bash\necho x >> "${TMP}/proc-count"\nexec "${real}" "$@"\n`);
  fs.chmodSync(`${TMP}/procbin/${prog}`, 0o755);
}
// count_starts DIR SESSION: how many git and node processes pending starts
const countStarts = (d, s) => {
  write(`${TMP}/proc-count`, '');
  beat(s);
  sh('procbin=$1; if command -v cygpath >/dev/null 2>&1; then procbin=$(cygpath -u "$procbin"); fi\n'
    + 'cd "$2" && PATH="$procbin:$PATH" timeout 60 bash "$3" --session "$4" pending >/dev/null 2>&1', [`${TMP}/procbin`, d, AR, s]);
  return grepC(read(`${TMP}/proc-count`), (l) => l.includes('x'));
};
mk('a32a');
sess();
await ar(REPO, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
const m1 = countStarts(REPO, S1);
mk('a32b');
sess();
await ar(REPO, S1, 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
{
  const src = json(runStateFile(REPO, S1));
  for (let i = 1; i <= 19; i++) {
    const id = `170000000${i}-${i}-${i}`;
    write(`${RD}/${id}.json`, `${JSON.stringify({ ...src, runId: id, session: `${S2}-o${i}` }, null, 2)}\n`);
    beat(`${S2}-o${i}`);
  }
}
const m20 = countStarts(REPO, S1);
check('pending starts the same number of git and node processes with one run file and with twenty',
  `${nfiles(REPO)}|${m1 > 0 && m1 === m20 ? 'bounded' : ''}`, '20|bounded');

mk('a33s');
fl(REPO, 'qa33-5', 'status');
check('status prints finish-lock: free when there is no lock', `${ST}|${OUT}`, '0|finish-lock: free');
await ar(REPO, 'qa33-5', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
r5 = rid(REPO, 'qa33-5');
fl(REPO, 'qa33-5', 'take', '--plan', 'docs/dagents/plans/p5.md', '--base', 'main');
fl(REPO, 'qa33-6', 'status');
{
  const stripped = OUT.split(r5).join('');
  check('status of a held lock prints the holder, plan, base, state, liveness and an age',
    `${ST}|${hasAll(OUT, r5, 'docs/dagents/plans/p5.md', 'main', 'held', 'live')}|${grepC(stripped, /[0-9]+ ?(s|sec|m|min|h)\b/)}`, '0|yes|1');
}
beat('qa33-5', 200);
fl(REPO, 'qa33-6', 'status');
check('status names a gone holder', OUT.includes('gone') ? 'gone' : '', 'gone');
beat('qa33-5');
fl(REPO, 'qa33-5', 'fail');
fl(REPO, 'qa33-6', 'status');
check('status of a failed lock says failed', `${ST}|${OUT.includes('failed') ? 'failed' : ''}`, '0|failed');

mk('a35');
await ar(W1, 'qa35-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place');
r1 = rid(REPO, 'qa35-1');
await ar(W1, 'qa35-1', 'stop', '--reason', 'qa-stop');
await ar(W1, 'qa35-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
r2 = rid(REPO, 'qa35-2');
await ar(W1, 'qa35-3', 'resume', '--run', r1);
check("resume exits 4 while the run's workspace is another live run's workspace, naming it",
  `${ST}|${(OUT + ERR).includes(r2) ? 'named' : ''}|${jf(rp(REPO, r1), 'active')}`, '4|named|false');
await ar(REPO, 'qa35-3', 'resume', '--run', r1);
check('the same refusal from another checkout', `${ST}|${jf(rp(REPO, r1), 'active')}`, '4|false');
await ar(W1, 'qa35-2', 'stop', '--reason', 'qa-stop');
await ar(W1, 'qa35-3', 'resume', '--run', r1);
check('resume exits 0 once that run stopped', `${ST}|${jf(rp(REPO, r1), 'active')}`, '0|true');

mk('a35b');
await ar(REPO, 'qa35-4', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
r4 = rid(REPO, 'qa35-4');
await ar(REPO, 'qa35-4', 'stop', '--reason', 'qa-stop');
await ar(REPO, 'qa35-5', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'in-place');
r5 = rid(REPO, 'qa35-5');
await ar(REPO, 'qa35-6', 'resume', '--run', r4);
check("resume exits 4 while the run's home, with no workspace, is another live run's workspace",
  `${ST}|${(OUT + ERR).includes(r5) ? 'named' : ''}|${jf(rp(REPO, r4), 'active')}`, '4|named|false');

mk('a35c');
await ar(REPO, 'qa35-7', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'in-place');
r7 = rid(REPO, 'qa35-7');
await ar(REPO, 'qa35-7', 'stop', '--reason', 'qa-stop');
fl(REPO, 'qa35-8', 'take');
await ar(REPO, 'qa35-9', 'resume', '--run', r7);
check('resume of an in-place run whose home is the primary exits 4 while another session holds a held lock', `${ST}|${jf(rp(REPO, r7), 'active')}`, '4|false');
fl(REPO, 'qa35-8', 'release');
await ar(REPO, 'qa35-9', 'resume', '--run', r7);
check('resume exits 0 once the lock is released', `${ST}|${jf(rp(REPO, r7), 'active')}`, '0|true');

// The lock state after each way a run's holding of it ends.
mk('a36');
{
  const commitFile = (name, text, message) => {
    write(`${REPO}/${name}`, text);
    git('-C', REPO, 'add', name);
    git('-C', REPO, 'commit', '-q', '-m', message);
  };
  const merging = () => (exists(`${crTrim(git('-C', REPO, 'rev-parse', '--absolute-git-dir'))}/MERGE_HEAD`) ? 'merging' : 'not-merging');
  git('-C', REPO, 'checkout', '-q', '-b', 'side');
  commitFile('x.txt', 'x\n', 'side');
  git('-C', REPO, 'checkout', '-q', 'main');
  commitFile('y.txt', 'y\n', 'main-y');

  await ar(REPO, 'qa36-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
  fl(REPO, 'qa36-1', 'take');
  git('-C', REPO, 'commit', '-q', '--allow-empty', '-m', 'moved');
  await ar(REPO, 'qa36-1', 'stop', '--reason', 'qa-stop');
  check('stop with the base moved since the take leaves the lock failed', lockstate(), 'failed');
  fl(REPO, 'qa36-9', 'clear');

  await ar(REPO, 'qa36-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
  fl(REPO, 'qa36-2', 'take');
  gitTry('-C', REPO, 'merge', '--no-commit', '--no-ff', 'side');
  let m = merging();
  await ar(REPO, 'qa36-2', 'stop', '--reason', 'qa-stop');
  check('stop with a merge in progress in the primary leaves the lock failed', `${m}|${lockstate()}`, 'merging|failed');
  gitTry('-C', REPO, 'merge', '--abort');
  fl(REPO, 'qa36-9', 'clear');

  await ar(REPO, 'qa36-3', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'worktree');
  fl(REPO, 'qa36-3', 'take');
  beat('qa36-3', 200);
  git('-C', REPO, 'commit', '-q', '--allow-empty', '-m', 'moved-again');
  fl(REPO, 'qa36-4', 'take');
  check('a take over a gone holder whose base moved exits 5 and the lock is failed', `${ST}|${lockstate()}`, '5|failed');
  fl(REPO, 'qa36-9', 'clear');

  await ar(REPO, 'qa36-5', 'start', '--spec', `${SP}/five-design.md`, '--isolation', 'worktree');
  fl(REPO, 'qa36-5', 'take');
  gitTry('-C', REPO, 'merge', '--no-commit', '--no-ff', 'side');
  m = merging();
  beat('qa36-5', 200);
  fl(REPO, 'qa36-6', 'take');
  check('a take over a gone holder with a merge in progress exits 5 and the lock is failed', `${m}|${ST}|${lockstate()}`, 'merging|5|failed');
  gitTry('-C', REPO, 'merge', '--abort');
  fl(REPO, 'qa36-9', 'clear');

  await ar(REPO, 'qa36-7', 'start', '--spec', `${SP}/seven-design.md`, '--isolation', 'worktree');
  fl(REPO, 'qa36-7', 'take');
  await ar(REPO, 'qa36-7', 'stop', '--reason', 'qa-stop');
  check('stop with the base unmoved, no merge in progress and the primary on primaryBranch frees the lock', lockstate(), 'none');

  await ar(REPO, 'qa36-8', 'start', '--spec', `${SP}/eight-design.md`, '--isolation', 'worktree');
  fl(REPO, 'qa36-8', 'take');
  beat('qa36-8', 200);
  fl(REPO, 'qa36-9', 'take');
  check('a take over a gone holder in that clean state exits 0 and the caller holds the lock', `${ST}|${lockf('session')}|${lockstate()}`, '0|qa36-9|held');
}

mk('a38');
fl(REPO, 'qa38-1', 'take');
pb = lockf('primaryBranch');
git('-C', REPO, 'checkout', '-q', '-b', 'other');
await ar(REPO, 'qa38-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
st = ST;
check('a start in the primary during a held lock records the branch the lock recorded as its base',
  `${st}|${pb}|${jf(rp(REPO, rid(REPO, 'qa38-2')), 'base')}`, '0|main|main');
mk('a38b');
git('-C', REPO, 'checkout', '-q', '-b', 'other');
await ar(REPO, 'qa38-3', 'start', '--spec', `${SP}/three-design.md`, '--isolation', 'worktree');
check('with no held lock the base is the branch HEAD is on', `${ST}|${jf(rp(REPO, rid(REPO, 'qa38-3')), 'base')}`, '0|other');

mk('a39');
await ar(REPO, 'qa39-1', 'start', '--spec', `${SP}/one-design.md`, '--isolation', 'worktree');
fl(REPO, 'qa39-1', 'take');
pb = lockf('primaryBranch');
git('-C', REPO, 'checkout', '-q', '-b', 'other');
await ar(REPO, 'qa39-1', 'stop', '--reason', 'qa-stop');
check('stop with the primary off primaryBranch leaves the lock failed even with the base unmoved', `${pb}|${lockstate()}`, 'main|failed');
for (const iso of ['worktree', 'in-place']) {
  await ar(REPO, 'qa39-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', iso);
  s1 = ST;
  await ar(REPO, 'qa39-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', iso, '--force');
  s2 = ST;
  check(`start (${iso}) in the primary exits 4 with or without --force while the lock is failed and the primary is elsewhere`,
    `${s1}|${s2}|${nfiles(REPO)}`, '4|4|1');
}
fl(REPO, 'qa39-2', 'with', '--wait', '0', '--', 'touch', `${TMP}/a39-marker`);
check('finish-lock with in the primary does not run COMMAND', `${exists(`${TMP}/a39-marker`) ? 'ran' : 'not-run'}|${ST}`, 'not-run|4');
git('-C', REPO, 'checkout', '-q', 'main');
await ar(REPO, 'qa39-2', 'start', '--spec', `${SP}/two-design.md`, '--isolation', 'worktree');
check('once the primary is back on P, start goes through', ST, '0');
fl(REPO, 'qa39-2', 'with', '--wait', '0', '--', 'touch', `${TMP}/a39-marker`);
check('and finish-lock with runs COMMAND', `${ST}|${exists(`${TMP}/a39-marker`) ? 'ran' : 'not-run'}`, '0|ran');

// --- across every repository the suite built ---
{
  let stray = '';
  const isDir = (p) => fs.existsSync(p) && fs.statSync(p).isDirectory();
  for (const name of fs.readdirSync(TMP).sort()) {
    const d = `${TMP}/${name}/`;
    if (name.startsWith('.') || !isDir(`${TMP}/${name}`) || d.includes('legacy-')) continue;
    if (isDir(`${d}.git`) && exists(`${d}${STATE}/sdd/auto-run.json`)) stray += ` ${d}`;
  }
  check('no test repository, apart from the two that built a legacy file by hand, holds an auto-run.json', stray, '');
}

await teardown();
