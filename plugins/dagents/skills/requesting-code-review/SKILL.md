---
name: requesting-code-review
description: Use when completing tasks, implementing major features, or before merging to verify work meets requirements
---

# Requesting Code Review

**Codex review dispatch:** Follow [native review entry points](../../reference/native-codex.md#other-native-review-entry-points). This replaces the Claude `seat-floor`/`subagent_type` dispatches and no-shell restrictions below: use an isolated native judge at rank 8 or above with explicit model/effort and read-only file commands. Apply the native report and snapshot rules; the judge does not run tests.


Dispatch a code reviewer subagent to catch issues before they cascade. The reviewer gets precisely crafted context for evaluation — never your session's history.

**Core principle:** Review early, review often.

## When to Request Review

**Mandatory:**
- After completing a major feature outside a plan
- Before merge to main

Under a plan, the execution skills own review: subagent mode's per-task judge
and both modes' final review ([final-review.md](../../reference/final-review.md))
dispatch their own templates, and this skill's steps do not apply.

**Optional but valuable:**
- When stuck (fresh perspective)
- Before refactoring (baseline check)
- After fixing complex bug

## How to Request

**1. Get git SHAs:**
```bash
BASE=$(git symbolic-ref --quiet --short refs/remotes/origin/HEAD) ||
  { git rev-parse --verify --quiet main >/dev/null && BASE=main; } || BASE=master
BASE_SHA=$(git merge-base "$BASE" HEAD)  # the commit the work started from; never HEAD~1, which truncates multi-commit work
HEAD_SHA=$(git rev-parse HEAD)
```

When the work branched from another branch, use that branch as `BASE`.

**2. Write the diff file and dispatch the reviewer:**

`scripts/review-package` needs a plan, so outside one write the diff file yourself:

```bash
STATE_DIR=$(bash <plugin-root>/scripts/dagents-path state) && [ -n "$STATE_DIR" ] && [ -n "$BASE_SHA" ] && [ -n "$HEAD_SHA" ] &&
  mkdir -p "$STATE_DIR" && . <plugin-root>/scripts/lib/dagents-dir.sh && dagents_self_ignore "$STATE_DIR" &&
  DIFF_FILE="$STATE_DIR/review-$(git rev-parse --short "$HEAD_SHA").diff" &&
  REPORT_FILE="$STATE_DIR/review-$(git rev-parse --short "$HEAD_SHA")-report.md" &&
  { git log --oneline "$BASE_SHA..$HEAD_SHA" && echo && git diff --stat "$BASE_SHA..$HEAD_SHA" && echo && git diff -U10 "$BASE_SHA..$HEAD_SHA"; } > "$DIFF_FILE" &&
  [ -s "$DIFF_FILE" ] && ! git diff --quiet "$BASE_SHA..$HEAD_SHA" || { echo "no diff file written: do not dispatch" >&2; false; }
```

First run `scripts/seat-floor --kind requested dagents:judge-opus` and dispatch the seat its `seat=` line names; a raised seat is the session's own model. Dispatch it as `subagent_type`, with no `model` or `effort` argument, filling the template at [code-reviewer.md](references/code-reviewer.md). The judge has no shell and writes only its report file: the diff file is its view of the change, and its reply of at most 10 lines names the report.

**Placeholders:**
- `[DESCRIPTION]` - Brief summary of what you built
- `[PLAN_OR_REQUIREMENTS]` - What it should do
- `[DIFF_FILE]` - REQUIRED: the diff file you wrote above
- `[BASE_SHA]` - Starting commit
- `[HEAD_SHA]` - Ending commit
- `[REPORT_FILE]` - REQUIRED: the `$REPORT_FILE` path above

**Security lens:** when the change touches authentication, secrets, input
parsing or shell command construction, add to the prompt: "Also read
`<plugin root>/criteria/lenses/security.md`. Its criteria are defect-pattern
checks: report each hit as an issue tagged `[lens:security]` at your own
severity; do not score them."

**3. Act on feedback:** Read the report's ## Verdict and ## Findings sections, then:
- Fix Critical issues immediately
- Fix Important issues before proceeding
- Note Minor issues for later
- Push back if the reviewer is wrong, with reasoning — outside a plan only;
  under a plan the ruling seat adjudicates, never you

## Example

```
[Just completed Task 2: Add verification function]

You: Let me request code review before proceeding.

BASE_SHA=$(git log --oneline | grep "Task 1" | head -1 | cut -d' ' -f1)
HEAD_SHA=$(git rev-parse HEAD)

[Write the diff file, run seat-floor, then dispatch the seat it names]
  DESCRIPTION: Added verifyIndex() and repairIndex() with 4 issue types
  DIFF_FILE: /home/me/project/.dagents/review-3df7661.diff
  PLAN_OR_REQUIREMENTS: Task 2 from <docs>/plans/deployment-plan.md
  BASE_SHA: a7981ec
  HEAD_SHA: 3df7661
  REPORT_FILE: /home/me/project/.dagents/review-3df7661-report.md

[Subagent replies]: ready to merge: with fixes — 1 Important, 1 Minor — /home/me/project/.dagents/review-3df7661-report.md

You: [Fix progress indicators]
[Continue to Task 3]
```

## Common Rationalizations

| Excuse | Reality |
|--------|---------|
| "I'll just review the diff myself instead of dispatching a reviewer" | You're the coordinator — reviewing the diff inline burns the context window you need to keep driving the work. Dispatch a reviewer subagent: the diff and the evaluation live in its context, and only the findings come back to you. |
| "The reviewer needs my whole session history to understand the change" | Hand it precisely crafted context, never your session's history. That keeps the reviewer on the work product, not your thought process. |

## Red Flags

**Never:**
- Skip review because "it's simple"
- Ignore Critical issues
- Proceed with unfixed Important issues
- Argue with valid technical feedback

**If reviewer wrong:**
- Push back with technical reasoning
- Show code/tests that prove it works
- Request clarification

See template at: [code-reviewer.md](references/code-reviewer.md)
