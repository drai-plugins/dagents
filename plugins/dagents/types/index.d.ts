/** The main session's context against its handoff budget, as last read. */
export type CockpitBudget = {
  /** Input tokens the last main-loop response was answered over. */
  tokens: number
  /** The handoff budget in tokens. */
  limit: number
  /** The model's context window in tokens. */
  window: number
  /** The auto-compaction window from the settings, when one is set. */
  compactWindow: number | null
  /** What the session has cost so far, in US dollars, when the host says. */
  usd: number | null
  /** A plan's last tasks or its final phase in strict mode: past the limit it runs on to finish the plan. */
  isFinishing: boolean
}

/** One rate-limit window as the last response reported it. */
export type CockpitLimit = {
  /** `five_hour`, `seven_day`, or a gateway's `spend_limit`. */
  kind: string
  percent: number
  /** When the window resets, in milliseconds since the epoch. */
  resetsAt: number | null
}

/** The account's limits and the session's spend, from the last measurement. */
export type CockpitUsage = {
  limits: CockpitLimit[]
  /** When the session began, in milliseconds since the epoch. */
  startedAt: number
  /** When these figures were read, in milliseconds since the epoch. */
  readAt: number
}

/** One row of the /context breakdown. */
export type CockpitContextRow = {
  name: string
  tokens: number
}

/** The /context breakdown, estimated locally. */
export type CockpitBreakdown = {
  rows: CockpitContextRow[]
  /** The token count at which auto-compaction runs, when it is on. */
  compactAt: number | null
  /** The estimate's total, all the pane has before a response measures the window. */
  total?: number | null
}

/** One subagent type's runs and tokens this session. */
export type CockpitSeat = {
  seat: string
  runs: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

/** One subagent the session started. */
export type CockpitSpawn = {
  agentId: string
  seat: string
  model: string
  description: string
  /** The name it was spawned with, which TaskStop accepts in place of its id. */
  name?: string
  isDone: boolean
  /** How it ended: null while it runs, `failed` for an aborted, refused or failed end; absent on a record saved before it was kept. */
  outcome?: 'done' | 'failed' | null
  /** When it started, in milliseconds since the epoch. */
  startedAt: number
  /** For a judge seat, the report paths its dispatch, or the prompt file the dispatch points at, named under a state root, as written: the only files it may write. */
  reports?: string[]
  /** For a judge seat, the state roots of the repository's worktrees when it was dispatched. */
  reportRoots?: string[]
}

/** One background shell the session started and has not heard the end of. */
export type CockpitShell = {
  /** The background task's id, as its notification names it. */
  id: string
  command: string
  /** What its call said it does: one line, redacted. Absent when the call gave none, and on a row saved before it was kept. */
  description?: string
  /** When it went to the background, in milliseconds since the epoch. */
  startedAt: number
  /** The subagent whose loop started it; null for the main conversation's, absent on a row saved before it was kept. */
  agentId?: string | null
}

/** Remote Control as the cockpit sees it. */
export type CockpitRemote = {
  /** The remote clients attached now (a phone, the desktop app); a client seeded from the surfaces at the start, before its attach names it, is `isSeeded`. */
  clients: { id: string; surface: string; isSeeded?: boolean }[]
  /** The `/config` row "Enable Remote Control for all sessions": `true`, `false` or `default`. */
  setting: string | null
}

/** One item of the session's todo or task list. */
export type CockpitPlanItem = {
  id: string
  text: string
  status: 'pending' | 'in_progress' | 'completed'
}

/** The working directory's git state. */
export type CockpitRepo = {
  branch: string
  ahead: number
  behind: number
  changed: number
  untracked: number
}

/** A git write the attribution guard refused. */
export type CockpitRefusal = {
  at: number
  tool: string
  line: string
}

/** The account the session runs as, from its .claude.json. */
export type CockpitAccount = {
  email: string | null
  name: string | null
  organization: string | null
  role: string | null
  /** Claude's billing type, such as `stripe_subscription`. */
  billing: string | null
  /** The config directory in `~` form: `~/.claude`, `~/.claude-work`. */
  key: string
  /** The frame color derived from `key`, the same for every session of the account. */
  color: string | null
}

/** Where the session runs, for the status strip's path. */
export type CockpitPlace = {
  cwd: string
  /** The repository's root, when the working directory is in one. */
  root: string | null
  /** The repository's `origin` remote URL, when it has one. */
  remote?: string | null
  home: string | null
}

/** The main loop's model, effort and cache hit rate, as its last request had them. */
export type CockpitEngine = {
  model: string | null
  effort: string | null
  /** The share of the last main turn's input served from the cache, 0 to 1. */
  cache: number | null
  /** The output style the main loop's requests go out with; null for the default style. */
  style: string | null
}

/** What the session is doing now, for the Now row and the state file. */
export type CockpitActivity = {
  /** `waiting` on an approval, `asking` a question, `failed` once a turn ended in an error, `interrupted` once Esc stopped it, `background` once a turn ended with its shells or subagents still running. */
  kind: 'idle' | 'running' | 'waiting' | 'asking' | 'failed' | 'interrupted' | 'background'
  /** When this state began, in milliseconds since the epoch. */
  since: number
  /** When the running turn began. */
  turnStartedAt: number | null
  /** The main loop's request count this turn. */
  step: number
  /** The tool in flight, and the subagent seat running it. */
  tool: string | null
  agent: string | null
  /** What waits on the person, or why the turn failed. */
  detail: string | null
  lastTurnMs: number | null
  endedAt: number | null
  /** Whether a Discord message went out for this state. */
  isSent: boolean
}

/** One task of a dagents run, from its plan and its ledger. */
export type CockpitRunTask = {
  n: number
  title: string
  state: 'pending' | 'assigned' | 'complete' | 'blocked' | 'waiting' | 'deferred'
  /** The fix or review round in flight, "2/5". */
  round: string | null
  seat: string | null
  isClean: boolean
  reason: string | null
  /** What a waiting task asks. */
  question: string | null
}

/** A dagents run as its SDD ledger tells it. */
export type CockpitRun = {
  plan: string | null
  tasks: CockpitRunTask[]
  done: number
  total: number
  isFinished: boolean
  /** Whether the plan file was read; otherwise `total` counts only the tasks the ledger names. */
  isPlanRead: boolean
}

/**
 * What dagents finishing does once the final review is clean, as its
 * `finish-choice` script keeps it (finish.json).
 */
export type CockpitFinish = {
  action: 'merge' | 'pr' | 'keep' | 'wait'
  base: string | null
  /** Set once finishing carried the choice out or you answered the menu. */
  answer: string | null
}

/** A handoff note that starts a next session, as the resume card and band offer it. */
export type CockpitResumeOffer = {
  /** When the note was written, in milliseconds since the epoch: its next-step marker's `at`, else the file's time. */
  at: number
  /** The note's `**Next:**` line. */
  next: string
  /** The note's fenced first prompt; null when it has none, and Resume falls back to resume-execution. */
  prompt: string | null
  /** Whether `next-step --print --handoff` recomputed it; false when the stored note stands in for a failed run. */
  isRechecked: boolean
}

/** A run this cockpit's sessions stopped because its owner was gone: its pane box. */
export type CockpitStoppedRun = {
  id: string
  /** The spec's repository-relative path, as the run file names it. */
  spec: string
  /** The checkout the run works in; null when the file names none. */
  workspace: string | null
  startedAt: string
  /** The box's text rows, the Resume button aside. */
  lines: string[]
}

/** An auto run as its state file says (reference/auto-run.md), for the session it is bound to. */
export type CockpitAutoRun = {
  active: boolean
  phase: string
  /** The stage that is due; any other stored value reads as null. */
  pending: 'clear' | 'resume' | 'switch' | null
  /** The plan's repository-relative path, once attached. */
  plan: string | null
  compactions: number
  resumes: number
  /** Why the run stopped; null while it runs or once it finished. */
  stopped: string | null
  /** The first prompt of the session a clear starts. */
  resumePrompt: string | null
  /** When `auto-run stalled` last ran, in epoch seconds; null before. */
  stalledAt: number | null
  /** The model and effort that session runs on. */
  launch: { model: string; effort: string } | null
  /** The first plugin version mismatch the run recorded: the run's version and the calling one's; null when none. */
  mismatch: { run: string; call: string } | null
}

/** The Discord webhook's state, as the settings view shows it. */
export type CockpitNotifier = {
  /** The webhook URL; never drawn, only masked. */
  url: string | null
  isFromEnv: boolean
  /** The Discord user id that ping messages mention. */
  mention: string | null
  /** The field being edited in the settings view. */
  editing: 'url' | 'mention' | null
  /** Why the last edit was refused. */
  error: string | null
  /** The last send's outcome. */
  last: { at: number; text: string; isError: boolean } | null
}

/** The settings view's own state: the open tab, and what is being typed or confirmed. */
export type CockpitSettingsView = {
  /** The open group; empty opens the first. */
  tab: string
  isHelpShown: boolean
  /** The key whose value is being typed. */
  editing: string | null
  /** Why the typed value was refused. */
  error: string | null
  isConfirmingReset: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'dagents': {
      /** The settings in force, resolved from the settings file; null until read. */
      settings: Record<string, boolean | number | string> | null
      budget: CockpitBudget | null
      usage: CockpitUsage | null
      breakdown: CockpitBreakdown | null
      seats: CockpitSeat[]
      spawns: CockpitSpawn[]
      shells: CockpitShell[]
      remote: CockpitRemote
      plan: CockpitPlanItem[]
      repo: CockpitRepo | null
      refusals: CockpitRefusal[]
      account: CockpitAccount | null
      place: CockpitPlace | null
      engine: CockpitEngine
      /** Rate-limit windows already alerted, as `<kind>@<resetsAt>`. */
      alerted: string[]
      /** The main session's context readings, oldest first, for the trend line. */
      trend: number[]
      /** Whether the pane shows the cockpit or its settings. */
      view: 'cockpit' | 'settings'
      settingsView: CockpitSettingsView
      activity: CockpitActivity
      /** The main session's context at the end of each turn, oldest first, for the forecast. */
      turnTokens: number[]
      run: CockpitRun | null
      finish: CockpitFinish | null
      /** The handoff this session could resume; null when the note starts no next session. */
      resumeOffer: CockpitResumeOffer | null
      /** The handoff time whose offer this session resumed or dismissed. */
      resumeDismissed: number | null
      notifier: CockpitNotifier
      isNudged: boolean
      isPlanSession: boolean
      /** Fast mode is on (reference/fast-mode.md): a `Process: fast` line in this request, or a session-scoped one in force. The seat check and the budget nudge stand down. */
      isFastMode: boolean
      /** A `Process: fast (session)` line is in force: a new request keeps fast mode on until another Process line names a different path. */
      isFastSession: boolean
      /** This session runs a plan: an execution skill ran, an implementer was spawned, or the ledger moved. */
      isRunSession: boolean
      /** The auto run bound to this session, as last read; null without one. */
      autoRun: CockpitAutoRun | null
      /** An active auto run another session owns and whose cockpit no longer beats: the pane names `auto-run stop --stale`. */
      autoRunLeft: boolean
      /** Runs this cockpit's sessions stopped as left by a closed session, oldest first; empty while this session owns an active run. */
      stoppedRuns: CockpitStoppedRun[]
      /** What the session start's settings repair removed, as the pane's notice; null before a report or once the first turn ended. */
      settingsNotice: string | null
      /** The plan file this session last named in a task-brief, task-step or next-step call; null before one. */
      boundPlan: string | null
      /** The session id the cockpit last read every section for; '' when the id could not be read, null before the first read. */
      sessionRead: string | null
    }
  }
}
