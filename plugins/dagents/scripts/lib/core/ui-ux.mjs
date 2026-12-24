// lib/ui-ux.sh: the ui-ux skill's shared parsing: which files are UI files,
// the fingerprint of their contents, the project UI profile, a spec's UI/UX
// contract and a proof report's rows. Globs are bash case patterns matched
// against repository-relative paths, so * crosses /. Each function keeps its
// shell twin's output: printed lines are a string[], a status a boolean.
//
// Paths given here are ones fs opens as they are: a caller holding a shell
// spelling converts it first. With { native: true } the stores resolve as a
// hook's do, starting only git. With a deadline (epoch ms) every git child
// gets the time remaining, and an error with timedOut: true ends the call
// once it has passed.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { trace } from './env.mjs';
import { fenceReader } from './plan.mjs';
import { dagentsStoresInit, dagentsSubshell } from './stores.mjs';

export const UIUX_DEFAULT_GLOBS = ['*.tsx', '*.jsx', '*.vue', '*.svelte', '*.astro', '*.html', '*.css', '*.scss', '*.sass', '*.less',
  '*.xaml', '*.axaml', '*.rc', '*.Designer.cs', '*.razor', '*.cshtml', '*res/layout/*.xml', '*res/values/*.xml',
  '*res/drawable/*.xml', '*.ui', '*.qml', '*.glade', '*.blp'];
export const UIUX_EXCLUDE_GLOBS = ['*.test.*', '*.spec.*', '*.stories.*', '*.acceptance.*'];

const isFile = (p) => Boolean(statSync(p, { throwIfNoEntry: false })?.isFile());

function fileLines(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return splitLines(text.replace(/\r/g, ''));
}

function splitLines(text) {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// LC_ALL=C sort -u
function sortUnique(lines) {
  return [...new Set(lines)].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

function timedOut() {
  return Object.assign(new Error('the deadline passed'), { timedOut: true });
}

function git(root, args, { deadline, input } = {}) {
  let timeout;
  if (deadline !== undefined) {
    timeout = deadline - Date.now();
    if (timeout <= 0) throw timedOut();
  }
  const result = spawnSync('git', ['-C', root, ...args], {
    input, timeout, maxBuffer: 1 << 30, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'],
  });
  if (result.error?.code === 'ETIMEDOUT') throw timedOut();
  return result;
}

const zLines = (buffer) => buffer.toString('utf8').replace(/\0/g, '\n').split('\n');

// ---- globs ------------------------------------------------------------------

const CLASSES = {
  alpha: 'A-Za-z', digit: '0-9', alnum: 'A-Za-z0-9', lower: 'a-z', upper: 'A-Z', space: ' \\t\\n\\v\\f\\r', blank: ' \\t',
  punct: '!-\\/:-@\\[-`{-~', xdigit: '0-9A-Fa-f', cntrl: '\\x00-\\x1f\\x7f', print: '\\x20-\\x7e', graph: '\\x21-\\x7e',
};
const escape = (c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const lit = (c) => (/[A-Za-z0-9_/ -]/.test(c) ? c : escape(c));

// A bracket expression's inside as a JS class: a leading ] is literal, and
// [:name:], [=c=] and [.c.] are the C locale's.
function bracket(inner) {
  let out = '';
  let i = 0;
  if (inner[0] === '^') {
    out = '^';
    i = 1;
  }
  if (inner[i] === ']') {
    out += '\\]';
    i++;
  }
  while (i < inner.length) {
    const c = inner[i];
    if (c === '[' && ':=.'.includes(inner[i + 1] ?? '\0')) {
      const end = inner.indexOf(`${inner[i + 1]}]`, i + 2);
      if (end >= 0) {
        const word = inner.slice(i + 2, end);
        out += inner[i + 1] === ':' ? (CLASSES[word] ?? '') : escape(word);
        i = end + 2;
        continue;
      }
    }
    out += c === '\\' ? (inner[i + 1] === undefined ? '\\\\' : `\\${inner[++i]}`) : c === ']' || c === '[' ? `\\${c}` : c;
    i++;
  }
  return out;
}

// A bash case pattern as an anchored regex: * and ? cross /, [!...] negates.
function globSource(g) {
  let out = '^';
  const n = g.length;
  for (let i = 0; i < n; i++) {
    const c = g[i];
    if (c === '*') out += '.*';
    else if (c === '?') out += '.';
    else if (c === '\\' && i < n - 1) out += lit(g[++i]);
    else if (c === '[') {
      let j = i + 1;
      if (g[j] === '!' || g[j] === '^') j++;
      if (g[j] === ']') j++;
      while (j < n && g[j] !== ']') {
        if (g[j] === '[' && j + 1 < n && ':=.'.includes(g[j + 1])) {
          const k = g.indexOf(`${g[j + 1]}]`, j + 2);
          if (k >= 0) {
            j = k + 2;
            continue;
          }
        }
        j++;
      }
      if (j >= n) {
        out += lit(c);
        continue;
      }
      out += `[${bracket(g.slice(i + 1, j).replace(/^!/, '^'))}]`;
      i = j;
    } else out += lit(c);
  }
  return `${out}$`;
}

// One alternation per list. Bytes: uiux_filter's awk runs under LC_ALL=C, so
// ? and a class match one byte there.
function anyOf(globs, bytes) {
  const parts = globs.filter((g) => g !== '').map((g) => `(${globSource(bytes ? latin1(g) : g)})`);
  return parts.length === 0 ? null : new RegExp(parts.join('|'), 's');
}
const latin1 = (s) => Buffer.from(s, 'utf8').toString('latin1');

// ---- the profile and the globs ----------------------------------------------

export function uiuxProfile(root, { native = false } = {}) {
  return `${dagentsSubshell(() => dagentsStoresInit(root, { native }).docsRoot)}/ui-ux/profile.md`;
}

export function uiuxProofsDir(root, { native = false } = {}) {
  return `${dagentsSubshell(() => dagentsStoresInit(root, { native }).docsRoot)}/ui-ux/proofs`;
}

// The value of FILE's first "**LABEL:**" line outside fences, trimmed,
// backticks removed; '' when there is none.
export function uiuxField(file, label) {
  const p = `**${label}:**`;
  const inFence = fenceReader();
  for (const line of fileLines(file)) {
    if (inFence(line)) continue;
    if (line.startsWith(p)) return line.slice(p.length).replace(/`/g, '').replace(/^[ \t]+/, '').replace(/[ \t]+$/, '');
  }
  return '';
}

export function uiuxGlobs(root, { native = false } = {}) {
  const profile = uiuxProfile(root, { native });
  const line = isFile(profile) ? uiuxField(profile, 'UI paths') : '';
  return line === '' ? [...UIUX_DEFAULT_GLOBS] : line.split(/[ \t,]/).filter((g) => g !== '');
}

export function uiuxIsUi(path, globs) {
  if (anyOf(UIUX_EXCLUDE_GLOBS, false).test(path)) return false;
  const include = anyOf(globs, false);
  return include !== null && include.test(path);
}

export function uiuxFilter(paths, globs) {
  const include = anyOf(globs, true);
  if (include === null) return [];
  const exclude = anyOf(UIUX_EXCLUDE_GLOBS, true);
  return paths.filter((p) => p !== '' && !exclude.test(latin1(p)) && include.test(latin1(p)));
}

// ---- git: the UI files, the changed ones, the fingerprint -------------------

// Every UI file in ROOT's working tree, tracked or untracked but not ignored,
// sorted; a tracked file deleted from the tree is left out.
export function uiuxFiles(root, { deadline, native = false } = {}) {
  const listed = git(root, ['ls-files', '-z', '-co', '--exclude-standard'], { deadline });
  const paths = listed.status === 0 ? sortUnique(zLines(listed.stdout)) : [];
  return uiuxFilter(paths, uiuxGlobs(root, { native })).filter((p) => isFile(`${root}/${p}`));
}

// The UI files that differ between BASE and the working tree, committed or
// not, deleted ones included, plus untracked ones. Throws when git fails: an
// empty list would read as no UI change.
export function uiuxChanged(root, base, { deadline, native = false } = {}) {
  const diff = git(root, ['diff', '-z', '--no-renames', '--name-only', base, '--'], { deadline });
  if (diff.status !== 0) throw new Error(`git diff against ${base} failed`);
  const others = git(root, ['ls-files', '-z', '-o', '--exclude-standard'], { deadline });
  if (others.status !== 0) throw new Error('git ls-files failed');
  return uiuxFilter(sortUnique([...zLines(diff.stdout), ...zLines(others.stdout)]), uiuxGlobs(root, { native }));
}

// 16 hex digits naming the paths and contents of every UI file, or "none"
// when there is none. Git does the hashing.
export function uiuxFingerprint(root, { deadline, native = false } = {}) {
  const files = uiuxFiles(root, { deadline, native });
  if (files.length === 0) return 'none';
  const hashed = git(root, ['hash-object', '--stdin-paths'], { deadline, input: files.map((f) => `./${f}\n`).join('') });
  if (hashed.status !== 0) throw new Error('git hash-object failed');
  const hashes = splitLines(hashed.stdout.toString('utf8'));
  const listing = files.map((f, i) => `${f}\t${hashes[i] ?? ''}\n`).join('');
  const named = git(root, ['hash-object', '--stdin'], { deadline, input: listing });
  if (named.status !== 0) throw new Error('git hash-object failed');
  return named.stdout.toString('utf8').split('\n')[0].slice(0, 16);
}

// ---- specs and reports ------------------------------------------------------

// FILE's "## HEADING" section up to the next "## " heading, fenced lines
// included; a "## " line inside a fence does not end it.
export function uiuxSection(file, heading) {
  const want = `## ${heading}`;
  const inFence = fenceReader();
  const out = [];
  let on = false;
  for (const line of fileLines(file)) {
    if (inFence(line)) {
      if (on) out.push(line);
      continue;
    }
    if (line.startsWith('## ')) {
      on = line.replace(/[ \t]+$/, '') === want;
      continue;
    }
    if (on) out.push(line);
  }
  return out;
}

const TABLE_ID = /^\|[ \t]*(UI|UX|OP)-[0-9]+[ \t]*\|/;

// The item IDs LINES define, in order, unique: a "- **ID**" bullet or a
// "| ID |" table row at column 0, outside fences.
export function uiuxIds(lines) {
  const inFence = fenceReader();
  const seen = new Set();
  for (const line of lines) {
    if (inFence(line)) continue;
    const bullet = /^- \*\*(UI|UX|OP)-[0-9]+\*\*/.exec(line);
    const row = bullet ? null : TABLE_ID.exec(line);
    const id = bullet ? bullet[0].slice(4, -2) : row ? row[0].replace(/[| \t]/g, '') : null;
    if (id !== null) seen.add(id);
  }
  return [...seen];
}

export function uiuxContractIds(spec) {
  return uiuxIds(uiuxSection(spec, 'UI/UX contract'));
}

// Each ID's definition in FILE's section, verbatim, in the order given, each
// followed by a blank line: a bullet with its continuation lines (indented by
// two spaces or a tab), or a table row under its table's header and separator.
export function uiuxItems(file, section, ids) {
  const text = uiuxSection(file, section);
  while (text.length > 0 && text[text.length - 1] === '') text.pop();
  if (text.length === 0) text.push('');
  const out = [];
  for (const id of ids) {
    const inFence = fenceReader();
    let on = false;
    let intable = false;
    let head = '';
    let separator = '';
    let rows = 0;
    for (const line of text) {
      if (inFence(line)) {
        if (on) out.push(line);
        continue;
      }
      if (on && /^( {2}|\t)/.test(line)) {
        out.push(line);
        continue;
      }
      on = false;
      if (line.startsWith('|')) {
        if (!intable) {
          head = line;
          separator = '';
          rows = 0;
          intable = true;
        }
        rows++;
        if (rows === 2) separator = line;
      } else intable = false;
      if (line.startsWith(`- **${id}**`)) {
        out.push(line);
        on = true;
        continue;
      }
      const row = TABLE_ID.exec(line);
      if (row && row[0].replace(/[| \t]/g, '') === id) out.push(head, separator, line);
    }
    out.push('');
  }
  return out;
}

// One "ID\x1fverdict\x1fevidence\x1fnote" line per row of the report's
// "## Results" table whose first cell is an ID.
export function uiuxRows(report) {
  const inFence = fenceReader();
  const out = [];
  const trim = (s) => s.replace(/^[ \t]+|[ \t]+$/g, '');
  for (const line of uiuxSection(report, 'Results')) {
    if (inFence(line) || !line.startsWith('|')) continue;
    const cells = line.split('|');
    const id = trim(cells[1] ?? '');
    if (!/^(UI|UX|OP)-[0-9]+$/.test(id)) continue;
    const cell = (i) => trim(i < cells.length ? cells[i - 1] : '');
    out.push([id, cell(3).replace(/[A-Z]/g, (c) => c.toLowerCase()), cell(4), cell(5)].join('\x1f'));
  }
  return out;
}

// Whether the transcript shows a Skill tool call for dagents:ui-ux (or ui-ux)
// or a typed /dagents:ui-ux command.
export function uiuxRanSkill(transcriptPath) {
  if (!transcriptPath || !isFile(transcriptPath)) return false;
  trace('transcript-read');
  let text;
  try {
    text = readFileSync(transcriptPath, 'utf8');
  } catch {
    return false;
  }
  const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  for (const line of text.split('\n')) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!object(entry)) continue;
    const content = object(entry.message) ? entry.message.content : undefined;
    if (entry.type === 'assistant') {
      if (Array.isArray(content) && content.some((c) => object(c) && c.type === 'tool_use' && c.name === 'Skill' && object(c.input)
        && (c.input.skill === 'dagents:ui-ux' || c.input.skill === 'ui-ux'))) return true;
    } else if (entry.type === 'user') {
      const texts = typeof content === 'string' ? [content]
        : Array.isArray(content) ? content.filter((c) => object(c) && c.type === 'text').map((c) => c.text) : [];
      if (texts.some((t) => typeof t === 'string' && t.includes('<command-name>/dagents:ui-ux'))) return true;
    }
  }
  return false;
}
