import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as P from '../../../plugins/dagents/scripts/lib/core/plan.mjs';
import * as R from '../../../plugins/dagents/scripts/lib/core/register.mjs';
import { canonical, caseEnv, FIXED_NOW, HOSTS, REPO_ROOT, shellCall, twins, VERSION, wrapperSleeper } from './core-harness.mjs';

const win32 = process.platform === 'win32';
const slash = (p) => (win32 ? p.replace(/\\/g, '/') : p);
const SCRIPTS = slash(fileURLToPath(new URL('../../../plugins/dagents/scripts/', import.meta.url)));
const LAUNCH = slash(fileURLToPath(new URL('./fixtures/node-launch.sh', import.meta.url)));
const MODULE = new URL('../../../plugins/dagents/scripts/lib/core/register.mjs', import.meta.url).href;

// Every function Task 2's inventory lists for lib/plan.sh, lib/register.sh
// and lib/roots.sh; register_plan_rows and _register_plan_rows come with
// roadmap.mjs.
const FUNCTIONS = `plan_tasks plan_lettered ledger_done ledger_plan ledger_blocked plan_header_line plan_header
plan_task_text plan_lines plan_part_text plan_eval_lines plan_scores _plan_ctx plan_locate plan_ledger_any
plan_item_citations plan_worktree_kind plan_checkout _plan_ledger_names plan_ledger ledger_left_inline
plan_apply_amendments plan_amendments_file plan_amendments_ready plan_require_same_project plan_final_review_state
_plan_touches_code register_field register_scan register_cells register_rows register_open register_covers
register_files register_for_spec _dagents_path _dagents_long dagents_stores_init dagents_docs_root dagents_ledger_dir
dagents_workspace dagents_handoff_file _dagents_handoff_key _dagents_handoff_listed dagents_handoff_key_check
dagents_handoff_files dagents_ledger_files dagents_name_key dagents_name_spellings dagents_resolve _dagents_name_of
dagents_name`.split(/\s+/);

const PLAN = `# Three Plan

**Goal:** g
**Spec:** \`docs/dagents/specs/s.md\`
**Host:** codex

\`\`\`text
### Task 9: fenced, not a task
**Goal:** fenced
\`\`\`

### Task A1: lettered

### Task 1: First

**Items:** five#1, docs/dagents/registers/five.md#2, 3 and 4
**Items:** none here
**Evaluation:** files 1 - spec 2 - coupling 2 - risk 2 = 7

### Task 2. Second
text two
**Evaluation:** files 1 - spec 1 - coupling 1 - risk 1 = 4
#### Part A: first half
**Evaluation:** files 1 — spec 2 — coupling 2 — risk 3 = 8
\`\`\`
#### Part B: fenced
\`\`\`
#### Part B: second half
**Evaluation:** files 1 -- spec 1 -- coupling 1 -- risk 02 = 05
### Task 003 - Third
**Evaluation:** not scored
\`\`\`\`md
\`\`\`
### Task 4: inside a four-backtick fence
\`\`\`
\`\`\`\`
end
`;
const LEDGER = `# SDD ledger — plan: docs/dagents/plans/2026-01-01-three.md
Task 1: implementer inline (assigned; base abc)
Task 1: complete (commits a..b, unreviewed) — done
Task 2: BLOCKED — ruling seat — x
Task 3: BLOCKED — x
Task 3: complete (commits b..c)
Task 2: waiting — a question
Task 3: minor (deferred): y
Task 10: complete (commits c..d)
Task 2: Ruling: z
Task 4: escalated inline -> subagent — x
Task 5: escalated inline -> subagent
Task 5: implementer inline (assigned; base x)
Task 1: Ruling: amendment A1 — r
Ruling: amendment A2 — r; Ruling: amendment A7 — r
`;
const amendment = (id, target, old, neu) => `## ${id} — ${target}\nReason: r\n### Old\n\`\`\`\`text\n${old}\n\`\`\`\`\n### New\n\`\`\`\`text\n${neu}\n\`\`\`\`\n\n`;
const REGISTER = `# Register

**Covers:** \`docs/dagents/specs/s.md\`, docs/forge/specs/t.md ,
**Source:** items

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | one | \`docs/dagents/plans/2026-01-01-three.md\` | a | open | - |
| 2 | two \\| pipe | - | b | done | n |
| 3 | three | - | c | deferred | why |
| 4 | four | - | d | bogus | - |
| 5 | five | - | e | verify | check |
| x | not numeric | - | f | open | - |
| 6 | short row |
\`\`\`text
| 7 | fenced | - | g | open | - |
\`\`\`
`;
const EMPTY_REGISTER = '# Empty\n\n**Covers:** -\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n';

let tmp;
let wrapper;
const F = {};
const write = (file, text) => {
  fs.mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
  fs.writeFileSync(file, text);
  fs.utimesSync(file, FIXED_NOW, FIXED_NOW);
};
// The environment's identity outranks -c user.*, so both it and the dates are set here: a recorded commit id holds wherever the suite runs.
const GIT_COMMIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com',
  GIT_AUTHOR_DATE: `@${FIXED_NOW} +0000`, GIT_COMMITTER_DATE: `@${FIXED_NOW} +0000` };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main', ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_COMMIT } }).trim();
const commit = (cwd, file, text, message) => {
  write(`${cwd}/${file}`, text);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', message);
  return git(cwd, 'rev-parse', 'HEAD');
};

before(() => {
  wrapper = wrapperSleeper();
  if (wrapper) process.env.DAGENTS_WRAPPER_PID = wrapper.pid;
  tmp = slash(fs.realpathSync(fs.mkdtempSync(`${os.tmpdir()}/plan-register-`)));
  const repo = (F.repo = `${tmp}/repo`);
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  write(`${repo}/docs/dagents/plans/2026-01-01-three.md`, PLAN);
  write(`${repo}/docs/dagents/plans/2026-01-01-crlf.md`, PLAN.replace(/\n/g, '\r\n'));
  write(`${repo}/docs/dagents/plans/2026-01-01-alone.md`, '# Alone\n\n**Spec:** docs/forge/specs/s.md\n\n### Task 1: Only\n');
  write(`${repo}/docs/dagents/registers/five.md`, REGISTER);
  write(`${repo}/docs/dagents/registers/empty.md`, EMPTY_REGISTER);
  git(repo, 'add', '.');
  F.c1 = commit(repo, 'code.txt', '1\n', 'c1');
  F.c2 = commit(repo, 'docs/dagents/notes.md', 'n\n', 'c2');
  git(repo, 'checkout', '-q', '-b', 'side');
  F.s1 = commit(repo, 'side.txt', 's\n', 's1');
  git(repo, 'checkout', '-q', 'main');
  F.c3 = commit(repo, 'docs/dagents/more.md', 'm\n', 'c3');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  F.c4 = commit(repo, 'code2.txt', '2\n', 'c4');
  F.c5 = commit(repo, 'docs/dagents/last.md', 'l\n', 'c5');
  write(`${repo}/.dagents/sdd/2026-01-01-three/progress.md`, LEDGER);
  write(`${repo}/.dagents/sdd/2026-01-01-three/amendments.md`,
    amendment('A1', 'Header', '**Goal:** g', '**Goal:** amended') + amendment('A2', 'Task 2', 'text two', 'text two amended\nmore'));
  write(`${repo}/.dagents/handoff/adhoc-0123abcd.md`, 'h\n');
  F.wt = `${tmp}/wt`;
  git(repo, 'worktree', 'add', '-q', F.wt, '-b', 'wt');
  write(`${F.wt}/.dagents/sdd/2026-01-01-alone/progress.md`, '# SDD ledger — plan: docs/dagents/plans/2026-01-01-alone.md\n');
  write(`${F.wt}/.dagents/sdd/worktree.json`, '{"kind":"borrowed","madeFor":"2026-01-01-crlf"}\n');
  for (const name of ['2026-01-01-alone.md', 'latest.md', 'bad name.md']) write(`${F.wt}/.dagents/handoff/${name}`, 'h\n');
  write(`${tmp}/badrec/.dagents/sdd/worktree.json`, '{');
  write(`${tmp}/outside/note.md`, 'x\n');
  // A Windows runner without the symlink privilege takes a junction or none.
  try {
    fs.symlinkSync(repo, `${tmp}/link`, 'junction');
    F.link = `${tmp}/link`;
  } catch {
    F.link = null;
  }
  F.three = `${repo}/docs/dagents/plans/2026-01-01-three.md`;
  F.crlf = `${repo}/docs/dagents/plans/2026-01-01-crlf.md`;
  F.alone = `${repo}/docs/dagents/plans/2026-01-01-alone.md`;
  F.five = `${repo}/docs/dagents/registers/five.md`;
  write((F.fiveCrlf = `${tmp}/reg/five-crlf.md`), REGISTER.replace(/\n/g, '\r\n'));
  F.empty = `${repo}/docs/dagents/registers/empty.md`;
  F.amend = `${repo}/.dagents/sdd/2026-01-01-three/amendments.md`;
  write((F.incomplete = `${tmp}/amend/incomplete.md`), '## A1 — Task 1\n### Old\n````text\n### Task 1: First\n````\n');
  write((F.stray = `${tmp}/amend/stray.md`), amendment('A3', 'Task 2', 'not in the plan', 'x'));
  write((F.twice = `${tmp}/amend/twice.md`), amendment('A4', 'Header', '', 'x'));
  write((F.amendCrlf = `${tmp}/amend/crlf.md`), fs.readFileSync(F.amend, 'utf8').replace(/\n/g, '\r\n'));
  const short = (sha) => sha.slice(0, 7);
  F.ledgers = {
    none: 'Task 1: complete\n',
    nocommits: 'Final review: clean\n',
    head: `Final review: clean (commits ${short(F.c1)}..${short(F.c5)})\n`,
    bogus: 'Final review: clean (commits aaaaaaa..deadbee)\nFinal review: clean (commits a..b\n',
    stale: `Final review: clean (commits ${short(F.c1)}..${short(F.c2)}, 1 parked)\n`,
    docs: `Final review: clean (commits ${short(F.c1)}..${short(F.c4)})\r\n`,
    merged: `Final review: clean (commits ${short(F.c1)}..${short(F.s1)})\n`,
  };
  for (const [name, text] of Object.entries(F.ledgers)) write(`${tmp}/ledgers/${name}.md`, text);
  F.home = `${tmp}/home`;
  fs.mkdirSync(F.home);
});

after(() => {
  if (wrapper) {
    wrapper.stop();
    delete process.env.DAGENTS_WRAPPER_PID;
  }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

// _plan_ctx of a plan argument that reads as an option: dirname refuses it, so
// the shell's $(dirname …) is empty. dirname's diagnostic is the platform's own
// wording (GNU, BSD or uutils), which node does not reproduce.
const PLAN_CTX_OPTION = [
  'e=$(mktemp); out=$(_plan_ctx --latest 2>"$e"); rc=$?; printf \'%s\\n\' "$out"',
  `sed -e '/^dirname: /d' -e "/^Try 'dirname --help'/d" -e '/^usage: dirname /d' -e "/^error: unexpected argument '.*' found\\$/,/^For more information, try '--help'\\.\\$/d" "$e" >&2`,
  'rm -f "$e"; (exit $rc)',
].join('; ');
const shapes = {
  lines: (v) => ({ stdout: v.map((l) => `${l}\n`).join(''), status: 0 }),
  line: (v) => ({ stdout: v === null ? '' : `${v}\n`, status: 0 }),
  found: (v) => ({ stdout: v === null ? '' : `${v}\n`, status: v === null ? 1 : 0 }),
  pair: (v) => ({ stdout: v ? `${v.join('\t')}\n` : '', status: v ? 0 : 1 }),
  pairs: (v) => ({ stdout: v.map((p) => `${p.join('\t')}\n`).join(''), status: 0 }),
  bool: (v) => ({ stdout: '', status: v ? 0 : 1 }),
  check: (v) => ({ stdout: '', status: v ? 0 : 2 }),
  status2: (v) => ({ stdout: v === null ? '' : `${v}\n`, status: v === null ? 2 : 0 }),
  text: (v) => ({ stdout: v, status: 0 }),
  task: (v) => ({ stdout: (v ?? []).map((l) => `${l}\n`).join(''), status: v === null ? 3 : 0 }),
  none: () => ({ stdout: '', status: 0 }),
};

// The module's answer as the shell would print it: stdout, status, stderr.
function nodeCall(fn, shape) {
  let stderr = '';
  const write = process.stderr.write;
  process.stderr.write = (chunk) => {
    stderr += chunk;
    return true;
  };
  try {
    return { ...shapes[shape](fn()), stderr };
  } catch (error) {
    if (!(error instanceof P.ExitError)) throw error;
    return { stdout: '', status: error.status, stderr: `${stderr}${error.message}\n` };
  } finally {
    process.stderr.write = write;
  }
}

const T = twins(import.meta.url, [`${SCRIPTS}lib/register.sh`]);

// Run in CWD with HOME: the shell through core-harness, the module in process.
function compare(cwd, home, label, script, fn, shape) {
  const env = caseEnv({ HOME: home, PWD: cwd, DAGENTS_NOW: String(FIXED_NOW), TZ: 'UTC', ...(wrapper && { DAGENTS_WRAPPER_PID: wrapper.pid }) });
  const shell = T.shell ? shellCall('register', 'eval', [script], { cwd, env }) : undefined;
  const saved = { cwd: process.cwd(), env: { ...process.env } };
  const reset = (to) => {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, to);
  };
  process.chdir(cwd);
  reset(env);
  let node;
  try {
    node = nodeCall(fn, shape);
  } finally {
    process.chdir(saved.cwd);
    reset(saved.env);
  }
  const ctx = { tmp, home, pids: wrapper ? [wrapper.pid] : [], host: HOSTS, version: VERSION, root: REPO_ROOT };
  T.check({ id: canonical(`${label}: ${script} in ${cwd} (HOME ${home})`, ctx), fn: label, node: canonical(node, ctx), shell: shell && canonical(shell, ctx) });
}

const roots = (s) => [s.top, s.docsRoot, s.ledgerRoot, s.handoffDir];
const ROOTS_SHELL = 'printf "%s\\n" "$_DAGENTS_TOP" "$_DAGENTS_DOCS_ROOT" "$_DAGENTS_LEDGER_ROOT" "$_DAGENTS_HANDOFF_DIR"';

// [shell function, script, module call, shape]; the script runs in a bash
// that sourced lib/register.sh (and so lib/plan.sh and lib/roots.sh).
function rootCases(where) {
  const rel = 'docs/dagents/plans/2026-01-01-three.md';
  return [
    ['dagents_stores_init', `dagents_stores_init ${q(where)}; ${ROOTS_SHELL}`, () => roots(P.dagentsStoresInit(where)), 'lines'],
    ['dagents_stores_init', `dagents_stores_init; ${ROOTS_SHELL}`, () => roots(P.dagentsStoresInit()), 'lines'],
    ['dagents_docs_root', `dagents_docs_root ${q(where)}`, () => P.dagentsDocsRoot(where), 'line'],
    ['dagents_workspace', `dagents_workspace slug ${q(where)}`, () => P.dagentsWorkspace('slug', where), 'line'],
    ['dagents_workspace', 'dagents_workspace slug', () => P.dagentsWorkspace('slug'), 'line'],
    ['dagents_ledger_dir', `dagents_ledger_dir slug ${q(where)}`, () => P.dagentsLedgerDir('slug', where), 'line'],
    ['dagents_handoff_file', `dagents_handoff_file key-1 ${q(where)}`, () => P.dagentsHandoffFile('key-1', where), 'status2'],
    ['dagents_handoff_files', `dagents_handoff_files ${q(where)}`, () => P.dagentsHandoffFiles(where), 'lines'],
    ['dagents_ledger_files', `dagents_ledger_files ${q(where)}`, () => P.dagentsLedgerFiles(where), 'pairs'],
    ['dagents_resolve', `dagents_resolve docs/forge/plans/x.md ${q(where)}`, () => P.dagentsResolve('docs/forge/plans/x.md', where), 'line'],
    ['dagents_resolve', `dagents_resolve ./other/rel.md ${q(where)}`, () => P.dagentsResolve('./other/rel.md', where), 'line'],
    ['dagents_name', `dagents_name ${q(F.three)} ${q(where)}`, () => P.dagentsName(F.three, where), 'line'],
    ['dagents_name', `dagents_name ${rel}`, () => P.dagentsName(rel), 'line'],
    ['dagents_name', 'dagents_name dagents/plans/2026-01-01-three.md', () => P.dagentsName('dagents/plans/2026-01-01-three.md'), 'line'],
    ...(F.link ? [['dagents_name', `dagents_name ${q(`${F.link}/${rel}`)} ${q(F.repo)}`, () => P.dagentsName(`${F.link}/${rel}`, F.repo), 'line']] : []),
    ['dagents_name', `dagents_name ${q(`${tmp}/outside/note.md`)}`, () => P.dagentsName(`${tmp}/outside/note.md`), 'line'],
    ['dagents_name', `dagents_name ${q(`${tmp}/nowhere/x.md`)}`, () => P.dagentsName(`${tmp}/nowhere/x.md`), 'line'],
    ['_dagents_name_of', `dagents_stores_init ${q(where)}; _dagents_name_of ${q(`${F.repo}/docs/dagents/x.md`)}`, () => (P.dagentsStoresInit(where), P.dagentsNameOf(`${F.repo}/docs/dagents/x.md`)), 'found'],
    ['_dagents_name_of', `dagents_stores_init ${q(where)}; _dagents_name_of ${q(`${F.wt}/code.txt`)}`, () => (P.dagentsStoresInit(where), P.dagentsNameOf(`${F.wt}/code.txt`)), 'found'],
    ['plan_locate', `plan_locate ${rel}`, () => P.planLocate(rel), 'line'],
    ['plan_locate', 'plan_locate docs/forge/plans/2026-01-01-three.md', () => P.planLocate('docs/forge/plans/2026-01-01-three.md'), 'line'],
    ['plan_ledger', `plan_ledger ${q(F.three)}`, () => P.planLedger(F.three), 'line'],
    ['plan_ledger', `plan_ledger ${q(`${F.wt}/docs/dagents/plans/2026-01-01-alone.md`)}`, () => P.planLedger(`${F.wt}/docs/dagents/plans/2026-01-01-alone.md`), 'line'],
    ['_plan_ctx', `_plan_ctx ${q(`${tmp}/outside/note.md`)}`, () => P.planCtx(`${tmp}/outside/note.md`), 'line'],
    ['_plan_ctx', PLAN_CTX_OPTION, () => P.planCtx('--latest'), 'line'],
    ['plan_require_same_project', `plan_require_same_project ${q(F.three)}`, () => P.planRequireSameProject(F.three, '_'), 'none'],
    ['plan_require_same_project', `plan_require_same_project ${q(`${F.wt}/x.md`)}`, () => P.planRequireSameProject(`${F.wt}/x.md`, '_'), 'none'],
    ['plan_require_same_project', `plan_require_same_project ${q(`${tmp}/outside/note.md`)}`, () => P.planRequireSameProject(`${tmp}/outside/note.md`, '_'), 'none'],
  ];
}

function repoCases() {
  const { repo, wt, three, crlf, alone, five, empty } = F;
  const cases = [
    ['_dagents_path', '_dagents_path /a/b', () => P.dagentsPath('/a/b'), 'line'],
    ['_dagents_long', `_dagents_long ${q(`${repo}/missing/x`)}`, () => P.dagentsLong(`${repo}/missing/x`), 'line'],
    ['dagents_name_key', 'dagents_name_key ./docs/superpowers/plans/x.md', () => P.dagentsNameKey('./docs/superpowers/plans/x.md'), 'line'],
    ['dagents_name_key', 'dagents_name_key docs/forge/', () => P.dagentsNameKey('docs/forge/'), 'line'],
    ['dagents_name_key', 'dagents_name_key /', () => P.dagentsNameKey('/'), 'line'],
    ['dagents_name_key', 'dagents_name_key src/x', () => P.dagentsNameKey('src/x'), 'line'],
    ['dagents_name_key', 'dagents_name_key docs/dforge/', () => P.dagentsNameKey('docs/dforge/'), 'line'],
    ['dagents_name_key', 'dagents_name_key docs/dforge/plans/x.md', () => P.dagentsNameKey('docs/dforge/plans/x.md'), 'line'],
    ['dagents_name_spellings', 'dagents_name_spellings docs/dforge', () => P.dagentsNameSpellings('docs/dforge'), 'lines'],
    ['dagents_resolve', 'dagents_resolve docs/dforge/specs/s.md', () => P.dagentsResolve('docs/dforge/specs/s.md'), 'line'],
    ['dagents_resolve', 'dagents_resolve docs/dforge', () => P.dagentsResolve('docs/dforge'), 'line'],
    ['dagents_name_spellings', 'dagents_name_spellings docs/forge/specs/s.md', () => P.dagentsNameSpellings('docs/forge/specs/s.md'), 'lines'],
    ['dagents_name_spellings', 'dagents_name_spellings docs/superpowers', () => P.dagentsNameSpellings('docs/superpowers'), 'lines'],
    ['dagents_name_spellings', 'dagents_name_spellings README.md', () => P.dagentsNameSpellings('README.md'), 'lines'],
    ['dagents_resolve', 'dagents_resolve docs/superpowers', () => P.dagentsResolve('docs/superpowers'), 'line'],
    ['dagents_resolve', 'dagents_resolve /abs/x', () => P.dagentsResolve('/abs/x'), 'line'],
    ['dagents_resolve', 'dagents_resolve C:/x', () => P.dagentsResolve('C:/x'), 'line'],
    ['dagents_handoff_file', 'dagents_handoff_file latest', () => P.dagentsHandoffFile('latest'), 'status2'],
    ['dagents_handoff_file', `dagents_handoff_file 'a b'`, () => P.dagentsHandoffFile('a b'), 'status2'],
  ];
  for (const key of ['2026-01-01-three', 'latest', 'a/b', 'x.y_z-1', '']) {
    cases.push(['_dagents_handoff_key', `_dagents_handoff_key ${q(key)}`, () => P.dagentsHandoffKey(key), 'bool']);
  }
  for (const file of [`${wt}/.dagents/handoff/2026-01-01-alone.md`, `${wt}/.dagents/handoff/latest.md`, `${wt}/.dagents/handoff/bad name.md`, `${wt}/.dagents/handoff/gone.md`]) {
    cases.push(['_dagents_handoff_listed', `_dagents_handoff_listed ${q(file)}`, () => P.dagentsHandoffListed(file), 'bool']);
  }
  for (const [kind, key] of [['plan', 'p'], ['plan', 'adhoc-1'], ['draft', 'latest'], ['adhoc', 'adhoc-0123abcd'], ['adhoc', 'adhoc-0123ABCD'], ['adhoc', 'adhoc-legacy-x.y'], ['other', 'x']]) {
    cases.push(['dagents_handoff_key_check', `dagents_handoff_key_check ${kind} ${q(key)}`, () => P.dagentsHandoffKeyCheck(kind, key), 'check']);
  }
  for (const file of [three, crlf, alone]) {
    cases.push(
      ['plan_tasks', `plan_tasks ${q(file)}`, () => P.planTasks(file), 'lines'],
      ['plan_lettered', `plan_lettered ${q(file)}`, () => P.planLettered(file), 'lines'],
      ['plan_header', `plan_header ${q(file)}`, () => P.planHeader(file), 'lines'],
      ['plan_header_line', `plan_header_line ${q(file)} Spec`, () => P.planHeaderLine(file, 'Spec'), 'line'],
      ['plan_header_line', `plan_header_line ${q(file)} Items`, () => P.planHeaderLine(file, 'Items'), 'line'],
      ['plan_item_citations', `plan_item_citations ${q(file)}`, () => P.planItemCitations(file), 'lines'],
      ['plan_amendments_file', `plan_amendments_file ${q(file)}`, () => P.planAmendmentsFile(file), 'line'],
      ['plan_ledger', `plan_ledger ${q(file)}`, () => P.planLedger(file), 'line'],
      ['plan_ledger_any', `plan_ledger_any ${q(repo)} ${q(file)}`, () => P.planLedgerAny(repo, file), 'pair'],
      ['plan_checkout', `plan_checkout ${q(repo)} ${q(file)}`, () => P.planCheckout(repo, file), 'line'],
      ['_plan_ctx', `_plan_ctx ${q(file)}`, () => P.planCtx(file), 'line'],
      ['plan_amendments_ready', `plan_amendments_ready ${q(file)}`, () => P.planAmendmentsReady(file, '_'), 'none'],
      ['plan_scores', `plan_scores ${q(file)}`, () => P.planScores(file), 'lines'],
      ['plan_apply_amendments', `plan_apply_amendments ${q(file)} ${q(F.amend)}`, () => P.planApplyAmendments(file, F.amend), 'text'],
      ['plan_apply_amendments', `plan_apply_amendments ${q(file)} ''`, () => P.planApplyAmendments(file, ''), 'text'],
    );
  }
  for (const n of ['1', '2', '003', '4', '9']) {
    cases.push(['plan_task_text', `plan_task_text ${q(three)} ${n}`, () => P.planTaskText(three, n), 'task']);
  }
  const task2 = P.planTaskText(three, '2').map((l) => `${l}\n`).join('');
  for (const text of [task2, '**Evaluation:** a\n```\n**Evaluation:** fenced\n```\n#### Part A: x\n']) {
    cases.push(
      ['plan_lines', `plan_lines Evaluation <<<${q(text)}`, () => P.planLines('Evaluation', `${text}\n`), 'lines'],
      ['plan_eval_lines', `plan_eval_lines <<<${q(text)}`, () => P.planEvalLines(`${text}\n`), 'lines'],
      ['plan_part_text', `plan_part_text A <<<${q(text)}`, () => P.planPartText('A', `${text}\n`), 'lines'],
      ['plan_part_text', `plan_part_text B <<<${q(text)}`, () => P.planPartText('B', `${text}\n`), 'lines'],
    );
  }
  for (const amend of [F.incomplete, F.stray, F.twice, F.amendCrlf, `${tmp}/amend/missing.md`]) {
    cases.push(['plan_apply_amendments', `plan_apply_amendments ${q(three)} ${q(amend)}`, () => P.planApplyAmendments(three, amend), 'text']);
  }
  for (const ledger of [`${repo}/.dagents/sdd/2026-01-01-three/progress.md`, `${wt}/.dagents/sdd/2026-01-01-alone/progress.md`, five]) {
    cases.push(
      ['ledger_done', `ledger_done ${q(ledger)}`, () => P.ledgerDone(ledger), 'lines'],
      ['ledger_plan', `ledger_plan ${q(ledger)}`, () => P.ledgerPlan(ledger), 'line'],
      ['ledger_blocked', `ledger_blocked ${q(ledger)}`, () => P.ledgerBlocked(ledger), 'lines'],
      ['ledger_left_inline', `ledger_left_inline ${q(ledger)}`, () => P.ledgerLeftInline(ledger), 'line'],
    );
  }
  for (const [ledger, checkout] of [[`${wt}/.dagents/sdd/2026-01-01-alone/progress.md`, wt], [`${repo}/.dagents/sdd/2026-01-01-three/progress.md`, repo], [five, repo]]) {
    for (const key of ['docs/dagents/plans/2026-01-01-alone.md', 'docs/dagents/plans/2026-01-01-three.md']) {
      cases.push(['_plan_ledger_names', `dagents_stores_init ${q(repo)}; _plan_ledger_names ${q(ledger)} ${q(checkout)} ${q(key)}`,
        () => (P.dagentsStoresInit(repo), P.planLedgerNames(ledger, checkout, key)), 'bool']);
    }
  }
  for (const [top, primary] of [[wt, repo], [repo, repo], [`${repo}/.worktrees/x`, repo], [`${repo}/worktrees/y`, repo], [`${tmp}/badrec`, repo]]) {
    cases.push(['plan_worktree_kind', `plan_worktree_kind ${q(top)} ${q(primary)}`, () => P.planWorktreeKind(top, primary), 'status2']);
  }
  cases.push(
    ['_plan_touches_code', `_plan_touches_code ${q(repo)} ${q('docs/dagents/a.md\ncode.txt')}`, () => P.planTouchesCode(repo, 'docs/dagents/a.md\ncode.txt'), 'bool'],
    ['_plan_touches_code', `_plan_touches_code ${q(repo)} ${q('docs/dagents/a.md\n\ndocs/dagents/b/c.md')}`, () => P.planTouchesCode(repo, 'docs/dagents/a.md\n\ndocs/dagents/b/c.md'), 'bool'],
  );
  for (const name of Object.keys(F.ledgers)) {
    const ledger = `${tmp}/ledgers/${name}.md`;
    cases.push(['plan_final_review_state', `plan_final_review_state ${q(ledger)}`, () => P.planFinalReviewState(ledger), 'line']);
  }
  cases.push(['plan_final_review_state', `plan_final_review_state ${q(`${tmp}/ledgers/stale.md`)} ${q(`${tmp}/outside`)}`, () => P.planFinalReviewState(`${tmp}/ledgers/stale.md`, `${tmp}/outside`), 'line']);
  for (const file of [five, F.fiveCrlf, empty, F.three]) {
    cases.push(
      ['register_field', `register_field ${q(file)} Covers`, () => R.registerField(file, 'Covers'), 'line'],
      ['register_field', `register_field ${q(file)} Goal`, () => R.registerField(file, 'Goal'), 'line'],
      ['register_scan', `register_scan ${q(file)}`, () => R.registerScan(file), 'lines'],
      ['register_rows', `register_rows ${q(file)}`, () => R.registerRows(file), 'lines'],
      ['register_open', `register_open ${q(file)}`, () => R.registerOpen(file), 'lines'],
      ['register_covers', `register_covers ${q(file)}`, () => R.registerCovers(file), 'lines'],
      ['register_cells', `register_rows ${q(file)} | register_cells`, () => R.registerCells(shapes.lines(R.registerRows(file)).stdout), 'text'],
    );
  }
  cases.push(
    ['register_files', `register_files ${q(repo)}`, () => R.registerFiles(repo), 'lines'],
    ['register_files', `register_files ${q(`${tmp}/outside`)}`, () => R.registerFiles(`${tmp}/outside`), 'lines'],
    ['register_for_spec', `register_for_spec ${q(repo)} docs/superpowers/specs/s.md`, () => R.registerForSpec(repo, 'docs/superpowers/specs/s.md'), 'lines'],
    ['register_for_spec', `register_for_spec ${q(repo)} docs/dagents/specs/none.md docs/dagents/specs/t.md`, () => R.registerForSpec(repo, 'docs/dagents/specs/none.md', 'docs/dagents/specs/t.md'), 'lines'],
    ['register_for_spec', `register_for_spec ${q(repo)}`, () => R.registerForSpec(repo), 'lines'],
  );
  return cases;
}

test('diff: plan, ledger and register reads match lib/plan.sh and lib/register.sh', () => {
  for (const [label, script, fn, shape] of repoCases()) compare(F.repo, F.home, label, script, fn, shape);
});

test('diff: roots match lib/roots.sh from each checkout and outside any', () => {
  for (const [cwd, where] of [[F.repo, F.repo], [F.wt, F.wt], [`${F.repo}/docs`, `${F.repo}/docs`], [`${tmp}/outside`, `${tmp}/outside`], [F.repo, F.wt]]) {
    for (const [label, script, fn, shape] of rootCases(where)) compare(cwd, F.home, label, script, fn, shape);
  }
});

test('diff: every listed function has a case', () => {
  const covered = new Set([...repoCases(), ...rootCases(F.repo)].map(([label]) => label));
  assert.deepEqual(FUNCTIONS.filter((name) => !covered.has(name)), []);
});

test('register-write: concurrent register set and registerSet lose no update', async () => {
  const file = `${F.repo}/docs/dagents/registers/race.md`;
  const rows = Array.from({ length: 40 }, (_, i) => `| ${i + 1} | item ${i + 1} | - | a | open | - |\n`).join('');
  write(file, `# Race\n\n**Covers:** -\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n${rows}`);
  const go = `${tmp}/race.go`;
  const writer = `${tmp}/race-writer.mjs`;
  write(writer, `import fs from 'node:fs';
import { registerSet } from ${JSON.stringify(MODULE)};
const [file, go] = process.argv.slice(2);
const tick = new Int32Array(new SharedArrayBuffer(4));
while (!fs.existsSync(go)) Atomics.wait(tick, 0, 0, 10);
for (let id = 21; id <= 40; id++) { registerSet(file, String(id), 'done'); Atomics.wait(tick, 0, 0, 60); }
`);
  const env = { ...process.env, HOME: F.home };
  delete env.NODE_TEST_CONTEXT;
  const run = (command, args, extra = {}) => new Promise((resolve) => {
    const child = spawn(command, args, { cwd: F.repo, env: { ...env, ...extra }, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('close', (status) => resolve({ status, stderr }));
  });
  const shell = run('bash', ['-c', 'while [ ! -e "$1" ]; do sleep 0.01; done; for ((i = 1; i <= 20; i++)); do bash "$2" set "$3" "$i" done || exit 1; done', '_', go, `${SCRIPTS}register`, file]);
  const node = run('bash', [LAUNCH, writer, file, go]);
  fs.writeFileSync(go, '');
  const results = await Promise.all([shell, node]);
  assert.deepEqual(results, [{ status: 0, stderr: '' }, { status: 0, stderr: '' }]);
  const states = R.registerRows(file).map((row) => row.split('\t')[4]);
  assert.deepEqual(states, Array(40).fill('done'));

  // A shell writer paused while it holds the lock: registerSet waits for it,
  // so neither the row the shell writes on release nor Node's is lost.
  const pause = `${tmp}/race-pause`;
  const paused = run('bash', [`${SCRIPTS}register`, 'set', file, '1', 'doing'], { DAGENTS_PAUSE_AT: 'lock-held', DAGENTS_PAUSE_DIR: pause });
  const reached = `${pause}/lock-held.reached`;
  for (let i = 0; i < 600 && !fs.existsSync(reached); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(reached), 'the shell writer reached lock-held');
  const held = fs.readFileSync(file, 'utf8');
  const waiting = run('bash', [LAUNCH, '--input-type=module', '-e', `import { registerSet } from ${JSON.stringify(MODULE)}; registerSet(process.argv[1], '2', 'doing');`, file]);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(fs.readFileSync(file, 'utf8'), held, 'registerSet wrote while the shell held the lock');
  fs.writeFileSync(`${pause}/lock-held.go`, '');
  assert.deepEqual(await Promise.all([paused, waiting]), [{ status: 0, stderr: '' }, { status: 0, stderr: '' }]);
  assert.deepEqual(R.registerRows(file).slice(0, 2).map((row) => row.split('\t')[4]), ['doing', 'doing']);
});

// ledger_blocked's shell checks (plan-lib.test.sh),
// on Node: the shell function went with the shell body of next-step.
const LEDGER_BLOCKED = [
  ['ledger_blocked: a terminal BLOCKED', 'Task 2: BLOCKED — ruling seat — what to do\n', '2 '],
  ['ledger_blocked: a BLOCKED a later complete superseded', 'Task 6: BLOCKED — ruling seat — quota\nTask 6: implementer inline (assigned; base abc1234)\nTask 6: complete (def5678, unreviewed) — done: x\n', ''],
  ['ledger_blocked: a BLOCKED a later assignment superseded', 'Task 4: BLOCKED — ruling seat — what\nTask 4: implementer inline (assigned; base abc1234)\n', ''],
  ['ledger_blocked: non-terminal lines do not clear it', 'Task 3: BLOCKED — ruling seat — what\nTask 3: minor (deferred): a wart\nTask 3: parked — f — Ruling: why\nTask 3: Ruling: a call — why — cost\nRuling: a bare ruling — why — cost\nTask 3: waiting — which way?\n', '3 '],
  ...['—', '–', '-'].map((dash) => [`ledger_blocked: a waiting line with '${dash}' does not clear it`, `Task 3: BLOCKED — ruling seat — what\nTask 3: waiting ${dash} which way?\n`, '3 ']),
  ['ledger_blocked: unique and numerically sorted', 'Task 10: BLOCKED — a\nTask 2: BLOCKED — b\nTask 10: BLOCKED — c\n', '2 10 '],
  ['ledger_blocked: CRLF', 'Task 6: BLOCKED — ruling seat — quota\r\nTask 6: implementer inline (assigned; base abc1234)\r\nTask 6: complete (def5678, unreviewed) — done: x\r\n', ''],
  ['ledger_blocked: nothing blocked', 'Task 3: fix round 1/5 (x)\n', ''],
  ...['—', '–', '-'].map((dash) => [`ledger_blocked steps over a waiting line with '${dash}'`, `Task 2: BLOCKED — needs a ruling\nTask 2: waiting ${dash} which colour?\n`, '2 ']),
  ['ledger_blocked: a later task line that is not a waiting line clears the block', 'Task 2: BLOCKED — needs a ruling\nTask 2: implementer inline (assigned; base abc1234)\n', ''],
];
for (const [name, body, want] of LEDGER_BLOCKED) {
  test(name, () => {
    const file = `${fs.mkdtempSync(`${os.tmpdir()}/ledger-blocked-`)}/progress.md`;
    fs.writeFileSync(file, `# SDD ledger — plan: x${body.includes('\r') ? '\r' : ''}\n${body}`);
    assert.equal(P.ledgerBlocked(file).map((n) => `${n} `).join(''), want);
  });
}

// ledger_left_inline's shell checks (plan-lib.test.sh), on Node.
const LEFT_INLINE = [
  ['ledger_left_inline: the escalated task', 'Task 1: implementer inline (assigned; base a)\nTask 2: escalated inline -> subagent — still failing\n', '2'],
  ['ledger_left_inline: a later inline assignment returns', 'Task 1: implementer inline (assigned; base a)\nTask 2: escalated inline -> subagent — still failing\nTask 3: implementer inline (assigned; base b)\n', ''],
  ['ledger_left_inline: a quoted marker is not a switch', 'Task 1: implementer inline (assigned; base a)\nTask 2: escalated inline -> subagent — still failing\nTask 3: implementer inline (assigned; base b)\nTask 3: minor (deferred): the grammar says Task 4: escalated inline -> subagent — x\n', ''],
  ['ledger_left_inline: a bare CRLF marker counts', 'Task 1: implementer inline (assigned; base a)\nTask 2: escalated inline -> subagent — still failing\nTask 3: implementer inline (assigned; base b)\nTask 3: minor (deferred): the grammar says Task 4: escalated inline -> subagent — x\nTask 5: escalated inline -> subagent\r\n', '5'],
  ['an old escalation line still parses', 'Task 1: escalated inline -> subagent — fix cap\n', '1'],
  ['ledger_left_inline returns the task number for the old escalation line', 'Task 1: implementer inline (assigned; base abc1234)\nTask 3: escalated inline -> subagent — three fix rounds at or above the assigned tier\n', '3'],
  ['ledger_left_inline returns the task number for an owner-request switch', 'Task 1: implementer inline (assigned; base abc1234)\nTask 1: complete (unreviewed)\nTask 2: escalated inline -> subagent — owner request\n', '2'],
];
for (const [name, body, want] of LEFT_INLINE) {
  test(name, () => {
    const file = `${fs.mkdtempSync(`${os.tmpdir()}/left-inline-`)}/progress.md`;
    fs.writeFileSync(file, `# SDD ledger — plan: docs/demo.md\n${body}`);
    assert.equal(P.ledgerLeftInline(file) ?? '', want);
  });
}
