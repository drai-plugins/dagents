// runHook(name, {input, env, cwd, timeout}) → {status, stdout, stderr}: runs
// the command of the registration in HOOK_RUN_ROOT's hooks/hooks.json
// (default: the dagents plugin) whose command ends in " hook <name>", as
// Claude Code runs it.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = fileURLToPath(new URL('../../../plugins/dagents', import.meta.url));

export function runHook(name, { input = '', env = {}, cwd, timeout = 120000 } = {}) {
  const merged = { ...process.env, ...env };
  const root = merged.HOOK_RUN_ROOT || DEFAULT_ROOT;
  const hooks = JSON.parse(readFileSync(join(root, 'hooks/hooks.json'), 'utf8')).hooks;
  const command = Object.values(hooks).flat().flatMap((entry) => entry.hooks)
    .map((hook) => hook.command).find((c) => c.endsWith(` hook ${name}`));
  if (command === undefined) return { status: 2, stdout: '', stderr: `run_hook: no registration for ${name}\n` };
  const result = spawnSync('bash', ['-c', command], {
    input, cwd, timeout, encoding: 'utf8', env: { ...merged, CLAUDE_PLUGIN_ROOT: root },
  });
  // A hook that exits before reading its input (the registration's no-node
  // guard) closes the pipe under the write: EPIPE on Linux, EOF on Windows.
  // The child's status and output are still collected.
  if (result.error && result.error.code !== 'EPIPE' && result.error.code !== 'EOF') throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
