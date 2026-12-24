// scripts/check.mjs in small repositories of their own, each with one fault: the check names it and ends with 1. Programs of
// these tests stand in for Claude Code and Codex.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';

const SCRIPT = fileURLToPath(new URL('../scripts/check.mjs', import.meta.url));
const WINDOWS = process.platform === 'win32';
const base = mkdtempSync(join(tmpdir(), 'check-test-'));
const temp = join(base, 'temp');
mkdirSync(temp);
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
writeFileSync(join(base, 'gitconfig'), '[user]\n\tname = Dev\n\temail = dev@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', CI: '', CLAUDE: join(base, 'no-claude'), TMPDIR: temp, TEMP: temp, TMP: temp };
// A node test that starts another run of node's tests must not hand on that it is one.
delete env.NODE_TEST_CONTEXT;

const ADDRESS = 'https://github.com/drai-plugins/dagents';
const claude = { name: 'dagents', version: '1.0.0', description: 'Plans.', homepage: ADDRESS, repository: ADDRESS, engines: { 'claude-code': '>=2.1.353' }, types: './types/index.d.ts' };
const codex = { name: 'dagents', version: '1.0.0', description: 'Plans.', skills: './skills/', hooks: {}, mcpServers: './.codex-plugin/mcp.json' };
const setting = { type: 'number', default: 0, min: 0, max: 10, group: 'Cockpit', target: 'dagents', label: 'N', title: 'A number', description: 'It counts.' };
const schema = change => `export default ${JSON.stringify({ n: { ...setting, ...change } })};\n`;
const FILES = {
  'README.md': '# dagents\n\nNeeds Claude Code 2.1.353 or newer: [how](docs/use.md#two-words).\n\n![The pane](docs/pane.png)\n',
  'docs/use.md': '# Use\n\n## Two words\n\n[Back](../README.md)\n',
  'docs/pane.png': '',
  '.github/workflows/check.yml': 'env:\n  CLAUDE_VERSION: 2.1.353\n',
  'plugins/dagents/.claude-plugin/plugin.json': JSON.stringify(claude),
  'plugins/dagents/.codex-plugin/plugin.json': JSON.stringify(codex),
  'plugins/dagents/types/index.d.ts': '',
  'plugins/dagents/skills/one/SKILL.md': '# One\n',
  'plugins/dagents/hooks/hooks.json': '{"modules":["./cockpit/register.tsx"]}',
  'plugins/dagents/hooks/cockpit/register.tsx': '',
  'plugins/dagents/.codex-plugin/mcp.json': '{}',
  'plugins/dagents/config/schema.mjs': schema(),
  // Stands in for scripts/suites.mjs: two quick suites, a slow one, and one of them red where RED names it.
  'scripts/suites.mjs': `const args = process.argv.slice(2), has = one => args.includes(one);
const all = ['tests/one.test.mjs', 'tests/two.test.mjs', 'tests/slow.test.sh part'];
const own = args.filter(one => !one.startsWith('--'));
const mine = has('--quick') ? all.slice(0, 2) : own.length > 0 ? all.filter(one => own.some(name => one.includes(name))) : all;
if (has('--list')) console.log(mine.join('\\n'));
else {
  const bad = mine.filter(one => one === process.env.RED);
  for (const one of mine) console.log(bad.includes(one) ? '---- ' + one + '\\nwhy it broke\\nFAILED ' + one : 'ok ' + one + ', 1 s');
  console.log('suites: ' + mine.length + ' ran' + (bad.length > 0 ? ', 1 failed: ' + bad[0] : ''));
  process.exitCode = bad.length > 0 ? 1 : 0;
}
`,
  'tests/slow.test.sh': '',
  'scripts/lint-portability.mjs': '',
};
let count = 0;
function world(files = {}) {
  const repo = join(base, `w${count += 1}`);
  const write = (path, text) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text); };
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  write('scripts/check.mjs', readFileSync(SCRIPT, 'utf8'));
  write('scripts/test-mod.mjs', "console.error('test-mod: no types here');\nprocess.exitCode = 3;\n");
  for (const [path, text] of Object.entries({ ...FILES, ...files })) if (text !== null) write(path, text);
  git('init', '-q');
  const commit = (message, ...more) => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', message, ...more); return git('rev-parse', 'HEAD'); };
  commit('feat: dagents');
  const check = (args, more = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/check.mjs', ...args], { cwd: repo, env: { ...env, ...more }, encoding: 'utf8', timeout: 60_000 });
    return { status, out: stdout, said: stderr };
  };
  return { repo, write, git, commit, check };
}
const json = (value, change) => JSON.stringify({ ...value, ...change });
/** Has the part find just what `faults` say, in their order. */
function finds(w, args, ...faults) {
  const { status, out } = w.check(args);
  const said = out.split('\n').filter(line => line.startsWith('  '));
  assert.equal(said.length, faults.length, out);
  faults.forEach((one, index) => assert.ok(said[index].includes(one), `${one}\n${out}`));
  assert.equal(status, faults.length === 0 ? 0 : 1, out);
}

test('manifests: names, versions, addresses and the oldest Claude Code agree in both manifests, the pages and CI', () => {
  const [CLAUDE, CODEX] = ['.claude-plugin', '.codex-plugin'].map(dir => `plugins/dagents/${dir}/plugin.json`);
  finds(world(), ['manifests']);
  for (const [files, ...faults] of [
    [{ [CODEX]: json(codex, { version: '1.0.1' }) }, 'not the same version: 1.0.0 | 1.0.1'],
    [{ [CODEX]: json(codex, { name: 'forge' }) }, 'not dagents and forge'],
    [{ [CODEX]: json(codex, { description: 'Builds.' }) }, 'not the same description'],
    [{ [CLAUDE]: json(claude, { homepage: 'https://example.com' }) }, `homepage is https://example.com, not ${ADDRESS}`],
    [{ 'plugins/dagents/.codex-plugin/mcp.json': null }, './.codex-plugin/mcp.json, which is not there'],
    [{ [CODEX]: json(codex, { hooks: undefined }) }, "the Codex manifest's hooks are {}"],
    [{ 'plugins/dagents/hooks/cockpit/register.tsx': null }, './cockpit/register.tsx, which is not there'],
    [{ [CLAUDE]: json(claude, { engines: undefined }) }, 'engines names the oldest Claude Code', 'README.md says 2.1.353 or newer', "CI's CLAUDE_VERSION is 2.1.353"],
    [{ 'docs/use.md': '## Two words\nClaude Code 2.1.346 or\nnewer' }, 'docs/use.md says 2.1.346 or newer, and engines 2.1.353'],
    [{ 'README.md': '# dagents\n' }, 'no page says "2.1.353 or newer"'],
    [{ '.github/workflows/check.yml': 'env:\n  CLAUDE_VERSION: 2.1.357\n' }, "CI's CLAUDE_VERSION is 2.1.357"],
  ]) finds(world(files), ['manifests'], ...faults);
});

test('pages: a link, an anchor or a picture that is not there is named, and a picture without words', () => {
  finds(world(), ['pages']);
  const w = world({
    'README.md': [
      '# dagents', '[a](docs/gone.md) [b](docs/use.md#gone) [c](#dagents) [d](#gone "why") [e](https://example.com/x.md#y) [f](docs/use.md#two-words-1) [g](docs)',
      '![](docs/pane.png) ![The pane](docs/gone.png)',
      '<picture><source srcset="docs/dark.png 2x"><img src="docs/pane.png"></picture> <a href="docs/use.md#own">x</a>',
      '`[h](docs/never.md)` ``[i](`docs/never.md)``', '```md', '# Hidden', '[j](docs/never.md)', '```', '[k](#hidden)', '[l]: docs/lost.md', '[m](../outside.md)',
    ].join('\n'),
    'docs/use.md': '# Use `it`, *now*!\n## Two words\n## Two words\n<a id="own"></a>\n[a](#use-it-now) [b](/README.md) [c](%67one.md)\n',
    'tests/sample.md': '[a](gone.md)\n',
  });
  finds(w, ['pages'], 'README.md: the picture docs/pane.png has no words', 'README.md: the picture docs/pane.png has no words',
    'docs/gone.md is not there', 'docs/use.md has no heading #gone', 'README.md has no heading #gone', 'docs/gone.png is not there', 'README.md has no heading #hidden', '../outside.md is not there', 'docs/lost.md is not there', 'docs/dark.png is not there', 'docs/use.md: %67one.md is not there');
  // A page that Git ignores is nobody's.
  w.write('.gitignore', 'README.md\ndocs/use.md\n');
  w.git('rm', '-q', '--cached', 'README.md', 'docs/use.md');
  finds(w, ['pages']);
});

test('messages: a type and at most 72 characters, but for what Git and GitHub write themselves', () => {
  const w = world();
  const from = w.git('rev-parse', 'HEAD');
  const long = `fix(run): ${'x'.repeat(62)}`;
  w.git('checkout', '-q', '-b', 'side');
  w.commit(`${long} (#1234)`);
  w.commit('feat(cockpit)!: another way');
  w.commit('Revert "fix: a thing"');
  w.git('checkout', '-q', 'main');
  w.commit('docs: a page');
  w.git('merge', '-q', '--no-ff', '-m', 'Merge pull request #12 from someone/side', 'side');
  finds(w, ['messages', '--since', from]);
  assert.match(w.check(['messages', '--since', from]).out, /^messages: ok, 5 commits, since /);
  for (const message of ['a thing', 'Fix: a thing', 'fix a thing', 'fix(run) a thing', 'fixed: a thing']) {
    const before = w.git('rev-parse', 'HEAD');
    const hash = w.commit(message).slice(0, 7);
    finds(w, ['messages', '--since', before], `${hash} "${message}" begins with no type`);
  }
  const before = w.commit('chore: go on');
  w.commit(`${long}y`);
  finds(w, ['messages', '--since', before], 'has a subject of 73 characters, over 72');
});

test('messages: no AI as co-author, author or committer, no session link and no line that an AI wrote it; people are welcome', () => {
  const w = world();
  for (const [body, fault] of [
    ['Co-Authored-By: Claude <noreply@anthropic.com>', 'names an AI as co-author'],
    ['co-authored-by: Claude Opus 5.5 (1M context) <someone@example.com>', 'names an AI as co-author'],
    ['Co-authored-by: Copilot <175728472+Copilot@users.noreply.github.com>', 'names an AI as co-author'],
    ['Co-authored-by: Codex <codex@openai.com>', 'names an AI as co-author'],
    ['Claude-Session: https://example.com/x', 'links a session'],
    ['See https://claude.ai/code/session_01', 'links a session'],
    ['\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)', 'says that an AI wrote it'],
    ['Co-authored-by: Claude Dupont <claude@dupont.example>\nCo-authored-by: Ann <ann@example.com>', null],
    ['Claude Code and Codex read it. The list is generated by the script.', null],
  ]) {
    const before = w.git('rev-parse', 'HEAD');
    w.commit('fix: a thing', '-m', body);
    finds(w, ['messages', '--since', before], ...(fault === null ? [] : [fault]));
  }
  for (const [name, fault] of [['Claude <noreply@anthropic.com>', 'has an AI as author or committer'], ['Claude Dupont <claude@dupont.example>', null]]) {
    const before = w.git('rev-parse', 'HEAD');
    w.commit('fix: a thing', `--author=${name}`);
    finds(w, ['messages', '--since', before], ...(fault === null ? [] : [fault]));
  }
  // An AI that only made the commit, as a rebase by it does.
  const before = w.git('rev-parse', 'HEAD');
  w.git('-c', 'user.name=Claude', '-c', 'user.email=noreply@anthropic.com', 'commit', '-q', '--allow-empty', '-m', 'fix: a thing', '--author=Ann <ann@example.com>');
  finds(w, ['messages', '--since', before], 'has an AI as author or committer');
});

test('messages: every commit is read where none is named before them: none, zeros, one that is gone; and a part of them is refused', () => {
  const w = world();
  w.commit('a first fault');
  const second = w.commit('fix: a thing');
  for (const since of ['', '0'.repeat(40), 'f'.repeat(40), '--all']) {
    const { status, out } = w.check(['messages', `--since=${since}`]);
    assert.deepEqual([status, /"a first fault" begins with no type/.test(out), /3 commits, every one there is/.test(out)], [1, true, true], `${since}: ${out}`);
  }
  finds(w, ['messages', '--since', second]);
  // By itself it goes by the main branch as GitHub has it, and reads all where there is none.
  finds(w, ['messages'], 'a first fault');
  w.git('update-ref', 'refs/remotes/origin/main', second);
  w.commit('a second fault');
  finds(w, ['messages'], 'a second fault');
  const part = join(base, 'part');
  w.git('clone', '-q', '--depth', '1', `file://${WINDOWS ? '/' : ''}${w.repo.replaceAll('\\', '/')}`, part);
  const { status, stdout } = spawnSync(process.execPath, [join(part, 'scripts/check.mjs'), 'messages'], { env, encoding: 'utf8', timeout: 30_000 });
  assert.deepEqual([status, stdout.includes('only a part of the commits')], [1, true], stdout);
});

test('one command: each broken part is named, only what failed is told of a red suite, and what was left out is said', () => {
  const w = world();
  w.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const good = w.check([]);
  assert.equal(good.status, 0, good.out + good.said);
  for (const words of [/^tests: ok, 2 suites/m, /^not checked: validate: Claude Code is not installed$/m, /^not checked: types: no types here$/m, /^not checked: tests: 1 slow suites/m, /^not checked: cockpit: .*--all$/m]) assert.match(good.out, words);
  // A slow suite runs before a commit that changes it, and when it is asked for.
  w.write('tests/slow.test.sh', '# changed\n');
  const changed = w.check([]).out;
  assert.match(changed, /^tests: ok, 3 suites/m);
  assert.doesNotMatch(changed, /slow suites/);
  assert.match(w.check(['tests'], { CLAUDE: 'none' }).out, /^tests: ok, 3 suites/m);
  w.write('README.md', '# dagents\n2.1.353 or newer [a](gone.md)\n');
  w.write('plugins/dagents/.codex-plugin/plugin.json', json(codex, { version: '2.0.0' }));
  w.commit('no type');
  const { status, out } = w.check([], { RED: 'tests/two.test.mjs' });
  assert.equal(status, 1);
  for (const words of [/^manifests: FAILED$/m, /^pages: FAILED$/m, /^messages: FAILED, 1 commits/m, /^tests: FAILED, 3 suites/m, /^ +why it broke$/m, /^Failed: manifests, pages, messages, tests$/m]) assert.match(out, words);
  assert.doesNotMatch(out, /^ +ok /m);
});

test('names: a skill, agent or command that is called and is not there, and a setting that cannot be drawn', () => {
  const calls = text => ({ 'plugins/dagents/reference/a.md': text });
  finds(world(calls('Use dagents:one, dagents:judge and dagents:show; a rung is dagents:impl-<model>-<effort>.\n')), ['names'], 'a.md:1: there is no skill, agent or command dagents:judge', 'dagents:show');
  finds(world({ ...calls('Use dagents:one, dagents:judge and dagents:show.\n'), 'plugins/dagents/agents/judge.md': '', 'plugins/dagents/commands/show.md': '' }), ['names']);
  for (const [change, fault] of [
    [{ default: 3, floor: 5 }, 'default does not fit its type'], [{ default: 11 }, 'default does not fit its type'], [{ default: 2.5 }, 'default does not fit its type'],
    [{ type: 'enum', values: ['a'], default: 'b' }, 'default does not fit its type'], [{ type: 'date' }, 'type is one of'], [{ group: 'Elsewhere' }, 'group is one of'],
    [{ label: 'A label that is far too long' }, 'at most 16 characters'], [{ title: '' }, 'are texts'], [{ target: 'dforge' }, 'target is dagents or claude'], [{ unit: 'parsecs' }, 'unit is one of'],
    [{ zero: 'nil' }, 'zero is one of'], [{ enforcedBy: 'luck' }, 'enforcedBy is'], [{ floor: 50 }, 'floor lies between'], [{ env: 'lower' }, 'env names'], [{ step: 0 }, 'step is above 0'], [{ keepDefault: false }, 'keepDefault is'],
  ]) finds(world({ 'plugins/dagents/config/schema.mjs': schema(change) }), ['names'], fault);
  finds(world({ 'plugins/dagents/config/schema.mjs': schema({ unit: 'k', zero: 'off', floor: 5, step: 1, enforcedBy: 'script', env: 'DAGENTS_N' }) }), ['names']);
});

/** A program that stands in for one of the apps: node with a script of its own. */
function app(name, text) {
  const file = join(base, `${name}.mjs`), program = join(base, WINDOWS ? `${name}.cmd` : name);
  writeFileSync(file, text);
  writeFileSync(program, WINDOWS ? `@"${process.execPath}" "${file}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${file}" "$@"\n`);
  chmodSync(program, 0o755);
  return program;
}

test('validate: what Claude Code finds fails the check, in a home of its own', () => {
  const w = world();
  const says = app('validates', "console.log(process.argv.slice(2).join(' '), process.env.CLAUDE_CONFIG_DIR.startsWith(process.env.HOME));\nprocess.exitCode = Number(process.env.SAYS);\n");
  assert.match(w.check(['validate'], { CLAUDE: says, SAYS: '0' }).out, /^validate: ok/);
  assert.match(w.check(['validate'], { CLAUDE: says, SAYS: '1' }).out, /^validate: FAILED\n  plugin validate plugins\/dagents true$/m);
  assert.deepEqual(readdirSync(temp), []);
});

test('without Claude Code a check that was asked for fails, and only the quick one goes on and says what it left out', () => {
  const w = world();
  for (const args of [['validate'], ['cockpit'], ['--all']]) {
    const { status, out } = w.check(args);
    assert.deepEqual([status, out.includes('Claude Code is not installed')], [1, true], `${args}: ${out}`);
  }
  assert.deepEqual([w.check([]).status, w.check([], { CI: 'true' }).status], [0, 1]);
});

test('installed: both apps have to bring the released version, whole and without a test', () => {
  const w = world();
  const INSTALL = `import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
const [, what, id] = process.argv.slice(2);
if (what !== 'marketplace') for (const file of process.env.BRINGS.split(' ')) {
  const at = join(process.env.HOME, FOLDER, 'plugins/cache/drai-plugins/dagents/1.2.0', file);
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(at, '');
}
`;
  const both = { CLAUDE: app('claude', INSTALL.replace('FOLDER', "'.claude'")), CODEX: app('codex', INSTALL.replace('FOLDER', "'.codex'")) };
  const whole = 'skills/using-dagents/SKILL.md hooks/cockpit/register.tsx .codex-plugin/mcp.json';
  const check = (version, brings) => w.check(['--installed', '--marketplace', w.repo, '--version', version], { ...both, BRINGS: brings });
  assert.match(check('v1.2.0', whole).out, /^installed: ok, dagents 1\.2\.0 in both apps/);
  const older = check('v1.3.0', whole);
  assert.deepEqual([older.status, older.out.match(/installed 1\.2\.0, and 1\.3\.0 was released/g).length], [1, 2]);
  assert.match(check('v1.2.0', `${whole} hooks/cockpit/a.test.tsx`).out, /Codex: hooks\/cockpit\/a\.test\.tsx came, and is a test's/);
  assert.match(check('v1.2.0', 'skills/using-dagents/SKILL.md').out, /Claude Code: hooks\/cockpit\/register\.tsx did not come/);
});

test('shell: a program that Git holds as a plain file is named, for Windows never says so', () => {
  const w = world({ 'plugins/dagents/scripts/go': '#!/usr/bin/env bash\n', 'plugins/dagents/scripts/lib.sh': '# sourced\n' });
  finds(w, ['shell'], 'plugins/dagents/scripts/go: not executable on Linux and macOS');
  w.git('update-index', '--chmod=+x', 'plugins/dagents/scripts/go');
  finds(w, ['shell']);
});

test('called wrongly it checks nothing', () => {
  const w = world();
  for (const args of [['links'], ['--none'], ['--installed', 'pages']]) assert.deepEqual([w.check(args).status, w.check(args).out], [2, ''], args.join(' '));
});

// ---- CI's own file: what only GitHub runs, and so no test above sees ----

const YML = readFileSync(new URL('../.github/workflows/check.yml', import.meta.url), 'utf8');
/** A job's lines, by its name. */
const job = name => new RegExp(`^  ${name}:\\n((?:(?: {4}.*)?\\n)+)`, 'm').exec(YML)?.[1] ?? assert.fail(`no job ${name}`);

test("CI: a release waits for every check but the Mac's, also where the whole Windows run was left out, and only a release is installed", () => {
  assert.match(job('release'), /^    needs: \[plugin, suites, cockpit, windows-quick, windows\]$/m);
  assert.match(job('release'), /^    if: \$\{\{ !cancelled\(\) && !failure\(\) && github\.ref == 'refs\/heads\/main' \}\}$/m);
  assert.match(job('release'), /release\.mjs dagents --checked "\$GITHUB_SHA" --branch stable$/m);
  assert.match(job('installed'), /^    needs: release$/m);
  assert.match(job('installed'), /needs\.release\.outputs\.made != ''/);
  // Write access is the release's alone.
  assert.equal(YML.match(/: write$/gm).length, 1);
  assert.match(YML, /^permissions:\n  contents: read$/m);
});

test('CI: every suite runs on Linux; on Windows the quick ones, and on main the rest once a program has changed', () => {
  const parts = name => /part: \[([\d, ]+)\]/.exec(job(name))[1].split(', ').length;
  for (const name of ['suites', 'windows']) assert.ok(job(name).includes(`--shard \${{ matrix.part }}/${parts(name)}`), name);
  assert.match(job('windows-quick'), /suites\.mjs --quick$/m);
  assert.match(job('windows'), /^    if: github\.ref == 'refs\/heads\/main' && needs\.plugin\.outputs\.programs == 'true'$/m);
  assert.match(job('mac'), /runs-on: macos-15/);
});
