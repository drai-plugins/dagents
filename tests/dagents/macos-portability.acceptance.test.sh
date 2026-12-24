#!/usr/bin/env bash
# The scripts under macOS's /bin/bash 3.2 and BSD sed, grep and tr, for which the wrappers in
# fixtures/bsd-shims.sh stand in, first on PATH.
set -uo pipefail
unset CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_CONFIG_DIR CLAUDE_PROJECT_DIR DAGENTS_BUDGET DAGENTS_FLOCK DAGENTS_NO_SETTINGS

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"
S="$P/scripts"
tab=$'\t'

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
has() { # has <name> <haystack> <needle>
  if /usr/bin/grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       missing: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
lacks() { # lacks <name> <haystack> <needle>
  if /usr/bin/grep -qF -- "$3" <<<"$2"; then printf 'FAIL - %s\n       unexpected: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1))
  else printf 'ok   - %s\n' "$1"; pass=$((pass + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid MSYS_NO_PATHCONV=1
export DAGENTS_CODEX_SESSION_DIR="$TMP/sessions" CLAUDE_CODE_SESSION_ID=macos-portability-qa
mkdir -p "$DAGENTS_CODEX_SESSION_DIR"
printf '{"session_id":"macos-portability-qa","usable":true,"review":false,"lane":true}\n' \
  > "$DAGENTS_CODEX_SESSION_DIR/macos-portability-qa.json"
printf "echo '[{\"id\":\"codex\",\"usable\":false,\"reason\":\"stub\"}]'\n" > "$TMP/roster.sh"
export PLAN_LINT_ROSTER="$TMP/roster.sh"

bash "$HERE/fixtures/bsd-shims.sh" "$TMP/bsd" || { echo "cannot build the BSD wrappers" >&2; exit 1; }
BSD_PATH="$TMP/bsd:$PATH"
bsd() { PATH="$BSD_PATH" "$@"; } # bsd CMD…: CMD with macOS's reading of sed, grep and tr

# plan SPEC_LINE [IMPLEMENTER_LINE [TOTAL EVALUATION]] — a clean plan with a task index.
plan() {
  cat <<EOF
# Demo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: the skill the **Execution:** line names.

**Goal:** Demo.

$1

**Execution:** subagent — \`claude --model sonnet --effort high\` — Task 2 scores 4

**Program:** \`docs/program.md\` — sub-project 1 of 2 — next: Second part

**Task check:** \`bash quick.sh\` — gate 1 has Tier: task

**Integration check:** \`bash test.sh\`

**CI:** none

**Plan review:** 2026-09-12 — dagents:judge-fable — executability 18 / coherence 18 / coverage 18 / assumptions 18 (round 1)

## Global Constraints

- Bash only.

## Contracts

None

## Assumptions (evidence)

- None.

## Task index

1. First thing
2. Second thing

### Task 1: First thing

**Files:**
- Create: \`a.txt\`
- Create: \`one.txt\`

${2:-**Implementer:** dagents:impl-sonnet-low}
**Evaluation:** files 0 - spec 0 - coupling 1 - risk 0 = 1

- [ ] **Step 1: Write the failing test**

### Task 2: Second thing

**Files:**
- Modify: \`a.txt\`

**Implementer:** dagents:impl-sonnet-medium
**Evaluation:** files 0 - spec 1 - coupling 1 - risk 2 = 4
**Approach:** inline - skip 2: follows the pattern

- [ ] **Step 1: Write the failing test**
EOF
}

PL="$TMP/pl"
git init -q -b work "$PL"
mkdir -p "$PL/docs/dagents/specs"
printf '# Spec\n' > "$PL/docs/dagents/specs/2026-01-01-test-design.md"
printf '# Spec\n' > "$PL/tests-design.md"
printf '# Program\n' > "$PL/docs/program.md"
git -C "$PL" add -A && git -C "$PL" commit -qm init

# --- plan-lint on a task index and an un-backticked Spec path with t ---
for spec in docs/dagents/specs/2026-01-01-test-design.md tests-design.md; do
  plan "**Spec:** $spec" > "$PL/a1.md"
  out=$(cd "$PL" && bsd bash "$S/plan-lint" a1.md 2>&1); status=$?
  check "plan-lint exits 0 for Spec $spec" "$status" "0"
  lacks "no index mismatch for Spec $spec" "$out" "Task index does not match"
  lacks "no missing Spec path for Spec $spec" "$out" "Spec path does not exist"
done
plan '**Spec:** docs/dagents/specs/missing-test-design.md' > "$PL/a1-missing.md"
out=$(cd "$PL" && bsd bash "$S/plan-lint" a1-missing.md 2>&1)
has "a missing Spec path is named whole" "$out" "Spec path does not exist: docs/dagents/specs/missing-test-design.md"
plan '**Spec:** tests-design.md' | sed 's/^2\. Second thing$/2. Other thing/' > "$PL/a1-index.md"
out=$(cd "$PL" && bsd bash "$S/plan-lint" a1-index.md 2>&1)
has "a task index that differs from the headings is still reported" "$out" "Task index does not match"

# --- the implementer name, plan-lint, task-step and review-route ---
for name in impl-sonnet-high impl-opus-high; do
  for form in bare backticked; do
    if [ "$form" = bare ]; then line="**Implementer:** dagents:$name"; else line="**Implementer:** \`dagents:$name\`"; fi
    plan '**Spec:** tests-design.md' "$line" > "$PL/a2.md"
    out=$(cd "$PL" && bsd bash "$S/plan-lint" a2.md 2>&1)
    lacks "plan-lint reads $name $form as a qualified name" "$out" "not fully qualified"
    lacks "plan-lint reads $name $form as a dagents agent" "$out" "is not a dagents agent"
    has "plan-lint names the whole $name $form" "$out" "Implementer $name does not match"
    rm -rf "$PL/.dagents"
    out=$(cd "$PL" && bsd bash "$S/task-step" start a2.md 1 2>&1)
    has "task-step start reads $name $form whole" "$out" "dagents:$name"
    out=$(cd "$PL" && bsd bash "$S/review-route" a2.md --final-fix one.txt 2>&1)
    has "review-route reads $name $form whole" "$(/usr/bin/grep '^review-seat final-fix ' <<<"$out")" "primary=dagents:$name "
  done
done

# --- every Spec and Program extraction of Scope 1 ---
# programs FILE FIELD — each single-quoted sed -E program of FILE that cuts the
# path out of the FIELD line, one per line.
programs() {
  local line
  while IFS= read -r line; do
    line=${line#*"sed -E '"}
    printf '%s\n' "${line%%\'*}"
  done < <(/usr/bin/grep -F -e "sed -E 's/^\\*\\*$2:\\*\\*" "$1")
}
sites="plan-lint:Spec:1 lib/depth.sh:Spec:1 lib/register.sh:Spec:1 usage-report:Spec:1 lib/roadmap.sh:Spec:1 lib/workspace.sh:Spec:1 task-brief:Spec:1 lens-route:Spec:1 finish-choice:Spec:1"
for site in $sites; do
  f=${site%%:*} rest=${site#*:} F=${rest%%:*} want=${rest##*:}
  progs=$(programs "$S/$f" "$F")
  check "$f has $want $F extraction" "$(/usr/bin/grep -c . <<<"$progs")" "$want"
  n=0
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    n=$((n + 1))
    printf '%s\n' "$p" > "$TMP/prog.sed"
    for mode in linux macos; do
      run() { if [ "$mode" = macos ]; then bsd sed -E -f "$TMP/prog.sed"; else sed -E -f "$TMP/prog.sed"; fi; }
      check "$f $F $mode bare path" "$(printf '**%s:** docs/plans/x.md — sub-project 1\n' "$F" | run)" "docs/plans/x.md"
      check "$f $F $mode path beginning with t" "$(printf '**%s:** tests/a-test.md\n' "$F" | run)" "tests/a-test.md"
      check "$f $F $mode backticked path" "$(printf '**%s:** `tests/a test.md`\n' "$F" | run)" "tests/a test.md"
      check "$f $F $mode unmatched line unchanged" "$(printf 'no spec line here, tt\n' | run)" "no spec line here, tt"
    done
  done <<<"$progs"
done

# --- a next: title and a routing policy name with t ---
NS="$TMP/ns"
git init -q "$NS"
mkdir -p "$NS/docs/dagents/plans" "$NS/docs/dagents/specs" "$NS/.dagents/handoff"
printf '.dagents/\n' > "$NS/.gitignore"
printf '# Program\n' > "$NS/docs/dagents/specs/program.md"
printf '# Spec\n' > "$NS/docs/dagents/specs/2026-01-01-prog-design.md"
{
  printf '# Prog\n\n**Spec:** `docs/dagents/specs/2026-01-01-prog-design.md`\n\n'
  printf '**Execution:** inline — `claude --model sonnet --effort high` — small\n\n'
  printf '**Program:** `docs/dagents/specs/program.md` — sub-project 1 of 2 — next: test harness audit\n\n'
  printf '### Task 1: One\n\nBody.\n'
} > "$NS/docs/dagents/plans/2026-01-01-prog.md"
git -C "$NS" add -A && git -C "$NS" commit -qm init
for mode in linux macos; do
  out=$(cd "$NS" && bash "$S/next-step" --print --complete docs/dagents/plans/2026-01-01-prog.md 2>&1)
  has "next-step keeps a leading and trailing t in the next: title ($mode)" "$out" "(test harness audit)"
done

PR="$TMP/dagents-copy"
mkdir -p "$PR"
cp -R "$P/scripts" "$P/reference" "$PR/"
jq '.version = "test-v1"' < "$P/reference/codex-routing.json" > "$PR/reference/codex-routing.json"
printf '# Spec\n' > "$PL/docs/spec.md"
codex_plan() { # codex_plan POLICY — a Host: codex plan header naming POLICY
  printf '# Codex Demo Plan\n\nHost: codex\nRouting policy: %s\n\n**Goal:** Demo.\n\n**Spec:** docs/spec.md\n\n## Task index\n\n1. One\n' "$1"
}
for mode in linux macos; do
  for form in bare backticked; do
    if [ "$form" = bare ]; then codex_plan test-v1 > "$PL/a4.md"; else codex_plan '`test-v1`' > "$PL/a4.md"; fi
    if [ "$mode" = macos ]; then out=$(cd "$PL" && bsd bash "$PR/scripts/plan-lint" a4.md 2>&1); else out=$(cd "$PL" && bash "$PR/scripts/plan-lint" a4.md 2>&1); fi
    lacks "plan-lint accepts routing policy test-v1 ($form, $mode)" "$out" "Routing policy is"
  done
  codex_plan test-v2 > "$PL/a4.md"
  if [ "$mode" = macos ]; then out=$(cd "$PL" && bsd bash "$PR/scripts/plan-lint" a4.md 2>&1); else out=$(cd "$PL" && bash "$PR/scripts/plan-lint" a4.md 2>&1); fi
  has "plan-lint names the whole policy it read ($mode)" "$out" "Routing policy is test-v2, not test-v1"
done

# --- next-step retires a draft that a plan's Spec line names ---
DRAFT=docs/dagents/specs/2026-01-01-test-design.md
printf '# Draft\n' > "$NS/$DRAFT"
printf '# Handoff\n\n## Next session\n\n**Status:** Drafting.\n**Next:** Keep drafting.\n<!-- next-step: kind=draft key=2026-01-01-test-design session=s done=0 closed=0 subject=%s at=1 -->\n' \
  "$DRAFT" > "$NS/.dagents/handoff/2026-01-01-test-design.md"
for form in bare backticked other; do
  case $form in
    bare) line="**Spec:** $DRAFT" ;;
    backticked) line="**Spec:** \`$DRAFT\`" ;;
    other) line='**Spec:** docs/dagents/specs/2026-01-01-other-design.md' ;;
  esac
  printf '# Test\n\n%s\n\n### Task 1: One\n\nBody.\n' "$line" > "$NS/docs/dagents/plans/2026-01-01-test.md"
  out=$(cd "$NS" && bash "$S/next-step" --print --handoff .dagents/handoff/2026-01-01-test-design.md 2>&1); status=$?
  if [ "$form" = other ]; then
    check "a plan naming another spec leaves the draft handoff live" "$status" "0"
    has "the live draft handoff is printed" "$out" "kind=draft key=2026-01-01-test-design"
  else
    check "a $form Spec line retires the draft handoff: exit 6" "$status" "6"
    has "a $form Spec line retires the draft handoff: names the draft" "$out" "names the draft $DRAFT"
  fi
done

# --- suite-run counts a failure after a byte that is not UTF-8 ---
SR="$TMP/sr"
git init -q "$SR"
printf '.dagents/\n' > "$SR/.gitignore"
git -C "$SR" add -A && git -C "$SR" commit -qm init
printf 'printf "ok 1 - before\\n\\377\\nnot ok 2 - after\\nFAIL - after\\n"\nexit 1\n' > "$TMP/bad-suite.sh"
out=$(cd "$SR" && bsd bash "$S/suite-run" --timeout 60 -- bash "$TMP/bad-suite.sh" 2>&1); status=$?
check "suite-run passes the failing exit on" "$status" "1"
has "suite-run reports the failure" "$out" "suite: FAIL (exit 1)"
has "suite-run counts the failure after the bad byte" "$out" "counts: 1 pass, 1 fail"
check "suite-run lists the failing lines" "$(/usr/bin/grep -cxE 'not ok 2 - after|FAIL - after' <<<"$out")" "2"

# --- GNU timeout under another name, or none ---
timeout_cases() {
# no_timeout_path DIR — links to every command on PATH except timeout and gtimeout.
no_timeout_path() {
  local d f n IFS=:
  mkdir -p "$1"
  for d in $PATH; do
    [ -d "$d" ] || continue
    for f in "$d"/*; do
      n=${f##*/}
      case $n in timeout | gtimeout | timeout.exe | gtimeout.exe) continue ;; esac
      [ -f "$f" ] && [ -x "$f" ] && [ ! -e "$1/$n" ] || continue
      ln -s "$f" "$1/$n"
    done
  done
}
NT="$TMP/no-timeout"
no_timeout_path "$NT"
GT="$TMP/with-gtimeout"
cp -R "$NT" "$GT"
export GTIMEOUT_LOG="$TMP/gtimeout.log"
cat > "$GT/gtimeout" <<'EOF'
#!/bin/sh
printf 'gtimeout %s\n' "$*" >> "$GTIMEOUT_LOG"
[ "$1" = --version ] && { echo "timeout (GNU coreutils) 9.4"; exit 0; }
while :; do case $1 in -k) shift 2 ;; -*) shift ;; *) break ;; esac; done
shift
exec "$@"
EOF
chmod +x "$GT/gtimeout"
TO="$TMP/with-timeout-cmd"
cp -R "$NT" "$TO"
ln -s "$(command -v timeout)" "$TO/timeout"

# A9: plan-lint's roster probe
printf '#!/bin/bash\nprintf "probe\\n" >> "%s"\necho '"'"'[{"id":"codex","usable":true,"reason":null}]'"'"'\n' "$TMP/probe.log" > "$TMP/roster-usable.sh"
plan '**Spec:** tests-design.md' > "$PL/a9.md"
sed 's/files 0 - spec 0 - coupling 1 - risk 0 = 1/files 0 - spec 1 - coupling 1 - risk 0 = 2/' "$PL/a9.md" > "$PL/a9-lane.md"
rm -f "$TMP/gtimeout.log" "$TMP/probe.log"
out=$(cd "$PL" && PATH="$GT" PLAN_LINT_ROSTER="$TMP/roster-usable.sh" bash "$S/plan-lint" a9-lane.md 2>&1)
check "the roster probe ran once through gtimeout" "$(/usr/bin/grep -c "^gtimeout .*roster-usable.sh" "$TMP/gtimeout.log" 2>/dev/null)|$(/usr/bin/grep -c probe "$TMP/probe.log" 2>/dev/null)" "1|1"
has "the probe's roster reached the lint" "$out" "lane-eligible with no **Executor:** line (codex"

# The migrate script
mig_repo() { git init -q "$1"; git -C "$1" commit -q --allow-empty -m init; }
mig_repo "$TMP/mig-gt"
rm -f "$TMP/gtimeout.log"
out=$(cd "$TMP/mig-gt" && PATH="$GT" bash "$S/dagents-migrate" --dry-run "$TMP/mig-gt" 2>&1); status=$?
check "dagents-migrate ran with only gtimeout" "$status" "0"
check "dagents-migrate bound its git calls with gtimeout" "$(/usr/bin/grep -c '^gtimeout 60 git ' "$TMP/gtimeout.log" 2>/dev/null | awk '{ print ($1 > 0) }')" "1"

# A10, A11: session start's coreutils line
sess_start() { # sess_start PATH — the session-start context text with PATH, in a throwaway project
  local proj="$TMP/ss-proj"
  mkdir -p "$proj"
  git -C "$proj" init -q 2>/dev/null
  (cd "$proj" && printf '{"session_id":"s","source":"startup","hook_event_name":"SessionStart","cwd":"%s"}' "$proj" \
    | PATH="$1" bash "$S/session-start.sh" 2>&1 | jq -r '.. | strings' 2>/dev/null)
}
out=$(sess_start "$NT")
check "without timeout or gtimeout one line names brew install coreutils" "$(/usr/bin/grep -c 'brew install coreutils' <<<"$out")" "1"
out=$(sess_start "$TO")
check "with timeout on PATH no coreutils line" "$(/usr/bin/grep -c 'coreutils' <<<"$out")" "0"
out=$(sess_start "$GT")
check "with gtimeout on PATH no coreutils line" "$(/usr/bin/grep -c 'coreutils' <<<"$out")" "0"
}
case $(uname -s) in
  MINGW* | MSYS*) printf 'ok   - %s\n' "A9-A11: skipped, Git Bash ships GNU timeout" ;;
  *) timeout_cases ;;
esac

# --- a dead owner's lock after the network renamed the Mac ---
MAC="$TMP/mac"
mkdir -p "$MAC"
printf '#!/bin/sh\ncase "$1" in -s) echo Darwin ;; -n) cat "%s" ;; *) exec "%s" "$@" ;; esac\n' "$TMP/uname-n" "$(command -v uname)" > "$MAC/uname"
printf '#!/bin/sh\n[ "$1 $2" = "--get LocalHostName" ] && echo mac-a\n' > "$MAC/scutil"
chmod +x "$MAC/uname" "$MAC/scutil"
mac() { PATH="$MAC:$PATH" "$@"; }

echo net-a.local > "$TMP/uname-n"
mac bash -c '. "$1" && dr_lock_take "$2" && dr_lock_claim "$2"' _ "$S/lib/lock.sh" "$TMP/lock13.lockd"
check "the lock records the LocalHostName" "$(cat "$TMP/lock13.lockd/host" 2>/dev/null)" "mac-a"
echo net-b.local > "$TMP/uname-n"
out=$(mac env DAGENTS_FLOCK=no-such-flock DAGENTS_LOCK_TENTHS=3 bash -c '. "$1" && dr_locked "$2" echo ran' _ "$S/lib/lock.sh" "$TMP/lock13" 2>&1)
check "the dead owner's lock is reclaimed after the rename" "$out" "ran"

# The finish lock names its owner the same way.
. "$HERE/fixtures/run-state.sh"
FR="$TMP/frepo"
git init -q -b main "$FR"
git -C "$FR" commit -q --allow-empty -m init
echo net-a.local > "$TMP/uname-n"
beat_aged s-qa-0001 0
PATH="$MAC:$PATH" bash -c 'cd "$1" && exec bash "$2" --session s-qa-0001 with -- sleep 120' _ "$FR" "$S/finish-lock" > /dev/null 2>&1 &
holder=$!
for _ in $(seq 1 50); do [ "$(jq -r '.with.pid // empty' "$FR/.dagents/sdd/finish-lock.json" 2>/dev/null)" = "$holder" ] && break; sleep 0.1; done
check "the finish lock records the LocalHostName" "$(jq -r '.with.host // empty' "$FR/.dagents/sdd/finish-lock.json" 2>/dev/null | tr -d '\r')" "mac-a"
pkill -9 -P "$holder" 2>/dev/null
kill -9 "$holder" 2>/dev/null
wait "$holder" 2>/dev/null
echo net-b.local > "$TMP/uname-n"
beat_aged s-qa-0001 0
beat_aged s-qa-0002 0
(cd "$FR" && PATH="$MAC:$PATH" bash "$S/finish-lock" --session s-qa-0002 take > /dev/null 2>&1); status=$?
check "the dead owner's finish lock is reclaimed after the rename" "$status|$(jq -r .holder.id "$FR/.dagents/sdd/finish-lock.json" 2>/dev/null | tr -d '\r')" "0|s-qa-0002"

# --- the Host: header checks read a tab, never the letter t ---
host_patterns() { # every pattern of a grep -qE call on a Host: header in the plugin's scripts
  local line
  while IFS= read -r line; do
    line=${line#*"grep -qE '"}
    printf '%s\n' "${line%%\'*}"
  done < <(/usr/bin/grep -rhF -e "grep -qE '^(\\*\\*)?Host:" "$S")
}
patterns=$(host_patterns)
# plan-lint reads the header with bash's own =~, and is tried below by what it says.
check "dagents has one Host: header check by grep outside plan_is_codex" "$(/usr/bin/grep -c . <<<"$patterns")" "1"
for text in "Host:${tab}codex" "Host: codex" "**Host:** codex" "Host:${tab}codex${tab}"; do
  (. "$S/lib/plan.sh" && plan_is_codex "$text"); check "plan_is_codex reads '$text' as codex" "$?" "0"
done
for text in "Host:tcodex" "Host:codext" "Host:t codex"; do
  (. "$S/lib/plan.sh" && plan_is_codex "$text"); check "plan_is_codex does not read '$text' as codex" "$?" "1"
done
while IFS= read -r pat; do
  [ -n "$pat" ] || continue
  for mode in linux macos; do
    for text in "Host:${tab}codex" "Host: codex" "**Host:** codex" "Host:${tab}codex${tab}"; do
      if [ "$mode" = macos ]; then got=$(printf '%s\n' "$text" | bsd grep -E -- "$pat" | wc -l | tr -d ' ')
      else got=$(printf '%s\n' "$text" | grep -E -- "$pat" | wc -l | tr -d ' '); fi
      check "$mode '$pat' matches '$text'" "$got" "1"
    done
    for text in "Host:tcodex" "Host:codext" "Host:t codex"; do
      if [ "$mode" = macos ]; then got=$(printf '%s\n' "$text" | bsd grep -E -- "$pat" | wc -l | tr -d ' ')
      else got=$(printf '%s\n' "$text" | grep -E -- "$pat" | wc -l | tr -d ' '); fi
      check "$mode '$pat' does not match '$text'" "$got" "0"
    done
  done
done <<<"$patterns"
# Through the scripts: plan-lint checks the Codex routing policy of a Host: codex plan only.
for header in "Host:${tab}codex" "Host:tcodex"; do
  printf '# Plan\n\n%s\n\n**Goal:** Demo.\n\n**Spec:** docs/spec.md\n\n## Task index\n\n1. One\n' "$header" > "$PL/a8.md"
  out=$(cd "$PL" && bsd bash "$S/plan-lint" a8.md 2>&1)
  if [ "$header" = "Host:tcodex" ]; then lacks "plan-lint does not take '$header' for a Codex plan" "$out" "Routing policy"
  else has "plan-lint takes a tab after Host: for a Codex plan" "$out" "Routing policy is missing"; fi
done
# review-route sends a final fix on a Host: codex plan to a native seat.
for header in "Host:${tab}codex" "Host:tcodex"; do
  plan '**Spec:** tests-design.md' | awk -v h="$header" '/^\*\*Goal:\*\*/ { print h; print "" } { print }' > "$PL/a8-route.md"
  out=$(cd "$PL" && bsd bash "$S/review-route" a8-route.md --final-fix one.txt 2>&1)
  if [ "$header" = "Host:tcodex" ]; then lacks "review-route does not take '$header' for a Codex host" "$out" "primary=native:"
  else has "review-route takes a tab after Host: for a Codex host" "$out" "primary=native:"; fi
done

# --- lib/lock.sh and dr_host_id on a Mac the network renamed ---
. "$S/lib/lock.sh"
LOCK="$TMP/x.lockd"
sleep 0 & gone=$!
wait "$gone"
# A Mac the network renamed: uname -n follows DHCP or a VPN, LocalHostName stays.
MACR="$TMP/mac-shim"; mkdir -p "$MACR"
printf '#!/bin/sh\ncase "$1" in -s) echo Darwin ;; -n) echo net-b.local ;; *) exec "%s" "$@" ;; esac\n' "$(command -v uname)" > "$MACR/uname"
printf '#!/bin/sh\n[ "$1 $2" = "--get LocalHostName" ] && echo mac-a\n' > "$MACR/scutil"
chmod +x "$MACR/uname" "$MACR/scutil"
# dr_host_id answers once per shell: each simulated Mac starts with no cached id.
unset _DR_HOST_ID _DR_UNAME_N
mkdir "$LOCK"
printf '%s\n' "$gone" > "$LOCK/pid"
echo mac-a > "$LOCK/host"
PATH="$MACR:$PATH" dr_lock_reclaim "$LOCK"; status=$?
check "a dead owner's lock is reclaimed after a network rename" "$status:$([ -e "$LOCK" ] && echo left || echo gone)" "0:gone"
mkdir "$LOCK"
printf '%s\n' "$gone" > "$LOCK/pid"
echo mac-z > "$LOCK/host"
PATH="$MACR:$PATH" dr_lock_reclaim "$LOCK"; status=$?
check "a lock from another host is kept" "$status:$([ -e "$LOCK" ] && echo left || echo gone)" "1:left"
rm -rf -- "$LOCK"
mkdir "$LOCK"
printf '%s\n' "$gone" > "$LOCK/pid"
echo net-b.local > "$LOCK/host"
PATH="$MACR:$PATH" dr_lock_reclaim "$LOCK"; status=$?
check "a dead owner's lock an earlier release wrote under uname -n is reclaimed on a Mac" "$status:$([ -e "$LOCK" ] && echo left || echo gone)" "0:gone"
rm -rf -- "$LOCK" "$LOCK.reclaim"
mkdir "$LOCK"
PATH="$MACR:$PATH" dr_lock_claim "$LOCK"
check "a lock claimed on a Mac records its LocalHostName" "$(cat "$LOCK/host")" "mac-a"
rm -rf -- "$LOCK" "$LOCK.reclaim"

# A Mac without a LocalHostName (scutil missing, failing or silent).
NOLHN="$TMP/mac-no-lhn"; mkdir -p "$NOLHN"; cp "$MACR/uname" "$NOLHN/uname"
printf '#!/bin/sh\nexit 1\n' > "$NOLHN/scutil"; chmod +x "$NOLHN/scutil"
check "a Mac whose scutil fails names itself by uname -n" "$(unset _DR_HOST_ID _DR_UNAME_N; PATH="$NOLHN:$PATH" dr_host_id)" "net-b.local"
printf '#!/bin/sh\nexit 0\n' > "$NOLHN/scutil"
check "a Mac whose scutil prints nothing names itself by uname -n" "$(unset _DR_HOST_ID _DR_UNAME_N; PATH="$NOLHN:$PATH" dr_host_id)" "net-b.local"

# --- finish-lock on a Mac the network renamed ---
FLOCK="$FR/.dagents/sdd/finish-lock.json"
lk() { jq -c "$1" < "$FLOCK" | tr -d '\r'; }
free_lock() { rm -f "$FLOCK"; }
fl_in() { # fl_in <dir> [--session ID] ARGS…: finish-lock in DIR, the session's cockpit live
  local dir=$1; shift
  [ "${1:-}" != --session ] || beat_aged "$2" 0
  (cd "$dir" && bash "$S/finish-lock" "$@")
}
# The same dead holder on a Mac the network renamed: uname -n follows DHCP or a
# VPN, and the record names the LocalHostName it was taken under.
free_lock
sleep 0 & dead=$!
wait "$dead"
printf '{"state":"held","holder":{"kind":"session","id":"s-lock-0001"},"session":"s-lock-0001","plan":null,"base":null,"baseHead":null,"primaryBranch":"main","at":"2026-11-29T00:00:00Z","with":{"pid":%s,"host":"mac-a","start":null}}\n' \
  "$dead" > "$FLOCK"
beat_aged s-lock-0001 0
PATH="$MACR:$PATH" fl_in "$FR" --session s-lock-0002 take; t1=$?
check "a dead holder on the renamed Mac reads as dead" "$t1|$(lk .holder.id)" '0|"s-lock-0002"'
fl_in "$FR" --session s-lock-0002 release
free_lock
sleep 0 & dead=$!
wait "$dead"
printf '{"state":"held","holder":{"kind":"session","id":"s-lock-0001"},"session":"s-lock-0001","plan":null,"base":null,"baseHead":null,"primaryBranch":"main","at":"2026-11-29T00:00:00Z","with":{"pid":%s,"host":"net-b.local","start":null}}\n' \
  "$dead" > "$FLOCK"
beat_aged s-lock-0001 0
PATH="$MACR:$PATH" fl_in "$FR" --session s-lock-0002 take; t1=$?
check "a dead holder an earlier release recorded under uname -n reads as dead on a Mac" "$t1|$(lk .holder.id)" '0|"s-lock-0002"'
fl_in "$FR" --session s-lock-0002 release
free_lock
host=$(PATH="$MACR:$PATH" fl_in "$FR" --session s-lock-0002 with -- jq -r .with.host "$FLOCK" | tr -d '\r'); st=$?
check "with on a Mac records its LocalHostName and releases the lock" "$st|$host|$([ -f "$FLOCK" ] && echo left || echo gone)" '0|mac-a|gone'

# --- dagents-migrate on a Mac the network renamed ---
H5="$TMP/r-live-mac"
git init -q -b main "$H5"
mkdir -p "$H5/docs/dforge/plans"
printf '# P\n\n### Task 1: one\n\n**Implementer:** dforge:impl-sonnet-low\n' > "$H5/docs/dforge/plans/p.md"
git -C "$H5" add docs && git -C "$H5" commit -q -m docs
H5G=$(git -C "$H5" rev-parse --git-common-dir); case $H5G in /*) ;; *) H5G="$H5/$H5G" ;; esac
mkdir -p "$H5G/dforge/locks/run.abc"; echo mac-a > "$H5G/dforge/locks/run.abc/host"; echo "$$" > "$H5G/dforge/locks/run.abc/pid"
PATH="$MACR:$PATH" bash "$S/dagents-migrate" "$H5" > /dev/null 2>&1; code=$?
check "live run on a renamed Mac: refused" "$code|$([ -e "$H5/docs/dagents" ] && echo yes || echo no)" "1|no"
echo net-b.local > "$H5G/dforge/locks/run.abc/host"
PATH="$MACR:$PATH" bash "$S/dagents-migrate" "$H5" > /dev/null 2>&1; code=$?
check "live run an earlier dforge recorded under uname -n on a Mac: refused" "$code|$([ -e "$H5/docs/dagents" ] && echo yes || echo no)" "1|no"

printf "\n%d passed, %d failed\n" "$pass" "$fail"
[ "$fail" -eq 0 ]
