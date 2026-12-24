// A hook that starts one child through each node:child_process function,
// first through its named import, then through the default import, and
// waits for each to end.
import childProcess, { exec, execFile, execFileSync, execSync, fork, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const noop = fileURLToPath(new URL('noop.mjs', import.meta.url));
const ended = (child) => new Promise((resolve) => child.on('close', resolve));

async function each(cp) {
  await ended(cp.spawn('git', ['--version']));
  cp.spawnSync(process.execPath, ['-e', '0', 'a\nb']);
  await new Promise((resolve) => cp.execFile('git', ['--version'], resolve));
  cp.execFileSync('git', ['--version']);
  await new Promise((resolve) => cp.exec('git --version', resolve));
  cp.execSync('git --version');
  await ended(cp.fork(noop, [], { stdio: 'ignore' }));
}

export async function main() {
  await each({ spawn, spawnSync, execFile, execFileSync, exec, execSync, fork });
  await each(childProcess);
  return 0;
}
