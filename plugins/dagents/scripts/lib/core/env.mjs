// dagents' names, its home, its clock and the test seams lib/seams.sh also
// honours. The seam variables are read on every call, as the shell reads them.
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const naming = Object.freeze({ plugin: 'dagents', stateDir: '.dagents', envPrefix: 'DAGENTS', locksDir: 'dagents/locks' });

export function home() {
  return process.env.HOME || os.homedir();
}

// DAGENTS_NOW when set, as dr_now.
export function now() {
  const fixed = process.env.DAGENTS_NOW;
  return fixed ? Number(fixed) : Math.floor(Date.now() / 1000);
}

// tr -c 'A-Za-z0-9' '-'. GNU tr (Linux, Git Bash) replaces each byte; BSD tr
// on macOS replaces each character when the locale (LC_ALL, then LC_CTYPE,
// then LANG) is UTF-8, each byte otherwise.
export function trAlnum(s) {
  const text = String(s);
  const locale = process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || '';
  if (process.platform === 'darwin' && /utf-?8/i.test(locale)) return text.replace(/[^A-Za-z0-9]/gu, '-');
  return Buffer.from(text, 'utf8').toString('latin1').replace(/[^A-Za-z0-9]/g, '-');
}

export function isoNow() {
  return new Date(now() * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const pad2 = (n) => String(n).padStart(2, '0');

// jq's localtime | strftime("%H:%M") for epoch SECS. jq.exe on Git Bash reads
// TZ as the Windows C runtime does, not as an IANA zone: three characters of
// name, hours west (optionally :mm[:ss]), and any text after that turns on
// daylight time by US rules, so "Asia/Kathmandu" reads as UTC.
export function localHm(secs) {
  const tz = process.env.TZ;
  if (process.platform === 'win32' && tz) {
    const local = new Date((secs - crtWest(tz, secs)) * 1000);
    return `${pad2(local.getUTCHours())}:${pad2(local.getUTCMinutes())}`;
  }
  const date = new Date(secs * 1000);
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

// Seconds west of UTC at SECS under the C runtime's reading of TZ.
function crtWest(tz, secs) {
  const atol = (s) => {
    const m = /^\s*([+-]?)([0-9]*)/.exec(s);
    return (m[1] === '-' ? -1 : 1) * Number(m[2] || 0);
  };
  let rest = tz.slice(3);
  const negative = rest[0] === '-';
  if (negative) rest = rest.slice(1);
  let west = atol(rest) * 3600;
  rest = rest.replace(/^[+0-9]*/, '');
  if (rest[0] === ':') {
    rest = rest.slice(1);
    west += atol(rest) * 60;
    rest = rest.replace(/^[0-9]*/, '');
    if (rest[0] === ':') {
      rest = rest.slice(1);
      west += atol(rest);
      rest = rest.replace(/^[0-9]*/, '');
    }
  }
  if (negative) west = -west;
  return rest !== '' && usDaylight(secs - west) ? west - 3600 : west;
}

// Whether standard local time STD (epoch seconds) falls in US daylight time:
// from 02:00 standard on its first day to 01:00 standard on its last.
function usDaylight(std) {
  const year = new Date(std * 1000).getUTCFullYear();
  const sunday = (month, nth) => {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + 7 * (nth - 1);
  };
  const last = (month) => {
    const end = new Date(Date.UTC(year, month + 1, 0));
    return end.getUTCDate() - end.getUTCDay();
  };
  const [startMonth, startDay, endMonth, endDay] = year >= 2007 ? [2, sunday(2, 2), 10, sunday(10, 1)]
    : year >= 1987 ? [3, sunday(3, 1), 9, last(9)] : [3, last(3), 9, last(9)];
  const start = Date.UTC(year, startMonth, startDay, 2) / 1000;
  const end = Date.UTC(year, endMonth, endDay, 1) / 1000;
  return std >= start && std < end;
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));

// dr_pause: at the point DAGENTS_PAUSE_AT names, create POINT.reached in
// DAGENTS_PAUSE_DIR and wait for POINT.go there, 600 polls of 50 ms at most.
export function pause(point) {
  const at = process.env.DAGENTS_PAUSE_AT;
  const dir = process.env.DAGENTS_PAUSE_DIR;
  if (!at || at !== point || !dir) return;
  try {
    mkdirSync(dir, { recursive: true });
  } catch {}
  try {
    writeFileSync(path.join(dir, `${point}.reached`), '');
  } catch {
    return;
  }
  const go = path.join(dir, `${point}.go`);
  for (let i = 0; i < 600 && !existsSync(go); i++) Atomics.wait(sleeper, 0, 0, 50);
}

// dr_fail_at: true when DAGENTS_FAIL_AT names the point, whose read then
// fails as a failed jq or awk read does in the shell; at `lock`, every lock
// fails to be taken (locked in lock.mjs).
export function failAt(point) {
  const at = process.env.DAGENTS_FAIL_AT;
  return Boolean(at) && at === point;
}

// DAGENTS_TRACE_FOR_TEST names a file that gets WORD on its own line, so a test
// sees which reads and decisions a hook made.
export function trace(word) {
  const file = process.env.DAGENTS_TRACE_FOR_TEST;
  if (file) appendFileSync(file, `${word}\n`);
}
