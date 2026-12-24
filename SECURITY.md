# Security

## Report a problem

Please do not open a public issue. On GitHub open this repository's **Security** tab and
choose **Report a vulnerability**. Say which version of dagents, which app and system, what
an attacker can do, and how to see it.

You get an answer within a week. A fix goes out as a new version, and the advisory names
you unless you ask otherwise. Only the newest version gets fixes.

## What dagents does by itself

dagents runs on your machine with your rights, in the permission mode of your session. Its
skills are words to a model. These parts act:

**Hooks, on Claude Code**

- When a session starts, a hook adds the entry page to the conversation, notes where the
  session's transcript lies, stops auto runs whose session is gone, and takes settings that
  dagents no longer knows out of its own file, with a copy beside it.
- When a turn or an agent ends, a hook may send it back to work: a plan's turn that ends
  without its next step, an auto run's turn, or an agent whose report is missing.
- In an auto run the cockpit clears the conversation and starts the next phase. By default
  one begins once you approve the written spec; `autoRun` turns that off.

**Other companies' programs.** Unless you turn `codexLane` and `agyLane` off, a plan may give
tasks to the Codex and Antigravity programs where you have them installed and signed in. They
send what they read of the project to their makers.

- Codex works in its own sandbox, which lets it write in the task's worktree. A review by
  Codex, off by default, can only read.
- Antigravity is started with `--dangerously-skip-permissions`: it asks you nothing. It gets
  a worktree of its own, and dagents refuses its work when another file there has changed.
  That finds a stray change afterwards; it is no sandbox.

**Git.** A plan runs in worktrees and branches that dagents makes and removes. At the end it
merges, opens a pull request or leaves the branch, as you chose. A plan with an `Early CI`
line pushes its branch before, never forced.

**The network.** With a Discord webhook that you enter, the cockpit posts there when a
session needs you, with short excerpts of commands and answers; `notifyDetail` `brief` leaves
these out. dagents has no server of its own.

It keeps its files in `~/.dagents`, `~/.claude/dagents`, the project's `.dagents/` and
`docs/dagents/`, and the slots for heavy commands in `~/.darkraise/heavy-run`. The webhook's
address lies in the plugin's own store and is shown masked.

## What holds, and what is only words

The cockpit refuses a worktree inside a worktree, and a commit or pull request that names an
AI as its author, unless you turn these off. `plan-lint`, `task-step` and the finish scripts
refuse what they read as wrong. Every other rule is an instruction to the model. Claude
Code's or Codex's own permission prompts are what stops a command there. Where you turn them
off, as with `bypassPermissions`, nothing else does, except a deny rule in your settings.

## What counts as a problem

A way around what is said above does: a file in a repository, a plan or a command's output
that makes a hook, a script or the cockpit run, merge, push, delete, send or reveal something
you did not ask for. A fault in Claude Code, Codex or Antigravity itself belongs to its maker.
