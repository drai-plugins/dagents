import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { failAt, home, isoNow, naming, now, pause } from '../../../plugins/dagents/scripts/lib/core/env.mjs';
import { msysDir, msysPwd, msysVar, readLines, spawnFound, toNative, writeText } from '../../../plugins/dagents/scripts/lib/core/paths.mjs';
import { reportInternalError } from '../../../plugins/dagents/scripts/lib/core/run.mjs';
import { collectStderr } from './core-harness.mjs';

const envModule = fileURLToPath(new URL('../../../plugins/dagents/scripts/lib/core/env.mjs', import.meta.url));

function withEnv(t, values) {
  const saved = {};
  for (const [key, value] of Object.entries(values)) {
    saved[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'env-paths-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('naming', () => {
  assert.deepEqual({ ...naming }, { plugin: 'dagents', stateDir: '.dagents', envPrefix: 'DAGENTS', locksDir: 'dagents/locks' });
});

test('home', t => {
  withEnv(t, { HOME: '/x/home', USERPROFILE: 'C:\\other' });
  assert.equal(home(), '/x/home');
});

test('now', t => {
  withEnv(t, { DAGENTS_NOW: '1700000000' });
  assert.equal(now(), 1700000000);
  delete process.env.DAGENTS_NOW;
  const value = now();
  assert.ok(Number.isInteger(value), String(value));
  assert.ok(Math.abs(value - Math.floor(Date.now() / 1000)) <= 2, String(value));
});

test('pause', async t => {
  const dir = tempDir(t);
  const script = `import { pause } from ${JSON.stringify(pathToFileURL(envModule).href)};
const started = Date.now();
pause('p2');
process.stdout.write('p2 ' + (Date.now() - started) + '\\n');
pause('p1');
process.stdout.write('released\\n');`;
  const child = childProcess.spawn(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, DAGENTS_PAUSE_AT: 'p1', DAGENTS_PAUSE_DIR: dir },
  });
  let stdout = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  const exited = new Promise(resolve => child.on('exit', resolve));
  let exitedEarly = false;
  child.on('exit', () => { exitedEarly = true; });
  const reached = path.join(dir, 'p1.reached');
  for (let i = 0; i < 200 && !existsSync(reached); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.ok(existsSync(reached), 'p1.reached');
  assert.ok(!existsSync(path.join(dir, 'p2.reached')), 'p2 is no pause point');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(exitedEarly, false, 'returned before p1.go');
  assert.ok(!stdout.includes('released'), stdout);
  writeFileSync(path.join(dir, 'p1.go'), '');
  assert.equal(await exited, 0);
  const [p2, released] = stdout.trim().split('\n');
  assert.match(p2, /^p2 \d+$/);
  assert.ok(Number(p2.split(' ')[1]) < 100, p2);
  assert.equal(released, 'released');
});

test('fail-at', t => {
  withEnv(t, { DAGENTS_FAIL_AT: 'ar-state-read' });
  assert.equal(failAt('ar-state-read'), true);
  assert.equal(failAt('other'), false);
  delete process.env.DAGENTS_FAIL_AT;
  assert.equal(failAt('ar-state-read'), false);
  assert.equal(failAt('other'), false);
});

test('iso-now', t => {
  withEnv(t, { DAGENTS_NOW: '1700000000' });
  assert.equal(isoNow(), '2023-11-14T22:13:20Z');
});

test('read-lines', t => {
  const file = path.join(tempDir(t), 'lines');
  writeFileSync(file, 'a\r\nb\n');
  assert.deepEqual(readLines(file), ['a', 'b']);
  writeText(file, 'c\r\nd\n');
  assert.equal(readFileSync(file, 'utf8'), 'c\nd\n');
});

test('to-native', { skip: process.platform === 'win32' }, t => {
  const spy = t.mock.method(childProcess, 'spawnSync');
  assert.equal(toNative('/tmp/x'), '/tmp/x');
  assert.equal(spy.mock.callCount(), 0);
});

test('msys-dir', { skip: process.platform === 'win32' }, t => {
  const dir = tempDir(t);
  mkdirSync(path.join(dir, 'real'));
  symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
  const spelled = childProcess.execFileSync('bash', ['-c', 'cd -P -- "$1" && pwd -P', '_', path.join(dir, 'link')], { encoding: 'utf8' }).trim();
  assert.equal(msysDir(path.join(dir, 'link')), spelled);
  const spy = t.mock.method(childProcess, 'spawnSync');
  assert.equal(msysDir(path.join(dir, 'link')), spelled);
  assert.equal(spy.mock.callCount(), 0, 'cached');
  assert.throws(() => msysDir(path.join(dir, 'missing')), /cannot resolve the directory/);
});

test('msys-var', t => {
  const base = os.tmpdir().replace(/\\/g, '/');
  withEnv(t, { HOME: `${base}/msys-var-home`, TMPDIR: base, TMP: base, TEMP: undefined });
  const shell = childProcess.execFileSync('bash', ['-c', 'printf "%s\\0" "$HOME" "$TMPDIR" "$TMP"'], { encoding: 'utf8' }).split('\0');
  const spy = t.mock.method(childProcess, 'spawnSync');
  assert.deepEqual([msysVar('HOME'), msysVar('TMPDIR'), msysVar('TMP'), msysVar('HOME')], [shell[0], shell[1], shell[2], shell[0]]);
  assert.equal(msysVar('TEMP'), undefined);
  assert.equal(spy.mock.callCount(), process.platform === 'win32' ? 1 : 0, 'one bash per process');
});

test('msys-pwd', t => {
  const dir = tempDir(t).replace(/\\/g, '/');
  let target = dir;
  if (process.platform !== 'win32') {
    mkdirSync(`${dir}/real`);
    symlinkSync(`${dir}/real`, `${dir}/link`);
    target = `${dir}/link`;
  }
  const spelled = childProcess.execFileSync('bash', ['-c', 'cd -- "$1" && pwd', '_', target], { encoding: 'utf8' }).trim();
  assert.equal(msysPwd(target), spelled);
  if (process.platform !== 'win32') assert.notEqual(msysDir(target), spelled, 'the logical spelling keeps the link');
  const spy = t.mock.method(childProcess, 'spawnSync');
  assert.equal(msysPwd(target), spelled);
  assert.equal(spy.mock.callCount(), 0, 'cached');
  assert.throws(() => msysPwd(`${dir}/missing`), /cannot resolve the directory/);
});

// libuv hands a child its stdin pipe as a socketpair on Unix, so a FIFO test alone passes either way.
test('spawnFound gives no stdin pipe', { skip: process.platform === 'win32' && 'isFIFO is false on win32 either way' }, () => {
  const r = spawnFound('node', ['-e', 'const s = require("fs").fstatSync(0); process.stdout.write(String(s.isFIFO() || s.isSocket()))'], { encoding: 'utf8' });
  assert.equal(r.stdout, 'false');
});

test('the EPERM and EACCES hint', () => {
  const hint = 'The host blocked a subprocess or file access. Use the host permission flow; if it stays blocked, preserve progress and state the next action in chat.\n';
  for (const code of ['EPERM', 'EACCES']) {
    const { stderr } = collectStderr(() => reportInternalError('x', Object.assign(new Error('e'), { code })));
    assert.ok(stderr.endsWith(hint), `${code}: ${stderr}`);
  }
});
