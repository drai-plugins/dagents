# dagents: for whoever changes it

A plugin for Claude Code and Codex. `plugins/dagents` is what people install; everything
beside it stays here. `CLAUDE.md` holds one line, `@AGENTS.md`, so both hosts read this page.

| Folder | What is in it |
|---|---|
| `plugins/dagents/skills`, `agents`, `criteria`, `reference` | words for a model |
| `plugins/dagents/scripts` | the programs behind them, in bash; `lib/core` is the part in Node.js |
| `plugins/dagents/hooks` | the hooks of a session, and in `cockpit` a mod in TypeScript, for Claude Code alone |
| `plugins/dagents/config/schema.mjs` | every setting: its type, its default and its words |
| `tests/dagents` | the suites, in bash and Node.js, and in `cockpit/` those that Claude Code's own kit runs |

## Check a change

- **Before a commit:** `node scripts/check.mjs`, a few minutes. It reads the manifests, links,
  names and commit messages, looks for shell that macOS or Git Bash reads in another way, and
  runs the quick suites and those you changed. It names what it left out.
- **The suites of what you changed:** `node scripts/suites.mjs <part of a name>...`. `--list`
  names them all. Never start one by itself: only this program keeps your installed `codex`,
  `agy` and `claude`, which cost money, and your settings away from it.
- **The cockpit's tests,** when you touched `hooks/cockpit`: `node scripts/test-mod.mjs`.
- `node scripts/check.mjs --all` runs everything, which takes long; GitHub does it for each
  push. The whole Windows part runs on `main` alone, and only when a script, a hook or a test
  has changed since the last release.

What no test sees, do by hand and say so in the commit, or say there that you did not: a
skill's description (three fresh sessions that are told nothing else), and how an auto run
hands over, lands or removes (one real session on a toy project).

## Rules

- **See a new test fail** for the reason you expect, then make it pass.
- **A test fails for a fault, not for a rewording.** Of a skill, test what a program reads:
  names, links, sizes, templates, commands.
- **A slow suite is made faster,** or gets parts in `scripts/suites.mjs`. Its limit is never
  raised. A warning that one came near its limit counts too.
- **What a test or script starts ends by itself:** a fixed number of programs, each with an
  end inside it. A helper without one took a machine down.
- **Never the real home.** A test sets `HOME`, `USERPROFILE` and `CLAUDE_CONFIG_DIR` to a
  scratch folder, and stand-ins for `codex` and `agy` come first on its `PATH`.
- **Shell runs under bash 3.2** and with the BSD tools of macOS. `scripts/lint-portability.mjs`
  knows the usual traps; a line that is right as it is ends in `# portability: ok — why`.
- **Two readers of one thing agree.** `lib/core` answers as the shell functions of the same
  name do; `tests/dagents/core/fixtures/recorded` holds what these printed on each system.
  After a change of such a function the workflow `Record`, started by hand, records them anew.
- **No tests in the plugin's folder:** people download all of it. `scripts/test-mod.mjs` lays
  the cockpit's tests beside the mod in a copy.

## Commits and releases

- `type(scope): subject`, at most 72 characters, then at most three lines of why. The type
  chooses the version: `feat` the middle number, `!` the first, anything else the last.
  Nobody writes a version by hand.
- No AI attribution: no `Co-Authored-By`, no session link, no "Generated with". CI refuses it.
- A change that a user sees changes the page that tells of it in the same commit.
- Merging to `main` releases by itself once the checks on Linux and Windows pass, and moves
  `stable`, which people install from. The release does not wait for the Mac.
- A push is done when its whole run is green, the Mac's job too.
