import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { facts } from './core/git.mjs';
import { spawnFound, toNative } from './core/paths.mjs';
import { dagentsStoresInit as stores, dagentsResolve as resolve, dagentsHandoffKey as handoffKey, planTasks, planRequireSameProject,
  fenceReader, planPrimaryRoot } from './core/plan.mjs';

const namespace = 'dagents';
const MAX_BYTES = 1024 * 1024;
const MAX_ITEMS = 100;
const native = value => toNative(value);
const full = value => path.resolve(native(value));
const same = (a, b) => full(a) === full(b);
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();

function text(file) {
  const stat = fs.statSync(native(file), { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error(`not a readable text file under 1 MiB: ${file}`);
  return fs.readFileSync(native(file), 'utf8').replace(/\r\n/g, '\n');
}
function names(dir) {
  try { return fs.readdirSync(native(dir)).sort(); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
function questions(body) {
  const inFence = fenceReader();
  let open = false;
  const result = [];
  for (const line of (body || '').split('\n')) {
    if (inFence(line)) continue;
    if (/^## /.test(line)) { open = /^## Open questions\s*$/.test(line); continue; }
    if (!open) continue;
    if (/^-\s+\S/.test(line)) result.push(line.replace(/^-\s+/, ''));
    else if (/^\s+\S/.test(line) && result.length) result[result.length - 1] += ` ${line.trim()}`;
  }
  return result;
}
function taskRows(plan, ledger) {
  const states = new Map();
  const inFence = fenceReader();
  for (const line of (ledger || '').split('\n')) {
    if (inFence(line)) continue;
    const hit = /^Task (\d+): (complete\b|BLOCKED\b|waiting\b|awaiting group review\b|implementer\b|fix round\b|escalated\b)(.*)/.exec(line);
    if (hit) states.set(hit[1], {
      state: hit[2] === 'complete' ? 'complete' : hit[2] === 'BLOCKED' ? 'blocked' : hit[2] === 'waiting' ? 'waiting' : hit[2] === 'awaiting group review' ? 'awaiting-review' : 'in-progress',
      ...(hit[2] === 'waiting' ? { question: hit[3].replace(/^\s*[—–-]\s*/, '').trim() } : {}),
    });
  }
  return planTasks(plan).map(row => {
    const [id, ...title] = row.split('\t');
    return { id, title: title.join('\t'), ...(states.get(id) || { state: 'unrecorded' }) };
  });
}

export function snapshot(planArgument, threadId) {
  const repository = facts(process.cwd());
  if (!repository) throw new Error('run inside the project checkout');
  const root = full(repository.top);
  const roots = stores(root);
  if (planArgument === undefined && threadId) planArgument = selectedPlan(root, threadId);
  const result = { version: 1, plugin: namespace, updatedAt: new Date().toISOString(),
    repository: { root, branch: repository.branch, head: repository.detachedHead, changedFiles: null },
    plan: null, plans: [], questions: [], handoffs: [], reports: [], runs: [], telemetry: null, warnings: [] };
  const attempt = (label, fn, diagnostic) => { try { return fn(); } catch (error) { result.warnings.push(`${label}: ${diagnostic || error.message}`); return null; } };
  const status = spawnFound('git', ['-C', root, '--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all'], { encoding: 'utf8', timeout: 1200 });
  if (status.status === 0) {
    const entries = status.stdout.split('\0').filter(Boolean);
    let count = 0;
    for (let i = 0; i < entries.length; i++) { count++; if (/^[RC]|^.[RC]/.test(entries[i])) i++; }
    result.repository.changedFiles = count;
  } else result.warnings.push('Git change count unavailable');

  let slug, conflictingLedger = false;
  if (planArgument) {
    const file = full(resolve(planArgument, root));
    if (text(file) === null) throw new Error(`plan does not exist: ${planArgument}`);
    const physical = fs.realpathSync(file);
    planRequireSameProject(process.platform === 'win32' ? physical.replaceAll('\\', '/') : physical, 'codex-statusline');
    slug = path.basename(file, '.md');
    if (!slug || slug === '.' || slug === '..') throw new Error('cannot derive a workspace name from this plan');
    const ledger = full(path.join(roots.ledgerRoot, slug, 'progress.md'));
    const ledgerBody = attempt('Plan ledger', () => text(ledger));
    const named = /^# SDD ledger — plan: (.+)$/.exec((ledgerBody || '').split('\n')[0])?.[1];
    const matches = named && same(resolve(named, root), file);
    const body = matches ? ledgerBody : null;
    conflictingLedger = !matches;
    if (conflictingLedger) result.warnings.push('Ledger identity is unavailable or belongs to a different plan; task status and related artifacts are unavailable');
    result.plan = { file, ledger: matches ? ledger : null, tasks: taskRows(file, body) };
    for (const task of result.plan.tasks) if (task.question) result.questions.push({ question: task.question, source: ledger });
    const reportDirs = [...new Set([path.join(root, `.${namespace}/sdd`, slug), path.join(roots.ledgerRoot, slug)])];
    for (const dir of conflictingLedger ? [] : reportDirs) {
      const files = attempt('Reports', () => names(dir)) || [];
      for (const name of files.filter(name => /(?:review|report|judge|gate).*\.(?:md|json|txt)$/i.test(name)).slice(0, MAX_ITEMS)) {
        const file = full(path.join(dir, name));
        if (attempt('Report', () => fs.statSync(file).isFile())) result.reports.push(file);
      }
    }
    result.reports = [...new Set(result.reports)];
  } else {
    const dir = path.join(roots.docsRoot, 'plans');
    result.plans = (attempt('Plans', () => names(dir)) || []).filter(name => name.endsWith('.md') && name !== 'completed.md' && attempt('Plan', () => fs.statSync(path.join(dir, name)).isFile())).slice(0, MAX_ITEMS).map(name => full(path.join(dir, name)));
  }
  const handoffs = (attempt('Handoffs', () => names(roots.handoffDir)) || []).filter(name => name.endsWith('.md') && handoffKey(name.slice(0, -3)) && (!slug || name === `${slug}.md`)).slice(0, MAX_ITEMS).map(name => full(path.join(roots.handoffDir, name)));
  if (slug && !conflictingLedger) handoffs.unshift(full(path.join(roots.ledgerRoot, slug, 'handoff.md')));
  const seenQuestions = new Set(result.questions.map(item => item.question.trim()));
  for (const file of conflictingLedger ? [] : [...new Set(handoffs)]) {
    const body = attempt('Handoff', () => text(file));
    if (body === null) continue;
    result.handoffs.push(file);
    for (const question of questions(body)) {
      if (!seenQuestions.has(question.trim())) result.questions.push({ question, source: file });
      seenQuestions.add(question.trim());
    }
  }

  // Only our controller records for this repository and checkout. Project no
  // approval tokens, responses, command payloads, or arbitrary controller fields.
  if (fs.existsSync(fileURLToPath(new URL('../codex-auto', import.meta.url)))) {
    const key = crypto.createHash('sha256').update(planPrimaryRoot(root)).digest('hex').slice(0, 24);
    const dir = path.join(native(process.env.HOME || os.homedir()), `.${namespace}`, 'codex-runs', key);
    for (const id of (attempt('Runs', () => names(dir)) || []).filter(name => /^[a-f0-9]{24}$/.test(name)).slice(0, MAX_ITEMS)) {
      attempt(`Run ${id}`, () => {
        const data = JSON.parse(text(path.join(dir, id, 'state.json')));
        if (!data || data.version !== 1 || data.id !== id || typeof data.cwd !== 'string' || !same(data.cwd, root)) return;
        if (result.plan && !same(data.planFile || data.artifact || '', result.plan.file)) return;
        const run = { id, status: clean(data.status), updatedAt: data.updatedAt || null, awaitingApproval: !!data.pending && data.pending.method !== 'item/tool/requestUserInput' };
        result.runs.push(run);
        const explicitQuestions = Array.isArray(data.openQuestions);
        const open = explicitQuestions ? data.openQuestions : data.pending?.method === 'item/tool/requestUserInput' ? [data.pending.params] : [];
        for (const group of open) for (const q of (Array.isArray(group?.questions) ? group.questions : [])) {
          if (typeof q?.question === 'string') result.questions.push({ question: q.question, source: `run ${id}`,
            ...(typeof q.header === 'string' ? { header: q.header } : {}),
            ...(Array.isArray(q.options) ? { options: q.options.filter(o => typeof o?.label === 'string').map(o => ({ label: o.label, ...(typeof o.description === 'string' ? { description: o.description } : {}) })) } : {}),
          });
        }
        if (!explicitQuestions && !open.length && data.last?.status === 'blocked' && typeof data.last.next === 'string') result.questions.push({ question: data.last.next, source: `run ${id}` });
      }, 'unreadable or malformed controller record');
    }
  }
  return result;
}

function selectionPath(root, threadId) {
  if (typeof threadId !== 'string' || !threadId.trim() || threadId.length > 256) throw new Error('a native thread ID is required');
  const key = crypto.createHash('sha256').update(threadId).digest('hex').slice(0, 32);
  return path.join(root, `.${namespace}`, 'statusline', `${key}.json`);
}

function selectedPlan(root, threadId) {
  const file = selectionPath(root, threadId);
  const body = text(file);
  if (body === null) return undefined;
  let data;
  try { data = JSON.parse(body); } catch { throw new Error('invalid statusline plan selection'); }
  if (data?.version !== 1 || data.threadId !== threadId || !same(data.root, root) || typeof data.plan !== 'string') throw new Error('invalid statusline plan selection');
  return data.plan;
}

export function selectPlan(plan, threadId) {
  const data = snapshot(plan || undefined);
  const root = fs.realpathSync(data.repository.root);
  const file = selectionPath(root, threadId);
  let dir = root;
  for (const part of [`.${namespace}`, 'statusline']) {
    dir = path.join(dir, part);
    if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('refusing statusline directory symlink');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const ignore = path.join(dir, '.gitignore');
  if (fs.lstatSync(ignore, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('refusing statusline ignore symlink');
  try { fs.writeFileSync(ignore, '*\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const tracked = spawnFound('git', ['-C', root, 'ls-files', '--error-unmatch', '--', file], { encoding: 'utf8' });
  const ignored = spawnFound('git', ['-C', root, 'check-ignore', '-q', '--', file], { encoding: 'utf8' });
  if (tracked.status !== 1 || ignored.status !== 0) throw new Error('statusline selection must be ignored and untracked');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('refusing statusline selection that is not a regular file');
  if (!plan) { fs.rmSync(file, { force: true }); return { selected: null, threadId }; }
  const temporary = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, root, threadId, plan: data.plan.file }) + '\n', { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
  return { selected: data.plan.file, threadId };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let plan, thread;
    const args = process.argv.slice(2);
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--plan' && plan === undefined && args[i + 1]) plan = args[++i];
      else if (args[i] === '--thread' && thread === undefined && args[i + 1]) thread = args[++i];
      else throw new Error('invalid snapshot arguments');
    }
    console.log(JSON.stringify(snapshot(plan, thread)));
  } catch { console.error('workflow state unavailable'); process.exitCode = 2; }
}
