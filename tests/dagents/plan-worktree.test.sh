#!/usr/bin/env bash
# plan-worktree keeps a record in each worktree dagents made or borrowed for a
# plan, so finishing knows which worktree it may remove after the merge.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../plugins/dagents/scripts/plan-worktree"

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
pw() { bash "$SCRIPT" "$@"; }
top() { git -C "$1" rev-parse --show-toplevel | tr -d '\r'; }

P="$TMP/primary"
git init -q -b main "$P"
git -C "$P" commit -q --allow-empty -m init
git init -q -b main "$TMP/subsrc"
git -C "$TMP/subsrc" commit -q --allow-empty -m sub
git -C "$P" worktree add -q ../wt-sib -b feat
git -C "$P" worktree add -q .claude/worktrees/n1 -b n1
git -C "$P" -c protocol.file.allow=always submodule add -q "$TMP/subsrc" sub >/dev/null 2>&1
git -C "$P" commit -q -m 'add sub'
ptop=$(top "$P")
sib=$(top "$TMP/wt-sib")

# --- check ---
(cd "$P" && pw check >/dev/null 2>&1); check "check: the primary is not a linked worktree" "$?" "0"
(cd "$P/sub" && pw check >/dev/null 2>&1); check "check: a submodule is not a linked worktree" "$?" "0"
out=$(cd "$TMP/wt-sib" && pw check 2>&1); rc=$?
check "check: a linked worktree exits 4" "$rc" "4"
check "check: names the linked worktree and its branch" "$out" "linked worktree $sib on feat"

# --- mark ---
out=$(cd "$TMP/wt-sib" && PLAN_WORKTREE_NOW=1760000000 pw mark --plan "$P/docs/plans/2026-11-29-x.md"); rc=$?
check "mark: exits 0 in a linked worktree" "$rc" "0"
check "mark: says what it recorded" "$out" "marked $sib made for 2026-11-29-x"
rec=$(cd "$TMP/wt-sib" && pw owned)
check "mark: the record's fields" \
  "$(jq -r '[.kind, .madeFor, .branch, (.returnTo | tostring), (.at | tostring)] | join(" ")' <<<"$rec")" \
  "made 2026-11-29-x feat null 1760000000"
check "mark: the record names the primary" "$(jq -r .primary <<<"$rec")" "$ptop"
check "mark: the record is git-ignored" "$(git -C "$TMP/wt-sib" status --porcelain --untracked-files=all | grep -c '\.dagents')" "0"
(cd "$TMP/wt-sib" && pw mark >/dev/null 2>&1); check "mark: a second mark exits 4" "$?" "4"
(cd "$P" && pw mark --plan x.md >/dev/null 2>&1); rc=$?
check "mark: the primary exits 4 and writes nothing" "$rc:$([ -e "$P/.dagents" ] && echo written || echo none)" "4:none"
out=$(cd "$P/.claude/worktrees/n1" && pw owned 2>/dev/null); rc=$?
check "mark: owned with no record exits 3 and prints nothing" "$rc:$out" "3:"
check "mark: no plan is made for -" "$(cd "$P/.claude/worktrees/n1" && pw mark)" "marked $(top "$P/.claude/worktrees/n1") made for -"

# --- cut ---
git -C "$P" worktree add -q --detach ../wt-det main
git -C "$P" branch base2 main
git -C "$P" worktree add -q ../wt-base base2
git -C "$P" worktree add -q ../wt-c -b c1
base=$(top "$TMP/wt-base")
out=$(cd "$TMP/wt-det" && pw check 2>&1)
check "check: a detached worktree names its commit" "$out" "linked worktree $(top "$TMP/wt-det") on detached $(git -C "$P" rev-parse --short=7 main)"
out=$(cd "$TMP/wt-base" && pw cut auto/x --plan p); rc=$?
check "cut: exits 0 in a linked worktree" "$rc" "0"
check "cut: says where it returns" "$out" "cut auto/x in $base; returns to base2"
check "cut: HEAD is on the new branch" "$(git -C "$TMP/wt-base" branch --show-current)" "auto/x"
check "cut: a borrowed record" \
  "$(cd "$TMP/wt-base" && pw owned | jq -r '[.kind, .returnTo, .madeFor, .branch] | join(" ")')" "borrowed base2 p auto/x"
(cd "$TMP/wt-det" && pw cut auto/d >/dev/null)
check "cut: a detached worktree returns to its commit" \
  "$(cd "$TMP/wt-det" && pw owned | jq -r '[.returnTo, (.madeFor | tostring)] | join(" ")')" "$(git -C "$P" rev-parse main) null"
(cd "$TMP/wt-base" && pw cut auto/y >/dev/null 2>&1); check "cut: a recorded worktree exits 4" "$?" "4"
(cd "$P" && pw cut auto/z >/dev/null 2>&1); check "cut: the primary exits 4" "$?" "4"
(cd "$TMP/wt-c" && pw cut main >/dev/null 2>&1); rc=$?
(cd "$TMP/wt-c" && pw owned >/dev/null 2>&1); owned_rc=$?
check "cut: a failed switch exits 1, stays put and records nothing" \
  "$rc:$(git -C "$TMP/wt-c" branch --show-current):$owned_rc" "1:c1:3"

# --- close ---
newrepo() { # newrepo NAME — a primary on main with one commit; prints its top level
  git init -q -b main "$TMP/$1/p"
  git -C "$TMP/$1/p" commit -q --allow-empty -m init
  top "$TMP/$1/p"
}
commit_in() { # commit_in DIR FILE
  printf '%s\n' "$2" > "$1/$2"
  git -C "$1" add "$2"
  git -C "$1" commit -q -m "$2"
}
merge_in() { git -C "$1" merge -q --no-ff -m merge "$2"; }
gone() { [ -e "$1" ] && echo present || echo gone; }
ref() { git -C "$1" show-ref --verify --quiet "refs/heads/$2" && echo kept || echo deleted; }

# made sibling and nested
R=$(newrepo made)
git -C "$R" worktree add -q ../wt-a -b feat-a
wa=$(top "$TMP/made/wt-a")
commit_in "$wa" a.txt
(cd "$wa" && pw mark --plan p >/dev/null)
merge_in "$R" feat-a
out=$(cd "$R" && pw close ../wt-a --branch feat-a --base main --plan p 2>&1); rc=$?
check "close made sibling: exits 0 and says so" "$rc:$out" "0:removed $wa"
check "close made sibling: worktree and branch gone" \
  "$(git -C "$R" worktree list --porcelain | grep -c 'wt-a'):$(ref "$R" feat-a):$(gone "$wa")" "0:deleted:gone"
check "close made sibling: no state, no removed-worktrees" "$(gone "$R/.dagents/removed-worktrees")" "gone"
git -C "$R" worktree add -q .claude/worktrees/n2 -b feat-n
wn=$(top "$R/.claude/worktrees/n2")
commit_in "$wn" n.txt
(cd "$wn" && pw mark --plan p >/dev/null)
merge_in "$R" feat-n
out=$(cd "$R" && pw close .claude/worktrees/n2 --branch feat-n --base main --plan p 2>&1); rc=$?
check "close made sibling: a nested one too" "$rc:$out:$(ref "$R" feat-n):$(gone "$wn")" "0:removed $wn:deleted:gone"

# refuses dirty
R=$(newrepo dirty)
git -C "$R" worktree add -q ../wt-d -b feat-d
wd=$(top "$TMP/dirty/wt-d")
commit_in "$wd" f.txt
(cd "$wd" && pw mark >/dev/null)
merge_in "$R" feat-d
printf 'changed\n' > "$wd/f.txt"
printf 'new\n' > "$wd/u.txt"
mkdir -p "$wd/.dagents/sdd/p" && printf 'progress\n' > "$wd/.dagents/sdd/p/progress.md"
out=$(cd "$R" && pw close "$wd" --branch feat-d --base main --plan p 2>&1); rc=$?
check "close refuses dirty: exits 5" "$rc" "5"
has "close refuses dirty: names the modified file" "$out" "f.txt"
has "close refuses dirty: names the untracked file" "$out" "u.txt"
check "close refuses dirty: nothing changes" "$(gone "$wd"):$(ref "$R" feat-d):$(cat "$wd/f.txt"):$(cat "$wd/u.txt")" "present:kept:changed:new"
check "close refuses dirty: the plan's ledger stays" "$(cat "$wd/.dagents/sdd/p/progress.md")" "progress"

# moves state
R=$(newrepo state)
git -C "$R" worktree add -q ../wt-s -b feat-s
ws=$(top "$TMP/state/wt-s")
printf 'node_modules/\n.dagents/\n' > "$ws/.gitignore"
git -C "$ws" add .gitignore && git -C "$ws" commit -q -m ignore
(cd "$ws" && pw mark --plan p >/dev/null)
mkdir -p "$ws/.dagents/sdd/p" "$ws/.dagents/sdd/other" "$ws/.dagents/handoff" "$ws/.dagents/ui-proof" "$ws/node_modules"
printf 'progress\n' > "$ws/.dagents/sdd/p/progress.md"
printf 'brief\n' > "$ws/.dagents/sdd/other/brief.md"
printf 'handoff\n' > "$ws/.dagents/handoff/h.md"
printf '\211PNG\r\n' > "$ws/.dagents/ui-proof/shot.png"
printf '' > "$ws/.dagents/sdd/x.lock"
printf 'a\n' > "$ws/node_modules/a.js"
cp -R "$ws/.dagents" "$TMP/state/expect"
merge_in "$R" feat-s
out=$(cd "$R" && pw close ../wt-s --branch feat-s --base main --plan p 2>&1); rc=$?
dest="$R/.dagents/removed-worktrees/wt-s"
check "close moves state: exits 0" "$rc" "0"
check "close moves state: the files arrive byte-identical" \
  "$(for f in sdd/other/brief.md handoff/h.md ui-proof/shot.png; do cmp -s "$TMP/state/expect/$f" "$dest/$f" && printf '%s ' same || printf '%s ' differs; done)" "same same same "
check "close moves state: not the plan's workspace, the record, locks or ignore files" \
  "$(gone "$dest/sdd/p"):$(gone "$dest/sdd/worktree.json"):$(gone "$dest/sdd/x.lock"):$(find "$dest" -name .gitignore | wc -l | tr -d ' ')" "gone:gone:gone:0"
check "close moves state: the primary shows nothing new" "$(git -C "$R" status --porcelain --untracked-files=all | grep -c dagents)" "0"
has "close moves state: says where, and how many" "$out" "state moved to $dest (3 files)"
has "close moves state: names the ignored paths" "$out" "ignored paths removed with it: node_modules"
mkdir -p "$TMP/state/again"
git -C "$R" worktree add -q "$TMP/state/again/wt-s" -b feat-s2
ws2=$(top "$TMP/state/again/wt-s")
(cd "$ws2" && pw mark >/dev/null)
mkdir -p "$ws2/.dagents/handoff" && printf 'h2\n' > "$ws2/.dagents/handoff/h.md"
commit_in "$ws2" s2.txt
merge_in "$R" feat-s2
out=$(cd "$R" && pw close "$ws2" --branch feat-s2 --base main 2>&1)
has "close moves state: a second folder of that name lands beside it" "$out" "state moved to $dest-2 (1 files)"

# removal fails
R=$(newrepo fails)
git -C "$R" worktree add -q ../wt-f -b feat-f
wf=$(top "$TMP/fails/wt-f")
printf '.dagents/\n' > "$wf/.gitignore"
git -C "$wf" add .gitignore && git -C "$wf" commit -q -m ignore
(cd "$wf" && pw mark --plan p >/dev/null)
mkdir -p "$wf/.dagents/handoff" && printf 'keep me\n' > "$wf/.dagents/handoff/h.md"
mkdir -p "$wf/.dagents/sdd/p" && printf 'progress\n' > "$wf/.dagents/sdd/p/progress.md"
merge_in "$R" feat-f
mkdir -p "$TMP/bin"
real_git=$(command -v git)
cat > "$TMP/bin/git" <<WRAP
#!/usr/bin/env bash
prev=""
for a in "\$@"; do
  if [ "\$prev" = worktree ] && [ "\$a" = remove ]; then echo "fatal: cannot remove" >&2; exit 1; fi
  prev=\$a
done
exec "$real_git" "\$@"
WRAP
chmod +x "$TMP/bin/git"
out=$(cd "$R" && PATH="$TMP/bin:$PATH" pw close ../wt-f --branch feat-f --base main --plan p 2>&1); rc=$?
check "close removal fails: exits 6" "$rc" "6"
has "close removal fails: names git's message" "$out" "removal failed: fatal: cannot remove"
has "close removal fails: says how to finish later" "$out" "run later from $R"
check "close removal fails: everything back in place" \
  "$(gone "$wf"):$(ref "$R" feat-f):$(cd "$wf" && pw owned | jq -r .kind):$(cat "$wf/.dagents/handoff/h.md")" "present:kept:made:keep me"
check "close removal fails: the plan's ledger stays" "$(cat "$wf/.dagents/sdd/p/progress.md")" "progress"
check "close removal fails: nothing left aside" "$(find "$R/.dagents/removed-worktrees/wt-f" -type f 2>/dev/null | wc -l | tr -d ' ')" "0"

R=$(newrepo movefails)
git -C "$R" worktree add -q ../wt-g -b feat-g
wg=$(top "$TMP/movefails/wt-g")
printf '.dagents/\n' > "$wg/.gitignore"
git -C "$wg" add .gitignore && git -C "$wg" commit -q -m ignore
(cd "$wg" && pw mark >/dev/null)
mkdir -p "$wg/.dagents/handoff" && printf 'intact original\n' > "$wg/.dagents/handoff/bad.md" && printf 'other\n' > "$wg/.dagents/handoff/ok.md"
merge_in "$R" feat-g
mkdir -p "$TMP/bin2"
for tool in mv cp; do
  real=$(command -v "$tool")
  cat > "$TMP/bin2/$tool" <<WRAP
#!/usr/bin/env bash
case "\$*" in
  *bad.md*) [ "$tool" = cp ] && printf 'partial' > "\${@: -1}"; exit 1 ;;
esac
exec "$real" "\$@"
WRAP
  chmod +x "$TMP/bin2/$tool"
done
out=$(cd "$R" && PATH="$TMP/bin2:$PATH" pw close ../wt-g --branch feat-g --base main 2>&1); rc=$?
check "close removal fails: a file that cannot move aside ends it" "$rc:$(grep -c 'removal failed: cannot move' <<<"$out")" "6:1"
check "close removal fails: the original is never replaced by a partial copy" \
  "$(cat "$wg/.dagents/handoff/bad.md"):$(cat "$wg/.dagents/handoff/ok.md"):$(gone "$wg")" "intact original:other:present"

# never removes borrowed or unrecorded
R=$(newrepo borrowed)
git -C "$R" branch base2
git -C "$R" worktree add -q ../wt-b base2
wb=$(top "$TMP/borrowed/wt-b")
(cd "$wb" && pw cut auto/b >/dev/null)
commit_in "$wb" b.txt
merge_in "$R" auto/b
out=$(cd "$R" && pw close ../wt-b --branch auto/b --base main 2>&1); rc=$?
check "close never removes borrowed: kept on its branch" "$rc:$out" "0:kept $wb on base2"
(cd "$wb" && pw owned >/dev/null 2>&1); owned_rc=$?
check "close never removes borrowed: back on base2, branch and record gone" \
  "$(gone "$wb"):$(git -C "$wb" branch --show-current):$(ref "$R" auto/b):$owned_rc" "present:base2:deleted:3"
git -C "$R" worktree add -q ../wt-n -b feat-n
wu=$(top "$TMP/borrowed/wt-n")
commit_in "$wu" n.txt
merge_in "$R" feat-n
mkdir -p "$wu/.dagents/sdd/p" && printf 'progress\n' > "$wu/.dagents/sdd/p/progress.md"
out=$(cd "$R" && pw close ../wt-n --branch feat-n --base main --plan p 2>&1); rc=$?
check "close never removes unrecorded: kept as it is, the plan's workspace deleted" \
  "$rc:$out:$(ref "$R" feat-n):$(cat "$wu/n.txt"):$(gone "$wu/.dagents/sdd/p")" "0:kept $wu on feat-n:kept:n.txt:gone"
R=$(newrepo back)
git -C "$R" switch -q -c other
git -C "$R" worktree add -q ../wt-m main
wm=$(top "$TMP/back/wt-m")
(cd "$wm" && pw cut auto/m >/dev/null)
commit_in "$wm" m.txt
git -C "$R" branch -f main auto/m
out=$(cd "$R" && pw close ../wt-m --branch auto/m --base main 2>&1); rc=$?
check "close never removes borrowed: returns to main" "$rc:$out:$(git -C "$wm" branch --show-current):$(ref "$R" auto/m)" "0:kept $wm on main:main:deleted"
R=$(newrepo refused)
commit_in "$R" c.txt
git -C "$R" branch base3
git -C "$R" worktree add -q ../wt-r base3
wr=$(top "$TMP/refused/wt-r")
(cd "$wr" && pw cut auto/r --plan p >/dev/null)
printf 'auto\n' > "$wr/c.txt" && git -C "$wr" commit -q -am r
merge_in "$R" auto/r
printf 'dirty\n' > "$wr/c.txt"
mkdir -p "$wr/.dagents/sdd/p" && printf 'progress\n' > "$wr/.dagents/sdd/p/progress.md"
out=$(cd "$R" && pw close ../wt-r --branch auto/r --base main --plan p 2>&1); rc=$?
(cd "$wr" && pw owned >/dev/null 2>&1); owned_rc=$?
check "close borrowed: a refused switch exits 6, on BRANCH with its record and ledger" \
  "$rc:${out%%:*}:$(git -C "$wr" branch --show-current):$owned_rc:$(ref "$R" auto/r):$(cat "$wr/c.txt"):$(gone "$wr/.dagents/sdd/p")" \
  "6:switch failed:auto/r:0:kept:dirty:present"
R=$(newrepo held)
git -C "$R" branch base4
git -C "$R" worktree add -q ../wt-h base4
wh=$(top "$TMP/held/wt-h")
(cd "$wh" && pw cut auto/h >/dev/null)
commit_in "$wh" h.txt
merge_in "$R" auto/h
git -C "$R" switch -q base4
out=$(cd "$R" && pw close ../wt-h --branch auto/h --base main 2>&1); rc=$?
check "close borrowed: a returnTo branch another checkout holds detaches at its head" \
  "$rc:$out:$(git -C "$wh" rev-parse HEAD):$(ref "$R" auto/h)" \
  "0:kept $wh on detached $(git -C "$R" rev-parse --short=7 base4):$(git -C "$R" rev-parse base4):deleted"
R=$(newrepo moved)
git -C "$R" branch base5
git -C "$R" worktree add -q ../wt-v base5
wv=$(top "$TMP/moved/wt-v")
(cd "$wv" && pw cut auto/v --plan p >/dev/null)
commit_in "$wv" v.txt
merge_in "$R" auto/v
git -C "$wv" switch -q -c elsewhere
mkdir -p "$wv/.dagents/sdd/p" && printf 'progress\n' > "$wv/.dagents/sdd/p/progress.md"
out=$(cd "$R" && pw close ../wt-v --branch auto/v --base main --plan p 2>&1); rc=$?
(cd "$wv" && pw owned >/dev/null 2>&1); owned_rc=$?
check "close borrowed: off BRANCH it stays put; BRANCH, record and workspace go" \
  "$rc:$out:$(git -C "$wv" branch --show-current):$(ref "$R" auto/v):$owned_rc:$(gone "$wv/.dagents/sdd/p")" \
  "0:kept $wv on elsewhere:elsewhere:deleted:3:gone"

# refuses unmerged
R=$(newrepo unmerged)
git -C "$R" worktree add -q ../wt-u -b feat-u
wu=$(top "$TMP/unmerged/wt-u")
commit_in "$wu" u.txt
(cd "$wu" && pw mark >/dev/null)
out=$(cd "$R" && pw close ../wt-u --branch feat-u --base main 2>&1); rc=$?
check "close refuses unmerged: a linked worktree" "$rc:$out:$(gone "$wu"):$(ref "$R" feat-u)" "4:feat-u is not merged into main:present:kept"
R2=$(newrepo offbranch)
git -C "$R2" worktree add -q ../wt-o -b feat-o
wo=$(top "$TMP/offbranch/wt-o")
(cd "$wo" && pw mark >/dev/null)
commit_in "$wo" o.txt
merge_in "$R2" feat-o
git -C "$wo" switch -q -c side
commit_in "$wo" side.txt
out=$(cd "$R2" && pw close ../wt-o --branch feat-o --base main 2>&1); rc=$?
check "close refuses unmerged: a made worktree off BRANCH is judged by its HEAD" \
  "$rc:$out:$(gone "$wo"):$(git -C "$wo" log -1 --format=%s):$(ref "$R2" feat-o)" "4:HEAD is not merged into main:present:side.txt:kept"
out=$(cd "$R" && pw close "$R" --branch feat-u --base main 2>&1); rc=$?
check "close refuses unmerged: the primary" "$rc:$out:$(ref "$R" feat-u)" "4:feat-u is not merged into main:kept"
out=$(cd "$R" && pw close ../wt-u --branch feat-u --base main --discard 2>&1); rc=$?
check "close refuses unmerged: --discard removes it" "$rc:$out:$(gone "$wu"):$(ref "$R" feat-u)" "0:removed $wu:gone:deleted"

# legacy .worktrees
R=$(newrepo legacy)
git -C "$R" worktree add -q .worktrees/w1 -b w1
wl=$(top "$R/.worktrees/w1")
commit_in "$wl" l.txt
merge_in "$R" w1
out=$(cd "$R" && pw close .worktrees/w1 --branch w1 --base main 2>&1); rc=$?
check "close legacy .worktrees: removed with no record" "$rc:$out:$(gone "$wl")" "0:removed $wl:gone"

# in place
R=$(newrepo inplace)
git -C "$R" switch -q -c feat-p
commit_in "$R" p.txt
git -C "$R" switch -q main
merge_in "$R" feat-p
mkdir -p "$R/.dagents/sdd/p"
out=$(cd "$R" && pw close "$R" --branch feat-p --base main --plan p 2>&1); rc=$?
check "close in place: removes the branch and the workspace" \
  "$rc:$out:$(ref "$R" feat-p):$(gone "$R/.dagents/sdd/p")" "0:in place: removed branch feat-p:deleted:gone"
git -C "$R" switch -q -c feat-p
out=$(cd "$R" && pw close "$R" --branch feat-p --base main 2>&1); rc=$?
case $out in "in place: branch feat-p kept: "?*) shape=kept ;; *) shape="$out" ;; esac
check "close in place: a checked-out branch is kept" "$rc:$shape:$(ref "$R" feat-p)" "0:kept:kept"

# a --plan that is no single path component is refused before anything goes
R=$(newrepo badplan)
git -C "$R" switch -q -c feat-b
commit_in "$R" b.txt
git -C "$R" switch -q main
merge_in "$R" feat-b
mkdir -p "$R/.dagents/sdd/other"
for bad in / . ..; do
  out=$(cd "$R" && pw close "$R" --branch feat-b --base main --plan "$bad" 2>&1); rc=$?
  check "close: --plan $bad exits 2 and removes nothing" \
    "$rc:$out:$(ref "$R" feat-b):$(gone "$R/.dagents/sdd/other")" "2:plan-worktree: --plan names no plan: $bad:kept:present"
done

# outside
mkdir -p "$TMP/outside"
(cd "$R" && pw close "$TMP/outside" --branch feat-p --base main >/dev/null 2>&1)
check "close outside: exits 2" "$?" "2"

# close refuses a corrupt record and a run from inside the worktree it removes
R=$(newrepo corrupt)
git -C "$R" worktree add -q ../wt-k -b feat-k
wk=$(top "$TMP/corrupt/wt-k")
(cd "$wk" && pw mark >/dev/null)
printf 'not json\n' > "$wk/.dagents/sdd/worktree.json"
out=$(cd "$R" && pw close ../wt-k --branch feat-k --base main 2>&1); rc=$?
check "close: a corrupt record exits 2 naming it" "$rc:$out:$(gone "$wk")" "2:$wk/.dagents/sdd/worktree.json holds no readable record:present"
R=$(newrepo inside)
git -C "$R" worktree add -q ../wt-i -b feat-i
wi=$(top "$TMP/inside/wt-i")
(cd "$wi" && pw mark >/dev/null)
out=$(cd "$wi" && pw close . --branch feat-i --base main 2>&1); rc=$?
check "close: run inside the worktree it removes exits 6 and keeps it" "$rc:$(sed -n 1p <<<"$out"):$(gone "$wi")" "6:removal failed: close runs inside $wi:present"

# --- a feature workspace ---
. "$HERE/fixtures/workspace.sh"
mkdir -p "$TMP/wsr"
ws_repo "$TMP/wsr/p"
PR=$(top "$TMP/wsr/p")
PROG=docs/dagents/registers/2026-11-28-data-programme.md
git -C "$PR" worktree add -q -b feat/data ../p-data
WS=$(top "$TMP/wsr/p-data")
ws_hand "$WS" "$PROG"
listed() { git -C "$PR" worktree list --porcelain | tr -d '\r' | grep -qxF "worktree $1" && echo listed || echo unlisted; }
sum=$(cksum < "$WS/.dagents/sdd/workspace.json")

XP=docs/dagents/plans/2026-11-29-x.md
out=$(cd "$WS" && pw cut plan/x --plan "$XP" 2>&1); rc=$?
check "workspace: cut writes a borrowed record returning to the workspace branch" \
  "$rc:$(git -C "$WS" branch --show-current):$(cd "$WS" && pw owned | jq -r '[.kind, .returnTo] | join(" ")'):$(cksum < "$WS/.dagents/sdd/workspace.json")" \
  "0:plan/x:borrowed feat/data:$sum"

commit_in "$WS" x.txt
git -C "$PR" branch -f feat/data plan/x
mkdir -p "$WS/.dagents/sdd/2026-11-29-x"
out=$(cd "$PR" && pw close "$WS" --branch plan/x --base feat/data --plan "$XP" 2>&1); rc=$?
check "workspace: a borrowed close returns to the workspace branch" \
  "$rc:$(git -C "$WS" branch --show-current):$(ref "$PR" plan/x):$(gone "$WS/.dagents/sdd/workspace.json")" \
  "0:feat/data:deleted:present"

LP=docs/dagents/plans/2026-11-29-lane.md
LANE=$(ws_lane_hand "$WS" "$LP") && [ -d "$LANE" ] || LANE="$TMP/no-lane"
mkdir -p "$LANE/.dagents/sdd/other" "$LANE/.dagents/sdd/2026-11-29-lane"
printf 'x\n' > "$LANE/.dagents/sdd/other/x"
printf '{}\n' > "$LANE/.dagents/sdd/2026-11-29-lane/review.json"
commit_in "$LANE" lane.txt
merge_in "$WS" feat/data--lane
out=$(cd "$WS" && pw close "$LANE" --branch feat/data--lane --base feat/data --plan "$LP" 2>&1); rc=$?
parked="$PR/.dagents/removed-worktrees/$(basename "$LANE")"
check "workspace: a lane close parks its state but not the plan's own" \
  "$rc:$(gone "$LANE"):$(ref "$PR" feat/data--lane):$(gone "$parked/sdd/other/x"):$(gone "$parked/sdd/2026-11-29-lane")" \
  "0:gone:deleted:present:gone"
has "workspace: a lane close names the parked state" "$out" "state moved to $parked (1 files)"

git -C "$PR" branch plan/y feat/data
out=$(cd "$PR" && pw close "$WS" --branch plan/y --base feat/data 2>&1); rc=$?
check "workspace: A28 close never removes a workspace or its branch: unrecorded" \
  "$rc:$out:$(listed "$WS"):$(ref "$PR" feat/data):$(ref "$PR" plan/y)" \
  "4:$WS is the feature workspace of $PROG; remove it with workspace remove:listed:kept:kept"
git -C "$PR" worktree add -q -b o1 ../p-o1 feat/data
out=$(cd "$PR" && pw close ../p-o1 --branch feat/data --base feat/data 2>&1); rc=$?
check "workspace: A28 close never removes a workspace or its branch: --branch" \
  "$rc:$out:$(listed "$WS"):$(ref "$PR" feat/data)" \
  "4:feat/data is the branch of feature workspace $WS; remove it with workspace remove:listed:kept"

jq -n --arg p "$(ws_native "$PR")" '{kind: "made", madeFor: null, branch: "feat/data", returnTo: null, primary: $p, at: 1760000000}' \
  > "$WS/.dagents/sdd/worktree.json"
out=$(cd "$PR" && pw close "$WS" --branch plan/y --base feat/data 2>&1); rc=$?
check "workspace: A28 close never removes a workspace or its branch: made" \
  "$rc:$out:$(listed "$WS"):$(ref "$PR" feat/data)" \
  "4:$WS is the feature workspace of $PROG; remove it with workspace remove:listed:kept"
rm -f "$WS/.dagents/sdd/worktree.json"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
