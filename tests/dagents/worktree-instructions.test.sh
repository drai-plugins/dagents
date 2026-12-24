#!/usr/bin/env bash
# Exercise executable documentation examples and pin their routing contracts.
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
P="$HERE/../../plugins/dagents"
pass=0 fail=0
check() {
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s: got [%s], want [%s]\n' "$1" "$2" "$3"; fail=$((fail + 1)); fi
}
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

W="$P/skills/using-git-worktrees/SKILL.md"
git init -q "$TMP/repo"
mkdir "$TMP/repo/.worktrees" "$TMP/repo/worktrees"
printf 'worktrees/\n' > "$TMP/repo/.gitignore"
ignore_command=$(grep '^git check-ignore' "$W")
(cd "$TMP/repo" && LOCATION=.worktrees bash -c "$ignore_command")
check 'ignore example refuses the selected unignored directory' "$?" 1
(cd "$TMP/repo" && LOCATION=worktrees bash -c "$ignore_command")
check 'ignore example accepts the selected ignored directory' "$?" 0

# The Node block of Step 2, run against stub package managers.
node_block=$(awk '/^# Node\.js$/ { on = 1; next } on && /^$/ { exit } on' "$P/skills/using-git-worktrees/SKILL.md")
node_setup() { # node_setup <packageManager> <stub version> [nonpx] — the commands the block ran
  local d name path
  d=$(mktemp -d "$TMP/node-XXXXXX") || return 1
  mkdir -p "$d/bin" "$d/work"
  for name in npm bun pnpm yarn corepack npx; do
    printf '#!/bin/sh\nif [ "$1" = --version ]; then echo %s; exit 0; fi\necho "%s $*" >> "%s/log"\n' "$2" "$name" "$d" > "$d/bin/$name"
    chmod +x "$d/bin/$name"
  done
  path="$d/bin:$PATH"
  # No npx anywhere: PATH holds the stubs and a sed wrapper only.
  if [ "${3:-}" = nonpx ]; then
    rm "$d/bin/npx"
    printf '#!%s\nexec "%s" "$@"\n' "$BASH" "$(type -P sed)" > "$d/bin/sed"; chmod +x "$d/bin/sed"
    path="$d/bin"
  fi
  printf '{"packageManager": "%s"}\n' "$1" > "$d/work/package.json"
  (cd "$d/work" && PATH="$path" "$BASH" -c "$node_block") >/dev/null 2>&1
  cat "$d/log" 2>/dev/null
}
check 'node setup example runs the declared npm version' "$(node_setup 'npm@10.9.0+sha512.abc' 10.1.0)" 'npx --yes npm@10.9.0 install'
check 'node setup example runs the declared bun version' "$(node_setup 'bun@1.1.30' 1.0.0)" 'npx --yes bun@1.1.30 install'
check 'node setup example uses an installed npm at the declared version' "$(node_setup 'npm@10.9.0' 10.9.0)" 'npm install'
check 'node setup example without npx uses the installed bun' "$(node_setup 'bun@1.1.30' 1.1.31 nonpx)" 'bun install'


# Every finish-choice, plan-worktree and register subcommand the skills and
# references name is one the script's usage lists; no subcommand is run.
D=${WI_SKILLS_DIR:-$P}
git init -q "$TMP/usage"
listed() { # listed <script> — the first word of each usage line, its name stripped
  (cd "$TMP/usage" && bash "$P/scripts/$1" nosuchcommand 2>&1) | tr -d '\r' \
    | sed -E 's/^[[:space:]]+//; s/^[Uu]sage:[[:space:]]*//; s/^(finish-choice|plan-worktree|register)[[:space:]]+//' \
    | awk 'NF { print $1 }' | sort -u
}
for s in finish-choice plan-worktree register; do listed "$s" > "$TMP/listed-$s"; done
bad=""
while IFS= read -r f; do
  [ -f "$f" ] || continue
  while IFS= read -r hit; do
    s=${hit%% *} w=${hit#* }; s=${s#scripts/}
    grep -qxF -- "$w" "$TMP/listed-$s" || bad="$bad${f#"$D"/}: scripts/$s $w; "
  done < <(grep -oE 'scripts/(finish-choice|plan-worktree|register) [a-z][a-z-]*' "$f" || true)
  while IFS= read -r line; do
    case $line in *--complete*|*--kept*) ;; *) bad="$bad${f#"$D"/}: $line; " ;; esac
  done < <(grep -E 'scripts/next-step.*--launch-in|--launch-in.*scripts/next-step' "$f" || true)
done < <({ ls "$D"/skills/*/SKILL.md; find "$D/skills" -path '*/references/*' -name '*.md'; find "$D/reference" -name '*.md'; } 2>/dev/null | sort -u)
check 'named script commands exist' "$bad" ''

# The skills still call the scripts that replaced their prose rules.
missing=""
while IFS='|' read -r file call; do
  grep -qF -- "$call" "$D/skills/$file" 2>/dev/null || missing="$missing$file: $call; "
done <<'CALLS'
finishing-a-development-branch/SKILL.md|scripts/finish-choice next
finishing-a-development-branch/SKILL.md|scripts/register plan-rows
finishing-a-development-branch/references/cleanup.md|scripts/plan-worktree close
using-git-worktrees/SKILL.md|scripts/plan-worktree check
using-git-worktrees/SKILL.md|scripts/plan-worktree mark
using-git-worktrees/SKILL.md|scripts/plan-worktree cut
resume-execution/SKILL.md|scripts/plan-worktree mark
CALLS
check 'the skills call the worktree and finish scripts' "$missing" ''

# --- isolation in a feature workspace ---
step0=$(awk '/^## Step 0:/ { on = 1 } /^## Step 1:/ { exit } on' "$P/skills/using-git-worktrees/SKILL.md")
ws_rule='**In a feature workspace or lane** (`bash <plugin-root>/scripts/workspace status` exits 0): create no worktree and ask no worktree question'
rule_at=$(grep -nF -- "$ws_rule" <<<"$step0" | cut -d: -f1)
cut_at=$(grep -nF -- 'plan-worktree cut plan/<plan slug> --plan PLAN_FILE' <<<"$step0" | grep -F -- '`auto/<plan slug>` in an auto run' | grep -F -- "in a lane, work on the lane's branch; cut nothing" | cut -d: -f1)
check 'Step 0 tells a workspace session to make no worktree' \
  "$(grep -cF -- "$ws_rule" <<<"$step0"):$(R=$ws_rule awk 'index($0, ENVIRON["R"]) == 1 { n++ } END { print n + 0 }' <<<"$step0"):$([ -n "$rule_at" ] && [ -n "$cut_at" ] && [ "$cut_at" -gt "$rule_at" ] && echo below)" \
  '1:1:below'
pref_at=$(grep -n '^Has the user already indicated their worktree preference' <<<"$step0" | grep -F 'the `worktree` setting decides' | cut -d: -f1)
check 'outside a programme the worktree setting still decides' \
  "$([ -n "$pref_at" ] && { [ -z "$rule_at" ] || [ "$pref_at" -gt "$rule_at" ]; } && echo held)" 'held'
for touch in \
  "setup.md|$(cat "$P/skills/executing-plans/references/setup.md")" \
  "auto-by-default.md|$(cat "$P/skills/brainstorming/references/auto-by-default.md")" \
  "auto-run-offer.md|$(cat "$P/skills/brainstorming/references/auto-run-offer.md")" \
  "resume-execution|$(cat "$P/skills/resume-execution/SKILL.md")" \
  "project-status rule 5|$(awk '/^5\. / { on = 1 } /^6\. / { exit } on' "$P/skills/project-status/SKILL.md")" \
  "auto-run.md Starting|$(awk '/^## Starting$/ { on = 1; next } /^## / { on = 0 } on' "$P/reference/auto-run.md")"; do
  check "the other touch points defer to the workspace — ${touch%%|*}" \
    "$(grep -cF 'scripts/workspace status' <<<"${touch#*|}" | sed 's/^[1-9][0-9]*$/yes/')" 'yes'
done

# --- where workspaces start ---
PP="$P/skills/planning-a-product/SKILL.md" BS="$P/skills/brainstorming/SKILL.md"
check 'a legacy roadmap no longer turns a product away' \
  "$(grep -cF 'A project that already has `<docs>/roadmap.md` does not come here' "$PP"):$(grep -c '^A feature workspace that already has a programme does not come here' "$PP")" '0:1'
check 'M0 and the epic register create the workspace first — planning-a-product' \
  "$(grep -cF 'scripts/workspace create --new <slug> --kind roadmap' "$PP")" '1'
check 'M0 and the epic register create the workspace first — brainstorming' \
  "$(awk '/^\*\*Opening an item register:\*\*/ { on = 1 } on && /^\*\*Self-reviewing/ { exit } on' "$BS" | grep -cF 'scripts/workspace create --new <slug> --kind register')" '1'
check 'no other skill suggests a worktree for a programme' \
  "$(cd "$P/skills" && grep -rl 'workspace create' . | sort | tr '\n' ' ')" './brainstorming/SKILL.md ./planning-a-product/SKILL.md '

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
