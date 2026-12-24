// Plan, ledger and document-root reading: lib/plan.sh with the lib/roots.sh
// and lib/dagents-dir.sh helpers it stands on, read in process. Every root
// lies in the checkout. Each function keeps its shell twin's inputs and output:
// a printed line is a string, printed lines an array of strings, a status a
// boolean, and nothing printed null.
import fs from 'node:fs';
import path from 'node:path';
import { renameOver } from './lock.mjs';
import { fsPath, msysDir, readLines, spawnFound } from './paths.mjs';
import {
  cygpath, dagentsDir, dagentsDocsRoot, dagentsLedgerDir, dagentsLong, dagentsPath, dagentsRoots, dagentsStoresInit,
  dagentsSubshell as scope, exists, ExitError, isFile,
  LEAF, nativePath, pwd, sameFile, stat, topOf, warn,
} from './stores.mjs';

export {
  dagentsDocsRoot, dagentsLedgerDir, dagentsLong, dagentsPath, dagentsRoots, dagentsStoresInit, dagentsSubshell, ExitError, pwd,
} from './stores.mjs';

const win32 = process.platform === 'win32';

// ---- shell primitives -------------------------------------------------------

// Every git a hook starts is bounded; a timeout
// throws, which the hook's check isolates.
function git(args) {
  const result = spawnFound('git', args, { encoding: 'utf8', timeout: 30000 });
  if (result.error) throw result.error;
  return result;
}

// $(git …): stdout with its trailing newlines cut, or null when git failed.
function gitOut(args) {
  const result = git(args);
  return result.status === 0 ? result.stdout.replace(/\n+$/, '') : null;
}

const isDir = (dir) => Boolean(stat(dir)?.isDirectory());
const nonEmpty = (file) => (stat(file)?.size ?? 0) > 0;

export function dirnameOf(p) {
  let s = p.replace(/\/+$/, '');
  if (s === '') return p === '' ? '.' : '/';
  const i = s.lastIndexOf('/');
  if (i < 0) return '.';
  s = s.slice(0, i).replace(/\/+$/, '');
  return s === '' ? '/' : s;
}

export function basenameOf(p, suffix = '') {
  let s = p.replace(/\/+$/, '');
  if (s === '') return p === '' ? '' : '/';
  s = s.slice(s.lastIndexOf('/') + 1);
  if (suffix && s !== suffix && s.endsWith(suffix)) s = s.slice(0, -suffix.length);
  return s;
}

// `cd DIR && pwd`: the logical spelling, . and .. folded by name.
function logicalDir(dir) {
  const full = dir.startsWith('/') ? dir : `${pwd()}/${dir}`;
  const folded = path.posix.normalize(full);
  return folded.length > 1 ? folded.replace(/\/$/, '') : folded;
}

// `cd DIR && pwd -P`, or '' when DIR is no directory.
function physicalDir(dir) {
  if (!isDir(dir)) return '';
  try {
    return win32 ? msysDir(dir) : fs.realpathSync(dir);
  } catch {
    return '';
  }
}

// `tr -d '\r' < FILE`, split into lines; no lines when FILE cannot be read.
function fileLines(file) {
  try {
    return readLines(fsPath(file)).map((line) => line.replace(/\r/g, ''));
  } catch {
    return [];
  }
}

// The lines awk reads from TEXT, as `<<<"$TEXT"` or a pipe hands it over.
// Git Bash's gawk drops the \r before each \n of its input, file or pipe.
function textLines(text) {
  const lines = (win32 ? text.replace(/\r\n/g, '\n') : text).split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// awk's leading-number value of a string, as `s + 0` reads it.
function awkNumber(s) {
  const match = /^[ \t]*[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?/.exec(s);
  return match ? Number(match[0]) : 0;
}

// `sort -un`: ascending by leading number, the first of equal numbers kept.
function sortUniqueNumeric(values) {
  const seen = new Set();
  return values
    .map((value, i) => ({ value, key: awkNumber(value), i }))
    .sort((a, b) => a.key - b.key || a.i - b.i)
    .filter(({ key }) => !seen.has(key) && seen.add(key))
    .map(({ value }) => value);
}

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// DIR/*.md and DIR/*/NAME as bash globs them: no dot names, sorted.
function globNames(dir) {
  try {
    return fs.readdirSync(fsPath(dir)).filter((name) => !name.startsWith('.')).sort(byCodePoint);
  } catch {
    return [];
  }
}

// `git -C DIR worktree list --porcelain | sed -n 's/^worktree //p'`
function worktreePaths(dir) {
  return git(['-C', dir, 'worktree', 'list', '--porcelain']).stdout.replace(/\r/g, '').split('\n')
    .filter((line) => line.startsWith('worktree ')).map((line) => line.slice('worktree '.length));
}

// ---- lib/dagents-dir.sh -----------------------------------------------------

// plan_primary_root DIR: the primary checkout's top level, or null.
export function planPrimaryRoot(dir = '.') {
  const result = git(['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir', '--absolute-git-dir', '--show-toplevel']);
  const [common = '', gitDir = '', top = ''] = result.stdout.split('\n');
  const commonDir = common.replace(/\r$/, '');
  const absoluteGitDir = gitDir.replace(/\r$/, '');
  if (!commonDir || !absoluteGitDir) return null;
  if (sameFile(absoluteGitDir, commonDir)) return top || null;
  return gitOut(['-C', commonDir, 'rev-parse', '--show-toplevel']) ?? gitOut(['-C', dirnameOf(commonDir), 'rev-parse', '--show-toplevel']);
}

// ---- lib/roots.sh ----------------------------------------------------------

export function dagentsWorkspace(slug, dir) {
  return scope(() => `${dagentsDir('state', dagentsStoresInit(dir).top || dir || pwd())}/sdd/${slug}`);
}

export function dagentsHandoffKey(key) {
  return /^[A-Za-z0-9._-]+$/.test(key) && key !== 'latest';
}

export function dagentsHandoffListed(file) {
  const key = file.slice(file.lastIndexOf('/') + 1);
  return isFile(file) && dagentsHandoffKey(key.endsWith('.md') ? key.slice(0, -3) : key);
}

// null, with the shell's message on stderr, where it returns 2.
export function dagentsHandoffFile(key, dir) {
  if (!dagentsHandoffKey(key)) {
    warn(`handoff: invalid key ${key}`);
    return null;
  }
  return scope(() => `${dagentsStoresInit(dir).handoffDir}/${key}.md`);
}

// false where the shell returns 2.
export function dagentsHandoffKeyCheck(kind, key) {
  if (kind === 'plan' || kind === 'draft') return !(key.startsWith('adhoc-') || key === 'latest');
  if (kind === 'adhoc') return /^adhoc-[0-9a-f]{8}$/.test(key) || /^adhoc-legacy-[A-Za-z0-9._-]+$/.test(key);
  return false;
}

function listedIn(dir) {
  return globNames(dir).filter((name) => name.endsWith('.md')).map((name) => `${dir}/${name}`).filter(dagentsHandoffListed);
}

// { native: true }: DIR and the worktrees git lists are used as given, so no
// cygpath starts.
export function dagentsHandoffFiles(dir, { native = false } = {}) {
  return scope(() => {
    const roots = dagentsStoresInit(dir, { native });
    const out = [];
    if (!roots.top) return out;
    for (const listed of worktreePaths(native ? roots.top : nativePath(roots.top))) {
      const wt = native ? listed : dagentsPath(listed);
      if (isDir(wt)) out.push(...listedIn(`${dagentsDir('state', wt)}/handoff`));
    }
    return out;
  });
}

// [ledger, checkout] pairs.
export function dagentsLedgerFiles(dir) {
  return scope(() => {
    const roots = dagentsStoresInit(dir);
    const ledgers = (root) => globNames(root).map((name) => `${root}/${name}/progress.md`).filter(isFile);
    if (!roots.top) return [];
    return worktreePaths(roots.top).flatMap((wt) => ledgers(`${dagentsDir('state', wt)}/sdd`).map((file) => [file, wt]));
  });
}

export function dagentsNameKey(given) {
  let name = given.startsWith('./') ? given.slice(2) : given;
  if (name !== '/' && name.endsWith('/')) name = name.slice(0, -1);
  if (name === 'docs/superpowers' || name === 'docs/forge' || name === 'docs/dforge') return 'docs/dagents';
  if (name.startsWith('docs/dforge/')) return `docs/dagents/${name.slice('docs/dforge/'.length)}`;
  if (name.startsWith('docs/superpowers/')) return `docs/dagents/${name.slice('docs/superpowers/'.length)}`;
  if (name.startsWith('docs/forge/')) return `docs/dagents/${name.slice('docs/forge/'.length)}`;
  return name;
}

export function dagentsNameSpellings(name) {
  const key = dagentsNameKey(name);
  if (key === 'docs/dagents') return [key, 'docs/dforge', 'docs/forge', 'docs/superpowers'];
  if (key.startsWith('docs/dagents/')) {
    const rest = key.slice('docs/dagents/'.length);
    return [key, `docs/dforge/${rest}`, `docs/forge/${rest}`, `docs/superpowers/${rest}`];
  }
  return [key];
}

export function dagentsResolve(given, dir, { native = false } = {}) {
  const name = given.startsWith('./') ? given.slice(2) : given;
  return scope(() => {
    const roots = dagentsStoresInit(dir, { native });
    if (name.startsWith('/') || /^[A-Za-z]:[/\\]/.test(name)) return given;
    if (['docs/dagents', 'docs/dforge', 'docs/forge', 'docs/superpowers'].includes(name)) return roots.docsRoot;
    for (const prefix of ['docs/dagents/', 'docs/dforge/', 'docs/forge/', 'docs/superpowers/']) {
      if (name.startsWith(prefix)) return `${roots.docsRoot}/${name.slice(prefix.length)}`;
    }
    return `${roots.top || dir || pwd()}/${name}`;
  });
}

function nameOf(abs, roots) {
  const docsName = LEAF.docs;
  if (abs === roots.docsRoot) return docsName;
  if (abs.startsWith(`${roots.docsRoot}/`)) return `${docsName}/${abs.slice(roots.docsRoot.length + 1)}`;
  if (!roots.top) return null;
  if (abs.startsWith(`${roots.top}/`)) return abs.slice(roots.top.length + 1);
  return null;
}

// _dagents_name_of ABSOLUTE, against the roots the calling shell holds.
export function dagentsNameOf(abs) {
  return nameOf(abs, dagentsRoots());
}

// Native: FILE is absolute and spelled as the roots are, so it is named
// without cygpath; a relative one is returned as given.
export function dagentsName(given, dir, { native = false } = {}) {
  return scope(() => {
    let file = given.replace(/\\/g, '/');
    const roots = dagentsStoresInit(dir, { native });
    if (native) return nameOf(file, roots) ?? (file.startsWith('./') ? file.slice(2) : file);
    if (!file.startsWith('/') && !/^[A-Za-z]:\//.test(file)) {
      if (!(roots.top && pwd() !== roots.top && exists(file))) return file.startsWith('./') ? file.slice(2) : file;
      file = `${logicalDir(dirnameOf(file))}/${basenameOf(file)}`;
    }
    const spelled = file;
    let name;
    if (win32) {
      file = cygpath(['-m'], file);
      if ((name = nameOf(file, roots)) !== null) return name;
      file = dagentsLong(file);
    }
    if ((name = nameOf(file, roots)) !== null) return name;
    const bare = `/${basenameOf(file)}`;
    let physical = `${physicalDir(dirnameOf(file))}/${basenameOf(file)}`;
    if (physical !== bare) physical = dagentsPath(physical);
    if (physical !== bare && physical !== file && (name = nameOf(physical, roots)) !== null) return name;
    return exists(file) ? file : spelled;
  });
}

// ---- lib/plan.sh -----------------------------------------------------------

function closeMarker(line, open) {
  const t = line.replace(/^ ? ? ?/, '').replace(/[ \t]+$/, '');
  return /^(`+|~+)$/.test(t) && t[0] === open[0] && t.length >= open.length;
}

// _PLAN_AWK's in_fence: a function of the lines seen so far.
export function fenceReader() {
  let fence = '';
  return (line) => {
    if (fence !== '') {
      if (closeMarker(line, fence)) fence = '';
      return true;
    }
    const match = /^ ? ? ?(`+|~+)/.exec(line);
    if (match) {
      const marker = match[0].replace(/^ +/, '');
      if (marker.length >= 3) {
        fence = marker;
        return true;
      }
    }
    return false;
  };
}

export function isTask(line) {
  if (!/^#+[ \t]+Task[ \t]+[0-9]+([ \t:.-]|$)/.test(line)) return -1;
  return Number(line.replace(/^#+[ \t]+Task[ \t]+/, '').replace(/[^0-9].*$/, ''));
}

export function planTasks(file) {
  const inFence = fenceReader();
  const out = [];
  for (const line of fileLines(file)) {
    if (inFence(line) || isTask(line) < 0) continue;
    const rest = line.replace(/^#+[ \t]+Task[ \t]+/, '');
    out.push(`${rest.replace(/[^0-9].*$/, '')}\t${rest.replace(/^[0-9]+[ \t]*[:.-]?[ \t]*/, '')}`);
  }
  return out;
}

export function planLettered(file) {
  const inFence = fenceReader();
  return fileLines(file).filter((line) => !inFence(line) && /^#+[ \t]+Task[ \t]+[A-Za-z]+[0-9]+/.test(line));
}

export function ledgerDone(file) {
  const done = [];
  for (const line of fileLines(file)) {
    const match = /^Task ([0-9][0-9]*): complete/.exec(line);
    if (match) done.push(match[1]);
  }
  return sortUniqueNumeric(done);
}

export function ledgerPlan(file) {
  let text;
  try {
    text = fs.readFileSync(fsPath(file), 'utf8');
  } catch {
    return null;
  }
  const newline = text.indexOf('\n');
  const first = (newline < 0 ? text : text.slice(0, newline)).replace(/\r/g, '');
  const prefix = '# SDD ledger — plan: ';
  return first.startsWith(prefix) ? first.slice(prefix.length) : null;
}

export function ledgerBlocked(file) {
  const blocked = new Map();
  for (const line of fileLines(file)) {
    if (!/^Task [0-9]+:/.test(line)) continue;
    if (/^Task [0-9]+: (minor \(deferred\)|parked|Ruling:|waiting[ \t\n\v\f\r]+(—|–|-)[ \t\n\v\f\r])/.test(line)) continue;
    const n = line.split(/[ \t]+/)[1].replace(/:$/, '');
    blocked.delete(n);
    blocked.set(n, /^Task [0-9]+: BLOCKED/.test(line));
  }
  return sortUniqueNumeric([...blocked].filter(([, isBlocked]) => isBlocked).map(([n]) => n));
}

export function planHeaderLine(file, label) {
  const want = `**${label}:**`;
  const inFence = fenceReader();
  for (const line of fileLines(file)) {
    if (inFence(line)) continue;
    if (isTask(line) >= 0) return null;
    if (line.startsWith(want)) return line;
  }
  return null;
}

export function planHeader(file) {
  const inFence = fenceReader();
  const out = [];
  for (const line of fileLines(file)) {
    if (!inFence(line) && isTask(line) >= 0) break;
    out.push(line);
  }
  return out;
}

export function planIsCodex(header) {
  const inFence = fenceReader();
  return textLines(`${header}\n`).some((line) => !inFence(line) && /^(\*\*)?Host:(\*\*)?[ \t]+codex[ \t]*$/.test(line));
}

export function planCtx(plan) {
  // $(dirname "$1") is empty where dirname refuses an option-like argument.
  const dir = nativePath(/^-./.test(plan) ? '' : dirnameOf(plan));
  return topOf(dir) !== null ? dir : nativePath(pwd());
}

export function planLocate(plan) {
  return scope(() => {
    const ctx = planCtx(plan);
    dagentsStoresInit(ctx);
    const name = dagentsName(plan, ctx);
    const found = dagentsResolve(name, ctx);
    if (isFile(plan)) return plan;
    return isFile(found) ? found : plan;
  });
}

// [ledger, checkout], or null where the shell returns 1.
export function planLedgerAny(root, plan) {
  return scope(() => {
    dagentsStoresInit(root);
    const want = dagentsNameKey(dagentsName(plan, root));
    const slug = basenameOf(plan, '.md');
    const file = `${dagentsLedgerDir(slug, root)}/progress.md`;
    if (planLedgerNames(file, root, want)) return [file, root];
    for (const [ledger, wt] of dagentsLedgerFiles(root)) {
      if (ledger && planLedgerNames(ledger, wt, want)) return [ledger, wt];
    }
    return null;
  });
}

// One "<register>\x1f<id>" string per citation, sorted, unique.
export function planItemCitations(file) {
  let lines;
  try {
    lines = textLines(fs.readFileSync(fsPath(file), 'utf8'));
  } catch {
    return [];
  }
  const inFence = fenceReader();
  const out = new Set();
  for (const text of lines) {
    if (inFence(text) || !text.startsWith('**Items:**')) continue;
    let line = text.slice(10);
    let match;
    while ((match = /[A-Za-z0-9._-]*[A-Za-z._-][A-Za-z0-9._-]*#[0-9]+/.exec(line))) {
      line = `${line.slice(0, match.index)} ${line.slice(match.index + match[0].length)}`;
      out.add(match[0].replace(/\.md#/, '#').replace('#', '\x1f'));
    }
    for (const id of line.replace(/[^0-9]+/g, ' ').split(' ')) if (id) out.add(`\x1f${id}`);
  }
  return [...out].sort(byCodePoint);
}

// What `jq -r 'FILTER // DEFAULT'` prints for one value, or null where jq fails.
function jqField(file, field, fallback) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(fsPath(file), 'utf8'));
  } catch {
    return null;
  }
  if (data !== null && (typeof data !== 'object' || Array.isArray(data))) return null;
  const value = data === null ? null : data[field];
  if (value === null || value === undefined || value === false) return fallback;
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

// The kind, or null where the shell returns 2.
export function planWorktreeKind(top, primary) {
  const record = `${dagentsDir('state', top)}/sdd/worktree.json`;
  let kind = 'none';
  if (nonEmpty(record)) {
    kind = jqField(record, 'kind', 'none');
    if (kind === null) return null;
    kind = kind.replace(/\r/g, '');
  }
  if (kind === 'none' && !sameFile(top, primary) && (`${top}/`.startsWith(`${primary}/.worktrees/`) || `${top}/`.startsWith(`${primary}/worktrees/`))) kind = 'made';
  return kind;
}

export function planCheckout(root, plan) {
  return scope(() => {
    let hit = null;
    try {
      hit = planLedgerAny(root, plan);
    } catch (error) {
      if (!(error instanceof ExitError)) throw error;
    }
    if (hit) return hit[1];
    const name = basenameOf(plan, '.md');
    for (const wt of worktreePaths(root).slice(1)) {
      const record = `${dagentsDir('state', wt)}/sdd/worktree.json`;
      if (nonEmpty(record) && (jqField(record, 'madeFor', '') ?? '').replace(/\r/g, '') === name) return wt;
    }
    return root;
  });
}

export function planLedgerNames(ledger, checkout, key) {
  return scope(() => {
    if (!isFile(ledger)) return false;
    let named = ledgerPlan(ledger);
    if (!named) return false;
    if (win32) named = cygpath(['-m'], named);
    if (checkout !== dagentsRoots().top && named.startsWith(`${checkout}/`)) named = named.slice(checkout.length + 1);
    return dagentsNameKey(dagentsName(named)) === key;
  });
}

export function planLedger(plan) {
  return scope(() => {
    const ctx = planCtx(plan);
    dagentsStoresInit(ctx);
    const want = dagentsNameKey(dagentsName(plan, ctx));
    const file = `${dagentsLedgerDir(basenameOf(plan, '.md'), ctx)}/progress.md`;
    if (!isFile(file)) return null;
    let named = ledgerPlan(file);
    if (!named) return null;
    if (win32) named = cygpath(['-m'], named);
    return dagentsNameKey(dagentsName(named, ctx)) === want ? file : null;
  });
}

// awk's record lines: only a trailing \r is cut.
function awkFileLines(file) {
  return textLines(fs.readFileSync(fsPath(file), 'utf8')).map((line) => line.replace(/\r$/, ''));
}

// A heading's level, or 0.
const levelOf = (line) => /^(#+)[ \t]/.exec(line)?.[1].length ?? 0;

// Task N from its heading to the line before the next task heading or the next
// heading of a higher level, or null where the shell exits 3 (no such task).
export function planTaskText(file, want) {
  const inFence = fenceReader();
  const target = awkNumber(want);
  let inTask = false;
  let found = false;
  let level = 0;
  const out = [];
  for (const line of fileLines(file)) {
    const fenced = inFence(line);
    const k = fenced ? -1 : isTask(line);
    const l = fenced ? 0 : levelOf(line);
    if (k >= 0) {
      inTask = k === target;
      level = l;
      if (inTask) found = true;
    } else if (l > 0 && l < level) inTask = false;
    if (inTask) out.push(line);
  }
  return found ? out : null;
}

// The task-text readers take what the shell reads on stdin: TEXT.
export function planLines(label, text) {
  const inFence = fenceReader();
  return textLines(text).filter((line) => !inFence(line) && line.startsWith(`**${label}:**`));
}

const partHeading = /^#### Part [A-Z]:/;

export function planPartText(part, text) {
  const inFence = fenceReader();
  let on = false;
  const out = [];
  for (const line of textLines(text)) {
    if (inFence(line)) {
      if (on) out.push(line);
      continue;
    }
    if (partHeading.test(line)) on = (line.split(/[ \t]+/)[2] ?? '').slice(0, 1) === part;
    if (on) out.push(line);
  }
  return out;
}

export function planEvalLines(text) {
  const inFence = fenceReader();
  let parts = false;
  const before = [];
  const out = [];
  for (const line of textLines(text)) {
    if (inFence(line)) continue;
    if (partHeading.test(line)) parts = true;
    else if (line.startsWith('**Evaluation:**')) (parts ? out : before).push(line);
  }
  return parts ? out : before;
}

const SEPARATOR = '( — | – | - | -- )';
const EVALUATION = new RegExp(`^\\*\\*Evaluation:\\*\\* files [0-9]+${SEPARATOR}spec [0-9]+${SEPARATOR}coupling [0-9]+${SEPARATOR}risk ([0-9]+) = ([0-9]+)`);

// One "N\ttotal\trisk" line per task: the highest of each among its
// Evaluation lines; "-" with none, "?" when one does not parse.
export function planScores(file) {
  const out = [];
  for (const task of planTasks(file)) {
    const n = task.split('\t')[0];
    if (!n) continue;
    const text = planTaskText(file, n);
    const evaluations = planEvalLines((text ?? []).map((line) => `${line}\n`).join(''));
    if (evaluations.length === 0) {
      out.push(`${n}\t-\t-`);
      continue;
    }
    let total = '-1';
    let risk = '-1';
    let bad = false;
    for (const line of evaluations) {
      const match = EVALUATION.exec(line);
      if (!match) {
        bad = true;
        continue;
      }
      if (!(Number(match[4]) <= Number(risk))) risk = match[4];
      if (!(Number(match[5]) <= Number(total))) total = match[5];
    }
    out.push(bad ? `${n}\t?\t?` : `${n}\t${total}\t${risk}`);
  }
  return out;
}

// The task number where the plan left inline mode, or null.
export function ledgerLeftInline(file) {
  let escalated = '';
  for (const line of fileLines(file)) {
    if (/^Task [0-9]+: escalated inline -> subagent[ \t]*(—|-|$)/.test(line)) escalated = line.split(/[ \t]+/)[1].replace(/:$/, '');
    else if (/^Task [0-9]+: implementer inline \(assigned/.test(line)) escalated = '';
  }
  return escalated || null;
}

// The awk's bounds(): [S, E], 1-based, of the header (TARGET 'H') or a task.
function amendedRange(lines, target) {
  const inFence = fenceReader();
  let start = 0;
  for (let i = 1; i <= lines.length; i++) {
    const k = inFence(lines[i - 1]) ? -1 : isTask(lines[i - 1]);
    if (target === 'H') {
      if (k >= 0) return [1, i - 1];
    } else if (start === 0 && k === awkNumber(target)) start = i;
    else if (start > 0 && k >= 0) return [start, i - 1];
  }
  if (target === 'H') return [1, lines.length];
  return [start, start > 0 ? lines.length : 0];
}

// The text plan_apply_amendments prints; ExitError 1 where it fails.
export function planApplyAmendments(plan, amend) {
  if (!amend || !nonEmpty(amend)) return fs.readFileSync(fsPath(plan), 'utf8').replace(/\r/g, '');
  const entries = [{ old: [], new: [], closed: new Set() }];
  let mode = '';
  let section = '';
  let open = '';
  for (const line of awkFileLines(amend)) {
    const entry = entries[entries.length - 1];
    if (mode !== '') {
      if (closeMarker(line, open)) {
        entry.closed.add(mode);
        mode = '';
      } else entry[mode].push(line);
      continue;
    }
    if (/^## A[0-9]+ (—|-) (Task [0-9]+|Header)[ \t]*$/.test(line)) {
      const target = line.replace(/^## A[0-9]+ (—|-) /, '').replace(/[ \t]+$/, '');
      entries.push({ id: line.split(/[ \t]+/)[1], target: target === 'Header' ? 'H' : target.replace(/^Task /, ''), old: [], new: [], closed: new Set() });
      section = '';
      continue;
    }
    if (/^### Old[ \t]*$/.test(line)) section = 'old';
    else if (/^### New[ \t]*$/.test(line)) section = 'new';
    else if (section !== '') {
      const fence = /^(````+|~~~~+)/.exec(line);
      if (fence) {
        open = fence[0];
        mode = section;
        section = '';
      }
    }
  }
  entries.shift();
  for (const entry of entries) {
    if (!entry.closed.has('old') || !entry.closed.has('new')) {
      throw new ExitError(1, `amendment ${entry.id} is not complete: it needs a closed Old and a closed New block`);
    }
  }
  let lines = awkFileLines(plan);
  for (const entry of entries) {
    const [start, end] = amendedRange(lines, entry.target);
    const k = entry.old.length;
    let hits = 0;
    let at = 0;
    if (start > 0 && k > 0) {
      for (let i = start; i + k - 1 <= end; i++) {
        if (entry.old.every((old, j) => lines[i + j - 1] === old)) {
          hits++;
          at = i;
        }
      }
    }
    if (hits !== 1) throw new ExitError(1, `amendment ${entry.id} does not apply`);
    lines = [...lines.slice(0, at - 1), ...entry.new, ...lines.slice(at - 1 + k)];
  }
  return lines.map((line) => `${line}\n`).join('');
}

export function planAmendmentsFile(plan) {
  return scope(() => {
    const ctx = planCtx(plan);
    if (topOf(ctx) === null) return null;
    const file = `${dagentsLedgerDir(basenameOf(plan, '.md'), ctx)}/amendments.md`;
    return nonEmpty(file) ? file : null;
  });
}

// plan_amendments_ready PLAN: moves a workspace amendments.md beside the
// ledger (logged once in the ledger), then ExitError 2 when the ledger cites
// an amendment the file lacks. ME is the command's name, the shell's $0.
export function planAmendmentsReady(plan, me) {
  scope(() => {
    const ctx = planCtx(plan);
    if (topOf(ctx) === null) return;
    dagentsStoresInit(ctx);
    const slug = plan.slice(plan.lastIndexOf('/') + 1).replace(/\.md$/, '');
    const ledgerDir = dagentsLedgerDir(slug, ctx);
    const workspace = dagentsWorkspace(slug, ctx);
    const file = `${ledgerDir}/amendments.md`;
    const old = `${workspace}/amendments.md`;
    const ledger = `${ledgerDir}/progress.md`;
    const moved = 'Ruling: amendments moved beside the ledger — none';
    if (!nonEmpty(file) && nonEmpty(old) && ledgerDir !== workspace && !sameFile(ledgerDir, workspace)) {
      const tmp = `${file}.tmp.${process.pid}`;
      let published = 0;
      try {
        fs.mkdirSync(fsPath(ledgerDir), { recursive: true });
        fs.copyFileSync(fsPath(old), fsPath(tmp));
        // A link fails when the file exists, so a copy another reader moved, or
        // plan-amend wrote, meanwhile is never replaced. Rename only where the
        // filesystem has no hard links.
        try {
          fs.linkSync(fsPath(tmp), fsPath(file));
          published = 1;
        } catch {
          if (nonEmpty(file)) published = 2;
          else {
            renameOver(fsPath(tmp), fsPath(file));
            published = 1;
          }
        }
      } catch {
        // mkdir or copy failed: reported below
      }
      fs.rmSync(fsPath(tmp), { force: true });
      if (published === 0) throw new ExitError(2, `${me}: could not move ${old} beside the ledger, to ${file}`);
      if (published === 1) {
        try {
          fs.rmSync(fsPath(old), { force: true });
        } catch {
          warn(`${me}: moved ${old} beside the ledger but could not remove it`);
        }
        if (isFile(ledger) && !textLines(fs.readFileSync(fsPath(ledger), 'utf8')).includes(moved)) fs.appendFileSync(fsPath(ledger), `${moved}\n`);
      }
    }
    if (!isFile(ledger)) return;
    const headings = isFile(file) ? fileLines(file) : null;
    const seen = new Set();
    const missing = [];
    for (const line of fileLines(ledger)) {
      for (const [, k] of line.matchAll(/Ruling: amendment A([0-9]+)/g)) {
        if (seen.has(k)) continue;
        seen.add(k);
        if (headings && headings.some((heading) => heading.startsWith(`## A${k} `))) continue;
        missing.push(`${me}: the ledger cites amendment A${k}, which ${file} lacks`);
      }
    }
    if (missing.length) throw new ExitError(2, missing.join('\n'));
  });
}

// Returns when FILE belongs to the working directory's checkout; ExitError 2
// where the shell exits 2. ME is the command's name, the shell's $0.
export function planRequireSameProject(file, me) {
  scope(() => {
    const cwdTop = topOf(nativePath(pwd()));
    if (cwdTop === null) throw new ExitError(2, `${me}: not inside a git repository`);
    const planTop = topOf(dirnameOf(file)) ?? '';
    if (planTop === cwdTop) return;
    throw new ExitError(2, `${me}: ${file} is in ${planTop || 'no git repository'}, but the working directory is in ${cwdTop}; run from inside the plan's worktree`);
  });
}

export function planFinalReviewState(ledger, dirGiven) {
  const dir = nativePath(dirGiven || pwd());
  const line = fileLines(ledger).filter((l) => l.startsWith('Final review: clean')).pop();
  if (line === undefined) return 'none';
  let head = /^Final review: clean \(commits [^ .]*\.\.([0-9A-Za-z]*)[,)]/.exec(line)?.[1] ?? '';
  if (!head) return 'current';
  const out = (args) => (git(['-C', dir, ...args]).stdout ?? '').replace(/\r/g, '').replace(/\n+$/, '');
  const now = out(['rev-parse', '--verify', '-q', 'HEAD']);
  if (!now) return 'current';
  const full = out(['rev-parse', '--verify', '-q', `${head}^{commit}`]);
  if (!full) return `rewritten ${head}`;
  if (full === now) return 'current';
  if (git(['-C', dir, 'merge-base', '--is-ancestor', full, now]).status !== 0) return `rewritten ${head}`;
  const chain = gitOut(['-C', dir, 'rev-list', '--first-parent', now]);
  if (chain === null) return `stale ${head}`;
  let from = full;
  const chainLines = chain.replace(/\r/g, '').split('\n');
  if (!chainLines.includes(full)) {
    const desc = gitOut(['-C', dir, 'rev-list', '--ancestry-path', `${full}..${now}`]);
    if (desc === null) return `stale ${head}`;
    const descendants = new Set(desc.replace(/\r/g, '').split('\n'));
    from = '';
    for (const commit of chainLines) if (descendants.has(commit)) from = commit;
    if (!from) return `stale ${head}`;
    const diff = git(['-C', dir, '-c', 'core.quotepath=off', 'diff-tree', '--cc', '-p', '--no-commit-id', from]);
    if (diff.status !== 0) return `stale ${head}`;
    const conflicted = [];
    let path_ = '';
    for (const l of textLines(diff.stdout)) {
      if (l.startsWith('diff --cc ')) path_ = l.slice(10);
      else if (l.startsWith('@@@ ') && path_ !== '' && !conflicted.includes(path_)) conflicted.push(path_);
    }
    const conflictedText = conflicted.join('\n').replace(/\r/g, '');
    if (conflictedText && planTouchesCode(dir, conflictedText)) {
      from = out(['rev-parse', '--verify', '-q', `${from}^1`]);
      if (!from) return `stale ${head}`;
    }
    head = out(['rev-parse', '--short', from]) || from;
  }
  const changed = gitOut(['-C', dir, 'log', '--format=', '--name-only', `${from}..${now}`]);
  if (changed === null) return `stale ${head}`;
  const paths = changed.replace(/\r/g, '').split('\n').filter((p) => p !== '').join('\n');
  if (!paths) return 'current';
  return planTouchesCode(dir, paths) ? `stale ${head}` : 'current';
}

export function planTouchesCode(dir, paths) {
  const top = nativePath((gitOut(['-C', dir, 'rev-parse', '--show-toplevel']) ?? '').replace(/\r/g, ''));
  const docs = nativePath(dagentsDocsRoot(dir)).replace(/\/$/, '');
  return textLines(`${paths}\n`).some((p) => p !== '' && !`${top}/${p}`.startsWith(`${docs}/`));
}
