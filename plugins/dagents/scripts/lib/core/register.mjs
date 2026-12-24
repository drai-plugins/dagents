// Item register reading (lib/register.sh) and the row write `register set`
// makes, under the register's lock. Rows come back as the shell prints them:
// tab-separated strings.
import fs from 'node:fs';
import { locked, lockBase, replace } from './lock.mjs';
import {
  ExitError, basenameOf, dagentsDocsRoot, dagentsName, dagentsNameKey, dagentsResolve, dagentsStoresInit, dagentsSubshell,
  planHeaderLine, planItemCitations,
} from './plan.mjs';
import { programmeSpec, roadmapFile, roadmapRows } from './roadmap.mjs';
import { fsPath } from './paths.mjs';

export const REGISTER_STATES = 'open planned doing verify done deferred n/a';
export const REGISTER_UNRESOLVED = 'open planned doing verify';
export const REGISTER_NOTE_REQUIRED = 'verify deferred n/a';

function closeMarker(line, open) {
  const t = line.replace(/^ ? ? ?/, '').replace(/[ \t]+$/, '');
  return /^(`+|~+)$/.test(t) && t[0] === open[0] && t.length >= open.length;
}

// _PLAN_AWK's in_fence, as lib/plan.sh defines it.
function fenceReader() {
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

// `tr -d '\r' < FILE`, split into lines; none when FILE cannot be read.
function fileLines(file) {
  let text;
  try {
    text = fs.readFileSync(fsPath(file), 'utf8');
  } catch {
    return [];
  }
  const lines = text.replace(/\r/g, '').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// reg_cells: the cells of a table line, 1-based as awk's split fills them
// (index 0 unused), or null for no table line. An escaped pipe stays in its cell.
function regCells(text) {
  const line = text.replace(/^[ \t]+|[ \t]+$/g, '');
  if (!line.startsWith('|')) return null;
  return [undefined, ...line.replace(/\\\|/g, '\x01').split('|').map((cell) => cell.replace(/^[ \t]+|[ \t]+$/g, '').replace(/\x01/g, '|'))];
}

// awk's == on two strings: numeric when both read as numbers.
function awkEqual(a, b) {
  const number = /^[ \t\n]*[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?[ \t\n]*$/;
  return number.test(a) && number.test(b) ? Number(a) === Number(b) : a === b;
}

// The first "**LABEL:**" value outside fences, or null.
export function registerField(file, label) {
  const want = `**${label}:**`;
  const inFence = fenceReader();
  for (const line of fileLines(file)) {
    if (!inFence(line) && line.startsWith(want)) return line.slice(want.length).replace(/^[ \t]+|[ \t]+$/g, '');
  }
  return null;
}

// register_scan, and roadmap_scan with HEADER 'M': the table lines outside
// fences but the header (first cell HEADER) and separator rows.
export function tableScan(file, header) {
  const inFence = fenceReader();
  const out = [];
  fileLines(file).forEach((line, i) => {
    if (inFence(line)) return;
    const c = regCells(line);
    if (!c) return;
    if (c[2] === header || /^:?-+:?$/.test(c[2] ?? '')) return;
    out.push([i + 1, c.length - 1, ...[2, 3, 4, 5, 6, 7].map((k) => c[k] ?? '')].join('\t'));
  });
  return out;
}

export function registerScan(file) {
  return tableScan(file, '#');
}

export function registerCells(text) {
  return text.replace(/\t/g, '\x1f');
}

// IFS=SEP read -r with N names of one line, SEP not whitespace: the last takes
// the rest, less one trailing separator after a single field.
export function readFields(line, n, sep) {
  const parts = line.split(sep);
  const out = parts.slice(0, n - 1);
  if (parts.length >= n) out.push(parts.length === n + 1 && parts[n] === '' ? parts[n - 1] : parts.slice(n - 1).join(sep));
  while (out.length < n) out.push('');
  return out;
}

// IFS=$'\t' read -r with N names of one line: a tab is IFS whitespace, so a
// run of tabs is one separator, and an empty cell shifts the later ones left.
export function readTabs(line, n) {
  let rest = line.replace(/^\t+/, '');
  const out = [];
  for (let i = 0; i < n - 1; i++) {
    const tab = rest.indexOf('\t');
    out.push(tab < 0 ? rest : rest.slice(0, tab));
    rest = tab < 0 ? '' : rest.slice(tab).replace(/^\t+/, '');
  }
  out.push(rest.replace(/\t+$/, ''));
  return out;
}

export function registerRows(file) {
  return registerScan(file).map((line) => line.split('\t'))
    .filter((f) => awkEqual(f[1], '8') && /^[0-9]+$/.test(f[2] ?? ''))
    .map((f) => f.slice(2, 8).map((cell) => cell ?? '').join('\t'));
}

export function registerOpen(file) {
  const unresolved = ` ${REGISTER_UNRESOLVED} `;
  const states = ` ${REGISTER_STATES} `;
  return registerRows(file).filter((row) => {
    const state = row.split('\t')[4] ?? '';
    return unresolved.includes(` ${state} `) || !states.includes(` ${state} `);
  });
}

export function registerCovers(file) {
  const value = registerField(file, 'Covers');
  if (!value || value === '-') return [];
  return value.split(',')
    .map((part) => part.replace(/^[ \t\n\v\f\r]*/, '').replace(/[ \t\n\v\f\r]*$/, '').replace(/^`/, '').replace(/`$/, ''))
    .filter((part) => part !== '');
}

export function registerFiles(root) {
  const dir = `${dagentsDocsRoot(root)}/registers`;
  let names;
  try {
    names = fs.readdirSync(fsPath(dir));
  } catch {
    return [];
  }
  return names.filter((name) => !name.startsWith('.') && name.endsWith('.md'))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => `${dir}/${name}`)
    .filter((file) => fs.statSync(fsPath(file), { throwIfNoEntry: false })?.isFile());
}

export function registerForSpec(root, ...specs) {
  if (specs.length === 0) return [];
  const wanted = specs.map(dagentsNameKey);
  return registerFiles(root).filter((file) => registerCovers(file).some((cov) => wanted.includes(dagentsNameKey(cov))));
}

// `register set FILE ID STATE`'s read, check and write (set_row), under the
// register's lock as `register` takes it: a row changed by a concurrent writer
// is never overwritten with the copy read before it. OPTIONS: note, assigned,
// acceptance; a note not given keeps the row's own. ExitError 2 where
// set_row exits 2.
export function registerSet(file, id, state, options = {}) {
  return locked(lockBase(file), () => {
    const rows = registerRows(file).filter((row) => awkEqual(row.split('\t')[0], id));
    if (rows.length === 0) throw new ExitError(2, `no row with identifier ${id} in ${file}`);
    const note = options.note ?? rows.map((row) => row.split('\t')[5] ?? '').join('\n');
    if (` ${REGISTER_NOTE_REQUIRED} `.includes(` ${state} `) && (note === '' || note === '-')) {
      throw new ExitError(2, `state ${state} needs --note`);
    }
    const escape = (s) => s.replace(/\|/g, '\\|');
    const inFence = fenceReader();
    const text = fileLines(file).map((line) => {
      if (inFence(line)) return line;
      const c = regCells(line);
      if (!c || c.length - 1 !== 8 || !awkEqual(c[2], id)) return line;
      const assigned = options.assigned ?? c[4];
      const acceptance = options.acceptance ?? c[5];
      return `| ${c[2]} | ${escape(c[3])} | ${escape(assigned)} | ${escape(acceptance)} | ${state} | ${escape(note)} |`;
    }).map((line) => `${line}\n`).join('');
    replace(file, text);
  });
}

const isFile = (file) => Boolean(fs.statSync(fsPath(file), { throwIfNoEntry: false })?.isFile());
const unquoted = (cell) => cell.replace(/^`/, '').replace(/`$/, '');

// register_plan_rows ROOT PLAN: "<register file>\t<id>" for each row PLAN
// carries, in register order, once each. It runs in a pipe, so the roots it
// sets do not outlive it.
export function registerPlanRows(root, plan) {
  return [...new Set(dagentsSubshell(() => registerPlanRowsAll(root, plan)))];
}

// _register_plan_rows: the same rows, a row reached twice listed twice.
export function registerPlanRowsAll(root, plan) {
  dagentsStoresInit(root);
  const spec = programmeSpec(plan);
  const ppath = /^\*\*Program:\*\* `?([^` ]+)/.exec(planHeaderLine(plan, 'Program') ?? '')?.[1] ?? '';
  if (!spec && !ppath) return [];
  const specs = spec ? [spec] : [];
  if (ppath && ppath !== spec) specs.push(ppath);
  const planKey = dagentsNameKey(dagentsName(plan, root));
  const cited = planItemCitations(plan);
  const out = [];
  let resolved = '';
  for (const reg of registerForSpec(root, ...specs)) {
    const rname = basenameOf(reg, '.md');
    let ids = '';
    for (const row of registerRows(reg)) {
      const [id, , assigned] = readFields(registerCells(row), 4, '\x1f');
      ids += ` ${id} `;
      if (dagentsNameKey(unquoted(assigned)) === planKey || cited.includes(`${rname}\x1f${id}`)
        || (!resolved.includes(` ${id} `) && cited.includes(`\x1f${id}`))) out.push(`${reg}\t${id}`);
    }
    resolved += ids;
  }
  if (!spec) return out;
  const specKey = dagentsNameKey(spec);
  const roadmap = roadmapFile(root);
  if (!roadmap) return out;
  for (const row of roadmapRows(roadmap)) {
    const reg = dagentsResolve(readTabs(row, 6)[3], root);
    if (!isFile(reg)) continue;
    for (const line of registerRows(reg)) {
      const [id, , assigned] = readFields(registerCells(line), 4, '\x1f');
      if (dagentsNameKey(unquoted(assigned)) === specKey) out.push(`${reg}\t${id}`);
    }
  }
  return out;
}
