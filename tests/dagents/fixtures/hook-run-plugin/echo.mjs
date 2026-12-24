// The fixture plugin's hook: prints its stdin, writes err on stderr, exits 3.
import { readFileSync } from 'node:fs';

process.stdout.write(readFileSync(0, 'utf8'));
process.stderr.write('err');
process.exitCode = 3;
