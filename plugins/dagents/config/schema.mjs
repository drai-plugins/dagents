// Every dagents setting: its type, default, the settings-view group and text,
// and where it is stored. An ES module rather than JSON because a Claude Code
// mod imports only code files; the cockpit, scripts/lib/dagents-config.mjs and
// scripts/check.mjs all import it. Values live in
// ~/.dagents/config.json, whose `darkmem` key is reserved: no setting takes
// that name.
//
// The groups are the settings view's tabs, in the order they first appear here.
// label is the row's label there (at most 16 characters); unit and zero say how
// a number reads (`k` is thousands of tokens, zero the word shown at 0).
// enforcedBy names what obeys a workflow key: `script`, the script that already
// makes the decision, or `skill`, through the `dagents-config workflow` line.
// keepDefault writes the key even at its default, for a key whose absence
// means something of its own. values on a string makes it a list: names from
// values, in any case, separated by commas or spaces, as the cockpit reads it.
// A value as ~/.dagents/config.json must hold it: exactly the setting's type.
// scripts/lib/dagents-config.mjs and the cockpit's config.ts both call this, so
// the two readers cannot disagree about what the file may contain.
export function isValidValue(spec, value) {
  switch (spec.type) {
    case "boolean": return typeof value === "boolean";
    case "number":
      if (typeof value !== "number" || !Number.isInteger(value)) return false;
      // A floor leaves 0 as the one value below it: "unset".
      if (spec.floor !== undefined) return value === 0 || (value >= spec.floor && (spec.max === undefined || value <= spec.max));
      return (spec.min === undefined || value >= spec.min) && (spec.max === undefined || value <= spec.max);
    case "enum": return typeof value === "string" && (spec.values ?? []).includes(value);
    case "string":
      return typeof value === "string"
        && (spec.values === undefined || value.split(/[\s,]+/).every(name => name === "" || spec.values.includes(name.toLowerCase())));
    default: return false;
  }
}

// A list setting's names split into those its values know and the rest, or
// undefined when the setting is no list or the value no string.
export function listNames(spec, value) {
  const allowed = spec.values;
  if (spec.type !== "string" || allowed === undefined || typeof value !== "string") return undefined;
  const names = value.split(/[\s,]+/).filter(name => name !== "");
  return {
    known: names.map(name => name.toLowerCase()).filter(name => allowed.includes(name)),
    unknown: names.filter(name => !allowed.includes(name.toLowerCase())),
  };
}

// What a dagents key reads from the settings file: the stored value when it
// fits, the default when the file lacks the key. A list naming an unknown name
// keeps the names it knows, since the default would bring back every name the
// empty list stands for; a notifyOn written but mistyped ("off") reads none,
// since the default set would post to Discord what was meant to stay private;
// anything else reads the default. Both readers call it and say their own warning.
export function resolveStored(key, spec, file) {
  const stored = file[key];
  if (isValidValue(spec, stored)) return stored;
  if (!Object.prototype.hasOwnProperty.call(file, key)) return spec.default;
  const list = listNames(spec, stored);
  if (list !== undefined && list.known.length > 0) return list.known.join(",");
  return key === "notifyOn" ? "none" : spec.default;
}

// Keys the schema once had and dropped. `dagents-config repair --auto` removes
// them at session start without asking, which is safe only because a retired
// name is never reused as a setting.
export const RETIRED = ["darkmemEnabled", "density", "documentStore", "progressSource"];

export default {
  openAtStart: {
    type: 'boolean', default: true, group: 'Cockpit', target: 'dagents',
    label: 'Show at start', title: 'Open the pane at session start',
    description: 'Open the cockpit when a session starts, once the terminal is 144 columns wide (110 after the first time). /dagents:cockpit opens it at any width.',
  },
  layout: {
    type: 'enum', values: ['auto', 'full', 'compact'], default: 'auto', group: 'Cockpit', target: 'dagents',
    label: 'Layout', title: 'Pane layout',
    description: 'auto: the full pane beside the transcript, the band above the prompt. full: always the full pane. compact: the minimized box by the prompt; Minimize sets it, Expand leaves it.',
  },
  sections: {
    type: 'string', values: ['account', 'context', 'usage', 'shells', 'agents', 'plan', 'repo', 'guard'], default: '', group: 'Cockpit', target: 'dagents',
    label: 'Sections', title: 'Pane sections',
    description: 'Which sections the full pane shows, in the order turned on. The last one left stays on.',
  },
  collapsed: {
    type: 'string', values: ['account', 'context', 'usage', 'shells', 'agents', 'plan', 'repo', 'guard'], default: '', group: 'Cockpit', target: 'dagents',
    label: 'Collapsed', title: 'Collapsed sections',
    description: 'Sections drawn as their title row only.',
  },
  breakdownRows: {
    type: 'number', default: 6, min: 0, max: 12, step: 1, zero: 'hidden', group: 'Cockpit', target: 'dagents',
    label: 'Context rows', title: 'Context breakdown rows',
    description: 'How many /context categories the Context section lists, largest first, up to 12. 0 hides the breakdown.',
  },
  guardAttribution: {
    type: 'boolean', default: true, group: 'Cockpit', target: 'dagents',
    label: 'AI attribution', title: 'Keep AI attribution out of git',
    description: 'Drop the commit trailer and pull request footer Claude Code asks for, and refuse commits and pull requests that still carry AI attribution.',
  },
  guardNestedWorktree: {
    type: 'boolean', default: true, group: 'Cockpit', target: 'dagents',
    label: 'Nested worktrees', title: 'Refuse a worktree inside a worktree',
    description: 'Refuse git worktree add and EnterWorktree with no path while the session is in a linked worktree; dagents review trees (--detach) pass.',
  },
  bandLine1: {
    type: 'string', values: ['dir', 'git', 'model', 'effort', 'style', 'turn', 'run', 'agents', 'shells', 'ctx', 'cache', 'cost', '5h', '7d', 'time', 'none'], default: '', group: 'Minimized', target: 'dagents',
    label: 'Line 1', title: 'Minimized band: line 1',
    description: 'What the minimized band\'s first line shows, in the order turned on. A segment turned on here leaves line 2; none on hides the line.',
  },
  bandLine2: {
    type: 'string', values: ['dir', 'git', 'model', 'effort', 'style', 'turn', 'run', 'agents', 'shells', 'ctx', 'cache', 'cost', '5h', '7d', 'time', 'none'], default: '', group: 'Minimized', target: 'dagents',
    label: 'Line 2', title: 'Minimized band: line 2',
    description: 'What the minimized band\'s second line shows, in the order turned on. A segment turned on here leaves line 1; none on hides the line.',
  },
  handoffTokens: {
    type: 'number', default: 0, min: 0, max: 2_000_000, step: 50_000, unit: 'k', zero: 'auto', env: 'DAGENTS_BUDGET', group: 'Context', target: 'dagents',
    label: 'Handoff budget', title: 'Handoff budget (tokens)',
    description: "Context size at which the cockpit and the budget scripts say hand off. 0 follows dagents's rule: 93% of the smaller of autoCompactWindow and the model's window, minus 140,000, and never below a fifth of that window. An auto run hands off at the same budget and never compacts on its own account. DAGENTS_BUDGET overrides it; relaxed handoff mode ignores it.",
  },
  handoffMode: {
    type: 'enum', values: ['strict', 'relaxed'], default: 'strict', enforcedBy: 'script', group: 'Context', target: 'dagents',
    label: 'Handoff mode', title: 'Handoff mode',
    description: 'strict hands off at the handoff budget, except that a plan\'s last two tasks and its final phase run past it to finish the plan. relaxed measures every task against the final-phase limit, 85% of the window, and the handoff budget then has no effect.',
  },
  warnAt: {
    type: 'number', default: 80, min: 1, max: 99, step: 5, unit: '%', group: 'Context', target: 'dagents',
    label: 'Warn at', title: 'Warn at (% of the handoff budget)',
    description: 'Where Hand off takes the accent color, as a share of the handoff budget, 1 to 99.',
  },
  nudgeModel: {
    type: 'boolean', default: true, group: 'Context', target: 'dagents',
    label: 'Handoff note', title: 'Tell the model at the budget',
    description: 'In a session running dagents, add one note to the conversation when the main session crosses its handoff budget.',
  },
  autoCompactWindow: {
    type: 'number', default: 0, min: 0, floor: 100_000, max: 1_000_000, step: 50_000, unit: 'k', zero: 'unset', group: 'Context', target: 'claude',
    label: 'Auto-compact at', title: "Claude's auto-compaction window (tokens)",
    description: "Claude's autoCompactWindow: 0 leaves it unset, else 100,000 to 1,000,000. Stored in Claude's settings file; applies from the next session.",
  },
  autoCompactEnabled: {
    type: 'boolean', default: true, group: 'Context', target: 'claude',
    label: 'Auto-compact', title: "Claude's auto-compaction",
    description: "Claude's autoCompactEnabled. Stored in Claude's settings file; applies from the next session.",
  },
  codexLane: {
    type: 'boolean', default: true, enforcedBy: 'script', group: 'Workflow', target: 'dagents',
    label: 'Codex tasks', title: 'Give tasks to Codex',
    description: 'Give plan tasks to Codex when its gate passes. Off keeps every task on Claude.',
  },
  codexReview: {
    type: 'boolean', default: false, enforcedBy: 'script', group: 'Workflow', target: 'dagents',
    label: 'Codex reviews', title: 'Let Codex review',
    description: 'On lets Codex take review seats when its gate passes. Off, the default, keeps every review on Claude; /codex:review or /codex:adversarial-review runs a Codex review on demand.',
  },
  agyLane: {
    type: 'boolean', default: true, enforcedBy: 'script', group: 'Workflow', target: 'dagents',
    label: 'Agy tasks', title: 'Give tasks to Antigravity',
    description: 'Give plan tasks to the Antigravity CLI (agy) when its gate passes. Off keeps those tasks on Claude or Codex.',
  },
  lensCap: {
    type: 'number', default: 4, min: 0, max: 9, step: 1, zero: 'off', env: 'DAGENTS_LENS_CAP', enforcedBy: 'script', group: 'Workflow', target: 'dagents',
    label: 'Review lenses', title: 'Final-review lens cap',
    description: 'How many specialist review lenses the final review runs at most, highest priority first. 0 turns them off. DAGENTS_LENS_CAP overrides it.',
  },
  lensMinorFrom: {
    type: 'number', default: 20, min: 0, max: 500, step: 5, zero: 'off', env: 'DAGENTS_LENS_MINOR_FROM', enforcedBy: 'script', group: 'Workflow', target: 'dagents',
    label: 'Lens minors', title: 'Lens Minor findings from',
    description: 'The plan size, in tasks, from which final-review lenses also report Minor findings. A smaller plan gets Critical and Important lens findings only. 0 always asks for Minor findings. DAGENTS_LENS_MINOR_FROM overrides it.',
  },
  executionStrategy: {
    type: 'enum', values: ['ask', 'sequential', 'parallel'], default: 'sequential', enforcedBy: 'skill', group: 'Workflow', target: 'dagents',
    label: 'Strategy', title: 'Execution strategy',
    description: 'How a plan executes. sequential, the default, runs one task at a time. parallel and ask take effect only with a subagent Execution line, the default mode; an inline plan is always sequential.',
  },
  executionMode: {
    type: 'enum', values: ['auto', 'inline', 'subagent'], default: 'auto', enforcedBy: 'skill', group: 'Workflow', target: 'dagents',
    label: 'Execution mode', title: 'Execution mode',
    description: 'Who implements plan tasks. auto, the default, and subagent dispatch an implementer per task, with a judge review. inline: the session implements every task, executor tasks excepted.',
  },
  worktree: {
    type: 'enum', values: ['ask', 'always', 'never'], default: 'ask', enforcedBy: 'skill', group: 'Workflow', target: 'dagents',
    label: 'Worktree', title: 'Worktree',
    description: 'Whether work is isolated in a git worktree before it starts. ask keeps the consent question; an auto run asks at the spec review, or at the auto-run offer under autoRun=ask.',
  },
  autoRun: {
    type: 'enum', values: ['on', 'ask', 'off'], default: 'on', enforcedBy: 'skill', group: 'Workflow', target: 'dagents',
    label: 'Auto run', title: 'Unattended runs',
    description: 'on runs the plan, execution, review and finish unattended once you approve the written spec (Claude Code only; off on Codex). ask offers that once the design is approved. off never runs one.',
  },
  autoRunAnswerAfter: {
    type: 'number', default: 30, min: 0, max: 1440, step: 5, unit: 'min', zero: 'off', group: 'Workflow', target: 'dagents', inertWhen: { key: 'autoRun', value: 'off', words: 'no effect while autoRun is off' },
    label: 'Answer after', title: 'Auto run: answer a question after (minutes)',
    description: 'In an auto run, a question still unanswered after this long takes each question\'s recommended option, or its first where none is marked, and the run goes on. 0 waits for you.',
  },
  processBias: {
    type: 'enum', values: ['standard', 'lighter', 'heavier'], default: 'standard', enforcedBy: 'skill', group: 'Process', target: 'dagents',
    label: 'Path bias', title: 'Path bias',
    description: 'How readily a request gets a written spec and plan. lighter resolves doubt to a short in-chat design; heavier resolves it to a spec.',
  },
  fastMode: {
    type: 'enum', values: ['ask', 'always', 'off'], default: 'ask', enforcedBy: 'skill', group: 'Process', target: 'dagents',
    label: 'Fast mode', title: 'Fast mode',
    description: 'Fast mode runs a request the way plain Claude Code would: no spec, plan, reviews or finish menu. ask offers it before brainstorming or debugging a request; always takes it without asking; off never offers it.',
  },
  designApproval: {
    type: 'enum', values: ['sections', 'whole'], default: 'sections', enforcedBy: 'skill', group: 'Process', target: 'dagents',
    label: 'Design approval', title: 'Design approval',
    description: 'sections approves each design section in turn; whole presents the design once with one approval.',
  },
  specReview: {
    type: 'boolean', default: true, enforcedBy: 'skill', group: 'Process', target: 'dagents',
    label: 'Spec review stop', title: 'Stop for spec review',
    description: 'Stop for you to review the written spec before the plan is written. Off goes straight to the plan after the self-review.',
  },
  questionStyle: {
    type: 'enum', values: ['single', 'batched'], default: 'single', enforcedBy: 'skill', group: 'Process', target: 'dagents',
    label: 'Questions', title: 'Clarifying questions',
    description: 'single asks one clarifying question per message; batched asks them all in one message.',
  },
  heavyRun: {
    type: 'enum', values: ['ci', 'local'], default: 'ci', enforcedBy: 'script', group: 'Process', target: 'dagents',
    label: 'Heavy run', title: 'Heavy run',
    description: 'Where a plan\'s heavy checks run. ci pushes the work branch and reads CI\'s verdict, with a local run as the fallback; local never pushes. In an auto run, ci pushes only with the plan\'s Early CI consent.',
  },
  heavyRunSlots: {
    type: 'number', default: 1, min: 1, max: 16, step: 1, enforcedBy: 'script', group: 'Process', target: 'dagents',
    label: 'Heavy slots', title: 'Heavy runs at once',
    description: 'How many full suites, gates and CI mirrors may run on this machine at one time, across every checkout.',
  },
  heavyRunWait: {
    type: 'number', default: 3600, min: 60, max: 86400, step: 60, unit: 's', enforcedBy: 'script', group: 'Process', target: 'dagents',
    label: 'Heavy wait', title: 'Heavy run wait (seconds)',
    description: 'How long a heavy run waits for a free slot before it answers busy.',
  },
  finishAction: {
    type: 'enum', values: ['ask', 'merge', 'pr', 'keep', 'wait'], default: 'ask', enforcedBy: 'script', group: 'Finish', target: 'dagents',
    label: 'When done', title: 'When the work is done',
    description: 'ask asks before the first task. merge, pr or keep skips the question and runs that action as soon as the final review is clean; wait skips it and shows the finish menu then.',
  },
  limitAlertAt: {
    type: 'number', default: 90, min: 0, max: 100, step: 5, unit: '%', zero: 'off', group: 'Notifications', target: 'dagents',
    label: 'Limit alert at', title: 'Discord usage limit alert (%)',
    description: 'Send the Discord limit message once when the 5-hour or 7-day limit crosses this share, again after it resets. 0 turns it off.',
  },
  notifyOn: {
    type: 'string', values: ['ask', 'question', 'done', 'error', 'blocked', 'budget', 'limit', 'task', 'session', 'agent', 'none'], default: '', group: 'Notifications', target: 'dagents',
    label: 'Send on', title: 'Discord: events to send',
    description: 'Which events go to Discord. None on sends nothing.',
  },
  notifyAfter: {
    type: 'number', default: 60, min: 0, max: 3600, step: 15, unit: 's', zero: 'any', group: 'Notifications', target: 'dagents',
    label: 'Done after', title: 'Discord: done after (seconds)',
    description: 'A finished turn is sent only when it ran at least this long. 0 sends every turn.',
  },
  notifyAskAfter: {
    type: 'number', default: 20, min: 0, max: 600, step: 10, unit: 's', group: 'Notifications', target: 'dagents',
    label: 'Ask after', title: 'Discord: approval after (seconds)',
    description: 'An approval or question is sent only when it is still unanswered after this long. 0 sends at once.',
  },
  notifyDetail: {
    type: 'enum', values: ['full', 'brief'], default: 'full', group: 'Notifications', target: 'dagents',
    label: 'Detail', title: 'Discord: detail',
    description: 'full sends command, question and answer excerpts (secrets masked); brief sends titles and figures only.',
  },
};
