// The Stop hook's turn-end check: a turn that wrote a plan's ledger must end
// on the next step — the finishing menu once the final review is clean, or the
// `## Next session` block from scripts/next-step otherwise. When the last
// message carries neither, the stop is held once with the instruction; Claude
// Code sets stop_hook_active on the retry, which passes unless it ends the
// session over running work.
// A question to the human is no ending: scripts/ask records it in the ledger
// and leaves a marker beside the turn stamp, which releases this turn's hold
// unless work was recorded after it. It never releases an auto run's hold or a
// session-ending message over running work.
// A plain stop passes while an agent or command this session started in the
// background is still running: its notification starts the next turn. A
// next-step block or finishing menu printed over running work is held once. A
// plan's hold also stands down while a task notification is still queued.
// An auto run's retries are held too, up to AUTO_HOLD_CAP in a row; past that
// the run stops and one last hold asks for the attended ending.
// A session the cockpit's budget note told to hand off (`due` in the stamp's
// .handoff file) is held once per turn, plan or not, until a turn ends on the
// next-step block or a question.
// A message that ends on this turn's next-step block and asks a question is
// held once per turn, ledger or not: the session ends there, so nobody would
// answer. An auto run's sentinel message is never held for it: each question
// line goes on the run's ruling list.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { failAt, trace } from '../env.mjs';
import { askMarkerReleased, endingField, endingReleasedAny, endingTurnRecord, newer, questionLines, readText } from '../endings.mjs';
import { nativePaths } from '../paths.mjs';
import { dagentsHandoffFiles, dagentsResolve, planFinalReviewState } from '../plan.mjs';
import { dagentsStoresInit } from '../stores.mjs';
import { turnBase, turnPrimary } from '../turn-refs.mjs';

const AUTO_HOLD_CAP = 3;
const ENDS_FINISHING = ['Which option?', "Type 'discard' to confirm", 'Must fix before completing', 'Worktree removal refused'];
const UNKNOWN = '(unknown: the transcript could not be scanned; check your background shells and agents by hand)';
// The plugin root as a hold reason shows it: cygpath -m's spelling.
export const SHOWN = fileURLToPath(new URL('../../../../', import.meta.url)).replace(/\\/g, '/').replace(/\/$/, '');

const st = (p) => (p ? statSync(p, { throwIfNoEntry: false }) : undefined);
const isFile = (p) => Boolean(st(p)?.isFile());
const isDir = (p) => Boolean(st(p)?.isDirectory());
const exists = (p) => Boolean(p) && existsSync(p);
const nonEmpty = (p) => (st(p)?.size ?? 0) > 0;
const mtimeSec = (p) => {
  const s = st(p);
  return s ? Math.floor(s.mtimeMs / 1000) : null;
};
const lexists = (p) => {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
};
const lines = (text) => {
  const out = text.split('\n');
  if (out[out.length - 1] === '') out.pop();
  return out;
};
const git = (args) => spawnSync('git', args, { encoding: 'utf8', timeout: 10000 });

// jq -n's indented form, which escapes DEL as jq does.
export function jqOut(value) {
  return `${JSON.stringify(value, null, 2).replace(/\x7f/g, '\\u007f')}\n`;
}

const hold = (reason, message) => jqOut({ decision: 'block', reason, systemMessage: message });

// `mkdir -p "$(dirname F)" && : > F`, true when it worked.
function touch(file, text = '') {
  try {
    mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
    writeFileSync(file, text);
    return true;
  } catch {
    return false;
  }
}

function rmQuiet(file) {
  try {
    rmSync(file, { force: true });
  } catch {}
}

// The stamp's first .refs line names the common git directory, whose parent
// is the primary checkout the turn started in.
export function stampRoot(stamp) {
  return turnPrimary(readText(`${stamp}.refs`).split('\n')[0]);
}

function closedCount(rows) {
  return rows.filter((row) => row.split('\t')[4] === 'closed').length;
}

// roadmap_rows over TEXT, which roadmap.mjs reads only from a file.
async function closedIn(text) {
  if (!text) return 0;
  const { roadmapRows } = await import('../roadmap.mjs');
  const dir = mkdtempSync(`${os.tmpdir().replace(/\\/g, '/')}/dagents-roadmap-`);
  try {
    writeFileSync(`${dir}/roadmap.md`, text);
    return closedCount(nativePaths(() => roadmapRows(`${dir}/roadmap.md`)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The roadmap ROOT reads, when it exists: a roadmap workspace's programme,
// none in an epic-register workspace, else DOCS/roadmap.md.
export async function roadmapOf(root, docs) {
  let file = `${docs}/roadmap.md`;
  if (exists(`${root}/.dagents/sdd/workspace.json`) || exists(`${root}/.dagents/sdd/worktree.json`)) {
    const { wsGet, wsTop } = await import('../workspace.mjs');
    const { roadmapIsRoadmap } = await import('../roadmap.mjs');
    const ws = nativePaths(() => wsTop(root));
    if (ws !== null) {
      const programme = nativePaths(() => wsGet('programme', ws)) ?? '';
      file = roadmapIsRoadmap(programme) ? dagentsResolve(programme, root, { native: true }) : '';
    }
  }
  return file && isFile(file) ? file : '';
}

// The handoff next-step wrote this turn for the block MESSAGE ends on: the
// first one newer than STAMP whose Next line MESSAGE carries, else the newest
// one newer than STAMP; '' when none was written this turn.
function heldHandoff(message, stamp, root) {
  let files;
  try {
    files = dagentsHandoffFiles(root, { native: true });
  } catch {
    files = [];
  }
  let newest = '';
  for (const f of files) {
    if (!f || !isFile(f) || !newer(f, stamp)) continue;
    const next = endingField('**Next:** ', f);
    if (next && message.includes(next)) return f;
    if (!newest || newer(f, newest)) newest = f;
  }
  return newest;
}

// A plan whose last task open (the primary's usage markers) names another
// live session is that session's work, however recent its ledger.
async function openedElsewhere(markers, ledger, sessionId) {
  if (!isFile(markers)) return false;
  const dir = ledger.slice(0, ledger.lastIndexOf('/'));
  const name = dir.slice(dir.lastIndexOf('/') + 1);
  let owner = '';
  let task;
  for (const line of lines(readText(markers))) {
    const f = line.split('\t');
    const p = (f[5] ?? '').replace(/.*\//, '').replace(/\.md$/, '');
    if (p !== name) continue;
    if (f[1] === 'open') {
      owner = f[7] ?? '';
      task = f[6] ?? '';
    }
    if (f[1] === 'close' && (f[6] ?? '') === task) owner = '';
  }
  if (!owner || owner === sessionId) return false;
  const { sessionGone } = await import('../session.mjs');
  return nativePaths(() => sessionGone(owner)) === null;
}

async function autoRun() {
  return import('../auto-run.mjs');
}

// The ledgers of ROOT written after STAMP: find -mindepth 2 -maxdepth 2
// -name progress.md -newer STAMP, sorted.
function ledgersWritten(sdd, stamp) {
  let names;
  try {
    names = readdirSync(sdd);
  } catch {
    return [];
  }
  return names.map((n) => `${sdd}/${n}/progress.md`).filter((f) => exists(f) && newer(f, stamp)).sort();
}

const WAITING = /^Task [0-9]+: waiting[ \t\n\v\f\r]+(—|–|-)[ \t\n\v\f\r]/;

// turnEndCheck(ctx) → { stdout, stderr, error }: the hold this stop needs,
// from the Stop snapshot.
export async function turnEndCheck(ctx) {
  return { stdout: await check(ctx), stderr: '', error: '' };
}

async function check(ctx) {
  if (failAt('turn-end-check')) throw new Error('DAGENTS_FAIL_AT=turn-end-check');
  const { input, stamp, root, autoPending } = ctx;
  const sessionId = input.sessionId;
  const isRetry = input.isRetry;

  // Set while a session-ending message over running work has been held; a
  // stop that is no retry starts a fresh count.
  if (!isRetry && lexists(`${stamp}.bg-held`)) rmQuiet(`${stamp}.bg-held`);
  if (!isFile(stamp) && !autoPending) return '';
  if (!root) return '';

  // A malformed store config costs only the steps that need the stores.
  let stores = null;
  try {
    stores = dagentsStoresInit(root, { native: true });
  } catch {
    stores = null;
  }

  // The stop most turns make, which every check below passes: no auto run, no
  // due handoff, a message that neither asks nor ends the session, and no
  // ledger, completed.md or roadmap written this turn. A file as new as the
  // stamp counts as written. The hook input's message is the one last_message
  // returns when it is there, so reading it here costs no transcript read.
  if (!autoPending && stores && isFile(stamp) && !nonEmpty(`${stamp}.handoff`)) {
    const text = input.lastAssistantMessage.replace(/\n+$/, '') || ctx.message();
    if (!text.includes('?') && !text.includes('## Next session')) {
      let names = [];
      try {
        names = readdirSync(stores.ledgerRoot);
      } catch {}
      const candidates = [...names.map((n) => `${stores.ledgerRoot}/${n}/progress.md`), `${stores.docsRoot}/plans/completed.md`, `${stores.docsRoot}/roadmap.md`];
      const written = candidates.some((f) => exists(f) && !newer(stamp, f));
      if (!written && !exists(`${root}/.dagents/sdd/workspace.json`) && !exists(`${root}/.dagents/sdd/worktree.json`)) {
        trace('stop:quiet');
        return '';
      }
    }
  }
  const last = ctx.message();

  // A message that ends on this turn's next-step block ends the session, so a
  // question it asks reaches nobody: held once per turn, ledger or not, by a
  // marker of its own, since the block often arrives as the answer to another
  // hold. A marker that cannot be written on a retry passes.
  if (!autoPending && !exists(`${stamp}.q-held`) && questionLines(last).length > 0
      && endingReleasedAny(last, stamp, sessionId, root) && (touch(`${stamp}.q-held`) || !isRetry)) {
    const record = endingTurnRecord(sessionId);
    let next = '';
    if (record && newer(record, stamp)) {
      const line = readText(record).split('\n').find((l) => l.startsWith('next='));
      next = line === undefined ? '' : line.slice('next='.length);
    }
    const handoff = next.startsWith('Nothing — ') ? '' : heldHandoff(last, stamp, root);
    if (handoff) {
      return hold(`Your message asks a question and ends on the next-step block, so nobody will answer it. For each question run bash "${SHOWN}/scripts/handoff" question "${handoff}" "<question>", then end on the same block with the questions removed.`,
        'dagents held the stop: the message asks a question and ends on the next-step block');
    }
    return hold(`Your message asks a question and ends on a block that resumes nothing. Ask each question with bash "${SHOWN}/scripts/ask" "<question>" and end on the question, without the block; run the same next-step call again once it is answered.`,
      'dagents held the stop: the message asks a question and ends on a block that resumes nothing');
  }
  let sdd = stores ? stores.ledgerRoot : '';

  // A turn that merged a plan or closed a milestone ends on next-step's block
  // for that transition, ledger or not: completed.md or roadmap.md changed this
  // turn, after next-step last printed a block for this session, still
  // uncommitted or committed since the stamp; the roadmap only when it now
  // closes more milestones than at the turn's start.
  let transition = '';
  let docs = '';
  let rmap = '';
  if (isFile(stamp)) {
    const stampAt = mtimeSec(stamp) ?? 0;
    docs = stores ? stores.docsRoot : '';
    if (docs) rmap = await roadmapOf(root, docs);
    const turnHead = turnBase(stamp, root);
    const atStart = (file) => {
      if (!turnHead) return '';
      const rel = file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file;
      return (git(['-C', root, 'show', `${turnHead}:${rel}`]).stdout || '').replace(/\r/g, '');
    };
    const turnRecord = endingTurnRecord(sessionId);
    const changedHere = (file) => {
      if (!isFile(file) || !newer(file, stamp)) return false;
      if (newer(turnRecord, file)) return false;
      if ((git(['-C', root, 'status', '--porcelain', '--', file]).stdout || '').replace(/\n+$/, '')) return true;
      const at = (git(['-C', root, 'log', '-1', '--format=%ct', '--', file]).stdout || '').replace(/\n+$/, '');
      return /^[0-9]+$/.test(at || '0') && Number(at || '0') >= stampAt;
    };
    const completed = `${docs}/plans/completed.md`;
    if (docs && changedHere(completed)) {
      const seen = new Set(lines(atStart(completed)));
      const now = lines(readText(completed));
      let added = '';
      for (const line of now) if (!seen.has(line) && line.includes('`')) added = line;
      if (!added) added = now.filter((line) => line.includes('`')).pop() ?? '';
      let plan = /^[^`]*`([^`]*)`/.exec(added)?.[1] ?? '';
      // The name goes into a command the model runs: only a plain path stays.
      if (!/^[A-Za-z0-9._/-]+\.md$/.test(plan)) plan = 'PLAN_FILE';
      transition = `complete ${plan}`;
    } else if (rmap && changedHere(rmap)) {
      const { roadmapRows } = await import('../roadmap.mjs');
      if (closedCount(nativePaths(() => roadmapRows(rmap))) > await closedIn(atStart(rmap))) transition = 'project';
    }
  }
  // The cockpit writes `due` beside the stamp when its budget note says
  // handoff, and empties the file once the note no longer stands.
  let handoffDue = isFile(stamp) && readText(`${stamp}.handoff`).replace(/\n/g, '') === 'due';
  if (!isDir(sdd) && !autoPending && !transition && !handoffDue) return '';
  const asked = isFile(stamp) && askMarkerReleased(stamp, sdd, docs, rmap);

  // Background work this session started that is still listed.
  const scan = await ctx.inflight();
  const rows = scan.ok ? scan.rows : [[UNKNOWN]];
  const running = rows.map((row) => row.join('\t')).filter((line) => line !== '');
  const pending = running.length;

  // While background work runs, a plain stop is the controller waiting for it
  // and passes. A message that ends the session over it is held once for this
  // reason, retries included.
  if (pending > 0) {
    if (last.includes('## Next session') || last.includes('Which option?')) {
      if (isRetry && isFile(`${stamp}.bg-held`)) return '';
      if (!touch(`${stamp}.bg-held`) && isRetry) return '';
      const { inflightText } = await import('../in-flight.mjs');
      const reason = `Your message ends the session, but ${pending} background launch(es) are still running:\n${inflightText(running).map((l) => `- ${l}`).join('\n')}\nWait for each (end the turn without the block), or stop it with TaskStop <id>, then run next-step again.`;
      return hold(reason, `dagents held the stop: this message ends the session while ${pending} background launch(es) still run`);
    }
    return '';
  }
  if (isRetry && !autoPending) return '';

  // A turn of an auto run ends only on the sentinel line that answers its
  // pending action. Any other ending is held.
  if (autoPending) {
    const finalLine = lines(`${last}\n`).map((l) => l.replace(/[ \t\n\v\f\r]*$/, '')).filter((l) => l !== '').pop() ?? '';
    const sentinel = `${autoPending}:${finalLine}`;
    if (sentinel === 'clear:Auto run: clearing' || sentinel === 'switch:Auto run: switching') {
      // Nobody reads this message, so a question it asks is recorded, never
      // held. A refused add would lose the question without a trace.
      let lost = '';
      for (const q of questionLines(last)) {
        if (!q) continue;
        let result;
        try {
          result = (await autoRun()).rulingAdd({ root, session: sessionId, text: `Asked at a clear, unanswered: ${q}`, noBudgetLine: true, native: true });
        } catch (error) {
          result = { ok: false, error: error instanceof Error ? error.message : String(error) };
        }
        if (!result.ok) lost += `${q} (${result.error.split('\n').pop()})\n`;
      }
      rmQuiet(`${stamp}.holds`);
      return lost ? jqOut({ systemMessage: `dagents could not record a question asked at a clear: ${lost.replace(/\n$/, '')}` }) : '';
    }
    let holds = 0;
    if (isRetry) {
      let text = '0';
      try {
        text = readFileSync(`${stamp}.holds`, 'utf8').replace(/\n+$/, '');
      } catch {}
      holds = /^[0-9]+$/.test(text) ? Number(text) : 0;
    }
    holds += 1;
    // A count that cannot be kept would hold forever: treat it as the cap.
    let unkept = false;
    if (!touch(`${stamp}.holds`, `${holds}\n`)) {
      holds = AUTO_HOLD_CAP + 1;
      unkept = true;
    }
    try {
      (await autoRun()).totalHolds({ root, session: sessionId, native: true });
    } catch {}
    // One hold past the cap stops the run; a retry after it passes.
    if (holds > AUTO_HOLD_CAP + 1) {
      rmQuiet(`${stamp}.holds`);
      return '';
    }
    if (holds > AUTO_HOLD_CAP) {
      const why = `the turn ended ${AUTO_HOLD_CAP} times in a row without its sentinel line`;
      let stopped = false;
      try {
        stopped = (await autoRun()).stopRun({ root, session: sessionId, reason: why, resolveLocal: true, native: true });
      } catch {}
      if (stopped) {
        rmQuiet(`${stamp}.holds`);
        return hold(`The auto run stopped: ${why}. End as reference/auto-run.md §Stopping says.`, `dagents: the auto run stopped (${why})`);
      }
      // No count and no stop: every retry would land here again.
      if (unkept && isRetry) return '';
      return hold(`The auto run could not be stopped: ${why}. Run \`bash "${SHOWN}/scripts/auto-run" stop --reason "${why}"\` yourself, then end as reference/auto-run.md §Stopping says.`, `dagents: the auto run could not be stopped (${why})`);
    }
    let reason = `An auto run is bound to this session (pending: ${autoPending}; see reference/auto-run.md), so its turns end only on a sentinel line. Do not stop: carry on with the phase \`auto-run status\` names. When a budget line said handoff, finish the step in hand, record it and hand off as reference/auto-run.md §Clears says. After \`auto-run clear\` exits 0, end with \`Auto run: clearing\`. After \`auto-run switch\` exits 0, end with \`Auto run: switching\`. If the run must stop (your human partner asked, or a stop the reference names), run \`bash "${SHOWN}/scripts/auto-run" stop --reason "<why>"\` first, then end as the attended flow would.`;
    if (autoPending === 'switch') {
      reason = `An auto run is bound to this session and the plan is saved (pending: switch; see reference/auto-run.md §The switch), so this turn ends only on the switching line. Do not stop: end your message with the line \`Auto run: switching\`; the cockpit then clears this session and starts the plan on its launch model. If the run must stop, run \`bash "${SHOWN}/scripts/auto-run" stop --reason "<why>"\` first, then end as the attended flow would.`;
    }
    return hold(reason, `dagents held the stop (auto run, hold ${holds} of ${AUTO_HOLD_CAP}): pending ${autoPending}, and the turn did not end on its sentinel line`);
  }

  // Every ledger written this turn must have its ending, since two plans can
  // be active in one checkout. A plan whose final review is clean ends on the
  // finishing menu, one of finishing's own stops or the next-step block; any
  // other plan ends on the next-step block, on the finish-preference question,
  // or on a question to the human, asked through scripts/ask this turn or
  // typed as the ledger's last line (`Task <N>: waiting — <question>`, any
  // dash). The next-step block counts only as next-step wrote it this turn.
  const endsWith = (...endings) => endings.some((e) => last.includes(e));
  const wroteBlock = () => endingReleasedAny(last, stamp, sessionId, root);
  let ledger = '';
  let clean = false;
  if (!isDir(sdd)) sdd = '';
  const ws = `${root}/.dagents/sdd`;
  // A closed task, or a session gone since, leaves the plan to whoever
  // continues it.
  let umPrimary = '';
  try {
    umPrimary = stampRoot(stamp);
  } catch {}
  const markers = `${umPrimary || root}/.dagents/sdd/usage-markers.tsv`;
  for (const candidate of sdd ? ledgersWritten(sdd, stamp) : []) {
    if (await openedElsewhere(markers, candidate, sessionId)) continue;
    // A ledger whose plan has no workspace in this checkout is another
    // session's.
    const dir = candidate.slice(0, candidate.lastIndexOf('/'));
    if (!isDir(`${ws}/${dir.slice(dir.lastIndexOf('/') + 1)}`)) continue;
    // Only a clean line that still covers HEAD sends the session to finishing.
    if (nativePaths(() => planFinalReviewState(candidate, root)) === 'current') {
      if (endsWith(...ENDS_FINISHING)) continue;
      if (wroteBlock()) continue;
      if (asked) continue;
      ledger = candidate;
      clean = true;
    } else {
      if (endsWith('Decide then: show the finish menu')) continue;
      if (wroteBlock()) continue;
      const tail = lines(readText(candidate)).filter((l) => !/^[ \t\n\v\f\r]*$/.test(l)).pop() ?? '';
      if (WAITING.test(tail)) continue;
      if (asked) continue;
      ledger = candidate;
      clean = false;
    }
    break;
  }
  // A transition, or a due handoff, ends as a finished plan does.
  if (transition && (endsWith(...ENDS_FINISHING) || wroteBlock() || asked)) transition = '';
  if (handoffDue && (endsWith(...ENDS_FINISHING) || wroteBlock() || asked)) handoffDue = false;

  if (!ledger && !transition && !handoffDue) return '';
  const { inflightQueued, inflightSince } = await import('../in-flight.mjs');
  if (nativePaths(() => inflightQueued(input.transcriptPath, inflightSince(sessionId)))) return '';

  if (!ledger && !transition) {
    return hold(`A budget note said handoff. Finish the task in flight, run dagents:handoff, and end with the block \`bash "${SHOWN}/scripts/next-step"\` prints, verbatim. To ask your human partner first, run \`bash "${SHOWN}/scripts/ask" "<question>"\` and end on the question.`,
      'dagents held the stop: a budget note said handoff, and the message ends without the next step');
  }
  if (!ledger) {
    if (transition === 'project') {
      return hold(`This turn closed a milestone in the roadmap. Run \`bash "${SHOWN}/scripts/next-step" --project\` and end with its block verbatim. To ask your human partner first, run \`bash "${SHOWN}/scripts/ask" "<question>"\` and end on the question.`,
        'dagents held the stop: a milestone closed, and the message ends without the next step');
    }
    const plan = transition.slice('complete '.length);
    return hold(`This turn recorded plan ${plan} in completed.md. Run \`bash "${SHOWN}/scripts/next-step" --complete ${plan}\` and end with its block verbatim. To ask your human partner first, run \`bash "${SHOWN}/scripts/ask" "<question>"\` and end on the question.`,
      `dagents held the stop: plan ${plan} was recorded complete, and the message ends without the next step`);
  }

  const header = readText(ledger).split('\n')[0];
  let plan = header.startsWith('# SDD ledger — plan: ') ? header.slice('# SDD ledger — plan: '.length) : '';
  if (!/^[A-Za-z0-9._/-]+\.md$/.test(plan)) plan = 'PLAN_FILE';
  if (clean) {
    return hold(`Plan ${plan} passed its final review. Invoke dagents:finishing-a-development-branch with the Skill tool now and end on its menu or next-step block. To ask your human partner first, run \`bash "${SHOWN}/scripts/ask" "<question>"\` and end on the question.`,
      `dagents held the stop: plan ${plan} passed its final review, and the message ends without the finishing menu`);
  }
  return hold(`Plan ${plan} advanced without a next step. Continue, or ask: run \`bash "${SHOWN}/scripts/ask" ${plan} N "<question>"\` and end on the question. If the session is ending, run \`bash "${SHOWN}/scripts/next-step" ${plan}\` and end with its block verbatim.`,
    `dagents held the stop: plan ${plan} advanced, and the message ends without the next step`);
}
