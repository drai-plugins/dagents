// next-step must name exactly one next action for every plan state. The
// registers part: item registers, register routing and the roadmap, each in a
// repository of its own.
import path from 'node:path';
import { HERE, PROOT, check, git, grepC, has, lacks, lines, mkdir, ns, rm, script, setup, sh, skip, teardown, trim, write } from './next-step-parts.mjs';

const { TMP } = setup();
// $(cd DIR && next-step ARGS 2>&1): both streams, as one.
const both = async (dir, args) => {
  const r = await ns(dir, args);
  return trim(r.stdout + r.stderr);
};
const reg = (...args) => script('register', args);
const repo = (dir) => {
  git('init', '-q', '-b', 'main', dir);
  mkdir(`${dir}/docs/dagents/plans`, `${dir}/docs/dagents/specs`, `${dir}/docs/dagents/registers`);
  write(`${dir}/.gitignore`, '.dagents/\n');
};
const commitAll = (dir) => {
  git('-C', dir, 'add', '-A');
  git('-C', dir, 'commit', '-qm', 'init');
};

// --- item registers outrank the Program line ---
// The frozen `next:` is copied when the plan is written, so a sub-project split
// decided later never reaches it. A register with an open row must stop the
// "every sub-project is done" answer.
const RREPO = `${TMP}/registers`;
repo(RREPO);
write(`${RREPO}/docs/dagents/specs/prog-design.md`, '');
write(`${RREPO}/docs/dagents/plans/c1.md`, `# C1

**Goal:** One
**Spec:** docs/superpowers/specs/prog-design.md
**Execution:** inline — \`claude --model sonnet --effort high\` — small
**Program:** \`docs/superpowers/specs/prog-design.md\` — sub-project 3 of 4 — last

### Task 1: One
`);
commitAll(RREPO);

const PROG = `${RREPO}/docs/dagents/registers/prog.md`;
write(PROG, `# Programme — item register

**Source:** owner list 2026-09-18
**Covers:** docs/superpowers/specs/prog-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Status bar | - | - | done | - |
| 4 | Settings tabs | C2 Settings | Radius follows the axis | planned | - |
| 6 | Editor preview | C2 Settings | - | planned | - |
| 16 | Stale note | C2 Settings | - | planned | - |
| 17 | Unused UI font | C2 Settings | - | planned | - |
`);

let OUT = await both(RREPO, ['--complete', 'docs/superpowers/plans/c1.md']);
has("next-step: a register with open rows refuses 'Nothing'", OUT, 'Register rows still open (4) in `docs/dagents/registers/prog.md`');
has('next-step: names the first rows', OUT, '#4 Settings tabs');
has('next-step: caps the list at three', OUT, '+1 more');
has('next-step: routes to the assignment', OUT, '`C2 Settings`: write its spec in a fresh session.');
lacks('next-step: must not claim the program is done', OUT, 'Nothing — every sub-project');

// An unassigned row routes to brainstorming instead.
reg('set', PROG, '4', 'open', '--assigned', '-');
reg('set', PROG, '6', 'done');
reg('set', PROG, '16', 'done');
reg('set', PROG, '17', 'done');
OUT = await both(RREPO, ['--complete', 'docs/superpowers/plans/c1.md']);
has('next-step: an unassigned row routes to brainstorming', OUT, 'Rule on the open rows with dagents:brainstorming.');
has('next-step: one row still reports', OUT, 'Register rows still open (1) in');

// Every row resolved: the Program line answers again, exactly as before.
reg('set', PROG, '4', 'done');
OUT = await both(RREPO, ['--complete', 'docs/superpowers/plans/c1.md']);
has('next-step: a fully resolved register restores the old answer', OUT, 'Nothing — every sub-project');

// No register at all: unchanged behaviour, which is what keeps every existing
// plan in this repository working.
rm(PROG);
OUT = await both(RREPO, ['--complete', 'docs/superpowers/plans/c1.md']);
has('next-step: no register means no change', OUT, 'Nothing — every sub-project');

// --- register routing: the Assigned cell decides the next step ---
// A row still assigned to the plan that just finished, or to one completed.md
// records, must not route back to it; an assigned plan is executed, not
// re-specified; verify rows and other repositories' rows are not work here.
const GREPO = `${TMP}/routing`;
repo(GREPO);
write(`${GREPO}/docs/dagents/specs/lane-design.md`, '');
write(`${GREPO}/docs/dagents/specs/rev-design.md`, '');
for (const p of ['inc1', 'inc2', 'inc3']) {
  const effort = p === 'inc3' ? 'medium' : 'high';
  write(`${GREPO}/docs/dagents/plans/${p}.md`, `# ${p}

**Goal:** ${p}
**Spec:** docs/superpowers/specs/lane-design.md
**Execution:** inline — \`claude --model sonnet --effort ${effort}\` — small

### Task 1: One
`);
}
const COMPLETED = `${GREPO}/docs/dagents/plans/completed.md`;
write(COMPLETED, '# Completed plans\n\n- 2026-01-01 `docs/superpowers/plans/inc1.md` — merged into `main` at abc1234\n');
const GREG = `${GREPO}/docs/dagents/registers/lane.md`;
write(GREG, `# Lane — item register

**Source:** owner list 2026-01-01
**Covers:** docs/superpowers/specs/lane-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Search and UI | docs/superpowers/plans/inc2.md | - | doing | - |
| 2 | Verbatim bodies | docs/superpowers/plans/inc1.md | - | verify | awaiting deploy |
| 3 | Sync client | other-repo: docs/superpowers/plans/sync.md | - | planned | - |
| 4 | Loose end | - | - | open | - |
| 5 | Revisions | docs/superpowers/plans/inc3.md | - | planned | - |
| 6 | Leftover | docs/superpowers/plans/inc1.md | - | open | - |
`);
commitAll(GREPO);

OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: still reports every unresolved row', OUT, 'Register rows still open (6)');
has('routing: an assigned plan is executed', OUT, 'Continue `docs/superpowers/plans/inc3.md` with dagents:executing-plans.');
has("routing: launches the assigned plan's Execution pair", OUT, 'claude --model sonnet --effort medium');
lacks('routing: never asks for a spec of a plan', OUT, 'write its spec');
has('routing: names rows left on finished plans', OUT, 'Still assigned to a finished plan: #1, #6');

// Either docs prefix names the same plan: a completed.md entry and
// an Assigned cell spelled docs/dagents/ match the docs/superpowers/ plan.
write(COMPLETED, '# Completed plans\n\n- 2026-01-01 `docs/dagents/plans/inc1.md` — merged into `main` at abc1234\n');
reg('set', GREG, '1', 'doing', '--assigned', 'docs/dagents/plans/inc2.md');
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: either prefix names a finished plan', OUT, 'Still assigned to a finished plan: #1, #6');
write(COMPLETED, '# Completed plans\n\n- 2026-01-01 `docs/superpowers/plans/inc1.md` — merged into `main` at abc1234\n');
reg('set', GREG, '1', 'doing', '--assigned', 'docs/superpowers/plans/inc2.md');

// The reverse direction: Assigned cells spelled docs/forge/ match the plan
// being completed and a completed.md entry spelled docs/superpowers/.
reg('set', GREG, '1', 'doing', '--assigned', 'docs/forge/plans/inc2.md');
reg('set', GREG, '6', 'open', '--assigned', 'docs/forge/plans/inc1.md');
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: docs/forge cells name docs/superpowers plans', OUT, 'Still assigned to a finished plan: #1, #6');
reg('set', GREG, '1', 'doing', '--assigned', 'docs/superpowers/plans/inc2.md');
reg('set', GREG, '6', 'open', '--assigned', 'docs/superpowers/plans/inc1.md');

// An absolute Assigned cell is named from the roots: one naming the plan being
// completed and one naming a finished plan are both stale.
reg('set', GREG, '1', 'doing', '--assigned', `${GREPO}/docs/dagents/plans/inc2.md`);
reg('set', GREG, '6', 'open', '--assigned', `${GREPO}/docs/dagents/plans/inc1.md`);
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: absolute Assigned cells name finished plans', OUT, 'Still assigned to a finished plan: #1, #6');
reg('set', GREG, '1', 'doing', '--assigned', 'docs/superpowers/plans/inc2.md');
reg('set', GREG, '6', 'open', '--assigned', 'docs/superpowers/plans/inc1.md');

// From a linked worktree, an Assigned cell naming the primary checkout's copy
// of a finished plan is stale too. The worktree holds the committed register
// and completed.md (row 1 on inc2, row 6 on inc1, inc1 recorded).
const GWT = `${TMP}/routing-wt`;
git('-C', GREPO, 'worktree', 'add', '-q', '-b', 'routing-side', GWT);
reg('set', `${GWT}/docs/dagents/registers/lane.md`, '6', 'open', '--assigned', `${GREPO}/docs/dagents/plans/inc1.md`);
OUT = await both(GWT, ['--complete', 'docs/superpowers/plans/inc2.md']);
has("routing: a worktree names the primary checkout's absolute plan path", OUT, 'Still assigned to a finished plan: #1, #6');
git('-C', GREPO, 'worktree', 'remove', '--force', GWT);
git('-C', GREPO, 'branch', '-q', '-D', 'routing-side');

// The deepest root wins, as in the JavaScript mapping: a cell naming a copy in a
// worktree nested inside the primary checkout is that worktree's plan, not a
// file of the primary named .nested-wt/docs/….
const NWT = `${GREPO}/.nested-wt`;
git('-C', GREPO, 'worktree', 'add', '-q', '-b', 'routing-nested', NWT);
reg('set', GREG, '6', 'open', '--assigned', `${NWT}/docs/dagents/plans/inc1.md`);
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: a name in a nested worktree is named from that worktree', OUT, 'Still assigned to a finished plan: #1, #6');
git('-C', GREPO, 'worktree', 'remove', '--force', NWT);
git('-C', GREPO, 'branch', '-q', '-D', 'routing-nested');
reg('set', GREG, '6', 'open', '--assigned', 'docs/superpowers/plans/inc1.md');
const INC3 = `${GREPO}/.dagents/sdd/inc3/progress.md`;
write(INC3, '# SDD ledger — plan: docs/superpowers/plans/inc3.md\n');
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: an assigned plan with a ledger resumes', OUT, 'Resume `docs/superpowers/plans/inc3.md` with dagents:resume-execution.');
write(INC3, '# SDD ledger — plan: docs/dagents/plans/inc3.md\nTask 1: complete (x)\n');
OUT = await both(GREPO, ['docs/superpowers/plans/inc3.md']);
has("ledger check: an identity line under the other prefix is this plan's", OUT, 'all 1 tasks complete.');
rm(`${GREPO}/.dagents/sdd/inc3`);

reg('set', GREG, '5', 'planned', '--assigned', 'docs/superpowers/specs/rev-design.md');
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: an assigned spec gets its plan', OUT, '`docs/superpowers/specs/rev-design.md`: write its plan with dagents:writing-plans.');
has('routing: planning launches the design pair', OUT, 'claude --model opus --effort high');

write(`${GREPO}/docs/dagents/plans/lettered.md`, '# P\n\n### Task A1: One\n');
reg('set', GREG, '5', 'planned', '--assigned', 'docs/superpowers/plans/lettered.md');
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: a plan with lettered headings is a plan, not a spec', OUT, 'Continue `docs/superpowers/plans/lettered.md` with dagents:');
rm(`${GREPO}/docs/dagents/plans/lettered.md`);

reg('set', GREG, '5', 'done');
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: an unassigned row outranks rows on finished plans', OUT, 'Rule on the open rows with dagents:brainstorming.');

reg('set', GREG, '4', 'done');
OUT = await both(GREPO, ['--complete', 'docs/superpowers/plans/inc2.md']);
has('routing: nothing routable names the stale rows', OUT, 'Still assigned to a finished plan: #1, #6');
has('routing: nothing routable names the verify rows', OUT, 'Awaiting your check (verify): #2.');
has("routing: nothing routable names other repositories' rows", OUT, 'Assigned outside this repository: #3.');
lacks('routing: nothing routable launches nothing', OUT, 'Launch in');

// --- a roadmap outranks the Program line ---
// On a greenfield project the next epic comes from the current milestone's
// register, never from a copied `next:`; with nothing open the milestone goes
// to its audit, and only when every milestone is closed is there nothing to do.
const MREPO = `${TMP}/roadmap`;
repo(MREPO);
const MD = `${MREPO}/docs/dagents`;
write(`${MD}/specs/shop-design.md`, '');
write(`${MD}/specs/billing-design.md`, '');
write(`${MD}/plans/billing.md`, `# Billing

**Goal:** Billing
**Spec:** docs/superpowers/specs/billing-design.md
**Execution:** inline — \`claude --model sonnet --effort high\` — small
**Program:** \`docs/superpowers/specs/shop-design.md\` — sub-project 1 of 2 — last

### Task 1: One
`);
write(`${MD}/registers/m1.md`, `# M1 — item register

**Source:** roadmap
**Covers:** docs/superpowers/specs/shop-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Billing | docs/superpowers/specs/billing-design.md | - | verify | built; owner confirms at the milestone audit |
| 2 | Search | Search | - | open | - |
`);
write(`${MD}/roadmap.md`, `# Shop — roadmap

**Product:** a shop
**Spec:** docs/superpowers/specs/shop-design.md

| M | Name | Exit criteria | Register | State | Note |
|---|---|---|---|---|---|
| M1 | MVP | every epic resolved | docs/superpowers/registers/m1.md | open | - |
`);
commitAll(MREPO);

OUT = await both(MREPO, ['--complete', 'docs/superpowers/plans/billing.md']);
has('roadmap: the forgotten epic is the next step', OUT, '`Search`: write its spec in a fresh session.');
has('roadmap: the built epic waits on the owner', OUT, '#1 Billing');
lacks("roadmap: the Program line's 'last' is not believed", OUT, 'Nothing — every sub-project');

reg('set', `${MD}/registers/m1.md`, '2', 'n/a', '--note', 'owner dropped search');
// A verify row waits on the milestone audit, so it must lead there rather than
// stop at "awaiting your check".
OUT = await both(MREPO, ['--complete', 'docs/superpowers/plans/billing.md']);
has('roadmap: only verify rows go to the audit', OUT, 'Milestone M1 (MVP) has nothing else open: audit and close it with dagents:closing-a-milestone.');
has('roadmap: the verify rows are named', OUT, 'Awaiting your check (verify): #1.');
has('roadmap: a verify-only audit gets a launch prompt', OUT, 'Close milestone M1 (MVP)');

// A requirements register covering the milestone's spec joins the audit the
// same way: its verify rows go there, and an open row keeps the work first.
const BREQ = `${MD}/registers/billing-requirements.md`;
write(BREQ, `# Billing requirements

**Source:** spec
**Covers:** docs/superpowers/specs/billing-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Pay invoice | - | owner check | verify | built |
`);
OUT = await both(MREPO, ['--complete', 'docs/superpowers/plans/billing.md']);
has('roadmap: verify requirements join the audit', OUT, 'Close milestone M1 (MVP)');
reg('set', BREQ, '1', 'open');
OUT = await both(MREPO, ['--complete', 'docs/superpowers/plans/billing.md']);
lacks('roadmap: open requirements prevent audit routing', OUT, 'Close milestone M1 (MVP)');
reg('set', BREQ, '1', 'verify');
check('roadmap: verify rows still require sign-off', script('roadmap', ['close', '--root', MREPO, 'M1', '--note', 'audit']).status, '1');
reg('set', BREQ, '1', 'done', '--note', 'audit: MET');
reg('set', `${MD}/registers/m1.md`, '1', 'done');
OUT = await both(MREPO, ['--complete', 'docs/superpowers/plans/billing.md']);
has('roadmap: nothing open goes to the audit', OUT, 'Milestone M1 (MVP) has nothing open: audit and close it with dagents:closing-a-milestone.');
has('roadmap: the audit gets a launch prompt', OUT, 'Close milestone M1 (MVP)');

// A register covering the plan's spec but sitting outside the milestone is not
// below it, so the audit cannot resolve its verify rows.
write(`${MD}/specs/other-design.md`, '');
write(`${MD}/plans/other.md`, `# Other

**Goal:** Other
**Spec:** docs/superpowers/specs/other-design.md
**Execution:** inline — \`claude --model sonnet --effort high\` — small
**Program:** \`docs/superpowers/specs/other-design.md\` — sub-project 1 of 1 — last

### Task 1: One
`);
write(`${MD}/registers/other.md`, `# Other — item register

**Source:** spec
**Covers:** docs/superpowers/specs/other-design.md

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Outside the milestone | - | owner check | verify | built |
`);
OUT = await both(MREPO, ['--complete', 'docs/superpowers/plans/other.md']);
has('roadmap: a verify row outside the milestone waits on the owner', OUT, 'Awaiting your check (verify): #1.');
lacks('roadmap: a verify row outside the milestone is not an audit', OUT, 'Close milestone M1 (MVP)');
lacks('roadmap: a verify row outside the milestone is not audited', OUT, 'audit and close it');
rm(`${MD}/plans/other.md`, `${MD}/registers/other.md`);

script('roadmap', ['close', '--root', MREPO, 'M1', '--note', 'audit: 1 MET']);
OUT = await both(MREPO, ['--complete', 'docs/superpowers/plans/billing.md']);
has('roadmap: every milestone closed', OUT, 'Nothing — every milestone in `docs/dagents/roadmap.md` is closed.');
lacks('roadmap: closed launches nothing', OUT, 'Launch in');

// plan_roots CORE DIR: next-step.mjs's planRoots for DIR, one root per line,
// from a node of its own, as the shell suite ran it.
const PLAN_ROOTS = `core=$1 dir=$2
if command -v cygpath >/dev/null 2>&1; then core=$(cygpath -m "$core") dir=$(cygpath -m "$dir"); fi
cd "$2" && node --input-type=module -e '
    const { pathToFileURL } = await import("node:url");
    const [plan, nextStep, dir] = process.argv.slice(1);
    const { dagentsStoresInit } = await import(pathToFileURL(plan).href);
    const { planRoots } = await import(pathToFileURL(nextStep).href);
    dagentsStoresInit(dir);
    process.stdout.write(planRoots(dir).map((r) => r + "\\n").join(""));
  ' "$core/plan.mjs" "$core/next-step.mjs" "$dir" 2>&1`;
const CORE = `${PROOT}/scripts/lib/core`;
const field = (l, n) => l.split('\t')[n] ?? '';

// --- a worktree whose path holds a newline is one plan root ---
// Windows holds no newline in a path: the case cannot arise there.
let roots;
if (process.platform === 'win32') {
  skip('worktree list: a path with a newline gives no bogus root', 'no newline in a Windows path');
  skip('worktree list: beside a newline path the docs root and the primary are listed', 'no newline in a Windows path');
} else {
  const NLW = `${TMP}/roots\nwt`;
  git('-C', GREPO, 'worktree', 'add', '-q', '-b', 'roots-newline', NLW);
  roots = trim(sh(PLAN_ROOTS, [CORE, GREPO]).stdout);
  // Read as its readers read it, line by line: no fragment of the path is a root.
  check('worktree list: a path with a newline gives no bogus root',
    `${grepC(roots, (l) => l.includes(`${TMP}/roots`))}:${grepC(roots, (l) => l !== '' && !/^(\/|[A-Za-z]:)/.test(field(l, 0)))}`, '0:0');
  const first = lines(roots)[0] ?? '';
  check('worktree list: beside a newline path the docs root and the primary are listed',
    `${first.includes('\t') ? field(first, 1) : first}:${grepC(roots, (l) => field(l, 1) === '' && /\/routing$/.test(field(l, 0)))}`, 'docs/dagents:2');
  git('-C', GREPO, 'worktree', 'remove', '--force', NLW);
  git('-C', GREPO, 'branch', '-q', '-D', 'roots-newline');
}

// --- a git that refuses worktree list -z (before 2.36) ---
sh('. "$1"; git_without_z "$2"', [`${HERE}/fixtures/git-without-z.sh`, `${TMP}/noz`]);
const PLW = `${TMP}/roots-plain`;
git('-C', GREPO, 'worktree', 'add', '-q', '-b', 'roots-plain', PLW);
roots = trim(sh(PLAN_ROOTS, [CORE, GREPO], { extra: { PATH: `${TMP}/noz${path.delimiter}${process.env.PATH}` } }).stdout);
check('worktree list: a git without -z still lists a worktree as a plan root', grepC(roots, (l) => field(l, 1) === '' && /\/roots-plain$/.test(field(l, 0))), '1');
git('-C', GREPO, 'worktree', 'remove', '--force', PLW);
git('-C', GREPO, 'branch', '-q', '-D', 'roots-plain');

await teardown();
