import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { snapshot, selectPlan } from './codex-statusline-state.mjs';

const namespace = 'dagents';
const URI = `ui://${namespace}/statusline`;
const worker = fileURLToPath(new URL('./codex-statusline-state.mjs', import.meta.url));
const execute = promisify(execFile);
const clean = (value, max = 80) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max) : '';
const finite = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const text = value => ({ type: 'text', children: [value] });
const badge = (value, color = 'secondary') => ({ type: 'badge', props: { color }, children: [value] });
const TOOL = { name: 'statusline', title: `${namespace} cockpit`, description: `Display ${namespace} workflow and Codex session information in the native footer.`,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true },
  _meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: URI }] } } };

export function render(state, workflow) {
  const thread = state?.thread;
  const first = [badge(namespace, 'info')], second = [];
  if (!workflow) first.push(badge('Workflow unavailable', 'warning'));
  else {
    if (workflow.plan) {
      const tasks = workflow.plan.tasks;
      first.push(text(clean(path.basename(workflow.plan.file, '.md'), 48)));
      first.push(text(`Tasks ${tasks.filter(t => t.state === 'complete').length}/${tasks.length} complete`));
      const active = tasks.find(t => t.state === 'blocked') || tasks.find(t => t.state === 'waiting') || tasks.find(t => t.state === 'awaiting-review') || tasks.find(t => t.state === 'in-progress');
      const labels = { blocked: 'Blocked', waiting: 'Waiting', 'awaiting-review': 'Awaiting review', 'in-progress': 'In progress' };
      if (active) first.push(badge(`Task ${clean(active.id)}: ${labels[active.state]}`, active.state === 'blocked' ? 'danger' : active.state === 'waiting' ? 'warning' : 'info'));
      else if (tasks.length && tasks.every(t => t.state === 'complete')) first.push(badge('Tasks complete', 'success'));
      else first.push(text('Progress unrecorded'));
      first.push(text(`${workflow.reports.length} report${workflow.reports.length === 1 ? '' : 's'}`));
    } else first.push(text('No plan selected'));
    const questions = workflow.questions.length;
    first.push(badge(`${questions} question${questions === 1 ? '' : 's'}`, questions ? 'warning' : 'secondary'));
    const approvals = workflow.runs.filter(r => r.awaitingApproval).length;
    if (approvals) first.push(badge(`${approvals} approval${approvals === 1 ? '' : 's'} pending`, 'warning'));
    if (workflow.warnings.length) first.push(badge('Some data unavailable', 'warning'));
  }
  second.push(text(clean(thread?.model?.display_name) || 'Model unavailable'));
  if (clean(thread?.agent?.state)) second.push(text(clean(thread.agent.state)));
  const context = thread?.usage?.context?.used_percentage;
  second.push(text(finite(context) ? `Context ${Math.round(context)}%` : 'Context unavailable'));
  if (workflow) {
    second.push(text(clean(workflow.repository.branch) || `Detached ${clean(workflow.repository.head, 8)}`));
    second.push(text(`Changed ${workflow.repository.changedFiles ?? 'unavailable'}`));
  }
  const limits = Array.isArray(state?.account?.rate_limits) ? state.account.rate_limits.slice(0, 2) : [];
  for (const limit of limits) {
    for (const [key, fallback] of [['primary_limit', 'Primary'], ['secondary_limit', 'Secondary']]) {
      const window = limit?.[key];
      if (!finite(window?.used_percent)) continue;
      const label = window.window_minutes === 300 ? '5h' : window.window_minutes === 10080 ? 'Weekly' : clean(limit.limit_name, 20) || fallback;
      second.push(text(`${label} ${Math.round(window.used_percent)}% used`));
    }
  }
  // Pin rich layout to the verified 0.175 contract; older/unknown clients get text.
  const version = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(state?.app?.cli_version || '');
  if (!version || (+version[1] === 0 && +version[2] < 175)) return [first, second].map(row => row.map(item => item.children.join('')).join(' · ')).join('\n');
  return { type: 'col', props: { gap: 0 }, children: [first, second].map(children => ({ type: 'row', props: { gap: 2, wrap: 'wrap' }, children })) };
}

async function workflowFor(state) {
  const cwd = state?.thread?.workspace?.cwd, thread = state?.thread?.id;
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || typeof thread !== 'string' || !thread || thread.length > 256) return null;
  try {
    // A separate process bounds each read and resets Git/store caches between
    // refreshes and thread changes. Never use the MCP server's startup cwd.
    // PWD goes with it: on Windows the readers trust the caller's, which may name the folder Codex started in.
    const { stdout } = await execute(process.execPath, [worker, '--thread', thread], { cwd, env: { ...process.env, PWD: cwd }, timeout: 2200, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
    return JSON.parse(stdout);
  } catch { return null; }
}

class RpcError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function respond(method, params) {
  switch (method) {
    case 'initialize': return { protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {} }, serverInfo: { name: `${namespace}-statusline`, version: '1.0.0' } };
    case 'ping': return {};
    case 'tools/list': return { tools: [TOOL] };
    case 'tools/call':
      if (params?.name !== TOOL.name) throw new RpcError(-32602, 'Unknown tool');
      return { content: [{ type: 'text', text: `Select ${namespace} cockpit through /statusline. The footer is read-only; answer questions in the conversation.` }] };
    case 'resources/list': return { resources: [{ name: 'footer', uri: URI, mimeType: 'application/json' }] };
    case 'resources/templates/list': return { resourceTemplates: [] };
    case 'resources/read': {
      if (params?.uri !== URI) throw new RpcError(-32602, 'Unknown resource URI');
      const state = params?._meta?.['com.openai/codex-statusline-state'];
      return { contents: [{ uri: URI, mimeType: 'application/json', text: JSON.stringify(render(state, await workflowFor(state))) }] };
    }
    default: throw new RpcError(-32601, 'Method not found');
  }
}

function serve() {
  let buffer = '', discarding = false, active = 0;
  const limit = 256 * 1024;
  const send = response => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...response }) + '\n');
  async function line(value) {
    let request;
    try { request = JSON.parse(value); } catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    if (!request || Array.isArray(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string' || (Object.hasOwn(request, 'id') && request.id !== null && typeof request.id !== 'string' && typeof request.id !== 'number')) {
      send({ id: null, error: { code: -32600, message: 'Invalid request' } }); return;
    }
    if (!Object.hasOwn(request, 'id')) return;
    const id = request.id;
    if (active >= 4) { send({ id, error: { code: -32000, message: 'Provider busy' } }); return; }
    active++;
    try { send({ id, result: await respond(request.method, request.params) }); }
    catch (error) { send({ id, error: { code: error instanceof RpcError ? error.code : -32603, message: error instanceof RpcError ? error.message : 'Provider unavailable' } }); }
    finally { active--; }
  }
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    for (const part of chunk.match(/[^\n]*\n|[^\n]+$/g) || []) {
      const ended = part.endsWith('\n');
      if (!discarding) buffer += part;
      if (Buffer.byteLength(buffer) > limit) { buffer = ''; discarding = true; }
      if (ended) {
        if (discarding) send({ id: null, error: { code: -32600, message: 'Request too large' } });
        else if (buffer.trim()) void line(buffer);
        buffer = ''; discarding = false;
      }
    }
  });
  process.stdout.on('error', error => { if (error.code === 'EPIPE') process.exit(0); else throw error; });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (!args.length || (args.length === 1 && args[0] === '--stdio')) serve();
    else {
      let mode, plan, thread = process.env.CODEX_THREAD_ID || process.env.CODEX_SESSION_ID;
      for (let i = 0; i < args.length; i++) {
        if (['--json', '--clear-plan', '--select-plan'].includes(args[i]) && !mode) { mode = args[i]; if (mode === '--select-plan') plan = args[++i]; }
        else if (args[i] === '--plan' && plan === undefined && args[i + 1] && !args[i + 1].startsWith('--')) plan = args[++i];
        else if (args[i] === '--thread' && args[i + 1]) thread = args[++i];
        else throw new Error('invalid arguments');
      }
      if (!mode || (mode === '--clear-plan' && plan !== undefined) || (mode === '--select-plan' && (!plan || plan.startsWith('--')))) throw new Error('usage: codex-statusline [--stdio | --json [--plan FILE] | --select-plan FILE | --clear-plan] [--thread ID]');
      console.log(JSON.stringify(mode === '--json' ? snapshot(plan, thread) : selectPlan(mode === '--clear-plan' ? null : plan, thread), null, 2));
    }
  } catch (error) { console.error(`codex-statusline: ${error.message}`); process.exitCode = 2; }
}
