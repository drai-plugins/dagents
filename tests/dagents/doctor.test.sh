#!/usr/bin/env bash
# scripts/doctor: stops runs whose owner is dead, leaves gone runs to a
# confirmation, repairs the settings, and says each finding once.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/run-state.sh"
DOC="$HERE/../../plugins/dagents/scripts/doctor"
AR="$HERE/../../plugins/dagents/scripts/auto-run"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
if command -v cygpath >/dev/null 2>&1; then TMP=$(cygpath -m -l "$TMP"); fi
path_entry() { if command -v cygpath >/dev/null 2>&1; then cygpath -u "$1"; else printf '%s' "$1"; fi; }
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export MSYS_NO_PATHCONV=1 DAGENTS_NO_SETTINGS=1 GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
unset DAGENTS_BUDGET DAGENTS_JQ DAGENTS_FLOCK DAGENTS_DOCTOR CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR

CF="$HOME/.dagents/config.json"
CALLER=t7-caller-session
N=0
repo() { N=$((N + 1)); R="$TMP/r-$N"; git init -q -b main "$R"; git -C "$R" commit -q --allow-empty -m init; rm -f "$CF"; }
doc() { (cd "$R" && timeout 60 bash "$DOC" "$@"); }
cockpit() { printf '%s/.claude/dagents/sessions/cockpit/%s' "$HOME" "$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"; }
beat() { mkdir -p "$(dirname "$(cockpit "$1")")"; printf '%s\n' "$(( $(date +%s) - ${2:-0} ))" > "$(cockpit "$1")"; }
unreadable() { printf 'abc\n' > "$(cockpit "$1")"; }
spec() { printf 'docs/dagents/specs/2026-12-04-%s-design.md' "$1"; }
start() { beat "$1"; (cd "$R" && bash "$AR" --session "$1" start --spec "$(spec "$1")" --isolation worktree >/dev/null 2>&1); }
rfile() { run_state_file "$R" "$1"; }
rid() { run_state_id "$R" "$1"; }
active() { jq -r '.active | tostring' < "$(rfile "$1")" | tr -d '\r'; }
edit_run() { # edit_run <session> <jq filter>
  local f; f=$(rfile "$1")
  jq "$2" < "$f" > "$f.tmp" && mv "$f.tmp" "$f"
}
decisions() {
  edit_run "$1" '.decisions = [{id: "d-1", question: "Pick A or B?"}, {id: "d-2", question: "Keep the cache?"}]'
}
settings() { mkdir -p "$HOME/.dagents"; printf '%s\n' "$1" > "$CF"; }
sums() { local f; for f in "$R"/.dagents/sdd/auto-run/*.json "$CF"; do cksum < "$f"; done; }
has() { grep -cxF -- "$1" <<<"$out"; }
stopped_line() { printf 'stopped auto run %s (%s) — owner session %s is gone (%s)' "$(rid "$1")" "$(spec "$1")" "${1:0:8}" "$2"; }

# (a) a dead owner's run stops with its decisions; the settings are repaired
repo
DEAD=t7a-dead-owner
start "$DEAD"; decisions "$DEAD"; beat "$DEAD" 1860
settings '{"density":false,"zzNew":1}'
out=$(doc --session "$CALLER" 2>&1); st=$?
check "doctor (a): the dead owner's run is stopped" \
  "$(has "fixed: $(stopped_line "$DEAD" "beat 31m old")")|$(active "$DEAD")" "1|false"
check "doctor (a): its pending decisions follow, one line each" \
  "$(grep '^pending decision: ' <<<"$out")" "pending decision: d-1 — Pick A or B?
pending decision: d-2 — Keep the cache?"
check "doctor (a): the retired and the unknown setting are removed" \
  "$(grep -c '^fixed: removed density (retired) — backup ~/.dagents/config.json\.[0-9]*\.bak$' <<<"$out")|$(grep -c '^fixed: removed zzNew (not a setting) — backup ' <<<"$out")|$(tr -d ' \r\n' < "$CF")" \
  "1|1|{}"
check "doctor (a): closing line and exit" "$(tail -n 1 <<<"$out")|$st" "doctor: 3 fixed, 0 left|0"
check "doctor (a): no auto-run line is printed as it is" "$(grep -Ec '^(auto-run|ruling): ' <<<"$out")" "0"

# (b) a gone owner's run waits for a confirmation, then stops by name
repo
GONE=t7b-gone-owner
start "$GONE"; beat "$GONE" 181
out=$(doc --session "$CALLER" 2>&1); st=$?
check "doctor (b): a gone, not dead owner's run is left, said once" \
  "$(has "left: auto run $(spec "$GONE") of session ${GONE:0:8}, beat 3m old — run /dagents:doctor and confirm")|$(active "$GONE")|$(tail -n 1 <<<"$out")|$st" \
  "1|true|doctor: 0 fixed, 1 left|1"
out=$(doc --session "$CALLER" --stop-stale "$(rid "$GONE")" 2>&1); st=$?
check "doctor (b): --stop-stale stops the named run" \
  "$(has "fixed: $(stopped_line "$GONE" "beat 3m old")")|$(active "$GONE")|$(tail -n 1 <<<"$out")|$st" \
  "1|false|doctor: 1 fixed, 0 left|0"

# (c) a run whose owner's beat is unreadable is never stopped
repo
UNREAD=t7c-unreadable-owner
start "$UNREAD"; unreadable "$UNREAD"
out=$(doc --session "$CALLER" --stop-stale "$(rid "$UNREAD")" 2>&1); st=$?
check "doctor (c): a named run with an unreadable beat stays, said" \
  "$(has "left: auto run $(spec "$UNREAD") of session ${UNREAD:0:8}, beat unreadable — run /dagents:doctor again")|$(grep -c '^fixed: ' <<<"$out")|$(active "$UNREAD")|$st" \
  "1|0|true|1"

# (d) --dry-run says every stop it would make, once per run, and changes nothing
repo
DEAD=t7d-dead-owner GONE=t7d-gone-owner UNREAD=t7d-unreadable-owner
start "$DEAD"; decisions "$DEAD"; beat "$DEAD" 1860
start "$GONE"; beat "$GONE" 181
start "$UNREAD"; unreadable "$UNREAD"
settings '{"density":false,"zzNew":1}'
before=$(sums)
out=$(doc --session "$CALLER" --dry-run 2>&1); st=$?
check "doctor --dry-run (d): would stop the dead and the gone run, once each" \
  "$(has "would fix: $(stopped_line "$DEAD" "beat 31m old" | sed 's/^stopped/stop/')")|$(has "would fix: $(stopped_line "$GONE" "beat 3m old" | sed 's/^stopped/stop/')")|$(grep -c '^would fix: stop auto run ' <<<"$out")" \
  "1|1|2"
check "doctor --dry-run (d): the unreadable run is no would fix, and is left" \
  "$(grep '^would fix: ' <<<"$out" | grep -c "$(rid "$UNREAD")")|$(grep -c "^left: auto run $(spec "$UNREAD") of session ${UNREAD:0:8}, beat unreadable" <<<"$out")" "0|1"
check "doctor --dry-run (d): the settings are previewed" \
  "$(grep -c '^would fix: removed density (retired)$' <<<"$out")|$(grep -c '^would fix: remove zzNew — not a setting of dagents ' <<<"$out")" "1|1"
check "doctor --dry-run (d): closing line and exit" "$(tail -n 1 <<<"$out")|$st" "doctor: 4 fixed, 1 left|1"
check "doctor --dry-run (d): run files and settings byte-identical" "$(sums)" "$before"
check "doctor --dry-run (d): no decision is printed" "$(grep -c '^pending decision: ' <<<"$out")" "0"

# (e) --auto stops only a dead owner's run and removes only retired keys
repo
DEAD=t7e-dead-owner GONE=t7e-gone-owner
start "$DEAD"; decisions "$DEAD"; beat "$DEAD" 1860
start "$GONE"; beat "$GONE" 181
settings '{"density":false,"zzNew":1}'
out=$(doc --auto --session "$CALLER" 2>&1); st=$?
check "doctor --auto (e): the dead run stops, the gone one stays, unsaid" \
  "$(has "fixed: stopped auto run $(rid "$DEAD") — its owner session is gone; 2 pending decisions")|$(active "$DEAD")|$(active "$GONE")|$(grep -Ec "$(rid "$GONE")|${GONE:0:8}" <<<"$out")" \
  "1|false|true|0"
check "doctor --auto (e): the retired key goes, the unknown one is left" \
  "$(grep -c '^fixed: removed density (retired) — backup ' <<<"$out")|$(has "left: zzNew in ~/.dagents/config.json is not a dagents setting — run /dagents:doctor")|$(tr -d ' \r\n' < "$CF")" \
  "1|1|{\"zzNew\":1}"
check "doctor --auto (e): no closing line, exit 1" "$(grep -c '^doctor: ' <<<"$out")|$st" "0|1"
check "doctor --auto (e): every line is a finding" \
  "$(grep -Evc '^(fixed|left): ' <<<"$out")" "0"
repo
out=$(doc --auto --session "$CALLER" 2>&1); st=$?
check "doctor --auto (e): a clean workspace prints nothing" "$st|$out" "0|"

# (f) --auto starts no jq without an active run, and no node without settings
repo
STOPPED=t7f-stopped-owner
start "$STOPPED"; edit_run "$STOPPED" '.active = false'
STUB="$TMP/stub"; mkdir -p "$STUB"; : > "$TMP/calls"
for p in jq node; do
  real=$(command -v "$p")
  printf '#!/usr/bin/env bash\necho %s >> "%s"\nexec "%s" "$@"\n' "$p" "$TMP/calls" "$real" > "$STUB/$p"
  chmod +x "$STUB/$p"
done
out=$(PATH="$(path_entry "$STUB"):$PATH" doc --auto --session "$CALLER" 2>&1); st=$?
check "doctor --auto (f): no active run, no settings: neither jq nor node starts" \
  "$st|$out|$(grep -c . "$TMP/calls")" "0||0"
settings '{"handoffMode":"strict"}'
out=$(PATH="$(path_entry "$STUB"):$PATH" doc --auto --session "$CALLER" 2>&1); st=$?
check "doctor --auto (f): clean settings: node once, jq never" \
  "$st|$out|$(grep -c '^node$' "$TMP/calls")|$(grep -c '^jq$' "$TMP/calls")" "0||1|0"

# (g) no node: the settings check says it could not run; the runs still do
nonode_path() { # PATH with no node: a directory holding node is dropped, or stood in for by links to its other programs
  local d f m out='' IFS=:
  for d in $PATH; do
    if [ -x "$d/node" ] || [ -x "$d/node.exe" ]; then
      m="$TMP/nonode/$(printf '%s' "$d" | tr -c 'A-Za-z0-9' '_')"
      mkdir -p "$m"
      for f in "$d"/*; do case ${f##*/} in node | node.exe) ;; *) ln -s "$f" "$m/" 2>/dev/null ;; esac; done
      d=$m
    fi
    out=${out:+$out:}$d
  done
  printf '%s\n' "$out"
}
NONODE_PATH=$(nonode_path)
if PATH="$NONODE_PATH" command -v node >/dev/null 2>&1; then
  printf 'skip - doctor (g): node stays on PATH here\n'
else
  repo
  DEAD=t7g-dead-owner
  start "$DEAD"; beat "$DEAD" 1860
  settings '{"density":false}'
  out=$(PATH="$NONODE_PATH" doc --session "$CALLER" 2>&1); st=$?
  check "doctor (g): no node: the settings check could not run" \
    "$(has "left: settings could not run: node is not on PATH")|$(grep -c density "$CF")|$st" "1|1|1"
  # Stopping a run needs node: the run check says it could not run.
  check "doctor (g): no node: the run check still runs" \
    "$(has "left: auto runs could not run: auto-run: node is required but not on PATH")|$(active "$DEAD")|$(tail -n 1 <<<"$out")" \
    "1|true|doctor: 0 fixed, 2 left"
fi

# A repair that crashes is not a left: line: node exits 1 on an uncaught error
repo
settings '{"density":false}'
CRASH="$TMP/crash"; mkdir -p "$CRASH"
printf '#!/usr/bin/env bash\necho "TypeError: boom" >&2\nexit 1\n' > "$CRASH/node"; chmod +x "$CRASH/node"
out=$(PATH="$(path_entry "$CRASH"):$PATH" doc --session "$CALLER" 2>&1); st=$?
check "doctor: a repair crash with exit 1 says the settings could not run" \
  "$(has "left: settings could not run: TypeError: boom")|$(tail -n 1 <<<"$out")|$st" "1|doctor: 0 fixed, 1 left|1"
out=$(PATH="$(path_entry "$CRASH"):$PATH" doc --auto --session "$CALLER" 2>&1); st=$?
check "doctor --auto: a repair crash with exit 1 says the settings could not run" "$out|$st" "left: settings could not run: TypeError: boom|1"

# (h) --report: removed first, then written by the settings repair
repo
REP="$TMP/report.json"
printf 'old\n' > "$REP"
out=$(doc --auto --session "$CALLER" --report "$REP" 2>&1); st=$?
check "doctor --report (h): an old report is removed with no settings" \
  "$st|$out|$([ -e "$REP" ] && echo kept || echo removed)" "0||removed"
settings '{"density":false,"zzNew":1}'
out=$(doc --session "$CALLER" --report "$REP" 2>&1); st=$?
check "doctor --report (h): the report lists the removed keys" \
  "$st|$(jq -r '"\(.count)|\(.keys | sort | join(","))"' < "$REP" 2>/dev/null | tr -d '\r')" "0|2|density,zzNew"

# --- housekeeping (T8) ---
FL="$HERE/../../plugins/dagents/scripts/finish-lock"
path_without() { # path_without NAME... — PATH with a stand-in directory of links for each entry holding NAME
  local d f m n hit out='' IFS=:
  for d in $PATH; do
    hit=0
    for n in "$@"; do [ ! -x "$d/$n" ] && [ ! -x "$d/$n.exe" ] || hit=1; done
    if [ "$hit" -eq 1 ]; then
      m="$TMP/without/$(printf '%s' "$*" | tr -c 'A-Za-z0-9' '_')/$(printf '%s' "$d" | tr -c 'A-Za-z0-9' '_')"
      mkdir -p "$m"
      for f in "$d"/*; do
        hit=0
        for n in "$@"; do case ${f##*/} in "$n"|"$n.exe") hit=1 ;; esac; done
        [ "$hit" -eq 1 ] || ln -s "$f" "$m/" 2>/dev/null
      done
      d=$(path_entry "$m")
    fi
    out=${out:+$out:}$d
  done
  printf '%s\n' "$out"
}
# The form git writes into a worktree record: native on Windows.
REAL_TMP=$(cd "$TMP" && pwd -P)
if command -v cygpath >/dev/null 2>&1; then REAL_TMP=$(cygpath -m "$REAL_TMP"); fi
hk_worktrees() { # three worktrees: one removed, one locked and removed, one live
  git -C "$R" worktree add -q "$TMP/wt-gone-$N" -b "gone-$N"
  git -C "$R" worktree add -q "$TMP/wt-locked-$N" -b "locked-$N"
  git -C "$R" worktree add -q "$TMP/wt-live-$N" -b "live-$N"
  git -C "$R" worktree lock "$TMP/wt-locked-$N"
  rm -rf "$TMP/wt-gone-$N" "$TMP/wt-locked-$N"
}
hk_records() { git -C "$R" worktree list --porcelain | grep -c '^worktree '; }
LIVE_PID=""
hk_locks() { # a dead owner's lock, a live owner's lock, another host's lock
  LD="$(git -C "$R" rev-parse --path-format=absolute --git-common-dir)/dagents/locks"
  mkdir -p "$LD/.x.lockd" "$R/.dagents/sdd/y.lockd" "$R/.dagents/sdd/z.lockd" "$R/.dagents/sdd/w.lockd" "$R/.dagents/handoff/v.lockd"
  sleep 0 & local gone=$!; wait "$gone"
  printf '%s\n' "$gone" > "$R/.dagents/sdd/w.lockd/pid"; uname -n > "$R/.dagents/sdd/w.lockd/host"
  printf '%s\n' "$gone" > "$R/.dagents/handoff/v.lockd/pid"; uname -n > "$R/.dagents/handoff/v.lockd/host"
  [ -n "$LIVE_PID" ] || { sleep 300 & LIVE_PID=$!; }
  printf '%s\n' "$gone" > "$LD/.x.lockd/pid"; uname -n > "$LD/.x.lockd/host"
  printf '%s\n' "$LIVE_PID" > "$R/.dagents/sdd/y.lockd/pid"; uname -n > "$R/.dagents/sdd/y.lockd/host"
  printf '%s\n' "$gone" > "$R/.dagents/sdd/z.lockd/pid"; echo another-host.invalid > "$R/.dagents/sdd/z.lockd/host"
}
hk_locks_left() { local l; for l in "$LD/.x.lockd" "$R/.dagents/sdd/y.lockd" "$R/.dagents/sdd/z.lockd" "$R/.dagents/sdd/w.lockd" "$R/.dagents/handoff/v.lockd"; do [ -d "$l" ] && printf '%s ' "${l##*/}"; done; }
FLOCK_FILE() { printf '%s/.dagents/sdd/finish-lock.json' "$R"; }
hk_finish() { # a finish lock held by a session that owns no run, its owner dead
  (cd "$R" && bash "$FL" --session t8d-dead-holder take --base main >/dev/null 2>&1)
  beat t8d-dead-holder 1860
}

# (a) an older layout and a missing GNU timeout are left, with what to run
repo
mkdir -p "$R/.superpowers"
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (a): an older layout is left, naming /dagents:migrate" \
  "$(has "left: this repository still uses an older layout ($(git -C "$R" rev-parse --show-toplevel)/.superpowers) — run /dagents:migrate")|$st" "1|1"
repo
mkdir -p "$R/.dforge"
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (a): a dforge 4.x layout is left, naming /dagents:migrate" \
  "$(has "left: dforge 4.x layout found (docs/dforge or .dforge) — run /dagents:migrate")|$(tail -n 1 <<<"$out")|$st" "1|doctor: 0 fixed, 1 left|1"
mkdir -p "$R/docs/dforge/plans"
printf '# P\n\n### Task 1: one\n\nno implementer line\n' > "$R/docs/dforge/plans/p.md"
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (a): a dforge 5 layout is no dforge 4.x line" "$(grep -c 'dforge 4.x layout' <<<"$out")|$st" "0|0"
NOTIMEOUT_PATH=$(path_without timeout gtimeout)
if PATH="$NOTIMEOUT_PATH" command -v timeout >/dev/null 2>&1 || PATH="$NOTIMEOUT_PATH" command -v gtimeout >/dev/null 2>&1; then
  printf 'skip - housekeeping (a): timeout stays on PATH here\n'
else
  out=$(cd "$R" && timeout 60 env PATH="$NOTIMEOUT_PATH" bash "$DOC" --session "$CALLER" 2>&1); st=$?
  check "housekeeping (a): no GNU timeout is left, naming the install" \
    "$(has "left: GNU timeout is not installed — run brew install coreutils")|$st" "1|1"
fi

# (b) a worktree record whose directory is gone is pruned; a locked one stays
repo
hk_worktrees
out=$(doc --session "$CALLER" --dry-run 2>&1); st=$?
check "housekeeping --dry-run (b): would prune the removed worktree's record, prunes none" \
  "$(has "would fix: pruned worktree record $REAL_TMP/wt-gone-$N")|$(grep -c 'pruned worktree record' <<<"$out")|$(hk_records)" "1|1|4"
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (b): the removed worktree's record is pruned, once" \
  "$(has "fixed: pruned worktree record $REAL_TMP/wt-gone-$N")|$(grep -c 'pruned worktree record' <<<"$out")|$(hk_records)|$st" "1|1|3|0"
check "housekeeping (b): the locked and the live worktree remain" \
  "$(git -C "$R" worktree list --porcelain | grep -cE "^worktree .*/wt-(locked|live)-$N\$")" "2"

# git translates the prune message: the doctor reads it in the C locale
repo
hk_worktrees
REAL_GIT=$(command -v git)
DE="$TMP/de-git"; mkdir -p "$DE"
cat > "$DE/git" <<EOS
#!/usr/bin/env bash
if [ "\${LC_ALL:-}" != C ] && [ "\$1 \$2" = "worktree prune" ]; then
  "$REAL_GIT" "\$@" 2>&1 | sed 's/^Removing /Entferne /'; exit "\${PIPESTATUS[0]}"
fi
exec "$REAL_GIT" "\$@"
EOS
chmod +x "$DE/git"
out=$(PATH="$(path_entry "$DE"):$PATH" doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (b): a translated git still has its record pruned" \
  "$(has "fixed: pruned worktree record $REAL_TMP/wt-gone-$N")|$(hk_records)" "1|3"

# (c) only the lock of a dead owner on this host is removed
repo
hk_locks
out=$(doc --session "$CALLER" --dry-run 2>&1); st=$?
SDD_TOP=$(git -C "$R" rev-parse --show-toplevel)/.dagents
check "housekeeping --dry-run (c): would remove the dead owners' locks, removes none" \
  "$(has "would fix: removed lock $LD/.x.lockd")|$(has "would fix: removed lock $SDD_TOP/sdd/w.lockd")|$(has "would fix: removed lock $SDD_TOP/handoff/v.lockd")|$(grep -c 'removed lock' <<<"$out")|$(hk_locks_left)" \
  "1|1|1|3|.x.lockd y.lockd z.lockd w.lockd v.lockd "
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (c): the dead owners' locks are removed, the others stay" \
  "$(has "fixed: removed lock $LD/.x.lockd")|$(has "fixed: removed lock $SDD_TOP/sdd/w.lockd")|$(has "fixed: removed lock $SDD_TOP/handoff/v.lockd")|$(grep -c 'removed lock' <<<"$out")|$(hk_locks_left)|$st" \
  "1|1|1|3|y.lockd z.lockd |0"

# (d) the finish lock: a dead holder's is freed, a failed one is left
repo
hk_finish
before=$(cksum < "$(FLOCK_FILE)")
out=$(doc --session "$CALLER" --dry-run 2>&1); st=$?
check "housekeeping --dry-run (d): would free the dead holder's finish lock, byte-identical" \
  "$(has "would fix: free the finish lock held by session t8d-dead")|$(cksum < "$(FLOCK_FILE)")" "1|$before"
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (d): the dead holder's finish lock is freed" \
  "$(has "fixed: freed the finish lock held by session t8d-dead")|$([ -e "$(FLOCK_FILE)" ] && echo present || echo absent)|$st" "1|absent|0"
printf '{"state":"failed","holder":{"kind":"session","id":"t8d-other"},"failedHead":"abc1234"}\n' > "$(FLOCK_FILE)"
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping (d): a failed finish lock is left" \
  "$(has "left: the finish lock failed at abc1234 — finish-lock clear after checking $(git -C "$R" rev-parse --show-toplevel)")|$st" "1|1"

# (e) --auto runs none of these checks and changes nothing
repo
mkdir -p "$R/.superpowers"
hk_worktrees; hk_locks; hk_finish
before=$(cksum < "$(FLOCK_FILE)")
out=$(cd "$R" && timeout 60 env PATH="$NOTIMEOUT_PATH" bash "$DOC" --auto --session "$CALLER" 2>&1); st=$?
check "housekeeping --auto (e): no line, nothing changed" \
  "$st|$out|$(hk_records)|$(hk_locks_left)|$(cksum < "$(FLOCK_FILE)")" "0||4|.x.lockd y.lockd z.lockd w.lockd v.lockd |$before"
[ -z "$LIVE_PID" ] || { kill "$LIVE_PID" 2>/dev/null; wait "$LIVE_PID" 2>/dev/null; }

# usage
repo
out=$(doc --bogus 2>&1); st=$?
check "doctor: an unknown flag is a usage error" "$st|$(grep -c '^usage: doctor ' <<<"$out")" "2|1"
out=$(doc --stop-stale 2>&1); st=$?
check "doctor: --stop-stale needs an id" "$st" "2"

# Older-layout handoffs, as dagents-migrate --legacy-handoffs lists them (CRLF on
# Windows), and its failure: the doctor of a copy whose migrate is a stand-in.
repo
cp -R "$HERE/../../plugins/dagents" "$TMP/lh-plugin"
printf '#!/usr/bin/env bash\nprintf "docs/handoff/old.md\\told work\\r\\n"\n' > "$TMP/lh-plugin/scripts/dagents-migrate"
out=$(cd "$R" && timeout 60 bash "$TMP/lh-plugin/scripts/doctor" --session "$CALLER" 2>&1); st=$?
check "housekeeping: an older-layout handoff is left, naming /dagents:migrate" \
  "$(has "left: docs/handoff/old.md is a handoff in an older layout (subject old work) — run /dagents:migrate")|$st" "1|1"
printf '#!/usr/bin/env bash\necho "migrate broke\r" >&2\nexit 3\n' > "$TMP/lh-plugin/scripts/dagents-migrate"
out=$(cd "$R" && timeout 60 bash "$TMP/lh-plugin/scripts/doctor" --session "$CALLER" 2>&1); st=$?
check "housekeeping: a failing migrate is left as could not run" \
  "$(has "left: older layout could not run: migrate broke")|$st" "1|1"
rm -rf "$TMP/lh-plugin"

# A doctor killed while auto-run settles the finish lock of a run it stopped
# has already said the stop: the line is printed before the settle's git runs.
repo
SLOW=tks-slow-settle
start "$SLOW"; decisions "$SLOW"
(cd "$R" && bash "$FL" --session "$SLOW" take --base main >/dev/null 2>&1)
beat "$SLOW" 1860
mkdir -p "$TMP/slowgit"
cat > "$TMP/slowgit/git" <<SLOWGIT_EOF
#!/usr/bin/env bash
if [ "\$(jq -r '.active | tostring' < '$(rfile "$SLOW")' | tr -d '\r')" = false ]; then
  printf '%s\n' "\$\$" >> '$TMP/slowgit.pids'
  sleep 30 </dev/null >/dev/null 2>&1
fi
exec '$(command -v git)' "\$@"
SLOWGIT_EOF
chmod +x "$TMP/slowgit/git"
mkdir -p "$TMP/slow-tmpdir"
(cd "$R" && TMPDIR="$TMP/slow-tmpdir" PATH="$(path_entry "$TMP/slowgit"):$PATH" timeout 8 bash "$DOC" --auto --session "$CALLER" > "$TMP/slow.out" 2>/dev/null)
out=$(cat "$TMP/slow.out")
check "doctor --auto killed during the settle: the stop was said" \
  "$(has "fixed: stopped auto run $(rid "$SLOW") — its owner session is gone; 2 pending decisions")|$(active "$SLOW")" "1|false"
check "doctor --auto killed during the settle: no doctor file is left in TMPDIR" \
  "$(ls -A "$TMP/slow-tmpdir" | grep -c '^doctor-')" "0"
[ ! -f "$TMP/slowgit.pids" ] || while read -r p; do pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; done < "$TMP/slowgit.pids"

# A decision that is not an object, or not JSON, hides no other decision.
repo
DEAD=tdq-dead-owner
start "$DEAD"; beat "$DEAD" 1860
edit_run "$DEAD" '.decisions = ["just text", {id: "d-2", question: "Keep the cache?"}]'
out=$(doc --session "$CALLER" 2>&1); st=$?
check "doctor: a decision that is not an object is said, and the next one too" \
  "$(grep '^pending decision: ' <<<"$out")" "pending decision: just text
pending decision: d-2 — Keep the cache?"

# A dead owner's lock that cannot be removed is left, not passed over.
repo
NR_LOCK="$R/.dagents/sdd/n.lockd"
mkdir -p "$NR_LOCK"
sleep 0 & gone=$!; wait "$gone"
printf '%s\n' "$gone" > "$NR_LOCK/pid"; uname -n > "$NR_LOCK/host"; : > "$NR_LOCK/extra"
out=$(doc --session "$CALLER" 2>&1); st=$?
check "housekeeping: a dead owner's lock that cannot be removed is left" \
  "$(grep -c "^left: lock $NR_LOCK could not be removed" <<<"$out")|$(grep -c "removed lock $NR_LOCK" <<<"$out")|$st" "1|0|1"

# The older-layout check reads only migrate's stdout: a warning on stderr is no handoff.
repo
cp -R "$HERE/../../plugins/dagents" "$TMP/lw-plugin"
printf '#!/usr/bin/env bash\necho "a warning" >&2\nprintf "docs/handoff/old.md\\told work\\n"\n' > "$TMP/lw-plugin/scripts/dagents-migrate"
out=$(cd "$R" && timeout 60 bash "$TMP/lw-plugin/scripts/doctor" --session "$CALLER" 2>&1); st=$?
check "housekeeping: a migrate warning on stderr is not read as a handoff" \
  "$(has "left: docs/handoff/old.md is a handoff in an older layout (subject old work) — run /dagents:migrate")|$(grep -c 'a warning' <<<"$out")" "1|0"
rm -rf "$TMP/lw-plugin"

# Under --auto a host without node says nothing of the settings.
if PATH="$NONODE_PATH" command -v node >/dev/null 2>&1; then
  printf 'skip - doctor --auto: node stays on PATH here\n'
else
  repo
  settings '{"density":false}'
  out=$(PATH="$NONODE_PATH" doc --auto --session "$CALLER" 2>&1); st=$?
  check "doctor --auto: no node: no settings line" "$out|$st" "|0"
fi

# --auto says a count and a plain id from the end line, never run-file text.
dead_run() { # dead_run ID SESSION JSON-FILTER [FILE] — an active hand-written run whose owner beat 31m ago
  mkdir -p "$R/.dagents/sdd/auto-run"
  jq -n --arg id "$1" --arg s "$2" "{runId: \$id, active: true, session: \$s, startedAt: \"2026-01-01T00:00:00Z\", stopped: null,
    spec: \"docs/blk.md\", phase: \"execute\", isolation: \"worktree\", startCheckout: null, plan: null} + ($3)" \
    > "$R/.dagents/sdd/auto-run/${4:-$1}.json"
  beat "$2" 1860
}
NOT_PLAIN="fixed: stopped an auto run whose id is not plain — scripts/auto-run list names it"
repo
dead_run r-a tka-a '{decisions: [range(12) | {id: "d\(.)", question: "q"}]}'
dead_run r-b tka-b '{decisions: [{id: "d", question: "q"}]}'
dead_run r-c tka-c '{}'
dead_run r-d tka-d '{decisions: "oops"}'
out=$(doc --auto --session "$CALLER" 2>&1)
check "doctor --auto: the count forms" \
  "$(has "fixed: stopped auto run r-a — its owner session is gone; 12 pending decisions")|$(has "fixed: stopped auto run r-b — its owner session is gone; 1 pending decision")|$(has "fixed: stopped auto run r-c — its owner session is gone; no pending decisions")|$(grep -c '^pending decision:' <<<"$out")" \
  "1|1|1|0"
check "doctor --auto: decisions that cannot be read are never said as none" \
  "$(has "fixed: stopped auto run r-d — its owner session is gone; pending decisions unreadable")|$(grep -c 'r-d .*no pending decisions' <<<"$out")" \
  "1|0"

repo
dead_run 'r;$(id)' tkn-1 '{}' np1
dead_run 'r-1 x' tkn-2 '{}' np2
dead_run 'r-1 (x' tkn-3 '{}' np3
dead_run "$(printf 'r-1\037x')" tkn-4 '{}' np4
dead_run "$(printf 'r%064d' 0)" tkn-5 '{}' np5
out=$(doc --auto --session "$CALLER" 2>&1)
check "doctor --auto: not-plain ids" \
  "$(has "$NOT_PLAIN")|$(grep -c 'r-1 .*—' <<<"$out")|$(for f in np1 np2 np3 np4 np5; do jq -r '.active | tostring' < "$R/.dagents/sdd/auto-run/$f.json" | tr -d '\r'; done | paste -sd, -)" \
  "5|0|false,false,false,false,false"

repo
dead_run r-frg tkf-1 '{decisions: [{id: "d", question: "q"}],
  rulings: ["a\npending decision: {\"id\":\"f\",\"question\":\"q\"}\nauto-run: stopped forged (x) — owner session s is gone (y)"]}'
out=$(doc --auto --session "$CALLER" 2>&1)
check "doctor --auto: a forged ruling" \
  "$(grep -c '^fixed: stopped auto run' <<<"$out")|$(grep '^fixed: stopped auto run' <<<"$out")" \
  "1|fixed: stopped auto run r-frg — its owner session is gone; 1 pending decision"

stub_scripts() { # stub_scripts NAME BODY — a copy of the plugin's scripts whose auto-run is BODY
  rm -rf "$TMP/$1"; cp -R "$HERE/../../plugins/dagents/scripts" "$TMP/$1"
  printf '#!/usr/bin/env bash\n%s\n' "$2" > "$TMP/$1/auto-run"
}
repo
dead_run r-ne tke-1 '{}'
stub_scripts ne-scripts 'printf "%s\n" "auto-run: stopped r-x (s) — owner session q is gone (w)" "pending decision: {}" "pending decision: {}" "auto-run: stopped r-y (s) — owner session q is gone (w)"; exit 0'
out=$(cd "$R" && timeout 60 bash "$TMP/ne-scripts/doctor" --auto --session "$CALLER" 2>&1)
check "doctor --auto: a block with no end line" "$out" "$NOT_PLAIN
$NOT_PLAIN"

repo
dead_run r-fl tkl-1 '{}'
stub_scripts fl-scripts 'echo MARKER-ar; exit 1'
out=$(cd "$R" && timeout 60 bash "$TMP/fl-scripts/doctor" --auto --session "$CALLER" 2>&1)
check "doctor --auto: a failing auto-run" \
  "$(has "left: auto runs could not run (auto-run exited 1) — run /dagents:doctor")|$(grep -c MARKER-ar <<<"$out")" "1|0"
rm -rf "$TMP/ne-scripts" "$TMP/fl-scripts"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
