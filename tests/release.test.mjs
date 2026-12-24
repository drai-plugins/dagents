// scripts/release.mjs on a small repository whose remote is a folder of this disk. GitHub's `gh` is a stand-in that writes
// down what it is told, or refuses. Nothing here reaches a network or a real repository.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test, { after } from 'node:test';

const SCRIPT = fileURLToPath(new URL('../scripts/release.mjs', import.meta.url));
const WINDOWS = process.platform === 'win32';
const base = mkdtempSync(join(tmpdir(), 'release-test-'));
after(() => rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

// `gh release …` is node running the file named release that stands in the repository's folder.
const bin = join(base, 'bin');
mkdirSync(bin);
if (WINDOWS) copyFileSync(process.execPath, join(bin, 'gh.exe'));
else symlinkSync(process.execPath, join(bin, 'gh'));
const GH = `const fs = require('fs'), log = process.env.GH_LOG, args = process.argv.slice(2);
const told = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\\n').filter(Boolean).map(one => JSON.parse(one)) : [];
if (args[0] === 'list') console.log(told.map(one => one[1]).join('\\n'));
else if (process.env.GH_FAILS) { console.error('gh: refused'); process.exit(1); }
else fs.appendFileSync(log, JSON.stringify(args) + '\\n');
`;
writeFileSync(join(base, 'gitconfig'), '[user]\n\tname = Dev\n\temail = dev@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(base, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GH_TOKEN: '', PATH: `${bin}${delimiter}${process.env.PATH}` };

let count = 0;
function world() {
  const dir = join(base, `w${count += 1}`), repo = join(dir, 'repo'), log = join(dir, 'gh.log'), output = join(dir, 'output');
  mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (path, text) => { mkdirSync(dirname(join(repo, path)), { recursive: true }); writeFileSync(join(repo, path), text); };
  /** A commit with one new file, in the plugin unless it says where, and pushed as a merge would be. */
  const commit = (message, path = `plugins/dagents/${count += 1}`) => { write(path, message); git('add', '-A'); git('commit', '-qm', message); git('push', '-q', 'origin', 'HEAD:main'); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '--bare', '../remote.git');
  git('init', '-q');
  git('remote', 'add', 'origin', '../remote.git');
  write('.gitignore', '/release\n');
  write('release', GH);
  write('scripts/release.mjs', readFileSync(SCRIPT, 'utf8'));
  for (const one of ['.claude-plugin', '.codex-plugin']) write(`plugins/dagents/${one}/plugin.json`, '{\n  "name": "dagents",\n  "version": "1.0.0"\n}\n');
  commit('feat: dagents');
  /** One run, as CI's job makes it: on the newest commit unless it names the one that was checked. */
  const release = (more = {}, checked = git('rev-parse', 'HEAD'), args = []) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/release.mjs', 'dagents', '--checked', checked, '--branch', 'stable', ...args], { cwd: repo, env: { ...env, GH_LOG: log, GITHUB_OUTPUT: output, ...more }, encoding: 'utf8', timeout: 60_000 });
    return { status, out: stdout.trim(), said: stderr };
  };
  const remote = () => {
    git('fetch', '-q', '--prune', 'origin');
    const versions = ['.claude-plugin', '.codex-plugin'].map(one => JSON.parse(git('show', `origin/main:plugins/dagents/${one}/plugin.json`)).version);
    return { main: git('log', '-1', '--format=%s', 'origin/main'), isStable: git('rev-parse', 'origin/main') === git('rev-parse', 'origin/stable'), tags: git('ls-remote', '--tags', '--refs', 'origin').split('\n').map(one => one.split('/').pop()), versions };
  };
  /** The pages that gh was told to make. */
  const told = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map(one => JSON.parse(one)) : []);
  const again = () => { git('fetch', '-q', 'origin'); git('reset', '-q', '--hard', 'origin/main'); };
  return { repo, git, write, commit, release, remote, told, again, made: () => (existsSync(output) ? readFileSync(output, 'utf8') : '') };
}

test('release: the first one goes out as the version in the manifest, with words of its own, and stable stands on it', () => {
  const w = world();
  const { status, out, said } = w.release();
  assert.deepEqual([status, out], [0, 'released dagents 1.0.0\npublished dagents 1.0.0'], said);
  assert.deepEqual(w.remote(), { main: 'feat: dagents', isStable: true, tags: ['v1.0.0'], versions: ['1.0.0', '1.0.0'] });
  const [[command, tag, ...args]] = w.told();
  assert.deepEqual([command, tag, args.slice(0, 4)], ['create', 'v1.0.0', ['--verify-tag', '--title', 'dagents 1.0.0', '--notes']]);
  assert.match(args[4], /^The first release of dagents: .*\.$/);
  assert.equal(w.made(), 'made=v1.0.0\n');
});

test('release: what changes no file of the plugin releases nothing, and says nothing was made', () => {
  const w = world();
  w.release();
  w.commit('docs: a page', 'README.md');
  assert.equal(w.release().out, 'no commit since v1.0.0 changes dagents: nothing to release');
  assert.deepEqual([w.remote().isStable, w.remote().tags, w.told().length, w.made()], [false, ['v1.0.0'], 1, 'made=v1.0.0\n']);
});

test("release: the commits' words choose the version, in both manifests", () => {
  const w = world();
  w.release();
  for (const [messages, version] of [
    [['fix(cockpit): a thing'], '1.0.1'],
    [['fix: a thing', 'feat(run): a second thing', 'docs: a third'], '1.1.0'],
    [['feat: a thing', 'fix(run)!: another way'], '2.0.0'],
    [['fix: a thing\n\nBREAKING CHANGE: the file has a new name.'], '3.0.0'],
    [['chore: a feat: that is none'], '3.0.1'],
  ]) {
    for (const message of messages) w.commit(message);
    assert.match(w.release().out, new RegExp(`^released dagents ${version.replaceAll('.', '\\.')}$`, 'm'), messages.join());
    const { main, isStable, tags, versions } = w.remote();
    assert.deepEqual([main, isStable, tags.includes(`v${version}`), versions], [`chore(dagents): release ${version}`, true, true, [version, version]]);
  }
  assert.equal(w.git('log', '-1', '--format=%an <%ae>|%b'), 'Dev <dev@example.com>|');
});

test('release: its page lists what a user notices, in groups and without the prefix, and leaves out tests, chores and CI', () => {
  const w = world();
  w.release();
  for (const message of ['feat(cockpit): show the plan', 'fix: keep a note', 'fix(run): stop once', 'test: a case', 'chore(x): tidy', 'ci: a job', 'style: spaces', 'perf(pane): draw less', 'refactor!: read version 2 alone', 'no type at all']) w.commit(message);
  w.release();
  const notes = w.told().at(-1).at(-1).replace(/ \([0-9a-f]{7,}\)$/gm, ' (<hash>)');
  assert.equal(notes, ['### Added', '', '- Show the plan (<hash>)', '', '### Fixed', '', '- Stop once (<hash>)', '- Keep a note (<hash>)', '', '### Changed', '', '- No type at all (<hash>)', '- **Breaking:** Read version 2 alone (<hash>)', '- Draw less (<hash>)'].join('\n'));
  w.commit('test: one more');
  w.release();
  assert.equal(w.told().at(-1).at(-1), 'Nothing that you would notice.');
});

test('release: a commit that main has moved on from is not released, whether before the release or during it', () => {
  const w = world();
  w.release();
  const older = w.commit('fix: a thing');
  const newer = w.commit('fix: a second thing');
  assert.equal(w.release({}, older).out, `main has moved on from ${older.slice(0, 7)}: the run of its newest commit releases it`);
  // Somebody pushes after this run has looked.
  w.git('push', '-q', 'origin', `${w.git('commit-tree', '-p', newer, '-m', 'fix: a third thing', `${newer}^{tree}`)}:refs/heads/main`);
  const { status, out } = w.release();
  assert.deepEqual([status, out], [0, `main has moved on from ${newer.slice(0, 7)}: the run of its newest commit releases it`]);
  assert.deepEqual([w.remote().main, w.remote().tags, w.remote().versions], ['fix: a third thing', ['v1.0.0'], ['1.0.0', '1.0.0']]);
});

test('release: a page that GitHub refused fails the run after the push went through, and the next run makes it', () => {
  const w = world();
  w.release();
  w.commit('fix: a thing');
  const refused = w.release({ GH_FAILS: '1' });
  assert.notEqual(refused.status, 0);
  assert.deepEqual([w.remote().tags, w.remote().isStable, w.told().length], [['v1.0.0', 'v1.0.1'], true, 1]);
  w.again();
  assert.equal(w.release().out, 'no commit since v1.0.1 changes dagents: nothing to release\npublished dagents 1.0.1');
  assert.match(w.told().at(-1).at(-1), /^### Fixed\n\n- A thing \(/);
});

test('release: a remote that refuses one of the three refs gets none of them', () => {
  const w = world();
  w.release();
  w.commit('fix: a thing');
  const before = w.git('ls-remote', 'origin');
  const hook = join(w.repo, '../remote.git/hooks/update');
  writeFileSync(hook, '#!/bin/sh\ncase "$1" in refs/heads/stable) exit 1;; esac\n', { mode: 0o755 });
  assert.notEqual(w.release().status, 0);
  assert.equal(w.git('ls-remote', 'origin'), before);
});

test('release: --dry-run says what would go out and changes nothing', () => {
  const w = world();
  w.release();
  w.commit('feat: a thing');
  const before = [w.git('ls-remote', 'origin'), w.git('rev-parse', 'HEAD'), w.told().length];
  assert.match(w.release({}, undefined, ['--dry-run']).out, /^would release dagents 1\.1\.0\n### Added\n\n- A thing \([0-9a-f]+\)$/);
  assert.deepEqual([w.git('ls-remote', 'origin'), w.git('rev-parse', 'HEAD'), w.told().length], before);
});
