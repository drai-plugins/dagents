// Stopping runs whose session is gone, cd-prefix, starting a run in a lane, and
// how many processes the short commands start.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PLUGINS = {
  dagents: { name: 'dagents', root: join(ROOT, 'plugins/dagents'), state: '.dagents', docs: 'docs/dagents', now: 'DAGENTS_NOW', nosettings: 'DAGENTS_NO_SETTINGS' },
};
const BOTH = Object.values(PLUGINS);
const NOW = 1700000000;
const clock = () => Math.floor(Date.now() / 1000);
const REAL_NODE = process.execPath;
const REAL_JQ = spawnSync('bash', ['-c', 'command -v jq'], { encoding: 'utf8' }).stdout.trim();
const BASH = 'bash';
const lines = text => text.split('\n').filter(l => l !== '');

function cleanEnv(extra = {}) {
  const env = {};
  for (const name of ['PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'TERM', 'SYSTEMROOT', 'PATHEXT', 'TEMP', 'TMP']) if (process.env[name] !== undefined) env[name] = process.env[name];
  return { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', ...extra };
}

const version = p => JSON.parse(readFileSync(join(p.root, '.claude-plugin/plugin.json'), 'utf8')).version;
const safe = sid => sid.replace(/[^A-Za-z0-9]/g, '-');

// A repository on main with one commit and a HOME of its own.
function world(t, p, { pinned = false, env = {} } = {}) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'npmg-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'home');
  const repo = join(dir, 'repo');
  mkdirSync(home, { recursive: true });
  const base = { HOME: home, [p.nosettings]: '1' };
  if (pinned) base[p.now] = String(NOW);
  const w = { p, dir, home, repo, env: cleanEnv({ ...base, ...env }) };
  spawnSync('git', ['init', '-q', '-b', 'main', repo], { env: w.env, timeout: 30000 });
  spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo, env: w.env, timeout: 30000 });
  w.git = (args, cwd = repo) => spawnSync('git', args, { cwd, env: w.env, encoding: 'utf8', timeout: 30000 });
  w.runs = join(repo, p.state, 'sdd/auto-run');
  w.sessions = join(home, '.claude', p.name, 'sessions');
  w.beats = join(w.sessions, 'cockpit');
  w.spec = `${p.docs}/specs/2026-12-06-widget-design.md`;
  w.script = (name, args = [], o = {}) => spawnSync(BASH, [join(p.root, 'scripts', name), ...args], {
    cwd: o.cwd ?? repo, env: { ...w.env, ...(o.env ?? {}) }, input: o.input ?? '', encoding: 'utf8', timeout: o.timeout ?? 120000, maxBuffer: 64 * 1024 * 1024,
  });
  w.ar = (session, args, o = {}) => w.script('auto-run', session ? ['--session', session, ...args] : args, o);
  w.runFile = id => join(w.runs, `${id}.json`);
  w.read = id => JSON.parse(readFileSync(w.runFile(id), 'utf8'));
  w.run = (id, session, extra = {}) => {
    mkdirSync(w.runs, { recursive: true });
    const body = {
      active: true, session, runId: id, rebind: false, stopped: null, startedAt: '2026-12-04T10:00:00Z', spec: w.spec, plan: null, register: null,
      base: 'main', phase: 'execute', regime: 'normal', pending: null, resumePrompt: null, launch: null, failures: 0, compactions: 0, resumes: 0,
      decisions: [], rulings: [], setupDue: false, stalls: 0, stalledAt: null, compactionsSinceTask: 0, progressMark: null, compactionsSinceProgress: 0,
      totals: {}, isolation: 'in-place', branch: null, branchBase: null, carried: null, startCheckout: null, workspace: repo, version: version(p), root: p.root, ...extra,
    };
    writeFileSync(w.runFile(id), JSON.stringify(body, null, 2));
    return w.runFile(id);
  };
  // A cockpit beat `age` seconds before `at` (the clock by default); `ended` is the age of an ended marker.
  w.beat = (sid, age, { ended, raw, at = pinned ? NOW : clock() } = {}) => {
    mkdirSync(w.beats, { recursive: true });
    const file = join(w.beats, safe(sid));
    if (raw !== undefined) writeFileSync(file, raw);
    else if (ended !== undefined) writeFileSync(file, `${at - age}\nended ${clock() - ended}\n`);
    else writeFileSync(file, `${at - age}\n`);
    return file;
  };
  w.record = (sid, extra) => {
    mkdirSync(join(w.sessions, 'by-id'), { recursive: true });
    writeFileSync(join(w.sessions, 'by-id', `${sid}.json`), JSON.stringify(extra));
  };
  w.age = (file, secondsAgo) => { const at = clock() - secondsAgo; utimesSync(file, at, at); };
  return w;
}

// path -> content of every file under DIRS (relative to the world).
function snapshot(w, ...dirs) {
  const out = new Map();
  const walk = d => {
    let names;
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      const f = join(d, n);
      let st;
      try { st = statSync(f); } catch { continue; }
      if (st.isDirectory()) walk(f);
      else out.set(relative(w.dir, f), readFileSync(f, 'utf8'));
    }
  };
  for (const d of dirs) walk(d);
  return out;
}
const mask = (w, text) => text.split(w.dir).join('@');

// A repository with a dead owner (31 minutes), a gone owner (200 s), a live
// one, an unreadable beat, a run with decisions, rulings and control
// characters, and the caller's own run whose beat is the oldest.
function staleSetup(w) {
  w.run('r-dead', 's-dead', { startedAt: '2026-12-04T10:00:01Z' });
  w.beat('s-dead', 31 * 60);
  w.run('r-gone', 's-gone', { startedAt: '2026-12-04T10:00:02Z' });
  w.beat('s-gone', 200);
  w.run('r-live', 's-live', { startedAt: '2026-12-04T10:00:03Z' });
  w.beat('s-live', 3);
  w.run('r-bad', 's-bad', { startedAt: '2026-12-04T10:00:04Z' });
  w.beat('s-bad', 0, { raw: 'abc\n' });
  w.run('r-ctl', 's-ctl', {
    startedAt: '2026-12-04T10:00:05Z', spec: 'docs/a\u001b[2Jb.md', decisions: [{ id: 'd1', question: 'Which one?' }, { id: 'd2', question: 'And?' }], rulings: ['rule\none', 'x\u001b]0;t\u0007y'],
  });
  w.beat('s-ctl', 40 * 60);
  w.run('r-self', 's-call', { startedAt: '2026-12-04T10:00:06Z' });
  w.beat('s-call', 50 * 60);
}

for (const p of BOTH) {
  test(`${p.name}: stop --stale with no owner gone exits 3 with one line`, t => {
    const w = world(t, p, { pinned: true });
    w.run('r-live', 's-live'); w.beat('s-live', 3);
    const r = w.ar('s-call', ['stop', '--stale']);
    assert.equal(r.status, 3);
    assert.equal(r.stderr, 'auto-run: no auto run has a gone owner\n');
  });

  test(`${p.name}: the literal output of the stale stop`, t => {
    const w = world(t, p, { pinned: true });
    staleSetup(w);
    const dry = w.ar('s-call', ['stop', '--stale', '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.deepEqual(lines(dry.stdout).filter(l => l.includes('would stop')).map(l => l.replace(/\(.*?\)/, '(S)')).sort(), [
      'auto-run: would stop r-bad (S) — owner session s-bad is gone (beat unreadable)',
      'auto-run: would stop r-ctl (S) — owner session s-ctl is gone (beat 40m old)',
      'auto-run: would stop r-dead (S) — owner session s-dead is gone (beat 31m old)',
      'auto-run: would stop r-gone (S) — owner session s-gone is gone (beat 3m old)',
    ]);
    const stop = w.ar('s-call', ['stop', '--stale', '--dead', '--run', 'r-dead']);
    assert.equal(stop.status, 0, stop.stderr);
    assert.match(stop.stdout, /^auto-run: stopped r-dead \(.*\) — owner session s-dead is gone \(beat 31m old\)$/m);
    assert.match(stop.stdout, /^auto-run: end of stop r-dead$/m);
    assert.equal(w.read('r-dead').active, false);
    assert.equal(w.read('r-dead').stopped, 'owner session s-dead is gone (beat 31m old; stopped by session s-call)');
    assert.equal(w.read('r-gone').active, true);
    const unknown = w.ar('s-call', ['stop', '--stale', '--run', 'r-nope']);
    assert.match(unknown.stderr, /r-nope/);
  });
}

for (const p of BOTH) {
  test(`${p.name}: stop --stale never stops the caller's own run, and --dry-run leaves every run file byte-identical`, t => {
    const w = world(t, p, { pinned: true });
    staleSetup(w);
    const before = snapshot(w, w.runs);
    const dry = w.ar('s-call', ['stop', '--stale', '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /would stop r-dead/);
    assert.doesNotMatch(dry.stdout, /r-self/);
    const after = snapshot(w, w.runs);
    for (const [file, text] of before) assert.equal(after.get(file), text, `${file} changed by --dry-run`);
    for (const args of [['stop', '--stale'], ['stop', '--stale', '--dead'], ['stop', '--stale', '--run', 'r-self'], ['stop', '--stale', '--dead', '--run', 'r-self', '--run', 'r-dead']]) {
      const r = w.ar('s-call', args);
      assert.doesNotMatch(r.stdout, /stopped r-self|would stop r-self/, args.join(' '));
      assert.equal(w.read('r-self').active, true, `${args.join(' ')} stopped the caller's own run`);
    }
    assert.equal(w.read('r-dead').active, false);
    assert.equal(w.read('r-live').active, true);
  });
}

// Each case: a world, the verdict of `stop --stale --dead --dry-run --run RID`, the reason it prints.
const JUDGE_CASES = [
  ['ended 5 minutes ago, beat fresh', w => { w.run('r1', 's1'); w.beat('s1', 0, { ended: 5 * 60 }); }, 'ended'],
  ['ended 4 minutes ago, beat fresh', w => { w.run('r1', 's1'); w.beat('s1', 0, { ended: 4 * 60 }); }, null],
  ['beat 30 minutes old', w => { w.run('r1', 's1'); w.beat('s1', 30 * 60); }, 'beat 30m old'],
  ['beat 29 minutes old', w => { w.run('r1', 's1'); w.beat('s1', 29 * 60); }, null],
  ['beat 181 seconds old', w => { w.run('r1', 's1'); w.beat('s1', 181); }, null],
  ['an unreadable beat', w => { w.run('r1', 's1'); w.beat('s1', 0, { raw: 'abc\n' }); }, null],
  ['no beat, transcript idle 61 minutes', w => { w.run('r1', 's1'); const f = transcript(w, 's1'); w.age(f, 61 * 60); }, 'no beat, transcript idle 1h'],
  ['no beat, transcript idle 30 minutes', w => { w.run('r1', 's1'); const f = transcript(w, 's1'); w.age(f, 30 * 60); }, null],
  ['no beat, no transcript, run file idle 25 hours', w => { const f = w.run('r1', 's1'); w.age(f, 25 * 3600); }, 'orphan run file'],
  ['no beat, no transcript, run file idle 23 hours', w => { const f = w.run('r1', 's1'); w.age(f, 23 * 3600); }, null],
  ['no beat, no transcript, run file idle 5 minutes', w => { w.run('r1', 's1'); }, null],
];
function transcript(w, sid) {
  const dir = join(w.home, '.claude/projects/p');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${sid}.jsonl`);
  writeFileSync(file, '{}\n');
  w.record(sid, { transcript_path: file });
  return file;
}

for (const p of BOTH) {
  test(`${p.name}: the dead-session judge gives session_dead's verdict and reason on every case`, t => {
    for (const [name, setup, reason] of JUDGE_CASES) {
      const w = world(t, p);
      setup(w);
      const r = w.ar('s-call', ['stop', '--stale', '--dead', '--dry-run', '--run', 'r1']);
      const would = lines(r.stdout).find(l => l.includes('would stop r1'));
      if (reason === null) {
        assert.equal(would, undefined, `${name} must not be dead: ${r.stdout}${r.stderr}`);
        assert.equal(r.status, 3, `${name}: ${r.stderr}`);
      } else {
        assert.equal(r.status, 0, `${name}: ${r.stderr}`);
        assert.ok(would?.endsWith(`owner session s1 is gone (${reason})`), `${name}: [${would}]`);
      }
    }
  });
}

for (const p of BOTH) {
  test(`${p.name}: the octal-number error of a beat and of an ended marker names the shell's own line`, t => {
    const cases = [
      ['a beat of 08', w => { w.run('r1', 's1'); w.beat('s1', 0, { raw: '08\n' }); }, 63, ['stop', '--stale', '--dry-run']],
      ['an ended marker of 08', w => { w.run('r1', 's1'); w.beat('s1', 0, { raw: `${clock()}\nended 08\n` }); }, 112, ['stop', '--stale', '--dead', '--dry-run']],
    ];
    for (const [name, setup, line, args] of cases) {
      const w = world(t, p);
      setup(w);
      const r = w.ar('s-call', args);
      assert.ok(r.stderr.includes(`session-live.sh: line ${line}: `), `node names line ${line} for ${name}: ${r.stderr}`);
    }
  });
}

// Directories around a repository: START (where the session began), a linked
// worktree W with a subdirectory, a second repository with a worktree OW, and
// a plain directory P.
function cdWorld(t, p, o = {}) {
  const w = world(t, p, o);
  w.start = join(w.dir, 'start');
  w.W = join(w.dir, 'cd-w');
  w.Q = join(w.dir, "cd q'x");
  w.other = join(w.dir, 'other');
  w.OW = join(w.dir, 'other-w');
  w.P = join(w.dir, 'plain');
  for (const d of [w.start, w.P]) mkdirSync(d, { recursive: true });
  w.git(['worktree', 'add', '-q', '-b', 'cd-w', w.W]);
  w.git(['worktree', 'add', '-q', '-b', 'cd-q', w.Q]);
  mkdirSync(join(w.W, 'sub'));
  spawnSync('git', ['init', '-q', '-b', 'main', w.other], { env: w.env });
  spawnSync('git', ['commit', '-q', '--allow-empty', '-m', 'init'], { cwd: w.other, env: w.env });
  spawnSync('git', ['worktree', 'add', '-q', '-b', 'o-w', w.OW], { cwd: w.other, env: w.env });
  w.record('s-cd', { cwd: w.start });
  w.beat('s-cd', 0);
  w.top = d => realpathSync.native(w.git(['rev-parse', '--show-toplevel'], d).stdout.trim()).replaceAll('\\', '/');
  return w;
}

for (const p of BOTH) {
  test(`${p.name}: cd-prefix --dir answers with no run bound, refuses what is no top-level checkout of the repository`, t => {
    const w = cdWorld(t, p);
    const ok = w.ar('s-cd', ['cd-prefix', '--dir', w.W]);
    assert.equal(ok.stdout, `cd '${w.top(w.W)}' && `);
    assert.equal(ok.status, 0, ok.stderr);
    const quoted = w.ar('s-cd', ['cd-prefix', '--dir', w.Q]);
    assert.equal(quoted.stdout, `cd '${w.top(w.Q).replace(/'/g, "'\\''")}' && `);
    for (const dir of [w.P, w.other, w.OW, join(w.W, 'sub')]) {
      const r = w.ar('s-cd', ['cd-prefix', '--dir', dir]);
      assert.equal(r.status, 4, `${dir}: ${r.stdout}${r.stderr}`);
      assert.equal(r.stdout, '', dir);
      assert.ok(r.stderr.includes(dir), `names ${dir}: ${r.stderr}`);
    }
    // inside the directory the session started in, or with no session record: nothing, exit 0
    w.record('s-in', { cwd: w.dir });
    w.beat('s-in', 0);
    const inside = w.ar('s-in', ['cd-prefix', '--dir', w.W]);
    assert.deepEqual([inside.stdout, inside.status], ['', 0]);
    const norec = w.ar('s-none', ['cd-prefix', '--dir', w.W]);
    assert.deepEqual([norec.stdout, norec.status], ['', 0]);
  });

  test(`${p.name}: the usage errors of stop and cd-prefix exit 2 with the usage text`, t => {
    const lists = [['stop', '--stale', '--bogus'], ['stop', '--run', 'x'], ['stop', '--stale', '--run'], ['stop', '--dry-run'], ['stop', '--stale', 'extra'],
      ['cd-prefix', '--dir'], ['cd-prefix', '--dir', ''], ['cd-prefix', 'x'], ['cd-prefix', '--dir', 'a', 'b'], ['cd-prefix', '--bogus']];
    for (const args of lists) {
      const w = world(t, p, { pinned: true });
      w.beat('s-call', 0);
      const r = w.ar('s-call', args);
      assert.equal(r.status, 2, `${args.join(' ')} is a usage error: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /^usage: auto-run/);
    }
  });
}

test('dagents: a session holding the finish lock starts an in-place run on HEAD\'s branch, not the lock\'s primaryBranch', t => {
  for (const p of BOTH) {
    const w = world(t, p);
    w.beat('s-fl', 0);
    const take = w.script('finish-lock', ['--session', 's-fl', 'take', '--base', 'main']);
    assert.equal(take.status, 0, `${p.name}: ${take.stdout}${take.stderr}`);
    const lockFile = join(w.repo, p.state, 'sdd/finish-lock.json');
    const lock = JSON.parse(readFileSync(lockFile, 'utf8'));
    assert.equal(lock.primaryBranch, 'main');
    w.git(['switch', '-q', '-c', 'feature-x']);
    const started = w.ar('s-fl', ['start', '--spec', w.spec, '--isolation', 'in-place']);
    assert.equal(started.status, 0, `${p.name}: ${started.stderr}`);
    assert.doesNotMatch(started.stderr, /finish lock|held by/i, p.name);
    const [id] = readdirSync(w.runs).filter(n => n.endsWith('.json')).map(n => n.replace(/\.json$/, ''));
    assert.equal(w.read(id).base, 'feature-x', `${p.name}: base`);
    assert.equal(w.read(id).active, true);
  }
});

// A feature workspace (a linked worktree a register owns) with a lane cut from
// it, in a repository of plugin P.
function laneWorld(t, p, env = {}) {
  const w = world(t, p, { env });
  const docs = join(w.repo, p.docs);
  for (const d of ['plans', 'specs', 'registers']) mkdirSync(join(docs, d), { recursive: true });
  writeFileSync(join(w.repo, w.spec), '# S\n');
  const register = `${p.docs}/registers/demo.md`;
  writeFileSync(join(w.repo, register), `# R\n\n**Source:** t\n**Covers:** ${w.spec}\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n| 1 | a | ${w.spec} | - | open | - |\n`);
  writeFileSync(join(w.repo, '.gitattributes'), `${p.docs}/plans/completed.md merge=union\n`);
  writeFileSync(join(w.repo, '.gitignore'), `${p.state}/\n`);
  w.git(['add', '-A']); w.git(['commit', '-q', '-m', 'fixture']);
  const create = w.script('workspace', ['create', '--programme', register]);
  assert.equal(create.status, 0, `${p.name} workspace create: ${create.stdout}${create.stderr}`);
  w.ws = create.stdout.split('\n')[0].replace(/^workspace /, '');
  const plan = `${p.docs}/plans/2026-12-06-demo.md`;
  mkdirSync(join(w.ws, p.docs, 'plans'), { recursive: true });
  writeFileSync(join(w.ws, plan), `# Demo\n\n**Spec:** \`${w.spec}\`\n**Execution:** inline — \`claude --model sonnet --effort high\` — small\n\n### Task 1: One\n\nBody.\n`);
  w.git(['add', '-A'], w.ws); w.git(['commit', '-q', '-m', 'plan'], w.ws);
  const lane = w.script('workspace', ['lane', 'open', '--plan', plan], { cwd: w.ws });
  assert.equal(lane.status, 0, `${p.name} lane open: ${lane.stdout}${lane.stderr}`);
  w.lane = lane.stdout.split('\n')[0].replace(/^lane /, '');
  w.record$ = join(w.ws, p.state, 'sdd/workspace.json');
  return w;
}

for (const p of BOTH) {
  test(`${p.name}: start reports a missing cockpit before the workspace isolation notice`, t => {
    const w = laneWorld(t, p);
    const r = w.ar('s-nobeat', ['start', '--spec', w.spec], { cwd: w.ws });
    assert.deepEqual({ status: r.status, stdout: r.stdout, stderr: mask(w, r.stderr) }, { status: 2, stdout: '', stderr: 'auto-run: no live cockpit in this session\n' });
  });

  test(`${p.name}: a lane whose workspace records an empty branch takes HEAD's branch as its base`, t => {
    const w = laneWorld(t, p);
    const read = () => { const d = join(w.repo, p.state, 'sdd/auto-run'); return readdirSync(d).filter(n => n.endsWith('.json')).map(n => JSON.parse(readFileSync(join(d, n), 'utf8'))); };
    const record = JSON.parse(readFileSync(w.record$, 'utf8'));
    assert.equal(record.branch, 'feat/demo');
    w.beat('s-lane', 0);
    const first = w.ar('s-lane', ['start', '--spec', w.spec], { cwd: w.lane });
    assert.equal(first.status, 0, first.stderr);
    assert.equal(read()[0].base, 'feat/demo', 'the workspace branch is a lane\'s base');
    rmSync(join(w.repo, p.state, 'sdd/auto-run'), { recursive: true, force: true });
    writeFileSync(w.record$, JSON.stringify({ ...record, branch: '' }));
    const second = w.ar('s-lane', ['start', '--spec', w.spec], { cwd: w.lane });
    assert.equal(second.status, 0, second.stderr);
    const empty = read()[0].base;
    assert.equal(empty, w.git(['branch', '--show-current'], w.lane).stdout.trim(), 'an empty workspace branch falls back to HEAD\'s branch');
    assert.match(empty, /--demo$/);
  });

  test(`${p.name}: next-step copies only launch words into the printed launch line`, t => {
    const plan = `${p.docs}/plans/2026-12-06-widget.md`;
    const variants = [
      ['claude --model opus --effort high && echo pwned', 'claude --model opus --effort high'],
      ['claude --model opus --effort high; touch pwned', 'claude --model opus --effort high'],
      ['claude --model claude-opus-5-5[1m] --effort max', 'claude --model claude-opus-5-5[1m] --effort max'],
      ['claude --model $(touch pwned) --effort high', null],
      ['claude --model "a b" --effort high', null],
    ];
    for (const [exec, want] of variants) {
      const w = world(t, p);
      mkdirSync(join(w.repo, p.docs, 'plans'), { recursive: true });
      mkdirSync(join(w.repo, p.docs, 'specs'), { recursive: true });
      writeFileSync(join(w.repo, w.spec), '# S\n');
      writeFileSync(join(w.repo, plan), `# Widget\n\n**Spec:** \`${w.spec}\`\n**Execution:** inline — \`${exec}\` — small\n\n### Task 1: One\n\nBody.\n`);
      writeFileSync(join(w.repo, '.gitignore'), `${p.state}/\n`);
      w.git(['add', '-A']); w.git(['commit', '-q', '-m', 'plan']);
      const r = w.script('next-step', ['--print', plan], { env: { CLAUDE_CODE_SESSION_ID: 's-ns' } });
      assert.equal(r.status, 0, r.stderr);
      const printedOut = mask(w, r.stdout);
      // `cd <checkout> && claude …`, and on Windows, whose shells have no word for both, the words alone under the checkout.
      const launch = lines(printedOut).find(l => /^(?:cd .* && )?(?:claude|codex) /.test(l));
      if (want === null) {
        assert.equal(launch, undefined, `no launch words, so no launch line: ${printedOut}`);
        assert.doesNotMatch(printedOut, /pwned|\$\(/, exec);
        continue;
      }
      assert.ok(launch, `a launch line: ${printedOut}`);
      const printed = launch.replace(/^cd .*? && /, '');
      if (want) assert.equal(printed, want, exec);
      assert.doesNotMatch(printedOut, /pwned|\$\(/, exec);
      assert.match(printed, /^(claude --model [\][A-Za-z0-9._:@/+=-]+ --effort [a-z]+|codex -m [^ ]+ -c [^ ]+)$/, `only launch words: ${printed}`);
    }
  });
}

// A directory of every tool the system has under /usr and /bin, minus
// WITHOUT, with STUBS (name -> script text) in their place; `node` is always
// the running node unless it is stubbed or left out.
function toolDir(w, { without = [], stubs = {} } = {}) {
  const bin = join(w.dir, `bin-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(bin);
  const skip = new Set(without);
  for (const [name, text] of Object.entries(stubs)) { writeFileSync(join(bin, name), text); chmodSync(join(bin, name), 0o755); }
  for (const dir of ['/usr/bin', '/bin', '/usr/local/bin', '/usr/sbin', '/sbin']) {
    let names;
    try { names = readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (skip.has(name) || existsSync(join(bin, name))) continue;
      try { symlinkSync(join(dir, name), join(bin, name)); } catch { /* raced */ }
    }
  }
  if (!skip.has('node') && !existsSync(join(bin, 'node'))) symlinkSync(REAL_NODE, join(bin, 'node'));
  return bin;
}
const recorder = (log, real) => `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${real}' "$@"\n`;

test('dagents: auto-run bound stays the shell\'s usage exit 2', t => {
  const p = PLUGINS.dagents;
  const w = world(t, p, { pinned: true });
  w.beat('s-call', 0);
  const r = w.ar('s-call', ['bound']);
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.match(r.stderr, /^usage: auto-run/);
  assert.doesNotMatch(r.stderr, /\bbound \|/, 'dagents lists no bound subcommand');
});

for (const p of BOTH) {
  test(`${p.name}: with only a stopped run file and no active one, doctor --auto starts no node and no jq`, t => {
    const w = world(t, p);
    w.run('run-stopped', 's-owner', { active: false, stopped: 'stopped by hand', stoppedAt: '2026-12-04T10:00:00Z' });
    const jqLog = join(w.dir, 'jq.log'); const nodeLog = join(w.dir, 'node.log');
    const bin = toolDir(w, { stubs: { jq: recorder(jqLog, REAL_JQ), node: recorder(nodeLog, REAL_NODE) } });
    const env = { PATH: `${bin}:${process.env.PATH}` };
    const r = w.script('doctor', ['--auto', '--session', 's-caller'], { env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(existsSync(jqLog), false, existsSync(jqLog) ? readFileSync(jqLog, 'utf8') : '');
    assert.equal(existsSync(nodeLog), false, existsSync(nodeLog) ? readFileSync(nodeLog, 'utf8') : '');
    // control: the recorder logs a node start when a run is active
    w.run('run-live', 's-live'); w.beat('s-live', 5);
    mkdirSync(join(w.home, p.state), { recursive: true });
    writeFileSync(join(w.home, p.state, 'config.json'), '{}');
    w.script('doctor', ['--auto', '--session', 's-caller'], { env });
    assert.equal(existsSync(nodeLog), true, 'the recorder sees a node start when there is a run to read');
  });
}

const HAS_STRACE = process.platform === 'linux' && spawnSync('strace', ['-V'], { encoding: 'utf8' }).status === 0;
// Processes SUBCOMMAND starts (clones that are no threads, forks, vforks) as
// session SESSION in the world's repository, and the node starts a probe saw.
function tracedCount(w, subcommand, session) {
  const nodeLog = join(w.dir, 'node-starts.log');
  writeFileSync(nodeLog, '');
  const bin = toolDir(w, { stubs: { node: recorder(nodeLog, REAL_NODE) } });
  const trace = join(w.dir, `trace-${Math.random().toString(36).slice(2, 8)}`);
  const r = spawnSync('strace', ['-f', '-qq', '-s', '4096', '-o', trace, '-e', 'trace=execve,clone,clone3,fork,vfork', BASH, join(w.p.root, 'scripts/auto-run'), ...subcommand], {
    cwd: w.repo, env: { ...w.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_CODE_SESSION_ID: session }, encoding: 'utf8', timeout: 120000, input: '',
  });
  let forks = 0;
  for (const line of readFileSync(trace, 'utf8').split('\n')) {
    if (!/ (clone3?|v?fork)\(/.test(line)) continue;
    if (line.includes('CLONE_THREAD') || line.includes('= -1 ')) continue;
    forks++;
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, forks, nodeStarts: lines(readFileSync(nodeLog, 'utf8')).length };
}

for (const p of BOTH) {
  for (const sub of ['pending']) {
    test(`${p.name}: ${sub} with no run bound starts no more processes beside other sessions' stopped runs than beside none, nor than status (4)`, { skip: !HAS_STRACE && 'needs Linux with strace' }, t => {
      const w = world(t, p);
      writeFileSync(join(w.repo, '.gitignore'), `${p.state}/\n`);
      w.git(['add', '-A']); w.git(['commit', '-q', '-m', 'ignore']);
      const none = tracedCount(w, [sub], 's-n');
      for (const s of ['s-o1', 's-o2']) w.run(`r-${s}`, s, { active: false, stopped: 'set aside', stoppedAt: '2023-01-01T00:00:00Z', workspace: null });
      const two = tracedCount(w, [sub], 's-n');
      for (const r of [none, two]) {
        assert.equal(r.status, 3, `${sub}: ${r.stderr}`);
        assert.equal(r.stderr, 'auto-run: no auto run is bound to this session\n');
        assert.equal(r.nodeStarts, 1, `${sub} starts one node`);
      }
      assert.ok(two.forks <= none.forks, `with two stopped runs ${two.forks} processes, with none ${none.forks}`);
      assert.ok(two.forks <= 4, `${sub} with two stopped runs starts ${two.forks} processes (status's limit is 4)`);
    });
  }
}
