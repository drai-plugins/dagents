// scripts/ui-proof: the ui-ux skill's proof tool: which files are UI files,
// their fingerprint, a spec's contract items, stamping a proof report, and the
// gate that blocks the final review, finishing and a "done" claim until the UI
// is proven.
//
// Usage: ui-proof paths | fingerprint | changed --base REF
//        ui-proof contract SPEC [ID...]
//        ui-proof stamp REPORT
//        ui-proof check --base REF [--spec SPEC] [--active]
// Run inside the checkout; paths print repository-relative.
// check: exit 0 when the gate is off (no profile, no contract, no --active), no
// UI file differs from REF, or a proof report passes every step; otherwise one
// "ui-proof: FAIL <step>: <what>" line per failure and exit 1. Usage: exit 2.
//
// check() is the gate for a hook: { native: true } resolves as hooks do, and
// a deadline (epoch ms) ends it with status 2 and timedOut once git runs past
// it. DAGENTS_FAIL_AT=ui-proof-write fails the stamp's write.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { failAt } from './env.mjs';
import { replace } from './lock.mjs';
import { fsPath } from './paths.mjs';
import { dagentsName, dagentsResolve, dagentsStoresInit, ExitError, fenceReader } from './plan.mjs';
import {
  uiuxChanged, uiuxContractIds, uiuxField, uiuxFingerprint, uiuxGlobs, uiuxIds, uiuxItems, uiuxProfile, uiuxProofsDir, uiuxRows,
  uiuxSection,
} from './ui-ux.mjs';

const USAGE = 'usage: ui-proof paths | fingerprint | changed --base REF | contract SPEC [ID...] | stamp REPORT | check --base REF [--spec SPEC] [--active]';

class Die extends Error {}
class Late extends Error {}

const isFile = (p) => Boolean(statSync(p, { throwIfNoEntry: false })?.isFile());

function lines(file) {
  const text = readFileSync(file, 'utf8').replace(/\r/g, '');
  const out = text === '' ? [] : text.split('\n');
  if (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out;
}

function verifyBase(root, base, deadline) {
  let timeout;
  if (deadline !== undefined) {
    timeout = deadline - Date.now();
    if (timeout <= 0) throw new Late('verifying the base');
  }
  const result = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${base}^{commit}`], { timeout, stdio: 'ignore' });
  if (result.error?.code === 'ETIMEDOUT') throw new Late('verifying the base');
  if (result.status !== 0) throw new Die(`bad --base: ${base}`);
}

// A git step under the deadline: its timeout becomes Late.
function timed(step, fn) {
  try {
    return fn();
  } catch (error) {
    if (error?.timedOut) throw new Late(step);
    throw error;
  }
}

const ANY_ID = /(^|[^A-Za-z0-9-])(UI|UX|OP)-[0-9]+([^A-Za-z0-9-]|$)/;
const IMAGE = /\.(png|jpg|jpeg|webp|gif)$/;

function gate({ root, base, spec = '', active = false, deadline, native = false }, emit) {
  const open = native ? (p) => p : fsPath;
  const resolve = (given) => dagentsResolve(given, root, { native });
  const name = (file) => dagentsName(file, root, { native });
  verifyBase(root, base, deadline);
  let specBound = '';
  if (spec) {
    const specFile = resolve(spec);
    if (!isFile(open(specFile))) throw new Die(`no such spec: ${spec}`);
    if (uiuxContractIds(open(specFile)).length > 0) specBound = specFile;
  }
  if (!active && !isFile(uiuxProfile(root, { native })) && !specBound) {
    emit('ui-proof: ok — gate off (no UI profile, no UI/UX contract)');
    return 0;
  }
  let changed;
  try {
    changed = timed(`listing the UI files changed since ${base}`, () => uiuxChanged(root, base, { deadline, native }));
  } catch (error) {
    if (error instanceof Late) throw error;
    emit(`ui-proof: FAIL scope: cannot list the UI files changed since ${base}`);
    return 1;
  }
  if (changed.length === 0) {
    emit(`ui-proof: ok — no UI file differs from ${base}`);
    return 0;
  }
  let fp;
  try {
    fp = timed('fingerprinting the UI files', () => uiuxFingerprint(root, { deadline, native }));
  } catch (error) {
    if (error instanceof Late) throw error;
    throw new Die('cannot fingerprint the UI files');
  }
  let fails = [];
  const failed = (step, what) => fails.push(`${step}: ${what}`);
  const dir = uiuxProofsDir(root, { native });
  let names = [];
  try {
    names = readdirSync(open(dir));
  } catch {}
  names = names.filter((n) => n.endsWith('.md') && !n.startsWith('.') && !n.endsWith('.judge.md'))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const reports = [];
  let newest = '';
  for (const n of names) {
    const r = `${dir}/${n}`;
    if (specBound) {
      const rc = uiuxField(open(r), 'Contract');
      if (!rc || resolve(rc) !== specBound) continue;
    }
    newest = r;
    if (uiuxField(open(r), 'Fingerprint') === fp) reports.push(r);
  }
  if (reports.length === 0) {
    if (newest) failed('freshness', `${name(newest)} was stamped at ${uiuxField(open(newest), 'Fingerprint')}; the UI files are now at ${fp}`);
    else failed('report', `no proof report under ${name(dir)}${specBound ? ` names ${spec}` : ''}`);
    failed('scope', `UI files changed since ${base}: ${changed.slice(0, 10).map((p) => `${p} `).join('')}`);
  }
  // Several reports can carry the fingerprint, and names sort by slug, not
  // age: any one that passes proves the UI; otherwise the last one's failures
  // are printed.
  let report = '';
  for (report of reports) {
    fails = [];
    const file = open(report);
    const rc = uiuxField(file, 'Contract');
    let want = [];
    if (rc === 'touch') {
      want = uiuxIds(uiuxSection(file, 'Delta'));
      if (want.length === 0) failed('coverage', 'the touch report has no ## Delta items');
    } else {
      const cf = resolve(rc);
      if (isFile(open(cf))) {
        want = uiuxContractIds(open(cf));
        if (want.length === 0) failed('coverage', `${rc} has no ## UI/UX contract items`);
      } else {
        failed('coverage', `the report's contract ${rc} does not exist`);
      }
    }
    const rows = uiuxRows(file);
    for (const id of want) {
      if (!rows.some((row) => row.startsWith(`${id}\x1f`))) failed('coverage', `${id} has no row in ## Results`);
    }
    // An acceptance counts only with words after its label.
    const accepted = [];
    const inFence = fenceReader();
    for (const line of lines(file)) {
      if (inFence(line) || !line.startsWith('**Accepted by:**')) continue;
      const v = line.slice(16).replace(/^[ \t]+|[ \t]+$/g, '');
      if (v !== '') accepted.push(v);
    }
    const cells = rows.map((row) => row.split('\x1f'));
    const unverifiable = cells.filter((c) => c[1] === 'unverifiable').length;
    for (const [id, verdict, ev = '', note = ''] of cells) {
      if (!id) continue;
      if (verdict === 'pass' || verdict === 'deviation') {
        if (!ev || ev === '-') failed('evidence', `${id} is ${verdict} with no evidence`);
        if (verdict === 'deviation' && !/^[Cc]ites:[ \t\n\v\f\r]*[^ \t\n\v\f\r]/.test(note)) {
          failed('verdicts', `${id} is a deviation whose note does not start with "cites:" and its reason`);
        }
        for (const raw of ev.split(',')) {
          const item = raw.replace(/^[ \t\n\v\f\r`]+/, '').replace(/[ \t\n\v\f\r`]+$/, '');
          if (!IMAGE.test(item)) continue;
          const here = native && !/^([A-Za-z]:)?\//.test(item) ? `${root}/${item}` : open(item);
          if (!isFile(open(`${root}/${item}`)) && !isFile(here) && !isFile(open(resolve(item)))) {
            failed('evidence', `${id} cites ${item}, which does not exist`);
          }
        }
      } else if (verdict === 'fail') {
        failed('verdicts', `${id} failed: ${note || 'no note'}`);
      } else if (verdict === 'unverifiable') {
        // An acceptance covers the IDs it names; one that names none covers a
        // report with a single unverifiable row, never several.
        const naming = new RegExp(`(^|[^A-Za-z0-9-])${id}([^A-Za-z0-9-]|$)`);
        if (accepted.length === 0) {
          failed('verdicts', `${id} is unverifiable and the report has no **Accepted by:** line quoting the user`);
        } else if (!accepted.some((l) => naming.test(l)) && (unverifiable > 1 || accepted.every((l) => ANY_ID.test(l)))) {
          failed('verdicts', `${id} is unverifiable and no **Accepted by:** line names it; with several unverifiable rows each needs its own, for example **Accepted by:** ${id}: "<the user's words>"`);
        }
      } else {
        failed('verdicts', `${id} has the unknown verdict "${verdict}" (pass, deviation, fail or unverifiable)`);
      }
    }
    const judge = uiuxField(file, 'Judge');
    if (!judge) {
      failed('judge', 'no **Judge:** line; dispatch the judge seat (references/walkthrough.md)');
    } else {
      const [jv = '', jfp = ''] = judge.trim().split(/[ \t\n]+/);
      const jfile = judge.replace(/^[^ ]+ +[^ ]+ +(—|-) +/, '');
      if (jv !== 'ship') {
        failed('judge', `the judge said ${jv}`);
      } else if (jfp !== fp) {
        failed('judge', `the verdict is for ${jfp}; the UI files are at ${fp}; judge again`);
      } else {
        const jpath = open(resolve(jfile));
        if (!isFile(jpath)) {
          failed('judge', `the judge file ${jfile} does not exist`);
        } else {
          const kept = lines(jpath).filter((l) => !/^[ \t\n\v\f\r]*$/.test(l));
          const last = (kept[kept.length - 1] ?? '').replace(/[ \t\n\v\f\r]+$/, '');
          if (last !== `Verdict: ship ${fp}`) failed('judge', `${jfile} does not end with "Verdict: ship ${fp}"`);
        }
      }
    }
    if (fails.length === 0) {
      emit(`ui-proof: ok — ${name(report)} proves the UI at ${fp}`);
      return 0;
    }
  }
  for (const f of fails) emit(`ui-proof: FAIL ${f}`);
  if (report) emit(`ui-proof: report ${name(report)}`);
  return 1;
}

// Runs the gate, sending each line to emit(line, stream); a refusal goes to
// stderr with status 2, as the shell's die did.
function runGate(options, emit) {
  try {
    return { status: gate(options, emit), timedOut: false };
  } catch (error) {
    if (error instanceof Late) {
      emit(`ui-proof: FAIL deadline: the check ran past its deadline while ${error.message}`);
      return { status: 2, timedOut: true };
    }
    if (error instanceof Die) {
      emit(`ui-proof: ${error.message}`, 'stderr');
      return { status: 2, timedOut: false };
    }
    throw error;
  }
}

// The gate's lines as `out` holds them for `2>&1`: in order, the trailing
// newline cut.
export function check(options) {
  const out = [];
  const { status, timedOut } = runGate(options, (line) => out.push(line));
  return { status, out: out.join('\n'), timedOut };
}

function stamp(root, report) {
  const file = fsPath(report);
  if (!isFile(file)) throw new Die(`no such report: ${report}`);
  // Counted as the stamping below reads it: a line inside a fence is example text.
  const text = lines(file);
  const contractOutside = (() => {
    const inFence = fenceReader();
    return text.some((line) => !inFence(line) && line.startsWith('**Contract:**'));
  })();
  if (!contractOutside) throw new Die('the report has no **Contract:** line to stamp beside');
  let fp;
  try {
    fp = uiuxFingerprint(root);
  } catch {
    throw new Die('cannot fingerprint the UI files');
  }
  const has = uiuxField(file, 'Fingerprint') !== '';
  const out = [];
  const inFence = fenceReader();
  let put = false;
  for (const line of text) {
    if (inFence(line)) {
      out.push(line);
      continue;
    }
    if (line.startsWith('**Fingerprint:**')) {
      out.push(`**Fingerprint:** ${fp}`);
      continue;
    }
    // A judge line for another fingerprint judged other code: drop it, so an
    // edit after the verdict needs a new verdict.
    if (line.startsWith('**Judge:**') && line.slice(10).replace(/^[ \t]+/, '').split(/[ \t]+/)[1] !== fp) continue;
    out.push(line);
    if (!has && !put && line.startsWith('**Contract:**')) {
      out.push(`**Fingerprint:** ${fp}`);
      put = true;
    }
  }
  try {
    if (failAt('ui-proof-write')) throw new Error('DAGENTS_FAIL_AT=ui-proof-write');
    replace(report, out.map((l) => `${l}\n`).join(''));
  } catch {
    throw new Die(`cannot write ${report}`);
  }
  return `ui-proof: stamped ${fp} in ${report}`;
}

function parseArgs(args) {
  const options = { base: '', spec: '', active: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base' || args[i] === '--spec') {
      if (i + 1 >= args.length) throw new Die(USAGE);
      options[args[i].slice(2)] = args[++i];
    } else if (args[i] === '--active') options.active = true;
    else throw new Die(USAGE);
  }
  if (!options.base) throw new Die(USAGE);
  return options;
}

const print = (list) => { if (list.length > 0) process.stdout.write(`${list.join('\n')}\n`); };

function run(args) {
  if (args.length < 1) throw new Die(USAGE);
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  if (top.status !== 0) throw new Die('not inside a git checkout');
  const root = top.stdout.replace(/\n+$/, '');
  try {
    dagentsStoresInit(root);
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    if (error.message) process.stderr.write(`${error.message}\n`);
    return error.status;
  }
  const [cmd, ...rest] = args;
  switch (cmd) {
    case 'paths':
      if (rest.length !== 0) throw new Die(USAGE);
      print(uiuxGlobs(root));
      return 0;
    case 'fingerprint':
      if (rest.length !== 0) throw new Die(USAGE);
      try {
        print([uiuxFingerprint(root)]);
        return 0;
      } catch {
        return 1;
      }
    case 'changed': {
      const { base } = parseArgs(rest);
      verifyBase(root, base);
      try {
        print(uiuxChanged(root, base));
        return 0;
      } catch {
        return 1;
      }
    }
    case 'contract': {
      if (rest.length < 1) throw new Die(USAGE);
      const f = dagentsResolve(rest[0], root);
      if (!isFile(fsPath(f))) throw new Die(`no such spec: ${f}`);
      print(rest.length === 1 ? uiuxContractIds(fsPath(f)) : uiuxItems(fsPath(f), 'UI/UX contract', rest.slice(1)));
      return 0;
    }
    case 'stamp':
      if (rest.length !== 1) throw new Die(USAGE);
      process.stdout.write(`${stamp(root, rest[0])}\n`);
      return 0;
    case 'check': {
      const options = parseArgs(rest);
      return runGate({ root, ...options }, (line, stream) => process[stream === 'stderr' ? 'stderr' : 'stdout'].write(`${line}\n`)).status;
    }
    default:
      throw new Die(USAGE);
  }
}

export function main(args) {
  try {
    return run(args);
  } catch (error) {
    if (!(error instanceof Die)) throw error;
    process.stderr.write(`ui-proof: ${error.message}\n`);
    return 2;
  }
}
