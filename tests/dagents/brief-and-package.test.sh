#!/usr/bin/env bash
# Wrong input never becomes a wrong brief or an empty review: a task ends where
# the plan's own notes begin, an open code fence and a missing task are errors
# that leave the last brief alone, and a review package needs commits to show.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../plugins/dagents/scripts"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export GIT_CONFIG_NOSYSTEM=1 TZ=UTC
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
unset CLAUDE_CODE_SESSION_ID

R="$TMP/r"
git init -q -b main "$R"
cd "$R"
mkdir -p docs
cat > docs/plan.md <<'PLAN'
# Demo Implementation Plan

## Global Constraints

- Bash only.

## Phase one

### Task 1: First thing

**Files:**
- Create: `a.txt`

#### Detail

```md
## a heading in a fence
```

still task 1

## Phase two

### Task 2: Second thing

**Files:**
- Create: `b.txt`

## Notes for the reviewer

for the reviewer only
PLAN
git add -A && git commit -qm base
git switch -q -c work
BASE=$(git rev-parse HEAD)
run() { out=$(bash "$SCRIPTS/$1" "${@:2}" 2>&1); rc=$?; }

# --- the brief ---
run task-brief docs/plan.md 2 "$TMP/b2.md"
check "a brief ends where a higher heading begins" "$rc:$(grep -c 'reviewer' "$TMP/b2.md")" "0:0"
run task-brief docs/plan.md 1 "$TMP/b1.md"
check "a brief keeps its lower headings and what a fence holds" \
  "$rc:$(grep -cxE '#### Detail|## a heading in a fence|still task 1' "$TMP/b1.md"):$(grep -c 'Phase two' "$TMP/b1.md")" "0:3:0"
shell=$(. "$SCRIPTS/lib/plan.sh"; plan_task_text docs/plan.md 1; echo --; plan_task_text docs/plan.md 2)
module=$(node --input-type=module -e '
  const { planTaskText } = await import(process.argv[1]);  // portability: ok — the argument is a file URL
  for (const n of ["1", "2"]) console.log((n === "2" ? "--\n" : "") + planTaskText("docs/plan.md", n).join("\n"));
' "$(node -p 'require("node:url").pathToFileURL(process.argv[1]).href' "$(cd "$SCRIPTS" && { pwd -W 2>/dev/null || pwd; })/lib/core/plan.mjs")" | tr -d '\r')
check "the shell and the module read the same task text" "$module" "$shell"

printf 'keep\n' > "$TMP/b8.md"
run task-brief docs/plan.md 8 "$TMP/b8.md"
check "a missing task exits 3 and leaves the last brief alone" "$rc:$(cat "$TMP/b8.md"):$(find "$TMP" -maxdepth 1 -name 'b8*' | wc -l | tr -d ' ')" "3:keep:1"

awk '/^```md/ { print; next } /^```$/ { next } { print }' docs/plan.md > docs/open.md
printf 'keep\n' > "$TMP/open.md"
run task-brief docs/open.md 1 "$TMP/open.md"
check "an open fence: the brief exits 2 and nothing is written" "$rc:$(cat "$TMP/open.md")" "2:keep"
has "an open fence: the brief names its line" "$out" "the code fence opened on line 16 is never closed"
git add docs/open.md && git commit -qm open
run task-step start docs/open.md 1
check "an open fence: task-step start exits 2" "$rc" "2"
has "an open fence: task-step start names it" "$out" "the code fence opened on line 16 is never closed"
run plan-lint docs/open.md
has "an open fence: plan-lint reports it" "$out" "ERROR header: the code fence opened on line 16 is never closed"
run plan-lint docs/plan.md
check "notes after the last task are no finding" "$(grep -c 'belong' <<<"$out")" "0"
sed 's/^for the reviewer only$/- [ ] **Step 2: Do more**/' docs/plan.md > docs/cut.md
run plan-lint docs/cut.md
has "task steps under a higher heading: plan-lint reports them" "$out" \
  "ERROR Task 2: ends at \"## Notes for the reviewer\"; the steps below that heading belong to no task"

# --- the review package ---
run review-package docs/plan.md HEAD HEAD "$TMP/p.diff"
check "a package of no commits exits 3 and writes nothing" "$rc:$([ -e "$TMP/p.diff" ] && echo written || echo none)" "3:none"
has "a package of no commits says so" "$out" "no commit in"
git switch -q -c side "$BASE" && printf 's\n' > s.txt && git add s.txt && git commit -qm side
run review-package docs/plan.md work HEAD "$TMP/p.diff"
check "a package whose BASE is on another branch exits 3" "$rc:$([ -e "$TMP/p.diff" ] && echo written || echo none)" "3:none"
has "a package whose BASE is on another branch says so" "$out" "is not an ancestor of"
run review-package docs/plan.md "$BASE" HEAD "$TMP/p.diff"
check "a package of one commit is written" "$rc:$(grep -c 's.txt' "$TMP/p.diff" | sed 's/[1-9][0-9]*/yes/')" "0:yes"

# --- a task whose agent committed nothing here ---
bash "$SCRIPTS/task-step" start docs/plan.md 1 >/dev/null 2>&1
run task-step review docs/plan.md 1
check "task-step review: no commit since the base exits 6" "$rc" "6"
has "task-step review: says what to look for" "$out" "Task 1 has no commit since its base"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
