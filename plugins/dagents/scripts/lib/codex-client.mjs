// The one new seam between dagents and the official codex plugin.
//
// Usage: node codex-client.mjs <plugin-root>   (request JSON on stdin)
// Prints one JSON result object on stdout and always exits 0: the caller is
// bash, which owns the argv contract, the status line and the exit code, and it
// must be able to read a result rather than infer one from a signal.
//
// <plugin-root> is already vetted. scripts/codex-plugin resolved it for the
// active profile and enforced the version allowlist; nothing here re-checks
// that, and nothing here names the codex executable.
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const EMPTY = {
  ok: false, turnStatus: null, threadId: null, turnId: null, finalMessage: null,
  refusal: false, quota: false, timedOut: false, interrupted: false,
  reaped: false, reason: null, stderr: ""
};

// Classified from the result's own error, never from the transcript. The old
// bash runners searched captured stderr, where a review that merely quoted a
// refusal message read as a refusal: a 2026-09-14 --kind final run left 10,590
// stderr lines carrying 20 false matches.
const REFUSAL = /(unsupported|unknown|invalid|not (supported|available|found)).*(model|effort)|(model|effort).*(unsupported|unknown|invalid|not (supported|available|found))/i;
const QUOTA = /usage limit|rate[ _-]limit(?:[ _-](?:reached|exceeded))?\b/i;

function classify(message = "") {
  if (!message) return { refusal: false, quota: false };
  if (QUOTA.test(message)) return { refusal: false, quota: true };
  if (REFUSAL.test(message)) return { refusal: true, quota: false };
  return { refusal: false, quota: false };
}

// A broker can also wrap a socket failure (and quoted diagnostics) in a
// generic server error. Invalid-parameter errors identify the rejected RPC;
// for other codes require a directly reported model, effort or limit error.
function classifyRpcError(error) {
  if (!Number.isInteger(error?.rpcCode)) return classify();
  const message = String(error.message ?? "").split("\n", 1)[0].trim();
  const modelError = /^(?:(?:unsupported|unknown|invalid|requested|selected) )?(?:model|(?:reasoning )?effort)\b/i;
  const namedModel = /^the (?:['"`][^'"`]+['"`] )?model\b/i;
  const limitError = /^(?:you(?:'ve| have) (?:hit|reached|exceeded) (?:your |the )?)?(?:usage limit|rate[ _-]limit(?:[ _-](?:reached|exceeded))?)\b/i;
  if (error.rpcCode === -32602 || modelError.test(message) || namedModel.test(message) || limitError.test(message)) {
    return classify(message);
  }
  return classify();
}

// The shutdown RPC settles only on the broker's reply, an error or a close
// (broker-lifecycle.mjs:43-57). A broker whose listener accepts but whose event
// loop is wedged does none of those, and this runs before the result is
// printed, so it is bounded the way the deadline interrupt is.
const SHUTDOWN_GRACE_MS = 5000;

// Awaited at every call site, and it never resolves: the process ends inside the
// write callback instead. A bare write followed by process.exit truncates a long
// finalMessage, because a write to a pipe is asynchronous on Windows and every
// result now travels this path. Returning normally is not an option either -
// nothing after an emit may run.
let reapContext = null;
let privateData = null;
let emitting = false;
// Set once the turn request goes out: a failure before it leaves no turn behind.
let turnSent = false;
let turnTerminal = false;
let turnCallSettled = false;

async function emit(fields) {
  // A signal and the pending turn can settle together. Only the first path
  // may tear down the broker and publish the evidence.
  if (emitting) return new Promise(() => {});
  emitting = true;
  let reaped = false;
  let keepBrokerData = false;
  if (reapContext) {
    const { lifecycle, cwd } = reapContext;
    reapContext = null;
    try {
      const stopped = await reap(lifecycle, cwd);
      reaped = stopped === true;
      keepBrokerData = stopped === false;
    } catch {
      keepBrokerData = true;
    }
  }
  if (keepBrokerData) fields.brokerData = privateData;
  else if (privateData) {
    try { fs.rmSync(privateData, { recursive: true, force: true }); } catch {}
  }
  process.stdout.write(`${JSON.stringify({ ...EMPTY, ...fields, reaped, turnSent, turnTerminal: turnTerminal && turnCallSettled })}\n`, () => process.exit(0));
  return new Promise(() => {});
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function parseRequest(raw) {
  let req;
  try {
    req = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!req || typeof req !== "object") return null;
  if (typeof req.cwd !== "string" || req.cwd === "") return null;
  if (req.op !== "turn" && req.op !== "auth") return null;
  return req;
}

async function loadPlugin(root) {
  return import(pathToFileURL(path.join(root, "scripts", "lib", "codex.mjs")).href);
}

// runAppServerTurn connects without disableBroker, so it spawns a detached
// broker when none is running. The plugin's own SessionEnd hook owns that
// daemon, and that hook does not run in a profile where the plugin is not
// enabled - which is the profile this plugin is developed in. So every run
// shuts down the broker it caused to exist, or it leaks one per run.
async function reap(lifecycle, cwd) {
  const session = lifecycle.loadBrokerSession(cwd);
  if (!session) return null; // Direct transport, or no broker ever started.
  if (!Number.isSafeInteger(session.pid) || session.pid <= 1) return false;

  let grace;
  try {
    await Promise.race([
      lifecycle.sendBrokerShutdown(session.endpoint),
      new Promise((resolve) => { grace = setTimeout(resolve, SHUTDOWN_GRACE_MS); })
    ]);
  } catch {
    // A failed shutdown can still be recovered by terminating the private tree.
  } finally {
    clearTimeout(grace);
  }

  // The detached Unix broker and its app-server share a process group.
  // Teardown unlinks even a live endpoint; only invoke it after verifying exit.
  const windows = process.platform === "win32";
  const gone = () => processAbsent(session.pid) && (windows || processAbsent(-session.pid));
  if (await waitForExit(gone, 500)) {
    // On Windows a graceful broker removes its pid file after appClient.close().
    if (windows) {
      if (!session.pidFile) return false;
      try { fs.statSync(session.pidFile); return false; }
      catch (error) { if (error?.code !== "ENOENT") return false; }
    }
  } else {
    if (windows) {
      const result = spawnSync("taskkill", ["/F", "/T", "/PID", String(session.pid)], {
        stdio: "ignore", timeout: SHUTDOWN_GRACE_MS
      });
      if (result.error || result.status !== 0) return false;
    } else {
      try { process.kill(-session.pid, "SIGTERM"); }
      catch (error) { if (error?.code !== "ESRCH") return false; }
    }
    if (!await waitForExit(gone, SHUTDOWN_GRACE_MS)) return false;
  }
  lifecycle.teardownBrokerSession(session);
  lifecycle.clearBrokerSession(cwd);
  return true;
}

function processAbsent(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error?.code === "ESRCH";
  }
}

async function waitForExit(gone, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!gone()) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

async function main() {
  const root = process.argv[2];
  if (!root) await emit({ reason: "bad-request", stderr: "a plugin root is required" });

  const req = parseRequest(await readStdin());
  if (!req) await emit({ reason: "bad-request", stderr: "the request is not a valid turn or auth object" });

  // The official plugin resolves a workspace's broker under CLAUDE_PLUGIN_DATA.
  // Set the private root before importing either the auth or turn entry point.
  privateData = fs.mkdtempSync(path.join(os.tmpdir(), "dagents-codex-"));
  process.env.CLAUDE_PLUGIN_DATA = privateData;
  delete process.env.CODEX_COMPANION_APP_SERVER_ENDPOINT;
  let plugin;
  try {
    plugin = await loadPlugin(root);
  } catch (error) {
    await emit({ reason: "plugin-api", stderr: String(error?.message ?? error) });
  }

  const availability = plugin.getCodexAvailability?.(req.cwd);
  if (availability && availability.available === false) {
    await emit({ reason: "unavailable", stderr: String(availability.detail ?? "codex is unavailable") });
  }

  // If the plugin uses different storage or its lookup fails, ownership is
  // unknown. Never reap a session obtained through such a lookup.
  try {
    const lifecycle = await import(pathToFileURL(path.join(root, "scripts", "lib", "broker-lifecycle.mjs")).href);
    if (!lifecycle.loadBrokerSession(req.cwd)) reapContext = { lifecycle, cwd: req.cwd };
  } catch {
    // No verified private lifecycle API.
  }

  if (req.op === "auth") {
    try {
      // `loggedIn`, not `authenticated`: codex.mjs:831-864 is the shape.
      const status = await plugin.getCodexAuthStatus(req.cwd);
      const authed = status?.loggedIn === true;
      await emit({
        ok: authed, authed, reason: authed ? null : "logged-out",
        stderr: String(status?.detail ?? "")
      });
    } catch (error) {
      await emit({ reason: "plugin-api", authed: null, stderr: String(error?.message ?? error) });
    }
  }

  // The progress reporter is the only place a thread id and a turn id surface
  // while the turn is still running, which is what Task 3's deadline needs to
  // interrupt rather than merely abandon.
  const seen = { threadId: null, turnId: null };
  let inferred = false;
  const onProgress = (update) => {
    if (typeof update !== "object" || update === null) return;
    // withAppServer may run its callback again on a direct connection.
    // Completion and IDs from the previous attempt cannot certify that writer.
    if (update.phase === "starting" &&
        (update.message === "Starting Codex task thread." || update.message?.startsWith("Resuming thread "))) {
      seen.threadId = null;
      seen.turnId = null;
      turnTerminal = false;
      inferred = false;
    }
    if (update.phase === "finalizing") {
      if (/^Turn (completed|failed|interrupted)\.$/.test(update.message)) turnTerminal = true;
      if (update.message?.startsWith("Turn completion inferred")) inferred = true;
    }
    if (update.threadId) seen.threadId = update.threadId;
    if (update.turnId) seen.turnId = update.turnId;
  };

  let outputSchema = null;
  if (req.schemaPath) {
    try {
      outputSchema = plugin.readOutputSchema(req.schemaPath);
    } catch (error) {
      await emit({ reason: "bad-request", stderr: `cannot read output schema: ${String(error?.message ?? error)}` });
    }
  }

  const options = {
    model: req.model ?? null,
    effort: req.effort ?? null,
    prompt: req.prompt ?? "",
    sandbox: req.sandbox ?? null,
    outputSchema,
    resumeThreadId: req.resumeThreadId ?? null,
    persistThread: req.persistThread === true,
    threadName: req.threadName ?? null,
    onProgress
  };
  // Every kind runs one plain turn. runAppServerReview is never called: it reads
  // only model, threadName, target and delivery (codex.mjs:908-961), starts its
  // own read-only thread and answers in Codex's report shape, so a seat's
  // criteria prompt and output schema would be discarded. `--kind final` arrives
  // with its criteria and the branch diff already in `prompt`, composed by
  // run-codex-review.sh.
  // The deadline is ours, not coreutils timeout: on Windows `timeout` kills
  // only node and strands the app-server it spawned. Interrupting needs both
  // ids, which is why they are captured from progress above.
  const deadlineMs = Number(req.deadlineMs) > 0 ? Number(req.deadlineMs) : 600000;
  let timedOut = false;
  let interrupted = false;
  let timer = null;

  // The interrupt itself is bounded. The real interruptAppServerTurn connects
  // to the broker and awaits an initialize RPC, the turn/interrupt RPC and a
  // close, none with a timeout of its own (codex.mjs:866-906,
  // app-server.mjs:281-319), and the broker that most needs interrupting is
  // the one least likely to answer. An unanswered RPC here would leave the race
  // unsettled and this process hanging with no result for bash to read.
  const INTERRUPT_GRACE_MS = 5000;
  const interruptTurn = async () => {
    let grace = null;
    try {
      const outcome = await Promise.race([
        plugin.interruptAppServerTurn(req.cwd, {
          threadId: seen.threadId,
          turnId: seen.turnId
        }),
        new Promise((settle) => {
          grace = setTimeout(() => settle(null), INTERRUPT_GRACE_MS);
        })
      ]);
      return outcome?.interrupted === true;
    } catch {
      // An interrupt that fails leaves the reaper as the remaining recourse.
      return false;
    } finally {
      clearTimeout(grace);
    }
  };
  const expiry = new Promise((resolve) => {
    timer = setTimeout(async () => {
      timedOut = true;
      interrupted = await interruptTurn();
      resolve(null);
    }, deadlineMs);
  });
  // A stopped runner stops its turn too: interrupt it, then report, which
  // reaps the broker this run started.
  const onSignal = async (signal) => {
    clearTimeout(timer);
    const stopped = turnSent ? await interruptTurn() : false;
    await emit({
      reason: "signal", interrupted: stopped,
      threadId: seen.threadId, turnId: seen.turnId,
      stderr: `stopped by ${signal}`
    });
  };
  process.once("SIGTERM", () => onSignal("SIGTERM"));
  process.once("SIGINT", () => onSignal("SIGINT"));

  let result;
  try {
    turnSent = true;
    const turn = plugin.runAppServerTurn(req.cwd, options).then((response) => {
      // A turn/start response can already be terminal, without a progress
      // notification. The inferred turn fabricated by 1.0.6 only has id/status.
      const completed = response?.turn;
      if (!inferred && completed?.id && completed.id === response.turnId &&
          ["completed", "failed", "interrupted"].includes(completed.status) && Array.isArray(completed.items)) {
        turnTerminal = true;
      }
      return response;
    }).finally(() => {
      // An unsettled plugin call can still retry on a new transport.
      turnCallSettled = true;
    });
    result = await Promise.race([turn, expiry]);
  } catch (error) {
    clearTimeout(timer);
    const message = String(error?.message ?? error);
    const { refusal, quota } = classifyRpcError(error);
    await emit({
      reason: quota ? "quota" : refusal ? "refusal" : "plugin-api",
      refusal, quota, threadId: seen.threadId, turnId: seen.turnId, stderr: message
    });
  }
  clearTimeout(timer);

  if (timedOut) {
    await emit({
      reason: "timeout", timedOut: true, interrupted,
      threadId: seen.threadId, turnId: seen.turnId,
      stderr: "the deadline expired"
    });
  }

  const turnStatus = typeof result?.status === "number" ? result.status : null;
  const { refusal, quota } = classify(result?.error?.message);
  let reason = null;
  if (turnStatus !== 0) {
    if (quota) reason = "quota";
    else if (refusal) reason = "refusal";
    else reason = "plugin-api";
  }
  await emit({
    ok: turnStatus === 0,
    turnStatus,
    threadId: result?.threadId ?? seen.threadId,
    turnId: result?.turnId ?? seen.turnId,
    finalMessage: result?.finalMessage ?? null,
    refusal, quota, reason,
    stderr: String(result?.stderr ?? "")
  });
}

// No await here: nothing follows, and emit ends the process itself.
main().catch((error) => emit({ reason: "plugin-api", stderr: String(error?.message ?? error) }));
