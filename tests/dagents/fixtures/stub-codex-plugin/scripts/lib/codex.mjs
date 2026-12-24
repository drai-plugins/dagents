// Stub of codex@openai-codex 1.0.3 scripts/lib/codex.mjs, for dagents
// tests. Behaviour is scripted by STUB_* environment variables so a suite can
// drive every branch of codex-client.mjs without a real Codex, a real account
// or a real broker.
import fs from "node:fs";
import path from "node:path";

const mode = () => process.env.STUB_MODE || "ok";

// A plugin whose import fails, as a broken upgrade would.
if (process.env.STUB_LOAD_FAILS === "1") throw new Error("stub: plugin failed to load");

function log(entry) {
  const file = process.env.STUB_EVENT_LOG;
  if (!file) return;
  try {
    fs.appendFileSync(file, `${entry}\n`);
  } catch {
    // A test that cannot write its own log will fail on the assertion instead.
  }
}

// Hold concurrent auth/turn calls until both have registered an owner in
// their plugin data root; cleanup must retrieve that invocation's endpoint.
async function registerConcurrentBroker() {
  const barrier = process.env.STUB_BROKER_BARRIER;
  if (!barrier) return;
  fs.writeFileSync(path.join(process.env.CLAUDE_PLUGIN_DATA, "fixture-owner"), String(process.pid));
  fs.writeFileSync(path.join(barrier, String(process.pid)), "");
  const deadline = Date.now() + 5000;
  while (fs.readdirSync(barrier).length < 2) {
    if (Date.now() >= deadline) throw new Error("fixture timed out waiting for the second caller");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export function getCodexAvailability() {
  if (mode() === "unavailable") {
    return { available: false, detail: "stub: codex not installed" };
  }
  return { available: true, detail: "stub: codex 0.0.0-stub" };
}

// The real plugin returns `loggedIn`, not `authenticated` (codex.mjs:831-864).
// The field name is copied from the source deliberately: a stub invented from
// the plan would let the suite pass while production reported logged-out
// forever.
export async function getCodexAuthStatus(cwd) {
  if (process.env.CODEX_COMPANION_APP_SERVER_ENDPOINT) throw new Error("inherited broker endpoint");
  log(`private-data ${process.env.CLAUDE_PLUGIN_DATA || "-"}`);
  await registerConcurrentBroker();
  log(`getCodexAuthStatus ${cwd ?? "-"}`);
  if (mode() === "throw") {
    throw new Error("stub: app-server exploded");
  }
  if (mode() === "unavailable") {
    return { available: false, loggedIn: false, detail: "stub: codex not installed", source: "availability" };
  }
  if (mode() === "logged-out") {
    return { available: true, loggedIn: false, detail: "stub: not logged in", source: "app-server" };
  }
  return { available: true, loggedIn: true, detail: "stub: logged in", source: "app-server" };
}

let completeInterruptedTurn;

export async function interruptAppServerTurn(cwd, { threadId, turnId } = {}) {
  log(`interruptAppServerTurn ${threadId || "-"} ${turnId || "-"}`);
  if (!threadId || !turnId) {
    return { attempted: false, interrupted: false, transport: null, detail: "missing threadId or turnId" };
  }
  if (process.env.STUB_INTERRUPT_FAILS === "1") {
    return { attempted: true, interrupted: false, transport: "stub", detail: "stub: interrupt refused" };
  }
  if (!process.env.STUB_ACK_ONLY) completeInterruptedTurn?.();
  return { attempted: true, interrupted: true, transport: "stub", detail: `Interrupted ${turnId}.` };
}

// STUB_REFUSE_ONCE makes only the first call refuse, so a suite can prove the
// fallback rung succeeds; STUB_MODE=refusal refuses every call, which proves
// the FAILED path instead.
//
// The count lives in a file, not in a module-level variable. run-codex-review.sh
// spawns a fresh `node` process per seat, so a module counter is back at zero on
// the fallback rung and the first call refuses again: the FALLBACK outcome would
// be unreachable and the suite would certify a path nothing runs.
let calls = 0;

function bumpCalls() {
  const file = process.env.STUB_CALL_FILE;
  if (!file) {
    calls += 1;
    return calls;
  }
  let n = 0;
  try {
    n = Number(fs.readFileSync(file, "utf8").trim()) || 0;
  } catch {
    n = 0;
  }
  n += 1;
  try {
    fs.writeFileSync(file, String(n));
  } catch {
    // A suite that cannot write its own counter fails on its assertion instead.
  }
  return n;
}

async function turn(cwd, options, label) {
  if (process.env.CODEX_COMPANION_APP_SERVER_ENDPOINT) throw new Error("inherited broker endpoint");
  log(`private-data ${process.env.CLAUDE_PLUGIN_DATA || "-"}`);
  await registerConcurrentBroker();
  const n = bumpCalls();
  if (process.env.STUB_PROMPT_LOG) fs.writeFileSync(process.env.STUB_PROMPT_LOG, options.prompt ?? "");
  log(`${label} ${options.model || "-"}/${options.effort || "-"} sandbox=${options.sandbox ?? "-"} schema=${options.outputSchema ? "yes" : "no"} resume=${options.resumeThreadId ?? "-"} persist=${options.persistThread === true}`);
  if (process.env.STUB_PID_FILE) fs.writeFileSync(process.env.STUB_PID_FILE, String(process.pid));
  let m = mode();
  if (n > 1 && process.env.STUB_SECOND_MODE) m = process.env.STUB_SECOND_MODE;
  if (process.env.STUB_REFUSE_ONCE === "1") {
    m = n === 1 ? "refusal" : (process.env.STUB_SECOND_MODE || "ok");
  }
  // A turn against a logged-out account fails at the turn, not at an auth probe:
  // getCodexAuthStatus is only reached by op:"auth". Without this branch the
  // logged-out case would return status 0 and the suite would assert nothing.
  if (m === "rpc-refusal" || m === "rpc-quota") {
    const refusal = m === "rpc-refusal";
    const message = refusal ? "unsupported model for this account" : "rate_limit_reached";
    throw Object.assign(new Error(message), { rpcCode: refusal ? -32602 : -32000 });
  }
  if (m === "rpc-transport") {
    throw Object.assign(new Error("codex app-server broker connection closed: unsupported model"), { rpcCode: -32000 });
  }
  if (m === "direct-fallback") {
    options.onProgress?.({ phase: "starting", message: "Starting Codex task thread." });
    options.onProgress?.({ phase: "finalizing", message: "Turn completed." });
    // withAppServer can reenter its callback on a direct connection.
    options.onProgress?.({ phase: "starting", message: "Starting Codex task thread." });
    throw new Error("stub: direct connection lost");
  }
  if (m === "transport-quote") throw new Error("connection closed: unsupported model");
  if (m === "logged-out") {
    return {
      status: 1, threadId: "stub-thread", turnId: "stub-turn", finalMessage: null,
      error: { message: "stream error: 401 unauthorized" }, stderr: "ERROR: 401 unauthorized\n"
    };
  }
  if (m === "unavailable") {
    throw new Error("Codex CLI is not installed or is missing required runtime support.");
  }
  if (m === "throw") {
    throw new Error("stub: app-server exploded");
  }
  // The progress reporter is how codex-client learns the ids it needs to
  // interrupt, so the stub emits them exactly as the real plugin does.
  options.onProgress?.({ message: "Thread ready (stub-thread).", phase: "starting", threadId: "stub-thread" });
  options.onProgress?.({ message: "Turn started.", phase: "running", threadId: "stub-thread", turnId: "stub-turn" });
  if (m === "signal") {
    process.emit("SIGTERM");
    await new Promise(() => {});
  }
  if (m === "hang") {
    return new Promise((resolve) => {
      completeInterruptedTurn = () => {
        options.onProgress?.({ phase: "finalizing", message: "Turn interrupted." });
        resolve({ status: 1, threadId: "stub-thread", turnId: "stub-turn" });
      };
    });
  }
  // A turn that blocks the event loop, so the client's own deadline never
  // fires and only the runner's outer timeout can stop it.
  if (m === "wedge") {
    const end = Date.now() + 600000;
    while (Date.now() < end) { /* busy */ }
  }
  // The client process dies after the turn started, printing no result.
  if (m === "die") {
    process.exit(1);
  }
  if (m === "refusal") {
    return {
      status: 1, threadId: "stub-thread", turnId: "stub-turn", finalMessage: null,
      error: { message: "unsupported model for this account" }, stderr: "ERROR: unsupported model\n"
    };
  }
  if (m === "quota") {
    return {
      status: 1, threadId: "stub-thread", turnId: "stub-turn", finalMessage: null,
      error: { message: "You've hit your usage limit." }, stderr: "ERROR: usage limit\n"
    };
  }
  // The task runner's suite pins scope validation, staging and commit, which
  // need a turn that changes the worktree. Paths are relative to cwd.
  if (process.env.STUB_WRITE_PATH) {
    fs.writeFileSync(path.join(cwd, process.env.STUB_WRITE_PATH), `${process.env.STUB_WRITE_CONTENT ?? "produced"}\n`);
  }
  if (process.env.STUB_DELETE_PATH) {
    fs.rmSync(path.join(cwd, process.env.STUB_DELETE_PATH), { force: true });
  }
  const inferred = m === "inferred";
  if (m !== "immediate") {
    options.onProgress?.({
      phase: "finalizing",
      message: inferred ? "Turn completion inferred after the main thread finished and subagent work drained." : "Turn completed."
    });
  }
  return {
    turn: { id: "stub-turn", status: "completed", ...(inferred ? {} : { items: [], error: null }) },
    status: Number(process.env.STUB_TURN_STATUS || 0),
    threadId: "stub-thread", turnId: "stub-turn",
    finalMessage: process.env.STUB_EMPTY === "1" ? "" : (process.env.STUB_FINAL_MESSAGE ?? '{"ok":true}'),
    error: null, stderr: ""
  };
}

export async function runAppServerTurn(cwd, options = {}) {
  return turn(cwd, options, "runAppServerTurn");
}

// There is deliberately no runAppServerReview here. The real one reads only
// model, threadName, target and delivery (codex.mjs:908-961) and answers in
// Codex's own report shape, so it cannot carry a seat's criteria prompt or
// output schema. codex-client.mjs never calls it, and a stub that offered it
// would let a suite certify a path production does not take.

export function parseStructuredOutput(raw, fallback = {}) {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function readOutputSchema(schemaPath) {
  return JSON.parse(fs.readFileSync(schemaPath, "utf8"));
}
