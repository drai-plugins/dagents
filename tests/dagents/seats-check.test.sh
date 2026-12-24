#!/usr/bin/env bash
# seats.test.sh, the check that every seat names its model, finds a block and a
# table row that names none, and passes those that do.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN="$(cd "$HERE/../../plugins/dagents" && pwd)"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"; mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION DAGENTS_BUDGET CLAUDE_PROJECT_DIR
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

# The check runs on a copy of the skills, references and the check itself.
mk() { # mk <dir> - a copy of what the repository check scans
  mkdir -p "$1/plugins/dagents" "$1/tests/dagents"
  cp -r "$PLUGIN/skills" "$PLUGIN/reference" "$PLUGIN/README.md" "$1/plugins/dagents/"
  cp "$HERE/seats.test.sh" "$1/tests/dagents/"
}
run_seats() { (cd "$1" && timeout 120 bash tests/dagents/seats.test.sh >/dev/null 2>&1; echo $?); }
mk "$TMP/clean"
check "the repository check passes on the repository as it is" "$(run_seats "$TMP/clean")" "0"

mk "$TMP/block"
mkdir -p "$TMP/block/plugins/dagents/skills/probe"
cat > "$TMP/block/plugins/dagents/skills/probe/SKILL.md" <<'EOF'
Dispatch it:

```
Subagent (general-purpose):
  description: "Probe"
  prompt: |
    Probe it.
```
EOF
check "the repository check fails on a Subagent (general-purpose): block with no model" "$([ "$(run_seats "$TMP/block")" != 0 ] && echo fails || echo passes)" "fails"

mk "$TMP/row"
cat > "$TMP/row/plugins/dagents/reference/probe.md" <<'EOF'
| Seat | Agent | Model argument |
|---|---|---|
| Verifier | general-purpose | None |
EOF
check "the repository check fails on a Seats row with no model" "$([ "$(run_seats "$TMP/row")" != 0 ] && echo fails || echo passes)" "fails"

mk "$TMP/ok"
mkdir -p "$TMP/ok/plugins/dagents/skills/probe"
cat > "$TMP/ok/plugins/dagents/skills/probe/SKILL.md" <<'EOF'
```
Subagent (general-purpose):
  description: "Probe"
  model: sonnet
  prompt: |
    Probe it.
```

| Seat | Agent | Model argument |
|---|---|---|
| Verifier | general-purpose | `sonnet` |
EOF
check "the repository check passes a modelled block and row" "$(run_seats "$TMP/ok")" "0"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
