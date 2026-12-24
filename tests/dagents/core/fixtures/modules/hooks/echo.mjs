// A hook whose main prints its stdin and returns 3.
import { readFileSync } from 'node:fs';

export function main() {
  process.stdout.write(readFileSync(0, 'utf8'));
  return 3;
}
