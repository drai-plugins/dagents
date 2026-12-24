#!/usr/bin/env bash
# ci-run push pushes a plan's work branch to origin, dispatches each workflow a
# counted gate's CI: field names with inputs, finds the runs for the pushed
# commit, records them in <workspace>/ci-run.json and prints which heavy
# commands CI covers. Every case works in one throwaway repository whose origin
# is a bare repository beside it; gh is a PATH shim that logs its arguments and
# answers `run list` from a file the case writes. HOME points into the
# temporary directory.
#
# ci-run verdict reads each recorded run and writes one suites.tsv row per
# command a green run covers; ci-run drop-branch deletes the branch a push
# created, under a lease on the pushed commit. For them the shim answers
# `run view <id> --json …` from $TMP/gh-view-<id>.json, `run view <id>
# --log-failed` from $TMP/gh-log-<id>.txt and `api …/runs/<id> --jq .path` from
# $TMP/gh-path-<id>.txt, printing nothing for a file that is absent.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"
CI_RUN="$P/scripts/ci-run"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <text> <needle>
  case $2 in
    *"$3"*) printf 'ok   - %s\n' "$1"; pass=$((pass + 1)) ;;
    *) printf 'FAIL - %s\n       missing: [%s]\n       in:      [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)) ;;
  esac
}
lacks() { # lacks <name> <text> <needle>
  case $2 in
    *"$3"*) printf 'FAIL - %s\n       holds: [%s]\n       in:    [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)) ;;
    *) printf 'ok   - %s\n' "$1"; pass=$((pass + 1)) ;;
  esac
}

TMP=$(mktemp -d)
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m "$TMP"); fi
# A PATH entry takes the POSIX form: Git Bash splits a C:/ path at its colon.
path_entry() { if command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s' "$1"; fi; }
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1
# One second, not 120, for a workflow that has no run.
export CI_RUN_FIND_SECONDS=1

path_without() { # path_without NAME — PATH with a stand-in directory of links for each entry holding NAME
  local d m out='' IFS=:
  for d in $PATH; do
    if [ -x "$d/$1" ] || [ -x "$d/$1.exe" ]; then
      m="$TMP/without/$(printf '%s' "$d" | tr -c 'A-Za-z0-9' '_')"
      mkdir -p "$m"
      ln -s "$d"/* "$m/" 2>/dev/null
      rm -f "$m/$1" "$m/$1.exe"
      d=$(path_entry "$m")
    fi
    out=${out:+$out:}$d
  done
  printf '%s\n' "$out"
}
NOGH_PATH=$(path_without gh)

export GH_LOG="$TMP/gh.log" GH_RUNS="$TMP/gh-runs.json" GIT_LOG="$TMP/git.log"
export GH_DIR="$TMP" PROBE_LOG="$TMP/probe.log"
: > "$PROBE_LOG"
REAL_GIT=$(command -v git)
export REAL_GIT
mkdir -p "$TMP/shim" "$TMP/gitshim"
cat > "$TMP/shim/gh" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$GH_LOG"
case "${1-} ${2-}" in
  'run list') ;;
  'run view')
    case " $* " in
      *' --log-failed '*) [ ! -f "$GH_DIR/gh-log-$3.txt" ] || cat "$GH_DIR/gh-log-$3.txt" ;;
      *) [ -f "$GH_DIR/gh-view-$3.json" ] || exit 1; cat "$GH_DIR/gh-view-$3.json" ;;
    esac
    exit 0 ;;
  api\ *)
    [ ! -f "$GH_DIR/gh-path-${2##*/}.txt" ] || cat "$GH_DIR/gh-path-${2##*/}.txt"
    exit 0 ;;
  *) exit 0 ;;
esac
wf='' sha='' ev=''
while [ $# -gt 0 ]; do
  case $1 in
    --workflow) wf=$2; shift 2 ;;
    --commit) sha=$2; shift 2 ;;
    --event) ev=$2; shift 2 ;;
    *) shift ;;
  esac
done
[ -s "$GH_RUNS" ] || { printf '[]\n'; exit 0; }
jq -c --arg w "$wf" --arg s "$sha" --arg e "$ev" \
  '[.[] | select(.workflow == $w and .headSha == $s and ($e == "" or .event == $e)) | {databaseId, headSha}]' < "$GH_RUNS"
EOF
cat > "$TMP/gitshim/git" <<'EOF'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$GIT_LOG"
exec "$REAL_GIT" "$@"
EOF
chmod +x "$TMP/shim/gh" "$TMP/gitshim/git"
PATH="$(path_entry "$TMP/shim"):$PATH"
export PATH
: > "$GH_LOG"

ORIGIN="$TMP/origin.git"
REPO="$TMP/repo"
git init -q --bare -b main "$ORIGIN"
cat > "$ORIGIN/hooks/pre-receive" <<EOF
#!/bin/sh
[ ! -e "$TMP/reject" ] || exit 1
printf 'push\n' >> "$TMP/pushes"
EOF
chmod +x "$ORIGIN/hooks/pre-receive"
pushes() { if [ -f "$TMP/pushes" ]; then wc -l < "$TMP/pushes" | tr -d ' '; else echo 0; fi; }
remote() { git ls-remote "$ORIGIN" | tr -d '\r' | sort; }

git init -q -b main "$REPO"
g() { git -C "$REPO" "$@"; }
g config user.name Tester
g config user.email tester@example.com
mkdir -p "$REPO/.github/workflows" "$REPO/docs/dagents/plans" "$REPO/plugins/u"
printf 'name: Validate marketplace\non:\n  pull_request:\n  workflow_dispatch:\n    inputs:\n      scope:\n        default: full\n' \
  > "$REPO/.github/workflows/validate.yml"
printf 'name: Release\non:\n  push:\n    branches: [main]\n' > "$REPO/.github/workflows/release.yml"
MANIFEST=$(cd "$REPO" && bash "$P/scripts/dagents-path" docs gates.md | tr -d '\r')
mkdir -p "$(dirname "$MANIFEST")"
sed 's/^|//' > "$MANIFEST" <<'GATES'
|# Gates
|
|## 1. Tests
|Tier: branch
|Setup: `unset C`
|Command: `node t.mjs`
|Evidence: exit
|CI: validate.yml scope=slice from={base}
|
|## 2. Unit u
|Tier: branch
|Command: `node u.mjs`
|Paths: plugins/u/*
|Evidence: exit
|CI: validate.yml scope=slice from={base}
|
|## 3. Lint
|Tier: branch
|Command: `node l.mjs`
|Evidence: exit
GATES
# One plan per case: a plan's workspace holds its own ci-run.json.
for name in p q e z s pd r v1 v2 v3 w k n; do
  sed 's/^|//' > "$REPO/docs/dagents/plans/$name.md" <<'PLAN'
|# P
|
|**Goal:** Fixture.
|
|**Spec:** `s.md`
|
|**Integration check:** `unset C && node t.mjs`
|
|**CI:** `.github/workflows/*.yml` — platforms: ubuntu-latest — local: `node k.mjs` — uncovered: none
|
|### Task 1: One
|
|body
PLAN
done
# Plan w names one workflow, and no counted gate declares it.
sed 's#workflows/\*\.yml#workflows/release.yml#' "$REPO/docs/dagents/plans/p.md" > "$REPO/docs/dagents/plans/w.md"
# The integration check's command: it leaves a line each time it runs.
printf '%s\n' "import { appendFileSync } from 'node:fs';" "appendFileSync(process.env.PROBE_LOG, 'ran\\n');" > "$REPO/t.mjs"
printf 'one\n' > "$REPO/a.txt"
g add -A
g commit -q -m one
g remote add origin "$ORIGIN"
g push -q origin main 2>/dev/null

workspace() { (cd "$REPO" && bash "$P/scripts/sdd-workspace" "docs/dagents/plans/$1.md" | tr -d '\r'); }
branch() { # branch <name> <from> — a new branch with one commit of its own
  g checkout -q -b "$1" "$2"
  printf '%s\n' "$1" >> "$REPO/a.txt"
  g commit -q -am "$1"
}
run_at() { # run_at <id> <workflow file> — gh answers a dispatched lookup with this run at HEAD
  printf '[{"databaseId":%s,"workflow":"%s","headSha":"%s","event":"workflow_dispatch"}]\n' "$1" "$2" "$(g rev-parse HEAD)" > "$GH_RUNS"
}
push() { # push <plan name> — stdout in $out, stderr in $err, exit code in $rc
  out=$(cd "$REPO" && timeout 120 bash "$CI_RUN" push "docs/dagents/plans/$1.md" 2>"$TMP/err" < /dev/null); rc=$?
  err=$(cat "$TMP/err")
}
sha7() { g rev-parse --short HEAD; }
lines() { printf '%s\n' "$@"; }

# --- a declared workflow is dispatched once, and coverage is printed ----------
g checkout -q -b feat/x main
printf 'u\n' > "$REPO/plugins/u/a.txt"
g add plugins/u/a.txt
g commit -q -m u
SHA=$(g rev-parse HEAD)
MB=$(g merge-base main HEAD)
run_at 501 validate.yml
push p
check "push dispatches a declared workflow once and prints coverage" "$rc|$out" "0|$(lines \
  "ci: pushed $(sha7) to origin/feat/x" \
  'ci: run 501 (validate.yml)' \
  'ci: no run: release.yml' \
  'covered: unset C && node t.mjs' \
  'covered: node u.mjs' \
  'covered: node k.mjs' \
  'local: node l.mjs')"
check "two counted gates with one CI value give one dispatch, with the gate's inputs" \
  "$(grep '^workflow run' "$GH_LOG")" "workflow run validate.yml --ref feat/x -f scope=slice -f from=$MB"
check "the dispatched run is looked up by its event" \
  "$(grep -c -- "^run list --workflow validate.yml --commit $SHA --event workflow_dispatch --limit 1 --json databaseId,headSha\$" "$GH_LOG")" "1"
check "origin has the branch at the pushed commit" "$(git -C "$ORIGIN" rev-parse refs/heads/feat/x)" "$SHA"
WS=$(workspace p)
check "the state file records the branch, the commit, that the push created it, and the run" \
  "$(jq -c . < "$WS/ci-run.json" | tr -d '\r')" \
  "{\"branch\":\"feat/x\",\"sha\":\"$SHA\",\"created\":true,\"runs\":[{\"id\":501,\"workflow\":\"validate.yml\",\"dispatched\":true}]}"
lacks "no pull request is opened" "$(cat "$GH_LOG")" "pr create"

# --- a second push cancels the run it supersedes ------------------------------
printf 'v\n' >> "$REPO/plugins/u/a.txt"
g commit -q -am v
SHA2=$(g rev-parse HEAD)
: > "$GH_LOG"
run_at 502 validate.yml
push p
check "a second push cancels the run it supersedes" \
  "$(grep -E '^(run cancel|workflow run)' "$GH_LOG" | tr '\n' ';')" \
  "run cancel 501;workflow run validate.yml --ref feat/x -f scope=slice -f from=$MB;"
check "the second push records its own run, and the branch is still one ci-run created" \
  "$(jq -c . < "$WS/ci-run.json" | tr -d '\r')" \
  "{\"branch\":\"feat/x\",\"sha\":\"$SHA2\",\"created\":true,\"runs\":[{\"id\":502,\"workflow\":\"validate.yml\",\"dispatched\":true}]}"

# --- a push at the commit of the run it cancelled -----------------------------
# gh still lists run 502 for this commit: the push cancelled it and must not
# take it for the run of its own dispatch.
: > "$GH_LOG"
push p
check "a push at the same commit does not record the run it cancelled" "$rc|$out" "0|$(lines \
  "ci: pushed $(sha7) to origin/feat/x" \
  "ci: none — no run for $(sha7) within 1 s" \
  'ci: none — release.yml does not run for a pushed branch')"
check "the cancelled run leaves the state file" "$(jq -c '[.sha, .runs]' < "$WS/ci-run.json" | tr -d '\r')" "[\"$SHA2\",[]]"
has "and it was cancelled before the new dispatch" "$(grep -E '^(run cancel|workflow run)' "$GH_LOG" | tr '\n' ';')" "run cancel 502;workflow run validate.yml"

# --- a CI gate whose Paths match no changed file ------------------------------
branch feat/y main
run_at 601 validate.yml
push q
check "a CI gate whose Paths match nothing is not counted" "$rc|$out" "0|$(lines \
  "ci: pushed $(sha7) to origin/feat/y" \
  'ci: run 601 (validate.yml)' \
  'ci: no run: release.yml' \
  'covered: unset C && node t.mjs' \
  'covered: node k.mjs' \
  'local: node l.mjs')"
lacks "the uncounted gate is absent from the output" "$out" "node u.mjs"

# --- a branch that existed on origin is not one ci-run created ----------------
branch feat/e main
g push -q origin feat/e 2>/dev/null
printf 'e2\n' >> "$REPO/a.txt"
g commit -q -am e2
run_at 651 validate.yml
push e
check "a branch origin already had is recorded as not created" "$(jq -r .created < "$(workspace e)/ci-run.json" | tr -d '\r')" "false"

# --- a workflow no gate declares ----------------------------------------------
branch feat/z main
cp "$MANIFEST" "$TMP/gates.keep"
grep -v '^CI:' "$TMP/gates.keep" > "$MANIFEST"
: > "$GH_LOG"
: > "$GH_RUNS"
push z
check "a workflow no gate declares is never dispatched" "$(grep -c '^workflow run' "$GH_LOG")" "0"
check "with no run, each named workflow is said not to run for a pushed branch" "$rc|$out" "0|$(lines \
  "ci: pushed $(sha7) to origin/feat/z" \
  'ci: none — release.yml does not run for a pushed branch' \
  'ci: none — validate.yml does not run for a pushed branch')"
has "a workflow named without inputs is looked up for the pushed commit" "$(cat "$GH_LOG")" \
  "run list --workflow validate.yml --commit $(g rev-parse HEAD) --limit 1 --json databaseId,headSha"
check "and never by the dispatch event" "$(grep -c -- '--event' "$GH_LOG")" "0"
cp "$TMP/gates.keep" "$MANIFEST"

# --- no run within the bound --------------------------------------------------
branch feat/s main
: > "$GH_LOG"
: > "$GH_RUNS"
before=$(pushes)
t0=$SECONDS
CI_RUN_FIND_SECONDS=2 push s
took=$((SECONDS - t0))
check "no run within the bound is said once, and nothing is covered" "$rc|$out" "0|$(lines \
  "ci: pushed $(sha7) to origin/feat/s" \
  "ci: none — no run for $(sha7) within 2 s" \
  'ci: none — release.yml does not run for a pushed branch')"
check "the bound is shared by the two lookups (took ${took}s)" "$([ "$took" -lt 10 ] && echo yes || echo no)" "yes"
check "no run within the bound pushes once" "$(($(pushes) - before))" "1"
check "the workflow is dispatched once" "$(grep -c '^workflow run' "$GH_LOG")" "1"
check "the push is recorded with no run" "$(jq -c '[.branch, .created, .runs]' < "$(workspace s)/ci-run.json" | tr -d '\r')" '["feat/s",true,[]]'

# --- a base branch or a detached HEAD -----------------------------------------
remote_before=$(remote)
: > "$GH_LOG"
g checkout -q main
push p
check "main pushes nothing" "$rc|$out" "0|ci: none — main is a base branch"
g checkout -q -b master main
push p
check "master pushes nothing" "$rc|$out" "0|ci: none — master is a base branch"
g checkout -q -b trunk main
g update-ref refs/remotes/origin/trunk main
g symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk
push p
check "the remote's default branch pushes nothing" "$rc|$out" "0|ci: none — trunk is a base branch"
g symbolic-ref -d refs/remotes/origin/HEAD
g update-ref -d refs/remotes/origin/trunk
g checkout -q -b develop main
printf 'd1\n' >> "$REPO/a.txt"; g commit -q -am d1
printf 'd2\n' >> "$REPO/a.txt"; g commit -q -am d2
printf '{"action":"pr","base":"develop"}\n' > "$(workspace pd)/finish.json"
push pd
check "the plan's base branch pushes nothing" "$rc|$out" "0|ci: none — develop is a base branch"
g checkout -q --detach
push p
check "a detached HEAD pushes nothing" "$rc|$out" "0|ci: none — HEAD is detached"
check "origin is unchanged after the five refusals" "$(remote)" "$remote_before"
check "a refusal calls gh for nothing" "$(wc -l < "$GH_LOG" | tr -d ' ')" "0"

# --- {base} is the merge base with the plan's base ------------------------------
branch feat/d develop
g branch -q --set-upstream-to=develop feat/d
run_at 701 validate.yml
push pd
check "a push keeps the upstream that names the branch's base" "$(g rev-parse --symbolic-full-name '@{u}')" "refs/heads/develop"
check "{base} is the merge base with the plan base, not with main" \
  "$(grep '^workflow run' "$GH_LOG")|$([ "$(g merge-base develop HEAD)" != "$(g merge-base main HEAD)" ] && echo differ)" \
  "workflow run validate.yml --ref feat/d -f scope=slice -f from=$(g merge-base develop HEAD)|differ"

# --- heavyRun local -----------------------------------------------------------
branch feat/l main
bash "$P/scripts/dagents-config" set heavyRun local > /dev/null
remote_before=$(remote)
: > "$GH_LOG"
push r
check "heavyRun local pushes nothing" "$rc|$out" "0|ci: none — heavyRun is local"
check "origin is unchanged and gh is not called" "$([ "$(remote)" = "$remote_before" ] && echo same)|$(wc -l < "$GH_LOG" | tr -d ' ')" "same|0"
bash "$P/scripts/dagents-config" set heavyRun ci > /dev/null

# --- a rejected push ----------------------------------------------------------
: > "$TMP/reject"
: > "$GIT_LOG"
PATH="$(path_entry "$TMP/gitshim"):$PATH" push r
rm -f "$TMP/reject"
check "a rejected push is not forced" "$rc|$out" "0|ci: none — push rejected"
has "the push went through git once, as a plain refspec" "$(grep '^push ' "$GIT_LOG")" "push -u origin refs/heads/feat/l:refs/heads/feat/l"
check "no git call forces or carries a + refspec" "$(grep -cE -- '--force|(^| )\+' "$GIT_LOG")" "0"
check "origin does not have the rejected branch" "$(git ls-remote "$ORIGIN" refs/heads/feat/l | wc -l | tr -d ' ')" "0"
check "a rejected push records nothing" "$([ -e "$(workspace r)/ci-run.json" ] && echo yes || echo no)" "no"

# --- verdict: a green run is a pass suite-run reuses ---------------------------
RECORD="$(cd "$REPO" && bash "$P/scripts/dagents-path" state | tr -d '\r')/suites.tsv"
TAB=$'\t'
key() { # key <command text> — the key suite-run records for bash -c <command text>
  local k
  k=$(printf '%q ' bash -c "$1")
  printf '%s' "${k% }"
}
view() { # view <id> <head sha> <status> <conclusion> [<job>=<conclusion> ...] — what gh answers for the run
  local id=$1 head=$2 status=$3 conclusion=$4 jobs='' j
  shift 4
  for j in "$@"; do jobs="$jobs${jobs:+,}{\"name\":\"${j%%=*}\",\"conclusion\":\"${j#*=}\"}"; done
  printf '{"headSha":"%s","status":"%s","conclusion":"%s","url":"https://github.com/o/r/actions/runs/%s","workflowName":"Validate marketplace","jobs":[%s]}\n' \
    "$head" "$status" "$conclusion" "$id" "$jobs" > "$TMP/gh-view-$id.json"
}
verdict() { # verdict <plan name> [<id> ...] — stdout in $out, stderr in $err, exit code in $rc
  local name=$1
  shift
  out=$(cd "$REPO" && timeout 120 bash "$CI_RUN" verdict "docs/dagents/plans/$name.md" "$@" 2>"$TMP/err" < /dev/null); rc=$?
  err=$(cat "$TMP/err")
}
rows() { # rows <source> — the record's rows of that source, the end time shown as T
  [ -f "$RECORD" ] || return 0
  tr -d '\r' < "$RECORD" | S=$1 awk 'BEGIN { FS = OFS = "\t" }
    $11 == ENVIRON["S"] { $6 = ($6 ~ /^[0-9]+$/ ? "T" : "not a time: " $6); print }'
}
row() { # row <sha> <command text> <tree> <run id> — the row a green run writes
  printf '%s\tclean\t%s\t0\thttps://github.com/o/r/actions/runs/%s\tT\t-\t%s\theavy\t0\tci:%s' "$1" "$(key "$2")" "$4" "$3" "$4"
}
row_count() { if [ -f "$RECORD" ]; then wc -l < "$RECORD" | tr -d ' '; else echo 0; fi; }
probes() { wc -l < "$PROBE_LOG" | tr -d ' '; }
integration() { # integration — suite-run of the integration check: stdout in $out, exit code in $rc
  out=$(cd "$REPO" && timeout 120 bash "$P/scripts/suite-run" -- bash -c 'unset C && node t.mjs' 2>/dev/null < /dev/null); rc=$?
}
fresh() { # fresh <branch> <plan name> <run id> — a branch off main that changes plugins/u, pushed with that run dispatched
  g checkout -q -b "$1" main
  mkdir -p "$REPO/plugins/u"
  printf '%s\n' "$1" > "$REPO/plugins/u/a.txt"
  g add plugins/u/a.txt
  g commit -q -m "$1"
  run_at "$3" validate.yml
  push "$2"
}
KEY_T=$(key 'unset C && node t.mjs')
KEY_U=$(key 'node u.mjs')
KEY_K=$(key 'node k.mjs')

fresh feat/v1 v1 501
PUSHED=$(g rev-parse HEAD)
TREE=$(g rev-parse 'HEAD^{tree}')
view 501 "$PUSHED" completed success job-a=success job-b=success
: > "$GH_LOG"
verdict v1
check "a green run read from the state file is a pass for each covered command" "$rc|$out" "0|$(lines \
  'suite: pass (CI run 501)' 'suite: pass (CI run 501)' 'suite: pass (CI run 501)')"
check "each covered command gets a row at the pushed commit and its tree, with the run as its source" "$(rows ci:501)" "$(lines \
  "$(row "$PUSHED" 'unset C && node t.mjs' "$TREE" 501)" \
  "$(row "$PUSHED" 'node u.mjs' "$TREE" 501)" \
  "$(row "$PUSHED" 'node k.mjs' "$TREE" 501)")"
has "the run is read with the fields the verdict needs" "$(cat "$GH_LOG")" "run view 501 --json headSha,conclusion,status,url,jobs"
check "a recorded run's workflow is not asked of gh" "$(grep -c '^api ' "$GH_LOG")" "0"
integration
check "suite-run reuses the CI pass for the integration check, and the command never runs" \
  "$rc|$(sed 's/ ([^;]*; CI run / (AGE; CI run /' <<< "$out")|$(probes)" \
  "0|$(lines "suite: reused pass at ${PUSHED:0:7} (AGE; CI run 501)" 'log: https://github.com/o/r/actions/runs/501')|0"

# --- verdict: a run is matched by its workflow file ----------------------------
# Every run gh answers carries the display name "Validate marketplace", which
# is no file name: a credit matched on it would write no row above.
check "a recorded run credits its workflow's gate, and the display name is never asked for" \
  "$(rows ci:501 | sed -n 1p | cut -f3)|$(grep -c 'workflowName' "$GH_LOG")" "$KEY_T|0"
view 778 "$PUSHED" completed success job-a=success
printf '.github/workflows/validate.yml\n' > "$TMP/gh-path-778.txt"
verdict v1 778
check "a run the state file does not hold is matched by the file gh reports for it" "$rc|$(rows ci:778 | cut -f3,11)" "0|$(lines \
  "$KEY_T${TAB}ci:778" "$KEY_U${TAB}ci:778" "$KEY_K${TAB}ci:778")"
has "the file is asked by an endpoint with no leading slash" "$(cat "$GH_LOG")" "api repos/{owner}/{repo}/actions/runs/778 --jq .path"
view 779 "$PUSHED" completed success job-a=success
before=$(row_count)
verdict v1 779
check "a run that names no workflow file credits nothing" "$rc|$out|$(($(row_count) - before))" \
  "3|ci: none — run 779 names no workflow file|0"

# --- verdict: the row names the pushed commit ----------------------------------
fresh feat/v2 v2 511
PUSHED2=$(g rev-parse HEAD)
TREE2=$(g rev-parse 'HEAD^{tree}')
printf 'later\n' >> "$REPO/a.txt"
g commit -q -am later
LATER=$(g rev-parse HEAD)
view 511 "$PUSHED2" completed success job-a=success
verdict v2
check "the row names the pushed commit and its tree, not HEAD" \
  "$rc|$(rows ci:511 | cut -f1,8 | sort -u)|$([ "$LATER" != "$PUSHED2" ] && echo moved)" "0|$PUSHED2$TAB$TREE2|moved"
: > "$PROBE_LOG"
integration
check "suite-run at the new HEAD runs the command" "$rc|$(sed -n 1p <<< "$out")|$(probes)" "0|suite: pass (exit 0)|1"

# --- verdict: a run of another head or another workflow ------------------------
view 511 "$LATER" completed success job-a=success
before=$(row_count)
verdict v2
check "a run of another head credits nothing" "$rc|$out|$(($(row_count) - before))" \
  "3|ci: none — run 511 is for ${LATER:0:7}, not ${PUSHED2:0:7}|0"
view 777 "$PUSHED2" completed success job-a=success
printf '.github/workflows/release.yml\n' > "$TMP/gh-path-777.txt"
verdict v2 777
check "a green run of another workflow credits no gate of validate.yml, only the local command" \
  "$rc|$out|$(rows ci:777 | cut -f3)" "0|suite: pass (CI run 777)|$KEY_K"

# --- verdict: a red run ---------------------------------------------------------
fresh feat/v3 v3 531
PUSHED3=$(g rev-parse HEAD)
view 531 "$PUSHED3" completed failure job-a=failure job-b=failure job-c=success
LONG=$(printf '%0250d' 0)
# gh prefixes each line with the job, the step and a timestamp, and a step's
# first line carries a byte order mark before the timestamp. A job may log
# control characters, which a finding never carries.
{
  printf 'job-a\tSet up\t2026-12-09T09:59:59.0000000Z ok 1 - w\n'
  printf 'job-a\tRun tests\t\357\273\2772026-12-09T10:00:00.0000000Z not ok 3 - \033\007x\n'
  printf 'job-a\tRun tests\t2026-12-09T10:00:01.0000000Z not ok 4 - y\n'
  printf 'job-b\tBuild\t2026-12-09T10:00:02.0000000Z compiling\n'
  printf 'job-b\tBuild\t2026-12-09T10:00:03.0000000Z %s\n' "$LONG"
} > "$TMP/gh-log-531.txt"
before=$(row_count)
verdict v3
check "a red run prints one finding per failed job, under its workflow file, and writes no row" \
  "$rc|$out|$(($(row_count) - before))" "1|$(lines \
  '[ci] validate.yml/job-a — not ok 3 - x' "[ci] validate.yml/job-b — ${LONG:0:200}")|0"

# --- verdict: skipped jobs ------------------------------------------------------
view 531 "$PUSHED3" completed success job-a=success job-b=skipped
verdict v3
check "a skipped job is named on the pass line" "$rc|$out" "0|$(lines \
  'suite: pass (CI run 531; skipped: job-b)' 'suite: pass (CI run 531; skipped: job-b)' 'suite: pass (CI run 531; skipped: job-b)')"
view 531 "$PUSHED3" completed success job-a=skipped job-b=skipped
before=$(row_count)
verdict v3
check "a run whose every job was skipped credits nothing" "$rc|$out|$(($(row_count) - before))" \
  "3|ci: none — every job of run 531 was skipped|0"

# --- verdict: a cancelled, timed-out or running run -----------------------------
before=$(row_count)
view 531 "$PUSHED3" completed cancelled job-a=cancelled
verdict v3
got="$rc|$out"
view 531 "$PUSHED3" completed timed_out job-a=timed_out
verdict v3
got="$got;$rc|$out"
view 531 "$PUSHED3" in_progress '' job-a=success
verdict v3
got="$got;$rc|$out"
check "a cancelled, timed-out or running run credits nothing" "$got|$(($(row_count) - before))" \
  "3|ci: none — run 531 was cancelled;3|ci: none — run 531 timed out;3|ci: none — run 531 is still running|0"

# --- verdict: several runs ------------------------------------------------------
view 531 "$PUSHED3" completed failure job-a=failure
verdict v3 531 779
check "a red run outranks one that cannot be judged" "$rc|$out" "1|$(lines \
  '[ci] validate.yml/job-a — not ok 3 - x' 'ci: none — run 779 names no workflow file')"
view 780 "$PUSHED2" completed failure job-a=failure
printf '.github/workflows/validate.yml\n' > "$TMP/gh-path-780.txt"
before=$(row_count)
verdict v2 777 780
check "a local command is not credited while another run of the call is red" "$rc|$out|$(($(row_count) - before))" \
  "1|[ci] validate.yml/job-a — no failing line in the log|0"

# --- verdict: a local command needs a run of a workflow the plan names ----------
has "a local command is credited by a green run of a workflow the **CI:** line names" "$(rows ci:501 | cut -f3)" "$KEY_K"
fresh feat/w w 541
PUSHED4=$(g rev-parse HEAD)
has "with no run of a named workflow the push leaves the local command local" "$out" "local: node k.mjs"
view 541 "$PUSHED4" completed success job-a=success
verdict w
check "and a green run of a workflow the line does not name gives it no row" "$rc|$(rows ci:541 | cut -f3)" "0|$(lines "$KEY_T" "$KEY_U")"

# --- verdict: a gate with Repo --------------------------------------------------
cp "$MANIFEST" "$TMP/gates.keep"
printf '\n## 4. Other repository\nTier: branch\nCommand: `node r.mjs`\nRepo: ../o\nEvidence: exit\nCI: validate.yml scope=slice from={base}\n' >> "$MANIFEST"
view 552 "$PUSHED4" completed success job-a=success
printf '.github/workflows/validate.yml\n' > "$TMP/gh-path-552.txt"
verdict w 552
check "a gate with Repo gets no row" "$rc|$(rows ci:552 | cut -f3)" "0|$(lines "$KEY_T" "$KEY_U")"
cp "$TMP/gates.keep" "$MANIFEST"

# --- one workflow file under two CI: values ------------------------------------
# gh cannot tell the runs of two input sets apart, so neither is credited.
cp "$MANIFEST" "$TMP/gates.keep"
printf '\n## 4. Full\nTier: branch\nCommand: `node f.mjs`\nEvidence: exit\nCI: validate.yml scope=full\n' >> "$MANIFEST"
TWO='ci: none — validate.yml has two CI: values and its runs cannot be told apart'
before=$(row_count)
verdict w 552
check "two CI: values on one workflow file: verdict credits no run" "$rc|$out|$(($(row_count) - before))" "3|$TWO|0"
origin_before=$(remote)
push n
check "two CI: values on one workflow file: push refuses before it pushes" \
  "$rc|$out|$([ "$(remote)" = "$origin_before" ] && echo same)|$([ -e "$(workspace n)/ci-run.json" ] && echo yes || echo no)" "0|$TWO|same|no"
cp "$TMP/gates.keep" "$MANIFEST"

# --- verdict: nothing to judge --------------------------------------------------
verdict n
check "a plan with no recorded push has no verdict" "$rc|$out" "3|ci: none — no pushed commit recorded"
verdict v1 5x
check "a run id that is no number is a usage error" "$rc|$out" "2|"

# --- drop-branch ----------------------------------------------------------------
drop() { # drop <plan name> — stdout in $out, stderr in $err, exit code in $rc
  out=$(cd "$REPO" && timeout 120 bash "$CI_RUN" drop-branch "docs/dagents/plans/$1.md" 2>"$TMP/err" < /dev/null); rc=$?
  err=$(cat "$TMP/err")
}
g checkout -q feat/x
: > "$GIT_LOG"
PATH="$(path_entry "$TMP/gitshim"):$PATH" drop p
check "drop-branch deletes the branch ci-run created" \
  "$rc|$out|$(git ls-remote "$ORIGIN" refs/heads/feat/x | wc -l | tr -d ' ')" "0|ci: deleted origin/feat/x|0"
check "the delete is one push under a lease on the pushed commit" "$(grep '^push ' "$GIT_LOG")" \
  "push --force-with-lease=refs/heads/feat/x:$SHA2 origin :refs/heads/feat/x"
run_at 801 validate.yml
push p
git clone -q "$ORIGIN" "$TMP/other" 2>/dev/null
git -C "$TMP/other" checkout -q feat/x
printf 'other\n' >> "$TMP/other/a.txt"
git -C "$TMP/other" -c user.name=Other -c user.email=other@example.com commit -q -am other
git -C "$TMP/other" push -q origin feat/x 2>/dev/null
MOVED=$(git -C "$ORIGIN" rev-parse refs/heads/feat/x)
drop p
check "a branch whose remote head moved is kept" \
  "$rc|$out|$(git -C "$ORIGIN" rev-parse refs/heads/feat/x)|$([ "$MOVED" != "$SHA2" ] && echo moved)" \
  "0|ci: kept origin/feat/x — the remote head moved|$MOVED|moved"
g fetch -q origin 2>/dev/null
g reset -q --hard origin/feat/x
printf 'k\n' >> "$REPO/a.txt"
g commit -q -am k
run_at 802 validate.yml
push k
: > "$GIT_LOG"
PATH="$(path_entry "$TMP/gitshim"):$PATH" drop k
check "a branch that existed before the first push is kept, and nothing is pushed" \
  "$rc|$out|$(git -C "$ORIGIN" rev-parse refs/heads/feat/x)|$(grep -c '^push ' "$GIT_LOG")" \
  "0|ci: kept origin/feat/x — not created by ci-run|$(g rev-parse HEAD)|0"
drop n
check "a plan with no recorded push drops nothing" "$rc|$out" "0|ci: none — no pushed commit recorded"

# --- an auto run pushes only with the Early CI consent ------------------------
# The auto-run program is a stub whose status exits $STUB_STATUS.
printf '#!/usr/bin/env bash\nexit "${STUB_STATUS:-3}"\n' > "$TMP/auto-run-stub"
for name in a1 a18 a2c a2n; do cp "$REPO/docs/dagents/plans/p.md" "$REPO/docs/dagents/plans/$name.md"; done
awk '/^### Task 1: One$/ { print "**Early CI:** after task 1 — consented 2026-12-11"; print "" } { print }' \
  "$REPO/docs/dagents/plans/p.md" > "$REPO/docs/dagents/plans/a2c.md"
auto_push() { # auto_push <plan name> <stub status>
  : > "$GH_LOG"
  out=$(cd "$REPO" && CI_RUN_AUTO_RUN="$TMP/auto-run-stub" STUB_STATUS=$2 timeout 120 bash "$CI_RUN" push "docs/dagents/plans/$1.md" 2>"$TMP/err" < /dev/null); rc=$?
  err=$(cat "$TMP/err")
}
on_origin() { git ls-remote "$ORIGIN" "refs/heads/$1" | tr -d '\r' | grep -c .; }

branch auto/a1 main
auto_push a1 0
check "an auto run without consent pushes nothing" \
  "$rc|$out|$(on_origin auto/a1)|$(grep -c . "$GH_LOG")" "0|ci: none — auto run without Early CI consent|0|0"
for line in '**Early CI:** after task 1' '**Early CI:** after task 1 — consented 2026-12'; do
  LINE=$line awk '/^### Task 1: One$/ { print ENVIRON["LINE"]; print "" } { print }' \
    "$REPO/docs/dagents/plans/p.md" > "$REPO/docs/dagents/plans/a1u.md"
  auto_push a1u 0
  check "an auto run whose Early CI line lacks a dated consent pushes nothing ($line)" \
    "$rc|$out|$(on_origin auto/a1)|$(grep -c . "$GH_LOG")" "0|ci: none — auto run without Early CI consent|0|0"
done

branch auto/a18 main
for status in 1 2 5; do
  before=$(remote)
  auto_push a18 "$status"
  check "an unreadable run state (exit $status) pushes nothing" \
    "$rc|$out|$([ "$(remote)" = "$before" ] && echo unchanged)|$(grep -c . "$GH_LOG")" \
    "0|ci: none — auto-run state unreadable (exit $status)|unchanged|0"
done

branch auto/a2c main
run_at 901 validate.yml
auto_push a2c 0
check "an auto run with the Early CI consent pushes" \
  "$rc|$(head -n 1 <<<"$out")|$(git -C "$ORIGIN" rev-parse refs/heads/auto/a2c)" "0|ci: pushed $(sha7) to origin/auto/a2c|$(g rev-parse HEAD)"

branch auto/a2n main
run_at 902 validate.yml
auto_push a2n 3
check "no auto run pushes as before" \
  "$rc|$(head -n 1 <<<"$out")|$(git -C "$ORIGIN" rev-parse refs/heads/auto/a2n)" "0|ci: pushed $(sha7) to origin/auto/a2n|$(g rev-parse HEAD)"

# --- no gh, no origin ---------------------------------------------------------
before=$(pushes)
if PATH="$NOGH_PATH" command -v gh >/dev/null 2>&1; then
  printf 'skip - no gh: gh stays on PATH here\n'
else
  out=$(cd "$REPO" && PATH="$NOGH_PATH" timeout 120 bash "$CI_RUN" push docs/dagents/plans/r.md 2>/dev/null < /dev/null); rc=$?
  check "no gh pushes nothing" "$rc|$out|$(($(pushes) - before))" "0|ci: none — no gh|0"
fi
g remote remove origin
push r
check "no origin remote pushes nothing" "$rc|$out" "0|ci: none — no origin remote"

# --- the commands that arrive later -------------------------------------------
out=$(cd "$REPO" && bash "$CI_RUN" bogus docs/dagents/plans/p.md 2>&1); rc=$?
check "an unknown subcommand is a usage error" "$rc|$out" "2|usage: ci-run push PLAN_FILE | verdict PLAN_FILE [ID ...] | drop-branch PLAN_FILE"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
