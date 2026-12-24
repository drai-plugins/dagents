import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { lintText, lintTree } from '../scripts/lint-portability.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const MSYS = 'export MSYS_NO_PATHCONV=1';
const found = (file, lines) => lintText(file, lines.join('\n')).map(({ line, rule }) => ({ line, rule }));
const marked = (file, lines, at) => lines.map((line, index) => index === at ? `${line}  ${file.endsWith('.mjs') ? '//' : '#'} portability: ok — the fixture runs on Linux` : line);

// [rule, file, the file's lines, the 0-based index of the line that hits]
const hitRows = [
  ['git-c-pwd', 'a.sh', ['git -C "$PWD" status'], 0],
  ['git-c-pwd', 'a.sh', ['echo start', '  top=$(git -C "$(pwd)" rev-parse --show-toplevel)'], 1],
  ['git-c-pwd', 'a.sh', ['git -C $PWD log'], 0],
  ['awk-v-backslash', 'a.sh', [String.raw`awk -v re='a\.b' '$0 ~ re' file`], 0],
  ['awk-v-backslash', 'a.sh', [String.raw`awk -F'\t' -v pat="^\\[x\\]" '$0 ~ pat' file`], 0],
  ['import-path', 'a.mjs', ['const mod = await import(modulePath);'], 0],
  ['import-path', 'a.mjs', ["const mod = await import(resolve(root, 'lib/x.mjs'));"], 0],
  ['import-path', 'a.mjs', ['const mod = await import(`${dir}/x.mjs`);'], 0],
  ['import-path', 'a.mjs', ['const a = 1;', 'const mod = await import(', "  path.join(root, 'x.mjs')", ');'], 1],
  ['jq-pwd-file', 'a.sh', [MSYS, 'jq -r .name "$PWD/package.json"'], 1],
  ['jq-pwd-file', 'a.sh', [MSYS, 'jq -r .name "$(pwd)/package.json"'], 1],
  ['jq-pwd-file', 'a.sh', [MSYS, 'name=$(jq -r .name "$TMPDIR/package.json")'], 1],
  ['jq-pwd-file', 'a.sh', [MSYS, "cat x | jq '.a | .b' \"$PWD/p.json\""], 1],
];

test('each rule flags its fixture line, and a reasoned exemption on that line clears it', () => {
  for (const [rule, file, lines, at] of hitRows) {
    assert.deepEqual(found(file, lines), [{ line: at + 1, rule }], `${rule}: ${lines.join(' / ')}`);
    assert.deepEqual(found(file, marked(file, lines, at)), [], `${rule} exempt: ${lines.join(' / ')}`);
  }
});

test('a line that follows the safe form is not flagged', () => {
  const safe = [
    ['a.sh', ['git -C "$(dr_native_path "$PWD")" status']],
    ['a.sh', ['git -C "$REPO" status']],
    ['a.sh', ['awk -v n="$N" \'{ print n }\' file']],
    ['a.sh', ['RE=\'a\\.b\' awk \'$0 ~ ENVIRON["RE"]\' file']],
    ['a.sh', [String.raw`awk -F'\t' '{ print $1 }' file`]],
    ['a.sh', [String.raw`awk -v h="$(printf 'x' | tr -d '\r')" '{ print h }' file`]],
    ['a.sh', [String.raw`awk '/\./ { print }' file`]],
    ['a.mjs', ['const mod = await import(pathToFileURL(file).href);']],
    ['a.mjs', ["const fs = await import('node:fs');"]],
    ['a.mjs', ['const mod = await import("./local.mjs");']],
    ['a.mjs', ['const mod = await import(`./${name}.mjs`);']],
    ['a.mjs', ['const mod = await import(', '  pathToFileURL(path.join(root, "x.mjs")).href', ');']],
    ['a.sh', ['jq -r .name "$PWD/package.json"']],
    ['a.sh', [MSYS, 'jq -r .name < "$PWD/package.json"']],
    ['a.sh', [MSYS, 'jq -n --arg d "$PWD" \'$d\'']],
    ['a.sh', [MSYS, 'cat "$PWD/a.json" | jq -r .name']],
    ['a.sh', [MSYS, 'jq -r .name "$REPO/package.json"']],
  ];
  for (const [file, lines] of safe) assert.deepEqual(found(file, lines), [], lines.join(' / '));
});

test('an exemption needs its reason and covers only its own line', () => {
  assert.deepEqual(found('a.sh', ['git -C "$PWD" status  # portability: ok']), [{ line: 1, rule: 'git-c-pwd' }]);
  assert.deepEqual(found('a.sh', ['git -C "$PWD" status  # portability: ok —']), [{ line: 1, rule: 'git-c-pwd' }]);
  assert.deepEqual(found('a.sh', ['# portability: ok — reason', 'git -C "$PWD" status']), [{ line: 2, rule: 'git-c-pwd' }]);
  assert.deepEqual(lintText('a.sh', 'echo ok\r\ngit -C "$PWD" status\r\n').map(({ line }) => line), [2]);
  assert.deepEqual(lintText('a.sh', 'git -C "$PWD" status  # portability: ok — reason\r\n'), []);
});

test('a git -C hit names the native-path helper of its own plugin', () => {
  const advice = file => lintText(file, 'git -C "$PWD" status\n')[0].message;
  for (const plugin of ['dagents', 'dforge', 'dr-status']) {
    for (const dir of ['scripts', 'tests']) {
      const message = advice(`plugins/${plugin}/${dir}/x.sh`);
      assert.ok(message.includes(`plugins/${plugin}/scripts/lib/native-path.sh`), message);
    }
  }
  assert.ok(advice('scripts/x.sh').includes('plugins/dagents/scripts/lib/native-path.sh'));
});

function fixtureTree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'lint-portability-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test('the tree scan reads plugin scripts and tests and the repository scripts only', () => {
  const dir = fixtureTree({
    'plugins/p/scripts/x.sh': 'git -C "$PWD" status\n',
    'plugins/p/tests/y.test.sh': 'git -C "$PWD" status  # portability: ok — fixture\nawk -v a=\'\\.\' x\n',
    'scripts/z.mjs': 'await import(file);\n',
    'tests/v.test.mjs': 'await import(file);\n',
    'plugins/p/skills/s.sh': 'git -C "$PWD" status\n',
  });
  try {
    assert.deepEqual(lintTree(dir).map(line => line.split(' ').slice(0, 2).join(' ')).sort(), [
      'plugins/p/scripts/x.sh:1 git-c-pwd',
      'plugins/p/tests/y.test.sh:2 awk-v-backslash',
      'scripts/z.mjs:1 import-path',
    ]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const SHEBANG = '#!/usr/bin/env bash';
const BASH4 = ['mapfile -t a <<<"$x"', 'readarray -t a < list', 'echo "$BASHPID"', 'echo "${v,,}"', 'echo "${v^^}"', 'declare -A seen',
  'local -A seen', 'typeset -A seen', 'declare -gA seen', 'declare -g -A seen', 'declare -r -A seen', 'echo "${BASHPID}"', 'echo "${v,}"',
  'echo "${v^}"', 'echo "${a[0],,}"'];

test('bash 4 construct in a shipped script', () => {
  for (const construct of BASH4) {
    for (const [file, lines] of [
      ['plugins/x/scripts/s', [SHEBANG, construct]],
      ['plugins/x/scripts/lib/s.sh', ['set -u', construct]],
      ['plugins/x/skills/y/z.sh', [SHEBANG, `  ${construct}`]],
    ]) {
      assert.deepEqual(found(file, lines), [{ line: 2, rule: 'bash4-construct' }], `${file}: ${construct}`);
      assert.deepEqual(found(file, marked(file, lines, 1)), [], `${file} exempt: ${construct}`);
    }
  }
  const dir = fixtureTree({
    'plugins/x/scripts/s': `${SHEBANG}\nmapfile -t a <<<"$x"\n`,
    'plugins/x/skills/y/z.sh': `${SHEBANG}\ndeclare -A seen\n`,
  });
  try {
    const lint = spawnSync(process.execPath, ['scripts/lint-portability.mjs', dir], { cwd: root, encoding: 'utf8', timeout: 20000 });
    assert.ifError(lint.error);
    assert.equal(lint.status, 1);
    assert.match(lint.stdout, /^plugins\/x\/scripts\/s:2 bash4-construct \S/m);
    assert.match(lint.stdout, /^plugins\/x\/skills\/y\/z\.sh:2 bash4-construct \S/m);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('bash 4 construct in a comment or a test', () => {
  for (const construct of BASH4) {
    for (const [file, lines] of [
      ['plugins/x/scripts/s', [SHEBANG, `# ${construct}`]],
      ['plugins/x/scripts/lib/s.sh', ['set -u', `    # ${construct}`]],
      ['plugins/x/skills/y/z.sh', [SHEBANG, `#${construct}`]],
      ['plugins/x/tests/t.test.sh', [SHEBANG, construct]],
      ['tests/x/t.test.sh', [SHEBANG, construct]],
      ['scripts/s.sh', [SHEBANG, construct]],
      ['plugins/x/scripts/s.mjs', ['#!/usr/bin/env node', `const s = '${construct}';`]],
      ['plugins/x/skills/y/z.md', [construct]],
    ]) assert.deepEqual(found(file, lines), [], `${file}: ${construct}`);
  }
});

test('bash 3.2 forms near the bash 4 constructs pass', () => {
  for (const line of ['local -a list', 'declare -r name=x', 'echo "${v:-a,b}"', 'echo "${a[@]}"', 'echo "${#v}"'])
    assert.deepEqual(found('plugins/x/scripts/s', [SHEBANG, line]), [], line);
});

test('GNU-only sed and grep forms are reported', () => {
  const rows = [
    [String.raw`sed 's/a[ \t]b//'`, 'sed-grep-escape'],
    [String.raw`grep -E 'x\s'`, 'sed-grep-escape'],
    ["sed 's/a/b/; t; s/c/d/'", 'sed-label'],
    ["sed -e 's/a/b/;b;s/c/d/'", 'sed-label'],
    ["sed -n '/x/{s/a/b/;t}'", 'sed-label'],
    ["sed ':top;s/aa/a/;t top'", 'sed-label'],
    ['timeout 5 cmd', 'bare-timeout'],
    ['command -v timeout >/dev/null 2>&1', 'bare-timeout'],
    [String.raw`x=$(a | sed -E 's/[ \t]//')`, 'sed-grep-escape'],
    [String.raw`echo x | sed 's/a\tb//'`, 'sed-grep-escape'],
    [String.raw`sed "s/a\tb/c/" f`, 'sed-grep-escape'],
    [String.raw`y=$(grep -E 'x\s' f)`, 'sed-grep-escape'],
    [`echo "$(cat f | sed 's/a/b/; t; s/c/d/')"`, 'sed-label'],
    ['a && timeout 5 cmd', 'bare-timeout'],
  ];
  for (const [line, rule] of rows) assert.deepEqual(found('plugins/dagents/scripts/x', [SHEBANG, line]), [{ line: 2, rule }], line);
});

test('byte and tab idioms outside sed and grep are not reported', () => {
  const lines = [
    String.raw`tr -d '\r'`,
    String.raw`awk -F'\t' '{print $1}'`,
    String.raw`IFS=$'\t' read -r a b`,
    String.raw`printf 'a\tb\n'`,
    String.raw`jq -r '.a | "\\(.b)\t\\(.c)"'`,
    '"$DFORGE_TIMEOUT" 5 cmd',
    'local floor timeout request',
    '[ "$reason" = timeout ] || exit 1',
    'sed "s/^/config${tab}/"',
    String.raw`sed 's/a\\tb//'`,
    String.raw`sed "s/a\\\\tb//"`,
  ];
  for (const line of lines) assert.deepEqual(found('plugins/dagents/scripts/x', [SHEBANG, line]), [], line);
  assert.deepEqual(found('plugins/dagents/scripts/lib/timeout.sh', [SHEBANG, 'timeout 5 cmd']), []);
});

test('the repository has no portability hit', () => {
  assert.deepEqual(lintTree(root), []);
});

test('the command prints a hit as file:line rule message and exits 1', () => {
  const dir = fixtureTree({ 'plugins/p/scripts/x.sh': 'git -C "$PWD" status\n' });
  try {
    const lint = spawnSync(process.execPath, ['scripts/lint-portability.mjs', dir], { cwd: root, encoding: 'utf8', timeout: 20000 });
    assert.ifError(lint.error);
    assert.equal(lint.status, 1);
    assert.match(lint.stdout, /^plugins\/p\/scripts\/x\.sh:1 git-c-pwd \S/m);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const clean = fixtureTree({ 'plugins/p/scripts/x.sh': 'git -C "$PWD" status  # portability: ok — fixture\n' });
  try {
    const lint = spawnSync(process.execPath, ['scripts/lint-portability.mjs', clean], { cwd: root, encoding: 'utf8', timeout: 20000 });
    assert.ifError(lint.error);
    assert.equal(lint.status, 0);
    assert.equal(lint.stdout, '');
  } finally { rmSync(clean, { recursive: true, force: true }); }
});
