# dagents

**Turn a larger change into scored tasks. One agent builds each task, another reviews it.**

[![Check](https://github.com/drai-plugins/dagents/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/drai-plugins/dagents/actions/workflows/check.yml)
[![Release](https://img.shields.io/github/v/release/drai-plugins/dagents)](https://github.com/drai-plugins/dagents/releases)
[![License: MIT](https://img.shields.io/github/license/drai-plugins/dagents)](LICENSE)

dagents is a plugin for [Claude Code](https://github.com/anthropics/claude-code) and
[Codex](https://github.com/openai/codex). An agent is a separate model session: it does one job and
reports back. You get:

- **A written spec** of what will be built and how it will be checked. You approve it before any
  code.
- **A plan of small tasks.** A score picks the model that builds each one, and each one is reviewed.
- **Notes on disk**, so that a new session can go on where the last one stopped.
- **On Claude Code**, a pane that shows the session and the plan, and an [auto run](#auto-run):
  after you approve the spec, dagents plans, builds, reviews and finishes without you.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/cockpit-terminal-dark.png">
    <img src="docs/images/cockpit-terminal-light.png" width="860" alt="Claude Code in a terminal: on the left task 3 is built by one agent, reviewed by a judge and closed, and task 4 goes to impl-opus-high; on the right the dagents cockpit shows the run at 3 of 6 tasks, one agent running and two done, the context and the usage limits.">
  </picture>
  <br>
  <sub>Task 4 of 6 is being built by its own agent, and the cockpit beside it shows the run. Real program; sample project, made-up account and answers.</sub>
</p>

[Quick start](#quick-start) · [How a task goes](#how-a-task-goes) · [Auto run](#auto-run) ·
[Cockpit](#the-cockpit) · [What it writes](#what-it-writes) · [Requirements](#requirements) ·
[Good to know](#good-to-know) · [Documentation](#documentation)

> **dforge or dagents?** With [dforge](https://github.com/drai-plugins/dforge) your main session
> builds, from a short plan. It fits better when you do not want an agent and a score for each task.
> Turn on only one of the two per project. If both are on, dagents shows how to turn one off and
> tells the model to use neither until then.

## Quick start

**1. Install it.** Check the [requirements](#requirements) first. If you use the `superpowers`
plugin, disable it: it has skills with the same names. In Claude Code, type these two lines, then
start a new session or type `/reload-plugins`:

```text
/plugin marketplace add drai-plugins/marketplace
/plugin install dagents@drai-plugins
```

<details>
<summary><b>Codex</b></summary>

Run these two lines in a shell:

```text
codex plugin marketplace add https://github.com/drai-plugins/marketplace.git
codex plugin add dagents@drai-plugins
```

Codex has no auto run, no pane and no attribution guard: [dagents in Codex](docs/codex.md).

</details>

**2. Say what you want.** Say your web shop has a nightly report that writes invoices as CSV:

```text
Let customers download their invoices as CSV, with the export code of the nightly report. Write a spec first.
```

On Codex, or when dagents does not pick it up, start the text with `Use dagents:brainstorming.`

**3. Go through the spec.**

1. **Choose the flow.** dagents asks this for every change or bug fix. Fast mode works without a
   spec, a plan or reviews. Take the full flow here.
2. **Answer its questions**, for example which columns the file needs, and which of two or three
   approaches to take.
3. **Read the spec**, a file such as `docs/dagents/specs/2027-01-12-invoice-csv-design.md`. It holds
   statements that can be checked, such as "A customer cannot download the invoice of another
   customer."
4. **Say where to work and how to finish.** Work in a Git worktree (a second folder of the same
   repository) or in place, on a new branch. At the end, merge on your machine, open a pull request,
   or keep the branch.
5. **Approve the spec.** `Approve and run unattended` starts an [auto run](#auto-run). With
   `Approve, keep the normal stops` dagents asks you when it needs a decision, and usually ends the
   session when the plan is ready. Its last message then says how to go on in a new session.

**4. Get the result:** a branch that is merged, sent as a pull request or kept, and a message that
lists the decisions made on the way.

**To update**, run `claude plugin update dagents@drai-plugins` in a shell, then start a new session or
type `/reload-plugins`. For Codex, run the `codex plugin add` line again.

## How a task goes

The head of one task in the plan, shortened:

```markdown
### Task 2: Add the download route

**Implementer:** dagents:impl-opus-high
**Evaluation:** files 1 - spec 2 - coupling 1 - risk 3 = 7
```

**Score.** Each task gets 0 to 3 points for four things:

| Points for | The question |
| --- | --- |
| `files` | How many files does it touch? |
| `spec` | How much does the plan leave open? |
| `coupling` | How closely does it depend on other tasks? |
| `risk` | How much harm can a mistake do? This route could show a customer someone else's invoices, so its risk is 3. |

On Claude Code, Sonnet builds tasks up to 5 points and Opus those from 6 to 8; one that is too large
or too open is split. You can write another agent into the plan.
[Tasks and models](docs/tasks-and-models.md)

**Review.** The agent writes tests and code, commits and reports. Then a judge, an agent that reads
and reports but changes no code, compares the commits with the task. On Claude Code, up to four small
tasks of low risk share one review. What the judge finds goes back to be fixed, at most twice on
Claude Code. If something is still open, another judge rules on it. After the last task, judges
review the whole branch and the full test suite runs. [Reviews](docs/reviews.md)

## Auto run

*Claude Code only.* It clears the conversation after planning and whenever it gets too full, and goes
on from its notes. Leave the session open.

- **When it is unsure, it asks judges, not you.** If they cannot settle a design choice, it takes the
  option it would recommend. A task they cannot settle is put off; then a merge waits for you, but a
  pull request is still opened. The last message lists it all.
- **It does not push, publish or merge before the finish**, unless you allow tests on your CI with
  the spec. Then it pushes the work branch for them, early and again at the last review.
- **It waits at permission prompts**, as Claude Code always does.
- **If it works in place, leave that checkout alone.** Your uncommitted changes go along to its new
  branch, without being committed.
- **`Stop auto`** in the pane ends it, and **`Resume run`** takes it up again.

## The cockpit

*Claude Code only.* A pane with your usage limits, how full the context is, running commands and
agents, the tasks of the plan, and the repository. It opens by itself in the desktop app and in a
terminal 144 columns wide; `/dagents:cockpit` opens it at any width, and `/dagents:cockpit settings`
opens all settings. [More on the cockpit](docs/cockpit.md)

## What it writes

| Place | What | In Git |
| --- | --- | --- |
| `docs/dagents/` | Specs, plans, lists of open items, a review record for each finished plan | Yes. The spec goes to the branch you are on, even `main` |
| `.dagents/` | Progress, task reports, handoff notes | No |
| `.worktrees/` | The second folder, if you chose one | No. dagents may add it to `.gitignore` and commit that |

Outside the project: `~/.dagents/` (settings), `~/.claude/dagents/` (session records) and
`~/.darkraise/heavy-run/` (a lock, so that long test runs of several sessions take turns).

## Requirements

- Git 2.31 or newer, Bash, `jq`, GNU `timeout` and Node.js 22 or newer. On Windows, Git for Windows
  brings Bash and `timeout`, but not `jq`. On a Mac, `brew install coreutils` brings `timeout`.
- **For Claude Code:** Claude Code 2.1.353 or newer; an older one does not load dagents. The account
  needs the models Sonnet and Opus. An auto run also needs Fable, for riskier specs and open questions.
- **For Codex:** the models `gpt-6-luna`, `gpt-6.2-sol` and `gpt-6.2-astra`, and with a ChatGPT sign-in
  Codex CLI 0.172 or newer.

More in [Requirements](docs/requirements.md).

## Good to know

**What it costs and changes**

- **It costs tokens.** Each task pays for an agent and at least a share of a review; the plan and the
  branch are reviewed too.
- **It acts in every session where it is enabled.** Set `fastMode` to `always` to skip its first
  question and work without specs, plans and reviews, or turn it off in one project with
  `claude plugin disable dagents@drai-plugins --scope local`.
- **It keeps AI attribution out of Git.** On Claude Code it drops the lines that Claude Code adds to
  commits and pull requests, and refuses any that name an AI as author or link to a session. Set
  `guardAttribution` to `false` to stop it.
- **Judges can miss things.** They are models too. Read the branch before you release it.

**What can leave your machine**

- **It may push your work branch without asking.** With the normal stops, if the project has GitHub
  Actions and `gh` is installed, the long tests run there and use your CI minutes. Set `heavyRun` to
  `local` to prevent this, on Codex in `~/.dagents/config.json`.
- **It may use other programs to build tasks**, the Codex plugin for Claude Code or Google's
  Antigravity CLI, if you have them. It asks while planning, but not when the project's
  `docs/dagents/distilled/constraints.md` allows one. They use their own accounts, and the
  Antigravity CLI runs without permission prompts. Set `codexLane` and `agyLane` to `false` to
  prevent this. [Executors](docs/executors.md)
- **It can send project data to Discord**, if you enter a webhook address in the settings. The
  messages name your computer, repository and account, and quote commands and answers.

## Documentation

| Page | What is in it |
| --- | --- |
| [Tasks and models](docs/tasks-and-models.md) | The score, and which model builds what |
| [Reviews](docs/reviews.md) | Who reviews what, and when |
| [Executors](docs/executors.md) | Other programs that can build tasks |
| [Tasks side by side](docs/parallel.md) | Several agents at once |
| [Sessions](docs/sessions.md) | Handoffs and how to go on |
| [Cockpit and settings](docs/cockpit.md) | Every section and setting |
| [Project files](docs/project-files.md) | What stands where |
| [Codex](docs/codex.md) | What is different there |
| [Requirements](docs/requirements.md) | Models, versions and tools |

## Contributing and support

- **A bug or a question:** [open an issue](https://github.com/drai-plugins/dagents/issues).
- **A change:** read [CONTRIBUTING.md](CONTRIBUTING.md) first.
- **A security problem:** report it privately, as [SECURITY.md](SECURITY.md) says.
- **What changed:** each version has its notes under
  [releases](https://github.com/drai-plugins/dagents/releases).

## Credits and license

[MIT](LICENSE) © 2026 Darkraise. dagents builds on
[superpowers](https://github.com/obra/superpowers) by Jesse Vincent and
[andrej-karpathy-skills](https://github.com/multica-ai/andrej-karpathy-skills) by forrestchang, both
MIT. Their license texts are in the plugin's folder [LICENSES](plugins/dagents/LICENSES).
