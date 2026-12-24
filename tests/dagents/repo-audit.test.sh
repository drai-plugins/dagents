#!/usr/bin/env bash
# repo-audit replaces a resuming session's orientation calls with one read-only
# snapshot: branch, worktrees, dirty files, plans in flight, handoff staleness,
# the CLAUDE.md compaction section, the budget line and recent commits.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT="$HERE/../../plugins/dagents/scripts/repo-audit"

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
export GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid \
  GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid
unset DAGENTS_BUDGET DAGENTS_JQ DR_SUPERPOWERS_BUDGET DR_SUPERPOWERS_JQ CLAUDE_CONFIG_DIR CODEX_HOME CLAUDE_CODE_SESSION_ID AR_SESSION CLAUDE_PROJECT_DIR

REPO="$TMP/repo"
git init -q -b main "$REPO"
mkdir -p "$REPO/docs"
printf '# Plan\n\n### Task 1: One\n\n### Task 2: Two\n\n### Task 3: Three\n' > "$REPO/docs/plan.md"
printf '# Project\n\nNo compaction notes.\n' > "$REPO/CLAUDE.md"
printf '.dagents/\n' > "$REPO/.gitignore"
git -C "$REPO" add -A && git -C "$REPO" commit -qm init
ROOT="$(git -C "$REPO" rev-parse --show-toplevel)"

WT="$TMP/wt"
git -C "$REPO" worktree add -q -b feat "$WT"
WT_ROOT="$(git -C "$WT" rev-parse --show-toplevel)"
WS="$WT/.dagents/sdd/plan"
mkdir -p "$WS"
printf '# SDD ledger — plan: docs/plan.md\nTask 1: complete (commits a..b, review clean)\nTask 2: fix round 1/5 (1 addressed, 1 open — x)\n' > "$WS/progress.md"
printf '# Handoff notes\n' > "$WS/handoff.md"

mkdir -p "$REPO/.dagents/handoff"
printf '# Handoff\n\n## Next session\n\n**Status:** Plan `docs/plan.md`: 1 of 3 tasks complete.\n**Next:** Resume at Task 2 (Two).\n' \
  > "$REPO/.dagents/handoff/plan.md"
touch -d '1 hour ago' "$REPO/.dagents/handoff/plan.md"
printf 'later\n' > "$REPO/later.txt"
git -C "$REPO" add -A && git -C "$REPO" commit -qm second

run() { out=$(cd "$1" && bash "$SCRIPT" "${@:2}" 2>"$TMP/stderr"); status=$?; }

# --- primary checkout ---
run "$REPO"
check "primary: exit 0" "$status" "0"
has "primary: heading" "$out" "# Repo audit"
has "primary: root" "$out" "- Root: \`$ROOT\`"
has "primary: branch" "$out" "- Branch: \`main\` at "
has "primary: budget line" "$out" "- budget: unknown — unknown — no transcript found"
has "primary: worktree listed with branch" "$out" "[feat]"
has "primary: clean tree" "$out" "## Dirty files (0)"
has "primary: plan in flight" "$out" "- \`docs/plan.md\` in \`$WT_ROOT\`: 1 of 3 tasks complete; handoff.md: yes"
has "primary: last ledger line" "$out" "  - last ledger line: Task 2: fix round 1/5 (1 addressed, 1 open — x)"
has "primary: handoff status" "$out" "- **Status:** Plan \`docs/plan.md\`: 1 of 3 tasks complete."
check "primary: no session id, so no handoff carries the commit count" "$(grep -c "Commits on this checkout's HEAD" <<<"$out")" "0"
has "primary: no compact section" "$out" "- CLAUDE.md has no Compact Instructions section"
has "primary: recent commits" "$out" " second"

# --- dirty tree and a Compact Instructions section ---
printf '# Project\n\n# Compact instructions\n\nKeep paths.\n' > "$REPO/CLAUDE.md"
run "$REPO"
has "dirty: counted" "$out" "## Dirty files (1)"
has "compact section: found" "$out" "- CLAUDE.md has a Compact Instructions section"
awk 'BEGIN { for (i = 0; i < 3000; i++) print "a long project note that pushes CLAUDE.md past the pipe buffer" }' >> "$REPO/CLAUDE.md"
run "$REPO"
has "compact section: found early in a CLAUDE.md past 64 KiB" "$out" "- CLAUDE.md has a Compact Instructions section"

# --- from the worktree ---
run "$WT"
has "worktree: primary named" "$out" "- Primary checkout: \`$ROOT\`"
has "worktree: branch" "$out" "- Branch: \`feat\` at "

# --- errors ---
mkdir -p "$TMP/notrepo"
run "$TMP/notrepo"
check "outside a repository: exit 2" "$status" "2"
run "$REPO" extra
check "usage: exit 2" "$status" "2"

git -C "$REPO" worktree remove --force "$WT" >/dev/null 2>&1

# --- item registers ---
OUT=$(cd "$REPO" && bash "$SCRIPT" 2>&1)
has "audit: the section exists" "$OUT" "## Item registers"
# Scoped to the section: "- none" is already printed by Plans in flight and
# Handoff, so an unscoped assertion would pass against a stub.
SECTION=$(sed -n '/## Item registers/,/^$/p' <<<"$OUT")
has "audit: no registers says so" "$SECTION" "- none"

mkdir -p "$REPO/docs/dagents/registers"
cat > "$REPO/docs/dagents/registers/r.md" <<'REG'
# R — item register

**Source:** owner list
**Covers:** -

| # | Item | Assigned | Acceptance | State | Note |
|---|---|---|---|---|---|
| 1 | Done thing | - | - | done | - |
| 2 | Open thing | - | - | planned | - |
| 3 | Owner check | - | live check | verify | owner live check owed |
REG
OUT=$(cd "$REPO" && bash "$SCRIPT" 2>&1)
has "audit: counts open rows" "$OUT" "2 open"
has "audit: counts rows awaiting the owner" "$OUT" "1 awaiting your check"
has "audit: counts the whole register" "$OUT" "of 3 rows"
has "audit: names the register" "$OUT" "docs/dagents/registers/r.md"

# --- roadmap ---
OUT=$(cd "$REPO" && bash "$SCRIPT" 2>&1)
SECTION=$(sed -n '/## Roadmap/,/^$/p' <<<"$OUT")
has "audit: the roadmap section exists" "$OUT" "## Roadmap"
has "audit: no roadmap says so" "$SECTION" "- none"
mkdir -p "$REPO/docs/dagents/specs" "$REPO/docs/dagents/registers"
: > "$REPO/docs/dagents/specs/shop-design.md"
printf '# M1 — item register\n\n**Source:** roadmap\n**Covers:** docs/superpowers/specs/shop-design.md\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n| 1 | Search | - | - | open | - |\n' \
  > "$REPO/docs/dagents/registers/m1.md"
printf '# Shop — roadmap\n\n**Product:** a shop\n**Spec:** docs/superpowers/specs/shop-design.md\n\n| M | Name | Exit criteria | Register | State | Note |\n|---|---|---|---|---|---|\n| M1 | MVP | every epic resolved | docs/superpowers/registers/m1.md | open | - |\n' \
  > "$REPO/docs/dagents/roadmap.md"
OUT=$(cd "$REPO" && bash "$SCRIPT" 2>&1)
SECTION=$(sed -n '/## Roadmap/,/^$/p' <<<"$OUT")
has "audit: lists the milestone" "$SECTION" "- M1 MVP — open — 0 of 1 epics resolved; open: #1 Search (open)"
has "audit: names the current milestone" "$SECTION" "- Current: M1 MVP"

# --- a plan with lettered headings has an unknown task count, not zero ---
printf '# Plan\n\n### Task A1: One\n' > "$REPO/docs/lettered.md"
mkdir -p "$REPO/.dagents/sdd/lettered"
printf '# SDD ledger — plan: docs/lettered.md\n' > "$REPO/.dagents/sdd/lettered/progress.md"
out=$(cd "$REPO" && bash "$SCRIPT")
has "lettered: the task total is unknown" "$out" "- \`docs/lettered.md\` in \`$ROOT\`: 0 of ? tasks complete"
rm -rf "$REPO/docs/lettered.md" "$REPO/.dagents/sdd/lettered"

# --- feature workspaces: the framework fixture ---
# A primary whose roadmap's M1 register is media-m1.md (row: the aot spec,
# covered by aot.md), the data epic register with data-gates.md covering its
# spec, a data workspace DW with a lane DL, and one ledger in each checkout.
. "$HERE/fixtures/workspace.sh"
lacks() { # lacks <name> <haystack> <needle>
  if ! grep -qF -- "$3" <<<"$2"; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       unexpected: [%s]\n       in: [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}
section() { sed -n "/^## $1\$/,/^\$/p" <<<"$2"; }
areg() { # areg FILE COVERS ROW
  printf '# %s — item register\n\n**Source:** roadmap\n**Covers:** %s\n\n| # | Item | Assigned | Acceptance | State | Note |\n|---|---|---|---|---|---|\n%s\n' \
    "$(basename "$1" .md)" "$2" "$3" > "$1"
}
AF="$TMP/afw"
git init -q -b main "$AF"
AD="$AF/docs/dagents"
mkdir -p "$AD/registers" "$AD/specs" "$AD/plans"
printf '.dagents/\n' > "$AF/.gitignore"
printf '# AOT\n' > "$AD/specs/aot-matrix-design.md"
printf '# Gates\n' > "$AD/specs/data-gates-design.md"
printf '%s\n' '# Roadmap' '' '| M | Name | Exit criteria | Register | State | Note |' '|---|---|---|---|---|---|' \
  '| M1 | Media | every epic resolved | docs/dagents/registers/media-m1.md | open | - |' > "$AD/roadmap.md"
areg "$AD/registers/media-m1.md" - '| 1 | aot matrix | docs/dagents/specs/aot-matrix-design.md | - | open | - |'
areg "$AD/registers/aot.md" docs/dagents/specs/aot-matrix-design.md '| 1 | a matrix row | - | - | open | - |'
areg "$AD/registers/2026-11-28-data-programme.md" - '| 1 | data gates | docs/dagents/specs/data-gates-design.md | - | open | - |'
areg "$AD/registers/data-gates.md" docs/dagents/specs/data-gates-design.md '| 1 | a gate | - | - | open | - |'
git -C "$AF" add -A && git -C "$AF" commit -q -m init
git -C "$AF" worktree add -q ../afw-data -b feat/data
DW=$(ws_native "$(git -C "$TMP/afw-data" rev-parse --show-toplevel)")
ws_hand "$DW" docs/dagents/registers/2026-11-28-data-programme.md
DL=$(ws_lane_hand "$DW" docs/dagents/plans/2026-11-29-imports.md)
ws_ledger "$AF" docs/dagents/plans/2026-11-29-aot.md
ws_ledger "$DW" docs/dagents/plans/2026-11-29-gates.md
ws_ledger "$DL" docs/dagents/plans/2026-11-29-imports.md

out=$(cd "$DW" && bash "$SCRIPT" 2>/dev/null)
regs=$(section "Item registers" "$out") plans=$(section "Plans in flight" "$out") wss=$(section Workspaces "$out")
has "in a workspace only its programme and lanes — the epic register" "$regs" "docs/dagents/registers/2026-11-28-data-programme.md"
has "in a workspace only its programme and lanes — its covering register" "$regs" "docs/dagents/registers/data-gates.md"
lacks "in a workspace only its programme and lanes — no milestone register" "$regs" "media-m1.md"
check "in a workspace only its programme and lanes — ledgers" \
  "$(grep -c '2026-11-29-gates.md\|2026-11-29-imports.md' <<<"$plans"):$(grep -c '2026-11-29-aot.md' <<<"$plans")" "2:0"
check "in a workspace only its programme and lanes — workspaces" \
  "$(grep -c "^- workspace $DW — programme docs/dagents/registers/2026-11-28-data-programme.md — branch feat/data — " <<<"$wss"):$(grep -c "^  - lane $DL — plan docs/dagents/plans/2026-11-29-imports.md — " <<<"$wss")" "1:1"
check "in a workspace only its programme and lanes — the log is untouched" \
  "$([ -e "$DW/.dagents/workspace.log" ] && echo logged || echo none)" "none"

out=$(cd "$AF" && bash "$SCRIPT" 2>/dev/null)
regs=$(section "Item registers" "$out") wss=$(section Workspaces "$out")
check "in the primary each workspace is listed and its rows left out — workspaces" \
  "$(grep -c '^- workspace ' <<<"$wss"):$(grep -c "^- workspace $DW — " <<<"$wss")" "1:1"
check "in the primary each workspace is listed and its rows left out — registers" \
  "$(grep -c 'data-programme.md\|data-gates.md' <<<"$regs"):$(grep -c 'media-m1.md' <<<"$regs")" "0:1"
check "project-status names the same rule" \
  "$(grep -cxF 'In a feature workspace, report only its programme and its lanes (`scripts/workspace list`); in the primary, list each workspace and leave its rows out of the counts.' \
    "$HERE/../../plugins/dagents/skills/project-status/SKILL.md")" "1"
git -C "$AF" worktree remove --force "$DL" && git -C "$AF" worktree remove --force "$DW"
out=$(cd "$AF" && bash "$SCRIPT" 2>/dev/null)
check "in the primary each workspace is listed and its rows left out — none" "$(section Workspaces "$out" | sed -n 2p)" "- none"

# --- an older directory is named with the skill that moves it ---
check "4.0 layout: no migration line" "$(grep -c 'older layout' <<<"$out")" "0"
W2="$TMP/wt2"
git -C "$REPO" worktree add -q --detach "$W2"
W2_ROOT="$(git -C "$W2" rev-parse --show-toplevel)"
mkdir -p "$REPO/.superpowers" "$W2/docs/superpowers" "$W2/.dagents/handoff"
printf '# Handoff\n<!-- next-step: kind=plan session=- done=0 closed=0 subject=docs/dagents/plans/old.md at=1 -->\n' > "$W2/.dagents/handoff/latest.md"
out=$(cd "$W2" && bash "$SCRIPT" 2>&1)
has "older layout notice: a remaining latest.md is named with its subject and the migrate skill" "$out" \
  "- dagents: $W2_ROOT/.dagents/handoff/latest.md is a handoff in an older layout (subject docs/dagents/plans/old.md); run the dagents:migrate skill (/dagents:migrate)"
has "older layout: the worktree's and the primary's directories, with the migrate command" "$out" \
  "- dagents: this repository still uses an older layout ($ROOT/.superpowers, $W2_ROOT/docs/superpowers); run the dagents:migrate skill (/dagents:migrate)"
git -C "$REPO" worktree remove --force "$W2" >/dev/null 2>&1
rm -rf "$REPO/.superpowers"

# --- the Handoff section recomputes the stored block ---
H="$TMP/handoff"
git init -q -b main "$H"
H_ROOT="$(git -C "$H" rev-parse --show-toplevel)"
mkdir -p "$H/docs/dagents/plans" "$H/.dagents/sdd/2026-11-01-p" "$H/.dagents/handoff"
printf '.dagents/\n' > "$H/.gitignore"
printf '# P\n\n**Spec:** docs/dagents/specs/p.md\n**Execution:** inline — `claude --model sonnet --effort high` — x\n\n### Task 1: One\n\n### Task 2: Two\n\n### Task 3: Three\n' \
  > "$H/docs/dagents/plans/2026-11-01-p.md"
git -C "$H" add -A && git -C "$H" commit -qm init
printf '# SDD ledger — plan: docs/dagents/plans/2026-11-01-p.md\nTask 1: complete (x)\nTask 2: complete (x)\n' > "$H/.dagents/sdd/2026-11-01-p/progress.md"
hstored() { # hstored <marker> — a handoff by hand, its Next line stale
  printf '# Handoff\n\n## Next session\n\n**Status:** Plan stored status.\n**Next:** Resume at Task 2 (Two).\n%s\n' "$1" > "$H/.dagents/handoff/2026-11-01-p.md"
}
handoff_section() { (cd "$H" && bash "$SCRIPT" 2>/dev/null) | sed -n '/^## Handoff/,/^$/p'; }
hstored "<!-- next-step: kind=plan done=0 closed=0 subject=docs/dagents/plans/2026-11-01-p.md at=1 -->"
SECTION=$(handoff_section)
has "handoff: the lines are recomputed" "$SECTION" "- recomputed from the repository"
has "handoff: the recomputed Next line" "$SECTION" "- **Next:** Resume at Task 3"
# An adhoc block is never superseded; a finished plan's is.
printf '# Completed plans\n\n- 2026-11-01 — `docs/dagents/plans/2026-11-01-p.md` — merged\n' > "$H/docs/dagents/plans/completed.md"
hstored "<!-- next-step: kind=plan done=0 closed=0 subject=docs/dagents/plans/2026-11-01-p.md at=1 -->"
has "handoff: a finished plan's block is removed" "$(handoff_section)" "- removed finished handoff $H_ROOT/.dagents/handoff/2026-11-01-p.md — the plan is finished: docs/dagents/plans/2026-11-01-p.md"
hstored "<!-- next-step: kind=plan done=1 closed=0 subject=docs/dagents/plans/missing.md at=1 -->"
SECTION=$(handoff_section)
has "handoff: a failed recompute is named" "$SECTION" "- stored, not recomputed: next-step: no such file"
has "handoff: a failed recompute prints the stored Status" "$SECTION" "- **Status:** Plan stored status."
has "handoff: a failed recompute prints the stored Next" "$SECTION" "- **Next:** Resume at Task 2 (Two)."
# A marker next-step cannot read is no finished handoff: it is kept and listed.
hstored "<!-- next-step: kind=plan done=1x closed=0 subject=docs/dagents/plans/2026-11-01-p.md at=1 -->"
has "handoff: a malformed marker is listed as stored" "$(handoff_section)" "- stored, not recomputed: next-step: malformed marker counts"
hstored "<!-- next-step: kind=complete base=gone done=0 closed=0 subject=docs/dagents/plans/2026-11-01-p.md at=1 -->"
SECTION=$(handoff_section)
has "handoff: a block with no checkout on its base is labelled stored" "$SECTION" "- stored, not recomputed: no checkout is on gone"
check "handoff: and not labelled recomputed" "$(grep -c 'recomputed from the repository' <<<"$SECTION")" "0"
has "handoff: it prints the stored Next" "$SECTION" "- **Next:** Resume at Task 2 (Two)."
hstored "<!-- next-step: kind=plan done=1x closed=0 subject=docs/dagents/plans/2026-11-01-p.md at=1 -->"
check "handoff: a malformed marker's handoff is kept" "$([ -f "$H/.dagents/handoff/2026-11-01-p.md" ] && echo kept || echo removed)" "kept"

# --- every checkout's handoff ---
A10="$TMP/a10"; git -C "$REPO" worktree add -q -b a10 "$A10"
A10_ROOT=$(git -C "$A10" rev-parse --show-toplevel)
mkdir -p "$A10/.dagents/handoff"
printf '# Handoff\n\n## Next session\n\n**Status:** a10 status\n**Next:** a10 next\n<!-- next-step: kind=adhoc done=0 closed=0 subject=- at=%s -->\n' "$(( $(date +%s) - 7200 ))" > "$A10/.dagents/handoff/adhoc-0a100000.md"
touch -d '2 hours ago' "$A10/.dagents/handoff/adhoc-0a100000.md"
NOH="$TMP/noh"; git -C "$REPO" worktree add -q -b noh "$NOH"
NOH_ROOT=$(git -C "$NOH" rev-parse --show-toplevel)
git -C "$REPO" worktree add -q -b gone "$TMP/gone"
GONE_ROOT=$(git -C "$TMP/gone" rev-parse --show-toplevel); rm -rf "$TMP/gone"
run "$REPO"
HSEC=$(sed -n '/^## Handoff/,/^## /p' <<<"$out")
has "the own handoff first" "$(sed -n 2p <<<"$HSEC")" "- \`$ROOT/.dagents/handoff/plan.md\`"
has "the worktree's handoff listed with its key, kind, age and claim" "$HSEC" "- \`$A10_ROOT/.dagents/handoff/adhoc-0a100000.md\` — key adhoc-0a100000, kind adhoc, 2h old, unclaimed"
has "marked stored" "$HSEC" "- stored (kind adhoc is not recomputed)"
has "its stored status" "$HSEC" "- **Status:** a10 status"
check "a checkout with no handoff gets no entry" "$(grep -cF -- "$NOH_ROOT" <<<"$HSEC")" "0"
has "a missing worktree is skipped" "$HSEC" "- skipped \`$GONE_ROOT\`: prunable or missing"
. "$HERE/fixtures/git-without-z.sh"
git_without_z "$TMP/noz"
PATH="$TMP/noz:$PATH" run "$REPO"
has "worktree list: a git without -z still lists the worktrees" "$(sed -n '/^## Worktrees/,/^## /p' <<<"$out")" "[a10]"
has "worktree list: a git without -z still skips a missing worktree" "$(sed -n '/^## Handoff/,/^## /p' <<<"$out")" "- skipped \`$GONE_ROOT\`: prunable or missing"
git -C "$REPO" worktree remove --force "$A10"; git -C "$REPO" worktree remove --force "$NOH"; git -C "$REPO" worktree prune

# --- keyed handoffs: listing, claims and cleanup ---
OWN=11111111-1111-4111-8111-111111111111
LIVE=22222222-2222-4222-8222-222222222222
GONE=33333333-3333-4333-8333-333333333333
beat() { # beat <session> — the heartbeat a live cockpit writes
  local f
  f="$HOME/.claude/dagents/sessions/cockpit/$(printf '%s' "$1" | tr -c 'A-Za-z0-9' '-')"
  mkdir -p "${f%/*}"; date +%s > "$f"
}
beat "$LIVE"; beat "$OWN"
kh() { # kh <file> <kind> <session> <subject> <status> <next> — a keyed handoff as next-step writes it
  mkdir -p "${1%/*}"
  printf '# Handoff\n\n## Next session\n\n**Status:** %s\n**Next:** %s\n<!-- next-step: kind=%s key=%s session=%s done=1 closed=0 subject=%s at=%s -->\n' \
    "$5" "$6" "$2" "$(basename "$1" .md)" "$3" "$4" "$(date +%s)" > "$1"
}
kclaim() { # kclaim <checkout> <key> <session> — the claim file scripts/handoff claim writes
  mkdir -p "$1/.dagents/handoff/claims"
  printf 'session=%s\nat=%s\n' "$3" "$(date +%s)" > "$1/.dagents/handoff/claims/$2"
}
krepo() { # krepo <dir> — a repository whose plans q (Task 1 of 3 done) and others are committed
  git init -q -b main "$1"
  mkdir -p "$1/docs/dagents/plans" "$1/docs/dagents/specs"
  printf '.dagents/\n' > "$1/.gitignore"
  local p
  for p in 2026-11-01-q 2026-11-02-fin 2026-11-03-done 2026-11-04-named 2026-11-05-prog; do
    printf '# %s\n\n**Execution:** inline — `claude --model sonnet --effort high` — x\n\n### Task 1: One\n\n### Task 2: Two\n\n### Task 3: Three\n' "$p" > "$1/docs/dagents/plans/$p.md"
  done
  sed -i 's|^\*\*Execution:|**Spec:** docs/dagents/specs/named-design.md\n**Execution:|' "$1/docs/dagents/plans/2026-11-04-named.md"
  sed -i 's|^\*\*Execution:|**Program:** docs/dagents/specs/prog-design.md\n**Execution:|' "$1/docs/dagents/plans/2026-11-05-prog.md"
  git -C "$1" add -A && git -C "$1" commit -qm init
}
audit() { # audit <dir> [session] — repo-audit's Handoff and Stale handoffs sections
  out=$(cd "$1" && CLAUDE_CODE_SESSION_ID=${2:-} bash "$SCRIPT" 2>"$TMP/stderr"); status=$?
  HSEC=$(sed -n '/^## Handoff/,/^## Compaction/p' <<<"$out")
  STALE=$(sed -n '/^## Stale handoffs/,/^$/p' <<<"$out")
}

# lists_every_handoff_with_claims
K="$TMP/k"; krepo "$K"; K=$(git -C "$K" rev-parse --show-toplevel)
git -C "$K" worktree add -q -b kw "$TMP/kw"; KW=$(git -C "$TMP/kw" rev-parse --show-toplevel)
mkdir -p "$KW/.dagents/sdd/2026-11-01-q"
printf '# SDD ledger — plan: docs/dagents/plans/2026-11-01-q.md\nTask 1: complete (x)\n' > "$KW/.dagents/sdd/2026-11-01-q/progress.md"
kh "$KW/.dagents/handoff/2026-11-01-q.md" plan - docs/dagents/plans/2026-11-01-q.md "Plan stored q status." "Stored q next."
touch -d '3 hours ago' "$KW/.dagents/handoff/2026-11-01-q.md"
kclaim "$K" 2026-11-01-q "$OWN"
kh "$K/.dagents/handoff/adhoc-aaaaaaaa.md" adhoc "$LIVE" - "Unplanned work: live." "Carry on live."
kclaim "$K" adhoc-aaaaaaaa "$LIVE"
kh "$K/.dagents/handoff/adhoc-bbbbbbbb.md" adhoc "$GONE" - "Unplanned work: gone." "Carry on gone."
kclaim "$K" adhoc-bbbbbbbb "$GONE"
kh "$KW/.dagents/handoff/adhoc-cccccccc.md" adhoc - - "Unplanned work: free." "Carry on free."
touch -d '5 hours ago' "$K/.dagents/handoff/adhoc-aaaaaaaa.md" "$K/.dagents/handoff/adhoc-bbbbbbbb.md" "$KW/.dagents/handoff/adhoc-cccccccc.md"
audit "$K" "$OWN"
check "keyed: exit 0" "$status" "0"
has "keyed: this session's claimed handoff first, in another checkout" "$(sed -n 2p <<<"$HSEC")" \
  "- \`$KW/.dagents/handoff/2026-11-01-q.md\` — key 2026-11-01-q, kind plan, 3h old, claimed 11111111 live (this session's)"
has "keyed: this session's handoff is recomputed" "$(sed -n 3p <<<"$HSEC")" "- recomputed from the repository"
has "keyed: the recomputed Next line" "$HSEC" "- **Next:** Resume at Task 2"
has "keyed: this session's handoff carries the commit count" "$HSEC" "- Commits on this checkout's HEAD since it was written: 1"
check "keyed: the stored Next line is not shown for it" "$(grep -c 'Stored q next' <<<"$HSEC")" "0"
has "keyed: a live claim" "$HSEC" "- \`$K/.dagents/handoff/adhoc-aaaaaaaa.md\` — key adhoc-aaaaaaaa, kind adhoc, 5h old, claimed 22222222 live"
has "keyed: a gone claim" "$HSEC" "- \`$K/.dagents/handoff/adhoc-bbbbbbbb.md\` — key adhoc-bbbbbbbb, kind adhoc, 5h old, claimed 33333333 gone"
has "keyed: an unclaimed handoff in the worktree" "$HSEC" "- \`$KW/.dagents/handoff/adhoc-cccccccc.md\` — key adhoc-cccccccc, kind adhoc, 5h old, unclaimed"
has "keyed: another handoff's stored lines" "$HSEC" "- **Next:** Carry on live."
check "keyed: every handoff listed once" "$(grep -c '^- `.*/handoff/.*\.md` — key ' <<<"$HSEC")" "4"
check "keyed: no stale handoff" "$STALE" "## Stale handoffs
- none"
# The marker's session= names this session's handoff when it holds no claim.
rm -f "$K/.dagents/handoff/claims/2026-11-01-q"
kh "$K/.dagents/handoff/adhoc-dddddddd.md" adhoc "$OWN" - "Unplanned work: mine." "Carry on mine."
touch -d '2 hours ago' "$K/.dagents/handoff/adhoc-dddddddd.md"
audit "$K" "$OWN"
has "keyed: a handoff this session wrote is first" "$(sed -n 2p <<<"$HSEC")" \
  "- \`$K/.dagents/handoff/adhoc-dddddddd.md\` — key adhoc-dddddddd, kind adhoc, 2h old, unclaimed (this session's)"
audit "$K"
check "keyed: no session id, no handoff is this session's" "$(grep -c "(this session's)" <<<"$HSEC")" "0"
git -C "$K" worktree remove --force "$KW"

# cleans_finished_handoffs
C="$TMP/c"; krepo "$C"; C=$(git -C "$C" rev-parse --show-toplevel)
printf '# Completed plans\n\n- 2026-11-02 — `docs/dagents/plans/2026-11-02-fin.md` — merged\n' > "$C/docs/dagents/plans/completed.md"
CH="$C/.dagents/handoff"
kh "$CH/2026-11-02-fin.md" plan - docs/dagents/plans/2026-11-02-fin.md "s" "n"
kh "$CH/gone-design.md" draft - docs/dagents/specs/gone-design.md "s" "n"
: > "$C/docs/dagents/specs/named-design.md"
kh "$CH/named-design.md" draft - docs/dagents/specs/named-design.md "s" "n"
: > "$C/docs/dagents/specs/prog-design.md"
kh "$CH/prog-design.md" draft - docs/dagents/specs/prog-design.md "Draft prog." "Plan prog."
kh "$CH/2026-11-03-done.md" complete - docs/dagents/plans/2026-11-03-done.md "s" "n"
kh "$CH/fin-live.md" plan - docs/dagents/plans/2026-11-02-fin.md "Plan fin live." "Fin live next."
kclaim "$C" fin-live "$LIVE"
touch -d '1 hour ago' "$CH/fin-live.md"
kh "$CH/fin-gone.md" plan - docs/dagents/plans/2026-11-02-fin.md "s" "n"
kclaim "$C" fin-gone "$GONE"
kh "$CH/fin-own.md" plan - docs/dagents/plans/2026-11-02-fin.md "s" "n"
kclaim "$C" fin-own "$OWN"
kh "$CH/adhoc-eeeeeeee.md" adhoc - - "Unplanned work: old." "Old next."
touch -d '20 days ago' "$CH/adhoc-eeeeeeee.md"
cp "$CH/adhoc-eeeeeeee.md" "$TMP/adhoc-before"
audit "$C" "$OWN"
check "exit 0" "$status" "0"
for row in \
  "2026-11-02-fin:no:a plan in completed.md" \
  "gone-design:no:a deleted draft" \
  "named-design:no:a draft a plan's Spec line names" \
  "prog-design:yes:a draft named only by a Program line" \
  "2026-11-03-done:no:a complete handoff whose block is terminal" \
  "fin-live:yes:a finished plan a live other session claims" \
  "fin-gone:no:a finished plan a gone session claims" \
  "fin-own:no:a finished plan this session claims" \
  "adhoc-eeeeeeee:yes:an adhoc handoff 20 days old"; do
  key=${row%%:*} rest=${row#*:}; want=${rest%%:*} what=${rest#*:}
  check "$what — kept: $want" "$([ -e "$CH/$key.md" ] && echo yes || echo no)" "$want"
  if [ "$want" = no ]; then
    has "$what — the removal line" "$HSEC" "- removed finished handoff $CH/$key.md"
  else
    has "$what — listed" "$HSEC" "- \`$CH/$key.md\` — key $key, "
  fi
done
has "a live claim is listed with its state" "$HSEC" "- \`$CH/fin-live.md\` — key fin-live, kind plan, 1h old, claimed 22222222 live"
has "a kept finished handoff says why" "$HSEC" "- finished, kept while a live session claims it: the plan is finished: docs/dagents/plans/2026-11-02-fin.md"
has "its stored Next line" "$HSEC" "- **Next:** Fin live next."
check "the adhoc handoff is byte-identical" "$(cmp -s "$TMP/adhoc-before" "$CH/adhoc-eeeeeeee.md" && echo same || echo changed)" "same"
check "stale handoffs, with age and path" "$STALE" "## Stale handoffs
- 20d \`$CH/adhoc-eeeeeeee.md\`"
check "a removed handoff's own or gone claim goes, a live one stays" "$(ls "$CH/claims" | sort | paste -sd' ' -)" "fin-live"
# A handoff whose recompute fails some other way is listed as stored, never deleted.
kh "$CH/broken.md" plan - docs/dagents/plans/missing.md "Broken status." "Broken next."
audit "$C"
check "a failed recompute keeps the handoff" "$([ -e "$CH/broken.md" ] && echo yes || echo no)" "yes"
has "a failed recompute is named" "$HSEC" "- stored, not recomputed: next-step: no such file"
has "and its stored lines shown" "$HSEC" "- **Next:** Broken next."

# unrelated_completion_keeps_draft_and_adhoc
U="$TMP/u"; krepo "$U"; U=$(git -C "$U" rev-parse --show-toplevel)
: > "$U/docs/dagents/specs/d-design.md"
kh "$U/.dagents/handoff/d-design.md" draft - docs/dagents/specs/d-design.md "Draft d." "Plan d."
kh "$U/.dagents/handoff/adhoc-ffffffff.md" adhoc - - "Unplanned work: u." "U next."
cp "$U/.dagents/handoff/d-design.md" "$TMP/d-before"; cp "$U/.dagents/handoff/adhoc-ffffffff.md" "$TMP/f-before"
git -C "$U" worktree add -q -b uw "$TMP/uw"; UW=$(git -C "$TMP/uw" rev-parse --show-toplevel)
printf '# Completed plans\n\n- 2026-11-01 — `docs/dagents/plans/2026-11-01-q.md` — merged\n' > "$UW/docs/dagents/plans/completed.md"
kh "$UW/.dagents/handoff/2026-11-01-q.md" plan - docs/dagents/plans/2026-11-01-q.md "s" "n"
audit "$UW"
check "the worktree's finished plan handoff is removed" "$([ -e "$UW/.dagents/handoff/2026-11-01-q.md" ] && echo yes || echo no)" "no"
check "the primary's draft handoff is untouched" "$(cmp -s "$TMP/d-before" "$U/.dagents/handoff/d-design.md" && echo same || echo changed)" "same"
check "the primary's adhoc handoff is untouched" "$(cmp -s "$TMP/f-before" "$U/.dagents/handoff/adhoc-ffffffff.md" && echo same || echo changed)" "same"
has "the draft is listed" "$HSEC" "- \`$U/.dagents/handoff/d-design.md\` — key d-design, kind draft"
audit "$U"
check "from the primary, too" "$(ls "$U/.dagents/handoff" | grep -vx claims | sort | paste -sd' ' -)" "adhoc-ffffffff.md d-design.md"
git -C "$U" worktree remove --force "$UW"

# A listing that fails is named, not read as "no handoffs"; a handoff
# rewritten between its recompute and its removal stays.
FX="$TMP/fx"; rm -rf "$FX"; mkdir -p "$FX"
cp -R "$(dirname "$SCRIPT")" "$FX/scripts"
[ ! -d "$(dirname "$SCRIPT")/../config" ] || cp -R "$(dirname "$SCRIPT")/../config" "$FX/config"
printf '#!/usr/bin/env bash\necho "handoff: boom" >&2\nexit 3\n' > "$FX/scripts/handoff"
out=$(cd "$C" && bash "$FX/scripts/repo-audit" 2>&1)
HSEC=$(sed -n '/^## Handoff/,/^## /p' <<<"$out")
has "fix: a failed listing is named" "$HSEC" "- handoff list failed (exit 3): handoff: boom"
check "fix: a failed listing never says none" "$(grep -c '^- none$' <<<"$HSEC")" "0"
cp "$(dirname "$SCRIPT")/handoff" "$FX/scripts/handoff"
RW="$TMP/rw"; krepo "$RW"; RW=$(git -C "$RW" rev-parse --show-toplevel)
kh "$RW/.dagents/handoff/rewritten.md" plan - docs/dagents/plans/2026-11-02-fin.md "s" "n"
printf '#!/usr/bin/env bash\ntouch -d 2000-01-01 "$3"\necho "next-step: the plan is finished: x" >&2\nexit 6\n' > "$FX/scripts/next-step"
out=$(cd "$RW" && bash "$FX/scripts/repo-audit" 2>&1)
check "fix: a handoff rewritten during the audit stays" "$([ -e "$RW/.dagents/handoff/rewritten.md" ] && echo yes || echo no)" "yes"
has "fix: and says so" "$out" "- finished, kept: it was rewritten during this audit (the plan is finished: x)"
# A rewrite in the same second as the audit's first read keeps its mtime.
kh "$RW/.dagents/handoff/rewritten.md" plan - docs/dagents/plans/2026-11-02-fin.md "s" "n"
printf '#!/usr/bin/env bash\nm=$(stat -c %%Y "$3" 2>/dev/null || stat -f %%m "$3")\necho rewritten >> "$3"\ntouch -d "@$m" "$3"\necho "next-step: the plan is finished: x" >&2\nexit 6\n' > "$FX/scripts/next-step"
out=$(cd "$RW" && bash "$FX/scripts/repo-audit" 2>&1)
check "fix: a rewrite that keeps the mtime stays" "$(grep -c '^rewritten$' "$RW/.dagents/handoff/rewritten.md" 2>/dev/null)" "1"
has "fix: and says it was rewritten" "$out" "- finished, kept: it was rewritten during this audit (the plan is finished: x)"
# A handoff deleted during the audit prints no shell error.
kh "$RW/.dagents/handoff/vanished.md" plan - docs/dagents/plans/2026-11-02-fin.md "s" "n"
printf '#!/usr/bin/env bash\nrm -f "$3"\necho "next-step: the plan is finished: x" >&2\nexit 6\n' > "$FX/scripts/next-step"
out=$(cd "$RW" && bash "$FX/scripts/repo-audit" 2>&1)
check "fix: a handoff deleted during the audit prints no error" "$(grep -c 'No such file' <<<"$out")" "0"

# --- a removal with no claims directory takes the claims lock ---
HC="$TMP/hc"
git init -q -b main "$HC"
mkdir -p "$HC/docs/dagents/plans" "$HC/.dagents/handoff"
printf '.dagents/\n' > "$HC/.gitignore"
printf '# P\n\n**Spec:** docs/dagents/specs/p.md\n**Execution:** inline — `claude --model sonnet --effort high` — x\n\n### Task 1: One\n' > "$HC/docs/dagents/plans/2026-11-01-p.md"
printf '# Completed plans\n\n- 2026-11-01 — `docs/dagents/plans/2026-11-01-p.md` — merged\n' > "$HC/docs/dagents/plans/completed.md"
git -C "$HC" add -A && git -C "$HC" commit -qm init
printf '# Handoff\n\n## Next session\n\n**Status:** x\n**Next:** y\n<!-- next-step: kind=plan done=0 closed=0 subject=docs/dagents/plans/2026-11-01-p.md at=1 -->\n' > "$HC/.dagents/handoff/2026-11-01-p.md"
if command -v flock >/dev/null 2>&1; then
  (cd "$HC" && bash "$SCRIPT" >/dev/null 2>&1)
  check "fix: a removal with no claims directory takes the claims lock" \
    "$([ -e "$HC/.dagents/handoff/2026-11-01-p.md" ] && echo kept || echo removed):$([ -e "$HC/.dagents/handoff/claims/.lock" ] && echo locked || echo unlocked)" "removed:locked"
else
  printf "skip - fix: a removal with no claims directory takes the claims lock: no flock\n"
fi
# --- an empty repository ---
E="$TMP/empty"
git init -q -b main "$E"
out=$(cd "$E" && bash "$SCRIPT" 2>/dev/null); rc=$?
check "an empty repository: exit 0" "$rc:$(sed -n '/^## Recent commits/,$p' <<<"$out" | sed -n 2p)" "0:- (no commits)"
count_in() { # count_in TEXT NEEDLE — how many times NEEDLE occurs in TEXT
  local n=0 rest=$1
  while [[ $rest == *"$2"* ]]; do n=$((n + 1)); rest=${rest#*"$2"}; done
  echo "$n"
}
# --- a worktree whose path holds a newline ---
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) printf 'skip - worktree list: a path with a newline is listed once, whole (Windows file names cannot hold a newline)\n' ;;
  *)
    NR="$TMP/nl-audit"
    git init -q -b main "$NR"
    git -C "$NR" commit -q --allow-empty -m init
    NW="$TMP/nl"$'\n'"audit"
    git -C "$NR" worktree add -q -b nl "$NW"
    out=$(cd "$NR" && bash "$SCRIPT" 2>/dev/null)
    check "worktree list: a path with a newline is listed once, whole" \
      "$(count_in "$out" "- \`$NW\`"):$(grep -c 'skipped' <<<"$out")" "1:0"
    ;;
esac
printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
