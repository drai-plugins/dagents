// runEntry(name, main, args) — the status of main(args), which entry.mjs
// runs for a ported command. A throw prints `<name> <version>: internal error:
// <message>` on stderr (and on stdout for next-step, whose caller reads its
// stdout) and gives status 1; the stack follows the line only with
// DAGENTS_DEBUG=1.
//
// Written in syntax an old node parses, as entry.mjs is: it loads before the
// version check.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { registerReset } from './reset.mjs';

let version;
registerReset(() => { version = undefined; });

function pluginVersion() {
  if (version === undefined) {
    try {
      version = JSON.parse(readFileSync(fileURLToPath(new URL('../../../.claude-plugin/plugin.json', import.meta.url)), 'utf8')).version;
    } catch (error) {
      version = 'unknown';
    }
  }
  return version;
}

export function internalErrorLine(name, error) {
  return name + ' ' + pluginVersion() + ': internal error: ' + (error instanceof Error ? error.message : String(error));
}

export function reportInternalError(name, error) {
  const line = internalErrorLine(name, error);
  process.stderr.write(line + '\n');
  if (error && (error.code === 'EPERM' || error.code === 'EACCES')) process.stderr.write('The host blocked a subprocess or file access. Use the host permission flow; if it stays blocked, preserve progress and state the next action in chat.\n');
  if (name === 'next-step') process.stdout.write(line + '\n');
  if (process.env.DAGENTS_DEBUG === '1' && error instanceof Error && error.stack) process.stderr.write(error.stack + '\n');
  return 1;
}

export function runEntry(name, main, args) {
  let status;
  try {
    status = main(args);
  } catch (error) {
    return reportInternalError(name, error);
  }
  if (status && typeof status.then === 'function') {
    return status.then(null, function (error) { return reportInternalError(name, error); });
  }
  return status;
}
