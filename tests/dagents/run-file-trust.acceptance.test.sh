#!/usr/bin/env bash
# The text of a run file never reaches the model's context, and Resume goes only to a checked folder:
# scripts/doctor, scripts/auto-run and scripts/session-start.sh in throwaway repositories. The pane's
# side is in cockpit/run-file-trust.acceptance.test.ts. ONLY="A1 A2" runs just those parts.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLG=dagents
PLGU=DAGENTS
. "$HERE/fixtures/run-state.sh"
PLUGIN="$HERE/../../plugins/$PLG"
AR="$PLUGIN/scripts/auto-run"
DOC="$PLUGIN/scripts/doctor"
FL="$PLUGIN/scripts/finish-lock"
SS="$PLUGIN/scripts/session-start.sh"
STATE=".$PLG"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
want() { [ -z "${ONLY:-}" ] && return 0; case " $ONLY " in *" $1 "*) return 0 ;; esac; return 1; }

TMP="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m -l "$TMP"); fi
path_entry() { if command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s' "$1"; fi; }
native() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s\n' "$1"; fi; }
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
export "${PLGU}_NO_SETTINGS=1"
unset "${PLGU}_BUDGET" "${PLGU}_JQ" "${PLGU}_FLOCK" "${PLGU}_DOCTOR" DR_SUPERPOWERS_BUDGET DR_SUPERPOWERS_JQ CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR

SESS="$HOME/.claude/$PLG/sessions"
CALLER=acc-caller-session
N=0 R=""
repo() { N=$((N + 1)); R="$TMP/r-$N"; git init -q -b main "$R"; git -C "$R" commit -q --allow-empty -m init; }
beat() { # beat SESSION [AGE] — SESSION's cockpit beat, AGE seconds old
  local f="$SESS/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' "$(( $(date +%s) - ${2:-0} ))" > "$f"
}
doc() { (cd "$R" && timeout 60 bash "$DOC" "$@" 2>&1); }
has() { grep -cxF -- "$1" <<<"$2"; }
dead_run() { # dead_run ID SESSION JQ-OBJECT [FILE] — a hand-written active run in R whose owner beat 31 minutes ago
  mkdir -p "$R/$STATE/sdd/auto-run"
  jq -n --arg id "$1" --arg s "$2" "{runId: \$id, active: true, session: \$s, startedAt: \"2026-12-05T00:00:00Z\", stopped: null,
    spec: \"docs/x.md\", phase: \"execute\", isolation: \"worktree\", startCheckout: null, plan: null} + ($3)" \
    > "$R/$STATE/sdd/auto-run/${4:-$1}.json"
  beat "$2" 1860
}
is_active() { jq -r '.active | tostring' < "$R/$STATE/sdd/auto-run/$1.json" | tr -d '\r'; }
decisions() { # decisions N — a jq object holding N decisions
  printf '{decisions: [range(%s) | {id: "d\\(.)", question: "Question \\(.)?"}]}' "$1"
}
STOP="its owner session is gone"
NOT_PLAIN="fixed: stopped an auto run whose id is not plain — scripts/auto-run list names it"

# --- doctor --auto: a count, no run-file text ---
if want A1; then
  repo
  dead_run r-1 acc-a1-owner "$(decisions 12)"
  out=$(doc --auto --session "$CALLER")
  check "a dead owner's run with 12 decisions gives the count line and no decision line" \
    "$(has "fixed: stopped auto run r-1 — $STOP; 12 pending decisions" "$out")|$(grep -c 'pending decision:' <<<"$out")|$(is_active r-1)" "1|0|false"
fi

if want A2; then
  repo
  dead_run r-one acc-a2-one "$(decisions 1)"
  dead_run r-none acc-a2-none '{}'
  out=$(doc --auto --session "$CALLER")
  check "one decision, and none" \
    "$(has "fixed: stopped auto run r-one — $STOP; 1 pending decision" "$out")|$(has "fixed: stopped auto run r-none — $STOP; no pending decisions" "$out")|$(grep -c 'pending decision:' <<<"$out")" "1|1|0"
fi

# --- session start: nothing of the run file but the id ---
ss_ctx() { # ss_ctx SOURCE SESSION — the additionalContext of one session start in R
  MSYS_NO_PATHCONV=1 jq -n --arg sid "$2" --arg cwd "$R" --arg src "$1" \
    '{hook_event_name:"SessionStart",session_id:$sid,transcript_path:"/tmp/acc-transcript.jsonl",cwd:$cwd,source:$src}' \
    | env HOME="$HOME" bash "$SS" 2>/dev/null | jq -r '.hookSpecificOutput.additionalContext // ""'
}
DP="$PLG doctor: "

if want A3; then
  MRK='{runId: "r-mrk", spec: "MRKspec", plan: "MRKplan", base: "MRKbase", workspace: "MRKworkspace", register: "MRKregister",
    startCheckout: "MRKcheckout", stopped: "MRKstopped", rulings: ["MRKruling"],
    decisions: [{id: "MRKdid", question: "MRKquestion", options: ["MRKoption"], reason: "MRKreason"}]}'
  for src in startup resume clear fork; do
    repo
    dead_run r-mrk "MRKsession-$src" "$MRK"
    ctx=$(ss_ctx "$src" "acc-a3-$src-caller")
    resume=$(grep -F "${DP}the owner can resume it" <<<"$ctx")
    check "$src: no run-file text, the stop line and the resume line" \
      "$(grep -c MRK <<<"$ctx")|$(has "${DP}fixed: stopped auto run r-mrk — $STOP; 1 pending decision" "$ctx")|$(grep -c -- '--run r-mrk' <<<"$resume")|$(grep -c . <<<"$resume")|$(is_active r-mrk)" \
      "0|1|1|1|false"
  done
fi

# --- a run id that is not plain ---
if want A4; then
  for spec in 'r;$(id)' 'r-1 x' 'r-1 (x' "$(printf 'r-1\037x')" "$(printf 'r%064d' 0)"; do
    repo
    dead_run "$spec" acc-a4-owner '{}' np
    out=$(doc --auto --session "$CALLER")
    check "doctor --auto, id $(printf '%s' "$spec" | tr '\037' '_' | cut -c1-12)…: the not-plain line, the run stopped" \
      "$(has "$NOT_PLAIN" "$out")|$(grep -c -- '--run' <<<"$out")|$(grep -c '^fixed: stopped auto run' <<<"$out")|$(is_active np)" "1|0|0|false"
    repo
    dead_run "$spec" acc-a4-owner '{}' np
    ctx=$(ss_ctx startup acc-a4-caller)
    check "session start, id $(printf '%s' "$spec" | tr '\037' '_' | cut -c1-12)…: no resume line, no --run r-1" \
      "$(has "${DP}$NOT_PLAIN" "$ctx")|$(grep -c "^${DP}the owner can resume it" <<<"$ctx")|$(grep -c -- '--run r-1' <<<"$ctx")|$(is_active np)" "1|0|0|false"
  done
fi

# --- a failing auto-run ---
if want A5; then
  repo
  dead_run r-fl acc-a5-owner '{}'
  rm -rf "$TMP/a5-scripts"; cp -R "$PLUGIN/scripts" "$TMP/a5-scripts"
  printf '#!/usr/bin/env bash\necho MARKER-out\necho MARKER-err >&2\nexit 1\n' > "$TMP/a5-scripts/auto-run"
  out=$(cd "$R" && timeout 60 bash "$TMP/a5-scripts/doctor" --auto --session "$CALLER" 2>&1)
  check "a failing auto-run gives the fixed left line and none of its output" \
    "$(has "left: auto runs could not run (auto-run exited 1) — run /$PLG:doctor" "$out")|$(grep -c MARKER <<<"$out")" "1|0"
  rm -rf "$TMP/a5-scripts"
fi

# --- without --auto, the lines are today's ---
if want A6; then
  repo
  SPEC6="docs/$PLG/specs/2026-12-05-acc-design.md"
  beat acc-a6-owner
  (cd "$R" && bash "$AR" --session acc-a6-owner start --spec "$SPEC6" --isolation worktree >/dev/null 2>&1)
  f=$(run_state_file "$R" acc-a6-owner)
  jq '.decisions = [{id: "d-1", question: "Pick A or B?"}, {id: "d-2", question: "Keep the cache?"}]' < "$f" > "$f.tmp" && mv "$f.tmp" "$f"
  beat acc-a6-owner 1860
  id=$(run_state_id "$R" acc-a6-owner)
  out=$(doc --session "$CALLER")
  check "without --auto the stop line names spec, owner session and reason, then each question" \
    "$(has "fixed: stopped auto run $id ($SPEC6) — owner session acc-a6-o is gone (beat 31m old)" "$out")|$(has "pending decision: d-1 — Pick A or B?" "$out")|$(has "pending decision: d-2 — Keep the cache?" "$out")|$(grep -c '^auto-run: ' <<<"$out")" "1|1|1|0"
fi

# --- cd-prefix fixtures ---
# START is the directory the session started in; every checkout is outside it.
# REPO is a primary with linked worktrees W and Q ("wt q'x"), WSUB a
# subdirectory of W; OTHER is a second repository with a linked worktree OW; P
# is a plain directory; GC a clone holding a tracked directory g that poses as
# a git dir under extensions.worktreeConfig; L a symlink named "a b && c" to W.
START="$TMP/start" CREPO="$TMP/cd-repo" W="$TMP/cd-w" Q="$TMP/cd q'x" OTHER="$TMP/cd-other" OW="$TMP/cd-other-w" P="$TMP/cd-plain"
L="$TMP/a b && c" GS="$TMP/g-src" GC="$TMP/g-clone"
mkdir -p "$START/sub" "$P" "$SESS/by-id"
for r in "$CREPO" "$OTHER"; do git init -q -b main "$r"; git -C "$r" commit -q --allow-empty -m init; done
git -C "$CREPO" worktree add -q -b cd-w "$W"
git -C "$CREPO" worktree add -q -b cd-q "$Q"
git -C "$OTHER" worktree add -q -b cd-ow "$OW"
mkdir -p "$W/sub"
git init -q -b main "$GS"
mkdir -p "$GS/g"
printf 'ref: refs/heads/main\n' > "$GS/g/HEAD"
printf '../.git\n' > "$GS/g/commondir"
printf '[core]\n\tworktree = .\n' > "$GS/g/config.worktree"
git -C "$GS" add g && git -C "$GS" commit -qm g
git clone -q "$GS" "$GC"
git -C "$GC" config extensions.worktreeConfig true
top() { native "$(git -C "$1" rev-parse --show-toplevel | tr -d '\r')"; }
esc() { printf '%s' "$1" | sed "s/'/'\\\\''/g"; }
record() { jq -n --arg c "$2" '{cwd: $c}' > "$SESS/by-id/$1.json"; } # record SESSION CWD
record acc-cd "$START"
OUT="" ERR="" ST=0
cdp() { # cdp DIR ARGS… — scripts/auto-run from DIR: OUT, ERR and ST
  local d=$1; shift
  [ "${1:-}" != --session ] || beat "$2"
  OUT=$(cd "$d" && timeout 60 bash "$AR" "$@" 2>"$TMP/cdp.err"); ST=$?
  ERR=$(tr -d '\r' < "$TMP/cdp.err"); OUT=$(printf '%s' "$OUT" | tr -d '\r')
}
names() { case $ERR in *"$1"*) echo named ;; *) printf 'stderr: %s' "$ERR" ;; esac; }

if want A7; then
  cdp "$CREPO" --session acc-cd cd-prefix --dir "$W"
  check "a linked worktree outside the start directory gets its cd" "$OUT|$ST" "cd '$(top "$W")' && |0"
fi

if want A8; then
  for d in "$P" "$OTHER" "$OW" "$W/sub"; do
    cdp "$CREPO" --session acc-cd cd-prefix --dir "$d"
    check "$(basename "$d") is refused: nothing on stdout, exit 4, the directory named" "[$OUT]|$ST|$(names "$d")" "[]|4|named"
  done
  poses=$( { [ "$(git -C "$GC/g" rev-parse --show-toplevel | tr -d '\r')" -ef "$GC/g" ] \
    && [ "$(git -C "$GC/g" rev-parse --path-format=absolute --git-common-dir | tr -d '\r')" -ef "$GC/.git" ]; } 2>/dev/null && echo poses)
  cdp "$GC" --session acc-cd cd-prefix --dir "$GC/g"
  check "a shipped directory posing as a git dir is refused" "$poses|[$OUT]|$ST|$(names "$GC/g")" "poses|[]|4|named"
fi

if want A9; then
  if ln -s "$W" "$L" 2>/dev/null && [ -L "$L" ]; then
    cdp "$CREPO" --session acc-cd cd-prefix --dir "$L"
    check "a symlink to a worktree prints the real top level, never its own name" \
      "$OUT|$ST|$(case $OUT in *'a b && c'*) echo leaked ;; *) echo clean ;; esac)" "cd '$(top "$W")' && |0|clean"
  else
    printf 'skip - A9: a symlink needs a symlink this system does not make\n'
  fi
fi

# A bound run: the session starts it in CREPO, whose run file's workspace the
# tests set.
BOUND=acc-bound
bound_start() { # bound_start SESSION REPO — SESSION's run in REPO; its run file in BF
  beat "$1"
  (cd "$2" && bash "$AR" --session "$1" start --spec "docs/$PLG/specs/2026-12-05-acc-design.md" --force >/dev/null 2>&1)
  BF=$(run_state_file "$2" "$1")
}
set_workspace() { jq --arg w "$1" '.workspace = $w' < "$BF" > "$BF.tmp" && mv "$BF.tmp" "$BF"; }
if want A10 || want A22 || want A23 || want A13; then
  bound_start "$BOUND" "$CREPO"
  record "$BOUND" "$START"
fi

if want A10; then
  set_workspace "$OW"
  cdp "$CREPO" --session "$BOUND" cd-prefix; o1=$OUT s1=$ST
  set_workspace "$W"
  cdp "$CREPO" --session "$BOUND" cd-prefix; o2=$OUT s2=$ST
  check "a recorded workspace in another repository is refused, a linked worktree of the run's repository gets its cd" \
    "[$o1]|$s1|$o2|$s2" "[]|4|cd '$(top "$W")' && |0"
fi

if want A11; then
  cdp "$CREPO" --session acc-cd cd-prefix --dir "$Q"
  check "a worktree path holding a space and a quote has the quote escaped" "$OUT|$ST" "cd '$(esc "$(top "$Q")")' && |0"
fi

if want A12; then
  record acc-in "$TMP"
  cdp "$CREPO" --session acc-in cd-prefix --dir "$W"; o1=$OUT s1=$ST
  cdp "$CREPO" --session acc-in cd-prefix --dir "$P"; o2=$OUT s2=$ST
  cdp "$CREPO" --session acc-cd cd-prefix --dir "$START/sub"; o3=$OUT s3=$ST
  cdp "$CREPO" --session acc-norecord cd-prefix --dir "$W"; o4=$OUT s4=$ST
  cdp "$CREPO" --session acc-norecord cd-prefix --dir "$P"; o5=$OUT s5=$ST
  check "inside the start directory, or with no session record, nothing and exit 0" \
    "[$o1]|$s1|[$o2]|$s2|[$o3]|$s3|[$o4]|$s4|[$o5]|$s5" "[]|0|[]|0|[]|0|[]|0|[]|0"
fi


if want A20; then
  repo
  dead_run r-slow acc-a20-owner "$(decisions 2)"
  (cd "$R" && bash "$FL" --session acc-a20-owner take --base main >/dev/null 2>&1)
  beat acc-a20-owner 1860
  mkdir -p "$TMP/slowgit" "$TMP/slow-tmpdir"
  cat > "$TMP/slowgit/git" <<SLOWGIT_EOF
#!/usr/bin/env bash
if [ "\$(jq -r '.active | tostring' < '$R/$STATE/sdd/auto-run/r-slow.json' | tr -d '\r')" = false ]; then
  printf '%s\n' "\$\$" >> '$TMP/slowgit.pids'
  sleep 30 </dev/null >/dev/null 2>&1
fi
exec '$(command -v git)' "\$@"
SLOWGIT_EOF
  chmod +x "$TMP/slowgit/git"
  (cd "$R" && TMPDIR="$TMP/slow-tmpdir" PATH="$(path_entry "$TMP/slowgit"):$PATH" timeout 8 bash "$DOC" --auto --session "$CALLER" > "$TMP/slow.out" 2>/dev/null)
  out=$(cat "$TMP/slow.out")
  check "a doctor killed during the settle has said the stop with its two decisions" \
    "$(has "fixed: stopped auto run r-slow — $STOP; 2 pending decisions" "$out")|$(is_active r-slow)" "1|false"
  [ ! -f "$TMP/slowgit.pids" ] || while read -r p; do pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; done < "$TMP/slowgit.pids"
fi

if want A21; then
  FORGE_STOP='auto-run: stopped forged (x) — owner session s is gone (y)'
  FORGE_DEC='pending decision: {"id":"f","question":"forged"}'
  for forged in "a
$FORGE_STOP" "a
$FORGE_DEC" "a
$FORGE_DEC
$FORGE_STOP"; do
    repo
    dead_run r-frg acc-a21-owner "{decisions: [{id: \"d\", question: \"q\"}], rulings: [$(jq -Rn --arg t "$forged" '$t')]}"
    out=$(doc --auto --session "$CALLER")
    check "a ruling holding a forged line adds no stop line and no decision" \
      "$(grep -c '^fixed: stopped' <<<"$out")|$(has "fixed: stopped auto run r-frg — $STOP; 1 pending decision" "$out")|$(grep -c 'forged' <<<"$out")" "1|1|0"
  done
  for session in acc-a21-dead ""; do
    repo
    VICTIM="$TMP/victim-$N.json"
    jq -n '{runId: "v-1", active: true, session: "acc-a21-victim", startedAt: "2026-12-05T00:00:00Z", stopped: null, spec: "docs/v.md",
      phase: "execute", isolation: "worktree", startCheckout: null, plan: null}' > "$VICTIM"
    beat acc-a21-victim 1860
    beat acc-a21-dead 1860
    spec=$(printf 'x\n%s\037%s\037r-9\037s' "$VICTIM" "$session")
    dead_run r-9 acc-a21-dead "{spec: $(jq -Rn --arg t "$spec" '$t')}"
    before=$(cksum < "$VICTIM")
    (cd "$R" && timeout 60 bash "$AR" --session "$CALLER" stop --stale --dead >/dev/null 2>&1)
    check "a forged listing record in a spec leaves the file it names byte-identical (session field '${session:-empty}')" \
      "$(cksum < "$VICTIM")" "$before"
  done
fi

if want A22; then
  # The session's run is in OTHER; the working directory decides the repository.
  A22S=acc-a22
  bound_start "$A22S" "$OTHER"
  record "$A22S" "$START"
  cdp "$CREPO" --session "$A22S" cd-prefix --dir "$OW"; o1=$OUT s1=$ST e1=$(names "$OW")
  cdp "$OTHER" --session "$A22S" cd-prefix --dir "$OW"; o2=$OUT s2=$ST
  check "from repository A a checkout of B is refused even with the run in B; from B it is accepted" \
    "[$o1]|$s1|$e1|$o2|$s2" "[]|4|named|cd '$(top "$OW")' && |0"
fi


# The dagents lines carry no dforge name.
if want A18; then
  repo
  dead_run r-18 acc-a18-owner '{}'
  out=$(doc --auto --session "$CALLER")
  check "the dagents lines carry no dforge name" "$(has "fixed: stopped auto run r-18 — $STOP; no pending decisions" "$out")|$(grep -ci dforge <<<"$out")" "1|0"
fi

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
