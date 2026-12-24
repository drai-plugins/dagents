# Cockpit and settings

Every section of the cockpit, its Discord messages, the guard, and all settings.
[Back to the front page](../README.md)

*Claude Code only.* On Codex there is a [status line](codex.md#a-status-line) instead, and the
[settings](#settings) are kept in a file.

## Opening it

The cockpit opens by itself in the desktop app, and in a terminal once it is 144 columns wide, or 110
after the first time. `/dagents:cockpit` opens it at any width. If Claude Code holds it back, the
command says why. In fullscreen it stands beside the chat, otherwise above the input line.

**Minimize** closes it and leaves a band of two lines above the input line. **Expand** opens it again.
Both are remembered for the next session. In the desktop app the cockpit draws gauges where the
terminal draws bars.

Showing it costs no tokens. It tells Claude something only when you press **Hand off** or **Resume**, when
the budget is reached (one note), when you change a setting that the skills use, and in an auto run.

## The sections

| Section | What it shows |
| --- | --- |
| **Now**, the first line | Running, with time and tool; waiting for your permission; asking you something; idle; failed; or stopped by you, and what still runs |
| **Resumable work** | Work of the last three days that no session has taken up. **Resume** goes on with it |
| **Account** | Who you are signed in as, model and effort, Remote Control, and the folder of the settings. Each settings folder has its own color |
| **Context** | How full the conversation is, where the [budget](sessions.md#the-budget) ends, where Claude Code would compact, about how many turns are left, and what fills it |
| **Usage** | Your 5-hour and 7-day limits, when they reset, whether they last at this pace, and the cost of the session |
| **Shells** | Commands in the background, and for how long |
| **Agents** | Agents that wait for you, work, failed or are done, and the tokens of each kind of agent |
| **Plan** or **Run** | Claude's list of tasks. In a plan of dagents: the tasks done and reviewed, the one in hand, blocked ones with the reason, and how the plan will finish |
| **Repo** | Repository, folder, branch, commits ahead and behind, changed files |
| **Guard** | Whether the guard for commits is on, and what it refused |

On the bar of **Context**, `┃` marks the budget and `┊` the point where Claude Code compacts. On a limit,
`┊` marks how far its time has run: a bar that is past it uses the limit up before it resets.

A section that has nothing to show is left out. Press its title to fold it, and again to open it. While
an [auto run](sessions.md#auto-run) goes on, the cockpit shows its phase and **Stop auto**; a stopped
one gets **Resume run**.

**A turn that left work in the background** shows as `background`, and the Discord message `done` waits
until that work has ended, at most 30 minutes. Programs that run until you stop them, such as a
development server, do not count.

While the cockpit has the keyboard, the underlined letter of a button presses it: `h` hands off, `r`
resumes, `c` compacts, `s` opens the settings, `m` minimizes, `b` goes back.

**How fresh the figures are:** settings every two seconds, Git and the context every ten. While the
cockpit is closed and not minimized, it looks only for work to resume.

## Discord

The cockpit can post to a channel when Claude needs you. Make a webhook in Discord (settings of the
channel, Integrations, Webhooks), copy its address and paste it into the tab **Notifications** of the
settings. There is no command for it, because the address would stay in the conversation. Claude Code
keeps it in the plugin's store, and the cockpit shows only its beginning. The variable
`DAGENTS_NOTIFY_URL` wins over it.

**Send test**, or `/dagents:cockpit notify test`, posts an example. With your Discord user id in
**Mention**, or `/dagents:cockpit notify mention <id>`, you are pinged for what needs you; the rest arrives
silently.

| Event | When | On by default | Pings you |
| --- | --- | --- | --- |
| `ask` | A command waits for your permission longer than `notifyAskAfter` | yes | yes |
| `question` | Claude asks something, or has a plan ready, just as long | yes | yes |
| `done` | A turn ends that ran at least `notifyAfter` | yes | no |
| `error` | A turn fails | yes | yes |
| `blocked` | A task is blocked, or an auto run stops | yes | yes |
| `budget` | The conversation reaches the budget | yes | no |
| `limit` | A usage limit reaches `limitAlertAt` | yes | no |
| `task` | A task is done, or the review of the branch is clean | no | no |
| `session` | The session ends, with the command that resumes it | no | no |
| `agent` | An agent is done | no | no |

**What a message tells the channel:** your computer's name, the repository, the branch, your account and
the `tmux` session. It quotes commands and answers, cut short, with common forms of tokens and passwords
covered. That does not catch every secret. Set `notifyDetail` to `brief` to send no quotes.

A turn that you interrupt sends nothing. In the permission modes `auto`, `bypassPermissions` and
`dontAsk`, waiting for permission sends nothing either.

## The guard for commits

Claude Code asks the model to add lines such as `Co-Authored-By: Claude` to commits and pull requests.
The cockpit removes them, and refuses a commit or a pull request that names an AI as author, says
"Generated with Claude Code" or links to a session. People as co-authors are fine. Set
`guardAttribution` to `false` if you want the lines.

It works while the cockpit's code is loaded, also when the pane is closed. It looks at what Claude does,
not at commits that you or a script make.

## Settings

Open them with `/dagents:cockpit settings`. The keys `1` to `7` change the tab, `i` shows or hides the
explanations and `r`, pressed twice, resets the tab. A value that you changed has a `*`. A value that is
forced from outside, by a variable or a settings file of the project, says so and cannot be changed
there.

They are kept in `~/.dagents/config.json` for all projects. You can edit the file, or run
`bash <plugin-root>/scripts/dagents-config set <name> <value>`:

```json
{ "autoRun": "ask", "finishAction": "pr", "heavyRun": "local" }
```

Your instructions to Claude always win over a setting. No setting takes away your approval before
something is built, except fast mode.

### Cockpit

| Name | Default | What it does |
| --- | --- | --- |
| `openAtStart` | `true` | Opens the cockpit when a session starts |
| `layout` | `auto` | `auto`: full beside the chat, two lines above the input. `full`: always full. `compact`: minimized |
| `sections` | empty | Which sections, in which order: `account`, `context`, `usage`, `shells`, `agents`, `plan`, `repo`, `guard`. Empty shows all |
| `collapsed` | empty | Which of them are folded |
| `breakdownRows` | `6` | How many rows say what fills the context, up to 12 |
| `guardAttribution` | `true` | The guard for commits |
| `guardNestedWorktree` | `true` | Refuses a second [worktree](parallel.md#the-worktree-of-a-plan) when the session is in one |

### Minimized

| Name | Default | What it does |
| --- | --- | --- |
| `bandLine1` | empty | What the first line shows, from `dir`, `git`, `model`, `effort`, `style`, `turn`, `run`, `agents`, `shells`, `ctx`, `cache`, `cost`, `5h`, `7d`, `time`. Empty shows the first nine, `none` hides the line |
| `bandLine2` | empty | The same for the second line. Empty shows `ctx`, `cache`, `cost`, `5h`, `7d` |

### Context

| Name | Default | What it does |
| --- | --- | --- |
| `handoffTokens` | `0` | Your own [budget](sessions.md#the-budget) in tokens. `0` works it out |
| `handoffMode` | `strict` | `relaxed` hands off only at 85% of the window |
| `warnAt` | `80` | At what percent of the budget **Hand off** gets a color |
| `nudgeModel` | `true` | Tells Claude once when the budget is reached |
| `autoCompactWindow` | `0` | Claude Code's own setting, 100,000 to 1,000,000. `0` leaves it unset. From the next session |
| `autoCompactEnabled` | `true` | Claude Code's own setting. From the next session |

### Workflow

| Name | Default | What it does |
| --- | --- | --- |
| `codexLane` | `true` | Codex may [build tasks](executors.md) |
| `codexReview` | `false` | Codex [reviews](reviews.md#reviews-by-codex) |
| `agyLane` | `true` | The Antigravity CLI may [build tasks](executors.md) |
| `lensCap` | `4` | How many specialists review the branch at most, 0 to 9 |
| `lensMinorFrom` | `20` | From how many tasks on they also report small things. `0` for always |
| `executionStrategy` | `sequential` | `parallel` builds [tasks side by side](parallel.md), `ask` asks for each plan |
| `executionMode` | `auto` | `auto` and `subagent`: an agent for each task. `inline`: [the session builds](tasks-and-models.md#agents-or-one-session) |
| `worktree` | `ask` | `always` or `never` work in a [worktree](parallel.md#the-worktree-of-a-plan) |
| `autoRun` | `on` | `ask` offers an [auto run](sessions.md#auto-run) after the design, `off` never |
| `autoRunAnswerAfter` | `30` | Minutes until an auto run answers a question by itself. `0` waits for you |

### Process

| Name | Default | What it does |
| --- | --- | --- |
| `processBias` | `standard` | In doubt, `lighter` takes a short design in the chat and `heavier` a written spec |
| `fastMode` | `ask` | `always` takes [fast mode](sessions.md#fast-mode) without a question, `off` never offers it |
| `designApproval` | `sections` | `whole` shows the design at once and not in parts. No effect with `autoRun` at `on` |
| `specReview` | `true` | Stops for you to read the spec. With `autoRun` at `on` it always does |
| `questionStyle` | `single` | `batched` asks all questions in one message |
| `heavyRun` | `ci` | Where [the long tests](sessions.md#the-long-test-run) run. `local` never pushes |
| `heavyRunSlots` | `1` | How many long test runs at once on this computer, 1 to 16 |
| `heavyRunWait` | `3600` | How many seconds one waits for its turn |

### Finish

| Name | Default | What it does |
| --- | --- | --- |
| `finishAction` | `ask` | `merge`, `pr` or `keep` do that at the end without a question. `wait` asks at the end |

### Notifications

| Name | Default | What it does |
| --- | --- | --- |
| `limitAlertAt` | `90` | At what percent of a usage limit a message goes out. `0` for never |
| `notifyOn` | empty | Which [events](#discord). Empty sends the default ones, `none` sends nothing |
| `notifyAfter` | `60` | How many seconds a turn runs before `done` is sent |
| `notifyAskAfter` | `20` | How many seconds something waits for you before a message goes out |
| `notifyDetail` | `full` | `brief` sends no quotes of commands and answers |

A change of the cockpit holds at once. One that the skills use reaches a running session when you close
the settings; the two of Claude Code hold from its next session.
