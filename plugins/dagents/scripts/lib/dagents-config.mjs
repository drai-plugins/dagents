// dagents's settings: their schema (config/schema.mjs), the values in
// ~/.dagents/config.json, and the environment variable a key names, which wins
// over both. A key whose target is `claude` lives in Claude's own user settings
// file instead, and this module is its only writer. The first command on a
// machine imports the pre-2.0 settings once.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import SCHEMA, { RETIRED, isValidValue, listNames, resolveStored } from "../../config/schema.mjs";
import { acquireLock } from "./home-lock.mjs";

export class SettingError extends Error {}

const USAGE = "usage: dagents-config get KEY | get --json | set KEY VALUE | unset KEY | claude-restore JSON | drop-snapshot SESSION | workflow | repair [--auto] [--dry-run] [--report FILE]";

function homeOf(env) {
  return env.HOME || os.homedir();
}

export function configPath(env = process.env) {
  return path.join(homeOf(env), ".dagents", "config.json");
}

const HOME_LOCK_WAIT_MS = 10000;

// Runs `change` holding the lock every writer of a file in ~/.dagents
// (config.json, stores.json) takes across its read, merge and replace, so two
// sessions changing different keys never drop each other's change. A holder
// keeps it for milliseconds, so a wait that long means it is stuck.
export function withHomeLock(env, change, Busy = Error, waitMs = HOME_LOCK_WAIT_MS) {
  return withLock(path.join(homeOf(env), ".dagents", ".lock"), change, Busy, waitMs);
}

function withLock(dir, change, Busy, waitMs = HOME_LOCK_WAIT_MS) {
  const deadline = Date.now() + waitMs;
  let release;
  while (!(release = acquireLock(dir))) {
    if (Date.now() >= deadline) throw new Busy(`another dagents process has held ${dir} for ${waitMs / 1000} s; if none is running, remove it`);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
  }
  try {
    return change();
  } finally {
    release();
  }
}

// A value as the file holds it: exactly the schema's type.
export const isValid = isValidValue;

// A value as a command line or an environment variable spells it; undefined when it does not fit.
export function fromText(spec, text) {
  const value = spec.type === "boolean" ? (text === "true" ? true : text === "false" ? false : undefined)
    : spec.type === "number" ? (/^[0-9]+$/.test(text) ? Number(text) : undefined)
    : text;
  return value !== undefined && isValid(spec, value) ? value : undefined;
}

// The file's object, or null when it does not exist. Anything else unreadable throws.
export function readFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`${file} is not valid JSON; fix or remove it`);
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`${file} must hold a JSON object`);
  return data;
}

// Replaces a file in one rename, keeping the mode it had: Claude's settings
// file may be private, and a temporary file would otherwise take the umask's.
// Run as root (sudo, a container), it keeps the owner and group too, or the
// rename would hand the user's file to root.
function writeFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let mode;
  let owner;
  try {
    const stat = fs.statSync(file);
    mode = stat.mode & 0o777;
    owner = { uid: stat.uid, gid: stat.gid };
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const temp = `${file}.${process.pid}.tmp`;
  try {
    // Created with the mode it will keep, so the contents are never readable
    // more widely than the file they replace; chmod then undoes the umask.
    fs.rmSync(temp, { force: true });
    fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, mode === undefined ? undefined : { mode });
    if (owner && process.getuid?.() === 0) fs.chownSync(temp, owner.uid, owner.gid);
    if (mode !== undefined) fs.chmodSync(temp, mode);
    fs.renameSync(temp, file);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function claudeDir(env) {
  return env.CLAUDE_CONFIG_DIR || path.join(homeOf(env), ".claude");
}

export function claudeSettingsPath(env = process.env) {
  return path.join(claudeDir(env), "settings.json");
}

// Claude's user settings as far as they can be read: a file that cannot be
// parsed is warned about and read as empty, so the dagents keys still resolve.
function claudeValues(env, warn) {
  try {
    return readFile(claudeSettingsPath(env)) ?? {};
  } catch (error) {
    warn(error.message);
    return {};
  }
}

const MAX_LINK_HOPS = 40;

// The file a write lands on: where a symlink points, even when that
// destination does not exist yet, so a rename never replaces the link itself.
// A dangling chain is followed link by link to its first missing path.
function realTarget(file) {
  try {
    return fs.realpathSync(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let target = file;
  for (let hop = 0; hop <= MAX_LINK_HOPS; hop++) {
    let link;
    try {
      link = fs.readlinkSync(target);
    } catch {
      return target;
    }
    target = path.resolve(path.dirname(target), link);
  }
  throw new Error(`${file}: more than ${MAX_LINK_HOPS} symbolic links`);
}

// Changes one key of Claude's user settings and nothing else; `undefined`
// removes it. The write goes to the file a symlink points at, so a settings
// file kept in a dotfiles repository stays a link. A file that is not a JSON
// object throws before anything is written.
function writeClaude(env, key, value) {
  writeClaudeKeys(env, [[key, value]]);
}

// Every dagents writer of one Claude settings file holds a lock named for the
// file the write lands on, so two sessions saving different keys at once
// cannot drop each other's.
function writeClaudeKeys(env, entries) {
  const file = realTarget(claudeSettingsPath(env));
  const name = `claude-${crypto.createHash("sha256").update(file).digest("hex").slice(0, 16)}`;
  withLock(path.join(homeOf(env), ".dagents", ".locks", name), () => {
    const data = readFile(file) ?? {};
    for (const [key, value] of entries) {
      if (value === undefined) delete data[key];
      else data[key] = value;
    }
    holdForTest(env);
    writeFile(file, data);
  }, Error);
}

// A test seam: DAGENTS_CLAUDE_WRITE_DELAY_MS, a positive integer, holds a
// Claude settings write that long between its read and its write, so a test
// can make two writers overlap. Unset, nothing waits.
function holdForTest(env) {
  const text = env.DAGENTS_CLAUDE_WRITE_DELAY_MS ?? "";
  if (!/^[1-9][0-9]*$/.test(text)) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(text));
}

// What /model and /effort save as the user's defaults. An auto run's cleared
// session runs both, and the cockpit puts the saved values back afterwards.
const RESTORABLE = ["model", "modelSettings", "effortLevel"];

// claude-restore JSON — sets each named key of Claude's user settings to its
// value, removing a key whose value is null, in one write.
export function restoreClaude(text, env = process.env) {
  let values;
  try {
    values = JSON.parse(text);
  } catch {
    throw new SettingError("claude-restore takes a JSON object");
  }
  if (values === null || typeof values !== "object" || Array.isArray(values)) {
    throw new SettingError("claude-restore takes a JSON object");
  }
  for (const key of Object.keys(values)) {
    if (!RESTORABLE.includes(key)) throw new SettingError(`claude-restore restores only ${RESTORABLE.join(", ")}, not ${key}`);
  }
  writeClaudeKeys(env, Object.entries(values).map(([key, value]) => [key, value === null ? undefined : value]));
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

// drop-snapshot SESSION — deletes the model switch snapshot the cockpit saved
// for that session before /model, a missing one included: a mod cannot delete.
export function dropSnapshot(session, env = process.env) {
  const name = `${session.replace(/[^A-Za-z0-9]/g, "-")}.json`;
  fs.rmSync(path.join(homeOf(env), ".claude", "dagents", "sessions", "saved-defaults", name), { force: true });
}

function need(key) {
  if (!Object.hasOwn(SCHEMA, key)) throw new SettingError(`unknown setting ${key}`);
  return SCHEMA[key];
}

export function resolve(env = process.env, warn = message => process.stderr.write(`dagents-config: ${message}\n`)) {
  const file = configPath(env);
  const data = readFile(file) ?? {};
  let claude;
  const values = {};
  for (const [key, spec] of Object.entries(SCHEMA)) {
    if (spec.target === "claude") {
      claude ??= claudeValues(env, warn);
      if (Object.hasOwn(claude, key)) {
        if (isValid(spec, claude[key])) { values[key] = claude[key]; continue; }
        warn(`${key} in ${claudeSettingsPath(env)} is not valid; ignored`);
      }
      values[key] = spec.default;
      continue;
    }
    const raw = spec.env === undefined ? undefined : env[spec.env];
    if (raw !== undefined && raw !== "") {
      const value = fromText(spec, raw);
      if (value !== undefined) { values[key] = value; continue; }
      warn(`${spec.env}=${raw} is not a valid ${key}; ignored`);
    }
    if (key in data && !isValid(spec, data[key])) {
      const reading = resolveStored(key, spec, data);
      warn(`${key} in ${file} is not valid; ${reading === spec.default ? "ignored" : `read as ${reading}`}`);
    }
    values[key] = resolveStored(key, spec, data);
  }
  return values;
}

// The settings problem line, in place of the settings line, when the file
// exists and does not parse to a JSON object; null otherwise. A file that
// cannot be read at all is left to readFile, which says why.
function brokenFileLine(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    const data = JSON.parse(text);
    if (data && typeof data === "object" && !Array.isArray(data)) return null;
  } catch {
    // Not JSON: the problem line below.
  }
  return `dagents: ${file} is not a JSON object; every setting reads its default and notifyOn reads none until it parses`;
}

// One line naming the skill-enforced keys that differ from their defaults, for
// the session-start hook and the skills; empty when every one is at its default.
export function workflowLine(env = process.env) {
  const broken = brokenFileLine(configPath(env));
  if (broken) return broken;
  const values = resolve(env, () => {});
  const parts = Object.entries(SCHEMA)
    .filter(([key, spec]) => spec.enforcedBy === "skill" && values[key] !== spec.default)
    .map(([key]) => `${key}=${values[key]}`);
  return parts.length === 0 ? "" : `dagents settings in force (each replaces the matching question or default in the skills): ${parts.join("; ")}`;
}

export function setValue(key, text, env = process.env) {
  const spec = need(key);
  const value = fromText(spec, text);
  if (value === undefined) throw new SettingError(`${text} is not a valid ${key}`);
  if (spec.target === "claude") {
    // 0 on a floored key means "unset"; any other value is written as given,
    // a default included, because Claude's own default is not ours to assume.
    writeClaude(env, key, spec.floor !== undefined && value === 0 ? undefined : value);
    return value;
  }
  const file = configPath(env);
  withHomeLock(env, () => {
    const data = readFile(file) ?? {};
    if (value === spec.default && !spec.keepDefault) delete data[key];
    else data[key] = value;
    writeFile(file, data);
  });
  return value;
}

export function unsetValue(key, env = process.env) {
  const spec = need(key);
  if (spec.target === "claude") { writeClaude(env, key, undefined); return; }
  const file = configPath(env);
  withHomeLock(env, () => {
    const data = readFile(file) ?? {};
    delete data[key];
    writeFile(file, data);
  });
}

// Once per machine, while ~/.dagents/config.json does not exist: dr-cockpit's
// options from the Claude settings file. The old file stays in place.
export function importLegacy(env = process.env) {
  const file = configPath(env);
  if (fs.existsSync(file)) return false;
  const data = {};
  const options = readJson(claudeSettingsPath(env))?.pluginConfigs?.["dr-cockpit@darkraise"]?.options;
  if (options && typeof options === "object") {
    for (const [key, spec] of Object.entries(SCHEMA)) {
      if (spec.target === "dagents" && key in options && isValid(spec, options[key]) && options[key] !== spec.default) data[key] = options[key];
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.import`;
  fs.writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`);
  try {
    // A hard link creates the file only if nobody did first, so of two first
    // runs at once exactly one import lands, whole.
    fs.linkSync(temp, file);
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

// Session start waits this long for the settings lock, the doctor the usual 10 s.
const AUTO_LOCK_WAIT_MS = 2000;
const BACKUPS_KEPT = 5;

class LockBusy extends Error {}

// A path under the home directory as the owner writes it, ~/…; any other as is.
function shown(file, env) {
  const relative = path.relative(path.resolve(homeOf(env)), path.resolve(file));
  if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return file;
  return `~/${relative.split(path.sep).join("/")}`;
}

function pluginVersion() {
  const manifest = fileURLToPath(new URL("../../.claude-plugin/plugin.json", import.meta.url));
  return JSON.parse(fs.readFileSync(manifest, "utf8")).version;
}

// Copies the file to <file>.<epoch>.bak with its mode, never over an existing
// backup. The epoch starts past the newest backup's: repairs within one second
// run ahead of the clock, and a name freed by the prune below them would make
// the new backup the oldest, pruned at once. The caller holds the settings lock.
function backUp(file) {
  const stat = fs.statSync(file);
  const newest = backupsOf(file)[0]?.epoch ?? 0;
  for (let epoch = Math.max(Math.floor(Date.now() / 1000), newest + 1); ; epoch += 1) {
    const backup = `${file}.${epoch}.bak`;
    try {
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code === "EEXIST") continue;
      throw error;
    }
    fs.chmodSync(backup, stat.mode & 0o777);
    if (process.getuid?.() === 0) fs.chownSync(backup, stat.uid, stat.gid);
    pruneBackups(file);
    return backup;
  }
}

// The file's backups, newest (highest epoch, as a number) first.
function backupsOf(file) {
  const prefix = `${path.basename(file)}.`;
  return fs.readdirSync(path.dirname(file))
    .filter(name => name.startsWith(prefix) && /^[0-9]+\.bak$/.test(name.slice(prefix.length)))
    .map(name => ({ name, epoch: Number(name.slice(prefix.length, -".bak".length)) }))
    // A hand-made name at 2^53 - 1 or past it is no backup of ours: from there
    // epoch + 1 is no longer exact, and backUp would retry one taken name forever.
    .filter(({ epoch }) => epoch < Number.MAX_SAFE_INTEGER)
    .sort((a, b) => b.epoch - a.epoch);
}

function pruneBackups(file) {
  for (const { name } of backupsOf(file).slice(BACKUPS_KEPT)) fs.rmSync(path.join(path.dirname(file), name), { force: true });
}

function writeReport(target, data) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.tmp.${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(data)}\n`);
  fs.renameSync(temp, target);
}

// The settings file's problems, each as one change to make, or as a left line
// under --auto, which removes nothing but retired keys: a key unknown here may
// be a newer dagents's, and the doctor's preview asks before it goes.
function planRepair(data, auto, cf, leave) {
  const next = { ...data };
  const changes = [];
  for (const [key, value] of Object.entries(data)) {
    if (key === "darkmem") continue;
    if (RETIRED.includes(key)) {
      delete next[key];
      changes.push({ key, what: `removed ${key} (retired)` });
      continue;
    }
    const spec = Object.hasOwn(SCHEMA, key) ? SCHEMA[key] : undefined;
    if (spec === undefined) {
      if (auto) leave(`left: ${key} in ${cf} is not a dagents setting — run /dagents:doctor`);
      else { delete next[key]; changes.push({ key, what: `removed ${key} (not a setting)`, newer: true, unknownKey: true }); }
      continue;
    }
    if (isValidValue(spec, value)) continue;
    const list = listNames(spec, value);
    if (auto) {
      leave(list === undefined
        ? `left: ${key} in ${cf} is not valid — run /dagents:doctor`
        : `left: ${key} in ${cf}: unknown ${list.unknown.join(", ")} — run /dagents:doctor`);
      continue;
    }
    const newer = list !== undefined || spec.type === "enum";
    const reading = resolveStored(key, spec, data);
    // A keepDefault key's absence means something of its own, which a
    // written default would erase.
    if (spec.keepDefault || reading === spec.default) {
      delete next[key];
      changes.push({ key, what: `${key}: removed invalid ${JSON.stringify(value)} (default applies)`, newer });
    } else {
      next[key] = reading;
      const what = list !== undefined && list.known.join(",") === reading
        ? `${key}: dropped ${list.unknown.join(", ")}`
        : `${key}: ${JSON.stringify(value)} → ${JSON.stringify(reading)}`;
      changes.push({ key, what, newer });
    }
  }
  return { next, changes };
}

// repair [--auto] [--dry-run] [--report FILE]: removes retired keys, and
// outside --auto every other problem, so that the values in force stay the
// same. Returns the exit status: 0 nothing left, 1 a left line printed.
export function repair({ auto = false, dryRun = false, report } = {}, env = process.env, out = process.stdout) {
  const file = configPath(env);
  const cf = shown(file, env);
  let left = 0;
  const say = line => out.write(`${line}\n`);
  const leave = line => { say(line); left += 1; };
  if (!auto) {
    for (const spec of Object.values(SCHEMA)) {
      const raw = spec.env === undefined ? undefined : env[spec.env];
      if (raw !== undefined && raw !== "" && fromText(spec, raw) === undefined) leave(`left: ${spec.env}=${raw} is not valid — unset it in your shell profile`);
    }
  }
  const run = () => {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      // Under --auto the session's settings line already says it.
      if (!auto) leave(`left: ${cf} is not a JSON object — fix or move aside ${cf}`);
      return;
    }
    const { next, changes } = planRepair(data, auto, cf, leave);
    if (changes.length === 0) return;
    if (dryRun) {
      const version = changes.some(change => change.newer && !auto) ? pluginVersion() : "";
      for (const change of changes) {
        say(!change.newer || auto
          ? `would fix: ${change.what}`
          : change.unknownKey
            ? `would fix: remove ${change.key} — not a setting of dagents ${version}; a newer dagents may have written it`
            : `would fix: ${change.what} — dagents ${version} does not know this value; a newer dagents may have written it`);
      }
      return;
    }
    const backup = backUp(file);
    writeFile(file, next);
    for (const change of changes) say(`fixed: ${change.what} — backup ${shown(backup, env)}`);
    if (report) writeReport(report, { at: Math.floor(Date.now() / 1000), count: changes.length, backup, keys: changes.map(change => change.key) });
  };
  // Exit 1 promises a left line, and the doctor reads only stdout, so an
  // unexpected failure (unreadable file, failed backup or write) says so there.
  try {
    if (!fs.existsSync(file) || dryRun) run();
    else withHomeLock(env, run, LockBusy, auto ? AUTO_LOCK_WAIT_MS : HOME_LOCK_WAIT_MS);
  } catch (error) {
    leave(error instanceof LockBusy
      ? `left: ${cf} is busy — run /dagents:doctor`
      : `left: settings could not run: ${String(error.message).split("\n")[0]}`);
  }
  return left === 0 ? 0 : 1;
}

function repairOptions(args) {
  const options = { auto: false, dryRun: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--auto") options.auto = true;
    else if (args[i] === "--dry-run") options.dryRun = true;
    else if (args[i] === "--report" && args[i + 1]) options.report = args[++i];
    else return null;
  }
  return options;
}

export function main(argv, env = process.env, out = process.stdout) {
  const [command, ...rest] = argv;
  try {
    // A script reading one setting must not be what creates the settings
    // file, nor may a repair, whose dry run promises to change nothing.
    if (!env.DAGENTS_NO_IMPORT && command !== "repair") importLegacy(env);
    if (command === "get" && rest.length === 1 && rest[0] === "--json") {
      out.write(`${JSON.stringify(resolve(env))}\n`);
      return 0;
    }
    if (command === "get" && rest.length === 1) {
      need(rest[0]);
      out.write(`${resolve(env)[rest[0]]}\n`);
      return 0;
    }
    if (command === "set" && rest.length === 2) { setValue(rest[0], rest[1], env); return 0; }
    if (command === "unset" && rest.length === 1) { unsetValue(rest[0], env); return 0; }
    if (command === "claude-restore" && rest.length === 1) { restoreClaude(rest[0], env); return 0; }
    if (command === "drop-snapshot" && rest.length === 1) { dropSnapshot(rest[0], env); return 0; }
    const repairWith = command === "repair" ? repairOptions(rest) : null;
    if (repairWith) return repair(repairWith, env, out);
    if (command === "workflow" && rest.length === 0) {
      const line = workflowLine(env);
      if (line) out.write(`${line}\n`);
      return 0;
    }
    process.stderr.write(`${USAGE}\n`);
    return 2;
  } catch (error) {
    process.stderr.write(`dagents-config: ${error.message}\n`);
    return error instanceof SettingError ? 2 : 1;
  }
}

// Node resolves a module's symbolic links, argv[1] is not, so compare real paths.
function isMain() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  process.exitCode = main(process.argv.slice(2));
}
