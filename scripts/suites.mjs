// Runs the suites under tests/, each as a program of its own, and ends a slow one at its limit:
//   node scripts/suites.mjs [name]...      those whose path holds one of the names, or all
//     --quick            only those that take at most 20 seconds on GitHub's Windows
//     --shard <k>/<n>    one of n parts of about the same length
//     --spawned          besides, once more those that can start the real wrappers for each call
//     --jobs <n>         how many at a time: by itself as many as there are cores, on GitHub's Windows two
//     --list             names them and runs none
// A new suite (tests/**/*.test.mjs, *.test.sh) is found by itself. The cockpit's tests are scripts/test-mod.mjs's.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SECONDS = 10, LIMIT = 600, QUICK = 20;
/**
 * What is not the usual: `seconds`, about how long a suite takes on GitHub's Windows, which only shares the work out;
 * `limit`, after how many it is ended, on Windows for each one that runs beside it; `parts`, the arguments with which it runs
 * in turn, each with its own seconds; `on`, the one system it runs on. A limit is never raised: make the suite faster, or
 * give it parts.
 */
export const SUITES = {
  'agy-gate.test.sh': { seconds: 55 },
  'agy-gemini-first.acceptance.test.sh': { seconds: 110 },
  'antigravity-executor-lane.acceptance.test.sh': { seconds: 210 },
  'ask.test.sh': { seconds: 115 },
  'auto-run-handoff-only-qa-budget.acceptance.test.mjs': { seconds: 625, limit: 900 },
  'auto-run-handoff-only-qa.acceptance.test.mjs': { seconds: 570, limit: 800 },
  'auto-run-handoff-only.acceptance.test.mjs': { seconds: 365 },
  'auto-run-part-budget.test.mjs': { seconds: 60, limit: 270 },
  'auto-run-part-resume.test.mjs': { seconds: 150, limit: 590 },
  'auto-run-part-start.test.mjs': { seconds: 65, limit: 395 },
  'auto-run-per-workspace.acceptance.test.mjs': { seconds: 375, limit: 1220 },
  'auto-run-runs.test.mjs': { seconds: 120, limit: 345 },
  'auto-run-worktree-setting-qa.acceptance.test.sh': { seconds: 125, limit: 900 },
  'auto-run-worktree-setting.acceptance.test.sh': { seconds: 65 },
  'branch-first.test.sh': { seconds: 40 },
  'brief-and-package.test.sh': { seconds: 30 },
  'budget-line.test.sh': { seconds: 150 },
  'ci-mirror.test.sh': { seconds: 35 },
  'ci-run.test.sh': { seconds: 205 },
  'clean-session-phases.acceptance.test.sh': { seconds: 20 },
  'codex-gate.test.sh': { seconds: 90 },
  'codex-review.test.sh': { seconds: 195 },
  'codex-statusline.test.mjs': { seconds: 15, limit: 60 },
  'context-size.test.sh': { seconds: 150 },
  'core/auto-run-hook.test.mjs': { seconds: 30 },
  'core/context.test.mjs': { seconds: 75, limit: 730 },
  'core/entry.test.mjs': { limit: 40 },
  'core/env-paths.test.mjs': { limit: 40 },
  'core/finish-workspace.test.mjs': { seconds: 100, limit: 1280 },
  'core/git.test.mjs': { limit: 40 },
  'core/harness.test.mjs': { seconds: 20, limit: 170 },
  'core/inflight-preflight.test.mjs': { seconds: 20, limit: 50 },
  'core/lock-interop.test.mjs': { seconds: 35, limit: 120 },
  'core/lock-name.test.mjs': { seconds: 15, limit: 50 },
  'core/plan-register.test.mjs': { seconds: 30, limit: 110 },
  'core/roadmap-route.test.mjs': { seconds: 20, limit: 980 },
  'core/session.test.mjs': { seconds: 80, limit: 1000 },
  'core/stop-merge.test.mjs': { seconds: 80 },
  'core/stores.test.mjs': { seconds: 15 },
  'core/turn-libs.test.mjs': { seconds: 15 },
  'core/ui-ux-parity.test.mjs': { seconds: 45 },
  'dagents-config.test.sh': { seconds: 55 },
  'dagents-migrate.test.sh': { seconds: 275 },
  'dagents-split.acceptance.test.sh': { seconds: 115 },
  'depth-route.test.sh': { seconds: 60 },
  'detect.test.sh': { seconds: 85 },
  'doctor.test.sh': { seconds: 265 },
  'edit-and-stop-hooks.test.mjs': { seconds: 385 },
  'efficiency-measurement.acceptance.test.sh': { seconds: 265, limit: 900 },
  'entry-points.test.mjs': { seconds: 60, limit: 320 },
  'executor-recovery.test.sh': { seconds: 175 },
  'executor-session.test.sh': { seconds: 70 },
  'executors.test.sh': { seconds: 15 },
  'faster-plans.acceptance.test.sh': { parts: { 'a2 a3 a4 a5 a6 a7': 275, 'a8 a9 a10 a11 a12 a13': 270, 'a17 a18 a19 a20 a21 a22 a23': 290 }, limit: 1125 },
  'feature-workspace-qa.acceptance.test.sh': { parts: { 'A1 A2 A3 A4 A5 A6 A7 A8 A9 A10 A11': 260, 'A12 A13 A14 A15 A16 A17 A18': 240, 'A20 A21 A22 A23': 325, 'A26 A28 A27 A29 A30 A31 A32 A33': 215 }, limit: 1500 },
  'feature-workspace.acceptance.test.sh': { seconds: 170, limit: 900 },
  'finish-and-worktree-fixes.acceptance.test.sh': { seconds: 200, limit: 800 },
  'finish-choice.test.sh': { seconds: 225 },
  'finish-lock.test.sh': { seconds: 240, limit: 800 },
  'handoff.test.sh': { seconds: 30 },
  'hook-budget.test.sh': { seconds: 40 },
  'hook-guard.test.sh': { seconds: 40 },
  'hook.test.sh': { seconds: 370 },
  'impl-stop-gate.test.sh': { seconds: 70 },
  'in-flight.test.sh': { seconds: 35 },
  'inline-mode.test.sh': { seconds: 70 },
  'inline-only-execution.acceptance.test.sh': { seconds: 155 },
  'inline-only.acceptance.test.sh': { seconds: 90 },
  'isolation.acceptance.test.sh': { seconds: 25 },
  'lane-breaker.test.sh': { seconds: 20 },
  'lens-route.test.sh': { seconds: 180 },
  'live-sessions-and-lock-waits.test.mjs': { seconds: process.platform === 'win32' ? 10 : 400, limit: 900 },
  'macos-portability.acceptance.test.sh': { on: 'darwin' },
  'macos-smoke.test.sh': { seconds: 45 },
  'next-session-routing.acceptance.test.sh': { seconds: 190, limit: 950 },
  'next-step-finish.test.mjs': { seconds: 110, limit: 205 },
  'next-step-plan.test.mjs': { seconds: 80, limit: 595 },
  'next-step-print.test.sh': { seconds: 70 },
  'next-step-registers.test.mjs': { seconds: 65, limit: 320 },
  'next-step-worktrees.test.mjs': { seconds: 40, limit: 295 },
  'node-missing.test.sh': { seconds: 90 },
  'node-processes.test.sh': { seconds: 1700, limit: 2125, on: 'linux' },
  'parallel-session-handoff-qa.acceptance.test.sh': { seconds: 250, limit: 1100 },
  'parallel-session-handoff.acceptance.test.sh': { seconds: 55 },
  'per-worktree-handoff.acceptance.test.sh': { seconds: 205, limit: 1000 },
  'plan-amend.test.sh': { seconds: 225 },
  'plan-lib.test.sh': { seconds: 25 },
  'plan-lint.test.sh': { parts: { 'one': 785, 'two': 600 }, limit: 1200 },
  'plan-revise.test.sh': { seconds: 355, limit: 900 },
  'plan-worktree.test.sh': { seconds: 95 },
  'push-locks-and-records.test.mjs': { limit: 320 },
  'questions-and-turn-end.acceptance.test.sh': { seconds: 65 },
  'register.test.sh': { seconds: 70 },
  'repo-audit.test.sh': { seconds: 165 },
  'retained-review-data.acceptance.test.sh': { seconds: 30 },
  'review-depth-qa.acceptance.test.sh': { seconds: 190 },
  'review-depth.acceptance.test.sh': { seconds: 95 },
  'review-record.test.sh': { seconds: 20 },
  'review-route.test.sh': { seconds: 270 },
  'roadmap.test.sh': { seconds: 195 },
  'route.test.sh': { seconds: 40 },
  'run-agy-task.test.sh': { seconds: 410 },
  'run-file-trust.acceptance.test.sh': { seconds: 100 },
  'seat-floor.test.sh': { seconds: 20 },
  'seats-check.test.sh': { seconds: 20 },
  'self-heal.test.mjs': { seconds: 60, limit: 320 },
  'snapshot.test.sh': { seconds: 20 },
  'speed-and-cost-followups.acceptance.test.sh': { parts: { 'A1 A2 A3 A4 A7 A8 A9 A10 A11': 365, 'A13 A14 A15': 60 }, limit: 1200 },
  'speed-and-cost.acceptance.test.sh': { seconds: 250 },
  'stale-runs-and-lanes.test.mjs': { seconds: 120, limit: 320 },
  'stand-down.test.sh': { seconds: 25 },
  'suite-run.test.sh': { seconds: 170 },
  'task-loop-steps.acceptance.test.sh': { seconds: 615, limit: 1350 },
  'task-state.test.sh': { seconds: 60 },
  'task-step-base.test.sh': { seconds: 1015, limit: 1750 },
  'task-step-settle.test.sh': { seconds: 270 },
  'task-step-suite.test.sh': { seconds: 225 },
  'task-step.test.sh': { parts: { 'start': 615, 'rereview': 335, 'group': 255, 'verdict': 400 }, limit: 1100 },
  'test-volume-rules.acceptance.test.sh': { seconds: 85 },
  'turn-end.test.sh': { seconds: 410, limit: 1100 },
  'ui-hooks.test.sh': { seconds: 140 },
  'ui-proof.test.sh': { seconds: 55 },
  'ui-ux-skill.acceptance.test.sh': { seconds: 310 },
  'usage-marker.test.sh': { seconds: 70 },
  'usage-report.test.sh': { seconds: 20 },
  'wave.test.sh': { seconds: 90 },
  'workflow-feedback.acceptance.test.sh': { seconds: 90 },
  'workflow-guard.test.mjs': { limit: 60 },
  'working-directory.test.sh': { seconds: 35 },
  'workspace.test.sh': { seconds: 545, limit: 1100 },
  'worktree-remove.test.sh': { seconds: 60 },
  'wrapper.test.sh': { seconds: 30 },
};

/** The workflow guard reads the settings of whoever runs it: an empty folder stands in for them, and no session's name comes along. */
export function guardIsolation(env, dir) {
  const { CODEX_THREAD_ID, CODEX_SESSION_ID, ...rest } = env;
  return { WORKFLOW_GUARD_CLAUDE_DIR: dir, WORKFLOW_GUARD_MANAGED_DIR: dir, WORKFLOW_GUARD_PROJECT_DIR: dir, ...rest };
}

const PAID = ['agy', 'codex', 'claude'], NEEDED = ['bash', 'git', 'jq', 'node'];
/** What a session says to the programs it starts: its number, the folder of its settings, the socket it listens on, keys. */
const SAID = /^(?:claude|codex|dagents|agy|anthropic|openai|gemini)/i;

/**
 * `env` for a suite that can start no installed agy, codex or claude, hears nothing of the session around it and finds an
 * empty home: a mistake in a suite would otherwise run a paid model, or write to the settings, of whoever starts it. `dir`
 * is an empty folder for the home and the stand-ins.
 */
export function paidOut(env, dir) {
  const holds = (folder, names) => names.some(name => ['', '.exe', '.cmd'].some(end => existsSync(join(folder, name + end))));
  // Bash takes a PWD it was given at its word, and a D:/... in PATH ends at its colon.
  const { PWD, OLDPWD, ...all } = env;
  const rest = Object.fromEntries(Object.entries(all).filter(([name]) => !SAID.test(name)));
  const key = Object.keys(rest).find(name => name.toUpperCase() === 'PATH') ?? 'PATH';
  const [home, stand] = ['home', 'stand-ins'].map(name => join(dir, name));
  for (const made of [home, stand]) mkdirSync(made);
  for (const name of PAID) writeFileSync(join(stand, name), `#!/usr/bin/env bash\necho "${name}: a suite starts no installed one" >&2\nexit 97\n`, { mode: 0o755 });
  // A shell of Windows passes by a file with no ending, and would take the .cmd of a later folder.
  if (process.platform === 'win32') for (const name of PAID) writeFileSync(join(stand, `${name}.cmd`), `@echo ${name}: a suite starts no installed one 1>&2\r\n@exit /b 97\r\n`);
  const folders = (rest[key] ?? '').split(delimiter).filter(folder => folder !== '' && !(holds(folder, PAID) && !holds(folder, NEEDED)));
  const shared = folders.filter(folder => holds(folder, PAID));
  const direct = shared.find(folder => PAID.some(name => existsSync(join(folder, `${name}.exe`))));
  if (direct !== undefined) throw new Error(`${direct} holds agy, codex or claude beside what the suites need: take it out of PATH`);
  return { ...rest, [key]: [...(shared.length > 0 ? [stand] : []), ...folders].join(delimiter), HOME: home, USERPROFILE: home };
}

/** Every suite of the folder, a part of one as a job of its own: { path, args, seconds, limit, on }. */
export function jobsOf(root, table = SUITES) {
  const all = readdirSync(join(root, 'tests'), { recursive: true }).map(one => `tests/${String(one).replaceAll('\\', '/')}`)
    .filter(path => /(?:\.test\.(?:mjs|sh)|\.acceptance\.sh)$/.test(path) && !/\/(?:fixtures|cockpit)\//.test(path)).sort();
  const keyOf = path => path.replace(/^tests\/(?:dagents\/)?/, '');
  const gone = Object.keys(table).filter(key => !all.some(path => keyOf(path) === key));
  if (gone.length > 0) throw new Error(`scripts/suites.mjs names what is not there: ${gone.join(', ')}`);
  return all.flatMap(path => {
    const { seconds = SECONDS, limit = LIMIT, parts, on } = table[keyOf(path)] ?? {};
    return (parts === undefined ? [['', seconds]] : Object.entries(parts)).map(([part, takes]) => ({ path, args: part.split(' ').filter(Boolean), seconds: takes, limit, on }));
  });
}

/** Part k of n: the longest job goes first, each to the part that has the least so far. */
export function shardOf(jobs, k, n) {
  const parts = Array.from({ length: n }, () => ({ seconds: 0, jobs: new Set() }));
  for (const job of [...jobs].sort((a, b) => b.seconds - a.seconds)) {
    const least = parts.reduce((best, one) => (one.seconds < best.seconds ? one : best));
    least.jobs.add(job);
    least.seconds += job.seconds;
  }
  return jobs.filter(job => parts[k - 1].jobs.has(job));
}

const nameOf = ({ path, args, isSpawned }) => [path, ...args, ...(isSpawned ? ['(spawned)'] : [])].join(' ');

async function main() {
  const { values: given, positionals: names } = parseArgs({ allowPositionals: true, options: {
    quick: { type: 'boolean', default: false }, shard: { type: 'string' },
    spawned: { type: 'boolean', default: false }, jobs: { type: 'string' }, list: { type: 'boolean', default: false },
  } });
  const [, k, n] = (/^([1-9]\d*)\/([1-9]\d*)$/.exec(given.shard ?? '1/1') ?? []).map(Number);
  if (!(k <= n)) throw new Error('--shard is k/n, as 1/4');
  if (given.jobs !== undefined && !/^[1-9]\d*$/.test(given.jobs)) throw new Error('--jobs is a whole number of at least 1');
  const onWindows = process.platform === 'win32';
  let jobs = jobsOf(ROOT).filter(({ path, on, seconds }) => (names.length === 0 || names.some(name => path.includes(name)))
    && (on === undefined || on === process.platform) && (!given.quick || seconds <= QUICK));
  if (given.spawned) jobs.push(...jobs.filter(({ path }) => /runMain|-parts\.mjs'/.test(path.endsWith('.mjs') && !path.includes('/core/') ? readFileSync(join(ROOT, path), 'utf8') : '')).map(job => ({ ...job, isSpawned: true })));
  jobs = shardOf(jobs, k, n);
  if (jobs.length === 0) throw new Error('no suite fits what was asked');
  if (given.list) return console.log(jobs.map(nameOf).join('\n'));

  // GitHub's Windows has two cores and a suite keeps one busy: at four a time, checks that time a wait failed.
  const atOnce = Math.min(jobs.length, Number(given.jobs ?? (onWindows && process.env.CI ? 2 : availableParallelism())));
  const empty = mkdtempSync(join(tmpdir(), 'dagents-suites-'));
  // Git Bash copies a file where a script asks for a link, unless it is told not to.
  const own = mkdtempSync(join(tmpdir(), 'dagents-suites-'));
  const env = guardIsolation({ ...(onWindows ? { MSYS: 'winsymlinks:nativestrict' } : {}), ...paidOut(process.env, own) }, empty);
  delete env.NODE_TEST_CONTEXT;
  const running = new Set();
  let isCut = false;
  const end = child => {
    if (!onWindows) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
    else if (child.exitCode === null) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { timeout: 10_000, stdio: 'ignore', windowsHide: true });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { isCut = true; for (const child of running) end(child); });
  process.on('exit', () => { for (const dir of [empty, own]) rmSync(dir, { recursive: true, force: true }); });

  const run = job => new Promise(done => {
    const [program, ...before] = job.path.endsWith('.mjs') ? [process.execPath, '--test'] : [process.env.DR_TEST_BASH || 'bash'];
    const limit = job.limit * (onWindows ? Math.min(atOnce, 2) : 1), started = Date.now();
    const said = [];
    let isLate = false;
    const child = spawn(program, [...before, job.path, ...job.args], { cwd: ROOT, env: job.isSpawned ? { ...env, DR_RUN_SPAWNED: '1' } : env, detached: !onWindows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    const timer = setTimeout(() => { isLate = true; end(child); }, limit * 1000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => said.push(chunk));
    child.on('error', error => said.push(Buffer.from(error.message)));
    // What a suite left behind would hold its output open.
    child.on('exit', () => { if (!onWindows) end(child); setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 5000).unref(); });
    child.on('close', code => {
      clearTimeout(timer);
      running.delete(child);
      const took = Math.round((Date.now() - started) / 1000);
      const isOk = code === 0 && !isLate;
      if (!isOk) process.stdout.write(`\n---- ${nameOf(job)}\n${Buffer.concat(said)}\n----\n`);
      console.log(`${isOk ? 'ok' : 'FAILED'} ${nameOf(job)}, ${took} s${isLate ? `: ended at its limit of ${limit} s` : ''}`);
      if (isOk) for (const [line] of Buffer.concat(said).toString().matchAll(/not judged here: .*/g)) console.log(`   ${line}`);
      if (isOk && took > 0.75 * limit) console.log(`::warning::${nameOf(job)} took ${took} s of its ${limit} s: make it faster, the limit stays.`);
      done(isOk);
    });
  });
  const queue = [...jobs].sort((a, b) => b.seconds - a.seconds);
  const bad = [];
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let job = queue.shift(); job !== undefined && !isCut; job = queue.shift()) if (!await run(job)) bad.push(nameOf(job));
  }));
  console.log(`suites: ${jobs.length} ran${bad.length > 0 ? `, ${bad.length} failed: ${bad.sort().join(', ')}` : ''}${isCut ? ', cut off before the end' : ''}`);
  process.exitCode = bad.length > 0 || isCut ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(); } catch (error) { console.error(`suites: ${error.message}`); process.exitCode = 2; }
}
