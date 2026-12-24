# Distillation judge contract

**Native output contract:** The dispatch must specify the restriction mode. With enforced read-only access or instruction-only restrictions, write no files and return the full report as text; the controller saves it after verification. Only when the host enforces permission to write the designated report file do the file-output and short-reply instructions below apply. Read-only inspection commands are permitted on Codex; tests and other mutations are not.


The dispatch prompt for the seat that gates deletion in
dagents:distilling-docs. Fill the placeholders and send it as the whole
instruction set: the judge has no other context.

## Placeholders

- `[SOURCES]` — the wave's source file paths, one per line.
- `[DISTILLED]` — every `*.md` file under `<docs>/distilled/`: the four kind
  files and any `<area>-<kind>.md` split from them.
- `[COMMIT]` — the SHA of the commit that added this wave's distilled entries.
- `[REWRITES]` — for each pre-existing entry this wave edited, its diff and a
  `git show` extract of every source named in its `Source:` lines. `none`
  when the wave added entries only.
- `[REPORT_FILE]` — `<state>/distil-<wave>-report.md`, `<wave>` the wave's
  number.

## The prompt

```markdown
You are verifying that a set of source documents can be safely deleted, because
every fact in them now lives in a distilled corpus. You are read-only on the
repository: do not edit any file there.
Write your full report to [REPORT_FILE] and write nothing else: it is the only
file you may create or change.
Then reply in at most 10 lines: one verdict per source file and the report path.
Your verdict decides whether these files are deleted.

Sources under review:
[SOURCES]

Distilled files as they now stand, at [COMMIT]:
[DISTILLED]

Pre-existing distilled entries this wave rewrote:
[REWRITES]

The files are unedited since [COMMIT]. Read
them where they stand.
Name [COMMIT] in your report so a later reader can tell what you judged.

Work in this order. Do not skip to the verdict.

1. For EACH source file, enumerate every fact it states, as a numbered list.
   A fact is anything a future session could act on or get wrong: a measurement,
   a rule, a constraint, a workaround, a rejected approach, an authority for a
   claim, a date that scopes one. Do not summarise, do not group, do not judge
   importance yet. A file with thirty facts gets thirty numbered lines.
2. For EACH numbered fact, say which distilled entry carries it, by file and
   entry heading - "fact 7 maps to gotchas.md 'rg not found in a test that
   greps'" - or say it maps to nothing.
3. For each rewritten entry in [REWRITES], compare the new text against the
   source extract and say whether the rewrite preserves what the source stated.
4. Return one verdict per source file:
   - CARRIED - every enumerated fact maps to a named entry, and any rewrite of
     its entries preserves the source.
   - MISSING - at least one enumerated fact maps to nothing. List those facts by
     number.
   - DISTORTED - a fact is carried but its meaning changed. Quote the source and
     the entry side by side.

Enumerate before you map. A judge that reads holistically grades the summary it
was handed, and cannot notice the fact that is absent from both the summary and
its own attention. That failure is the entire reason this seat exists.

The report opens with this section, then `## Enumeration`, `## Mapping` and
`## Rewrites`, in the order the steps above produce them:

    ## Verdict
    commit: [COMMIT]
    <source path>: CARRIED | MISSING | DISTORTED

one verdict line per source file. Enumerate before you map: the Verdict section
comes first in the file, never first in your work.
```
