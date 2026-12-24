#!/usr/bin/env bash
# Removing a worktree never loses work: a folder somebody holds keeps every
# file, a repository or another worktree inside it is named and kept, and what
# git leaves behind of a removed one goes too. The same for plan-worktree
# close, wave clean and workspace remove (scripts/lib/worktree-park.sh).
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS="$HERE/../../plugins/dagents/scripts"
. "$HERE/fixtures/workspace.sh"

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
trap 'touch "$TMP/let-go"; wait; rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export GIT_CONFIG_NOSYSTEM=1 TZ=UTC
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
windows=0
case $(uname -s) in MINGW*|MSYS*|CYGWIN*) windows=1 ;; esac

top() { git -C "$1" rev-parse --show-toplevel | tr -d '\r'; }
there() { [ -e "$1" ] && echo there || echo gone; }
listed() { git -C "$1" worktree list --porcelain | tr -d '\r' | grep -cxF "worktree $2"; }
newrepo() { # newrepo NAME: a primary on main that ignores what the cases put into a worktree
  git init -q -b main "$TMP/$1/p"
  printf '.env\nnode_modules/\nnested/\ninner/\nvendor/\nlocal files/\n.dagents/\n' > "$TMP/$1/p/.gitignore"
  git -C "$TMP/$1/p" add .gitignore && git -C "$TMP/$1/p" commit -q -m init
  top "$TMP/$1/p"
}
made() { # made REPO NAME: a worktree made for plan p, one commit, merged, with an ignored .env
  local wt
  git -C "$1" worktree add -q "../$2" -b "feat-$2"
  wt=$(top "$1/../$2")
  printf '%s\n' "$2" > "$wt/$2.txt"
  git -C "$wt" add "$2.txt" && git -C "$wt" commit -q -m "$2"
  (cd "$wt" && bash "$SCRIPTS/plan-worktree" mark --plan p >/dev/null)
  git -C "$1" merge -q --no-ff -m merge "feat-$2"
  printf 'KEY=1\n' > "$wt/.env"
  printf '%s\n' "$wt"
}
close() { # close REPO NAME [ARG ...]: sets out and rc
  local repo=$1 name=$2
  shift 2
  out=$(cd "$repo" && bash "$SCRIPTS/plan-worktree" close "../$name" --branch "feat-$name" --base main --plan p "$@" 2>&1); rc=$?
}
nest() { # nest DIR: a repository of its own with one commit
  git init -q -b main "$1" && git -C "$1" commit -q --allow-empty -m own
}

# A wave of one task, its worktree entered, committed and merged.
wave_repo() { # wave_repo NAME: prints the primary; the task's worktree is NAME/wt
  local repo wt base
  repo=$(newrepo "$1")
  mkdir -p "$repo/docs"
  printf '# Demo Implementation Plan\n\n**Execution:** subagent\n\n**Parallelism:** waves — 1\n\n### Task 1: One\n\n**Files:**\n- Create: `a.txt`\n' > "$repo/docs/plan.md"
  git -C "$repo" add docs && git -C "$repo" commit -q -m plan
  base=$(git -C "$repo" rev-parse HEAD)
  git -C "$repo" worktree add -q --detach ../wt
  wt=$(top "$TMP/$1/wt")
  (cd "$wt" && bash "$SCRIPTS/wave" enter "$repo/docs/plan.md" 1 "$base" >/dev/null)
  printf 'a\n' > "$wt/a.txt"
  git -C "$wt" add a.txt && git -C "$wt" commit -q -m one && git -C "$wt" branch -f sdd/plan/task-1 HEAD
  (cd "$repo" && bash "$SCRIPTS/wave" merge docs/plan.md 1 "$base" >/dev/null)
  printf 'KEY=1\n' > "$wt/.env"
  printf '%s\n' "$base" > "$TMP/$1/base"
  printf '%s\n' "$repo"
}
clean() { # clean NAME: sets out and rc
  out=$(cd "$TMP/$1/p" && bash "$SCRIPTS/wave" clean docs/plan.md 1 "$(cat "$TMP/$1/base")" 2>&1); rc=$?
}

# --- held ---
# hold DIR: a process that stands in DIR, and ends by itself when let-go is
# there or after 60 seconds. On Windows nobody can move or delete DIR meanwhile.
hold() {
  rm -f "$TMP/let-go" "$TMP/holding"
  (cd "$1" && exec node -e '
    const fs = require("node:fs");
    const [ready, stop] = process.argv.slice(1);
    fs.writeFileSync(ready, "");
    let left = 600;
    const timer = setInterval(() => { if ((left -= 1) <= 0 || fs.existsSync(stop)) clearInterval(timer); }, 100);
  ' "$(ws_native "$TMP")/holding" "$(ws_native "$TMP")/let-go") &
  local n=0
  while [ ! -e "$TMP/holding" ] && [ "$n" -lt 100 ]; do sleep 0.1; n=$((n + 1)); done
}
let_go() { touch "$TMP/let-go"; wait; }

if [ "$windows" -eq 1 ]; then
  R=$(newrepo held); W=$(made "$R" wt-h)
  mkdir -p "$W/.dagents/handoff" && printf 'note\n' > "$W/.dagents/handoff/h.md"
  hold "$W"
  close "$R" wt-h
  check "held: close exits 6 and every file stays, .env and the state too" \
    "$rc:$(there "$W/.env"):$(there "$W/wt-h.txt"):$(cat "$W/.dagents/handoff/h.md" 2>/dev/null):$(listed "$R" "$W")" "6:there:there:note:1"
  has "held: close names git's words" "$out" "removal failed: "
  let_go
  close "$R" wt-h
  check "held: the same call removes it once the folder is free" "$rc:$(there "$W"):$(listed "$R" "$W")" "0:gone:0"

  R=$(wave_repo wheld); W=$(top "$TMP/wheld/wt")
  hold "$W"
  clean wheld
  has "held: wave clean keeps it" "$out" "kept $W: "
  check "held: wave clean keeps every file" "$(there "$W/.env"):$(there "$W/a.txt"):$(listed "$R" "$W")" "there:there:1"
  let_go
  clean wheld
  has "held: wave clean removes it on the next call" "$out" "removed $W"
  check "held: and its folder and ref are gone" "$(there "$W"):$(git -C "$R" branch --list 'sdd/*' | wc -l | tr -d ' ')" "gone:0"

  ws_repo "$TMP/wsheld/p"
  PR=$(top "$TMP/wsheld/p")
  git -C "$PR" worktree add -q -b feat/data ../ws
  W=$(top "$TMP/wsheld/ws")
  ws_hand "$W" docs/dagents/registers/2026-11-28-data-programme.md
  printf 'KEY=1\n' > "$W/.env" && printf '.env\n' >> "$(git -C "$PR" rev-parse --absolute-git-dir)/info/exclude"
  hold "$W"
  out=$(cd "$PR" && bash "$SCRIPTS/workspace" remove 2>&1); rc=$?
  check "held: workspace remove exits 4 and every file stays" \
    "$rc:$(there "$W/.env"):$(there "$W/.dagents/sdd/workspace.json"):$(listed "$PR" "$W")" "4:there:there:1"
  let_go
fi

# A git whose trial move fails, for the hosts where nobody can hold a folder.
mkdir -p "$TMP/bin"
real_git=$(command -v git)
cat > "$TMP/bin/git" <<WRAP
#!/usr/bin/env bash
prev=""
for a in "\$@"; do
  if [ "\$prev" = worktree ] && [ "\$a" = move ]; then echo "fatal: failed to move: Permission denied" >&2; exit 128; fi
  prev=\$a
done
exec "$real_git" "\$@"
WRAP
chmod +x "$TMP/bin/git"
R=$(newrepo nomove); W=$(made "$R" wt-m)
PATH="$TMP/bin:$PATH" close "$R" wt-m
check "a folder git cannot move: close exits 6, nothing changes" "$rc:$(there "$W/.env"):$(listed "$R" "$W")" "6:there:1"
has "a folder git cannot move: the later command is the close itself" "$out" "close '$W' --branch 'feat-wt-m' --base 'main' --plan 'p'"
later=$(sed -n 's/^run later from [^:]*:*[^:]*: \(bash .*\)$/\1/p' <<<"$out")
out=$(cd "$R" && bash -c "$later" 2>&1); rc=$?
check "a folder git cannot move: the later command works" "$rc:$out" "0:removed $W
ignored paths removed with it: .env"

# --- a trial move that was cut off between its two halves ---
R=$(newrepo cut); W=$(made "$R" wt-c)
git -C "$R" worktree move "$W" "$W.dagents-check"
close "$R" wt-c
check "a cut-off trial move is taken up by close" "$rc:$(there "$W"):$(there "$W.dagents-check"):$(listed "$R" "$W.dagents-check")" "0:gone:gone:0"
R=$(wave_repo wcut); W=$(top "$TMP/wcut/wt")
git -C "$R" worktree move "$W" "$W.dagents-check"
clean wcut
check "a cut-off trial move is taken up by wave clean" "$(grep -c "^removed $W$" <<<"$out"):$(there "$W"):$(there "$W.dagents-check")" "1:gone:gone"
R=$(newrepo taken); W=$(made "$R" wt-t)
mkdir -p "$W.dagents-check" && printf 'mine\n' > "$W.dagents-check/mine"
close "$R" wt-t
check "a folder that stands where the trial goes stops it" "$rc:$(there "$W/.env"):$(cat "$W.dagents-check/mine")" "6:there:mine"

# --- a repository or a worktree inside the worktree ---
R=$(newrepo nest); W=$(made "$R" wt-n)
nest "$W/nested"
close "$R" wt-n
check "a repository inside: close exits 5 and keeps it" "$rc:$(there "$W/nested/.git"):$(listed "$R" "$W")" "5:there:1"
has "a repository inside: close names it" "$out" "nested/ is a Git repository of its own"
rm -rf "$W/nested"
git -C "$R" worktree add -q --detach "$W/inner"
close "$R" wt-n
check "a worktree inside: close exits 5 and keeps it" "$rc:$(there "$W/inner/.git"):$(listed "$R" "$W")" "5:there:1"
has "a worktree inside: close names it" "$out" "inner/ is a worktree of this repository"
git -C "$R" worktree remove --force "$W/inner"
nest "$TMP/nest/other"
git -C "$TMP/nest/other" worktree add -q --detach "$W/nested"
close "$R" wt-n
check "another repository's worktree inside: close exits 5 and keeps it" "$rc:$(there "$W/nested/.git"):$out" "5:there:work of its own in $W:
nested/ is a Git repository of its own"
git -C "$TMP/nest/other" worktree remove --force "$W/nested"
nest "$W/vendor/a/lib"
close "$R" wt-n
check "commits that are nowhere else, deeper in an ignored folder: close exits 5 and names them" "$rc:$(there "$W/vendor/a/lib/.git"):$out" "5:there:work of its own in $W:
vendor/a/lib/ is a Git repository with work that is nowhere else"
rm -rf "$W/vendor"
git clone -q "$TMP/nest/other" "$W/vendor/fetched"
mkdir -p "$W/node_modules/dep/.git"
close "$R" wt-n
check "a repository deep in node_modules is not looked for, and a plain clone holds no work" "$rc:$(there "$W")" "0:gone"

R=$(wave_repo wnest); W=$(top "$TMP/wnest/wt")
nest "$W/nested"
clean wnest
has "a repository inside: wave clean keeps the worktree and names it" "$out" "kept $W: nested/ is a Git repository of its own"
check "a repository inside: wave clean loses nothing" "$(there "$W/nested/.git"):$(there "$W/.env")" "there:there"
rm -rf "$W/nested"
clean wnest
has "wave clean names the ignored files that go" "$out" "ignored paths removed with it: .env"
check "wave clean: the worktree and its ref are gone" "$(there "$W"):$(git -C "$R" branch --list 'sdd/*' | wc -l | tr -d ' ')" "gone:0"

R=$(newrepo hidden); W=$(made "$R" wt-q)
git -C "$R" config status.showUntrackedFiles no
nest "$W/nested"
close "$R" wt-q
check "a repository inside is seen where the configuration hides untracked files" "$rc:$(there "$W/nested/.git")" "5:there"
rm -rf "$W/nested"
mkdir -p "$W/local files" && printf 'x\n' > "$W/local files/x"
close "$R" wt-q
check "and the ignored files that go are named there too" "$rc:$out" "0:removed $W
ignored paths removed with it: .env, local files"

R=$(wave_repo wquiet); W=$(top "$TMP/wquiet/wt")
git -C "$R" config status.showUntrackedFiles no
printf 'only here\n' > "$W/new.txt"
clean wquiet
check "wave clean sees untracked files that the configuration hides" "$(there "$W/new.txt"):$(grep -c 'uncommitted changes' <<<"$out")" "there:1"

ws_repo "$TMP/wsnest/p"
PR=$(top "$TMP/wsnest/p")
git -C "$PR" worktree add -q -b feat/data ../ws
W=$(top "$TMP/wsnest/ws")
ws_hand "$W" docs/dagents/registers/2026-11-28-data-programme.md
printf 'nested/\n' >> "$(git -C "$PR" rev-parse --absolute-git-dir)/info/exclude"
nest "$W/nested"
out=$(cd "$PR" && bash "$SCRIPTS/workspace" remove 2>&1); rc=$?
check "a repository inside: workspace remove exits 4 and names it" \
  "$rc:$(there "$W/nested/.git"):$(grep -c 'nested/ is a Git repository of its own' <<<"$out")" "4:there:1"

# --- what git leaves of a removed worktree ---
if [ "$windows" -eq 1 ]; then
  linked() { # linked DIR: node_modules as a package manager on Windows leaves it, with one link out of the worktree
    mkdir -p "$TMP/outside" "$1/node_modules/.store/dep" && printf 'keep\n' > "$TMP/outside/keep"
    (cd "$1/node_modules" && node -e '
      const { symlinkSync } = require("node:fs");
      const { resolve } = require("node:path");
      symlinkSync(resolve(".store/dep"), resolve("dep"), "junction");
      symlinkSync(process.argv[1], resolve("out"), "junction");
    ' "$(ws_native "$TMP")/outside")
  }
  R=$(newrepo junction); W=$(made "$R" wt-j)
  linked "$W"
  close "$R" wt-j
  check "junctions: close leaves no folder, and what a link leads to stays" "$rc:$(there "$W"):$(cat "$TMP/outside/keep")" "0:gone:keep"
  R=$(wave_repo wjunction); W=$(top "$TMP/wjunction/wt")
  linked "$W"
  clean wjunction
  check "junctions: wave clean leaves no folder, and what a link leads to stays" \
    "$(grep -c "^removed $W$" <<<"$out"):$(there "$W"):$(cat "$TMP/outside/keep")" "1:gone:keep"

  R=$(newrepo long); W=$(made "$R" wt-l)
  git -C "$R" config core.longpaths false
  deep="$W/node_modules"
  for _ in 1 2 3 4 5 6; do deep="$deep/0123456789012345678901234567890123456789"; done
  mkdir -p "$deep" && printf 'x\n' > "$deep/x.js"
  close "$R" wt-l
  check "paths over 260 characters: close removes the whole folder" "$rc:$(there "$W")" "0:gone"
fi

# A git that lets go of the worktree and leaves a file: it is named, not hidden.
cat > "$TMP/bin/git" <<WRAP
#!/usr/bin/env bash
prev="" last=""
for a in "\$@"; do last=\$a; done
for a in "\$@"; do
  if [ "\$prev" = worktree ] && [ "\$a" = remove ]; then
    "$real_git" "\$@" || exit
    mkdir -p "\$last/rest" && printf 'x\n' > "\$last/rest/file"
    exit 0
  fi
  prev=\$a
done
exec "$real_git" "\$@"
WRAP
R=$(newrepo rest); W=$(made "$R" wt-r)
PATH="$TMP/bin:$PATH" close "$R" wt-r
check "a file git leaves: close goes on and the file stays" \
  "$rc:$(there "$W/rest/file"):$(git -C "$R" branch --list feat-wt-r)" "0:there:"
has "a file git leaves: close names it" "$out" "left on disk: "

# --- a path that is no worktree any more ---
R=$(newrepo stale)
git -C "$R" switch -q -c feat-wt-s && git -C "$R" switch -q main
mkdir -p "$R/.claude/worktrees/wt-s"
out=$(cd "$R" && bash "$SCRIPTS/plan-worktree" close .claude/worktrees/wt-s --branch feat-wt-s --base main 2>&1); rc=$?
check "close: a leftover folder is not taken for the main checkout" \
  "$rc:$out:$(git -C "$R" branch --list feat-wt-s | tr -d ' ')" "2:.claude/worktrees/wt-s is not the top of a checkout that git lists:feat-wt-s"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
