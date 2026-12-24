#!/usr/bin/env bash
# The Auto run sentinel lines the Stop hook reads, as the execution skills and auto-run.md tell a session to write them.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID DAGENTS_BUDGET CLAUDE_PROJECT_DIR

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
names() { # names <label> <file> <text>
  check "$1" "$(grep -qF -- "$3" "$2" && echo yes || echo no)" "yes"
}

for skill in subagent-driven-development executing-plans; do
  F="$P/skills/$skill/SKILL.md"
  names "$skill: a handoff ends the turn on the clearing line" "$F" '`Auto run: clearing` as its last line'
done
R="$P/reference/auto-run.md"
names "auto-run.md: the clearing line" "$R" '- `Auto run: clearing` after `scripts/auto-run clear` exits 0;'
names "auto-run.md: the switching line" "$R" '- `Auto run: switching` after `scripts/auto-run switch` exits 0.'
check "auto-run.md: two sentinel lines end a turn" "$(grep -c '^- `Auto run: ' "$R")" "2"
clears=$(awk '/^## Clears/ { f = 1; next } f && /^## / { exit } f' "$R" | tr '\n' ' ' | tr -s ' ')
check "auto-run.md: §Clears gives a handoff its skill, clear and sentinel" \
  "$(grep -cF 'run dagents:handoff, then `scripts/auto-run clear`, and end the turn on `Auto run: clearing`' <<<"$clears")" "1"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
