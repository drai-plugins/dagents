// next-step must name exactly one next action for every plan state. The
// worktrees part: the shared repository with its plans in two worktrees, and
// the handoff each call writes.
import fs from 'node:fs';
import path from 'node:path';
import {
  EXEC_SUB, PLAN_REL, PROG_NEXT, R, S0, check, exists, git, gitTop, grepFile, has, inflightLive, isFile, lacks, mkdir, ns, read, readOr, rm,
  run, script, setup, sh, teardown, trim, write, writePlan, yesNo,
} from './next-step-parts.mjs';

const { TMP, HOME, REPO, ROOT, PLAN, LEDGER_DIR, HANDOFF } = setup();
const S = { CLAUDE_CODE_SESSION_ID: S0 };
const target = async (dir, args, extra = {}) => (await ns(dir, ['--target', ...args], extra)).out;
const pwdP = (dir) => trim(sh('cd "$1" && pwd -P', [dir]).stdout);
const stubPath = (dir) => `${dir}${path.delimiter}${process.env.PATH}`;

// --- per-worktree handoffs ---
rm(LEDGER_DIR, `${HOME}/.dagents`, `${REPO}/.dagents/handoff`);
// A Program line and an open register row, so --complete and --project print a block.
writePlan(PLAN, EXEC_SUB, PROG_NEXT);
const OTHER_REL = 'docs/plans/2026-01-02-other.md';
writePlan(`${REPO}/${OTHER_REL}`, EXEC_SUB, '');
write(`${REPO}/docs/dagents/registers/demo.md`, '# Demo — item register\n\n**Source:** test\n**Covers:** -\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n| 1 | Open item | - | - | open | - |\n');
git('-C', REPO, 'add', PLAN_REL, OTHER_REL, 'docs/dagents/registers/demo.md');
git('-C', REPO, 'commit', '-qm', 'two plans');
const WA = `${TMP}/wa`;
const WB = `${TMP}/wb`;
git('-C', REPO, 'worktree', 'add', '-q', '-b', 'wa', WA);
git('-C', REPO, 'worktree', 'add', '-q', '-b', 'wb', WB);
// WA is made for the demo plan, so its --complete T is the primary.
script('plan-worktree', ['mark', '--plan', PLAN_REL], { cwd: WA });
const WA_ROOT = gitTop(WA);
const WB_ROOT = gitTop(WB);
const WA_H = `${WA_ROOT}/.dagents/handoff/2026-01-01-demo.md`;
const WB_H = `${WB_ROOT}/.dagents/handoff/2026-01-02-other.md`;
// The primary holds both plans' workspaces, as a plan review leaves them.
write(`${REPO}/.dagents/sdd/2026-01-01-demo/plan-lint.txt`, 'lint\n');
write(`${REPO}/.dagents/sdd/2026-01-02-other/plan-lint.txt`, 'lint\n');
write(`${WA}/.dagents/sdd/2026-01-01-demo/progress.md`, `# SDD ledger — plan: ${PLAN_REL}\nTask 1: complete (x)\n`);
write(`${WB}/.dagents/sdd/2026-01-02-other/progress.md`, `# SDD ledger — plan: ${OTHER_REL}\nTask 1: complete (x)\n`);
await run(WA, [PLAN_REL]);
await run(WB, [OTHER_REL]);
has("the first worktree holds its plan's block", trim(read(WA_H)), PLAN_REL);
lacks('the first worktree does not name the other plan', trim(read(WA_H)), '2026-01-02-other');
has("the second worktree holds its plan's block", trim(read(WB_H)), OTHER_REL);
lacks('the second worktree does not name the first plan', trim(read(WB_H)), '2026-01-01-demo');
check("the primary's handoff is not written", yesNo(HANDOFF), 'no');
rm(WA_H);
await run(REPO, [PLAN_REL]);
has("from the primary, the block launches in the ledger's worktree", R.out, `Launch in \`${WA_ROOT}\`:`);
check("from the primary, the worktree's handoff is written", yesNo(WA_H), 'yes');
check("from the primary, the primary's handoff is not written", yesNo(HANDOFF), 'no');
check("--target from the primary names the worktree's handoff", await target(REPO, [PLAN_REL]), WA_H);
rm(WA_H);
await target(WA, [PLAN_REL]);
check('--target writes nothing', yesNo(WA_H), 'no');
check("--target for adhoc work names this checkout's", await target(WB, ['--adhoc', '--phase', 'build', '--next', 'x'], S), `${WB_ROOT}/.dagents/handoff/adhoc-a0000000.md`);
check('--target with --handoff is a usage error', (await ns(REPO, ['--target', '--handoff', `${REPO}/x.md`])).status, '2');
check('--target of a missing plan exits 2', (await ns(REPO, ['--target', 'docs/plans/missing.md'])).status, '2');
// A13, every mode: --target names exactly the file the same call then writes.
// Paths as git spells them (C:/… on Windows Git Bash), as --target prints them.
const handoffDirs = [ROOT, WA_ROOT, WB_ROOT].map((d) => `${d}/.dagents/handoff`);
const mdIn = (dir) => (exists(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().map((f) => `${dir}/${f}`) : []);
const written = () => handoffDirs.flatMap(mdIn).filter(isFile).map((f) => `${f} `).join('');
const clearHandoffs = () => rm(...handoffDirs.flatMap(mdIn));
for (const args of [PLAN_REL, `--complete ${PLAN_REL}`, `--kept ${PLAN_REL}`, `--draft ${OTHER_REL} --next x`, '--adhoc --phase build --next x', '--project']) {
  clearHandoffs();
  const t = await target(WA, args.split(' '), S);
  await run(WA, args.split(' '), S);
  check(`--target names the file written (${args})`, written(), `${t} `);
}
clearHandoffs();
// A13: background work running never stops --target (the session's transcript holds a live launch).
inflightLive('s-live');
check('the in-flight stub makes a plain run exit 5', (await ns(WA, [PLAN_REL], { CLAUDE_CODE_SESSION_ID: 's-live' })).status, '5');
let r = await ns(WA, ['--target', PLAN_REL], { CLAUDE_CODE_SESSION_ID: 's-live' });
check('--target with background work running exits 0 and names the path', `${r.status}:${r.out}`, `0:${WA_H}`);
rm(HANDOFF, WA_H);
await run(WA, ['--complete', PLAN_REL]);
has('--complete launches in the primary', R.out, `Launch in \`${ROOT}\`:`);
check("--complete writes the primary's handoff", yesNo(HANDOFF), 'yes');
rm(HANDOFF, WA_H);
await run(WA, ['--kept', PLAN_REL]);
check('--kept writes the handoff of the checkout it runs in', `${yesNo(WA_H)}:${yesNo(HANDOFF)}`, 'yes:no');
rm(WA_H);

// --- launch line and prompt ---
// The line after the first fence below "Launch in".
const launchOf = (s) => {
  let f = false;
  let g = false;
  for (const l of s.split('\n')) {
    if (l.startsWith('Launch in ')) {
      f = true;
      continue;
    }
    if (f && l === '```') {
      if (g) return '';
      g = true;
      continue;
    }
    if (f && g) return l;
  }
  return '';
};
const STARTED = `${TMP}/started`;
write(`${TMP}/stub/claude`, `#!/bin/sh\npwd -P > "${STARTED}"\n`);
fs.chmodSync(`${TMP}/stub/claude`, 0o755);
// A Windows Git Bash host has cygpath on PATH and gets no prefix.
const a4Pre = sh('command -v cygpath >/dev/null 2>&1').status === 0 ? '' : `cd '${WA_ROOT}' && `;
await run(WA, [PLAN_REL]);
const launch = launchOf(R.out);
check('cd prefix on a POSIX host only', launch, `${a4Pre}claude --model sonnet --effort high`);
if (a4Pre) {
  // The launch line runs as a shell would run it.
  rm(STARTED);
  sh(launch, [], { cwd: '/', extra: { PATH: stubPath(`${TMP}/stub`) } });
  check('the launch starts in the worktree', trim(readOr(STARTED)), pwdP(WA));
  const ODD = `${TMP}/it's here`;
  git('-C', REPO, 'worktree', 'add', '-q', '-b', 'odd', ODD);
  await run(ODD, ['--adhoc', '--phase', 'build', '--next', 'x'], S);
  rm(STARTED);
  sh(launchOf(R.out), [], { cwd: '/', extra: { PATH: stubPath(`${TMP}/stub`) } });
  check('a path with a space and a quote survives', trim(readOr(STARTED)), pwdP(ODD));
  write(`${TMP}/stub/cygpath`, '#!/bin/sh\nfor a; do last=$a; done\nprintf "%s\\n" "$last"\n');
  fs.chmodSync(`${TMP}/stub/cygpath`, 0o755);
  r = await ns(WA, [PLAN_REL], { PATH: stubPath(`${TMP}/stub`) });
  check('with cygpath on PATH no cd prefix', launchOf(r.out), 'claude --model sonnet --effort high');
  rm(`${TMP}/stub/cygpath`);
}
// A Codex Execution line gets the same prefix; WA reads its own copy of the plan.
writePlan(`${WA}/${PLAN_REL}`, '**Execution:** inline — codex gpt-6.2-sol / high — Codex host', PROG_NEXT);
await run(WA, [PLAN_REL]);
check('a Codex launch gets the same prefix', launchOf(R.out), `${a4Pre}codex -m gpt-6.2-sol -c model_reasoning_effort=high`);
git('-C', WA, 'checkout', '-q', '--', PLAN_REL);
for (const args of [PLAN_REL, `--draft ${OTHER_REL} --next x`, '--adhoc --phase build --next x', '--project', `--kept ${PLAN_REL}`]) {
  const h = await target(WA, args.split(' '), S);
  const start = `Start in \`${WA_ROOT}\` (branch wa); its handoff is \`${h}\`. If your working directory is not \`${WA_ROOT}\`, enter it first.`;
  await run(WA, args.split(' '), S);
  has(`prompt opens with Start in (${args})`, R.out, start);
  lacks(`no First enter (${args})`, R.out, 'First enter the existing worktree');
}
await run(WA, ['--complete', PLAN_REL]);
has("complete's prompt starts in the primary", R.out, `Start in \`${ROOT}\``);
git('-C', WA, 'checkout', '-q', '--detach');
await run(WA, ['--adhoc', '--phase', 'build', '--next', 'x'], S);
has('a detached checkout', R.out, `Start in \`${WA_ROOT}\` (detached at \`${trim(git('-C', WA, 'rev-parse', '--short', 'HEAD'))}\`)`);
git('-C', WA, 'checkout', '-q', 'wa');
// --complete and --kept replace their plan's handoff wholesale, or with the
// notes --notes gives; --keep-notes is retired.
write(HANDOFF, `# Handoff\n\n## State\nOld notes.\n\n## Next session\n\n**Next:** x\n<!-- next-step: kind=plan done=0 closed=0 subject=${PLAN_REL} at=1 -->\n`);
await run(WA, ['--complete', PLAN_REL]);
lacks("--complete replaces its plan's handoff wholesale", trim(read(HANDOFF)), 'Old notes.');
check('and says nothing on stderr', R.err, '');
const NOTES = `${WA_ROOT}/.dagents/handoff/notes/2026-01-01-demo.md`;
write(NOTES, '## State\nFresh notes.\n\n');
write(WA_H, '# Handoff\n\n## State\nWA notes.\n\n## Next session\n\n**Next:** y\n');
await run(WA, ['--kept', '--notes', NOTES, PLAN_REL]);
lacks('--kept replaces its handoff', trim(read(WA_H)), 'WA notes.');
has('with the notes --notes gives', trim(read(WA_H)), 'Fresh notes.');
check('the notes file is deleted', exists(NOTES) ? 'kept' : 'gone', 'gone');
const waLines = read(WA_H).split('\n');
const lastAt = (pred) => waLines.reduce((n, l, i) => (pred(l) ? i + 1 : n), 0);
check('the notes sit above one block',
  `${lastAt((l) => l.includes('Fresh notes')) < lastAt((l) => l.startsWith('## Next session')) ? 1 : 0}:${grepFile(WA_H, (l) => l.startsWith('## Next session'))}`, '1:1');
await run(WA, ['--project', '--keep-notes'], S);
check('--keep-notes is a usage error', R.status, '2');
rm(HANDOFF, WA_H);

// --- key_fallback_without_session_id: no session id, so --target mints a
// key and the write takes it back with --key ---
r = await ns(REPO, ['--target', '--adhoc', '--phase', 'build', '--next', 'x']);
const t = r.out;
const k = path.posix.basename(t, '.md');
check('key_fallback_without_session_id: --target exits 0', r.status, '0');
check('key_fallback_without_session_id: --target mints adhoc-<8 hex>', /^adhoc-[0-9a-f]{8}$/.test(k) ? '1' : '0', '1');
check("key_fallback_without_session_id: in this checkout's handoff directory", path.posix.dirname(t), `${ROOT}/.dagents/handoff`);
await run(REPO, ['--adhoc', '--key', k, '--phase', 'build', '--next', 'x']);
check('key_fallback_without_session_id: --adhoc --key writes it', `${R.status}:${isFile(t) ? 'written' : ''}`, '0:written');
has('key_fallback_without_session_id: its marker names the key and no session', trim(readOr(t)), `kind=adhoc key=${k} session=- `);
const lsHandoff = () => trim(sh('ls "$1"', [`${ROOT}/.dagents/handoff`]).stdout);
const before = lsHandoff();
await run(REPO, ['--adhoc', '--phase', 'build', '--next', 'x']);
check('key_fallback_without_session_id: --adhoc alone exits 2', R.status, '2');
check('key_fallback_without_session_id: and writes nothing', lsHandoff(), before);
await run(REPO, ['--adhoc', '--key', k, '--phase', 'build', '--next', 'x'], S);
check('key_fallback_without_session_id: --key with a session id exits 2', R.status, '2');
await run(REPO, ['--key', k, PLAN_REL]);
check('key_fallback_without_session_id: --key with a plan exits 2', R.status, '2');
await run(REPO, ['--adhoc', '--key', 'adhoc-zz', '--phase', 'build', '--next', 'x']);
check('key_fallback_without_session_id: --key adhoc-zz exits 2', R.status, '2');
await run(REPO, ['--project', '--key', 'adhoc-legacy-main']);
check('key_fallback_without_session_id: --project --key adhoc-legacy-* is accepted', `${R.status}:${isFile(`${ROOT}/.dagents/handoff/adhoc-legacy-main.md`) ? 'written' : ''}`, '0:written');
await run(REPO, ['--notes', `${TMP}/no-such-notes.md`, PLAN_REL]);
check('key_fallback_without_session_id: --notes naming no file exits 2', R.status, '2');
rm(t, `${ROOT}/.dagents/handoff/adhoc-legacy-main.md`);

// --- dagents_path_handoff_matches_target: dagents-path handoff prints what
// next-step --target prints ---
for (const args of [PLAN_REL, `--draft ${OTHER_REL} --next x`, '--adhoc --phase build --next x']) {
  const want = await target(WA, args.split(' '), S);
  check(`dagents_path_handoff_matches_target (${args})`, trim(script('dagents-path', ['handoff', ...args.split(' ')], { cwd: WA, extra: S }).stdout), want);
}

await teardown();
