import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

// Library functions no shell source calls, named here so that a new one shows.
const UNCALLED = ['ar_beat_file', 'depth_name', 'fl_settled_json'].map((name) => `dagents:${name}`);

function walk(dir, keep, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, keep, out);
    else if (keep(path)) out.push(path);
  }
  return out;
}

// The line without its comment: from an unquoted # that starts a word.
export function uncommented(line) {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\' && quote === '"') i++;
      else if (c === quote) quote = '';
    } else if (c === '\\') i++;
    else if (c === "'" || c === '"') quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

// The command lines of a skill: a fenced bash block, or a backticked
// `bash <plugin-root>/scripts/...` call.
function skillLines(text) {
  const lines = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced && /^\s*```(bash|sh)\b/.test(line);
      continue;
    }
    if (fenced) lines.push(line);
    else for (const m of line.matchAll(/`(bash [^`]*scripts\/[^`]*)`/g)) lines.push(m[1]);
  }
  return lines;
}

function definedIn(text) {
  const names = [];
  for (const line of text.split('\n')) {
    const m = /^\s*function\s+([A-Za-z_][\w-]*)\b|^\s*([A-Za-z_][\w-]*)\s*\(\)\s*\{?/.exec(line);
    if (m) names.push(m[1] || m[2]);
  }
  return names;
}

// sources(root) — every shell source a plugin calls a lib function from, as
// { file, lines } with comments dropped.
export function sources(root) {
  const out = [];
  for (const plugin of existsSync(join(root, 'plugins')) ? readdirSync(join(root, 'plugins')).sort() : []) {
    const base = join(root, 'plugins', plugin);
    for (const file of walk(join(base, 'scripts'), (p) => !/\.(mjs|js|md)$/.test(p))) {
      out.push({ plugin, file, lines: readFileSync(file, 'utf8').split('\n').map(uncommented) });
    }
    const hooks = join(base, 'hooks', 'hooks.json');
    if (existsSync(hooks)) out.push({ plugin, file: hooks, lines: readFileSync(hooks, 'utf8').split('\n') });
    for (const file of walk(join(base, 'skills'), (p) => p.endsWith('.md'))) {
      out.push({ plugin, file, lines: skillLines(readFileSync(file, 'utf8')).map(uncommented) });
    }
  }
  return out;
}

const word = (name) => new RegExp(`(?<![\\w-])${name.replace(/[-]/g, '\\-')}(?![\\w-])`);

// The line numbers of LINES inside a body DEFINES opens: from the definition
// to the first closing brace at its indent, or that one line when the body
// closes on it.
function bodyLines(lines, defines) {
  const inside = new Set();
  lines.forEach((line, i) => {
    if (!defines.test(line)) return;
    inside.add(i);
    if (/\}\s*$/.test(line)) return;
    const close = new RegExp(`^${/^\s*/.exec(line)[0]}\\}`);
    for (let j = i + 1; j < lines.length; j++) {
      inside.add(j);
      if (close.test(lines[j])) break;
    }
  });
  return inside;
}

// uncalled(root) — the lib functions no shell source names outside their own
// body, as plugin:name: a function that only calls itself has no caller.
export function uncalled(root) {
  const all = sources(root);
  const result = [];
  for (const { plugin, file } of all.filter((s) => /[\\/]scripts[\\/]lib[\\/][^\\/]+\.sh$/.test(s.file))) {
    for (const name of new Set(definedIn(readFileSync(file, 'utf8')))) {
      const re = word(name);
      const escaped = name.replace(/[-]/g, '\\-');
      const defines = new RegExp(`^\\s*(?:function\\s+${escaped}(?![\\w-])|${escaped}\\s*\\(\\))`);
      const called = all.some((s) => {
        if (s.plugin !== plugin) return false;
        const own = bodyLines(s.lines, defines);
        return s.lines.some((line, i) => re.test(line) && !own.has(i));
      });
      if (!called) result.push(`${plugin}:${name}`);
    }
  }
  return [...new Set(result)].sort();
}

// The lib/*.sh path a source or . line names, resolved in its plugin.
function sourcedLibs(root) {
  const missing = [];
  const files = [
    ...walk(join(root, 'plugins'), (p) => /[\\/]scripts[\\/]/.test(p) && !/\.(mjs|js|md|json)$/.test(p)),
    ...walk(join(root, 'tests'), (p) => /\.(sh|bash)$/.test(p) || !/\.[A-Za-z0-9]+$/.test(p)),
  ];
  for (const file of files) {
    const rel = relative(root, file).split(/[\\/]/);
    const home = rel[0] === 'plugins' || rel[0] === 'tests' ? rel[1] : '';
    readFileSync(file, 'utf8').split('\n').map(uncommented).forEach((line, i) => {
      for (const m of line.matchAll(/(?:^|[\s;&|(])(?:\.|source)\s+["']?([^"'\s;)]*\blib\/([\w.-]+\.sh))/g)) {
        const named = /plugins\/([\w-]+)\/scripts\/lib\//.exec(m[1]);
        const plugin = named ? named[1] : home;
        const path = join(root, 'plugins', plugin, 'scripts', 'lib', m[2]);
        if (!existsSync(path)) missing.push(`${relative(root, file)}:${i + 1}: ${m[1]}`);
      }
    });
  }
  return missing;
}

test('every lib function has a caller and every call resolves', () => {
  assert.deepEqual(uncalled(ROOT).filter((name) => !UNCALLED.includes(name)), []);
  assert.deepEqual(sourcedLibs(ROOT), []);
});

test('a name in a comment, a Node module or its own body is not a caller', () => {
  const root = mkdtempSync(join(tmpdir(), 'lib-callers-'));
  try {
    const put = (path, text) => {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    };
    put('plugins/p/scripts/lib/a.sh', 'dr_lonely() {\n  :\n}\ndr_used() {\n  :\n}\n'
      + 'dr_self() {\n  if [ "$1" ]; then\n    dr_self\n  fi\n}\ndr_short() { [ "$1" ] && dr_short; }\n'
      + 'dr_walk() {\n  dr_walk "$1"\n}\n');
    put('plugins/p/scripts/x.mjs', '// dr_lonely\n');
    put('plugins/p/scripts/tool', '#!/usr/bin/env bash\n. lib/a.sh # dr_lonely\ndr_used\ndr_walk x\n');
    assert.deepEqual(uncalled(root), ['p:dr_lonely', 'p:dr_self', 'p:dr_short']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
