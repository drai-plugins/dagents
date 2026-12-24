#!/usr/bin/env bash
# The fleet is nineteen agents in two classes. Seven execution implementers
# pin one model/effort pairing each and are everything the assignment table and
# the escalation ladder can reach. Nine reserve implementers - the xhigh and max
# efforts, and every Fable tier - are never an output of scoring: they are
# reachable only by a human override, or by the reserve chain after a split has
# already been spent. Three judges never carry Edit, NotebookEdit, Bash or
# Agent, so "reviewers do not spawn subagents" is enforced rather than
# requested. A judge carries Write for one file, the report its prompt names;
# task-step verdict checks that no tracked file changed during the review.
#
# Haiku 4.5 does not support reasoning effort at all, so impl-haiku must NOT
# carry an effort field. xhigh, max, and the Fable model are legal for reserve
# implementers and for nothing else.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENTS="$HERE/../../plugins/dagents/agents"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

# fm <file> <key> - read one scalar key out of the YAML frontmatter block
fm() {
  awk -v k="$2" '
    NR == 1 && $0 == "---" { inb = 1; next }
    inb && $0 == "---" { exit }
    inb && index($0, k ":") == 1 { sub("^" k ":[ \t]*", ""); print; exit }
  ' "$1"
}

RESERVE="impl-fable-high impl-fable-low impl-fable-max impl-fable-medium impl-fable-xhigh impl-opus-max impl-opus-xhigh impl-sonnet-max impl-sonnet-xhigh"
EXPECTED="impl-fable-high impl-fable-low impl-fable-max impl-fable-medium impl-fable-xhigh impl-haiku impl-opus-high impl-opus-low impl-opus-max impl-opus-medium impl-opus-xhigh impl-sonnet-high impl-sonnet-low impl-sonnet-max impl-sonnet-medium impl-sonnet-xhigh judge-fable judge-opus judge-sonnet-high"
JUDGE_TOOLS="Read, Grep, Glob, WebFetch, Write"
IMPL_DISALLOWED="Agent, Skill, Workflow, Artifact, ArtifactComments, ArtifactData, AskUserQuestion, EnterPlanMode, ExitPlanMode, EnterWorktree, ExitWorktree, CronCreate, CronDelete, CronList, RemoteTrigger, ScheduleWakeup, SendMessage, ListAgents, SendUserFile, PushNotification, DesignSync, ReportFindings, ReadNotifications"

is_reserve() { case " $RESERVE " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }

# impl-stop-gate reads an implementer's report in last_assistant_message, which
# holds one handed back by the SubagentHandback tool only since 2.1.353.
check "the plugin asks for a Claude Code whose stop hook sees every report" \
  "$(jq -r '.engines["claude-code"] // empty' < "$AGENTS/../.claude-plugin/plugin.json" | tr -d '\r')" ">=2.1.353"
check "the doctor's question shows its lines in the option's preview field" \
  "$(grep -c '`preview` field' "$AGENTS/../skills/doctor/SKILL.md")" "1"

actual=$(cd "$AGENTS" 2>/dev/null && ls *.md 2>/dev/null | sed 's/\.md$//' | LC_ALL=C sort | tr '\n' ' ' | sed 's/ $//')
check "fleet contains exactly the 19 expected agents" "$actual" "$EXPECTED"

for f in "$AGENTS"/*.md; do
  [ -e "$f" ] || continue
  base=$(basename "$f" .md)

  check "$base: frontmatter name matches filename" "$(fm "$f" name)" "$base"

  model=$(fm "$f" model)
  case "$model" in
    haiku|sonnet|opus|fable) got_model=ok ;;
    *) got_model="invalid:$model" ;;
  esac
  check "$base: model is a valid alias" "$got_model" "ok"

  effort=$(fm "$f" effort)

  case "$base" in
    impl-*)
      # An implementer's name is its contract: the second segment is the model
      # and the last is the effort. Checking both against the filename is what
      # keeps the ladder tables, which index by name, honest.
      check "$base: model matches the name segment" "$model" "$(printf '%s' "$base" | cut -d- -f2)"

      if is_reserve "$base"; then
        check "$base: effort matches the name suffix" "$effort" "${base##*-}"
        check "$base: reserve effort is an allowed level" \
          "$(case "$effort" in low|medium|high|xhigh|max) echo ok ;; *) echo "invalid:$effort" ;; esac)" "ok"
      else
        check "$base: execution implementer does not run on fable" \
          "$([ "$model" = fable ] && echo yes || echo no)" "no"
        if [ "$model" = "haiku" ]; then
          check "$base: haiku carries no effort field" "${effort:-ABSENT}" "ABSENT"
        else
          check "$base: effort matches the name suffix" "$effort" "${base##*-}"
          check "$base: execution effort is an allowed level" \
            "$(case "$effort" in low|medium|high) echo ok ;; *) echo "reserve-or-invalid:$effort" ;; esac)" "ok"
        fi
      fi

      check "$base: does not set tools" "$(grep -c '^tools:' "$f")" "0"
      check "$base: drops the session-only tools" "$(fm "$f" disallowedTools)" "$IMPL_DISALLOWED"
      check "$base: preloads verification-before-completion" \
        "$(grep -c '^  - dagents:verification-before-completion$' "$f")" "1"
      ;;
    judge-*)
      # The absent tools are the point: no Edit, no Bash, no Agent. A judge's
      # one Write is its report file.
      check "$base: carries the judge toolset" "$(fm "$f" tools)" "$JUDGE_TOOLS"
      check "$base: effort is high or medium" \
        "$(case "$effort" in high|medium) echo ok ;; *) echo "invalid:$effort" ;; esac)" "ok"
      check "$base: preloads no skills" "$(grep -c '^skills:' "$f")" "0"
      ;;
    *)
      check "$base: name matches a known agent class" "unknown-class" "impl|judge"
      ;;
  esac

  check "$base: does not set isolation" \
    "$(grep -c '^isolation:' "$f")" "0"
  check "$base: does not preload test-driven-development" \
    "$(grep -c 'test-driven-development' "$f")" "0"
  # grep -P is unavailable here; awk with an octal byte range is portable.
  check "$base: content is ASCII only" \
    "$(LC_ALL=C awk '/[\200-\377]/{n++} END{print n+0}' "$f")" "0"
done

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
