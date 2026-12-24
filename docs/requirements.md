# Requirements

Versions, tools and models. [Back to the front page](../README.md)

## On your computer

| Tool | For | If it is missing |
| --- | --- | --- |
| Bash | all scripts and hooks. On Windows: Git for Windows | Claude Code says that it needs Git Bash |
| Git 2.31 or newer | worktrees, reviews | scripts fail |
| Node.js 22 or newer | the auto run, handoffs, the checks when a session stops | each session start says so; those parts stop with a message |
| `jq` | reviews, records, other programs | dagents still starts, but cannot measure the session, and scripts stop with a message |
| GNU `timeout` | test runs, other programs, parts of the reviews | each session start says so |

On Windows, Git for Windows brings Bash and `timeout`, but not `jq`. On a Mac, `brew install coreutils`
brings `timeout` under the name `gtimeout`, which dagents finds too.

The program `gh` is needed only to open pull requests and to run tests on GitHub Actions.

## For Claude Code

**Claude Code 2.1.353 or newer.** An older version does not load dagents at all.

The account needs the models **Sonnet** and **Opus**. **Fable** is needed for an
[auto run](sessions.md#auto-run): it reviews riskier specs and rules on what Opus cannot settle, and
nothing takes its place there. Without Fable, set `autoRun` to `off`.

The [cockpit](cockpit.md) uses a part of Claude Code that is new and may change between versions.

## For Codex

- The models `gpt-6-luna`, `gpt-6.2-sol` and `gpt-6.2-astra`.
- If you sign in with ChatGPT: Codex CLI 0.172 or newer. Version 0.163 is refused the models with 6.2.
- For the [status line](codex.md#a-status-line): Codex 0.175 or newer.

## One workflow plugin at a time

[dforge](https://github.com/drai-plugins/dforge) and dagents each bring a whole way of working. In one
session their hooks and skills get in each other's way, so turn on one of them for each project. Two
copies of dagents from different marketplaces count as two as well.

**On Claude Code,** dagents looks at each start whether both are on. If so, it shows which ones and how
to turn one off, tells the model to use neither, and does nothing else: its hooks stop, and the cockpit
shows one line. dforge does not step back. To turn one off for a project:

```text
claude plugin disable dagents@drai-plugins --scope local
```

**It cannot see everything.** On Claude Code it reads settings files only. It misses a plugin that is
turned on with `--settings` or `--plugin-dir`, or by rules that a company's server sends. And it cannot hide
the skills: if you name one, it still runs.

To look for yourself, in the project's folder:

```text
node <plugin-root>/scripts/workflow-guard.mjs --host claude
```

Use `--host codex` for Codex. `<plugin-root>` is the folder where the plugin is installed.

**The `superpowers` plugin** has skills with the same names as those of dagents, so a skill could start
twice. Turn it off, and `andrej-karpathy-skills` too: dagents contains both.

## When something does not work

Ask `Run the dagents doctor.` The skill `dagents:doctor` looks for auto runs whose session is gone, wrong
settings, records of worktrees that no longer exist and locks that nobody holds. It shows what it would
repair and asks once before it does.
