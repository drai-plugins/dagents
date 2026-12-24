// Whether a stop could have an auto run to look up, from existence checks
// alone: a hook asks it first, so a session with no run state loads neither
// auto-run.mjs nor session.mjs.
import { existsSync } from 'node:fs';
import os from 'node:os';
import { trAlnum } from './env.mjs';

// false only when none of PRIMARY's run directory, its legacy run file and
// SESSION's binding exists.
export function maybePending({ primary, session }) {
  const home = (process.env.HOME || os.homedir()).replace(/\\/g, '/');
  return existsSync(`${primary}/.dagents/sdd/auto-run`)
    || existsSync(`${primary}/.dagents/sdd/auto-run.json`)
    || existsSync(`${home}/.claude/dagents/sessions/run/${trAlnum(session)}.json`);
}
