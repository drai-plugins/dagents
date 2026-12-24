// scripts/test-mod.mjs: the cockpit's tests, which stand outside the plugin's folder, and the check of their types.
// A program of these tests stands in for `claude`: it notes what it was given and ends as its case asks.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const SCRIPT = fileURLToPath(new URL('../scripts/test-mod.mjs', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WINDOWS = process.platform === 'win32';
const pause = ms => new Promise(done => setTimeout(done, ms));

const filesOf = dir => readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll('\\', '/')).sort();
const isTest = file => /\.test\.tsx?$/.test(file);
const testsIn = text => text.match(/^[ \t]*test\(/gm)?.length ?? 0;

// As the kit does, it says at the end how many tests it ran in how many files. Asked to hang, it starts one program more, as
// the kit starts one for each file, and talks on; both last half a minute at most. A deaf one heeds neither SIGTERM nor that
// nobody reads it any more.
const KIT = `import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { KIT_LOG, KIT_RAN, KIT_CODE = '0', KIT_HANGS, KIT_GO } = process.env;
const [,, command, what, folder] = process.argv;
const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name));
writeFileSync(KIT_LOG, JSON.stringify({ homes: [process.env.HOME, process.env.USERPROFILE, process.env.CLAUDE_CONFIG_DIR], asked: [command, what], folder, files: files.map(file => file.slice(folder.length + 1).replaceAll('\\\\', '/')).sort() }));
console.log('Testing the mod in ' + folder);
const until = (isSo, then, end = Date.now() + 30_000) => { if (isSo() || Date.now() > end) then(); else setTimeout(until, 50, isSo, then, end); };
const finish = () => {
  const tests = files.filter(file => /\\.test\\.tsx?$/.test(file));
  const ran = tests.reduce((sum, file) => sum + readFileSync(file, 'utf8').match(/^[ \\t]*test\\(/gm).length, 0);
  console.log(KIT_RAN ?? 'Ran ' + ran + (ran === 1 ? ' test' : ' tests') + ' across ' + tests.length + (tests.length === 1 ? ' file' : ' files') + '. [0.01s]');
  if (KIT_CODE.startsWith('SIG')) process.kill(process.pid, KIT_CODE);
  process.exitCode = Number(KIT_CODE);
};
if (KIT_HANGS) {
  if (KIT_HANGS === 'deaf') { process.on('SIGTERM', () => {}); process.stdout.on('error', () => {}); }
  spawn(process.execPath, [join(import.meta.dirname, 'beat.mjs'), KIT_LOG + '.beat'], { stdio: 'inherit' });
  until(() => console.log('goes on'), () => {});
} else until(() => KIT_GO === undefined || existsSync(KIT_GO), finish);
`;
// It heeds no signal, so that whoever ends the kit has to end this one too. By its last beat a test knows when it was gone:
// Windows gives a dead process's number away too soon for that.
const BEAT = `import { writeFileSync } from 'node:fs';
process.on('SIGTERM', () => {});
const end = Date.now() + 30_000;
const beat = setInterval(() => { writeFileSync(process.argv[2], ''); if (Date.now() > end) clearInterval(beat); }, 50);
`;

// A small repository, whose tests are 6, 4, 3 and 1 to a file, those in a loop counted once.
const some = (count, indent = '') => Array.from({ length: count }, (_, i) => `${indent}test('${i}', () => {})\n`).join('');
const MOD = {
  '.claude-plugin/plugin.json': '{}', 'hooks/hooks.json': '{}', 'hooks/cockpit/register.tsx': '', 'hooks/cockpit/model.mjs': '', 'types/index.d.ts': '',
};
const TESTS = {
  'fixtures/record.mjs': '', 'a.test.tsx': some(6), 'b.test.ts': `${some(3)}for (const one of [1, 2]) {\n${some(1, '  ')}}\n// test('taken out', () => {})\n/^1/.test('1')\n`, 'c.test.tsx': some(3), 'd.test.ts': some(1),
};
/** What the copy holds beside the test files. */
const REST = [...Object.keys(MOD), 'tests/fixtures/record.mjs'].sort();

// A temporary folder of its own for the program, so that whatever it leaves there is seen, and the stand-in for `claude`.
function world(t) {
  const dir = mkdtempSync(join(tmpdir(), 'test-mod-test-'));
  const temp = join(dir, 'temp'), repo = join(dir, 'a repo'), bin = join(dir, 'bin'), log = join(dir, 'log.json');
  const write = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
  for (const [file, text] of Object.entries(MOD)) write(join(repo, 'plugins/dagents', file), text);
  for (const [file, text] of Object.entries(TESTS)) write(join(repo, 'tests/dagents/cockpit', file), text);
  write(join(repo, 'scripts/test-mod.mjs'), readFileSync(SCRIPT, 'utf8'));
  mkdirSync(temp);
  write(join(bin, 'kit.mjs'), KIT);
  write(join(bin, 'beat.mjs'), BEAT);
  const claude = join(bin, WINDOWS ? 'claude.cmd' : 'claude');
  write(claude, WINDOWS ? `@"${process.execPath}" "%~dp0kit.mjs" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${bin}/kit.mjs" "$@"\n`);
  chmodSync(claude, 0o755);
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const start = (args, env = {}, script = join(repo, 'scripts/test-mod.mjs')) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: dir, env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, CLAUDE: claude, KIT_LOG: log, ...env }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    const run = { child, started: Date.now(), out: '', said: '' };
    child.stdout.on('data', chunk => { run.out += chunk; });
    child.stderr.on('data', chunk => { run.said += chunk; });
    // The program's own end, and that of all who hold its pipes.
    run.gone = new Promise(done => child.on('exit', done));
    run.ended = new Promise(done => child.on('close', done));
    run.until = async (what, isSo) => {
      const end = Date.now() + 25_000;
      while (!isSo()) {
        assert.ok(child.exitCode === null && Date.now() < end, `not before it ended, or within 25 s: ${what}\n${run.out}${run.said}`);
        await pause(50);
      }
    };
    return run;
  };
  return { dir, temp, repo, bin, log, start, kit: () => (existsSync(log) ? JSON.parse(readFileSync(log, 'utf8')) : undefined) };
}

test('the kit runs on a copy: the whole plugin, and the tests beside its hooks; the copy goes with it, and people download no test', async t => {
  const w = world(t);
  const run = w.start([]);
  assert.equal(await run.ended, 0, run.said);
  const { asked, folder, files } = w.kit();
  assert.deepEqual(asked, ['plugin', 'test']);
  assert.ok(!folder.startsWith(w.repo) && !existsSync(folder), folder);
  assert.deepEqual(files.filter(file => !isTest(file)), REST);
  assert.deepEqual(files.filter(isTest), ['a', 'b', 'c', 'd'].map(name => `tests/${name}.test.ts${'ac'.includes(name) ? 'x' : ''}`));
  assert.deepEqual([readdirSync(w.temp), filesOf(join(w.repo, 'plugins/dagents'))], [[], Object.keys(MOD).sort()]);
  assert.deepEqual(filesOf(join(ROOT, 'plugins/dagents')).filter(file => /\.(?:test|fixture)\b|^tests\//.test(file)), []);
});

test("the kit's words come as it says them, and a kit that fails fails the run with its own code", async t => {
  const w = world(t);
  const go = join(w.dir, 'go');
  const run = w.start([], { KIT_GO: go, KIT_CODE: '3' });
  await run.until('its first line', () => run.out.includes('Testing the mod in '));
  assert.doesNotMatch(run.out, /^Ran /m);
  writeFileSync(go, '');
  assert.equal(await run.ended, 3, run.said);
  assert.match(run.out, /^Ran 14 tests across 4 files\./m);
  assert.deepEqual(readdirSync(w.temp), []);
});

// On Windows a shell starts the kit, and has a code of its own for one that is not there.
for (const [what, env, code] of [
  ['something else kills', { KIT_CODE: 'SIGKILL' }, 137],
  ['is not there', { CLAUDE: 'no-claude' }, WINDOWS ? 1 : 127],
]) {
  test(`a kit that ${what} fails the run, and no copy stays`, { skip: WINDOWS && 'KIT_CODE' in env && 'no program on Windows ends by a signal' }, async t => {
    const w = world(t);
    const run = w.start([], env);
    assert.equal(await run.ended, code, run.said);
    assert.deepEqual(readdirSync(w.temp), []);
  });
}

test('fewer tests or files than were counted fail a run that the kit calls green, and it says so', async t => {
  const w = world(t);
  const says = async ran => {
    const run = w.start([], { KIT_RAN: ran });
    return [await run.ended, run.said];
  };
  assert.deepEqual(await says(' 16 pass\n 0 fail\nRan 16 tests across 4 files. [0.01s]'), [0, '']);
  for (const [ran, told] of [['Ran 13 tests across 4 files. [0.01s]', '13, files: 4'], ['Ran 14 tests across 3 files. [0.01s]', '14, files: 3'], ['All is well.', '0, files: 0']]) {
    const [code, said] = await says(ran);
    assert.equal(code, 1, ran);
    assert.match(said, new RegExp(`^test-mod: tests run: ${told}; there are at least 14 tests in 4 files$`, 'm'), ran);
  }
});

// A deaf kit has to be killed. Windows can only kill, and the killed hears nothing of it: `timeout`, which ends the run in CI,
// runs on Linux.
for (const [how, act, code, { limit = '50', kit = 'yes', words = `^test-mod: cut off by ${how}$` } = {}] of [
  ['its limit of 8 s', () => {}, 124, { limit: '8', kit: 'deaf' }],
  ['SIGTERM', child => child.kill('SIGTERM'), 143],
  ['SIGINT', child => child.kill('SIGINT'), 130],
  ['a reader that goes away', child => child.stdout.destroy(), 1, { kit: 'deaf', words: 'EPIPE|ECONNRESET' }],
]) {
  test(`cut off by ${how}, a run leaves no copy and no process, and says what cut it off`, { skip: WINDOWS && how.startsWith('SIG') && 'no program on Windows hears a signal of another' }, async t => {
    const w = world(t);
    const beat = `${w.log}.beat`;
    const run = w.start(['--limit', limit], { KIT_HANGS: kit });
    await run.until('the kit has started its program', () => existsSync(beat));
    assert.equal(readdirSync(w.temp).length, 1);
    act(run.child);
    const status = await run.gone;
    const gone = Date.now();
    assert.ok(gone - run.started < 25_000, 'the kit was ended, before its own half minute was over');
    await pause(500);
    assert.ok(statSync(beat).mtimeMs <= gone, 'the program that the kit started is gone');
    assert.deepEqual(readdirSync(w.temp), []);
    await run.ended;
    assert.equal(status, code, run.said);
    assert.match(run.said, new RegExp(words, 'm'));
  });
}

test('without CLAUDE it runs the claude on PATH', async t => {
  const w = world(t);
  const run = w.start([], { CLAUDE: undefined, PATH: `${w.bin}${delimiter}${process.env.PATH}` });
  assert.equal(await run.ended, 0, run.said);
  assert.equal(w.kit().files.filter(isTest).length, 4);
});

test('called wrongly it runs nothing', async t => {
  const w = world(t);
  for (const args of [['plugins/dagents'], ['--shard', '1/2'], ['--limit', '0'], ['--limit', 'long']]) {
    const run = w.start(args);
    assert.equal(await run.ended, 2, args.join(' '));
    assert.match(run.said, /^test-mod: /);
  }
  assert.deepEqual([w.kit(), readdirSync(w.temp)], [undefined, []]);
});

test('the kit gets a home of its own, not the one of whoever runs the tests', async t => {
  const w = world(t);
  const run = w.start([]);
  assert.equal(await run.ended, 0, run.said);
  const { homes, folder } = w.kit();
  assert.deepEqual(homes.map(home => home?.startsWith(dirname(folder))), [true, true, true], homes.join());
});

test('a run says how long it took, and warns past three quarters of its limit, while there is still room', async t => {
  const w = world(t);
  const go = join(w.dir, 'go');
  const quick = w.start([]);
  assert.equal(await quick.ended, 0, quick.said);
  assert.match(quick.out, /^test-mod: the cockpit's tests took \d+ s of their 420 s\.$/m);
  assert.doesNotMatch(quick.out, /::warning::/);
  const slow = w.start(['--limit', '6'], { KIT_GO: go });
  await slow.until('the kit has begun', () => slow.out.includes('Testing the mod in '));
  await pause(4700);
  writeFileSync(go, '');
  assert.equal(await slow.ended, 0, slow.said);
  assert.match(slow.out, /^::warning::.*make them faster, the limit stays\.$/m);
});

test('the types are checked on a copy with every test file; without the types it says so and has a code of its own', async t => {
  const w = world(t);
  const bare = w.start(['--types']);
  assert.equal(await bare.ended, 3);
  assert.match(bare.said, /^test-mod: Claude Code lays the types .* none has yet$/m);
  // A stand-in for npx that says what it was given and what stands there.
  mkdirSync(join(w.repo, 'plugins/dagents/.claude-plugin/types'), { recursive: true });
  writeFileSync(join(w.repo, 'plugins/dagents/.claude-plugin/types/tsconfig.json'), '{}');
  writeFileSync(join(w.bin, 'npx.mjs'), `import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
const args = process.argv.slice(2);
console.log(JSON.stringify({ args: args.slice(0, -1), tests: readdirSync(join(dirname(args.at(-1)), '../../tests')).filter(file => file.includes('.test.')) }));
process.exitCode = 2;
`);
  const npx = join(w.bin, WINDOWS ? 'npx.cmd' : 'npx');
  writeFileSync(npx, WINDOWS ? `@"${process.execPath}" "%~dp0npx.mjs" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${w.bin}/npx.mjs" "$@"\n`);
  chmodSync(npx, 0o755);
  const run = w.start(['--types'], { PATH: `${w.bin}${delimiter}${process.env.PATH}` });
  assert.equal(await run.ended, 2, run.said);
  assert.deepEqual(JSON.parse(run.out), { args: ['-y', '-p', 'typescript@5', 'tsc', '--noEmit', '--pretty', 'false', '-p'], tests: Object.keys(TESTS).filter(isTest) });
  assert.deepEqual(readdirSync(w.temp), []);
});
