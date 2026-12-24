// Each function lib/ui-ux.sh keeps against its node export, on the fixtures
// ui-proof.test.sh uses: a profile with **UI paths:**, no profile, and file
// names git would quote. The node exports whose shell function went with the
// bash Stop hooks (uiuxFilter, uiuxChanged, uiuxRanSkill) are checked against
// the kept uiux_is_ui, git and fixed expectations.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { resetForTest } from '../../../plugins/dagents/scripts/lib/core/reset.mjs';
import * as ui from '../../../plugins/dagents/scripts/lib/core/ui-ux.mjs';

const PLUGIN = 'dagents';
const lib = fileURLToPath(new URL(`../../../plugins/${PLUGIN}/scripts/lib/ui-ux.sh`, import.meta.url)).replace(/\\/g, '/');
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'ui-ux-parity-'))).replace(/\\/g, '/');
after(() => rmSync(root, { recursive: true, force: true }));
const HOME = `${root}/home`;
mkdirSync(HOME);
process.env.HOME = HOME;
for (const name of ['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_SESSION_ID', 'AR_SESSION', 'CLAUDE_PROJECT_DIR']) delete process.env[name];

const repo = `${root}/repo`;
const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', repo, ...args], { stdio: 'ignore' });
const gitZ = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).split('\0').filter(Boolean);
execFileSync('git', ['init', '-q', repo]);
mkdirSync(`${repo}/src`);
writeFileSync(`${repo}/src/App.tsx`, 'export const App = () => null;\n');
writeFileSync(`${repo}/src/Old.vue`, '<template/>\n');
writeFileSync(`${repo}/README.md`, '# readme\n');
git('add', '.');
git('commit', '-q', '-m', 'base');
appendFileSync(`${repo}/src/App.tsx`, '// v2\n');
rmSync(`${repo}/src/Old.vue`);
writeFileSync(`${repo}/src/b.css`, 'b {}\n');
writeFileSync(`${repo}/src/café.css`, 'a {}\n');
writeFileSync(`${repo}/name with space.vue`, '<template/>\n');
writeFileSync(`${repo}/src/x.test.tsx`, 'x\n');

const DOCS = `${repo}/docs/${PLUGIN}`;
mkdirSync(`${DOCS}/ui-ux`, { recursive: true });
mkdirSync(`${DOCS}/specs`, { recursive: true });
const PROFILE = `${DOCS}/ui-ux/profile.md`;
const PROFILES = {
  none: null,
  paths: '# UI profile\n\n**Platform:** web\n**UI paths:** `src/ui/*` `app/?.ts` `[ab]x/*.c` `[!z]y.go` `*\\(1\\).html` `w [[]x].scss` `*.css`\n',
  classes: '# UI profile\n\n**UI paths:** `*[[:alpha:]].tsx`, `[[:lower:]]*.vue` `src/[![:digit:]]*`\n',
};
function useProfile(kind) {
  rmSync(PROFILE, { force: true });
  if (PROFILES[kind]) writeFileSync(PROFILE, PROFILES[kind]);
  resetForTest();
}

const SPEC = `${DOCS}/specs/s.md`;
writeFileSync(SPEC, [
  '# Spec', '', '## UI/UX contract', '', '**UI/UX depth:** feature — a settings screen', '', '### UI', '',
  '- **UI-1** — Settings layout.', '  Board: default, error.', '- **UI-2** — Tokens only.', '', '### UX', '',
  '- **UX-1** — Escape closes the dialog.', '', '```markdown', '- **UX-9** — an example, not an item', '```', '',
  '### Output promise', '', '| ID | Promise |', '|---|---|', '| OP-1 | Matches the boards. |', '',
  '## Acceptance', '', '- **UX-7** — outside the section', '',
].join('\r\n'));

const SAMPLE = ['a.tsx', 'src/x.test.tsx', 'src/x.spec.vue', 'b.stories.tsx', 'c.acceptance.html', 'res/layout/main.xml',
  'app/src/main/res/values/s.xml', 'layout/a.xml', 'F.Designer.cs', 'F.cs', 'a+b.css', 'p(1).html', 'w [x].scss', 'x.tsx.bak',
  'name with space.vue', 'caf.é.css', 'dot.in.dir/x.qml', 'src/ui/k', 'ab.c', 'bx/q.c', 'zy.go', 'yy.go', 'app/a.ts',
  'app/ab.ts', 'odd$.less', 'q^.sass', 'h|i.html', 'src/7', 'src/k'];

// The sourced bash function's stdout lines and status.
// A newline cannot pass in an argument on win32 (MSYS cuts it): GLOBS goes
// in the environment.
function bash(call, args = [], input, env = {}) {
  const result = spawnSync('bash', ['-c', `. "$1"; shift; ${call} "$@"`, '_', lib, ...args], {
    cwd: repo, input, encoding: 'utf8', env: { ...process.env, HOME, ...env },
  });
  assert.equal(result.error, undefined);
  const out = result.stdout.replace(/\r/g, '').replace(/\n+$/, '');
  return { lines: out === '' ? [] : out.split('\n'), ok: result.status === 0 };
}

test('kept functions', async (t) => {
  for (const kind of Object.keys(PROFILES)) {
    await t.test(`profile ${kind}`, () => {
      useProfile(kind);
      assert.deepEqual([ui.uiuxProfile(repo, { native: true })], bash('uiux_profile', [repo]).lines);
      assert.deepEqual([ui.uiuxProfile(repo)], bash('uiux_profile', [repo]).lines);
      const globs = bash('uiux_globs', [repo]).lines;
      assert.deepEqual(ui.uiuxGlobs(repo, { native: true }), globs);
      for (const label of ['UI paths', 'Platform', 'Missing']) {
        assert.equal(ui.uiuxField(PROFILE, label), bash('uiux_field', [PROFILE, label]).lines.join('\n'));
      }
      const isUi = 'while IFS= read -r p; do if uiux_is_ui "$p" "$GLOBS"; then echo 1; else echo 0; fi; done; :';
      const bashUi = bash(isUi, [], `${SAMPLE.join('\n')}\n`, { GLOBS: globs.join('\n') }).lines.map((v) => v === '1');
      assert.deepEqual(SAMPLE.map((p) => ui.uiuxIsUi(p, globs)), bashUi);
      assert.ok(bashUi.includes(true) && bashUi.includes(false), 'uiux_is_ui matches some and not others');
      assert.deepEqual(ui.uiuxFilter(SAMPLE, globs), SAMPLE.filter((_, i) => bashUi[i]));
      const changed = [...gitZ('diff', '-z', '--no-renames', '--name-only', 'HEAD', '--'), ...gitZ('ls-files', '-z', '-o', '--exclude-standard')];
      const want = changed.filter((f) => bash('uiux_is_ui "$1" "$GLOBS"', [f], undefined, { GLOBS: globs.join('\n') }).ok);
      assert.deepEqual([...ui.uiuxChanged(repo, 'HEAD', { native: true })].sort(), [...new Set(want)].sort());
    });
  }
  useProfile('none');
});

test('filter: 50000 paths in under 10 s', () => {
  useProfile('none');
  const big = Array.from({ length: 50000 }, (_, i) => `src/m${i % 500}/f${i}.${i % 10 ? 'ts' : 'tsx'}`);
  const start = Date.now();
  assert.equal(ui.uiuxFilter(big, ui.uiuxGlobs(repo, { native: true })).length, 5000);
  assert.ok(Date.now() - start < 10000);
});

test('changed throws on a base git cannot read', () => {
  assert.throws(() => ui.uiuxChanged(repo, 'no-such-ref', { native: true }));
});

test('contract parsing', () => {
  const section = bash('uiux_section', [SPEC, 'UI/UX contract']).lines;
  assert.deepEqual(ui.uiuxSection(SPEC, 'UI/UX contract').join('\n').replace(/\n+$/, '').split('\n'), section);
  assert.deepEqual(ui.uiuxIds(ui.uiuxSection(SPEC, 'UI/UX contract')),
    spawnSync('bash', ['-c', '. "$1"; uiux_section "$2" "UI/UX contract" | uiux_ids', '_', lib, SPEC], { encoding: 'utf8' })
      .stdout.replace(/\n+$/, '').split('\n'));
  assert.deepEqual(ui.uiuxContractIds(SPEC), bash('uiux_contract_ids', [SPEC]).lines);
  assert.deepEqual(ui.uiuxContractIds(SPEC), ['UI-1', 'UI-2', 'UX-1', 'OP-1']);
  const items = ['UI-1', 'OP-1', 'UX-5'];
  assert.deepEqual(ui.uiuxItems(SPEC, 'UI/UX contract', items).join('\n').replace(/\n+$/, '').split('\n'),
    bash('uiux_items', [SPEC, 'UI/UX contract', ...items]).lines);
});

test('ran skill', () => {
  const transcript = (name, entries) => {
    const file = `${root}/${name}.jsonl`;
    writeFileSync(file, `${entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('\n')}\n`);
    return file;
  };
  const cases = [
    transcript('skill', [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: `${PLUGIN}:ui-ux` } }] } }]),
    transcript('typed', ['not json', { type: 'user', message: { content: `<command-name>/${PLUGIN}:ui-ux</command-name>` } }]),
    transcript('other', [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Skill', input: { skill: `${PLUGIN}:brainstorming` } }] } },
      { type: 'user', message: { content: [{ type: 'text', text: 'ui-ux please' }] } }]),
    `${root}/missing.jsonl`,
  ];
  assert.deepEqual(cases.map((file) => ui.uiuxRanSkill(file)), [true, true, false, false]);
});
