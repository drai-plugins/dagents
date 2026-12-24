#!/usr/bin/env bash
# scripts/handoff: one repository-wide claim per handoff key, taken over only
# from a gone session, and a listing of every checkout's handoffs with their
# claim states.
set -uo pipefail
unset CLAUDE_CONFIG_DIR CLAUDE_PROJECT_DIR CLAUDE_CODE_SESSION_ID CODEX_THREAD_ID CODEX_SESSION_ID AR_SESSION

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$HERE/fixtures/run-state.sh"
H="$HERE/../../plugins/dagents/scripts/handoff"
NS="$HERE/../../plugins/dagents/scripts/next-step"
AR="$HERE/../../plugins/dagents/scripts/auto-run"
. "$HERE/../../plugins/dagents/scripts/lib/session-live.sh"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
REPO="$TMP/repo"
git init -q -b main "$REPO"
git -C "$REPO" commit -q --allow-empty -m init
TOP=$(git -C "$REPO" rev-parse --show-toplevel)
git -C "$REPO" worktree add -q -b wt "$TMP/wt"
WT=$(git -C "$TMP/wt" rev-parse --show-toplevel)
HD="$TOP/.dagents/handoff"
CLAIMS="$HD/claims"
mkdir -p "$HD" "$WT/.dagents/handoff"

S2=S2000000-0000-0000-0000-000000000002
S3=S3000000-0000-0000-0000-000000000003
beat() { # beat <session> [age in seconds]: the heartbeat a live cockpit writes
  local f
  f="$HOME/.claude/dagents/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "$(dirname "$f")"
  printf '%s\n' "$(( $(date +%s) - ${2:-0} ))" > "$f"
}
as() { local sid=$1; shift; (cd "$REPO" && CLAUDE_CODE_SESSION_ID=$sid bash "$H" "$@"); } # as <session> <args…>
handoff_md() { printf '# Handoff\n<!-- next-step: kind=%s key=%s session=- done=0 closed=0 subject=x at=1 -->\n' "$2" "$(basename "$1" .md)" > "$1"; }

# claim_unclaimed_then_again
handoff_md "$HD/P.md" plan
beat S2
out=$(as S2 claim "$HD/P.md"); rc=$?
check "claim_unclaimed_then_again: exit 0" "$rc" "0"
check "claim_unclaimed_then_again: stdout" "$out" "claimed P"
check "claim_unclaimed_then_again: the claim names the session" "$(sed -n 1p "$CLAIMS/P")" "session=S2"
check "claim_unclaimed_then_again: the claim has a time" "$(grep -c '^at=[0-9][0-9]*$' "$CLAIMS/P")" "1"
before=$(cat "$CLAIMS/P")
out=$(as S2 claim "$HD/P.md"); rc=$?
check "claim_unclaimed_then_again: again, exit 0" "$rc" "0"
check "claim_unclaimed_then_again: again, unchanged" "$(cat "$CLAIMS/P")" "$before"
check "the state directory ignores itself" "$(cat "$TOP/.dagents/.gitignore")" "*"

# claim_held_by_live_session
handoff_md "$HD/L.md" plan
mkdir -p "$CLAIMS"
printf 'session=%s\nat=%s\n' "$S2" "$(( $(date +%s) - 120 ))" > "$CLAIMS/L"
beat "$S2"
cp "$CLAIMS/L" "$TMP/L.before"
out=$(as "$S3" claim "$HD/L.md"); rc=$?
check "claim_held_by_live_session: exit 3" "$rc" "3"
check "claim_held_by_live_session: stdout" "$out" "held by S2000000 (live, claimed 2m ago)"
check "claim_held_by_live_session: the claim is byte-identical" "$(cmp -s "$CLAIMS/L" "$TMP/L.before" && echo same)" "same"

# claim_takeover_of_gone_session
beat "$S2" $(( AR_BEAT_SECONDS + 60 ))
out=$(as "$S3" claim "$HD/L.md"); rc=$?
check "claim_takeover_of_gone_session: exit 0" "$rc" "0"
check "claim_takeover_of_gone_session: stdout" "${out%%(*}" "took over the claim of S2000000 "
check "claim_takeover_of_gone_session: the reason" "$out" "took over the claim of S2000000 (gone: beat 4m old)"
check "claim_takeover_of_gone_session: the new session" "$(sed -n 1p "$CLAIMS/L")" "session=$S3"
check "claim_takeover_of_gone_session: the previous session" "$(grep -c "^previous=$S2 beat 4m old\$" "$CLAIMS/L")" "1"

# claim_takeover_of_ended_session: the cockpit marks a fresh beat `ended` when
# its session closes, and `left` when a /clear or /resume moves the
# conversation to a new id.
beat_ended() { beat "$1"; printf '%s %s\n' "${2:-ended}" "$(date +%s)" >> "$HOME/.claude/dagents/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"; }
beat_ended "$S3" left
out=$(as "$S2" claim "$HD/L.md"); rc=$?
check "claim_takeover_of_ended_session: exit 0" "$rc" "0"
check "claim_takeover_of_ended_session: stdout" "$out" "took over the claim of S3000000 (gone: left)"
check "claim_takeover_of_ended_session: the new session" "$(sed -n 1p "$CLAIMS/L")" "session=$S2"
check "claim_takeover_of_ended_session: listed as gone" "$(beat_ended "$S2"; cd "$REPO" && bash "$H" list | awk -F'\t' '$2 == "L" { print $5 }')" "claimed S2000000 gone"
mkdir -p "$REPO/docs/dagents/specs" && printf '# L\n' > "$REPO/docs/dagents/specs/L.md"
out=$(cd "$REPO" && CLAUDE_CODE_SESSION_ID=$S3 bash "$NS" --target --draft docs/dagents/specs/L.md --next x 2>&1); rc=$?
check "claim_takeover_of_ended_session: next-step does not refuse an ended holder's key" "$rc:$out" "0:$HD/L.md"

# claim_edges
out=$(as S2 claim "$HD/missing.md"); rc=$?
check "claim_edges: a missing file exits 0" "$rc" "0"
check "claim_edges: a missing file says so" "$out" "no handoff file at $HD/missing.md"
check "claim_edges: a missing file is not claimed" "$([ -e "$CLAIMS/missing" ] && echo claimed || echo none)" "none"
printf 'x\n' > "$HD/a b.md"
out=$(as S2 claim "$HD/a b.md" 2>&1); rc=$?
check "claim_edges: an invalid key exits 2" "$rc:$out" "2:handoff: invalid key a b"
printf 'x\n' > "$HD/latest.md"
out=$(as S2 claim "$HD/latest.md" 2>&1); rc=$?
check "claim_edges: the older layout's latest.md is no key" "$rc:$out" "2:handoff: invalid key latest"
check "claim_edges: and is not claimed" "$([ -e "$CLAIMS/latest" ] && echo claimed || echo none)" "none"
handoff_md "$HD/N.md" adhoc
out=$(cd "$REPO" && bash "$H" claim "$HD/N.md"); rc=$?
check "claim_edges: no session identity cannot claim" "$rc" "6"
check "claim_edges: no session id says so" "$out" "no session identity; not claimed"
check "claim_edges: no session id writes no claim" "$([ -e "$CLAIMS/N" ] && echo claimed || echo none)" "none"
out=$(as S2 claim 2>&1); rc=$?
check "claim_edges: no file is a usage error" "$rc" "2"
out=$(cd "$REPO" && bash "$H" bogus x 2>&1); rc=$?
check "claim_edges: an unknown command is a usage error" "$rc" "2"

# claim_is_repository_wide
handoff_md "$WT/.dagents/handoff/W.md" plan
beat "$S2"
out=$(cd "$WT" && CLAUDE_CODE_SESSION_ID=$S2 bash "$H" claim "$WT/.dagents/handoff/W.md"); rc=$?
check "claim_is_repository_wide: claimed from the worktree" "$rc:$out" "0:claimed W"
check "claim_is_repository_wide: the claim is the primary's" "$(sed -n 1p "$CLAIMS/W")" "session=$S2"
handoff_md "$HD/W.md" plan
out=$(as "$S3" claim "$HD/W.md"); rc=$?
check "claim_is_repository_wide: the same key in the primary is held" "$rc" "3"

# a held claim stops this session's auto run
SPEC=docs/dagents/specs/2026-11-20-widget-design.md
beat "$S3"
(cd "$REPO" && bash "$AR" --session "$S3" start --spec "$SPEC" --isolation in-place > /dev/null 2>&1)
check "C16: the run is active before the claim" "$(cd "$REPO" && bash "$AR" --session "$S3" status > /dev/null 2>&1; echo $?)" "0"
out=$(as "$S3" claim "$HD/W.md"); rc=$?
check "C16: a held claim still exits 3" "$rc" "3"
check "C16: the run is stopped" "$(jq -r '.active' "$(run_state_file "$TOP")")" "false"
check "C16: with the claim as its reason" "$(jq -r '.stopped // empty' "$(run_state_file "$TOP")")" "handoff W is held by $(printf '%s' "$S2" | cut -c1-8)"
# A stop that cannot take the run's lock is said, not swallowed.
(cd "$REPO" && bash "$AR" --session "$S3" start --spec "$SPEC" --isolation in-place --force > /dev/null 2>&1)
sleep 30 & holder=$!
LOCKD="$(run_state_file "$TOP").lockd"
mkdir "$LOCKD" && printf '%s\n' "$holder" > "$LOCKD/pid" && uname -n > "$LOCKD/host"
out=$(DAGENTS_FLOCK=no-such-flock DAGENTS_LOCK_TENTHS=5 as "$S3" claim "$HD/W.md" 2>&1); rc=$?
kill "$holder"; wait "$holder" 2>/dev/null; rm -f "$LOCKD/pid" "$LOCKD/host"; rmdir "$LOCKD"
check "C16: with the run's lock held, the claim still exits 3" "$rc" "3"
check "C16: and says the stop failed" "$(grep -c '^handoff: auto-run stop failed (status [0-9]*); the run is still active$' <<<"$out")" "1"
check "C16: the run is still active" "$(jq -r '.active' "$(run_state_file "$TOP")")" "true"

# list_reports_claim_states
rm -rf "$HD" "$WT/.dagents/handoff"
mkdir -p "$CLAIMS" "$WT/.dagents/handoff"
handoff_md "$HD/U.md" plan
handoff_md "$HD/V.md" draft
printf '# no marker\n' > "$HD/X.md"
printf 'session=%s\nat=1\n' "$S2" > "$CLAIMS/V"
printf 'session=%s\nat=1\n' "$S3" > "$CLAIMS/X"
beat "$S2"
beat "$S3" $(( AR_BEAT_SECONDS + 60 ))
out=$(cd "$REPO" && bash "$H" list)
check "list_reports_claim_states: three lines" "$(printf '%s\n' "$out" | wc -l | tr -d ' ')" "3"
check "list_reports_claim_states: unclaimed" "$(printf '%s\n' "$out" | awk -F'\t' '$2 == "U" { print $1 "|" $3 "|" $5 }')" "$HD/U.md|plan|unclaimed"
check "list_reports_claim_states: live" "$(printf '%s\n' "$out" | awk -F'\t' '$2 == "V" { print $3 "|" $5 }')" "draft|claimed S2000000 live"
check "list_reports_claim_states: gone, no marker" "$(printf '%s\n' "$out" | awk -F'\t' '$2 == "X" { print $3 "|" $5 }')" "none|claimed S3000000 gone"
check "list_reports_claim_states: the age is seconds" "$(printf '%s\n' "$out" | awk -F'\t' '$2 == "U" && $4 ~ /^[0-9]+$/ { print "n" }')" "n"
handoff_md "$WT/.dagents/handoff/Y.md" adhoc
check "list: a worktree's handoff is listed" "$(cd "$REPO" && bash "$H" list | awk -F'\t' '$2 == "Y" { print $1 }')" "$WT/.dagents/handoff/Y.md"
check "list --checkout: the primary omits the worktree's" "$(cd "$WT" && bash "$H" list --checkout "$REPO" | grep -c 'Y.md')" "0"
check "list --checkout: the primary lists its own" "$(cd "$WT" && bash "$H" list --checkout "$REPO" | wc -l | tr -d ' ')" "3"
check "list --checkout: from the worktree, its own only" "$(cd "$WT" && bash "$H" list --checkout | cut -f2)" "Y"

# list reads the marker's kind by name: a kind= inside subject= is not it
printf '# Handoff\n<!-- next-step: kind=plan key=K session=- done=0 closed=0 subject=docs/kind=draft/K.md at=1 -->\n' > "$WT/.dagents/handoff/K.md"
check "list: a kind= in the subject is not the kind" "$(cd "$WT" && bash "$H" list --checkout | awk -F'\t' '$2 == "K" { print $3 }')" "plan"
rm -f "$WT/.dagents/handoff/K.md"

# list --max-age leaves out a handoff at or past the age, before reading it
touch -t 202001010000 "$WT/.dagents/handoff/Y.md"
check "list --max-age: an old handoff is left out" "$(cd "$REPO" && bash "$H" list --max-age 3600 | grep -c 'Y.md')" "0"
check "list --max-age: a recent one is kept" "$(cd "$REPO" && bash "$H" list --max-age 3600 | grep -c 'U.md')" "1"
check "list --max-age: without it the old one is listed" "$(cd "$REPO" && bash "$H" list | grep -c 'Y.md')" "1"
check "list --max-age: a value that is no number is a usage error" "$(cd "$REPO" && bash "$H" list --max-age x >/dev/null 2>&1; echo $?)" "2"

# claim_cr_toplevel: Git for Windows can end its output with a carriage return
REAL_GIT=$(command -v git)
mkdir -p "$TMP/crbin"
printf '#!/usr/bin/env bash\ncase " $* " in *" --show-toplevel "*) "%s" "$@" | sed "s/\\$/\\r/" ;; *) exec "%s" "$@" ;; esac\n' "$REAL_GIT" "$REAL_GIT" > "$TMP/crbin/git"
chmod +x "$TMP/crbin/git"
handoff_md "$HD/CR.md" plan
out=$(cd "$REPO" && PATH="$TMP/crbin:$PATH" CLAUDE_CODE_SESSION_ID=$S2 bash "$H" claim "$HD/CR.md"); rc=$?
check "claim_cr_toplevel: the claim lands in the primary's claims" "$rc:$(sed -n 1p "$CLAIMS/CR" 2>/dev/null)" "0:session=$S2"

# question: the handoff's open questions, added above its Next session block
QLINE='Ask each of these with a dialog before any other work, and delete it once answered.'
handoff_full() { # handoff_full <file>: handoff_md's marker under a notes section and a Next session block
  handoff_md "$1" plan
  MARKER=$(sed -n 2p "$1")
  printf '# Handoff\n\n## State\n- Stopped for: budget\n\n## Next session\n\n**Next:** Resume at Task 2.\n\n```\nResume the plan.\n```\n%s\n' "$MARKER" > "$1"
}
handoff_full "$HD/Q.md"
sed -n '/^## Next session$/,$p' "$HD/Q.md" > "$TMP/Q.tail"
out=$(as "$S2" question "$HD/Q.md" "Should Claude keep the flag?" 2>&1); rc=$?
check "question creates the section above Next session: exit 0, the count" "$rc:$out" "0:question added (1 open)"
check "question creates the section above Next session: the section's lines" "$(sed -n '/^## Open questions$/,/^## Next session$/p' "$HD/Q.md")" \
  "$(printf '## Open questions\n%s\n\n- Should Claude keep the flag?\n\n## Next session' "$QLINE")"
check "question creates the section above Next session: the notes above are kept" "$(sed -n 1,6p "$HD/Q.md")" "$(printf '# Handoff\n\n## State\n- Stopped for: budget\n\n## Open questions')"
out=$(as "$S2" question "$HD/Q.md" "Does the pill keep its fill?" 2>&1); rc=$?
check "question creates the section above Next session: a second call counts two" "$rc:$out" "0:question added (2 open)"
check "question creates the section above Next session: the second bullet is below the first" "$(sed -n '/^## Open questions$/,/^## Next session$/p' "$HD/Q.md")" \
  "$(printf '## Open questions\n%s\n\n- Should Claude keep the flag?\n- Does the pill keep its fill?\n\n## Next session' "$QLINE")"
check "question creates the section above Next session: the block and its marker are byte-identical" \
  "$(sed -n '/^## Next session$/,$p' "$HD/Q.md" | cmp -s - "$TMP/Q.tail" && echo same)" "same"
check "question creates the section above Next session: no temporary file is left" "$(ls "$HD" | grep -c '^Q\.md\.')" "0"
# One line per question, whatever the text holds.
handoff_full "$HD/F.md"
as "$S2" question "$HD/F.md" "$(printf 'Keep\n  the\tflag \\n & $HOME?')" > /dev/null 2>&1
check "question: the text is flattened to one line and taken as written" "$(grep -cxF -- '- Keep the flag \n & $HOME?' "$HD/F.md")" "1"
# A section whose bullets were all answered and deleted takes the next one.
printf '# Handoff\n\n## Open questions\n%s\n\n## Next session\n\n**Next:** x\n' "$QLINE" > "$HD/E.md"
out=$(as "$S2" question "$HD/E.md" "Which base?" 2>&1); rc=$?
check "question: an emptied section takes the bullet" "$rc:$out:$(sed -n '3,$p' "$HD/E.md")" \
  "0:question added (1 open):$(printf '## Open questions\n%s\n\n- Which base?\n\n## Next session\n\n**Next:** x' "$QLINE")"
# Notes with no Next session block yet: the section goes to the end.
handoff_md "$HD/B.md" plan
out=$(as "$S2" question "$HD/B.md" "Which base?" 2>&1); rc=$?
check "question: with no Next session block the section is appended" "$rc:$out:$(sed -n '3,$p' "$HD/B.md")" \
  "0:question added (1 open):$(printf '\n## Open questions\n%s\n\n- Which base?' "$QLINE")"

# claim reports the open questions
want_q='open questions: 2 — ask each with a dialog before any other work'
beat "$S2"
out=$(as "$S2" claim "$HD/Q.md"); rc=$?
check "claim reports the open questions: after claimed" "$rc:$out" "0:$(printf 'claimed Q\n%s' "$want_q")"
out=$(as "$S3" claim "$HD/Q.md" 2>/dev/null); rc=$?
check "claim reports the open questions: a live holder gets the held line alone" "$rc:${out%% (*}:$(printf '%s\n' "$out" | wc -l | tr -d ' ')" "3:held by S2000000:1"
beat "$S2" $(( AR_BEAT_SECONDS + 60 ))
out=$(as "$S3" claim "$HD/Q.md"); rc=$?
check "claim reports the open questions: after a takeover" "$rc:$out" "0:$(printf 'took over the claim of S2000000 (gone: beat 4m old)\n%s' "$want_q")"
beat "$S2"
handoff_full "$HD/Q0.md"
out=$(as "$S2" claim "$HD/Q0.md"); rc=$?
check "claim reports the open questions: none, the output is unchanged" "$rc:$out" "0:claimed Q0"

# A Codex plan can start without a ledger. Resolve the notes before Setup.
N="$HERE/../../plugins/dagents/scripts/next-step"
native_next() { local sid=$1; shift; (cd "$REPO" && CODEX_THREAD_ID=$sid bash "$N" "$@"); }
mkdir -p "$REPO/docs/plans"
printf '# P\n\nHost: codex\n\n**Execution:** inline — codex gpt-6.2-sol / high — plan\n\n### Task 1: Start\n' > "$REPO/docs/plans/native.md"
out=$(native_next first docs/plans/native.md); rc=$?
check "native first prompt: asks to read open questions before Setup" "$(case "$out" in *'Open questions'*Setup*) echo yes ;; *) echo no ;; esac)" yes
file="$HD/native.md"
as '' question "$file" "Which build target?" >/dev/null
out=$(native_next first --print --handoff "$file"); rc=$?
check "recomputing a handoff surfaces its pending question before plan routing" "$rc:$(grep -c '^\*\*Next:\*\*.*open question' <<<"$out")" "0:1"
out=$(as '' claim "$file"); rc=$?
check "no identity: reports the question" "$rc:$(grep -c 'open questions: 1' <<<"$out")" "6:1"
out=$(CODEX_THREAD_ID=first as '' claim "$file"); rc=$?
check "native claim: owner and open questions" "$rc:$(head -n 1 "$CLAIMS/native" 2>/dev/null):$(grep -c 'open questions: 1' <<<"$out")" "0:session=codex-first:1"
out=$(cd "$REPO" && CODEX_THREAD_ID=first bash "$HERE/../../plugins/dagents/scripts/repo-audit")
check "startup audit identifies the native thread's handoff and pending decision" "$(grep -c "native.md.*(this session's)" <<<"$out"):$(grep -A3 "native.md.*(this session's)" <<<"$out" | grep -c '^[-] \*\*Next:\*\*.*open question')" "1:1"
CODEX_THREAD_ID=second as '' claim "$file" >/dev/null 2>&1
check "a second native thread cannot claim" "$?" "3"
native_next second docs/plans/native.md >/dev/null 2>&1
check "a second native thread cannot replace the handoff" "$?" "7"
CODEX_THREAD_ID=second as '' release "$file" >/dev/null 2>&1
check "a second native thread cannot release the claim" "$?" "3"
printf '## State\r\nBuild ready.\r\n\r\n## Open questions\r\n- Which archive?\r\n\r\n## Next session\r\nStale instructions.\r\n' > "$TMP/new.md"
native_next first --notes "$TMP/new.md" docs/plans/native.md >/dev/null
check "replacement retains both open questions in one section" "$(sed -n '/^## Open questions$/,/^## /p' "$file" | grep -c '^- Which '):$(grep -c '^## Open questions$' "$file")" "2:1"
check "CRLF notes keep only the computed next-session block" "$(grep -c 'Stale instructions' "$file"):$(grep -c '^## Next session' "$file")" "0:1"
out=$(CODEX_THREAD_ID=third as '' claim "$WT/.dagents/handoff/native.md" 2>&1); rc=$?
check "a stale launch path refuses resume and identifies the live copy" "$rc:$(grep -cF "$file" <<<"$out")" "4:1"
check "native next-step releases its own claim" "$([ -f "$CLAIMS/native" ] && echo held || echo free)" free
CODEX_SESSION_ID=second as '' claim "$file" >/dev/null
CODEX_SESSION_ID=second as '' release "$file" >/dev/null
check "the owner can release using Codex session identity" "$?:$([ -f "$CLAIMS/native" ] && echo held || echo free)" "0:free"

# question refuses bad input
out=$(as "$S2" question "$HD/none.md" "Which base?" 2>/dev/null); rc=$?
check "question refuses bad input: a missing file exits 2" "$rc:$out" "2:"
check "question refuses bad input: a missing file is not made" "$([ -e "$HD/none.md" ] && echo there || echo none)" "none"
cp "$HD/Q0.md" "$TMP/Q0.before"
out=$(as "$S2" question "$HD/Q0.md" "" 2>/dev/null); rc=$?
check "question refuses bad input: an empty question exits 2" "$rc:$out" "2:"
out=$(as "$S2" question "$HD/Q0.md" "$(printf ' \n\t ')" 2>/dev/null); rc=$?
check "question refuses bad input: a blank question exits 2" "$rc:$out" "2:"
out=$(as "$S2" question "$HD/Q0.md" 2>/dev/null); rc=$?
check "question refuses bad input: no question is a usage error" "$rc:$out" "2:"
check "question refuses bad input: the handoff is byte-identical" "$(cmp -s "$HD/Q0.md" "$TMP/Q0.before" && echo same)" "same"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
