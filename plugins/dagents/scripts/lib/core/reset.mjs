// registerReset(fn) and resetForTest(): a module that keeps state between
// calls registers a function that returns it to its first value, so a test
// that runs main() in process sees what a fresh process would.
//
// Written in syntax an old node parses, as entry.mjs is: run.mjs loads it
// before the version check.
const resets = [];

export function registerReset(fn) {
  resets.push(fn);
}

export function resetForTest() {
  for (let i = 0; i < resets.length; i++) resets[i]();
}
