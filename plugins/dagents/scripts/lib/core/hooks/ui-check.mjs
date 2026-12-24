// The Stop hook's UI check: a turn that leaves UI changes without a passing
// proof is held once. The changes are the UI files that differ from the commit
// this checkout's branch pointed at when the turn started (turn-start.sh
// records it), committed or not; a passing proof is ui-proof's check passing.
// It applies only where the gate is on: the project has a UI profile, or the
// session ran dagents:ui-ux. It stands down while an auto run is bound to the
// session (the turn-end check owns those stops), on the retry, in fast mode,
// when the last message ends with "UI proof: pending — <why>", when it carries
// the `## Next session` block next-step wrote this turn (without a turn stamp,
// any such block), when a question was asked through scripts/ask this turn or
// a ledger written this turn ends on a `Task <N>: waiting — ` question (any
// dash), and while background work this session started runs: each of those
// stops is not a claim that the UI work is done. Anything missing (the turn
// stamp, a branch head for this checkout) passes.
// All of its work shares one 60 s deadline; running past it stands down, as
// the bash hook's registration timeout ended it without a hold.
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { failAt, trace } from '../env.mjs';
import { askMarkerReleased, endingReleasedAny, newer, readText } from '../endings.mjs';
import { facts } from '../git.mjs';
import { dagentsStoresInit, ExitError } from '../stores.mjs';
import { turnBase } from '../turn-refs.mjs';
import { UIUX_DEFAULT_GLOBS, uiuxChanged, uiuxIsUi, uiuxProfile, uiuxRanSkill } from '../ui-ux.mjs';
import { jqOut, roadmapOf, SHOWN } from './turn-end-check.mjs';

const DEADLINE_MS = 60000;
const WAITING = /^Task [0-9]+: waiting[ \t\n\v\f\r]+(—|–|-)[ \t\n\v\f\r]/;
const PENDING = /^UI proof: pending[ \t\n\v\f\r]+(—|–|-)[ \t\n\v\f\r]*[^ \t\n\v\f\r]/;

const st = (p) => (p ? statSync(p, { throwIfNoEntry: false }) : undefined);
const isFile = (p) => Boolean(st(p)?.isFile());
const isDir = (p) => Boolean(st(p)?.isDirectory());
const lastLine = (text) => text.replace(/\r/g, '').split('\n').filter((l) => /[^ \t\n]/.test(l)).pop() ?? '';

class Late extends Error {}

// git under the deadline: the time remaining, a Late once it has passed.
function git(deadline, args) {
  const timeout = deadline - Date.now();
  if (timeout <= 0) throw new Late();
  const result = spawnSync('git', args, { encoding: 'utf8', timeout, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
  if (result.error?.code === 'ETIMEDOUT') throw new Late();
  return result;
}

function storesOf(root) {
  try {
    return dagentsStoresInit(root, { native: true });
  } catch {
    return null;
  }
}

// false when no UI file differs from BASE, as ui-proof check would then pass:
// without a profile the default globs decide; with one, or with stores that
// cannot be read, uiuxChanged decides. A list git cannot produce is left to
// the check, which holds with its error.
function maybeChanged(root, base, deadline) {
  if (git(deadline, ['-C', root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`]).status !== 0) return true;
  const stores = storesOf(root);
  if (stores && !isFile(`${stores.docsRoot}/ui-ux/profile.md`)) {
    const diff = git(deadline, ['-C', root, 'diff', '-z', '--no-renames', '--name-only', base, '--']);
    if (diff.status === 0) {
      const others = git(deadline, ['-C', root, 'ls-files', '-z', '-o', '--exclude-standard']);
      if (others.status === 0) {
        const paths = `${diff.stdout}\0${others.stdout}`.split('\0').filter((p) => p !== '');
        return paths.some((p) => uiuxIsUi(p, UIUX_DEFAULT_GLOBS));
      }
    }
  }
  try {
    return uiuxChanged(root, base, { deadline, native: true }).length > 0;
  } catch (error) {
    if (error?.timedOut) throw new Late();
    return true;
  }
}

// Ledgers written this turn: find -mindepth 2 -maxdepth 2 -name progress.md
// -newer STAMP.
function ledgersWritten(sdd, stamp) {
  let names;
  try {
    names = readdirSync(sdd);
  } catch {
    return [];
  }
  return names.map((n) => `${sdd}/${n}/progress.md`).filter((f) => isFile(f) && newer(f, stamp));
}

async function askedOrWaiting(root, stamp) {
  const stores = storesOf(root);
  const sdd = stores ? stores.ledgerRoot : '';
  const docs = stores ? stores.docsRoot : '';
  // The roadmap turn-end reads: a workspace's programme, not <docs>/roadmap.md.
  const rmap = docs ? await roadmapOf(root, docs) : '';
  if (askMarkerReleased(stamp, sdd, docs, rmap)) return true;
  if (!isDir(sdd)) return false;
  const ws = `${root}/.dagents/sdd`;
  for (const ledger of ledgersWritten(sdd, stamp)) {
    // As the turn-end check reads it: a ledger without a workspace here is
    // another checkout's.
    const dir = ledger.slice(0, ledger.lastIndexOf('/'));
    if (!isDir(`${ws}/${dir.slice(dir.lastIndexOf('/') + 1)}`)) continue;
    if (WAITING.test(lastLine(readText(ledger)))) return true;
  }
  return false;
}

// uiCheck(ctx) → { stdout, stderr, error }: the hold this stop needs for its
// UI changes, from the Stop snapshot.
export async function uiCheck(ctx) {
  try {
    return { stdout: await check(ctx), stderr: '', error: '' };
  } catch (error) {
    if (error instanceof Late) return { stdout: '', stderr: '', error: '' };
    throw error;
  }
}

async function check(ctx) {
  const deadline = Date.now() + DEADLINE_MS;
  if (failAt('ui-check')) throw new Error('DAGENTS_FAIL_AT=ui-check');
  const { input, stamp } = ctx;
  if (input.isRetry) return '';
  let root = '';
  try {
    root = facts(input.cwd || process.cwd().replace(/\\/g, '/'), { native: true })?.top ?? '';
  } catch {}
  if (!root) return '';
  const base = turnBase(stamp, root);
  if (!base) return '';
  if (!maybeChanged(root, base, deadline)) {
    trace('stop:ui-none');
    return '';
  }
  if (ctx.autoPendingUi !== null) return '';
  let profile = '';
  try {
    profile = uiuxProfile(root, { native: true });
  } catch {}
  const active = !isFile(profile);
  if (active && !uiuxRanSkill(input.transcriptPath)) return '';
  const message = ctx.message();
  // Only the closing line counts, so quoting the hook's own wording mid-message
  // does not release it.
  if (PENDING.test(lastLine(message).replace(/^[ \t\n\v\f\r`]+/, '').replace(/[ \t\n\v\f\r`]+$/, ''))) return '';
  if (isFile(stamp) && await askedOrWaiting(root, stamp)) return '';
  const { fastModeOn } = await import('../fast-mode.mjs');
  if (fastModeOn(input.transcriptPath, message)) return '';
  if (isFile(stamp) ? endingReleasedAny(message, stamp, input.sessionId, root) : message.includes('## Next session')) return '';
  const scan = await ctx.inflight();
  if (scan.ok && scan.rows.length > 0) return '';

  const { check: proof } = await import('../ui-proof.mjs');
  let result;
  try {
    result = proof({ root, base, active, deadline, native: true });
  } catch (error) {
    // Stores that cannot be read: ui-proof refuses with their error.
    if (!(error instanceof ExitError)) throw error;
    result = { status: error.status, out: error.message, timedOut: false };
  }
  // Status 2 means the check could not run (a bad base, no fingerprint); that
  // is not a pass, so it holds like status 1 and the reason carries the error.
  if (result.status === 0 || result.timedOut) return '';
  const lines = result.out.split('\n');
  let named = lines.filter((l) => /^ui-proof: FAIL (scope|coverage)/.test(l)).map((l) => `${l.slice('ui-proof: FAIL '.length)};`).join('').slice(0, 300);
  if (!named) named = lines[0].slice(0, 200);
  named = named.replace(/;$/, '');
  const act = active ? ' --active' : '';
  return jqOut({
    decision: 'block',
    reason: `Run the dagents:ui-ux Prove phase, then \`bash "${SHOWN}/scripts/ui-proof" check --base ${base}${act}\`; if the proof cannot happen this turn, end your message with the line \`UI proof: pending — <why>\`. Failure: UI files changed without a passing UI proof (${named}).`,
    systemMessage: 'dagents: Claude is proving the UI changes before it stops; nothing is needed from you.',
  });
}
