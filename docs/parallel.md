# Tasks side by side

Several agents, plans or auto runs at once. [Back to the front page](../README.md)

## Tasks of one plan

*Claude Code only.* By default dagents builds one task after the other. Set `executionStrategy` to
`parallel`, or to `ask` to be asked for each plan. It works only in the mode with
[one agent for each task](tasks-and-models.md#agents-or-one-session).

The plan then puts its tasks into waves:

```markdown
**Parallelism:** waves — 1 | 2-4 | 5
```

Tasks 2 to 4 run at once here. Tasks of a wave share no file and use nothing of each other, and each
task says what it waits for in a `**Depends on:**` line. For each wave:

1. Up to three agents build at once, each in a Git worktree of its own.
2. Each task is [reviewed](reviews.md#the-review-of-a-task) as always, then merged. A task whose files
   overlap with one that is already merged is refused.
3. The wave ends with the check that the plan names for it, or with the project's quick
   [gates](project-files.md#gates) for the changed files. If there is neither, nothing runs here. The
   full test suite runs once, at the end.

These run alone: tasks with risk 3, tasks for [other programs](executors.md) and changes of
dependencies. When there is doubt whether two tasks get in each other's way, they run one after the
other. That is always correct, only slower.

After a wave its worktrees are removed, but never by force. One that still holds changes, or that a
program has open, is kept and named.

### When nobody is at the keyboard

Two settings of Claude Code itself help. dagents neither sets nor reads them.

- **Start with `claude --permission-mode auto`.** Otherwise an agent that needs your permission waits
  for you, and the whole wave waits for it. In this mode Claude Code allows ordinary calls and blocks
  risky ones by itself.
- **Set `worktree.baseRef` to `head`** in `~/.claude/settings.json`:

  ```json
  { "worktree": { "baseRef": "head" } }
  ```

  Claude Code makes the worktrees of a wave. Without the setting they start from the default branch on
  the server and lack what you have not pushed: the plan and the tasks before. dagents moves each one
  to the right commit afterwards, but with the setting it starts there. It counts for every worktree
  that Claude Code makes for you.

## The worktree of a plan

A Git worktree is a second folder of the same repository with a branch of its own. With `worktree` at
`ask`, the default, dagents asks whether to use one; `always` makes one, `never` works in your folder on
a new branch.

- **Where:** `.worktrees/` in the project, or `worktrees/` if that exists, or where your instructions
  say. If Git does not ignore the folder yet, dagents adds it to `.gitignore` and commits that.
- **Ignored files:** a new worktree has no files that Git ignores, such as `.env`. Name those you need
  in a file `.worktreeinclude` at the top of the project, in the form of a `.gitignore`: dagents copies
  the ignored files it matches into each worktree and never overwrites one that is there. Claude Code
  does the same for the worktrees that it makes.
- **Its end:** after the merge dagents removes a worktree that it made, and only that. If a program
  still holds the folder open, or if there is another repository or worktree inside, it refuses and
  leaves everything as it was. Close the program or move the folder out, then finish again. Files that
  Git ignores, such as `.env`, go with the worktree, and dagents names them. Its own notes in there move
  to `.dagents/removed-worktrees/` in the project first.
- **No worktree out of a worktree:** when a session already works in one, the cockpit refuses a
  second. Set `guardNestedWorktree` to `false` to allow it.

## Several plans at once

**A workspace** is a worktree that belongs to a whole [roadmap](project-files.md#roadmap) or a list of
larger items, for as long as the work lasts. Its plans are built and finished in it, one at a time,
and merge into its branch, not into `main`.

**A lane** is one more worktree beside the workspace, for one more plan of the same work. dagents
proposes one when the workspace is busy and prints the command that opens it. It starts the new session
by itself only where `tmux` is installed; otherwise you start it with the command it prints. Split the
plans by files: two lanes that change the same files meet again as merge conflicts. The details are in
[workspaces.md](../plugins/dagents/reference/workspaces.md).

## Several auto runs

Each folder of a repository can have one [auto run](sessions.md#auto-run), and several folders can run
at once. `bash <plugin-root>/scripts/auto-run list` shows each run with its phase and its folder, and
`resume --run <id>` takes one up again.

Merges on your machine and commits of specs and plans in the main folder wait for each other.
`bash <plugin-root>/scripts/finish-lock status` says who is at it.

`<plugin-root>` is the folder where Claude Code keeps the plugin, below `~/.claude/plugins/cache/`.
