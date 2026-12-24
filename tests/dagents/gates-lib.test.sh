#!/usr/bin/env bash
# lib/gates.sh is the one parser of the gates manifest: the scripts that select
# and run gates and the suite that checks the template read a manifest through
# it, so they cannot disagree about what a gate holds.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"

. "$P/scripts/lib/gates.sh"

M="$TMP/gates.md"
cat > "$M" <<'EOF'
# Gates

Prose before the first gate. Command: `not a gate's field`

## 1. Unit
Command: `node a.mjs`
Green: exit 0
Evidence: exit
Tier: task

## 2. With setup
Setup: `unset X`
Command: `node b.mjs`
Green: exit 0
Evidence: exit
Tier: task
Paths: plugins/x/* docs/*.md
Budget: 60s

## 3. Branch gate
Setup:
```sh
export A=1
export B=2
```
Command: node c.mjs \
  --all
Green: `0 failed`
Tier: branch
CI: validate.yml scope=slice from={base}

## 4. Other repository
Command: `node d.mjs`
Green: exit 0
Tier: task
Repo: ../other
Why: the `d` tool reads ../other

## 5. Screenshot
Command: `node e.mjs`
Green: nothing clipped
Tier: task
Evidence: image
Teardown: `rm -f x`

```markdown
A skeleton, inside a fence so no reader takes it for a gate.

## 6. <title>
Command: `<what to run>`
Green: <what proves it passed>
```
EOF

# applies FILE N [PATH ...] — the exit of gates_applies with those paths on stdin.
applies() {
  local file="$1" n="$2"
  shift 2
  if [ $# -gt 0 ]; then printf '%s\n' "$@"; fi | gates_applies "$file" "$n"
  echo $?
}

# unscriptable FILE N — what gates_unscriptable prints, then its exit.
unscriptable() {
  local out code
  out=$(gates_unscriptable "$1" "$2")
  code=$?
  printf '%s|%s' "$out" "$code"
}

check "gates_numbers lists every gate" "$(gates_numbers "$M" | tr '\n' ' ')" "1 2 3 4 5 "

check "gates_field reads the three value forms: a backticked line" \
  "$(gates_field "$M" 1 Command)" "node a.mjs"
check "gates_field reads the three value forms: a fenced block" \
  "$(gates_field "$M" 3 Setup)" "export A=1
export B=2"
check "gates_field reads the three value forms: a continuation" \
  "$(gates_field "$M" 3 Command)" 'node c.mjs \
--all'
check "gates_field reads the three value forms: a plain line" \
  "$(gates_field "$M" 3 CI)" "validate.yml scope=slice from={base}"
check "gates_field reads the three value forms: inner backticks stay" \
  "$(gates_field "$M" 4 Why)" 'the `d` tool reads ../other'
check "gates_field reads the three value forms: a missing field prints nothing" \
  "$(gates_field "$M" 1 Paths)" ""
check "gates_field reads the three value forms: a field of another gate is not read" \
  "$(gates_field "$M" 4 Setup)" ""
check "gates_field reads the three value forms: a gate the manifest lacks prints nothing" \
  "$(gates_field "$M" 6 Command)" ""

tr -d '\r' < "$M" | awk '{ printf "%s\r\n", $0 }' > "$TMP/crlf.md"
check "gates_field reads the three value forms: a manifest with CRLF line ends" \
  "$(gates_field "$TMP/crlf.md" 2 Command)|$(gates_field "$TMP/crlf.md" 3 Setup)" "node b.mjs|export A=1
export B=2"

check "gates_command joins Setup and Command" "$(gates_command "$M" 2)" "unset X && node b.mjs"
check "gates_command joins Setup and Command: a gate with no Setup" "$(gates_command "$M" 1)" "node a.mjs"
check "gates_command joins Setup and Command: a fenced Setup" "$(gates_command "$M" 3)" 'export A=1
export B=2 && node c.mjs \
--all'

check "gates_applies matches by Paths: a star crosses a slash" \
  "$(applies "$M" 2 plugins/x/scripts/lib/a.sh)" "0"
check "gates_applies matches by Paths: no pattern matches" \
  "$(applies "$M" 2 plugins/y/a.sh)" "1"
check "gates_applies matches by Paths: the second pattern" \
  "$(applies "$M" 2 docs/a.md)" "0"
check "gates_applies matches by Paths: one path of several" \
  "$(applies "$M" 2 plugins/y/a.sh src/b.js docs/a.md)" "0"
check "gates_applies matches by Paths: no path" \
  "$(applies "$M" 2)" "1"
check "gates_applies matches by Paths: a gate with no Paths applies" \
  "$(applies "$M" 1 plugins/y/a.sh)" "0"
check "gates_applies matches by Paths: a gate with no Paths applies to no path" \
  "$(applies "$M" 1)" "0"

mkdir -p "$TMP/glob/docs"
: > "$TMP/glob/docs/here.md"
check "gates_applies matches by Paths: a pattern is never expanded against the working directory" \
  "$(cd "$TMP/glob" && applies "$M" 2 docs/elsewhere.md)" "0"

cat > "$TMP/evidence.md" <<'EOF'
# Gates

## 1. Read the output
Command: `node a.mjs`
Green: `0 failed`
Evidence: output

## 2. Backticked
Command: `node b.mjs`
Green: exit 0
Evidence: `exit`
EOF

check "gates_unscriptable names the blocking field: Repo" "$(unscriptable "$M" 4)" "Repo|0"
check "gates_unscriptable names the blocking field: Teardown before Evidence" \
  "$(unscriptable "$M" 5)" "Teardown|0"
check "gates_unscriptable names the blocking field: Evidence output" \
  "$(unscriptable "$TMP/evidence.md" 1)" "Evidence|0"
check "gates_unscriptable names the blocking field: no Evidence line is output" \
  "$(unscriptable "$M" 3)" "Evidence|0"
check "gates_unscriptable names the blocking field: a scriptable gate" \
  "$(unscriptable "$M" 1)" "|1"
check "gates_unscriptable names the blocking field: a scriptable gate with Setup and Paths" \
  "$(unscriptable "$M" 2)" "|1"
check "gates_unscriptable names the blocking field: a backticked exit" \
  "$(unscriptable "$TMP/evidence.md" 2)" "|1"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
