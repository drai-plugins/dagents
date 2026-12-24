#!/usr/bin/env bash
# Words in the skills that did harm, and must not come back: a `$1` that Claude
# Code replaces with an argument, an order to keep todos on models that have no
# todo tool, false statements about Codex, and samples that get copied. And the
# few rules that a run needs at the one step that reads them.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
cd "$P" || exit 2
# part FILE FIRST LAST: the lines from the heading FIRST up to the heading LAST.
part() { FIRST=$2 LAST=$3 awk '{ sub(/\r$/, "") } index($0, ENVIRON["FIRST"]) == 1 { on = 1; print; next } index($0, ENVIRON["LAST"]) == 1 { on = 0 } on' "$1"; }
has() { grep -qF -- "$1" && echo yes || echo no; }

check "no SKILL.md holds a \$ followed by a digit" "$(grep -nE '\$[0-9]' skills/*/SKILL.md)" ""

# Capital TODO is the placeholder a plan must not hold; "A todo list" is
# brainstorming's example of a small app.
check "one sentence names a todo tool, and it orders nothing" \
  "$(grep -rnE '\b[Tt]odos?\b' skills reference agents commands --include='*.md' | grep -v 'brainstorming/SKILL.md:[0-9]*:implementation. A todo list, ' | cut -d: -f1,3-)" \
  "skills/using-dagents/SKILL.md:- With a todo tool, you may mirror the ledger there."

codex=$(tr '\n' ' ' < skills/using-dagents/references/codex-tools.md; cat ../../README.md ../../docs/*.md | tr '\n' ' ')
check "Codex users are asked for no multi_agent setting" "$(has 'multi_agent' <<<"$codex")" "no"
check "nothing says that Codex itself has no hooks" "$(grep -oE 'Codex (runs|has) no [A-Za-z-]+ hook' <<<"$codex")" ""

task=$(part skills/writing-plans/SKILL.md '## Task Structure' '## Assign an implementer')
check "the sample task names a file by its path, with no line numbers" "$(grep -E '^- (Create|Modify|Test):.*:[0-9]' <<<"$task")" ""
check "the sample commit prescribes no style" "$(grep -E 'git commit -m "[a-z]+(\(.*\))?!?:' <<<"$task")" ""

for f in requesting-code-review/references/code-reviewer.md subagent-driven-development/references/task-reviewer-prompt.md subagent-driven-development/references/group-reviewer-prompt.md; do
  check "$(basename "$f"): silence of the spec excuses no fault" \
    "$(part "skills/$f" '    ## Where the Spec Is Silent' '    ## ' | tr -s ' \n' ' ' | has 'silence is not permission')" "yes"
done

pr=$(part skills/finishing-a-development-branch/references/execute-choice.md '### Option 2' '### The review record')
check "a pull request says what is left open" "$(has '## Left open' <<<"$pr")" "yes"
check "a pull request carries the rulings" "$(has 'Ruling:' <<<"$pr")" "yes"

fix=$(part skills/systematic-debugging/SKILL.md '### Phase 4' '## Red Flags')
check "debugging looks for the same fault elsewhere" "$(has 'git grep' <<<"$fix")" "yes"
check "debugging tests what failed fixes had in common" "$(has 'all assumed' <<<"$fix")" "yes"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
