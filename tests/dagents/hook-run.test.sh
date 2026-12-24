#!/usr/bin/env bash
# The run_hook helpers run a hooks.json registration as Claude Code runs it:
# stdin in, stdout, stderr and the status out.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/hook-run.sh"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
PLUGIN="$HERE/fixtures/hook-run-plugin"

out=$(printf payload | HOOK_RUN_ROOT=$PLUGIN run_hook echo 2>"$TMP/err"); status=$?
check "run_hook: stdout passes through" "$out" "payload"
check "run_hook: stderr passes through" "$(cat "$TMP/err")" "err"
check "run_hook: the status passes through" "$status" "3"

out=$(HOOK_RUN_ROOT=$PLUGIN run_hook nope 2>"$TMP/err" </dev/null); status=$?
check "run_hook: no registration prints nothing on stdout" "$out" ""
check "run_hook: no registration names the hook" "$(cat "$TMP/err")" "run_hook: no registration for nope"
check "run_hook: no registration exits 2" "$status" "2"

run_hook nope 2>"$TMP/err" </dev/null; status=$?
check "run_hook: the default root is the plugin" "$(cat "$TMP/err"):$status" "run_hook: no registration for nope:2"

js='import(require("url").pathToFileURL(process.argv[1]).href).then((m) => {
  const env = { HOOK_RUN_ROOT: process.argv[2] };
  process.stdout.write(JSON.stringify([m.runHook("echo", { input: "payload", env }), m.runHook("nope", { env })]));
});'
out=$(node -e "$js" "$HERE/fixtures/hook-run.mjs" "$PLUGIN")
check "runHook: the echo hook" "$(jq -c '.[0]' <<<"$out" | tr -d '\r')" '{"status":3,"stdout":"payload","stderr":"err"}'
check "runHook: no registration" "$(jq -c '.[1]' <<<"$out" | tr -d '\r')" '{"status":2,"stdout":"","stderr":"run_hook: no registration for nope\n"}'

printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
