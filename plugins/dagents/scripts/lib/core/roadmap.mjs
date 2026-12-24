// Roadmap parsing (lib/roadmap.sh): the roadmap a checkout reads, its
// milestones, the registers a programme owns and the scope a completion
// handoff reads. Rows come back as the shell prints them: tab-separated
// strings.
import fs from 'node:fs';
import {
  dagentsDocsRoot, dagentsName, dagentsNameKey, dagentsResolve, planHeaderLine, planPrimaryRoot, planTasks,
} from './plan.mjs';
import { readFields, registerCells, registerFiles, registerForSpec, registerRows, tableScan } from './register.mjs';
import { wsAll, wsGet, wsPlanKey, wsTop } from './workspace.mjs';
import { fsPath } from './paths.mjs';

function isFile(file) {
  try {
    return fs.statSync(fsPath(file)).isFile();
  } catch {
    return false;
  }
}

// awk's == on two strings: numeric when both read as numbers.
function awkEqual(a, b) {
  const number = /^[ \t\n]*[-+]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][-+]?[0-9]+)?[ \t\n]*$/;
  return number.test(a) && number.test(b) ? Number(a) === Number(b) : a === b;
}

// awk '!seen[$0]++'
const unique = (lines) => [...new Set(lines)];

// IFS=$'\037' read -r with N names of one row.
const cells = (row, n) => readFields(registerCells(row), n, '\x1f');

// `cut -f4 <<<"$ROW"`
const cutField = (row, n) => (row.includes('\t') ? row.split('\t')[n - 1] ?? '' : row);

// The workspace library is imported, so loading it is nothing.
export function roadmapWsLoad() {}

// NAME is a roadmap rather than an epic register.
export function roadmapIsRoadmap(name) {
  const key = dagentsNameKey(name);
  return key === 'docs/dagents/roadmap.md' || key.startsWith('docs/dagents/roadmaps/');
}

// The roadmap ROOT reads, whether or not it exists: a roadmap workspace's
// programme, null in an epic-register workspace, else <docs>/roadmap.md.
export function roadmapPath(root) {
  const ws = wsTop(root);
  if (ws !== null) {
    const prog = wsGet('programme', ws) ?? '';
    return roadmapIsRoadmap(prog) ? dagentsResolve(prog, root) : null;
  }
  return `${dagentsDocsRoot(root)}/roadmap.md`;
}

// roadmapPath, or null when it names no file.
export function roadmapFile(root) {
  const f = roadmapPath(root) ?? '';
  return f && isFile(f) ? f : null;
}

// Every candidate milestone row outside fences, as
// "lineno\tfieldcount\tm\tname\texit\tregister\tstate\tnote".
export function roadmapScan(file) {
  return tableScan(file, 'M');
}

// The well-formed milestones, as "m\tname\texit\tregister\tstate\tnote", the
// register cell without surrounding backticks.
export function roadmapRows(file) {
  return roadmapScan(file).map((line) => line.split('\t'))
    .filter((f) => awkEqual(f[1] ?? '', '8') && /^M[0-9]+$/.test(f[2] ?? ''))
    .map((f) => [f[2], f[3], f[4], (f[5] ?? '').replace(/^`|`$/g, ''), f[6], f[7]].map((cell) => cell ?? '').join('\t'));
}

// The first open milestone's row, or null.
export function roadmapCurrent(file) {
  return roadmapRows(file).find((row) => row.split('\t')[4] !== 'closed') ?? null;
}

// The register files a milestone reads: its own, then every register
// covering a spec one of its open or done epic rows is assigned to.
export function roadmapRegisters(root, reg) {
  const path = dagentsResolve(reg, root);
  if (!isFile(path)) return [path];
  const found = [];
  for (const row of registerRows(path)) {
    const [, , assigned, , state] = cells(row, 6);
    if (state === 'n/a' || state === 'deferred') continue;
    const a = assigned.replace(/^`/, '').replace(/`$/, '');
    if (a === '' || a === '-') continue;
    found.push(...registerForSpec(root, a));
  }
  return [path, ...unique(found)];
}

// An Assigned cell without backticks; '' for an empty cell.
export function programmeCell(cell) {
  const a = cell.replace(/^`/, '').replace(/`$/, '');
  return a === '-' ? '' : a;
}

// The Spec of the plan FILE.
export function programmeSpec(file) {
  return specPath(planHeaderLine(file, 'Spec') ?? '');
}

// sed -E 's/^\*\*Spec:\*\*[[:blank:]]*(`([^`]+)`|([^[:blank:]]+)).*/\2\3/' on
// one line. GNU sed takes the quoted path when one matches; BSD sed on macOS
// takes the longer alternative, so `a`b reads a on Linux and `a`b on macOS.
export function specPath(line) {
  const lead = /^\*\*Spec:\*\*[ \t]*/.exec(line);
  if (!lead) return line;
  const rest = line.slice(lead[0].length);
  const quoted = /^`([^`]+)`/.exec(rest);
  const bare = /^[^ \t]+/.exec(rest);
  if (!bare) return line;
  if (quoted && !(process.platform === 'darwin' && bare[0].length > quoted[0].length)) return quoted[1];
  return bare[0];
}

// The registers a programme owns: a roadmap's milestone registers and the
// registers under their epics; an epic register itself, then the registers
// covering each spec its rows assign, directly or through an assigned plan's
// Spec.
export function programmeRegisters(root, programme) {
  const path = dagentsResolve(programme, root);
  if (roadmapIsRoadmap(programme)) {
    if (!isFile(path)) return [];
    const found = [];
    for (const row of roadmapRows(path)) {
      const reg = cells(row, 6)[3];
      if (reg && reg !== '-') found.push(...roadmapRegisters(root, reg));
    }
    return unique(found);
  }
  const found = [path];
  if (isFile(path)) {
    for (const row of registerRows(path)) {
      const a = programmeCell(cells(row, 6)[2]);
      if (!a) continue;
      const f = dagentsResolve(a, root);
      if (isFile(f) && planTasks(f).length > 0) {
        const spec = programmeSpec(f);
        if (spec) found.push(...registerForSpec(root, spec));
      } else found.push(...registerForSpec(root, a));
    }
  }
  return unique(found);
}

// Each register with a row whose Assigned cell is one of the name KEYS.
export function programmeParents(root, ...keys) {
  return registerFiles(root).filter((f) => registerRows(f).some((row) => {
    const a = programmeCell(cells(row, 6)[2]);
    return a !== '' && keys.includes(dagentsNameKey(a));
  }));
}

// The scope of a plan outside a workspace.
export function programmeScopePlan(root, plan) {
  let pfile = plan;
  if (!isFile(pfile)) pfile = dagentsResolve(plan, root);
  let spec = '';
  let ppath = '';
  if (isFile(pfile)) {
    spec = programmeSpec(pfile);
    ppath = /^\*\*Program:\*\* `?([^` ]+)/.exec(planHeaderLine(pfile, 'Program') ?? '')?.[1] ?? '';
  }
  const specs = spec ? [spec] : [];
  if (ppath && ppath !== spec) specs.push(ppath);
  const keys = [dagentsNameKey(dagentsName(pfile, root))];
  if (spec) keys.push(dagentsNameKey(spec));
  const parents = programmeParents(root, ...keys);
  const map = roadmapFile(root);
  let cur = null;
  if (map && parents.length > 0) {
    for (const row of roadmapRows(map)) {
      const mreg = cells(row, 6)[3];
      if (!mreg) continue;
      if (parents.includes(dagentsResolve(mreg, root))) {
        cur = roadmapCurrent(map);
        break;
      }
    }
  }
  const out = [];
  if (cur) out.push(`programme\t${dagentsName(map, root)}`);
  else if (parents.length > 0) out.push(`programme\t${dagentsName(parents[0], root)}`);
  const regs = [...parents];
  if (specs.length > 0) regs.push(...registerForSpec(root, ...specs));
  if (cur) regs.push(...roadmapRegisters(root, cutField(cur, 4)));
  return [...out, ...regs.map((reg) => `register\t${reg}`)];
}

// The scope with no plan outside a workspace: the current milestone's
// registers, else every register, less each register a workspace's programme
// owns.
export function programmeScopeAll(root) {
  const map = roadmapFile(root);
  const cur = map ? roadmapCurrent(map) : null;
  const out = cur ? [`programme\t${dagentsName(map, root)}`] : [];
  const owned = new Set();
  const primary = planPrimaryRoot(root);
  if (primary !== null) {
    for (const ws of wsAll(primary) ?? []) {
      if (!ws) continue;
      // The programme is read on the workspace branch, where it may name
      // registers this checkout's copy does not; each maps back to ROOT.
      for (const reg of programmeRegisters(ws, wsGet('programme', ws) ?? '')) {
        if (reg) owned.add(dagentsResolve(wsPlanKey(reg, ws), root));
      }
    }
  }
  const regs = cur ? roadmapRegisters(root, cutField(cur, 4)) : registerFiles(root);
  return [...out, ...regs.filter((reg) => !owned.has(reg)).map((reg) => `register\t${reg}`)];
}

// "programme\t<path>" (at most one line, first) and "register\t<resolved
// path>" lines: the rows a completion handoff may read.
export function programmeScope(root, plan = '') {
  const ws = wsTop(root);
  let lines;
  if (ws !== null) {
    const prog = wsGet('programme', ws) ?? '';
    lines = [`programme\t${prog}`, ...programmeRegisters(root, prog).map((reg) => `register\t${reg}`)];
  } else if (plan) lines = programmeScopePlan(root, plan);
  else lines = programmeScopeAll(root);
  return unique(lines);
}
