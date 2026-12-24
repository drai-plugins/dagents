// Node entry of the ported dagents commands: node entry.mjs <name> [args...]
// runs main(args) of ./<name>.mjs and exits with the number it resolves.
//
// Written in syntax an old node parses (no optional chaining, no nullish
// coalescing, nothing awaited at the top level), so a node below the floor
// reaches the version check instead of failing on a syntax error.
//
// DAGENTS_NODE_VERSION_FOR_TEST and DAGENTS_CORE_DIR_FOR_TEST are test seams read
// from the environment: unset, they change nothing. Whoever can set them can
// already run code through PATH, NODE_OPTIONS or DAGENTS_FLOCK.
//
// node entry.mjs hook <name> runs main(args) of ./hooks/<name>.mjs. Below the
// floor it prints nothing and exits 0: a hook must not fail the host's turn.
// An unknown hook exits 1, never 2, which Claude Code reads as a Stop block.
//
// DAGENTS_SPAWN_LOG_FOR_TEST names a file that gets one JSON line per child
// process started through node:child_process.
import { appendFileSync, existsSync } from 'fs';
import { createRequire } from 'module';
import { resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { reportInternalError, runEntry } from './run.mjs';

const FLOOR = 22;
const name = process.argv[2];
const args = process.argv.slice(3);

// A wrapper that set MSYS_NO_PATHCONV for node's own arguments saved the
// caller's value here: the ports mimic what the caller's shell passes on.
const pathconvWas = process.env.DAGENTS_PATHCONV_WAS;
if (pathconvWas !== undefined) {
  delete process.env.DAGENTS_PATHCONV_WAS;
  if (pathconvWas.indexOf('set:') === 0) process.env.MSYS_NO_PATHCONV = pathconvWas.slice(4);
  else delete process.env.MSYS_NO_PATHCONV;
}

// A reader that closes early (status | head -n 1) ends the shell silently
// through SIGPIPE, status 141; node would print an unhandled EPIPE instead.
process.stdout.on('error', function (error) {
  if (error && error.code === 'EPIPE') process.exit(141);
  throw error;
});

// next-step's caller reads its stdout, so its refusals go to both streams.
function fail(line, code) {
  process.stderr.write(line + '\n');
  if (name === 'next-step') process.stdout.write(line + '\n');
  process.exitCode = code;
}

// The outermost call logs: exec calls execFile, which another wrapper would
// log a second time.
function logSpawns(file) {
  const require = createRequire(import.meta.url);
  const childProcess = require('child_process');
  let depth = 0;
  ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'fork', 'exec', 'execSync'].forEach(function (api) {
    const original = childProcess[api];
    childProcess[api] = function () {
      if (depth === 0) {
        const record = api === 'exec' || api === 'execSync'
          ? { api: api, command: arguments[0] }
          : { api: api, file: arguments[0], args: Array.isArray(arguments[1]) ? arguments[1] : [] };
        appendFileSync(file, JSON.stringify(record) + '\n');
      }
      depth++;
      try {
        return original.apply(this, arguments);
      } finally {
        depth--;
      }
    };
  });
  require('module').syncBuiltinESMExports();
}

function runModule(label, file, moduleArgs) {
  // An absolute D:/x/y.mjs given to import() reads d: as a URL scheme.
  import(pathToFileURL(file).href)
    .then(function (module) { return runEntry(label, module.main, moduleArgs); })
    .then(function (code) { process.exitCode = code; })
    .catch(function (error) { process.exitCode = reportInternalError(label, error); });
}

const version = process.env.DAGENTS_NODE_VERSION_FOR_TEST || process.versions.node;
const spawnLog = process.env.DAGENTS_SPAWN_LOG_FOR_TEST;
const dir = process.env.DAGENTS_CORE_DIR_FOR_TEST || fileURLToPath(new URL('.', import.meta.url));
if (Number(version.split('.')[0]) < FLOOR) {
  if (name !== 'hook') fail(name + ': node ' + FLOOR + ' or newer is required (found ' + version + ')', 2);
} else {
  if (spawnLog) logSpawns(spawnLog);
  if (name === 'hook') {
    const hookName = args[0] === undefined ? '' : args[0];
    const file = resolve(dir, 'hooks', hookName + '.mjs');
    if (!/^[a-z-]+$/.test(hookName) || !existsSync(file)) {
      process.stderr.write('dagents hook: unknown hook ' + hookName + '\n');
      process.exitCode = 1;
    } else {
      runModule('dagents hook ' + hookName, file, args.slice(1));
    }
  } else {
    runModule(name, resolve(dir, name + '.mjs'), args);
  }
}
