#!/usr/bin/env bash
# finish-choice next and --blocked, next-step's --kept, --complete and --launch-in blocks,
# plan-worktree, register plan-rows, plan-lint and task-step's refusal of a worktree-creating setup
# line, and the skill-size cap. The cockpit's guard is in
# cockpit/finish-and-worktree-fixes.acceptance.test.ts. ONLY="A4 A12" runs just those parts.
set -uo pipefail

PLUGIN=dagents STATE=.dagents DOCS=docs/dagents

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../plugins/$PLUGIN/scripts"
FC="$SCRIPTS/finish-choice"
NS="$SCRIPTS/next-step"
PW="$SCRIPTS/plan-worktree"
REG="$SCRIPTS/register"
LINT="$SCRIPTS/plan-lint"
TS="$SCRIPTS/task-step"
SKILLS="$HERE/../../plugins/$PLUGIN/skills"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
lacks() { # lacks <name> <haystack> <needle>
  if grep -qF -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}
want() { [ -z "${ONLY:-}" ] || [[ " $ONLY " == *" $1 "* ]]; }

TMP="$(mktemp -d)"
# With MSYS_NO_PATHCONV set, native git takes /tmp/… as a path on the drive, not Git Bash's /tmp.
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m -l "$TMP"); fi
trap 'cd / && rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
unset CLAUDE_CONFIG_DIR CLAUDE_CODE_SESSION_ID AR_SESSION DFORGE_BUDGET DAGENTS_BUDGET CLAUDE_PROJECT_DIR
export DFORGE_NO_SETTINGS=1 DAGENTS_NO_SETTINGS=1 GIT_CONFIG_NOSYSTEM=1 TZ=UTC MSYS_NO_PATHCONV=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
cd "$TMP" || exit 1

fc() { bash "$FC" "$@"; }
ns() { bash "$NS" "$@"; }
pw() { bash "$PW" "$@"; }
top() { git -C "$1" rev-parse --show-toplevel | tr -d '\r'; }
ref() { git -C "$1" show-ref --verify --quiet "refs/heads/$2" && echo present || echo gone; }
gone() { [ -e "$1" ] && echo present || echo gone; }
first() { head -n 1 <<<"$1"; }

n=0
mkrepo() { # mkrepo <dir> — a repository on main with one commit
  git init -q -b main "$1" && git -C "$1" commit -q --allow-empty -m init
}
mkplan() { # mkplan <file> <spec path> [items line] — a minimal plan
  mkdir -p "$(dirname "$1")"
  printf '# P Plan\n\n**Spec:** `%s`\n\n**Execution:** inline — `claude --model sonnet --effort high` — Task 1 scores 1\n\n## Task index\n\n1. One\n\n### Task 1: One\n\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n\n%s\nBody.\n' "$2" "${3:-}" > "$1"
}
mkfix() { # mkfix <dir> — a repository holding spec k, plan k, its registers and a roadmap
  local d=$1
  git init -q -b main "$d"
  mkdir -p "$d/$DOCS/specs" "$d/$DOCS/plans" "$d/$DOCS/registers"
  printf '# K\n' > "$d/$DOCS/specs/k.md"
  mkplan "$d/$DOCS/plans/k.md" "$DOCS/specs/k.md" '**Items:** 2'
  {
    printf '# R\n\n**Covers:** %s/specs/k.md\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n' "$DOCS"
    printf '| 1 | Assigned row | %s/plans/k.md | - | planned | - |\n' "$DOCS"
    printf '| 2 | Cited row | - | - | open | - |\n| 3 | Other open row | - | - | open | - |\n'
    printf '| 4 | Another plan row | %s/plans/z.md | - | planned | - |\n' "$DOCS"
  } > "$d/$DOCS/registers/k.md"
  {
    printf '# M1\n\n**Covers:** -\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n'
    printf '| 1 | Epic of k | `%s/specs/k.md` | - | doing | - |\n| 2 | Later epic | - | - | open | - |\n' "$DOCS"
  } > "$d/$DOCS/registers/m1.md"
  printf '# Roadmap\n\n| M | Name | Exit criteria | Register | State | Note |\n|---|---|---|---|---|---|\n| M1 | One | all | `%s/registers/m1.md` | open | - |\n' "$DOCS" > "$d/$DOCS/roadmap.md"
  git -C "$d" add -A && git -C "$d" commit -q -m init
}
PLAN_K="$DOCS/plans/k.md"
statusline() { grep '^\*\*Status:\*\*' <<<"$1"; }
nextline() { grep '^\*\*Next:\*\*' <<<"$1"; }

# ---------------------------------------------------------------- A1, A2, A3, A20
if want A1 || want A2 || want A3 || want A20; then
  F="$TMP/f"; git init -q -b main "$F"; (cd "$F" && git commit -q --allow-empty -m init)
  mkdir -p "$F/$DOCS/specs"
  printf '# S\n\n## Decisions\n\nEarly CI: none\n' > "$F/$DOCS/specs/s.md"
  for a in merge pr keep wait; do mkplan "$F/$DOCS/plans/$a.md" "$DOCS/specs/s.md"; done
  fcf() { (cd "$F" && fc "$@"); }
fi
if want A1; then
  for a in merge pr keep; do
    fcf set "$a" --base main --plan "$DOCS/plans/$a.md" >/dev/null
    out=$(fcf next --plan "$DOCS/plans/$a.md"); rc=$?
    check "$a recorded and unanswered: next prints $a first, exit 0" "$rc:$(first "$out")" "0:$a"
  done
  git -C "$F" switch -q -c nop
  fcf set merge --base main >/dev/null
  out=$(fcf next); rc=$?
  check "merge recorded for work without a plan: next prints merge first, exit 0" "$rc:$(first "$out")" "0:merge"
  fcf clear >/dev/null
  git -C "$F" switch -q main
fi
if want A2; then
  P2="$DOCS/plans/merge.md"
  fcf set merge --base main --plan "$P2" >/dev/null
  fcf answer keep --blocked lock "the lock wait ran out" --plan "$P2" >/dev/null
  out=$(fcf next --plan "$P2"); rc=$?
  check "blocked lock on a recorded merge: next prints merge first, exit 0" "$rc:$(first "$out")" "0:merge"
  has "next prints a blocked line with the case and reason" "$out" "blocked lock the lock wait ran out"
  fcf answer merge --plan "$P2" >/dev/null
  out=$(fcf next --plan "$P2")
  check "after a plain answer merge, next prints menu first" "$(first "$out")" "menu"
  lacks "after a plain answer merge, no blocked line" "$out" "blocked "
fi
if want A3; then
  notaction() { # notaction <out> — 0 when no line of OUT is merge, pr or keep
    if grep -qxE 'merge|pr|keep' <<<"$1"; then echo action; else echo none; fi
  }
  fcf set wait --plan "$DOCS/plans/wait.md" >/dev/null
  out=$(fcf next --plan "$DOCS/plans/wait.md"); rc=$?
  check "wait recorded: next prints menu first, exit 0" "$rc:$(first "$out")" "0:menu"
  check "wait recorded: no action line" "$(notaction "$out")" "none"
  mkplan "$F/$DOCS/plans/none.md" "$DOCS/specs/s.md"
  out=$(fcf next --plan "$DOCS/plans/none.md"); rc=$?
  check "nothing recorded, no Finish line, finishAction ask: next prints menu first, exit 0" "$rc:$(first "$out")" "0:menu"
  check "nothing recorded: no action line" "$(notaction "$out")" "none"
  fcf set keep --plan "$DOCS/plans/keep.md" >/dev/null
  fcf answer keep --plan "$DOCS/plans/keep.md" >/dev/null
  out=$(fcf next --plan "$DOCS/plans/keep.md"); rc=$?
  check "action keep and answer keep: next prints menu first, exit 0" "$rc:$(first "$out")" "0:menu"
  check "action keep and answer keep: no action line" "$(notaction "$out")" "none"
fi
if want A20; then
  for a in merge pr; do
    p="$DOCS/plans/a20-$a.md"; mkplan "$F/$p" "$DOCS/specs/s.md"
    fcf set "$a" --base main --plan "$p" >/dev/null
    fcf answer keep --blocked lock "first reason" --plan "$p" >/dev/null
    fcf answer keep --blocked git "second reason" --plan "$p" >/dev/null; rc=$?
    out=$(fcf next --plan "$p")
    check "$a: a second --blocked answer exits 0" "$rc" "0"
    check "$a: after a second --blocked answer, next still prints $a first" "$(first "$out")" "$a"
    has "$a: the blocked line carries the replacing case and reason" "$out" "blocked git second reason"
    fcf answer keep --blocked ui-proof "third reason" --plan "$p" >/dev/null
    check "$a: a third --blocked answer keeps it blocked" "$(first "$(fcf next --plan "$p")")" "$a"
  done
fi

# ---------------------------------------------------------------- A21
if want A21; then
  U="$TMP/u"; mkfix "$U"
  uf() { (cd "$U" && fc "$@"); }
  git -C "$U" switch -q -c auto/u
  arm() { uf set merge --base main >/dev/null; uf answer keep --blocked git "refused for a test" >/dev/null; }
  survives() { # survives <name> <command...> — arm, run the command, then ask next
    local name=$1; shift
    arm
    (cd "$U" && CLAUDE_CODE_SESSION_ID=a0000000-0000-0000-0000-000000000000 "$@" >/dev/null 2>&1)
    check "still there after $name: next prints merge on the branch it names" "$(first "$(uf next)")" "merge"
  }
  survives "next-step --adhoc" bash "$NS" --adhoc --phase build --next "do x"
  survives "next-step --kept" bash "$NS" --kept "$PLAN_K"
  survives "next-step --complete" bash "$NS" --complete "$PLAN_K"
  survives "finish-choice clear" bash "$FC" clear
  arm
  git -C "$U" switch -q -c other
  check "on another branch next prints menu" "$(first "$(uf next)")" "menu"
  git -C "$U" switch -q auto/u
  check "back on the named branch next prints merge" "$(first "$(uf next)")" "merge"
  git -C "$U" switch -q --detach
  check "on a detached HEAD next prints menu" "$(first "$(uf next)")" "menu"
fi

# ---------------------------------------------------------------- A4
if want A4; then
  K="$TMP/k4"; mkfix "$K"
  KTOP=$(top "$K")
  kf() { (cd "$K" && fc "$@"); }
  git -C "$K" switch -q -c auto/p
  kf set keep --base main --plan "$PLAN_K" >/dev/null; kf answer keep --plan "$PLAN_K" >/dev/null
  out=$(cd "$K" && ns --print --kept "$PLAN_K"); rc=$?
  check "a chosen keep: exits 0" "$rc" "0"
  st=$(statusline "$out")
  has "Status names the branch" "$st" "auto/p"
  has "Status names the folder" "$st" "$KTOP"
  lacks "the block holds no finishing prompt" "$out" "$PLUGIN:finishing-a-development-branch"
  nx=$(nextline "$out")
  check "the block has a Next line" "$([ -n "$nx" ] && echo yes || echo no)" "yes"
  lacks "Next names no row assigned to the plan" "$nx" "Assigned row"
  lacks "Next names no unassigned row a task cites" "$nx" "Cited row"
  lacks "Next names no roadmap epic row assigned to the spec" "$nx" "Epic of k"
  mkdir -p "$TMP/k4copy"
  cp "$K/$DOCS/registers/k.md" "$K/$DOCS/registers/m1.md" "$K/$DOCS/roadmap.md" "$TMP/k4copy/"
  (cd "$K" && ns --kept "$PLAN_K" >/dev/null 2>&1); rc=$?
  same=no
  if cmp -s "$TMP/k4copy/k.md" "$K/$DOCS/registers/k.md" && cmp -s "$TMP/k4copy/m1.md" "$K/$DOCS/registers/m1.md" \
    && cmp -s "$TMP/k4copy/roadmap.md" "$K/$DOCS/roadmap.md"; then same=yes; fi
  check "a written --kept run leaves the registers and roadmap byte-identical" "$rc:$same" "0:yes"
  kf clear --plan "$PLAN_K" >/dev/null; kf set wait --plan "$PLAN_K" >/dev/null
  out=$(cd "$K" && ns --print --kept "$PLAN_K")
  has "kept by an auto run with wait recorded: the prompt still starts finishing" "$out" "$PLUGIN:finishing-a-development-branch"
  kf clear --plan "$PLAN_K" >/dev/null
  out=$(cd "$K" && ns --print --kept "$PLAN_K")
  has "kept by an auto run with no record: the prompt still starts finishing" "$out" "$PLUGIN:finishing-a-development-branch"
fi

# ---------------------------------------------------------------- A5
if want A5; then
  K="$TMP/k5"; mkfix "$K"
  kf() { (cd "$K" && fc "$@"); }
  git -C "$K" switch -q -c auto/p
  for spec in "deferred-task:w" "cannot-test:w" "deferred-rows:w" "ui-proof:r" "lock:r" "no-base:r" "staged:r" "merged-red:r" "git:r"; do
    case=${spec%%:*} kind=${spec##*:}
    reason="reason for $case"
    kf clear --plan "$PLAN_K" >/dev/null
    kf set merge --base main --plan "$PLAN_K" >/dev/null
    kf answer keep --blocked "$case" "$reason" --plan "$PLAN_K" >/dev/null
    out=$(cd "$K" && ns --print --kept "$PLAN_K"); rc=$?
    check "$case: exits 0" "$rc" "0"
    has "$case: the prompt says to carry out the recorded merge" "$out" "carry out the recorded merge"
    has "$case: the prompt quotes the reason" "$out" "$reason"
    line=$(grep -F "carry out the recorded merge" <<<"$out" | tail -n 1)
    if [ "$kind" = w ]; then
      has "$case: a waivable case carries the looked-at sentence" "$out" "I have looked at: $reason."
      check "$case: the prompt ends with the sentence" "$([[ $line == *"I have looked at: $reason." ]] && echo ends || echo "$line")" "ends"
    else
      lacks "$case: a rechecked case has no looked-at sentence" "$out" "I have looked at:"
    fi
  done
fi

# ---------------------------------------------------------------- A6, A7
if want A6 || want A7; then
  P="$TMP/p6"; mkrepo "$P"
  git init -q -b main "$TMP/subsrc"; git -C "$TMP/subsrc" commit -q --allow-empty -m sub
  git -C "$P" worktree add -q "$TMP/wt-a" -b feat-a
  git -C "$P" worktree add -q "$TMP/wt-b" -b feat-b
  git -C "$P" worktree add -q "$TMP/wt-c" -b feat-c
  git -C "$P" -c protocol.file.allow=always submodule add -q "$TMP/subsrc" sub >/dev/null 2>&1
  git -C "$P" commit -q -m 'add sub'
fi
if want A6; then
  (cd "$P" && pw check >/dev/null 2>&1); check "check exits 0 in a primary checkout" "$?" "0"
  (cd "$P/sub" && pw check >/dev/null 2>&1); check "check exits 0 inside a submodule" "$?" "0"
  out=$(cd "$TMP/wt-a" && pw check 2>&1); rc=$?
  check "check exits 4 inside a linked worktree" "$rc" "4"
  has "check names the worktree" "$out" "$(top "$TMP/wt-a")"
  has "check names its branch" "$out" "feat-a"
  (cd "$TMP/wt-a/.." && cd "$TMP/wt-a" && mkdir -p deep/er && cd deep/er && pw check >/dev/null 2>&1)
  check "check exits 4 in a subfolder of a linked worktree" "$?" "4"
fi
if want A7; then
  PLAN_COPY="$P/$DOCS/plans/2026-11-29-x.md"
  out=$(cd "$TMP/wt-b" && pw mark --plan "$PLAN_COPY" 2>&1); rc=$?
  check "mark with the primary's copy of the plan exits 0" "$rc" "0"
  rec=$(cd "$TMP/wt-b" && pw owned); rc=$?
  check "owned exits 0 after mark" "$rc" "0"
  check "the record is made, for the plan's name without .md" "$(jq -r '[.kind, .madeFor] | join(" ")' <<<"$rec")" "made 2026-11-29-x"
  check "the record names its branch" "$(jq -r .branch <<<"$rec")" "feat-b"
  out=$(cd "$TMP/wt-c" && pw owned 2>/dev/null); rc=$?
  check "owned exits 3 in a linked worktree with no record" "$rc:$out" "3:"
  (cd "$TMP/wt-c" && pw mark --plan "$DOCS/plans/q.md" >/dev/null 2>&1)
  check "mark with a relative plan path exits 0" "$?" "0"
  (cd "$TMP/wt-b" && pw mark >/dev/null 2>&1); check "mark exits 4 in a worktree that already has a record" "$?" "4"
  (cd "$P" && pw mark >/dev/null 2>&1); check "mark exits 4 in a primary checkout" "$?" "4"
  check "mark in the primary writes no record" "$(cd "$P" && pw owned >/dev/null 2>&1; echo $?)" "3"
fi

# ---------------------------------------------------------------- A8, A9, A10, A24, A25, A12, A11
mkmerged() { # mkmerged <primary> <path> <branch> — a worktree on a branch merged into main
  git -C "$1" worktree add -q "$2" -b "$3" main
  git -C "$2" commit -q --allow-empty -m "work on $3"
  git -C "$1" merge -q --no-ff -m "merge $3" "$3"
}
if want A8; then
  R="$TMP/r8"; mkrepo "$R"
  RT=$(top "$R")
  for spot in "$TMP/wt-sib" "$R/.claude/worktrees/n1"; do
    name=$(basename "$spot")
    mkmerged "$R" "$spot" "b-$name"
    wtop=$(top "$spot")
    (cd "$spot" && pw mark --plan "$DOCS/plans/p.md" >/dev/null)
    out=$(cd "$R" && pw close "$spot" --branch "b-$name" --base main --plan "$DOCS/plans/p.md" 2>&1); rc=$?
    check "$name: close exits 0" "$rc" "0"
    has "$name: close prints removed <path>" "$out" "removed $wtop"
    check "$name: git worktree list does not name the path" "$(git -C "$R" worktree list --porcelain | grep -cF "worktree $wtop")" "0"
    check "$name: the folder is gone" "$(gone "$spot")" "gone"
    check "$name: the branch does not exist" "$(ref "$R" "b-$name")" "gone"
  done
fi
if want A9; then
  R="$TMP/r9"; mkrepo "$R"
  printf 'one\n' > "$R/tracked.txt"; git -C "$R" add tracked.txt; git -C "$R" commit -q -m tracked
  mkmerged "$R" "$TMP/wt-dirty" b-dirty
  (cd "$TMP/wt-dirty" && pw mark --plan "$DOCS/plans/p.md" >/dev/null)
  printf 'changed\n' > "$TMP/wt-dirty/tracked.txt"
  printf 'scratch\n' > "$TMP/wt-dirty/notes-untracked.txt"
  before=$(git -C "$R" worktree list --porcelain)
  out=$(cd "$R" && pw close "$TMP/wt-dirty" --branch b-dirty --base main --plan "$DOCS/plans/p.md" 2>&1); rc=$?
  check "a modified and an untracked file: close exits 5" "$rc" "5"
  has "close lists the modified file" "$out" "tracked.txt"
  has "close lists the untracked file" "$out" "notes-untracked.txt"
  check "the worktree is still listed" "$(git -C "$R" worktree list --porcelain)" "$before"
  check "the branch is still there" "$(ref "$R" b-dirty)" "present"
  check "the files are as they were" "$(cat "$TMP/wt-dirty/tracked.txt"):$(cat "$TMP/wt-dirty/notes-untracked.txt")" "changed:scratch"
  check "the record is still there" "$(cd "$TMP/wt-dirty" && pw owned | jq -r .kind)" "made"
  # an untracked file alone
  mkmerged "$R" "$TMP/wt-untr" b-untr
  (cd "$TMP/wt-untr" && pw mark >/dev/null)
  printf 'x\n' > "$TMP/wt-untr/only-untracked.txt"
  (cd "$R" && pw close "$TMP/wt-untr" --branch b-untr --base main >/dev/null 2>&1); rc=$?
  check "an untracked file alone: close exits 5 and keeps the worktree and branch" \
    "$rc:$(gone "$TMP/wt-untr/only-untracked.txt"):$(ref "$R" b-untr)" "5:present:present"
fi
if want A10; then
  R="$TMP/r10"; mkrepo "$R"
  printf 'node_modules/\ndist/\n%s/\n' "$STATE" > "$R/.gitignore"; git -C "$R" add .gitignore; git -C "$R" commit -q -m ignore
  mkmerged "$R" "$TMP/wt-s" b-s
  ws="$TMP/wt-s"
  (cd "$ws" && pw mark --plan "$DOCS/plans/p.md" >/dev/null)
  mkdir -p "$ws/$STATE/sdd/p" "$ws/$STATE/sdd/other" "$ws/$STATE/handoff" "$ws/$STATE/ui-proof" "$ws/node_modules/pkg" "$ws/dist"
  printf 'progress\n' > "$ws/$STATE/sdd/p/progress.md"
  printf 'brief\n' > "$ws/$STATE/sdd/other/brief.md"
  printf 'handoff text\n' > "$ws/$STATE/handoff/h.md"
  printf '\211PNG\r\n\001\002' > "$ws/$STATE/ui-proof/shot.png"
  printf 'dep\n' > "$ws/node_modules/pkg/index.js"; printf 'out\n' > "$ws/dist/a.js"
  mkdir -p "$TMP/expect"
  cp "$ws/$STATE/sdd/other/brief.md" "$TMP/expect/brief.md"; cp "$ws/$STATE/handoff/h.md" "$TMP/expect/h.md"; cp "$ws/$STATE/ui-proof/shot.png" "$TMP/expect/shot.png"
  out=$(cd "$R" && pw close "$ws" --branch b-s --base main --plan "$DOCS/plans/p.md" 2>&1); rc=$?
  check "close exits 0" "$rc" "0"
  dest="$R/$STATE/removed-worktrees/wt-s"
  check "the other plan's workspace file is under removed-worktrees with the same content" "$(cmp -s "$dest/sdd/other/brief.md" "$TMP/expect/brief.md" && echo same || echo differs)" "same"
  check "the handoff file is there with the same content" "$(cmp -s "$dest/handoff/h.md" "$TMP/expect/h.md" && echo same || echo differs)" "same"
  check "the binary ui-proof file is there with the same content" "$(cmp -s "$dest/ui-proof/shot.png" "$TMP/expect/shot.png" && echo same || echo differs)" "same"
  check "git status in the primary does not list removed-worktrees" "$(git -C "$R" status --porcelain --untracked-files=all | grep -c removed-worktrees)" "0"
  has "the printed line names the node_modules folder that went with the worktree" "$out" "node_modules"
  has "the printed line names the dist folder that went with the worktree" "$out" "dist"
  has "the printed line names the removed-worktrees folder" "$out" "removed-worktrees"
  check "the worktree is gone" "$(gone "$ws")" "gone"
  # a removal git refuses puts the state back
  R2="$TMP/r10b"; mkrepo "$R2"
  printf '%s/\n' "$STATE" > "$R2/.gitignore"; git -C "$R2" add .gitignore; git -C "$R2" commit -q -m ignore
  mkmerged "$R2" "$TMP/wt-f" b-f
  wf="$TMP/wt-f"
  (cd "$wf" && pw mark --plan "$DOCS/plans/p.md" >/dev/null)
  mkdir -p "$wf/$STATE/handoff" "$wf/$STATE/sdd/other"
  printf 'keep me\n' > "$wf/$STATE/handoff/h.md"; printf 'brief\n' > "$wf/$STATE/sdd/other/brief.md"
  git -C "$R2" worktree lock "$wf"
  out=$(cd "$R2" && pw close "$wf" --branch b-f --base main --plan "$DOCS/plans/p.md" 2>&1); rc=$?
  check "when git worktree remove fails, close exits 6" "$rc" "6"
  check "the handoff file is back in the worktree" "$(cat "$wf/$STATE/handoff/h.md" 2>/dev/null)" "keep me"
  check "the other workspace's file is back in the worktree" "$(cat "$wf/$STATE/sdd/other/brief.md" 2>/dev/null)" "brief"
  check "the worktree and its branch are still there" "$(gone "$wf"):$(ref "$R2" b-f)" "present:present"
  git -C "$R2" worktree unlock "$wf" 2>/dev/null
fi
if want A24; then
  R="$TMP/r24"; mkrepo "$R"
  mkmerged "$R" "$R/.worktrees/legacy" b-legacy
  wtop=$(top "$R/.worktrees/legacy")
  out=$(cd "$R" && pw close "$R/.worktrees/legacy" --branch b-legacy --base main 2>&1); rc=$?
  check "a clean unrecorded worktree under .worktrees/: close exits 0" "$rc" "0"
  has "close prints removed <path>" "$out" "removed $wtop"
  check "the folder and the branch are gone" "$(gone "$R/.worktrees/legacy"):$(ref "$R" b-legacy)" "gone:gone"
  check "git worktree list does not name it" "$(git -C "$R" worktree list --porcelain | grep -cF "$wtop")" "0"
  mkmerged "$R" "$R/worktrees/legacy2" b-legacy2
  (cd "$R" && pw close "$R/worktrees/legacy2" --branch b-legacy2 --base main >/dev/null 2>&1); rc=$?
  check "the same under worktrees/" "$rc:$(gone "$R/worktrees/legacy2"):$(ref "$R" b-legacy2)" "0:gone:gone"
fi
if want A25; then
  R="$TMP/r25"; mkrepo "$R"
  git -C "$R" switch -q -c feat-p
  git -C "$R" commit -q --allow-empty -m work
  git -C "$R" switch -q main && git -C "$R" merge -q --no-ff -m merge feat-p
  mkdir -p "$R/$STATE/sdd/p" "$R/$STATE/sdd/other"
  printf 'l\n' > "$R/$STATE/sdd/p/progress.md"; printf 'b\n' > "$R/$STATE/sdd/other/brief.md"
  out=$(cd "$R" && pw close "$R" --branch feat-p --base main --plan "$DOCS/plans/p.md" 2>&1); rc=$?
  check "the primary on the base, BRANCH merged: exits 0 and prints the in place line" "$rc:$out" "0:in place: removed branch feat-p"
  check "the branch is deleted" "$(ref "$R" feat-p)" "gone"
  check "the named plan's workspace is deleted" "$(gone "$R/$STATE/sdd/p")" "gone"
  check "the primary is still a checkout on main" "$(git -C "$R" branch --show-current)" "main"
fi
if want A12; then
  R="$TMP/r12"; mkrepo "$R"
  git -C "$R" worktree add -q "$TMP/wt-un" -b b-un main
  git -C "$TMP/wt-un" commit -q --allow-empty -m unmerged
  (cd "$TMP/wt-un" && pw mark --plan "$DOCS/plans/p.md" >/dev/null)
  mkdir -p "$TMP/wt-un/$STATE/sdd/p" "$TMP/wt-un/$STATE/handoff"
  printf 'l\n' > "$TMP/wt-un/$STATE/sdd/p/progress.md"; printf 'h\n' > "$TMP/wt-un/$STATE/handoff/h.md"
  wl=$(git -C "$R" worktree list --porcelain)
  out=$(cd "$R" && pw close "$TMP/wt-un" --branch b-un --base main --plan "$DOCS/plans/p.md" 2>&1); rc=$?
  check "a linked worktree, unmerged branch, no --discard: exits 4" "$rc" "4"
  check "the worktree is still listed, the branch is still there" "$(git -C "$R" worktree list --porcelain):$(ref "$R" b-un)" "$wl:present"
  check "the state, the plan's workspace and the record are untouched" \
    "$(cat "$TMP/wt-un/$STATE/sdd/p/progress.md"):$(cat "$TMP/wt-un/$STATE/handoff/h.md"):$(cd "$TMP/wt-un" && pw owned | jq -r .kind):$(gone "$R/$STATE/removed-worktrees")" "l:h:made:gone"
  # the primary checkout
  git -C "$R" switch -q -c b-pr
  git -C "$R" commit -q --allow-empty -m unmerged-primary
  git -C "$R" switch -q main
  mkdir -p "$R/$STATE/sdd/p"; printf 'l\n' > "$R/$STATE/sdd/p/progress.md"
  out=$(cd "$R" && pw close "$R" --branch b-pr --base main --plan "$DOCS/plans/p.md" 2>&1); rc=$?
  check "the primary, unmerged branch, no --discard: exits 4" "$rc" "4"
  check "the primary keeps the branch and the plan's workspace" "$(ref "$R" b-pr):$(gone "$R/$STATE/sdd/p")" "present:present"
fi
if want A11; then
  R="$TMP/r11"; mkrepo "$R"
  git -C "$R" branch base2 main
  git -C "$R" worktree add -q "$TMP/wt-bw" base2
  bw=$(top "$TMP/wt-bw")
  (cd "$TMP/wt-bw" && pw cut feat-b --plan "$DOCS/plans/p.md" >/dev/null); rc=$?
  check "cut exits 0 in a worktree that was on the base" "$rc" "0"
  check "cut puts the worktree on the new branch" "$(git -C "$bw" branch --show-current)" "feat-b"
  git -C "$bw" commit -q --allow-empty -m work-b
  git -C "$R" switch -q base2 && git -C "$R" merge -q --no-ff -m "merge feat-b" feat-b
  git -C "$R" switch -q main
  out=$(cd "$R" && pw close "$bw" --branch feat-b --base base2 --plan "$DOCS/plans/p.md" 2>&1); rc=$?
  check "a borrowed worktree: close exits 0" "$rc" "0"
  check "the worktree still exists" "$(gone "$bw")" "present"
  check "the worktree ends on the branch it was on before the cut, which is the merge base" "$(git -C "$bw" branch --show-current)" "base2"
  check "the cut branch is deleted" "$(ref "$R" feat-b)" "gone"
  has "close says it kept the worktree" "$out" "kept $bw"
  check "the record is gone" "$(cd "$bw" && pw owned >/dev/null 2>&1; echo $?)" "3"
  # a worktree on a branch that is not the base: a run there keeps the branch and cuts nothing
  git -C "$R" worktree add -q "$TMP/wt-top" -b topic main
  tp=$(top "$TMP/wt-top")
  (cd "$TMP/wt-top" && pw cut feat-t >/dev/null)
  git -C "$tp" commit -q --allow-empty -m work-t
  git -C "$R" merge -q --no-ff -m "merge feat-t" feat-t
  (cd "$R" && pw close "$tp" --branch feat-t --base main >/dev/null 2>&1); rc=$?
  check "a borrowed worktree from another branch: exits 0, worktree kept, back on that branch, cut branch deleted" \
    "$rc:$(gone "$tp"):$(git -C "$tp" branch --show-current):$(ref "$R" feat-t)" "0:present:topic:gone"
  # no record, outside .worktrees/ and worktrees/: kept with its branch and files
  mkmerged "$R" "$TMP/wt-norec" b-norec
  printf 'mine\n' > "$TMP/wt-norec/mine.txt"
  nr=$(top "$TMP/wt-norec")
  out=$(cd "$R" && pw close "$TMP/wt-norec" --branch b-norec --base main 2>&1); rc=$?
  check "no record: close exits 0" "$rc" "0"
  check "no record: the worktree, its branch and its files are kept" "$(gone "$nr"):$(ref "$R" b-norec):$(cat "$nr/mine.txt"):$(git -C "$nr" branch --show-current)" "present:present:mine:b-norec"
  has "no record: close prints kept <path> on <branch>" "$out" "kept $nr on b-norec"
  # the same under .claude/worktrees/
  mkmerged "$R" "$R/.claude/worktrees/nat" b-nat
  (cd "$R" && pw close "$R/.claude/worktrees/nat" --branch b-nat --base main >/dev/null 2>&1)
  check "no record under .claude/worktrees/: kept with its branch" "$(gone "$R/.claude/worktrees/nat"):$(ref "$R" b-nat)" "present:present"
  # a borrowed worktree is never removed, even under .worktrees/
  git -C "$R" branch base3 main
  git -C "$R" worktree add -q "$R/.worktrees/bor" base3
  bo=$(top "$R/.worktrees/bor")
  (cd "$bo" && pw cut feat-o >/dev/null)
  git -C "$bo" commit -q --allow-empty -m work-o
  git -C "$R" switch -q base3 && git -C "$R" merge -q --no-ff -m "merge feat-o" feat-o && git -C "$R" switch -q main
  (cd "$R" && pw close "$bo" --branch feat-o --base base3 >/dev/null 2>&1)
  check "a borrowed worktree under .worktrees/ is not removed, ends on its branch" "$(gone "$bo"):$(git -C "$bo" branch --show-current):$(ref "$R" feat-o)" "present:base3:gone"
fi

# ---------------------------------------------------------------- A13
if want A13; then
  EXEC=subagent IMPL=dagents:impl-sonnet-low
  L="$TMP/l13"; mkrepo "$L"
  mkdir -p "$L/docs"
  lintplan() { # lintplan <setup line> — a plan whose header carries that Worktree setup
    {
      printf '# L Plan\n\n**Goal:** Fixture.\n\n**Execution:** %s — `claude --model sonnet --effort high` — fixture\n\n' "$EXEC"
      printf '**Worktree setup:** `%s`\n\n## Task index\n\n1. One\n\n### Task 1: One\n\n**Files:**\n- Modify: `app.txt`\n\n**Implementer:** %s\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n' "$1" "$IMPL"
    } > "$L/docs/lint.md"
  }
  lintplan 'git worktree add ../x -b x'
  out_add=$(cd "$L" && bash "$LINT" docs/lint.md 2>&1); rc_add=$?
  lintplan 'npm ci'
  out_ci=$(cd "$L" && bash "$LINT" docs/lint.md 2>&1)
  e_add=$(grep -c '^ERROR' <<<"$out_add"); e_ci=$(grep -c '^ERROR' <<<"$out_ci")
  check "plan-lint: a git worktree add line adds one ERROR over an npm ci line" "$((e_add - e_ci))" "1"
  check "plan-lint: the ERROR names the Worktree setup line" "$(grep '^ERROR' <<<"$out_add" | grep -ci 'worktree setup\|worktree add')" "1"
  check "plan-lint: an npm ci line draws no ERROR about worktrees" "$(grep '^ERROR' <<<"$out_ci" | grep -ci 'worktree')" "0"
  check "plan-lint: the worktree add plan exits non-zero" "$([ "$rc_add" -ne 0 ] && echo nonzero || echo zero)" "nonzero"
  # task-step on a plan that was never linted
  T="$TMP/t13"; mkdir -p "$T"; git init -q -b work "$T"
  mkdir -p "$T/docs"
  {
    printf '# Base Run Fixture Plan\n\n**Goal:** Fixture.\n\n**Execution:** %s — `claude --model sonnet --effort high` — fixture\n\n' "$EXEC"
    printf '**Worktree setup:** `git worktree add ../made -b made && touch setup.done`\n\n## Task index\n\n1. One\n\n### Task 1: One\n\n**Files:**\n- Modify: `app.txt`\n\n**Implementer:** %s\n**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1\n' "$IMPL"
  } > "$T/docs/plan.md"
  cat > "$T/suite.sh" <<'SUITE'
#!/usr/bin/env bash
if grep -q broken app.txt; then echo 'not ok 7 - app-broken'; fi
if [ -s failing.txt ]; then cat failing.txt; fi
! { [ -s failing.txt ] || grep -q broken app.txt; }
SUITE
  seq 1 5 | sed 's/^/line /' > "$T/app.txt"
  printf 'not ok 1 - alpha\n' > "$T/failing.txt"
  git -C "$T" add -A && git -C "$T" commit -q -m base
  export SUITE_MARK="$TMP/marks" TASK_STEP_CODEX_GATE="$TMP/gate-stub" TASK_STEP_AGY_GATE="$TMP/agy-gate-stub"
  printf '%s\n' '#!/usr/bin/env bash' 'echo "codex-gate usable=true reason=ok review=true resets_at=- source=cache"' > "$TMP/gate-stub"
  printf '%s\n' '#!/usr/bin/env bash' 'echo "agy-gate usable=false reason=setting review=false resets_at=- claude=on claude_resets_at=- source=setting"' > "$TMP/agy-gate-stub"
  export CLAUDE_CODE_SESSION_ID=a13-session
  (cd "$T" && bash "$TS" start docs/plan.md 1 --suite 'bash suite.sh') >/dev/null 2>&1
  printf 'not ok 1 - alpha\nnot ok 2 - beta\n' > "$T/failing.txt"
  git -C "$T" add -A && git -C "$T" commit -q -m work
  (cd "$T" && bash "$SCRIPTS/suite-run" -- bash -c 'bash suite.sh' >/dev/null 2>&1)
  (cd "$T" && bash "$TS" review docs/plan.md 1 >/dev/null 2>&1)
  WS=$(cd "$T" && bash "$SCRIPTS/sdd-workspace" docs/plan.md)
  cat > "$WS/task-1-review-report.md" <<'REPORT'
## Verdict
spec: pass
quality: approved
scores: spec 17 / scope 17 / verification 16 / quality 16

## Strengths
Fine.

## Findings

## Cannot verify

## Assessment
Fine.
REPORT
  wl=$(git -C "$T" worktree list --porcelain)
  mkdir -p "$TMP/t13tmp"
  out=$(cd "$T" && TMPDIR="$TMP/t13tmp" bash "$TS" verdict docs/plan.md 1 2>"$TMP/t13err"); rc=$?
  err=$(cat "$TMP/t13err")
  unset CLAUDE_CODE_SESSION_ID
  check "task-step verdict reaches a suite line" "$(grep -c '^suite: ' <<<"$out")" "1"
  has "task-step: the suite ends red with no baseline, as a failed setup" "$(grep '^suite: ' <<<"$out")" "0 baseline"
  has "task-step: the output names the Worktree setup line" "$err" 'git worktree add ../made -b made && touch setup.done'
  check "task-step: the command did not run (no marker, no sibling folder, no branch)" \
    "$(find "$TMP" -name setup.done | grep -c .):$(gone "$TMP/made"):$(ref "$T" made)" "0:gone:gone"
  check "task-step: git worktree list is unchanged" "$(git -C "$T" worktree list --porcelain)" "$wl"
fi

# ---------------------------------------------------------------- A15, A16
if want A15 || want A16; then
  K="$TMP/k15"; mkfix "$K"
  KTOP=$(top "$K")
  git -C "$K" worktree add -q "$TMP/k15-w" -b auto/w
  KW=$(top "$TMP/k15-w")
fi
if want A15; then
  (cd "$KW" && pw mark --plan "$PLAN_K" >/dev/null)
  out=$(cd "$K" && ns --print "$PLAN_K"); rc=$?
  check "a plan with no ledger, run from the primary: exits 0" "$rc" "0"
  has "Launch in names the worktree whose record names the plan" "$out" "Launch in \`$KW\`"
  has "Start in names that worktree" "$out" "Start in \`$KW\`"
  lacks "the primary is not the launch folder" "$out" "Launch in \`$KTOP\`"
fi
if want A16; then
  K16="$TMP/k16"; mkfix "$K16"; K16T=$(top "$K16")
  git -C "$K16" worktree add -q "$TMP/k16-w" -b auto/w16
  W16=$(top "$TMP/k16-w")
  out=$(cd "$K16" && ns --print --complete "$PLAN_K" --launch-in "$W16")
  has "--launch-in names the worktree as the launch folder" "$out" "Launch in \`$W16\`"
  has "--launch-in names the worktree in Start in" "$out" "Start in \`$W16\`"
  out=$(cd "$K16" && ns --print --complete "$PLAN_K")
  has "without the flag, run in the primary: the primary" "$out" "Launch in \`$K16T\`"
  (cd "$W16" && pw mark --plan "$PLAN_K" >/dev/null)
  out=$(cd "$W16" && ns --print --complete "$PLAN_K")
  has "without the flag, run inside a made worktree: the primary" "$out" "Launch in \`$K16T\`"
  lacks "without the flag, run inside a made worktree: not the worktree" "$out" "Launch in \`$W16\`"
fi

# ---------------------------------------------------------------- A22
if want A22; then
  Q="$TMP/q22"; mkfix "$Q"
  mkdir -p "$Q/$DOCS/specs"; printf '# O\n' > "$Q/$DOCS/specs/o.md"
  {
    printf '# R\n\n**Covers:** %s/specs/o.md\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n' "$DOCS"
    printf '| 1 | Row of another spec | - | - | open | - |\n'
  } > "$Q/$DOCS/registers/o.md"
  out=$(cd "$Q" && bash "$REG" plan-rows "$PLAN_K"); rc=$?
  check "plan-rows exits 0" "$rc" "0"
  has "lists the row a task cites" "$out" "Cited row"
  has "lists the row assigned to the plan" "$out" "Assigned row"
  has "lists the roadmap epic row assigned to the spec" "$out" "Epic of k"
  lacks "leaves out an open row nobody cites" "$out" "Other open row"
  lacks "leaves out a row assigned to another plan" "$out" "Another plan row"
  lacks "leaves out the other epic" "$out" "Later epic"
  lacks "leaves out a row of a register for another spec" "$out" "Row of another spec"
  check "exactly three rows" "$(grep -c . <<<"$out")" "3"
fi

# ---------------------------------------------------------------- A23
if want A23; then
  K="$TMP/k23"; mkfix "$K"; KTOP=$(top "$K")
  git -C "$K" worktree add -q "$TMP/k23-w" -b auto/w23
  KW=$(top "$TMP/k23-w")
  mkdir -p "$KW/$STATE/sdd/k"
  printf '# SDD ledger — plan: %s\n' "$PLAN_K" > "$KW/$STATE/sdd/k/progress.md"
  kf() { (cd "$K" && fc "$@"); }
  kf set merge --base main --plan "$PLAN_K" >/dev/null
  kf answer keep --blocked git "refused for a test" --plan "$PLAN_K" >/dev/null; rc=$?
  check "answer --blocked from the primary exits 0" "$rc" "0"
  check "the worktree holds the record" "$(jq -r '[.action, .blocked.case] | join(" ")' "$KW/$STATE/sdd/k/finish.json" 2>/dev/null)" "merge git"
  check "the primary holds no record" "$(gone "$K/$STATE/sdd/k/finish.json")" "gone"
  out=$(cd "$K" && ns --kept "$PLAN_K"); rc=$?
  check "next-step --kept from the primary exits 0" "$rc" "0"
  st=$(statusline "$out")
  has "Status names the worktree's branch" "$st" "auto/w23"
  has "Status names the worktree's folder" "$st" "$KW"
  out2=$(cd "$KW" && fc next --plan "$PLAN_K")
  check "next --plan run in the worktree prints merge" "$(first "$out2")" "merge"
fi

# ---------------------------------------------------------------- A26, A27
if want A26 || want A27; then
  B="$TMP/b26"; mkfix "$B"; BTOP=$(top "$B")
  git -C "$B" branch base2
  git -C "$B" worktree add -q "$TMP/b26-w" base2
  BW=$(top "$TMP/b26-w")
  (cd "$BW" && pw cut feat-b --plan "$PLAN_K" >/dev/null)
  printf 'work\n' > "$BW/work.txt"; git -C "$BW" add work.txt; git -C "$BW" commit -q -m work
  git -C "$B" merge -q --no-ff -m "merge feat-b" feat-b
  rg26="$B/$DOCS/registers/k.md"; mr26="$B/$DOCS/registers/m1.md"
  sed -e 's/| Assigned row \(.*\)| planned |/| Assigned row \1| done |/' -e 's/| Cited row \(.*\)| open |/| Cited row \1| done |/' "$rg26" > "$TMP/k26.md" && mv "$TMP/k26.md" "$rg26"
  sed -e 's/| Epic of k \(.*\)| doing |/| Epic of k \1| done |/' "$mr26" > "$TMP/m26.md" && mv "$TMP/m26.md" "$mr26"
  git -C "$B" commit -q -am "register: rows done"
  (cd "$B" && pw close "$BW" --branch feat-b --base main --plan "$PLAN_K" >/dev/null 2>&1)
  BH="$BW/$STATE/handoff/k.md"
fi
if want A26; then
  check "close returned the borrowed worktree to base2" "$(git -C "$BW" branch --show-current)" "base2"
  out=$(cd "$B" && ns --complete "$PLAN_K" --launch-in "$BW"); rc=$?
  check "next-step --complete --launch-in, computed in the primary on the base: exits 0" "$rc" "0"
  lacks "the block names no row assigned to the plan" "$out" "Assigned row"
  lacks "the block names no row a task cites" "$out" "Cited row"
  lacks "the block names no epic row assigned to the spec" "$out" "Epic of k"
  has "the block launches in the kept worktree" "$out" "Launch in \`$BW\`"
  check "the handoff is written in the kept worktree" "$(gone "$BH")" "present"
fi
if want A27; then
  if [ ! -f "$BH" ]; then (cd "$B" && ns --complete "$PLAN_K" --launch-in "$BW" >/dev/null 2>&1); fi
  stored=$(cat "$BH" 2>/dev/null)
  lacks "the stored handoff names no row of the plan" "$stored" "Assigned row"
  out=$(cd "$BW" && ns --print --handoff "$BH"); rc=$?
  check "--print --handoff run in the kept worktree exits 0" "$rc" "0"
  lacks "the recomputed block names no assigned row" "$out" "Assigned row"
  lacks "the recomputed block names no cited row" "$out" "Cited row"
  lacks "the recomputed block names no epic row" "$out" "Epic of k"
  has "the recomputed block still launches in the kept worktree" "$out" "Launch in \`$BW\`"
  # no checkout on the base: the stored block comes back unchanged
  git -C "$B" switch -q -c elsewhere
  check "no checkout is on main now" "$(git -C "$B" worktree list --porcelain | grep -c '^branch refs/heads/main$')" "0"
  out2=$(cd "$BW" && ns --print --handoff "$BH"); rc=$?
  check "with no checkout on the base, --print --handoff exits 0" "$rc" "0"
  section=$(awk '/^## Next session/{f=1; next} f' "$BH" | grep -v '^<!-- next-step:')
  body=$(grep -v '^<!-- next-step:' <<<"$out2" | grep -v '^## Next session')
  nx_stored=$(nextline "$section"); nx_out=$(nextline "$out2")
  check "the stored block's Next line comes back unchanged" "$nx_out" "$nx_stored"
  st_stored=$(grep -F 'Launch in' <<<"$section"); st_out=$(grep -F 'Launch in' <<<"$out2")
  check "the stored block's launch line comes back unchanged" "$st_out" "$st_stored"
  lacks "still no plan row named" "$out2" "Assigned row"
  git -C "$B" switch -q main
fi

# ---------------------------------------------------------------- A18
if want A18; then
  n_skills=$(ls "$SKILLS"/*/SKILL.md | wc -l | tr -d ' ')
  check "the plugin has SKILL.md files" "$([ "$n_skills" -gt 0 ] && echo yes || echo no)" "yes"
  over=""
  for f in "$SKILLS"/*/SKILL.md; do
    [ "$(wc -c < "$f" | tr -d ' ')" -le 20000 ] || over="$over $(basename "$(dirname "$f")")"
  done
  check "no SKILL.md is over 20,000 bytes" "$over" ""
fi

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
