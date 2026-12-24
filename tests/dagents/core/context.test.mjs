import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as C from '../../../plugins/dagents/scripts/lib/core/context.mjs';
import * as U from '../../../plugins/dagents/scripts/lib/core/usage-marker.mjs';
import { canonical, caseEnv, FIXED_NOW, HOSTS, inProcess, REPO_ROOT, runBatch, twins, VERSION, wrapperSleeper } from './core-harness.mjs';

const win32 = process.platform === 'win32';
const slash = (p) => (win32 ? p.replace(/\\/g, '/') : p);
const SCRIPTS = slash(fileURLToPath(new URL('../../../plugins/dagents/scripts/', import.meta.url)));

// Every lib/context.sh, lib/usage-marker.sh and lib/dagents-env.sh function
// that the inventory places in context.mjs or usage-marker.mjs.
const FUNCTIONS = `ctx_native ctx_posix ctx_key ctx_candidates ctx_find_transcript ctx_count ctx_reduce ctx_measure
ctx_model_reduce ctx_model ctx_model_window ctx_rollout_reduce ctx_measure_rollout ctx_rollout_files ctx_find_rollout
ctx_auto_compact_window ctx_window ctx_budget ctx_final_budget ctx_pinned_budget ctx_plan_mode ctx_plan_budget ctx_primary_root
ctx_log_observation ctx_line ctx_observations _um_field _um_plan_rel _um_append um_mark
um_mark_request dagents_setting`.split(/\s+/);

const NOW = FIXED_NOW;
const OPUS = 'claude-opus-5-5';
let tmp;
const F = {};
let BASE;
let sleeper;

// A case value holding a \r reaches bash as a file in $d/in: Git Bash drops a \r from an eval'd script.
const FIXTURES = {};
const fixture = (name, text) => {
  FIXTURES[name] = Buffer.from(text);
  return `"$d/in/${name}"`;
};
const readFixture = (name, text) => `IFS= read -r -d '' v < ${fixture(name, text)};`;
// jq.exe ends its raw output lines with \r, which the module does not.
const OUT = win32 ? `"\${out//$'\\r'/}"` : '"$out"';

const write = (file, text, mtime) => {
  fs.mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  fs.writeFileSync(file, text);
  fs.utimesSync(file, mtime ?? NOW, mtime ?? NOW);
};
const json = (v) => `${JSON.stringify(v, null, 2)}\n`;
// The environment's identity outranks -c user.*, so both it and the dates are set here: a recorded commit id holds wherever the suite runs.
const GIT_COMMIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_AUTHOR_DATE: `@${FIXED_NOW} +0000`, GIT_COMMITTER_DATE: `@${FIXED_NOW} +0000` };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_COMMIT } }).trim();
const key = (p) => Buffer.from(p, 'utf8').toString('latin1').replace(/[^A-Za-z0-9]/g, '-');
const lines = (...l) => `${l.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n')}\n`;

// An assistant entry whose usage adds up to N tokens.
const usage = (n) => ({ input_tokens: n - 3000, cache_creation_input_tokens: 1000, cache_read_input_tokens: 1500, output_tokens: 500 });
const asst = (model, n, more = {}) => ({ type: 'assistant', isSidechain: false, message: { model, usage: usage(n) }, ...more });
const user = { type: 'user', message: { content: 'hi' } };
const transcriptText = (model, n) => lines(user, asst(model, Math.floor(n / 2)), { type: 'assistant', isSidechain: true, message: { model, usage: usage(999999) } },
  { type: 'assistant', message: { model: '<synthetic>', usage: usage(888888) } }, 'not json', asst(model, n), user);
const tokenLine = (n) => ({ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: n }, total_token_usage: { input_tokens: 28000000 } } } });

before(() => {
  tmp = slash(fs.realpathSync(fs.mkdtempSync(`${os.tmpdir()}/context-`)));
  const home = (F.home = `${tmp}/home`);
  const main = (F.main = `${tmp}/main`);
  fs.mkdirSync(main);
  git(main, 'init', '-q');
  write(`${main}/docs/dagents/plans/2026-01-01-p.md`, '# P\n\n### Task 1: one\n\n### Task 2: two\n');
  write(`${main}/docs/dagents/plans/2026-01-01-t.md`, '# T\n\n### Task 1: one\n');
  git(main, 'add', '.');
  git(main, 'commit', '-q', '-m', 'plans');
  F.wt = `${tmp}/wt`;
  git(main, 'worktree', 'add', '-q', F.wt, '-b', 'wt');
  F.norun = `${tmp}/norun`;
  fs.mkdirSync(F.norun);
  git(F.norun, 'init', '-q');
  F.outside = `${tmp}/outside`;
  fs.mkdirSync(F.outside);
  try {
    fs.symlinkSync(main, `${tmp}/link`, 'junction');
    F.link = `${tmp}/link`;
  } catch {
    F.link = null;
  }
  write(`${main}/.dagents/sdd/2026-01-01-t/progress.md`, '# SDD ledger — plan: docs/dagents/plans/2026-01-01-t.md\nTask 1: complete (commits a..b)\n');

  // Transcripts the sessions name through CLAUDE_CODE_SESSION_ID.
  const projects = `${home}/.claude/projects/p`;
  F.t = (sid) => `${projects}/${sid}.jsonl`;
  for (const [sid, model, n] of [['o150', OPUS, 150000], ['o240', OPUS, 240000], ['o375', OPUS, 375000], ['h240', 'claude-haiku-4-5', 240000],
    ['u240', 'gpt-x', 240000], ['w240', 'claude-next', 240000], ['b239', OPUS, 239999], ['a150', OPUS, 150000], ['a240', OPUS, 240000],
    ['a375', OPUS, 375000], ['ap', OPUS, 240000], ['af', OPUS, 240000], ['ar', OPUS, 150000], ['ah', OPUS, 150000], ['ax', 'gpt-x', 240000],
    ['afin', OPUS, 150000], ['aq', OPUS, 700000], ['afc', OPUS, 900000]]) write(F.t(sid), transcriptText(model, n), NOW - 30);
  write(F.t('c375'), lines(asst(OPUS, 300000), { type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 375000 } }), NOW - 30);
  write(F.t('n'), lines(user, user), NOW - 30);
  write(F.t('big'), lines(asst(OPUS, 240000), ...Array(450).fill(user)), NOW - 30);
  write(F.t('bad'), lines(asst(OPUS, 240000), { type: 'assistant', message: 'text' }), NOW - 30);

  // Odd transcripts for the readers.
  const x = `${tmp}/x`;
  F.reduce = {
    plain: transcriptText(OPUS, 150000),
    after: lines({ type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 50000 } }, asst(OPUS, 60000)),
    before: lines(asst(OPUS, 300000), { type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 50000 } }),
    fraction: lines(asst(OPUS, 300000), { type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 1.5 } }),
    stringPost: lines({ type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: '9' } }),
    badMeta: lines(asst(OPUS, 300000), { type: 'system', subtype: 'compact_boundary', compactMetadata: 'x' }),
    badMessage: lines(asst(OPUS, 300000), { type: 'assistant', message: 'x' }),
    strings: lines({ type: 'assistant', message: { model: 'm', usage: { input_tokens: 'a', cache_creation_input_tokens: 'b', cache_read_input_tokens: 'c', output_tokens: 'd' } } }),
    mixed: lines(asst(OPUS, 100000), { type: 'assistant', message: { usage: { input_tokens: '5', output_tokens: 1 } } }),
    arrays: lines({ type: 'assistant', message: { usage: { input_tokens: [1], cache_creation_input_tokens: [2], cache_read_input_tokens: [], output_tokens: [3] } } }),
    falsy: lines({ type: 'assistant', message: { model: OPUS, usage: { input_tokens: null, cache_creation_input_tokens: false, output_tokens: 7 } } }),
    sidechain: lines(asst(OPUS, 100000), asst(OPUS, 7, { isSidechain: null }), asst(OPUS, 5, { isSidechain: 0 }), asst(OPUS, 6, { isSidechain: '' })),
    synthetic: lines(asst(OPUS, 100000), { type: 'assistant', message: { model: '<synthetic>', usage: usage(5) } }, { type: 'assistant', message: { usage: usage(9000) } }),
    usageArray: lines(asst(OPUS, 100000), { type: 'assistant', message: { model: 'm2', usage: [1] } }),
    junk: lines('[1]', '"s"', 'null', '{', '', asst('m3', 4000), '3'),
    zeros: lines(asst(OPUS, 100000), { type: 'assistant', message: { usage: { input_tokens: 0 } } }),
    crlf: `${JSON.stringify(asst(OPUS, 70000))}\r\n\r\n${JSON.stringify(user)}\r\n`,
    empty: '',
    models: lines({ type: 'assistant', message: { model: 5 } }, { type: 'assistant', message: { model: { a: [1] } } }),
    lastModel: lines({ type: 'assistant', message: { model: 'first', usage: usage(10) } }, { type: 'assistant', message: { model: false } }),
    noTrail: JSON.stringify(asst('tail-model', 88000)),
  };
  for (const [name, text] of Object.entries(F.reduce)) write(`${x}/${name}.jsonl`, text);
  F.rollouts = {
    tokens: lines({ type: 'session_meta', payload: { cwd: main } }, { type: 'event_msg', payload: { type: 'token_count', info: null } }, tokenLine(120000), tokenLine(130000), { type: 'response_item' }),
    zero: lines(tokenLine(0)),
    odd: lines({ type: 'event_msg', payload: 'x' }, { type: 'event_msg', payload: { type: 'token_count', info: [1] } }, tokenLine('5'), tokenLine(1.5)),
    none: lines({ type: 'session_meta' }),
  };
  for (const [name, text] of Object.entries(F.rollouts)) write(`${x}/r-${name}.jsonl`, text);

  // Session records by checkout, for a session id that is not given.
  const sessions = `${home}/.claude/dagents/sessions`;
  write(`${sessions}/${key(main)}.json`, json({ transcript_path: F.t('o240'), session_id: 'o240' }));
  write(`${home}/.claude/projects/${key(main)}/newer.jsonl`, lines(asst(OPUS, 1000)), NOW);
  write(`${sessions}/${key(F.wt)}.json`, json({ transcript_path: `${tmp}/gone.jsonl`, session_id: 'gone' }));
  write(`${home}/.claude/projects/${key(F.norun)}/g1.jsonl`, transcriptText(OPUS, 150000), NOW - 300);
  write(`${home}/.claude/projects/${key(F.norun)}/g2.jsonl`, transcriptText(OPUS, 240000), NOW - 50);
  write(`${home}/.claude/projects/${key(F.norun)}/g0.jsonl`, transcriptText(OPUS, 10000), NOW - 50);
  for (const [name, record] of [['crlf', `{"transcript_path": "${F.t('o150')}\\r", "session_id": "o150"}\n`], ['arr', '[1]\n'], ['num', '{"transcript_path": 5}\n'],
    ['broken', '{'], ['same', json({ transcript_path: F.t('o375'), session_id: 'o375' })]]) {
    F[`r${name}`] = `${tmp}/rec-${name}`;
    fs.mkdirSync(F[`r${name}`]);
    write(`${sessions}/${key(F[`r${name}`])}.json`, record);
  }
  write(`${home}/.claude/projects/${key(F.rsame)}/o375.jsonl`, '{}\n', NOW);

  // The cockpit's session file gives w240 its window.
  const stamp = NOW - 50;
  write(`${sessions}/turns/w240`, '', stamp);
  write(`${sessions}/state/w240.json`, json({ session: 'w240', window: 400000, model: 'claude-next', partial: false, updated: (stamp + 10) * 1000 }));

  // Runs bound to the auto sessions.
  const runs = `${main}/.dagents/sdd/auto-run`;
  const run = (id, session, more) => write(`${runs}/${id}.json`, json({ runId: id, active: true, session, phase: 'execute', startedAt: '2026-01-01T00:00:00Z', ...more }));
  run('ra', 'a150', {});
  run('rb', 'a240', {});
  run('rc', 'a375', { pending: 'after-compact' });
  run('rd', 'ap', { phase: 'plan', pending: 'compact' });
  run('re', 'af', { phase: 'final', pending: 'clear' });
  run('rf', 'ar', { pending: 'resume' });
  run('rg', 'ah', { phase: 'spec', pending: 'handoff' });
  run('rh', 'ax', { pending: 'after-compact' });
  run('ri', 'afin', { plan: 'docs/dagents/plans/2026-01-01-t.md', workspace: main });
  run('rj', 'aq', { phase: 'final', pending: 'after-compact' });
  run('rk', 'acp', { pending: 'compact' });
  run('rl', 'afc', { phase: 'final' });

  // Codex rollouts.
  const day = (d) => `${tmp}/codex/sessions/${d}`;
  const meta = (payload, ...rest) => lines({ type: 'session_meta', payload }, ...rest);
  write(`${day('2026/12/01')}/rollout-1.jsonl`, meta({ cwd: main, originator: 'codex_cli_rs', session_id: 'cx1' }, tokenLine(123456)), NOW + 10);
  write(`${day('2026/12/01')}/rollout-2.jsonl`, meta({ cwd: main, originator: 'codex_exec' }, tokenLine(5)), NOW + 20);
  write(`${day('2026/12/01')}/rollout-3.jsonl`, meta({ cwd: main, source: 'exec' }, tokenLine(5)), NOW + 15);
  write(`${day('2026/12/01')}/rollout-4.jsonl`, meta({ cwd: main, originator: 'Claude Code' }, tokenLine(5)), NOW + 12);
  write(`${day('2026/12/01')}/rollout-8.jsonl`, lines({ type: 'session_meta', payload: 'x' }), NOW + 11);
  write(`${day('2026/12/01')}/other.jsonl`, meta({ cwd: main }), NOW + 30);
  write(`${day('2026/11/30')}/rollout-5.jsonl`, meta({ cwd: F.norun, session_id: 'cx5' }, tokenLine(99000)), NOW - 100);
  write(`${day('2026/11/30')}/rollout-6.jsonl`, meta({ cwd: `x\n${F.wt}` }, tokenLine(5)), NOW - 200);
  write(`${day('2026/11/30')}/rollout-7.jsonl`, `\r\n${JSON.stringify(tokenLine(5))}\n`, NOW - 200);
  write(`${day('2026/11/30')}/rollout-0.jsonl`, meta(null), NOW - 200);
  write(`${tmp}/codex/sessions/2026/12/x.txt`, '');
  write(`${tmp}/codex/sessions/.old/1/2/rollout-9.jsonl`, meta({ cwd: F.outside }), NOW - 500);
  try {
    fs.symlinkSync(day('2026/12/01'), day('2026/12/02'), 'junction');
  } catch {}
  for (let i = 0; i < 41; i++) {
    const t = NOW - i;
    write(`${tmp}/codex2/sessions/2026/01/01/rollout-${String(i).padStart(2, '0')}.jsonl`, meta({ cwd: i === 40 ? main : '/elsewhere' }), t);
  }

  // Settings: autoCompactWindow per project, and dagents settings per home.
  write(`${tmp}/proj/.claude/settings.json`, json({ autoCompactWindow: 400000 }));
  write(`${tmp}/proj/.claude/settings.local.json`, json({ autoCompactWindow: 365000.7, modelSettings: { autoCompactWindow: 1 } }));
  write(`${tmp}/proj2/.claude/settings.json`, '{');
  write(`${tmp}/proj2/.claude/settings.local.json`, '[1]\n');
  write(`${tmp}/proj3/.claude/settings.json`, json({ autoCompactWindow: '300000' }));
  write(`${tmp}/proj4/.claude/settings.json`, json({ autoCompactWindow: -5 }));
  write(`${tmp}/proj5/.claude/settings.json`, json({ autoCompactWindow: 2000000 }));
  write(`${tmp}/cfg/settings.json`, json({ autoCompactWindow: 300000 }));
  F.homes = {};
  for (const [name, text] of [['relaxed', json({ handoffMode: 'relaxed' })], ['pinned', json({ handoffTokens: 250000 })],
    ['both', json({ handoffMode: 'relaxed', handoffTokens: 300000 })], ['broken', '{'], ['invalid', json({ handoffMode: 'bogus', handoffTokens: 'x' })]]) {
    F.homes[name] = `${tmp}/h-${name}`;
    write(`${F.homes[name]}/.dagents/config.json`, text);
  }

  // A four-task plan, a plan with no task, and ledgers by their complete lines; outside every watched directory.
  const done = (n) => `# SDD ledger — plan: p.md\n${Array.from({ length: n }, (_, i) => `Task ${i + 1}: complete (commits a..b)\n`).join('')}`;
  write(`${tmp}/pm/plan.md`, '# P\n\n### Task 1: one\n\n### Task 2: two\n\n### Task 3: three\n\n### Task 4: four\n');
  write(`${tmp}/pm/none.md`, '# P\n\nNo task here.\n');
  for (const n of [0, 2, 3, 4]) write(`${tmp}/pm/l${n}.md`, done(n));

  BASE = caseEnv({ HOME: home, DAGENTS_NOW: String(NOW), TZ: 'UTC', DAGENTS_NO_SETTINGS: '1' });
  sleeper = wrapperSleeper();
  if (sleeper) BASE.DAGENTS_WRAPPER_PID = sleeper.pid;
});

after(() => {
  sleeper?.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const shapes = {
  line: (v) => ({ stdout: v === null ? '' : `${v}\n`, status: 0 }),
  found: (v) => ({ stdout: v === null ? '' : `${v}\n`, status: v === null ? 1 : 0 }),
  text: (v) => ({ stdout: v, status: 0 }),
  lines: (v) => ({ stdout: v.map((l) => `${l}\n`).join(''), status: 0 }),
  bool: (v) => ({ stdout: '', status: v ? 0 : 1 }),
  status: (v) => ({ stdout: '', status: v }),
  out: (v) => ({ stdout: v.out === null ? '' : `${v.out}\n`, status: v.status }),
  result: (v) => ({ stdout: `${v.line}\n`, status: v.status }),
};

// Every file under DIRS: path -> [mode, bytes]; ROOT renames the directory.
function tree(dirs, as = dirs) {
  const out = {};
  const walk = (dir, name) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = `${dir}/${entry.name}`;
      const mode = win32 ? 0 : fs.lstatSync(full).mode & 0o777;
      if (entry.isDirectory()) {
        out[`${name}/${entry.name}`] = [mode, null];
        walk(full, `${name}/${entry.name}`);
      } else out[`${name}/${entry.name}`] = [mode, fs.readFileSync(full, 'latin1')];
    }
  };
  dirs.forEach((dir, i) => walk(dir, as[i]));
  return out;
}

function restore(dirs, saved) {
  const now = tree(dirs);
  for (const file of Object.keys(now).sort().reverse()) if (!(file in saved)) fs.rmSync(file, { recursive: true, force: true });
  for (const [file, [mode, bytes]] of Object.entries(saved)) {
    if (bytes === null) fs.mkdirSync(file, { recursive: true });
    else if (!(file in now) || now[file][1] !== bytes || now[file][0] !== mode) {
      fs.writeFileSync(file, bytes, 'latin1');
      if (!win32) fs.chmodSync(file, mode);
    }
  }
}

function nodeCall(fn, shape) {
  let stderr = '';
  const write = process.stderr.write;
  process.stderr.write = (chunk) => {
    stderr += chunk;
    return true;
  };
  try {
    return { ...shapes[shape](fn()), stderr };
  } finally {
    process.stderr.write = write;
  }
}

// The state directories a call from CWD can write: its own and its primary's.
// Functions that write nothing: their cases skip the capture of the state directories.
const PURE = new Set(`ctx_count ctx_plan_mode _um_field ctx_key ctx_native ctx_posix ctx_reduce
ctx_model_reduce ctx_rollout_reduce ctx_measure ctx_model ctx_measure_rollout ctx_rollout_files dagents_setting ctx_pinned_budget
ctx_auto_compact_window ctx_candidates ctx_primary_root ctx_find_rollout ctx_find_transcript ctx_model_window ctx_window ctx_budget
ctx_final_budget ctx_plan_budget`.split(/\s+/));

const WATCHED = (cwd = F.main) => (cwd === F.norun ? [`${F.norun}/.dagents`] : cwd === F.wt ? [`${F.main}/.dagents`, `${F.wt}/.dagents`] : [`${F.main}/.dagents`]);
// The values a case's result holds that differ from one run to the next.
const CTX = () => ({ tmp, home: F.home, pids: sleeper ? [sleeper.pid] : [], host: HOSTS, version: VERSION, root: REPO_ROOT });
const T = twins(import.meta.url, [`${SCRIPTS}lib/context.sh`, `${SCRIPTS}lib/usage-marker.sh`]);
const covered = new Set();

// CASES from CWD: one bash sources the libraries once and runs each case's
// script in a subshell, keeping the watched directories it left and putting
// them back; the module runs each case in process the same way. Output,
// status and files must be equal.
function compareMany(cases, cwd, extra = {}) {
  const env = { ...BASE, ...extra };
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete env[k];
  const dir = slash(fs.mkdtempSync(`${tmp}/batch-`));
  const watched = WATCHED(cwd);
  const scripts = cases.map(([label, script, , shape]) => `${PURE.has(label) ? '#pure\n' : ''}${shape === 'bool' ? `${script} || exit 1` : script}`);
  const live = T.shell;
  if (live) runBatch([`${SCRIPTS}lib/context.sh`, `${SCRIPTS}lib/usage-marker.sh`], scripts, { cwd, env: { ...env, PWD: cwd }, dir, watched, fixtures: FIXTURES });
  const saved = tree(watched);
  cases.forEach(([label, script, fn, shape], i) => {
    covered.add(label);
    const shell = live ? { stdout: fs.readFileSync(`${dir}/${i}.out`, 'utf8'), stderr: fs.readFileSync(`${dir}/${i}.err`, 'utf8'), status: Number(fs.readFileSync(`${dir}/${i}.st`, 'utf8')) } : undefined;
    const node = inProcess(cwd, env, () => nodeCall(fn, shape));
    if (!PURE.has(label)) {
      if (shell) shell.files = tree(watched.map((_, k) => `${dir}/${i}.f${k}`), watched);
      node.files = tree(watched);
      restore(watched, saved);
    }
    T.check({ id: canonical(`${label}: ${script} in ${cwd} with ${JSON.stringify(extra)}`, CTX()), fn: label, node: canonical(node, CTX()), shell: shell && canonical(shell, CTX()) });
  });
  fs.rmSync(dir, { recursive: true, force: true });
}

// A case with VARS exported first: [label, script, fn, shape].
function c(label, vars, script, fn, shape) {
  const set = Object.entries(vars).map(([k, v]) => (v === undefined ? `unset ${k};` : `export ${k}=${q(v)};`)).join(' ');
  return [label, `${set} ${script}`, () => {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return fn();
  }, shape];
}

const e = (k) => process.env[k] ?? '';
const GLOBALS = ['CTX_TOKENS', 'CTX_SOURCE', 'CTX_TRANSCRIPT', 'CTX_WINDOW_SOURCE', 'AR_SESSION'];
const globals = () => `${GLOBALS.map((k) => e(k)).join('|')}\n`;
const printGlobals = `printf '%s\\n' "${GLOBALS.map((k) => `\${${k}-}`).join('|')}"`;

// ctx_line ARGS with VARS: the line, its status and the globals it leaves.
function lineCase(vars, args = []) {
  return c('ctx_line', vars, `ctx_line ${args.map(q).join(' ')}; echo $?; ${printGlobals}`,
    () => { const r = C.ctxLine(...args); return `${r.line}\n${r.status}\n${globals()}`; }, 'text');
}

const MODES = [[], ['final'], ['tail', '1'], ['plan'], ['wave', '2']];

test('diff: the budget line for each transcript, budget and mode', () => {
  const cases = [];
  for (const sid of ['o150', 'o240', 'o375']) {
    for (const budget of [undefined, '200000', '300000', '600000']) {
      for (const mode of MODES) cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: sid, DAGENTS_BUDGET: budget }, mode));
    }
  }
  for (const sid of ['h240', 'u240', 'w240', 'c375', 'n', 'big', 'bad', 'none']) {
    for (const mode of [[], ['final'], ['plan'], ['wave', '3']]) cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: sid }, mode));
    cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: sid, DAGENTS_BUDGET: '300000' }));
  }
  cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: 'o375', DAGENTS_BUDGET: '200000' }, ['tail', '2']),
    lineCase({ CLAUDE_CODE_SESSION_ID: 'o150', DAGENTS_BUDGET: '200000' }, ['wave', '9']));
  cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: 'o240', CLAUDE_PROJECT_DIR: `${tmp}/proj` }),
    lineCase({ CLAUDE_CODE_SESSION_ID: 'o240', CLAUDE_CONFIG_DIR: `${tmp}/cfg`, DAGENTS_BUDGET_CALLER: 'task-brief:4' }),
    lineCase({ CLAUDE_CODE_SESSION_ID: 'o240', DAGENTS_BUDGET: '0' }),
    lineCase({ CLAUDE_CODE_SESSION_ID: 'o240', DAGENTS_BUDGET: '9000000' }),
    lineCase({ CLAUDE_CODE_SESSION_ID: 'o240', CODEX_HOME: `${tmp}/codex` }),
    lineCase({ CODEX_HOME: `${tmp}/codex` }),
    lineCase({}), lineCase({}, ['final']));
  compareMany(cases, F.main);
  compareMany([lineCase({}), lineCase({ DAGENTS_BUDGET: '200000' }, ['tail', '1']), lineCase({ CODEX_HOME: `${tmp}/codex` })], F.wt);
  compareMany([lineCase({}), lineCase({ CODEX_HOME: `${tmp}/codex` }), lineCase({ CODEX_HOME: `${tmp}/codex` }, ['plan'])], F.norun);
  compareMany([lineCase({}), lineCase({ CLAUDE_CODE_SESSION_ID: 'o150' })], F.outside);
  if (F.link) compareMany([lineCase({})], F.link);
});

test('diff: the budget line with handoff settings', () => {
  const cases = [];
  for (const [name, home] of Object.entries(F.homes)) {
    for (const mode of name === 'relaxed' || name === 'pinned' ? MODES : [[], ['final']]) {
      for (const sid of ['o150', 'o375']) {
        cases.push(lineCase({ HOME: home, CLAUDE_CONFIG_DIR: `${F.home}/.claude`, DAGENTS_NO_SETTINGS: undefined, CLAUDE_CODE_SESSION_ID: sid }, mode));
      }
    }
    if (name === 'both') cases.push(lineCase({ HOME: home, CLAUDE_CONFIG_DIR: `${F.home}/.claude`, DAGENTS_NO_SETTINGS: undefined, CLAUDE_CODE_SESSION_ID: 'o240', DAGENTS_BUDGET: '100000' }));
  }
  compareMany(cases, F.main);
});

test('diff: the budget line of an auto run', () => {
  const cases = [];
  for (const sid of ['a150', 'a240', 'a375', 'ap', 'af', 'ar', 'ah', 'ax', 'afin', 'aq', 'acp', 'afc']) {
    for (const budget of [undefined, '300000']) {
      for (const mode of [[], ['final']]) cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: sid, DAGENTS_BUDGET: budget }, mode));
    }
    cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: sid, DAGENTS_BUDGET_CALLER: 'task-close:3' }));
  }
  // 150k under a 170k budget: no caller moves the verdict, since a run has no early boundary here.
  for (const caller of ['task-close:3', 'task-brief:3', 'direct']) {
    cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: 'a150', DAGENTS_BUDGET: '170000', DAGENTS_BUDGET_CALLER: caller }));
  }
  for (const sid of ['a150', 'a240', 'ap']) {
    cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: sid, DAGENTS_BUDGET: '200000' }, ['plan']),
      lineCase({ AR_SESSION: sid, CLAUDE_CODE_SESSION_ID: 'o375', DAGENTS_BUDGET: '600000' }, ['wave', '2']));
  }
  // A wave and a tail of a bound run keep their attended limits: 160k for a wave of 2 at a 300k budget.
  for (const sid of ['a150', 'a240', 'a375', 'af']) {
    cases.push(lineCase({ CLAUDE_CODE_SESSION_ID: sid, DAGENTS_BUDGET: '300000' }, ['wave', '2']),
      lineCase({ CLAUDE_CODE_SESSION_ID: sid, DAGENTS_BUDGET: '300000' }, ['tail', '2']));
  }
  compareMany(cases, F.main);
});

test('diff: windows, budgets and settings', () => {
  const cases = [];
  const models = [OPUS, 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-4-5', 'my-haiku', 'claude-opus-4-1', 'gpt-x', ''];
  for (const m of models) {
    for (const vars of [OPUS, 'claude-haiku-4-5', 'gpt-x', 'claude-next'].includes(m) ? [{}, { CLAUDE_CODE_SESSION_ID: 'w240' }, { CTX_TRANSCRIPT: F.t('w240') },
      { CLAUDE_PROJECT_DIR: `${tmp}/proj` }, { CLAUDE_CONFIG_DIR: `${tmp}/cfg`, CLAUDE_PROJECT_DIR: `${tmp}/proj4` }, { DAGENTS_BUDGET: '1' }] : [{}]) {
      cases.push(
        c('ctx_model_window', vars, `ctx_model_window ${q(m)}`, () => C.ctxModelWindow(m), 'found'),
        c('ctx_window', vars, `ctx_window ${q(m)}`, () => C.ctxWindow(m), 'found'),
        c('ctx_budget', vars, `ctx_budget ${q(m)}`, () => C.ctxBudget(m), 'found'),
        c('ctx_final_budget', vars, `ctx_final_budget ${q(m)}`, () => C.ctxFinalBudget(m), 'found'),
        ...['', 'strict', 'relaxed'].map((mode) => c('ctx_plan_budget', vars, `ctx_plan_budget ${q(m)} ${q(mode)}`, () => C.ctxPlanBudget(m, mode), 'found')),
      );
    }
  }
  for (const vars of [{}, { CLAUDE_PROJECT_DIR: `${tmp}/proj` }, { CLAUDE_PROJECT_DIR: `${tmp}/proj2` }, { CLAUDE_PROJECT_DIR: `${tmp}/proj3` },
    { CLAUDE_PROJECT_DIR: `${tmp}/proj4` }, { CLAUDE_PROJECT_DIR: `${tmp}/proj5` }, { CLAUDE_CONFIG_DIR: `${tmp}/cfg` },
    { CLAUDE_CONFIG_DIR: `${tmp}/cfg`, CLAUDE_PROJECT_DIR: `${tmp}/proj2` }, { CLAUDE_CONFIG_DIR: `${tmp}/proj/.claude` }]) {
    cases.push(c('ctx_auto_compact_window', vars, 'ctx_auto_compact_window', () => C.ctxAutoCompactWindow(), 'text'));
  }
  for (const budget of [undefined, '', 'abc', '0', '000', '0300000', '300000', '2000000', '2000001', '12345678', '300k', '-5']) {
    for (const home of budget === undefined || budget === '2000001' ? [F.home, F.homes.pinned, F.homes.both, F.homes.broken, F.homes.invalid] : [F.home, F.homes.pinned]) {
      const vars = { DAGENTS_BUDGET: budget, HOME: home, DAGENTS_NO_SETTINGS: home === F.home ? '1' : undefined };
      cases.push(c('ctx_pinned_budget', vars, 'ctx_pinned_budget', () => C.ctxPinnedBudget(), 'text'));
    }
  }
  for (const home of Object.values(F.homes)) {
    for (const [k, d] of [['handoffMode', 'strict'], ['handoffTokens', '0'], ['nope', 'd']]) {
      cases.push(c('dagents_setting', { HOME: home, DAGENTS_NO_SETTINGS: undefined }, `dagents_setting ${k} ${q(d)}`, () => C.dagentsSetting(k, d), 'text'));
    }
  }
  for (const [vars, k, d] of [[{ DAGENTS_NO_SETTINGS: '1' }, 'handoffMode', 'strict'], [{ DAGENTS_BUDGET: '450000' }, 'handoffTokens', '0'],
    [{ DAGENTS_BUDGET: '9999999' }, 'handoffTokens', '0'], [{}, 'handoffTokens', '']]) {
    cases.push(c('dagents_setting', { HOME: F.homes.both, DAGENTS_NO_SETTINGS: undefined, ...vars }, `dagents_setting ${k} ${q(d)}`, () => C.dagentsSetting(k, d), 'text'));
  }
  for (const v of ['', '0', '12', '012', '12\r', '\r12', '1.5', 'x', '-3', '99999999999999999999', '7\n']) {
    const arg = v.includes('\r') ? `${readFixture(`count-${JSON.stringify(v)}`.replace(/\W/g, '_'), v)} ctx_count "$v"` : `ctx_count ${q(v)}`;
    cases.push(c('ctx_count', {}, arg, () => C.ctxCount(v), 'found'));
  }
  compareMany(cases, F.main);
});

test('diff: transcripts and rollouts are read as jq reads them', () => {
  const cases = [];
  const x = `${tmp}/x`;
  for (const name of Object.keys(F.reduce)) {
    const f = `${x}/${name}.jsonl`;
    cases.push(
      c('ctx_reduce', {}, `out=$(ctx_reduce < ${q(f)}); printf '%s|\\n' ${OUT}`, () => `${C.ctxReduce(fs.readFileSync(f, 'utf8')) ?? ''}|\n`, 'text'),
      c('ctx_model_reduce', {}, `out=$(ctx_model_reduce < ${q(f)}); printf '%s|\\n' ${OUT}`, () => `${C.ctxModelReduce(fs.readFileSync(f, 'utf8')) ?? ''}|\n`, 'text'),
      c('ctx_measure', {}, `ctx_measure ${q(f)}`, () => C.ctxMeasure(f), 'found'),
      c('ctx_model', {}, `out=$(ctx_model ${q(f)}); printf '%s' ${OUT}`, () => C.ctxModel(f), 'text'),
    );
  }
  for (const sid of ['big', 'bad', 'c375', 'o150']) cases.push(c('ctx_measure', {}, `ctx_measure ${q(F.t(sid))}`, () => C.ctxMeasure(F.t(sid)), 'found'));
  for (const name of Object.keys(F.rollouts)) {
    const f = `${x}/r-${name}.jsonl`;
    cases.push(
      c('ctx_rollout_reduce', {}, `out=$(ctx_rollout_reduce < ${q(f)}); printf '%s|\\n' ${OUT}`, () => `${C.ctxRolloutReduce(fs.readFileSync(f, 'utf8')) ?? ''}|\n`, 'text'),
      c('ctx_measure_rollout', {}, `ctx_measure_rollout ${q(f)}`, () => C.ctxMeasureRollout(f), 'found'),
    );
  }
  for (const d of [`${tmp}/codex/sessions`, `${tmp}/codex2/sessions`, `${tmp}/codex/sessions/2026`, `${tmp}/nowhere`]) {
    // Its only caller reads it through a process substitution, never its status.
    cases.push(c('ctx_rollout_files', {}, `ctx_rollout_files ${q(d)} || true`, () => C.ctxRolloutFiles(d), 'lines'));
  }
  compareMany(cases, F.main);
});

test('diff: the session transcript and rollout are found as the shell finds them', () => {
  const find = (vars) => [
    c('ctx_find_transcript', vars, `ctx_find_transcript; printf '%s|%s|%s\\n' $? "$CTX_TRANSCRIPT" "$CTX_SOURCE"`,
      () => { const r = C.ctxFindTranscript(); return `${r ? 0 : 1}|${e('CTX_TRANSCRIPT')}|${e('CTX_SOURCE')}\n`; }, 'text'),
    c('ctx_find_rollout', vars, `ctx_find_rollout; printf '%s|%s\\n' $? "$CTX_ROLLOUT"`,
      () => { const r = C.ctxFindRollout(); return `${r ? 0 : 1}|${e('CTX_ROLLOUT')}\n`; }, 'text'),
    c('ctx_candidates', vars, 'ctx_candidates', () => C.ctxCandidates(), 'lines'),
    c('ctx_primary_root', vars, 'ctx_primary_root', () => C.ctxPrimaryRoot(), 'found'),
  ];
  const all = (cwd) => [...find({}), ...find({ CLAUDE_CODE_SESSION_ID: 'o150' }), ...find({ CLAUDE_CODE_SESSION_ID: 'none' }),
    ...find({ CODEX_HOME: `${tmp}/codex` }), ...find({ CODEX_HOME: `${tmp}/codex2` }), ...find({ CLAUDE_CONFIG_DIR: `${tmp}/cfg` }),
    c('ctx_key', {}, `ctx_key ${q(cwd)}`, () => C.ctxKey(cwd), 'text'),
    c('ctx_native', {}, `ctx_native ${q(cwd)}`, () => C.ctxNative(cwd), 'text'),
    c('ctx_posix', {}, `ctx_posix ${q(cwd)}`, () => C.ctxPosix(cwd), 'text')];
  for (const cwd of [F.main, F.wt, F.norun, F.outside]) compareMany(all(cwd), cwd);
  for (const cwd of [F.rcrlf, F.rarr, F.rnum, F.rbroken, F.rsame, F.link].filter(Boolean)) compareMany(find({}).slice(0, 1), cwd);
  compareMany([c('ctx_key', {}, `ctx_key ${q('/a b/é~x')}`, () => C.ctxKey('/a b/é~x'), 'text')], F.main);
});

test('diff: observations and usage markers write what the shell writes', () => {
  const rollout = `${tmp}/codex/sessions/2026/12/01/rollout-1.jsonl`;
  const cases = [];
  // Not {}: the shell stops on its unset sid, a call ctx_line never makes.
  for (const vars of [{ CTX_SOURCE: 'rollout', CTX_ROLLOUT: rollout }, { CTX_SOURCE: 'rollout', CTX_ROLLOUT: `${tmp}/x/r-none.jsonl` },
    { CTX_SOURCE: 'rollout' }, { CTX_SOURCE: 'record', CTX_TRANSCRIPT: F.t('o150'), DAGENTS_BUDGET_CALLER: 'task-brief:7' },
    { CLAUDE_CODE_SESSION_ID: 'sx', CTX_TRANSCRIPT: F.t('o150') }]) {
    cases.push(c('ctx_log_observation', vars, 'ctx_log_observation 123456; ctx_log_observation 7', () => { C.ctxLogObservation('123456'); return C.ctxLogObservation('7'); }, 'status'));
  }
  const plan = 'docs/dagents/plans/2026-01-01-p.md';
  const tsv = `${F.main}/.dagents/sdd/um.tsv`;
  const rows = 'x\topen\t\t\t\tP\t3\ts1\nx\tclose\t\t\t\tP\t4\ts9\r\nx\topen\t\t\t\tP\t5\ts2\r\nx\topen\t\t\t\tQ\t6\ts1';
  for (const [ev, p, t, sid] of [['open', 'P', '3', 's1'], ['open', 'P', '3', 's2'], ['close', 'P', '3', 's1'], ['open', 'P', '4', 's1'],
    ['close', 'P', '5', 's2'], ['open', 'P', '5', 's2'], ['open', 'Q', '6', 's1'], ['open', 'Q', '6', ''], ['open', 'R', '1', 's1']]) {
    const vars = { UM_EVENT: ev, UM_PLAN: p, UM_TASK: t, UM_SID: sid };
    cases.push(c('_um_append', vars, `cp ${fixture('um-rows', rows)} ${q(tsv)}; _um_append ${q(tsv)} 'new row'`,
      () => { fs.writeFileSync(tsv, rows); return U.umAppend(tsv, 'new row'); }, 'status'));
  }
  cases.push(c('_um_append', { UM_EVENT: 'open', UM_PLAN: 'P', UM_TASK: '1', UM_SID: 's' }, `_um_append ${q(`${F.main}/.dagents/sdd/fresh.tsv`)} row`,
    () => U.umAppend(`${F.main}/.dagents/sdd/fresh.tsv`, 'row'), 'status'));
  for (const v of ['a\tb', 'a\r\nb', 'plain', 'é\t', '']) {
    const arg = v.includes('\r') ? `${readFixture('um-field-crlf', v)} _um_field "$v"` : `_um_field ${q(v)}`;
    cases.push(c('_um_field', {}, arg, () => U.umField(v), 'text'));
  }
  for (const f of [plan, `./${plan}`, `${F.main}/${plan}`, `${F.wt}/${plan}`, 'nope/x.md', 'x.md', `${F.link ?? F.main}/${plan}`, '/']) {
    cases.push(c('_um_plan_rel', {}, `_um_plan_rel ${q(f)}`, () => U.umPlanRel(f), 'text'));
  }
  const mark = (vars, ...args) => c('um_mark', vars, `um_mark ${args.map(q).join(' ')}`, () => U.umMark(...args), 'status');
  cases.push(
    mark({ CLAUDE_CODE_SESSION_ID: 'o150' }, 'open', plan, '3', '120000', 'task-brief'),
    c('um_mark', { CLAUDE_CODE_SESSION_ID: 'o150' }, `um_mark open ${plan} 3 1 a; um_mark open ${plan} 3 2 b; um_mark close ${plan} 3 3 c 'a..b' none; um_mark open ${plan} 3 4 d; um_mark close ${plan} 3 5 e`,
      () => { U.umMark('open', plan, '3', '1', 'a'); U.umMark('open', plan, '3', '2', 'b'); U.umMark('close', plan, '3', '3', 'c', 'a..b', 'none'); U.umMark('open', plan, '3', '4', 'd'); return U.umMark('close', plan, '3', '5', 'e'); }, 'status'),
    mark({ CTX_TRANSCRIPT: F.t('o240') }, 'close', plan, '2', '', 'task-close', 'x\ty', 'a\nb'),
    mark({ CTX_TRANSCRIPT: `${tmp}/gone.jsonl` }, 'open', plan, '1', '5', 'c'),
    mark({}, 'open', plan, '1', '5', 'c'),
    mark({}, 'opened', plan, '1'),
    mark({}, 'open', plan, 'x'),
    mark({}, 'open', '', '1'),
    mark({}, 'open', plan),
  );
  const log = `${F.main}/.dagents/sdd/budget-log.tsv`;
  const logRows = ['2026-01-01T00:00:05Z\t150000\ttask-brief:2\ts1', '2026-01-01T00:00:01Z\t100000\ttask-brief:1\ts1\r',
    '2026-01-01T00:00:09Z\t90000\ttask-brief:3\ts1', '2026-01-01T00:00:02Z\t50000\ttask-brief:1\ts0', '2026-01-01T00:00:03Z\t1\tdirect\ts0',
    '2026-01-01T00:00:04Z\t70000\ttask-brief:x\ts0', '2026-01-01T00:00:04Z\t70000\ttask-brief:4\t', '2026-01-01T00:00:06Z\tabc\ttask-brief:5\ts2',
    '2026-01-01T00:00:07Z\t1499\ttask-brief:6\ts2'].join('\n');
  for (const [i, text] of [logRows, `${logRows}\n`, ''].entries()) {
    cases.push(c('ctx_observations', {}, `cp ${fixture(`budget-log-${i}`, text)} ${q(log)}; ctx_observations`,
      () => { fs.writeFileSync(log, text); return C.ctxObservations(); }, 'lines'));
  }
  cases.push(c('ctx_observations', {}, 'ctx_observations', () => C.ctxObservations(), 'lines'));
  for (const vars of [{ USAGE_MARK: 'open', USAGE_MARK_PLAN: plan, USAGE_MARK_TASKS: ' 3 4\t5 ', USAGE_MARK_CALLER: 'task-brief', CLAUDE_CODE_SESSION_ID: 'o150' },
    { USAGE_MARK: 'close', USAGE_MARK_PLAN: plan, USAGE_MARK_TASKS: '3', USAGE_MARK_RANGE: 'a..b', USAGE_MARK_DEFERRED: '1', CTX_TRANSCRIPT: F.t('o240') },
    { USAGE_MARK: '', USAGE_MARK_TASKS: '3' }, { USAGE_MARK: 'open', USAGE_MARK_PLAN: plan }]) {
    cases.push(c('um_mark_request', vars, 'um_mark_request 12345', () => U.umMarkRequest('12345'), 'status'));
  }
  compareMany(cases, F.main);
  compareMany([cases[0], mark({ CLAUDE_CODE_SESSION_ID: 'o150' }, 'open', plan, '2', '9', 'w'), cases[cases.length - 1 - 6]], F.wt);
  compareMany([mark({ CLAUDE_CODE_SESSION_ID: 'o150' }, 'open', plan, '2'), cases.find(([l]) => l === 'ctx_log_observation'), cases.find(([l]) => l === 'ctx_observations')], F.outside);
});

test('diff: ctx_plan_mode names the tail and the final phase as the shell does', () => {
  const pm = `${tmp}/pm`;
  const cases = [];
  for (const [plan, ledger] of [['plan.md', 'l0.md'], ['plan.md', 'l2.md'], ['plan.md', 'l3.md'], ['plan.md', 'l4.md'], ['plan.md', 'gone.md'], ['none.md', 'l2.md']]) {
    cases.push(c('ctx_plan_mode', {}, `ctx_plan_mode ${q(`${pm}/${plan}`)} ${q(`${pm}/${ledger}`)}`, () => {
      const mode = C.ctxPlanMode(`${pm}/${plan}`, `${pm}/${ledger}`);
      return mode.length ? `--${mode.join(' ')}\n` : '';
    }, 'text'));
  }
  compareMany(cases, F.main);
});

test('diff: every listed function has a case', () => {
  const missing = FUNCTIONS.filter((fn) => !covered.has(fn));
  assert.deepEqual(missing, []);
});

test('budget-line: ctxLine equals the line context-size prints', () => {
  const env = { ...BASE, CLAUDE_CODE_SESSION_ID: 'b239', DAGENTS_BUDGET: '300000' };
  const watched = WATCHED();
  const saved = tree(watched);
  const shell = spawnSync('bash', [`${SCRIPTS}context-size`], { cwd: F.main, env: { ...env, PWD: F.main }, encoding: 'utf8', timeout: 60000 });
  restore(watched, saved);
  const node = inProcess(F.main, env, () => C.ctxLine());
  restore(watched, saved);
  assert.equal(shell.stdout, 'budget: 240k of 300k (79%) — ok — source: record\n');
  assert.equal(`${node.line}\n`, shell.stdout);
  assert.equal(node.status, shell.status);
});

test('the recorded window sets the budget', () => {
  const model = 'claude-sonnet-5-5';
  const record = json({ session: 's-1', updated: NOW * 1000, window: 200000, model, partial: false, launches: [] });
  const file = `${F.home}/.claude/dagents/sessions/state/s-1.json`;
  write(file, record);
  const env = { ...BASE, CLAUDE_CODE_SESSION_ID: 's-1', DFORGE_NO_SETTINGS: '1' };
  try {
    assert.equal(inProcess(F.main, env, () => C.ctxWindow(model)), '200000');
    assert.equal(inProcess(F.main, env, () => C.ctxBudget(model)), '46000');
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test('an unknown model has no window', () => {
  assert.equal(inProcess(F.main, { ...BASE }, () => C.ctxModelWindow('gpt-x')), null);
  const watched = WATCHED();
  const saved = tree(watched);
  const r = inProcess(F.main, { ...BASE, CLAUDE_CODE_SESSION_ID: 'u240' }, () => C.ctxLine());
  restore(watched, saved);
  assert.deepEqual(r, { line: "budget: 240k measured — unknown — the model's window is unknown", status: 3 });
});

// Plain rows in a scratch HOME and checkout, session s5: the shell runs SCRIPT
// after sourcing lib/context.sh, the module runs FN in process.
function scratchRows(transcriptModel, { fileModel, settings, vars = {} }, script, fn) {
  const root = slash(fs.mkdtempSync(`${tmp}/scratch-`));
  const home = `${root}/home`;
  fs.mkdirSync(`${root}/repo`);
  git(`${root}/repo`, 'init', '-q');
  write(`${home}/.claude/projects/p/s5.jsonl`, transcriptText(transcriptModel, 240000), NOW - 30);
  if (fileModel) write(`${home}/.claude/dagents/sessions/state/s5.json`, json({ session: 's5', window: 1000000, model: fileModel, updated: NOW * 1000 }));
  if (settings) write(`${home}/.dagents/config.json`, json(settings));
  const env = { ...BASE, HOME: home, CLAUDE_CODE_SESSION_ID: 's5', ...vars };
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete env[k];
  const shell = spawnSync('bash', ['-c', `. ${q(`${SCRIPTS}lib/context.sh`)}; ${script}`], { cwd: `${root}/repo`, env: { ...env, PWD: `${root}/repo` }, encoding: 'utf8', timeout: 60000 });
  const node = inProcess(`${root}/repo`, env, fn);
  return { shell: shell.stdout, node };
}
const both = (text) => ({ shell: text, node: text });

// Row 17: a window the session file recorded under another model falls to the
// table, and the budget line names the file's model: the lookup, the lookup
// again through ctx_window_prime's cache, then the line.
const WINDOW_VARS = ['CTX_WINDOW_FOUND', 'CTX_WINDOW_SOURCE', 'CTX_WINDOW_DROPPED'];
function windowRows(transcriptModel, fileModel, vars = {}) {
  const m = q(transcriptModel);
  const show = `printf '%s\\n' "${WINDOW_VARS.map((k) => `\${${k}-}`).join('|')}"`;
  const junk = WINDOW_VARS.map((k) => `${k}=x`).join(' ');
  return scratchRows(transcriptModel, { fileModel, vars },
    `_ctx_window_lookup ${m} s5; ${show}; ctx_window_prime ${m}; ${junk}; ctx_model_window ${m} s5 >/dev/null; ${show}; ctx_line; echo $?`, () => {
      const show = () => `${WINDOW_VARS.map((k) => process.env[k] ?? '').join('|')}\n`;
      C.ctxWindowLookup(transcriptModel, 's5');
      let out = show();
      C.ctxWindowPrime(transcriptModel);
      for (const k of WINDOW_VARS) process.env[k] = 'x';
      C.ctxModelWindow(transcriptModel, 's5');
      out += show();
      const r = C.ctxLine();
      return `${out}${r.line}\n${r.status}\n`;
    });
}

test('a dropped window falls to the table', () => {
  assert.deepEqual(windowRows('claude-haiku-5-5', 'opus', { DAGENTS_BUDGET: '300000' }), both('200000|table|opus\n200000|table|opus\n'
    + 'budget: 240k of 300k (80%) — ok — source: record, window table (session file names opus)\n0\n'));
  assert.deepEqual(windowRows('gpt-x', 'opus'), both('||opus\n||opus\n'
    + 'budget: 240k measured — unknown — the model\'s window is unknown (session file names opus)\n3\n'));
});

test('an agreeing file still wins', () => {
  assert.deepEqual(windowRows('claude-opus-5-5', 'opus', { DAGENTS_BUDGET: '300000' }), both('1000000|session file|\n1000000|session file|\n'
    + 'budget: 240k of 300k (80%) — ok — source: record\n0\n'));
});

// Row 24: a wave whose reserve leaves no budget says so, in place of "of 0k".
test('a reserve past the budget names it', () => {
  const wave = (count, opts) => scratchRows(opts.model ?? 'claude-opus-5-5', opts, `ctx_line wave ${count}; echo $?`, () => {
    const r = C.ctxLine('wave', String(count));
    return `${r.line}\n${r.status}\n`;
  });
  const rows = [
    wave(6, { vars: { DAGENTS_BUDGET: '600000' } }),
    wave(6, { model: 'claude-haiku-4-5', settings: { handoffMode: 'relaxed' }, vars: { DAGENTS_NO_SETTINGS: undefined } }),
    wave(2, { vars: { DAGENTS_BUDGET: '600000' } }),
    wave(6, { vars: { DAGENTS_BUDGET: '600000', CLAUDE_CODE_SESSION_ID: 'nosuch' } }),
  ];
  assert.deepEqual(rows[0], both('budget (wave of 6): 240k measured — handoff — the wave\'s reserve of 700k exceeds the 600k budget\n5\n'));
  assert.match(rows[1].shell, /^budget \(relaxed, wave of 6\): 240k measured — handoff — the wave's reserve of 700k exceeds the [1-9][0-9]*k budget\n5\n$/);
  assert.equal(rows[1].node, rows[1].shell);
  assert.deepEqual(rows[3], both('budget (wave of 6): unknown — unknown — no transcript found\n3\n'));
  assert.deepEqual(rows[2], both('budget (wave of 2): 240k of 460k (52%) — ok — source: record\n0\n'));
  for (const row of rows) assert.doesNotMatch(row.shell + row.node, /of 0k/);
});
