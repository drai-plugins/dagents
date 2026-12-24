// Stub of the plugin's broker lifecycle module. The reaper in codex-client.mjs
// drives these, so the stub records every call and lets a suite script whether
// a broker session exists at all.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

function log(entry) {
  const file = process.env.STUB_EVENT_LOG;
  if (!file) return;
  try {
    fs.appendFileSync(file, `${entry}\n`);
  } catch {
    // A test that cannot write its own log will fail on the assertion instead.
  }
}

export const PID_FILE_ENV = "CODEX_COMPANION_APP_SERVER_PID_FILE";
export const LOG_FILE_ENV = "CODEX_COMPANION_APP_SERVER_LOG_FILE";

// The client asks once, before the turn, whether a broker it must not touch
// already exists. Later loads return the post-turn session unless
// STUB_NO_BROKER is set, so a suite can still script the session away.
let loads = 0;

export function loadBrokerSession() {
  log("loadBrokerSession");
  loads += 1;
  let pid = 2147483647; // Absent PID for simulated sessions; never signalled by the fixture.
  if (loads > 1 && process.env.STUB_REAL_BROKER_PATH) {
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 45000)"], { detached: true, stdio: "ignore" });
    child.unref();
    pid = child.pid;
    fs.writeFileSync(process.env.STUB_REAL_BROKER_PATH, String(pid));
  } else if (process.env.STUB_SURVIVOR_PID) {
    pid = Number(process.env.STUB_SURVIVOR_PID);
  }
  const session = { endpoint: "stub-endpoint", pidFile: "stub.pid", logFile: "stub.log", sessionDir: "stub-dir", pid };
  if (loads === 1) {
    // The pre-turn probe.
    return process.env.STUB_PRE_EXISTING === "1" ? session : null;
  }
  if (process.env.STUB_BROKER_BARRIER) {
    session.endpoint = fs.readFileSync(path.join(process.env.CLAUDE_PLUGIN_DATA, "fixture-owner"), "utf8");
  }
  if (process.env.STUB_RECOVERY_FILES) {
    const dir = path.join(process.env.CLAUDE_PLUGIN_DATA, "recovery");
    fs.mkdirSync(dir, { recursive: true });
    Object.assign(session, {
      endpoint: path.join(dir, "socket"), pidFile: path.join(dir, "broker.pid"),
      logFile: path.join(dir, "broker.log"), sessionDir: dir
    });
    fs.writeFileSync(session.endpoint, "listener");
    fs.writeFileSync(session.pidFile, String(pid));
    fs.writeFileSync(session.logFile, "diagnostic");
  }
  return process.env.STUB_NO_BROKER === "1" ? null : session;
}

// The real sendBrokerShutdown resolves undefined (broker-lifecycle.mjs:43-57):
// it reports nothing about whether the broker died. The stub returns undefined
// too, so no caller can be written against a truthiness that does not exist.
// STUB_SHUTDOWN_FAILS leaves the session visible to a later loadBrokerSession;
// the client tears down after every shutdown regardless, because the real
// broker never removes its session file.
export async function sendBrokerShutdown(endpoint) {
  log(`sendBrokerShutdown ${endpoint}`);
  if (process.env.STUB_BROKER_BARRIER) log(`broker-owner ${endpoint === String(process.pid)}`);
  if (process.env.STUB_SHUTDOWN_FAILS === "1") throw new Error("stub: shutdown failed");
  process.env.STUB_NO_BROKER = "1";
}

export function teardownBrokerSession({ pid, killProcess, endpoint, pidFile, logFile } = {}) {
  log(`teardownBrokerSession ${pid ?? "-"}`);
  if (process.env.STUB_REAL_BROKER_PATH) killProcess?.(pid);
  // The official teardown removes these even when its kill callback failed.
  if (process.env.STUB_RECOVERY_FILES) {
    for (const file of [endpoint, pidFile, logFile]) fs.rmSync(file, { force: true });
  }
  if (process.env.STUB_TEARDOWN_FAILS === "1") throw new Error("stub: teardown failed");
}

export function clearBrokerSession() {
  log("clearBrokerSession");
}
