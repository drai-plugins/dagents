// A hook that calls one auto-run export: {"fn": <name>, "options": {…}} on
// stdin, the export's result as JSON on stdout.
import { readFileSync } from 'node:fs';
import * as autoRun from '../../../../../../plugins/dagents/scripts/lib/core/auto-run.mjs';

export function main() {
  const { fn, options } = JSON.parse(readFileSync(0, 'utf8'));
  process.stdout.write(`${JSON.stringify(autoRun[fn](options))}\n`);
  return 0;
}
