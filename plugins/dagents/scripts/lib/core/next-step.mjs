// next-step, every mode: scripts/next-step is only the node entry that runs
// main(argv) here.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { main as autoRun } from './auto-run.mjs';
import { isoNow, now, pause, trAlnum } from './env.mjs';
import { inFlight } from './in-flight.mjs';
import { LockFailed, lockBase, locked, renameOver, replace } from './lock.mjs';
import { msysDir, msysPwd, msysVar, spawnFound, strerror, toNative } from './paths.mjs';
import {
  ExitError, basenameOf, dagentsDocsRoot, dagentsHandoffFile, dagentsHandoffFiles, dagentsHandoffKeyCheck, dagentsLedgerDir, dagentsName, dagentsNameKey,
  dagentsNameSpellings, dagentsPath, dagentsResolve, dagentsRoots, dagentsStoresInit, dagentsSubshell, dirnameOf,
  ledgerBlocked, ledgerDone, ledgerLeftInline, planAmendmentsFile, planApplyAmendments, planCheckout, planFinalReviewState, planHeader,
  planHeaderLine, planIsCodex, planLedgerAny, planLocate, planPrimaryRoot, planRequireSameProject,
  planTasks, planWorktreeKind, pwd,
} from './plan.mjs';
import { readFields, readTabs, registerCells, registerOpen, registerPlanRows } from './register.mjs';
import { programmeScope, roadmapCurrent, roadmapFile, roadmapRegisters, roadmapRows } from './roadmap.mjs';
import { reviewRouteTask, routeRows, specPlanFiles } from './route.mjs';
import { internalErrorLine } from './run.mjs';
import { currentSessionId, fsPath, sameFile, sessionAgeText, sessionClaimGone, sessionGone } from './session.mjs';
import { wsGet, wsLanePlan, wsTop, wsUnreadable } from './workspace.mjs';

const win32 = process.platform === 'win32';
const USAGE = 'usage: next-step [--host claude|codex] [--print|--target] [--notes FILE] [--complete|--kept [--launch-in DIR]] PLAN_FILE | next-step [--host claude|codex] [--print|--target] [--notes FILE] --draft DRAFT_FILE --next ACTION | next-step [--host claude|codex] [--print|--target] [--notes FILE] [--key KEY] --adhoc --phase design|build --next ACTION | next-step [--host claude|codex] [--print|--target] [--notes FILE] [--key KEY] --project | next-step [--host claude|codex] --print --handoff FILE';

// The shell's exit: STATUS ends the (possibly nested) call.
class Exit extends Error {
  constructor(status) {
    super('');
    this.status = status;
  }
}

const warn = (text) => process.stderr.write(`${text}\n`);
// What a command substitution keeps.
const sub = (text) => text.replace(/\n+$/, '');
const isFile = (f) => Boolean(f) && fs.statSync(fsPath(f), { throwIfNoEntry: false })?.isFile() === true;
const isDir = (d) => Boolean(d) && fs.statSync(fsPath(d), { throwIfNoEntry: false })?.isDirectory() === true;
const lines = (text) => (text === '' ? [] : text.split('\n'));
const absolute = (p) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);

// Handoff questions are top-level bullets. Keep any option or context lines
// below each bullet when replacing notes, including across checkouts.
const questionSection = /^## Open questions[ \t]*\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/m;
function openQuestions(text) {
  const section = questionSection.exec(text);
  if (!section) return [];
  return section[1].replace(/\r\n/g, '\n').split(/(?=^- )/m).filter((q) => q.startsWith('- ')).map((q) => q.trimEnd());
}

function carryQuestions(text, questions) {
  const present = new Set(openQuestions(text));
  const missing = [...new Set(questions)].filter((q) => !present.has(q));
  if (!missing.length) return text;
  const section = questionSection.exec(text);
  const at = section ? section.index + section[0].length : text.search(/^## Next session\s*$/m);
  const before = section ? text.slice(0, at).trimEnd() + '\n' : text.slice(0, at) + '## Open questions\n\n';
  return before + missing.join('\n') + '\n\n' + text.slice(at);
}

function git(args, cwd) {
  return spawnFound('git', args, { encoding: 'utf8', cwd });
}

// $(git … 2>/dev/null | tr -d '\r') under set -e and pipefail: a failing git
// ends the command with its status.
function gitStrict(args) {
  const result = git(args);
  if (result.status !== 0) throw new Exit(result.status ?? 1);
  return sub(result.stdout.replace(/\r/g, ''));
}

// The value of a substitution whose failure the shell ignores, or null.
function gitOut(args) {
  const result = git(args);
  return result.status === 0 ? sub(result.stdout.replace(/\r/g, '')) : null;
}

function readText(file) {
  try {
    return fs.readFileSync(fsPath(file), 'utf8').replace(/\r/g, '');
  } catch {
    return null;
  }
}

// `command -v NAME` answers.
function onPath(name) {
  for (const dir of (process.env.PATH || '').split(win32 ? ';' : ':')) {
    for (const file of win32 ? [`${dir || '.'}/${name}`, `${dir || '.'}/${name}.exe`] : [`${dir || '.'}/${name}`]) {
      try {
        fs.accessSync(file, fs.constants.X_OK);
        if (isFile(file)) return true;
      } catch {}
    }
  }
  return false;
}

// `bash auto-run ARGS… >/dev/null 2>&1`-like, in process: { status, out }.
// The environment is restored whole, as a child's changes never reach its
// parent: auto-run sets AR_RUN_FILE, AR_VERSION_CHECKED and its budget caller.
function autoRunCall(args, env = {}) {
  const write = { out: process.stdout.write, err: process.stderr.write };
  const saved = { ...process.env };
  let out = '';
  let status;
  process.stdout.write = (chunk) => {
    out += String(chunk);
    return true;
  };
  process.stderr.write = () => true;
  try {
    Object.assign(process.env, env);
    status = autoRun(args);
  } catch {
    status = 1;
  } finally {
    process.stdout.write = write.out;
    process.stderr.write = write.err;
    for (const name of Object.keys(process.env)) if (!Object.hasOwn(saved, name)) delete process.env[name];
    Object.assign(process.env, saved);
  }
  return { status, out };
}

// `bash in-flight 2>/dev/null`, in process: { lines, status }.
function inFlightCall() {
  const err = process.stderr.write;
  process.stderr.write = () => true;
  try {
    return inFlight();
  } finally {
    process.stderr.write = err;
  }
}

// rm -f FILE: false when it fails.
function removeFile(file) {
  try {
    fs.rmSync(fsPath(file), { force: true });
    return true;
  } catch {
    return false;
  }
}

// dagents_self_ignore DIR
function selfIgnore(dir) {
  const lstat = (p) => fs.lstatSync(fsPath(p), { throwIfNoEntry: false });
  if (!lstat(dir)?.isDirectory() || lstat(`${dir}/.gitignore`)) return;
  try {
    fs.writeFileSync(fsPath(`${dir}/.gitignore`), '*\n', { flag: 'wx' });
  } catch {}
}

// The records awk reads from TEXT: the last one needs no newline.
function awkRecords(text) {
  if (text === '') return [];
  const records = text.split('\n');
  if (text.endsWith('\n')) records.pop();
  return records;
}

// _plan_roots ROOT — "<root>\t<name prefix>" for each place a plan name can be
// read from: the docs root in use, then the docs directory and top level of
// the checkout and of every worktree; a worktree path holding a newline is
// left out.
export function planRoots(root) {
  const roots = dagentsRoots();
  const top = roots.top || root;
  const out = [`${roots.docsRoot}\tdocs/dagents`];
  const z = git(['-C', top, 'worktree', 'list', '--porcelain', '-z']);
  const fields = z.status === 0 ? z.stdout.split('\0').slice(0, -1)
    : git(['-C', top, 'worktree', 'list', '--porcelain']).stdout.replace(/\r/g, '').split('\n').slice(0, -1);
  for (const field of [`worktree ${top}`, ...fields]) {
    if (!field.startsWith('worktree ')) continue;
    let tree = field.slice('worktree '.length);
    if (tree.includes('\n')) continue;
    tree = dagentsPath(tree);
    out.push(`${tree || '.'}/docs/dagents\tdocs/dagents`, `${tree}\t`);
  }
  return out;
}

const executionSkill = (line) => (/^\*\*Execution:\*\*[ \t]*`?inline/.test(line) ? 'executing-plans' : 'subagent-driven-development');

// The scripts directory, for review-route's own name.
const SCRIPTS = fileURLToPath(new URL('../..', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '');

// FN with its stderr discarded; null where it throws an exit.
function quietly(fn) {
  const write = process.stderr.write;
  process.stderr.write = () => true;
  try {
    return fn();
  } catch (error) {
    if (error instanceof ExitError) return null;
    throw error;
  } finally {
    process.stderr.write = write;
  }
}

// $(cd DIR && pwd -P), or null.
function physical(dir) {
  if (!isDir(dir)) return null;
  try {
    return win32 ? msysDir(dir) : fs.realpathSync(dir);
  } catch {
    return null;
  }
}

// _plan_physical PATH — PATH with symbolic links resolved where its directory
// exists, else unchanged.
function planPhysical(p) {
  if (isDir(p)) {
    const dir = physical(p);
    if (dir !== null) return dagentsPath(dir);
  } else {
    const dir = physical(dirnameOf(p));
    if (dir !== null) return dagentsPath(`${dir}/${basenameOf(p)}`);
  }
  return p;
}

// plan_name ROOT NAME — NAME; an absolute NAME named from the roots instead,
// the deepest root holding it winning, as written and then physically.
function planName(root, given) {
  let name = given.replace(/\\/g, '/');
  if (!(name.startsWith('/') || /^[A-Za-z]:\//.test(name))) return given;
  dagentsStoresInit(root);
  name = dagentsPath(name);
  let best = '';
  let bestLen = 0;
  for (const pass of ['written', 'physical']) {
    const candidate = pass === 'written' ? name : planPhysical(name);
    for (const line of planRoots(root)) {
      let [r, prefix] = readTabs(line, 2);
      if (pass !== 'written') r = planPhysical(r);
      if (candidate.startsWith(`${r}/`) && r.length > bestLen) {
        bestLen = r.length;
        best = `${prefix ? `${prefix}/` : ''}${candidate.slice(r.length + 1)}`;
      }
    }
    if (best) return best;
  }
  return name;
}

// plan_finished ROOT NAME — the completed.md beside the plan records it by
// its backticked name.
function planFinished(root, given) {
  const name = planName(root, given);
  if (/^(\/|[A-Za-z]:\/|[A-Za-z]:\\)/.test(name)) return false;
  const file = `${dirnameOf(resolveName(name, root))}/completed.md`;
  if (!isFile(file)) return false;
  const text = fs.readFileSync(fsPath(file), 'utf8');
  return dagentsNameSpellings(name).some((s) => text.includes(`\`${s}\``));
}

// $(dagents_resolve NAME DIR): what it prints, its message on stderr.
function resolveName(name, dir) {
  try {
    return dagentsResolve(name, dir);
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    if (error.message) warn(error.message);
    return '';
  }
}

function executionLaunch(line) {
  // Only launch words: a printed block is pasted, or sent to a lane's tmux.
  const cmd = /claude --model [\][A-Za-z0-9._:@/+=-]+ --effort [a-z]+/.exec(line)?.[0];
  if (cmd) return cmd;
  const pair = /codex [a-z0-9.-]+ \/ [a-z]+/.exec(line)?.[0];
  if (!pair) return '';
  const w = pair.split(' ');
  return `codex -m ${w[1]} -c model_reasoning_effort=${w[3]}`;
}

// draft_planned ROOT DRAFT — a plan's Spec line names DRAFT.
function draftPlanned(root, draft) {
  const want = dagentsNameKey(draft);
  for (const line of specPlanFiles(root, draft, planRoots(root))) {
    const [, file] = readTabs(line, 3);
    const text = readText(file) ?? '';
    const found = text.split('\n').find((l) => l.startsWith('**Spec:**'));
    let spec = found === undefined ? '' : found.slice('**Spec:**'.length).replace(/^[ \t\n\v\f\r]+/, '');
    const quoted = /^`([^`]*)`/.exec(spec);
    spec = quoted ? quoted[1] : spec.replace(/[ \t\n\v\f\r][^]*$/, '');
    if (dagentsNameKey(spec) === want) return true;
  }
  return false;
}

export function main(argv) {
  try {
    return compute(argv, { out: (text) => process.stdout.write(text) });
  } catch (error) {
    if (error instanceof Exit) return error.status;
    if (error instanceof ExitError) {
      if (error.message) warn(error.message);
      return error.status;
    }
    throw error;
  }
}

// `cd DIR && bash next-step --target PLAN` for auto-run's arHandoff, in
// process: { status, stdout, stderr }. A child's cd and roots never reach its
// parent, so the working directory, PWD and the roots are restored after it.
export function target(plan, dir) {
  const write = { out: process.stdout.write, err: process.stderr.write };
  const cwd = process.cwd();
  const pwdVar = process.env.PWD;
  let stdout = '';
  let stderr = '';
  let status;
  process.stdout.write = (chunk) => {
    stdout += String(chunk);
    return true;
  };
  process.stderr.write = (chunk) => {
    stderr += String(chunk);
    return true;
  };
  try {
    process.chdir(fsPath(dir));
    process.env.PWD = win32 ? msysPwd(dir) : dir;
    status = dagentsSubshell(() => main(['--target', plan]));
  } catch (error) {
    const line = `${internalErrorLine('next-step', error)}\n`;
    stdout += line;
    stderr += line;
    if (process.env.DAGENTS_DEBUG === '1' && error instanceof Error && error.stack) stderr += `${error.stack}\n`;
    status = 1;
  } finally {
    process.stdout.write = write.out;
    process.stderr.write = write.err;
    process.chdir(cwd);
    if (pwdVar === undefined) delete process.env.PWD;
    else process.env.PWD = pwdVar;
  }
  return { status, stdout, stderr };
}

// One next-step call; OPTS.out takes stdout, OPTS.handoff names the handoff a
// recompute prints for (DAGENTS_NEXT_STEP_HANDOFF).
function compute(argv, opts) {
  const out = opts.out;
  const fail = (status, message) => {
    out(`next-step: ${message}\n`);
    warn(`next-step: ${message}`);
    throw new Exit(status);
  };
  const usage = () => fail(2, USAGE);
  const nsHandoff = opts.handoff ?? process.env.DAGENTS_NEXT_STEP_HANDOFF ?? '';

  const sessionId = currentSessionId();
  let host = sessionId.startsWith('codex-') ? 'codex' : 'claude';
  let hostGiven = 0;
  let printOnly = 0;
  let targetOnly = 0;
  let notesFile = '';
  let keyArg = '';
  let launchIn = '';
  let args = [];
  for (let i = 0; i < argv.length;) {
    const a = argv[i];
    const more = i + 1 < argv.length;
    if (a === '--print') {
      printOnly = 1;
      i += 1;
    } else if (a === '--target') {
      targetOnly = 1;
      i += 1;
    } else if (a === '--notes' || a === '--key' || a === '--launch-in') {
      if (!more || !argv[i + 1]) usage();
      if (a === '--notes') {
        notesFile = argv[i + 1];
        if (!absolute(notesFile)) notesFile = `${pwd()}/${notesFile}`;
      } else if (a === '--key') keyArg = argv[i + 1];
      else launchIn = argv[i + 1];
      i += 2;
    } else if (a === '--host') {
      if (!more) usage();
      if (argv[i + 1] !== 'claude' && argv[i + 1] !== 'codex') usage();
      host = argv[i + 1];
      hostGiven = 1;
      i += 2;
    } else {
      args.push(a);
      i += 1;
    }
  }

  let complete = 0;
  let kept = 0;
  let draft = 0;
  let adhoc = 0;
  let project = 0;
  let latestMode = 0;
  let handoffFile = '';
  let phase = '';
  let nextAction = '';
  switch (args[0]) {
    case '--handoff':
      latestMode = 1;
      if (!(args.length >= 2 && args[1])) usage();
      handoffFile = args[1];
      args = args.slice(2);
      if (!(args.length === 0 && printOnly === 1 && targetOnly === 0)) usage();
      break;
    case '--project':
      project = 1;
      args = args.slice(1);
      if (args.length !== 0) usage();
      break;
    case '--complete':
      complete = 1;
      args = args.slice(1);
      break;
    case '--kept':
      kept = 1;
      args = args.slice(1);
      break;
    case '--draft':
      draft = 1;
      args = args.slice(1);
      if (!(args.length === 3 && args[1] === '--next' && args[2])) usage();
      nextAction = args[2];
      args = [args[0]];
      break;
    case '--adhoc':
      adhoc = 1;
      args = args.slice(1);
      if (!(args.length === 4 && args[0] === '--phase' && args[2] === '--next' && args[3])) usage();
      if (args[1] !== 'design' && args[1] !== 'build') usage();
      phase = args[1];
      nextAction = args[3];
      break;
    default:
  }
  if (latestMode !== 0 && !(notesFile === '' && keyArg === '')) usage();
  if (launchIn && complete !== 1 && kept !== 1) usage();
  if (keyArg) {
    if (!((adhoc === 1 || project === 1) && !process.env.CLAUDE_CODE_SESSION_ID)) usage();
    if (!dagentsHandoffKeyCheck('adhoc', keyArg)) usage();
  }
  if (notesFile && printOnly === 0 && targetOnly === 0 && !isFile(notesFile)) fail(2, `no notes file at ${notesFile}`);

  const launchFor = (tier) => {
    if (host === 'codex') return 'codex -m gpt-6.2-sol -c model_reasoning_effort=high';
    return tier === 'design' ? 'claude --model opus --effort high' : 'claude --model sonnet --effort high';
  };

  const showToplevel = () => {
    const result = git(['rev-parse', '--show-toplevel']);
    if (result.status !== 0) fail(2, 'not inside a git repository');
    return sub(result.stdout);
  };

  let root;
  let primary;
  let plan = '';
  let rel = '';
  let slug = '';
  let planRoot = '';
  if (adhoc === 1 || project === 1 || latestMode === 1) {
    root = showToplevel();
    primary = planPrimaryRoot(root) ?? '';
  } else {
    if (args.length !== 1) usage();
    plan = planLocate(args[0]);
    if (!isFile(plan)) fail(2, `no such file: ${plan} — run it from the repository root, or check the plan path`);
    try {
      planRequireSameProject(plan, 'next-step');
    } catch (error) {
      if (!(error instanceof ExitError)) throw error;
      fail(2, error.message.replace(/^next-step: /, ''));
    }
    root = showToplevel();
    primary = planPrimaryRoot(root) ?? '';
    dagentsStoresInit(root);
    rel = dagentsName(plan);
    slug = basenameOf(plan, '.md');
    planRoot = planCheckout(root, plan);
  }
  const wsRec = wsUnreadable(root);
  if (wsRec !== null) fail(2, `cannot read the workspace record ${wsRec}; repair it first`);
  dagentsStoresInit(root);

  if (launchIn) {
    const native = toNative(launchIn);
    const liTop = gitOut(['-C', native, 'rev-parse', '--show-toplevel']);
    if (liTop === null) usage();
    const liCommon = gitOut(['-C', native, 'rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (liCommon === null) usage();
    const rootCommon = gitOut(['-C', root, 'rev-parse', '--path-format=absolute', '--git-common-dir']);
    if (rootCommon === null) usage();
    if (!(liTop && sameFile(liCommon, rootCommon))) usage();
    launchIn = liTop;
  }

  let key = '';
  if (latestMode === 1) {
    // no key
  } else if (printOnly === 1 && nsHandoff) {
    key = basenameOf(nsHandoff, '.md');
  } else if (adhoc === 1 || project === 1) {
    if (keyArg) key = keyArg;
    else if (sessionId.startsWith('codex-')) key = `adhoc-${crypto.createHash('sha256').update(sessionId).digest('hex').slice(0, 8)}`;
    else if (sessionId) key = `adhoc-${[...sessionId].slice(0, 8).join('')}`;
    else if (printOnly === 1 || targetOnly === 1) key = `adhoc-${crypto.randomBytes(4).toString('hex')}`;
    else fail(2, 'an --adhoc or --project handoff needs CLAUDE_CODE_SESSION_ID or --key KEY (next-step --target prints one)');
  } else {
    key = slug;
    if (!dagentsHandoffKeyCheck(draft === 1 ? 'draft' : 'plan', key)) fail(2, `handoff: invalid key ${key}`);
  }
  let ownHandoff = '';
  if (printOnly === 1 && nsHandoff) ownHandoff = nsHandoff;
  else if (key) {
    const write = process.stderr.write;
    process.stderr.write = () => true;
    try {
      ownHandoff = dagentsHandoffFile(key);
    } finally {
      process.stderr.write = write;
    }
    if (ownHandoff === null) fail(2, `handoff: invalid key ${key}`);
  }

  let statusLine = '';
  let nextLine = '';
  let prompt = '';
  let launch = 1;
  let launchCmd = '';
  let launchPlan = '';
  let routeLaunchDir = '';
  let routeHeld = '';
  let keptShape = '';
  let hasLedger = 0;
  let escalatedAt = '';
  let ledgerRoot = '';
  let branch = '';
  let keptBase = '';
  let roadmap = '';
  let currentMs = '';
  let msRegs = [];
  let openRows = [];
  let regList = '';
  let outsideMs = '';

  const finishedTarget = () => {
    if (launchIn) return launchIn;
    if (wsLanePlan(root) !== null) {
      const ws = wsTop(root);
      if (ws !== null) return ws;
    }
    if (!sameFile(root, primary)) {
      const kind = planWorktreeKind(root, primary) ?? 'none';
      if (kind !== 'made') return root;
    }
    return primary;
  };
  const handoffTarget = () => {
    if ((complete === 1 || project === 1) && routeLaunchDir) return routeLaunchDir;
    if (complete === 1) return finishedTarget();
    if (keptShape === 'blocked') return planRoot;
    if (kept === 1 || draft === 1 || adhoc === 1 || project === 1) return root;
    if (hasLedger === 1) return ledgerRoot;
    return planRoot || root;
  };

  if (latestMode === 1) {
    const gone = (message) => {
      warn(`next-step: ${message}`);
      throw new Exit(6);
    };
    const unreadable = (message) => {
      warn(`next-step: ${message}`);
      throw new Exit(2);
    };
    let latest = handoffFile;
    if (!absolute(latest)) latest = `${pwd()}/${latest}`;
    if (!isFile(latest)) gone(`no handoff at ${latest}`);
    const source = fs.readFileSync(fsPath(latest), 'utf8').replace(/\r\n/g, '\n');
    const questions = openQuestions(source);
    if (questions.length) {
      const marker = source.match(/^<!-- next-step: .* -->$/gm)?.at(-1);
      out(`## Next session\n\n**Status:** Handoff \`${latest}\` awaits an answer.\n**Next:** Claim the handoff and resolve its open questions before continuing.\n\n${questions.join('\n')}\n`);
      if (marker) out(`${marker}\n`);
      return 0;
    }
    const section = [];
    let on = false;
    for (const line of source.replace(/\n$/, '').split('\n')) {
      if (/^## Next session[ \t]*$/.test(line)) {
        on = true;
        section.push(line);
        continue;
      }
      if (on && line.startsWith('## ')) break;
      if (on) section.push(line);
    }
    let stored = sub(section.join('\n'));
    if (!stored) unreadable(`${latest} has no Next session section`);
    let marker = stored.split('\n').filter((l) => /^<!-- next-step: .* -->$/.test(l)).pop() ?? '';
    const kept_ = stored.split('\n').filter((l) => !l.startsWith('<!-- next-step: '));
    let last = 0;
    kept_.forEach((l, i) => {
      if (/[^ \t\n]/.test(l)) last = i + 1;
    });
    stored = sub(kept_.slice(0, last).map((l) => `${l}\n`).join(''));
    const storedBlock = (why) => {
      if (why) warn(`next-step: kept as stored: ${why}`);
      out(`${stored}\n${marker}\n`);
      throw new Exit(0);
    };
    if (!marker) {
      const at = Math.floor(fs.statSync(fsPath(latest)).mtimeMs / 1000);
      marker = `<!-- next-step: kind=none subject=- at=${at} -->`;
      storedBlock();
    }
    let m = marker.slice('<!-- next-step: '.length, -' -->'.length);
    const atAt = m.lastIndexOf(' at=');
    if (atAt >= 0) m = m.slice(0, atAt);
    const subjectAt = m.indexOf(' subject=');
    const mSubject = subjectAt >= 0 ? m.slice(subjectAt + ' subject='.length) : m;
    let mKind = '';
    let mBranch = '';
    let mChoice = '';
    let mBase = '';
    let mDone = '0';
    let mClosed = '0';
    for (const word of (subjectAt >= 0 ? m.slice(0, subjectAt) : m).split(/[ \t\n]+/).filter(Boolean)) {
      if (word.startsWith('kind=')) mKind = word.slice(5);
      else if (word.startsWith('branch=')) mBranch = word.slice(7);
      else if (word.startsWith('choice=')) mChoice = word.slice(7);
      else if (word.startsWith('base=')) mBase = word.slice(5);
      else if (word.startsWith('done=')) mDone = word.slice(5);
      else if (word.startsWith('closed=')) mClosed = word.slice(7);
      else if (word === 'host=codex' && hostGiven !== 1) host = 'codex';
    }
    // eslint-disable-next-line no-control-regex
    const cntrl = /[\x00-\x1f\x7f]/;
    if (/[^0-9]/.test(`${mDone}${mClosed}`)) unreadable(`malformed marker counts: ${marker}`);
    if (['plan', 'complete', 'kept', 'draft'].includes(mKind)) {
      if (mSubject.startsWith('-') || cntrl.test(mSubject) || mSubject === '') unreadable(`malformed marker subject: ${mSubject}`);
      if (!mSubject.endsWith('.md')) unreadable(`malformed marker subject: ${mSubject}`);
    }
    let terminalGone = 0;
    let recomputeIn = root;
    let launchArgs = [];
    const recompute = (...rest) => {
      let buffer = '';
      let status = 0;
      try {
        process.chdir(recomputeIn);
        process.env.PWD = win32 ? msysPwd(recomputeIn) : recomputeIn;
        status = compute(['--host', host, '--print', ...launchArgs, ...rest], {
          out: (text) => (buffer += text),
          handoff: latest,
        });
      } catch (error) {
        if (error instanceof Exit) status = error.status;
        else if (error instanceof ExitError) {
          if (error.message) warn(error.message);
          status = error.status;
        } else if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') status = 1;
        else throw error;
      }
      const text = sub(buffer);
      if (status !== 0) {
        out(`${text}\n`);
        throw new Exit(status);
      }
      if (terminalGone === 1 && text.split('\n').some((l) => l.startsWith('**Next:** Nothing — '))) gone('the recomputed block is terminal');
      out(`${text}\n${marker}\n`);
      throw new Exit(0);
    };
    if (mBase && (mKind === 'complete' || (mKind === 'kept' && mChoice === 'keep'))) {
      if (mBase.startsWith('-') || cntrl.test(mBase)) unreadable(`malformed marker base: ${mBase}`);
      recomputeIn = '';
      const list = git(['-C', root, 'worktree', 'list', '--porcelain']);
      if (list.status === 0) {
        let wt = '';
        for (const line of list.stdout.replace(/\r/g, '').split('\n')) {
          if (line.startsWith('worktree ')) wt = line.slice(9);
          if (line === `branch refs/heads/${mBase}`) {
            recomputeIn = wt;
            break;
          }
        }
      }
      if (!recomputeIn) storedBlock(`no checkout is on ${mBase}`);
      const top = gitOut(['-C', toNative(dirnameOf(latest)), 'rev-parse', '--show-toplevel']);
      if (top === null || !top) storedBlock('the handoff is in no checkout');
      launchArgs = ['--launch-in', top];
    }
    const verify = (ref) => git(['-C', primary, 'rev-parse', '--verify', '--quiet', ref]);
    switch (mKind) {
      case 'plan': {
        if (planFinished(root, mSubject)) gone(`the plan is finished: ${mSubject}`);
        if (/^\*\*Status:\*\* .*([1-9][0-9]* of [0-9]+|all [0-9]+) tasks complete/m.test(stored)) {
          let ledger = null;
          try {
            ledger = planLedgerAny(root, mSubject);
          } catch (error) {
            if (!(error instanceof ExitError)) throw error;
            if (error.message) warn(error.message);
          }
          if (ledger === null && !planFinished(root, mSubject)) gone(`the ledger is gone and the plan is unrecorded: ${mSubject}`);
        }
        recompute(mSubject);
        break;
      }
      case 'complete':
        terminalGone = 1;
        recompute('--complete', mSubject);
        break;
      case 'project':
        terminalGone = 1;
        recompute('--project');
        break;
      case 'kept': {
        if (planFinished(root, mSubject)) recompute('--complete', mSubject);
        const keptRef = mBranch.startsWith('detached:') ? `${mBranch.slice('detached:'.length)}^{commit}` : `refs/heads/${mBranch}`;
        if (mBranch.startsWith('-') || mBranch.startsWith('detached:-')) unreadable(`malformed marker branch: ${mBranch}`);
        const symbolic = () => sub((git(['-C', primary, 'symbolic-ref', '--short', '-q', 'HEAD']).stdout ?? '').replace(/\r/g, ''));
        if (mChoice === 'keep') {
          if (verify(keptRef).status !== 0) recompute('--complete', mSubject);
          const head = sub((git(['-C', primary, 'rev-parse', '--abbrev-ref', 'HEAD']).stdout ?? '').replace(/\r/g, ''));
          if (git(['-C', primary, 'merge-base', '--is-ancestor', keptRef, head]).status === 0 && symbolic() !== mBranch) recompute('--complete', mSubject);
          recompute('--kept', mSubject);
        }
        if (verify(keptRef).status !== 0) gone(`the kept branch ${mBranch} is gone`);
        let onKept = 0;
        if (mBranch.startsWith('detached:')) {
          if (git(['-C', primary, 'symbolic-ref', '-q', 'HEAD']).status !== 0) {
            const a = sub((verify('HEAD').stdout ?? '').replace(/\r/g, ''));
            const b = sub((verify(keptRef).stdout ?? '').replace(/\r/g, ''));
            if (a === b) onKept = 1;
          }
        } else if (symbolic() === mBranch) onKept = 1;
        if (onKept !== 1 && git(['-C', primary, 'merge-base', '--is-ancestor', keptRef, 'HEAD']).status === 0) gone(`the kept branch ${mBranch} is merged`);
        storedBlock();
        break;
      }
      case 'draft':
        if (!isFile(resolveName(mSubject, root))) gone(`the draft ${mSubject} is gone`);
        if (draftPlanned(root, mSubject)) gone(`a plan's Spec line names the draft ${mSubject}`);
        storedBlock();
        break;
      case 'adhoc':
        storedBlock();
        break;
      default:
        unreadable(`unknown marker kind: ${mKind || 'none'}`);
    }
  }

  const routeCtx = (finished, outside) => ({
    root, finished, ms: currentMs, outsideMs: outside, planName, planFinished, planRoots, executionLaunch, executionSkill, launchFor,
  });
  const collectRows = (regs) => {
    openRows = [];
    regList = '';
    outsideMs = '';
    for (const regFile of regs) {
      if (!regFile) continue;
      const rows = registerOpen(regFile);
      if (rows.length === 0) continue;
      if (currentMs && !msRegs.includes(regFile)) outsideMs = '1';
      regList = `${regList ? `${regList}, ` : ''}\`${dagentsName(regFile)}\``;
      for (const row of rows) openRows.push(`${regFile}\t${row}`);
    }
    openRows = openRows.filter((row) => row !== '');
  };
  const scopeRegisters = (scope) => scope.map((l) => l.split('\t')).filter((f) => f[0] === 'register').map((f) => f[1] ?? '');
  const scopeRoadmap = (scope) => {
    const map = roadmapFile(root);
    if (!map) return '';
    const prog = scope.map((l) => l.split('\t')).find((f) => f[0] === 'programme')?.[1] ?? '';
    if (prog && dagentsNameKey(prog) === dagentsNameKey(dagentsName(map, root))) return map;
    const regs = scopeRegisters(scope);
    if (regs.length === 0) return '';
    for (const row of roadmapRows(map)) {
      const mreg = readFields(registerCells(row), 6, '\x1f')[3];
      if (!mreg) continue;
      if (regs.includes(resolveName(mreg, root))) return map;
    }
    return '';
  };
  let route = null;
  const allBuilt = () => route.built && route.built.split(',').filter((s) => s !== '').length === openRows.length;
  const renderRows = () => {
    const openN = openRows.length;
    let rowList = openRows.slice(0, 3).map((row, i) => {
      const f = row.split('\t');
      return `${i > 0 ? '; ' : ''}#${f[1] ?? ''} ${f[2] ?? ''}`;
    }).join('');
    if (openN > 3) rowList += ` +${openN - 3} more`;
    const { kind, action, waiting, stale } = route;
    launchCmd = route.launchCmd;
    launchPlan = route.launchPlan;
    const staleNote = stale ? `Still assigned to a finished plan: ${stale} — resolve or reassign them with \`bash <plugin-root>/scripts/register set\`.` : '';
    nextLine = `Register rows still open (${openN}) in ${regList}: ${rowList}.${staleNote ? ` ${staleNote}` : ''}${action ? ` ${action}` : ''}${routeHeld ? ` In progress elsewhere: ${routeHeld}.` : ''}`;
    if (kind === 'milestone') {
      const [msId, msName] = currentMs.split('\t');
      const verifyClause = waiting ? `; rows awaiting the owner's check (verify): ${waiting}` : '';
      const builtClause = route.built ? ` Built, awaiting the audit: ${route.built}.` : '';
      prompt = `Close milestone ${msId} (${msName}) of \`${dagentsName(roadmap, root)}\` with dagents:closing-a-milestone${verifyClause}.${builtClause}`;
      launch = 1;
    } else if (kind === 'lane') {
      prompt = action;
      launch = 1;
    } else if (kind) {
      prompt = `Continue the work recorded in ${regList}: ${openN} rows are open (${rowList}). ${action}`;
      launch = 1;
    }
  };
  const runRoute = (finished, outside) => {
    route = routeRows(openRows, routeCtx(finished, outside));
    routeLaunchDir = route.launchDir;
    routeHeld = route.held;
  };
  const checkFinish = (ws) => {
    const prog = wsGet('programme', ws) ?? '';
    const wsBranch = wsGet('branch', ws) ?? '';
    const base = wsGet('featureBase', ws) ?? '';
    nextLine = `Nothing is open in the programme \`${prog}\`: run \`bash <plugin-root>/scripts/workspace check-finish\` in ${ws}, then finish ${wsBranch} into ${base} with dagents:finishing-a-development-branch.`;
    prompt = `Finish the feature workspace ${ws} (${wsBranch} into ${base}): run \`bash <plugin-root>/scripts/workspace check-finish\` there, then dagents:finishing-a-development-branch.`;
    launchCmd = launchFor('design');
    launch = 1;
  };
  const closeMilestone = () => {
    const [msId, msName] = currentMs.split('\t');
    nextLine = `Milestone ${msId} (${msName}) has nothing open: audit and close it with dagents:closing-a-milestone.`;
    launchCmd = launchFor('design');
    prompt = `Close milestone ${msId} (${msName}) of \`${dagentsName(roadmap, root)}\` with dagents:closing-a-milestone.`;
    launch = 1;
  };
  const fullStop = (text) => (/[.!?]$/.test(text) ? text : `${text}.`);

  if (adhoc === 1) {
    nextAction = fullStop(nextAction);
    statusLine = `Unplanned work: the notes in \`${ownHandoff}\` are the authority.`;
    nextLine = nextAction;
    launchCmd = launchFor(phase);
    prompt = `Continue the unplanned work recorded in \`${ownHandoff}\`: ${nextAction}`;
  } else if (project === 1) {
    launch = 0;
    rel = '';
    const scope = programmeScope(root);
    roadmap = roadmapFile(root) ?? '';
    currentMs = '';
    msRegs = [];
    if (roadmap) currentMs = roadmapCurrent(roadmap) ?? '';
    if (currentMs) {
      const [msId, msName, , reg] = currentMs.split('\t');
      statusLine = `Project: milestone ${msId} (${msName}) is current.`;
      msRegs = roadmapRegisters(root, reg ?? '');
    } else statusLine = roadmap ? 'Project: every milestone is closed.' : 'Project: no roadmap.';
    collectRows(scopeRegisters(scope));
    if (openRows.length > 0) {
      runRoute('', '');
      if (!currentMs && allBuilt()) openRows = [];
    }
    if (openRows.length > 0) renderRows();
    else if (currentMs) closeMilestone();
    else nextLine = 'Nothing — no register holds an unresolved row.';
  } else if (draft === 1) {
    nextAction = fullStop(nextAction);
    statusLine = `Design in progress: \`${rel}\` is the authority.`;
    nextLine = nextAction;
    launchCmd = launchFor('design');
    prompt = `Continue from \`${rel}\` (the authority): ${nextAction} Read \`${ownHandoff}\` first.`;
  } else {
    let routeFile = plan;
    let amended = '';
    const amend = planAmendmentsFile(plan);
    if (amend) {
      let text = null;
      try {
        text = planApplyAmendments(plan, amend);
      } catch (error) {
        if (!(error instanceof ExitError)) throw error;
      }
      if (text !== null) {
        amended = fs.mkdtempSync(`${os.tmpdir()}/next-step-`);
        routeFile = `${amended}/plan.md`;
        fs.writeFileSync(routeFile, text);
      } else warn('next-step: amendments did not apply; routing reads the plan as written');
    }
    let tasks;
    let execution;
    let program;
    let header;
    try {
      tasks = planTasks(routeFile);
      execution = planHeaderLine(routeFile, 'Execution') ?? '';
      program = planHeaderLine(routeFile, 'Program') ?? '';
      header = sub(planHeader(routeFile).join('\n'));
    } finally {
      if (amended) fs.rmSync(amended, { recursive: true, force: true });
    }
    if (tasks.length === 0) fail(3, `no tasks in ${plan} (no heading matching 'Task N')`);
    const total = tasks.length;
    if (planIsCodex(header)) host = 'codex';
    launchCmd = executionLaunch(execution);
    const skill = executionSkill(execution);
    if (complete === 0 && kept === 0 && planFinished(root, rel)) complete = 1;

    keptShape = 'unchosen';
    let keptAction = '';
    let keptCase = '';
    let keptReason = '';
    if (kept === 1) {
      const record = `${planRoot || '.'}/.dagents/sdd/${slug}/finish.json`;
      if (isFile(record) && fs.statSync(fsPath(record)).size > 0) {
        const read = finishRecord(record);
        if (read === null) keptShape = 'unchosen';
        else [keptShape, keptAction, keptBase, keptCase, keptReason] = read;
      }
      if (keptShape !== 'unchosen') {
        branch = gitStrict(['-C', planRoot, 'branch', '--show-current']);
        if (!branch) branch = `detached HEAD ${gitStrict(['-C', planRoot, 'rev-parse', '--short', 'HEAD'])}`;
      }
      if (keptShape === 'keep') {
        kept = 0;
        complete = 1;
      }
    }

    let ledgerFile = `${dagentsLedgerDir(slug)}/progress.md`;
    ledgerRoot = root;
    let ledgerNote = `no ledger at \`${ledgerFile}\``;
    let ledgerText = '';
    let doneTasks = [];
    let blockedTasks = [];
    hasLedger = 0;
    if (complete === 0 && kept === 0) {
      const found = planLedgerAny(root, plan);
      if (found !== null) {
        [ledgerFile, ledgerRoot] = found;
        ledgerText = sub(readText(ledgerFile) ?? '');
        hasLedger = 1;
        ledgerNote = `ledger \`${ledgerFile}\``;
        doneTasks = ledgerDone(ledgerFile);
        blockedTasks = ledgerBlocked(ledgerFile);
        escalatedAt = ledgerLeftInline(ledgerFile);
        const lastLine = ledgerText.split('\n').filter((l) => !/^[ \t\n\v\f\r]*$/.test(l)).pop() ?? '';
        const assigned = /^Task ([0-9]+): implementer ([^ ]+) \(assigned/.exec(lastLine);
        if (assigned && assigned[2] !== 'inline') {
          if (lastLine.includes('thread pending)')) {
            warn(`next-step: warning: Task ${assigned[1]} is assigned with its thread pending: the executor wrapper has not reported. Wait for it or stop it and record a Ruling before handing off (dagents:handoff step 0).`);
          } else {
            warn(`next-step: warning: the ledger ends on an assigned line for Task ${assigned[1]}. If the run it names is still going, wait for it or stop it and record a Ruling before handing off (dagents:handoff step 0).`);
          }
        }
      } else if (isFile(ledgerFile)) {
        ledgerNote = `the ledger at \`${ledgerFile}\` belongs to another plan and is ignored`;
      }
    }

    if (keptShape === 'blocked') {
      const into = keptBase || 'its base branch';
      statusLine = `Plan \`${rel}\`: its branch \`${branch}\` in \`${planRoot}\` is kept; the recorded ${keptAction} into ${into} is blocked (${keptCase}: ${keptReason}).`;
      nextLine = `Carry out the recorded ${keptAction} into ${into} with dagents:finishing-a-development-branch once that is resolved.`;
      prompt = `Finish \`${rel}\` with dagents:finishing-a-development-branch: carry out the recorded ${keptAction} into ${into}; the run kept the branch because ${keptReason}.`;
      if (['deferred-task', 'cannot-test', 'deferred-rows'].includes(keptCase)) prompt = `${prompt} I have looked at: ${keptReason}.`;
    } else if (kept === 1) {
      branch = gitStrict(['-C', root, 'branch', '--show-current']);
      if (!branch) branch = `detached HEAD ${gitStrict(['-C', root, 'rev-parse', '--short', 'HEAD'])}`;
      statusLine = `Plan \`${rel}\`: its branch \`${branch}\` is kept unintegrated.`;
      nextLine = `The branch \`${branch}\` in \`${root}\` still waits for integration; run dagents:finishing-a-development-branch when you choose merge, pr or discard.`;
      prompt = `Finish \`${rel}\` with dagents:finishing-a-development-branch: the branch ${branch} in ${root} is kept unintegrated.`;
    } else if (complete === 1) {
      const specMatch = /^\*\*Program:\*\*[ \t]*(`([^`]+)`|([^ \t]+))/.exec(program);
      const spec = specMatch ? `${specMatch[2] ?? ''}${specMatch[3] ?? ''}` : program;
      const subp = /sub-project [0-9]+ of [0-9]+/.exec(program)?.[0].split(' ') ?? [];
      const k = subp[1] ?? '';
      const n = subp[3] ?? '';
      const nextTitle = /^.*( — | – | - | -- )next:[ \t]*(.*[^ \t])[ \t]*$/.exec(program)?.[2] ?? '';
      launch = 0;
      const scope = programmeScope(root, plan);
      roadmap = scopeRoadmap(scope);
      const inWs = wsTop(root) ?? '';
      currentMs = roadmap ? roadmapCurrent(roadmap) ?? '' : '';
      msRegs = currentMs ? roadmapRegisters(root, currentMs.split('\t')[3] ?? '') : [];
      collectRows(scopeRegisters(scope));
      if (keptShape === 'keep' && openRows.length > 0) {
        const pair = (row) => {
          const f = row.split('\t');
          return `${f[0]}\t${f[1] ?? ''}`;
        };
        const ownRows = registerPlanRows(root, plan);
        if (ownRows.length > 0) {
          const own = new Set(ownRows.map(pair));
          openRows = openRows.filter((row) => !own.has(pair(row)));
        }
      }
      if (openRows.length > 0) {
        runRoute(rel, outsideMs);
        if (!currentMs && allBuilt()) openRows = [];
      }
      if (openRows.length > 0) {
        statusLine = `Plan \`${rel}\` is complete.`;
        renderRows();
      } else if (roadmap) {
        statusLine = `Plan \`${rel}\` is complete.`;
        if (currentMs) closeMilestone();
        else if (inWs) checkFinish(inWs);
        else nextLine = `Nothing — every milestone in \`${dagentsName(roadmap, root)}\` is closed.`;
      } else if (inWs) {
        statusLine = `Plan \`${rel}\` is complete.`;
        checkFinish(inWs);
      } else if (!program) {
        statusLine = `Plan \`${rel}\` is complete.`;
        nextLine = 'Nothing — the plan records no follow-on work.';
      } else if (/( — | – | - | -- )last[ \t]*$/.test(program) || (k && Number(k) >= Number(n))) {
        statusLine = `Plan \`${rel}\` is complete${k ? `; sub-project ${k} of ${n} is done` : ''}.`;
        nextLine = `Nothing — every sub-project of \`${spec}\` is done.`;
      } else if (nextTitle && k) {
        const k1 = Number(k) + 1;
        statusLine = `Plan \`${rel}\` is complete; sub-project ${k} of ${n} is done.`;
        nextLine = `Sub-project ${k1} (${nextTitle}): write its spec in a fresh session.`;
        launchCmd = launchFor('design');
        prompt = `Start sub-project ${k1} (${nextTitle}) of the program in \`${spec}\`: use dagents:brainstorming to write its spec.`;
        launch = 1;
      } else {
        statusLine = `Plan \`${rel}\` is complete.`;
        nextLine = `Read \`${spec}\` for the sub-project after ${k || 'this one'} — the plan's Program line names no next step.`;
      }
    } else {
      // A held task waits for its group review: its last Task line is
      // `awaiting group review`.
      let heldTasks = [];
      if (hasLedger === 1) {
        const held = new Map();
        for (const line of ledgerText.split('\n')) {
          if (!/^Task [0-9]+:/.test(line)) continue;
          if (/^Task [0-9]+: (minor \(deferred\)|parked|Ruling:)/.test(line)) continue;
          const n = line.split(/[ \t]+/)[1].replace(/:$/, '');
          held.set(n, /^Task [0-9]+: awaiting group review/.test(line));
        }
        const seen = new Set();
        heldTasks = [...held].filter(([, h]) => h).map(([n]) => n).sort((a, b) => Number(a) - Number(b))
          .filter((n) => !seen.has(Number(n)) && seen.add(Number(n)));
      }
      let firstOpen = '';
      let openTitle = '';
      let doneCount = 0;
      let heldList = '';
      let heldCount = 0;
      for (const line of tasks) {
        const [num, title] = readTabs(line, 2);
        if (doneTasks.includes(num)) doneCount += 1;
        else if (heldTasks.includes(num)) {
          heldList = `${heldList ? `${heldList},` : ''}${num}`;
          heldCount += 1;
        } else if (!firstOpen) {
          firstOpen = num;
          openTitle = title;
        }
      }
      // The last Group review-round line naming a held task: that group is in
      // its fix rounds, and nothing new starts until it is done.
      let groupList = '';
      let groupRound = '';
      let groupLine = '';
      let groupMembers = [];
      if (heldTasks.length > 0) {
        for (const gLine of ledgerText.split('\n')) {
          const g = /^Group ([0-9]+-[0-9]+|[0-9]+(,[0-9]+)*): review round ([0-9]+)\/[0-9]+/.exec(gLine);
          if (!g) continue;
          let members;
          if (g[1].includes('-')) {
            members = [];
            const [from, to] = g[1].split('-').map(Number);
            for (let i = from; i <= to; i++) members.push(String(i));
          } else members = g[1].split(',');
          if (members.some((n) => n && heldTasks.includes(n))) {
            groupList = g[1];
            groupRound = g[3];
            groupLine = gLine;
            groupMembers = members;
          }
        }
      }
      // delegated-task.md §3a: the held tasks are reviewed before anything
      // else once 4 are held, or when the next task is one review-route
      // reviews alone; a route that fails reads as review=task.
      let groupFirst = 0;
      if (heldCount > 0 && firstOpen && !groupList) {
        if (heldCount >= 4) groupFirst = 1;
        else {
          const routed = quietly(() => dagentsSubshell(() => reviewRouteTask(`${SCRIPTS}/review-route`, plan, firstOpen)));
          const nextRoute = routed !== null && routed.status === 0 ? sub(routed.stdout) : '';
          if (!` ${nextRoute} `.includes(' review=group ')) groupFirst = 1;
        }
      }
      const names = (list) => (list.includes(',') ? `Tasks ${list}` : `Task ${list}`);
      const blockedNum = blockedTasks[0] ?? '';
      if (blockedNum) {
        const line = ledgerText.split('\n').filter((l) => l.startsWith(`Task ${blockedNum}: BLOCKED`)).pop() ?? '';
        let why = line;
        for (let i = 0; i < 2; i++) {
          const match = / (—|-) /.exec(why);
          if (!match) break;
          why = why.slice(match.index + match[0].length);
          if (i === 0 && !/ (—|-) /.test(why)) break;
        }
        why = why.replace(/[ \t]+$/, '');
        statusLine = `Plan \`${rel}\`: ${doneCount} of ${total} tasks complete; Task ${blockedNum} is BLOCKED (${ledgerNote}).`;
        nextLine = `Your human partner decides: ${why || 'see the BLOCKED line in the ledger'}. Record the ruling in the ledger, then run next-step again.`;
        launch = 0;
      } else if (groupList) {
        statusLine = `Plan \`${rel}\`: ${doneCount} of ${total} tasks complete (${ledgerNote}).`;
        // A member counts as clean only on an explicit clause: a clause this
        // cannot read must never complete a member with open findings.
        let openMembers = '';
        let unreadMembers = '';
        for (const n of groupMembers) {
          if (!n || doneTasks.includes(n)) continue;
          if (new RegExp(`(\\(|; )Task ${n}: [1-9][0-9]* open`).test(groupLine)) openMembers = `${openMembers ? `${openMembers},` : ''}${n}`;
          else if (!new RegExp(`(\\(|; )Task ${n}: (clean|0 open)`).test(groupLine)) unreadMembers = `${unreadMembers ? `${unreadMembers},` : ''}${n}`;
        }
        if (unreadMembers) {
          nextLine = `Read the last \`Group ${groupList}\` line in the ledger: it holds no \`<k> open\` or \`clean\` clause for ${names(unreadMembers)}. Act on each member as delegated-task.md §3a says; write no complete line until its clause is known.`;
        } else if (!openMembers) {
          nextLine = `Write the complete lines of Group ${groupList}'s members: the group is clean.`;
        } else if (Number(groupRound) === 1) {
          nextLine = `Run fix round 2 of Group ${groupList} for ${names(openMembers)}, then write the members' complete lines.`;
        } else {
          nextLine = `Send the open findings of Group ${groupList} (${names(openMembers)}) to the breaker, then write the members' complete lines.`;
        }
      } else if (heldList && (!firstOpen || groupFirst === 1)) {
        statusLine = `Plan \`${rel}\`: ${doneCount} of ${total} tasks complete (${ledgerNote}).`;
        if (heldCount === 1) nextLine = `Review the held Task ${heldList} as one group (\`task-step review --group\`), then write its complete line.`;
        else nextLine = `Review the held Tasks ${heldList} as one group (\`task-step review --group\`), then write their complete lines.`;
        if (firstOpen) nextLine = `${nextLine} Dispatch Task ${firstOpen} (${openTitle}) only once the group is clean.`;
      } else if (!firstOpen) {
        const reviewState = hasLedger === 0 ? 'none' : planFinalReviewState(ledgerFile, handoffTarget());
        if (reviewState === 'current') {
          statusLine = `Plan \`${rel}\`: all ${total} tasks complete; the final review is clean.`;
          nextLine = 'Run dagents:finishing-a-development-branch.';
        } else if (reviewState.startsWith('stale ')) {
          const since = reviewState.slice('stale '.length);
          statusLine = `Plan \`${rel}\`: all ${total} tasks complete; commits after the clean review (${since}) are unreviewed.`;
          nextLine = `Re-review ${since}..HEAD with the fix-wave re-review in reference/final-review.md, then append a new clean line; then dagents:finishing-a-development-branch.`;
        } else {
          statusLine = `Plan \`${rel}\`: all ${total} tasks complete.`;
          if (reviewState.startsWith('rewritten ')) {
            statusLine = `Plan \`${rel}\`: all ${total} tasks complete; the reviewed head ${reviewState.slice('rewritten '.length)} is no longer in the branch history.`;
          }
          nextLine = 'Run the final whole-branch review, then dagents:finishing-a-development-branch.';
        }
      } else if (doneCount === 0) {
        statusLine = `Plan \`${rel}\`: 0 of ${total} tasks complete (${ledgerNote}).`;
        nextLine = `Start at Task ${firstOpen} (${openTitle}).`;
      } else {
        statusLine = `Plan \`${rel}\`: ${doneCount} of ${total} tasks complete (${ledgerNote}).`;
        nextLine = `Resume at Task ${firstOpen} (${openTitle}).`;
      }
      if (!blockedNum && !groupList && firstOpen && heldCount > 0 && groupFirst === 0) {
        nextLine = heldCount === 1 ? `${nextLine} Task ${heldList} is held for group review.` : `${nextLine} Tasks ${heldList} are held for group review.`;
      }
      if (escalatedAt && launch === 1) {
        launchCmd = launchFor('build');
        nextLine = `${nextLine} This plan escalated to subagent mode at Task ${escalatedAt}.`;
      }
      if (launch === 0) prompt = '';
      else if (hasLedger === 1) prompt = `Resume \`${rel}\` with dagents:resume-execution. ${nextLine}`;
      else prompt = `Continue \`${rel}\` with dagents:${skill}. No ledger exists yet: begin at the skill's Setup, workspace first; the first task is Task ${firstOpen} (${openTitle}).`;
      if (hasLedger === 1) prompt = `${prompt} Progress ledger: \`${ledgerFile}\` — trust its \`Task N: complete\` lines.`;
    }
  }

  if (keptShape === 'keep') {
    statusLine = `Plan \`${rel}\` is finished; its branch ${branch} is kept in ${planRoot}, as chosen${keptBase ? `, and is not in ${keptBase}` : ''}.`;
  }

  const dir = handoffTarget();
  let handoff;
  if (printOnly === 1 && nsHandoff) handoff = nsHandoff;
  else {
    handoff = dagentsSubshell(() => {
      dagentsStoresInit(dir);
      return dagentsHandoffFile(key, dir);
    });
    if (handoff === null) throw new Exit(2);
  }
  const claims = `${toNative(primary) || '.'}/.dagents/handoff/claims`;
  const claimField = (file, name) => {
    const found = (readText(file) ?? '').split('\n').find((l) => l.startsWith(`${name}=`));
    return found === undefined ? '' : found.slice(name.length + 1);
  };

  // refuse_if_held — exit 7 when another live session holds the key's claim,
  // after stopping this session's auto run, so nothing is written over the
  // work that session resumed.
  const refuseIfHeld = () => {
    const file = `${claims}/${key}`;
    if (!key || !isFile(file)) return;
    const held = claimField(file, 'session');
    if (!held || held === sessionId || sessionClaimGone(held) !== null) return;
    const t = now();
    let at = claimField(file, 'at');
    at = /^[0-9]+$/.test(at) ? Number(at) : t;
    const held8 = held.startsWith('codex-') ? held.slice(-8) : [...held].slice(0, 8).join('');
    if (autoRunCall(['status']).status === 0) {
      const stop = autoRunCall(['stop', '--reason', `handoff ${key} is held by ${held8}`]).status;
      if (stop !== 0) warn(`next-step: auto-run stop failed (status ${stop}); the run is still active`);
    }
    fail(7, `handoff ${key} is held by ${held8} (live, claimed ${sessionAgeText(t > at ? t - at : 0)} ago)`);
  };

  if (targetOnly === 1) {
    refuseIfHeld();
    out(`${handoff}\n`);
    return 0;
  }

  if (prompt) {
    const tBranch = gitStrict(['-C', dir, 'branch', '--show-current']);
    const tWhere = tBranch ? `branch ${tBranch}` : `detached at \`${gitStrict(['-C', dir, 'rev-parse', '--short', 'HEAD'])}\``;
    let claimClause = "Before anything else, claim it with dagents' `bash <plugin-root>/scripts/handoff claim` on that file. ";
    claimClause += 'If another session holds it, stop. Read the handoff and resolve its Open questions before continuing. ';
    if (host === 'codex' && key.startsWith('adhoc-')) claimClause += `When you hand off, pass \`--key ${key}\` to next-step. `;
    prompt = `Start in \`${dir}\` (${tWhere}); its handoff is \`${handoff}\`. If your working directory is not \`${dir}\`, enter it first. ${claimClause}${prompt}`;
  }

  // A block printed over running work invites ending the session it would die
  // with, so nothing is printed while this session still has background work
  // listed.
  if (printOnly !== 1) {
    const flight = inFlightCall();
    const running = sub(flight.lines.map((line) => `${line}\n`).join(''));
    if (flight.status === 1) {
      out(`${running}\n`);
      fail(5, 'not printing the next-step block while background work runs; resolve the list above, then run next-step again');
    } else if (flight.status === 3 && lines(running).some((line) => line.startsWith('in-flight: unknown — the transcript could not be scanned'))) {
      // No transcript (Codex, tests) passes; one that could not be scanned
      // says nothing about what still runs.
      out(`${running}\n`);
      fail(5, "not printing the next-step block: in-flight could not scan this session's transcript; check your background work by hand, then run next-step again");
    }
  }

  let block = `## Next session\n\n**Status:** ${statusLine}\n**Next:** ${nextLine}\n`;
  if (launch === 1) {
    if (launchCmd) {
      if (!onPath('cygpath')) launchCmd = `cd '${dir.replace(/'/g, "'\\''")}' && ${launchCmd}`;
      block += `\nLaunch in \`${dir}\`:\n\n\`\`\`\n${launchCmd}\n\`\`\`\n`;
    } else block += `\nLaunch from \`${dir}\`: see the **Execution:** line in \`${launchPlan || rel}\`.\n`;
    block += `\nPaste as the first prompt:\n\n\`\`\`\n${prompt}\n\`\`\`\n`;
  }
  block = sub(block);
  if (printOnly === 1) {
    out(`${block}\n`);
    return 0;
  }

  const today = isoNow().slice(0, 10);
  let markerKind;
  let markerSubject = rel;
  if (adhoc === 1) [markerKind, markerSubject] = ['adhoc', '-'];
  else if (project === 1) [markerKind, markerSubject] = ['project', '-'];
  else if (draft === 1) markerKind = 'draft';
  else if (kept === 1 || keptShape === 'keep') {
    markerKind = branch.startsWith('detached HEAD ') ? `kept branch=detached:${branch.slice(branch.lastIndexOf(' ') + 1)}` : `kept branch=${branch}`;
    if (keptShape === 'keep') markerKind += ' choice=keep';
  } else if (complete === 1) markerKind = 'complete';
  else markerKind = 'plan';
  if (launchIn) {
    const markerBase = gitStrict(['-C', root, 'branch', '--show-current']);
    if (markerBase) markerKind += ` base=${markerBase}`;
  }
  // handoff_counts PRIMARY: the plans completed.md records and the closed
  // milestones of the roadmap.
  let markerDone = 0;
  let markerClosed = 0;
  let docsRoot = '';
  try {
    docsRoot = dagentsDocsRoot(primary);
  } catch (error) {
    if (!(error instanceof ExitError)) throw error;
    if (error.message) warn(error.message);
  }
  const index = `${docsRoot}/plans/completed.md`;
  if (isFile(index)) markerDone = lines(sub(readText(index) ?? '')).filter((line) => /`[^`]+\.md`/.test(line)).length;
  const map = roadmapFile(primary);
  if (map) markerClosed = roadmapRows(map).filter((row) => row.split('\t')[4] === 'closed').length;
  const marker = `<!-- next-step: kind=${markerKind} key=${key} session=${sessionId || '-'}${host === 'codex' ? ' host=codex' : ''} done=${markerDone} closed=${markerClosed} subject=${markerSubject} at=${now()} -->`;

  // Read, merged and replaced under the handoff's lock, so a concurrent
  // writer's notes are never overwritten with the copy read before them.
  // Returns 0, or 1 when the handoff could not be written.
  const writeHandoff = () => {
    const stateAt = handoff.lastIndexOf('/.dagents/handoff/');
    if (stateAt >= 0 && handoff.endsWith('.md') && handoff.length - stateAt - '/.dagents/handoff/'.length >= 3) {
      selfIgnore(`${handoff.slice(0, stateAt)}/.dagents`);
    }
    let text;
    try {
      if (notesFile) {
        // The notes as given, without their trailing blank lines, a Next
        // session section of their own or a marker line, then the block: the
        // handoff has one Next session, the one just computed.
        const kept_ = [];
        let skip = false;
        let last = 0;
        for (const line of awkRecords(fs.readFileSync(fsPath(notesFile), 'utf8').replace(/\r/g, ''))) {
          if (/^## Next session[ \t]*$/.test(line)) {
            skip = true;
            continue;
          }
          if (skip && line.startsWith('## ')) skip = false;
          if (skip || line.startsWith('<!-- next-step: ')) continue;
          kept_.push(line);
          if (/[^ \t]/.test(line)) last = kept_.length;
        }
        const notes = kept_.slice(0, last).map((line) => `${line}\n`).join('') + (last ? '\n' : '');
        text = `# Handoff — ${today}\n\n${notes}${block}\n${marker}\n`;
      } else if (!isFile(handoff) || complete === 1 || kept === 1) {
        text = `# Handoff — ${today}\n\n${block}\n${marker}\n`;
      } else {
        // Replace only the Next session section; the rest is the session's own
        // notes. Git Bash's awk drops the \r before each newline.
        let raw = fs.readFileSync(fsPath(handoff), 'utf8');
        if (win32) raw = raw.replace(/\r\n/g, '\n');
        const merged = `${block}\n${marker}`;
        let skip = false;
        let found = false;
        text = '';
        for (const line of awkRecords(raw)) {
          if (/^## Next session[ \t\r]*$/.test(line)) {
            text += `${merged}\n`;
            skip = true;
            found = true;
            continue;
          }
          if (skip && line.startsWith('## ')) {
            skip = false;
            text += '\n';
          }
          if (!skip) text += `${line}\n`;
        }
        if (!found) text += `\n${merged}\n`;
      }
      const prior = key.startsWith('adhoc-') ? [handoff].filter(isFile) : copiesOf(key);
      text = carryQuestions(text, prior.flatMap(fileQuestions));
      pause('ns-handoff-locked');
      replace(handoff, text);
    } catch {
      return 1;
    }
    return 0;
  };

  // The turn record: the Stop hooks release a turn that ends on this block,
  // written or not. Without a session id there is no turn to name.
  const writeTurnRecord = () => {
    if (!process.env.CLAUDE_CODE_SESSION_ID) return;
    const f = `${msysVar('HOME') || ''}/.claude/dagents/sessions/turns/${trAlnum(sessionId)}.next`;
    const tmp = `${f}.${process.pid}`;
    try {
      fs.mkdirSync(fsPath(dirnameOf(f)), { recursive: true });
      fs.writeFileSync(fsPath(tmp), `status=${statusLine}\nnext=${nextLine}\n`);
      renameOver(fsPath(tmp), fsPath(f));
    } catch {
      removeFile(tmp);
      warn(`next-step: could not write the turn record ${f}`);
    }
  };

  // copies_of KEY — every handoff of KEY in every checkout and the mirror.
  const copiesOf = (k) => dagentsHandoffFiles(root).filter((f) => f.slice(f.lastIndexOf('/') + 1) === `${k}.md`);
  // A copy in another checkout can be removed by that checkout's sweep while
  // this one reads it: a copy gone mid-read carries no questions. Any other
  // read error stops the write: a copy read as empty could be consumed with
  // its questions never carried.
  const fileQuestions = (file) => {
    try {
      return openQuestions(fs.readFileSync(fsPath(file), 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw new ExitError(1, `next-step: cannot read ${file}: ${strerror(error)}`);
    }
  };

  // release_claim KEY — remove this session's claim on KEY.
  const releaseClaim = (k) => {
    const f = `${claims}/${k}`;
    if (sessionId && isFile(f) && claimField(f, 'session') === sessionId) removeFile(f);
  };

  // handoff_unfinished FILE — FILE's marker names a plan not in completed.md,
  // or a draft that exists and no plan's Spec line names: work a consume must
  // keep.
  const handoffUnfinished = (file) => {
    let m = (readText(fsPath(file)) ?? '').split('\n').filter((line) => /^<!-- next-step: .* -->$/s.test(line)).pop() ?? '';
    if (m.startsWith('<!-- next-step: ')) m = m.slice('<!-- next-step: '.length);
    if (m.endsWith(' -->')) m = m.slice(0, -' -->'.length);
    const atAt = m.lastIndexOf(' at=');
    if (atAt >= 0) m = m.slice(0, atAt);
    const subjectAt = m.indexOf(' subject=');
    const subject = subjectAt >= 0 ? m.slice(subjectAt + ' subject='.length) : m;
    let kind = '';
    for (const word of (subjectAt >= 0 ? m.slice(0, subjectAt) : m).split(/[ \t\n]+/).filter(Boolean)) {
      if (word.startsWith('kind=')) kind = word.slice('kind='.length);
    }
    if (kind === 'plan' || kind === 'kept') return !planFinished(root, subject);
    if (kind === 'draft') return isFile(resolveName(subject, root)) && !draftPlanned(root, subject);
    return false;
  };

  // consume_claims — the handoffs this session claimed under other keys: with
  // --notes the new handoff carries their open items, so they go, unless they
  // name unfinished work; without --notes, or with `keep` (a terminal block,
  // which writes no handoff to carry them), they stay. Either way the claim
  // goes.
  const consumeClaims = (force = '') => {
    if (!sessionId) return;
    const carried = new Set(notesFile && force !== 'keep' ? fileQuestions(handoff) : []);
    let names = [];
    try {
      names = fs.readdirSync(fsPath(claims)).filter((name) => !name.startsWith('.')).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    } catch {}
    for (const k of names) {
      const c = `${claims}/${k}`;
      if (!isFile(c) || k === key || claimField(c, 'session') !== sessionId) continue;
      let keep = notesFile && force !== 'keep' ? 0 : 1;
      const paths = [];
      for (const f of copiesOf(k)) {
        paths.push(f);
        if (keep === 0 && (handoffUnfinished(f) || fileQuestions(f).some((q) => !carried.has(q)))) keep = 1;
      }
      for (const f of paths) {
        if (keep === 1) warn(`next-step: kept ${f} (released)`);
        else if (removeFile(f)) warn(`next-step: consumed ${f} (claimed by this session)`);
      }
      removeFile(c);
    }
  };

  // A terminal block has nothing to resume: it is printed, never written.
  const terminal = nextLine.startsWith('Nothing — ') && ((complete === 1 && keptShape !== 'keep') || project === 1);

  // hand_off — run under the claims lock, from the claim check through the
  // write, supersede, release and consume; the handoff's own lock nests
  // inside. It ends on Exit 0, 4 or 7.
  const handOff = () => {
    refuseIfHeld();
    if (terminal) {
      const files = copiesOf(key);
      if (notesFile) files.push(notesFile);
      const pending = files.find((file) => fileQuestions(file).length);
      if (pending) fail(4, `resolve the open questions in ${pending} before closing this handoff`);
    }
    out(`${block}\n`);
    writeTurnRecord();
    // The no-plan finish record has done its job once finishing has an
    // outcome; left behind, the next unplanned finish would act on it without
    // asking. A blocked record is kept: finishing resumes it on its branch.
    // A record belongs to the session finish-choice wrote it for, and goes
    // when that is this session or one that is gone; a beat that cannot be
    // read (a write caught midway) proves nothing either way. One naming no session
    // (older, or written without a session id) goes only from this checkout:
    // in the primary it may be the live finish of a session working there.
    if (complete === 1 || kept === 1 || adhoc === 1) {
      const records = [`${root || '.'}/.dagents/sdd/finish.json`, `${primary || '.'}/.dagents/sdd/finish.json`];
      records.forEach((f, i) => {
        if (!isFile(f) || finishBlocked(f)) return;
        const owner = finishSession(f);
        const gone = owner === null || owner === sessionId ? null : sessionGone(owner);
        const ours = owner === null ? i === 0 : owner === sessionId || (gone !== null && gone !== 'beat unreadable');
        if (ours) removeFile(f);
      });
    }
    if (terminal) {
      // A finished plan's handoffs go everywhere; a terminal --project leaves
      // the session's adhoc handoff as it was.
      if (complete === 1) {
        for (const f of copiesOf(key)) if (removeFile(f)) warn(`next-step: removed ${f} (terminal block)`);
      }
      releaseClaim(key);
      consumeClaims('keep');
      if (notesFile && removeFile(notesFile)) warn(`next-step: deleted notes ${notesFile} (terminal block)`);
      throw new Exit(0);
    }
    let wrote = false;
    try {
      fs.mkdirSync(fsPath(dirnameOf(handoff)), { recursive: true });
      wrote = locked(lockBase(handoff), writeHandoff) === 0;
    } catch {}
    if (!wrote) fail(4, `could not write ${handoff} — copy the block above into it by hand`);
    if (notesFile) removeFile(notesFile);
    // A key has one handoff: the one just written, in the checkout that
    // resumes it. An adhoc- handoff is the exception: only a consume deletes
    // one, since its notes are the only record of unplanned work.
    if (!key.startsWith('adhoc-')) {
      for (const f of copiesOf(key)) {
        if (!sameFile(f, handoff) && removeFile(f)) warn(`next-step: superseded ${f}`);
      }
    }
    releaseClaim(key);
    consumeClaims();
    throw new Exit(0);
  };

  try {
    fs.mkdirSync(fsPath(claims), { recursive: true });
  } catch {
    out(`${block}\n`);
    writeTurnRecord();
    fail(4, `could not write ${handoff} (no claims directory ${claims}) — copy the block above into it by hand`);
  }
  selfIgnore(claims.slice(0, -'/handoff/claims'.length));
  // The notes file is deleted once the handoff is written, so notes that are
  // the handoff itself would delete what was just written.
  if (notesFile && sameFile(notesFile, handoff)) fail(2, `--notes names the handoff itself: ${handoff}`);
  try {
    locked(`${claims}/`, handOff);
  } catch (error) {
    if (!(error instanceof LockFailed)) throw error;
    warn(error.message);
  }
  out(`${block}\n`);
  writeTurnRecord();
  return fail(4, `could not write ${handoff} (the claims lock in ${claims} was not had) — copy the block above into it by hand`);
}

// jq -e '(.blocked // null) != null' on a finish record.
function finishBlocked(file) {
  let v;
  try {
    v = JSON.parse(fs.readFileSync(fsPath(file), 'utf8'));
  } catch {
    return false;
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const blocked = Object.hasOwn(v, 'blocked') ? v.blocked : null;
  return blocked !== null && blocked !== false;
}

// The session a no-plan finish record names, or null when it names none, is
// not an object or does not parse.
function finishSession(file) {
  let v;
  try {
    v = JSON.parse(fs.readFileSync(fsPath(file), 'utf8'));
  } catch {
    return null;
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  return typeof v.session === 'string' ? v.session : null;
}

// The finish record's shape and fields as next-step's jq reads them, or null
// where jq fails.
function finishRecord(file) {
  let v;
  try {
    v = JSON.parse(fs.readFileSync(fsPath(file), 'utf8'));
  } catch {
    return null;
  }
  const truthy = (x) => x !== null && x !== undefined && x !== false;
  const get = (o, k) => {
    if (o === null) return null;
    if (typeof o !== 'object' || Array.isArray(o)) throw new Error('index');
    return Object.hasOwn(o, k) ? o[k] : null;
  };
  try {
    const blocked = get(v, 'blocked');
    const action = get(v, 'action');
    const shape = blocked !== null && typeof blocked === 'object' && !Array.isArray(blocked) && (action === 'merge' || action === 'pr') ? 'blocked'
      : action === 'keep' || (get(v, 'answer') === 'keep' && blocked === null) ? 'keep' : 'unchosen';
    const str = (x) => (typeof x === 'string' ? x : JSON.stringify(x));
    const alt = (x) => str(truthy(x) ? x : '');
    const line = [shape, alt(action), alt(get(v, 'base')), alt(get(blocked, 'case')), alt(get(blocked, 'reason'))].join('\x1f');
    return readFields(line.replace(/\r/g, '').split('\n')[0], 5, '\x1f');
  } catch {
    return null;
  }
}
