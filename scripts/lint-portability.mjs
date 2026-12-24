import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// No message or comment in this file may hold the text the rules look for:
// the file lies under scripts/, which the tree scan reads.
// A plugin is installed alone, so it can source only its own helper; a file
// outside the plugins is pointed at dagents', the one the others copy.
const pluginOf = path => /^plugins\/([^/]+)\//.exec(path)?.[1] ?? 'dagents';
const nativePathHelper = path => `plugins/${pluginOf(path)}/scripts/lib/native-path.sh`;
const MESSAGES = {
  'git-c-pwd': path => `git.exe cannot open a POSIX $PWD path; pass it through dr_native_path from ${nativePathHelper(path)}`,
  'awk-v-backslash': 'awk -v expands a backslash in its value; pass the value through ENVIRON instead',
  'jq-pwd-file': 'jq.exe cannot open a POSIX path built from $PWD or $TMPDIR; feed the file on stdin',
  'import-path': 'a dynamic import of a path must go through pathToFileURL',
  'bash4-construct': 'a bash 4 construct fails under the bash 3.2 that macOS ships; use a read loop, a child sh for the subshell pid, tr for case, or a portable lookup',
  'sed-grep-escape': 'BSD sed and grep read a backslash before a letter as that letter; use a bracket class such as [[:blank:]] or [[:space:]], or splice the character in from a variable',
  'sed-label': 'BSD sed reads a branch label up to the end of its expression; give the branch or label command an -e expression of its own',
  'bare-timeout': path => `macOS ships no GNU timeout; source plugins/${pluginOf(path)}/scripts/lib/timeout.sh and run the command it names, or scripts/with-timeout`,
};

const EXEMPT = /(?:#|\/\/) portability: ok — +\S.*$/;
const GIT_C_PWD = /git -C\s+"?(?:\$PWD(?![\w])|\$\{PWD\}|\$\(pwd\))/;
const COMMAND_SUBSTITUTION = /\$\((?:[^()]|\([^()]*\))*\)/g;
const AWK_V_OPTION = /(?:^|\s)-v\s*[A-Za-z_]\w*=("(?:\\.|[^"\\])*"|'[^']*'|\S+)/g;
const MSYS_EXPORT = /^\s*export\b.*MSYS_NO_PATHCONV/m;
const PWD_OR_TMPDIR = /\$PWD(?![\w])|\$\{PWD\}|\$TMPDIR(?![\w])|\$\{TMPDIR\}/;
const DYNAMIC_IMPORT = /(?<![\w$.])import\(/g;
const BASH4 = /\bmapfile\b|\breadarray\b|\$\{?BASHPID\b|\$\{[A-Za-z_]\w*(?:\[[^\]]*\])?(?:,|\^)|\b(?:declare|local|typeset)(?:\s+-\w+)*\s+-\w*A/;
// An escape BSD sed and grep do not know: an odd run of backslashes before
// one of these letters or signs.
const SED_GREP_ESCAPE = /(?<!\\)(?:\\\\)*\\[tnsSwWb<>+?|]/;
// A branch or label command that a later command follows in the same
// expression, which BSD sed reads as part of the label.
const SED_LABEL = /(?:^|[;{\n])\s*(?:[tb](?:[ \t]*[^;}\s]+)?|:[^;}\s]+)[ \t]*[;}]/;
const TIMEOUT_HELPER = /^plugins\/[^/]+\/scripts\/lib\/timeout\.sh$/;
// Skill files are read for the bash 4 rule alone; the Windows rules cover
// the scripts and tests.
const SKILL_FILE = /^plugins\/[^/]+\/skills\//;

// A shipped shell file runs on the user's bash, which on macOS is 3.2; the
// repository's own scripts and every test run only on the hosts CI names.
function shippedShell(path, firstLine) {
  if (SKILL_FILE.test(path)) return path.endsWith('.sh');
  return /^plugins\/[^/]+\/scripts\//.test(path) && (path.endsWith('.sh') || /^#!.*\b(?:ba)?sh\b/.test(firstLine));
}

function bash4(line) {
  return !/^\s*#/.test(line) && BASH4.test(line);
}

// Words after which the next word is still in command position: keywords,
// and commands that run their arguments as a command.
const COMMAND_PREFIXES = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', 'time', 'exec', 'command', 'builtin', 'nohup', 'setsid', 'env', 'xargs', 'sudo']);

// Each of WORDS that the line runs as a command (the first word of a simple
// command, after any assignments, keywords and prefix commands such as
// command or exec, outside quotes and comments or inside a $( ) substitution),
// with the index its arguments start at.
function commandWords(line, words) {
  const found = [];
  const stack = ['code'];
  let head = true, prefixed = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i], top = stack[stack.length - 1];
    if (top === "'") { if (c === "'") stack.pop(); continue; }
    if (c === '\\') { i++; continue; }
    // An arithmetic expansion or command holds names, never a command.
    if (line.startsWith('$((', i) || (top !== '"' && line.startsWith('((', i))) {
      for (let depth = 0; i < line.length; i++) {
        if (line[i] === '(') depth++;
        else if (line[i] === ')' && --depth === 0) break;
      }
      if (top !== '"') head = false;
      continue;
    }
    if (top === '"') {
      if (c === '"') stack.pop();
      else if (line.startsWith('$(', i)) { stack.push('('); i++; head = true; prefixed = false; }
      continue;
    }
    if (c === "'" || c === '"') { stack.push(c); head = false; continue; }
    if (c === '&' && /[<>]/.test(line[i - 1] ?? '')) continue;
    if (c === '(' || c === '`' || c === '|' || c === ';' || c === '&') { if (c === '(') stack.push('('); head = true; prefixed = false; continue; }
    if (c === ')') { if (stack.length > 1) stack.pop(); head = false; continue; }
    if (/\s/.test(c)) continue;
    if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) break;
    const word = /^[^\s|;&()<>'"`\\]+/.exec(line.slice(i))?.[0];
    if (!word) continue;
    if (head && words.includes(word) && !/[^\s|;&)]/.test(line[i + word.length] ?? ' ')) found.push({ word, at: i + word.length });
    const assignment = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/.test(word);
    head = head && (assignment || COMMAND_PREFIXES.has(word) || (prefixed && word.startsWith('-')));
    prefixed = head && (prefixed || COMMAND_PREFIXES.has(word));
    i += word.length - 1;
  }
  return found;
}

// A double-quoted argument as the command receives it: the shell's escapes
// undone and each expansion one placeholder letter, since its value is not
// program text.
function unquoteDouble(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length && '\\"$`'.includes(text[i + 1])) { out += text[++i]; continue; }
    if (c === '$' && (text[i + 1] === '{' || text[i + 1] === '(')) {
      const open = text[i + 1], close = open === '{' ? '}' : ')';
      let depth = 0;
      for (i++; i < text.length; i++) {
        if (text[i] === open) depth++;
        else if (text[i] === close && --depth === 0) break;
      }
      out += 'X';
      continue;
    }
    if (c === '$' && /[\w@*#?!$-]/.test(text[i + 1] ?? '')) {
      i += /^\w+/.exec(text.slice(i + 1))?.[0].length ?? 1;
      out += 'X';
      continue;
    }
    out += c;
  }
  return out;
}

// The quoted arguments of the command whose arguments start at AT, up to the
// first unquoted |, ;, && or closing parenthesis, each as the command
// receives it. A $'…' argument is left out: the shell has already made its
// escapes real characters.
function quotedArguments(line, at) {
  const parts = [];
  let depth = 0;
  for (let i = at; i < line.length; i++) {
    const c = line[i];
    if (c === '$' && line[i + 1] === "'") {
      for (i += 2; i < line.length && line[i] !== "'"; i++) if (line[i] === '\\') i++;
    } else if (c === "'") {
      const end = line.indexOf("'", i + 1);
      const stop = end < 0 ? line.length : end;
      parts.push(line.slice(i + 1, stop));
      i = stop;
    } else if (c === '"') {
      let j = i + 1, nest = 0;
      for (; j < line.length; j++) {
        if (line[j] === '\\') { j++; continue; }
        if (line.startsWith('$(', j)) { nest++; j++; continue; }
        if (line[j] === ')' && nest > 0) { nest--; continue; }
        if (line[j] === '"' && nest === 0) break;
      }
      parts.push(unquoteDouble(line.slice(i + 1, j)));
      i = j;
    } else if (c === '\\') i++;
    else if (c === '(') depth++;
    else if (c === ')') { if (depth-- === 0) break; }
    else if (depth === 0 && (c === '|' || c === ';' || (c === '&' && line[i + 1] === '&'))) break;
    else if (c === '#' && /\s/.test(line[i - 1])) break;
  }
  return parts;
}

// The sed, grep and timeout rules of one shipped shell line.
function gnuOnlyRules(path, line) {
  const rules = new Set();
  for (const { word, at } of commandWords(line, ['sed', 'grep', 'timeout'])) {
    if (word === 'timeout') { if (!TIMEOUT_HELPER.test(path)) rules.add('bare-timeout'); continue; }
    const programs = quotedArguments(line, at);
    if (programs.some(program => SED_GREP_ESCAPE.test(program))) rules.add('sed-grep-escape');
    if (word === 'sed' && programs.some(program => SED_LABEL.test(program))) rules.add('sed-label');
  }
  return [...rules];
}

function gitCPwd(line) {
  return GIT_C_PWD.test(line) && !line.includes('dr_native_path');
}

function awkVBackslash(line) {
  const at = line.search(/\bawk\b/);
  if (at < 0) return false;
  const tail = line.slice(at).replace(COMMAND_SUBSTITUTION, '$()');
  return [...tail.matchAll(AWK_V_OPTION)].some(([, value]) => value.includes('\\'));
}

function jqPwdFile(line) {
  const at = line.search(/\bjq\b/);
  if (at < 0) return false;
  let rest = line.slice(at).replaceAll('$(pwd)', '$PWD').replace(/'[^']*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, quoted => quoted.replace(/[|;&)]/g, ' '));
  const cut = rest.search(/\|\||&&|\||;|\)/);
  if (cut >= 0) rest = rest.slice(0, cut);
  rest = rest
    .replace(/<<<\s*(?:"(?:\\.|[^"\\])*"|\S+)/g, '')
    .replace(/<\s*(?:"(?:\\.|[^"\\])*"|\S+)/g, '')
    .replace(/--arg(?:json)?\s+\S+\s+(?:"(?:\\.|[^"\\])*"|\S+)/g, '');
  return PWD_OR_TMPDIR.test(rest);
}

// The argument text of the call whose opening parenthesis sits just before
// `start`, up to its matching closing parenthesis; quoted strings are skipped
// so a parenthesis inside one does not count.
function callArgument(text, start) {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === '\\') i++;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return text.slice(start, i);
  }
  return text.slice(start);
}

function importPathLines(text) {
  const lines = [];
  for (const match of text.matchAll(DYNAMIC_IMPORT)) {
    const arg = callArgument(text, match.index + match[0].length).trim();
    const safe = arg === '' || /^["']/.test(arg) || /^`\.\.?\//.test(arg) || arg.includes('pathToFileURL');
    if (!safe) lines.push(text.slice(0, match.index).split('\n').length);
  }
  return lines;
}

export function lintText(path, text) {
  const lines = text.split('\n').map(line => line.replace(/\r$/, ''));
  const exempt = index => EXEMPT.test(lines[index]);
  const msys = MSYS_EXPORT.test(lines.join('\n'));
  const shipped = shippedShell(path, lines[0]);
  const hits = [];
  const hit = (line, rule) => hits.push({ line, rule, message: typeof MESSAGES[rule] === 'function' ? MESSAGES[rule](path) : MESSAGES[rule] });
  lines.forEach((line, index) => {
    if (exempt(index)) return;
    if (shipped && bash4(line)) hit(index + 1, 'bash4-construct');
    if (shipped) for (const rule of gnuOnlyRules(path, line)) hit(index + 1, rule);
    if (SKILL_FILE.test(path)) return;
    if (gitCPwd(line)) hit(index + 1, 'git-c-pwd');
    if (awkVBackslash(line)) hit(index + 1, 'awk-v-backslash');
    if (msys && jqPwdFile(line)) hit(index + 1, 'jq-pwd-file');
  });
  if (!SKILL_FILE.test(path)) for (const line of importPathLines(text)) if (!exempt(line - 1)) hit(line, 'import-path');
  return hits.sort((a, b) => a.line - b.line);
}

// statSync follows a symbolic link; a dangling one has no target to stat.
function isDirectory(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

function isFile(path) {
  try { return statSync(path).isFile(); } catch { return false; }
}

// A symbolic link to a file is linted as that file. Any other link is not
// followed, so a link cycle cannot loop, and is reported in `skipped`.
function filesUnder(dir, skipped) {
  if (!existsSync(dir)) return [];
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') files.push(...filesUnder(path, skipped)); }
    else if (entry.isFile()) files.push(path);
    else if (entry.isSymbolicLink()) { if (isFile(path)) files.push(path); else skipped.push(path); }
  }
  return files;
}

export function lintTree(root) {
  root = resolve(root);
  const plugins = join(root, 'plugins');
  const dirs = [join(root, 'scripts')];
  if (existsSync(plugins)) {
    for (const name of readdirSync(plugins)) {
      if (isDirectory(join(plugins, name))) dirs.push(join(plugins, name, 'scripts'), join(plugins, name, 'skills'), join(plugins, name, 'tests'), join(root, 'tests', name));
    }
  }
  const skipped = [];
  const files = dirs.flatMap(dir => filesUnder(dir, skipped))
    .map(path => ({ path, name: relative(root, path).split(sep).join('/') }))
    .filter(({ name }) => !SKILL_FILE.test(name) || name.endsWith('.sh'))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const path of skipped) console.error(`lint-portability: not linted, a symbolic link to no file: ${relative(root, path).split(sep).join('/')}`);
  const out = [];
  for (const { path, name } of files) {
    const text = readFileSync(path, 'utf8');
    if (text.includes('\u0000')) continue;
    for (const { line, rule, message } of lintText(name, text)) out.push(`${name}:${line} ${rule} ${message}`);
  }
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const hits = lintTree(process.argv[2] ?? fileURLToPath(new URL('../', import.meta.url)));
  if (hits.length) { console.log(hits.join('\n')); process.exitCode = 1; }
}
