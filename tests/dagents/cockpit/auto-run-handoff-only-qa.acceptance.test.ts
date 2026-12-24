import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On, RenderElement, SessionMessage } from 'claude-code'

// An auto run that only hands off, looked at a second time. The cockpit is reached only through the
// engine's events: the files it reads, the scripts/auto-run calls it makes, the commands it runs, the
// prompts it submits and the rows it appends. The script is replaced by its documented behaviour.

const HOME = '/home/me'
const ROOT = '/home/me/code/shop'
const CWD = `${ROOT}/web`
const START = { cwd: CWD, surface: 'terminal', isInteractive: true } as never
const SUMMARY: SessionMessage = { role: 'user', text: 'Summary.', toolUses: [] }
const AUTO = `${ROOT}/.dagents/sdd/auto-run.json`
const CONFIG = `${HOME}/.dagents/config.json`
const WEBHOOK = 'https://discord.com/api/webhooks/123456789012/abcDEF_token-x'
const SENTINEL = (stage: string) => `Stage done.\n\nAuto run: ${stage}`
const PANE = {
  plugin: 'dagents',
  component: 'Pane',
  requestId: 'dagents',
  props: { title: 'Cockpit', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  surface: 'terminal',
} as never
// The cockpit's own periods: a failed stage's retry, the watchdog's tick and the idle time it calls a stall.
const AUTO_RETRY_MS = 5_000
const WATCHDOG_MS = 60_000
const STALL_MS = 180_000

type World = {
  tokens: number
  window: number
  sessionId: string
  files: Record<string, { text: string }>
  /** Every row appended to the session. */
  rows: { type: string; text: string }[]
  prompts: string[]
  compacts: string[]
  commands: string[]
  /** The title of every notification sent to the webhook. */
  notified: string[]
  /** Exit codes by auto-run verb; a verb not listed exits 0. */
  exits: Record<string, number>
  /** Every scripts/auto-run call: the directory it ran in, the words after the session, the exit code. */
  calls: { dir: string; words: string[]; exit: number }[]
}

const runState = (fields: Record<string, unknown> = {}) => ({
  text: JSON.stringify({
    active: true,
    session: 'sess-1',
    phase: 'execute',
    pending: null,
    plan: 'docs/plan.md',
    compactions: 0,
    resumes: 0,
    failures: 0,
    rebind: false,
    setupDue: false,
    stopped: null,
    resumePrompt: null,
    launch: null,
    ...fields,
  }),
})

const stateOf = (w: World) => JSON.parse(w.files[AUTO]!.text) as Record<string, unknown>

function world(on: On, w: World) {
  mock.env(on, { HOME })
  mock.store(on, { notifyUrl: WEBHOOK })
  const clock = mock.clock(on, { now: 1_000_000 })
  const result = (exitCode: number, stdout = '') => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
  on('command.register', () => ({ value: undefined }) as never)
  on('session.start', (_$, e) => e as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: w.tokens, window: w.window }, rateLimits: [], cost: { usd: 1.5 } } }))
  on('settings.read', () => ({ value: { effortLevel: 'xhigh', autoCompactWindow: 800_000 } }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }) as never)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'agent-1' }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_$, e) => {
    w.prompts.push(e.text)
    return { text: e.text }
  })
  on('session.attach', (_$, e) => ({ clientId: e.clientId }))
  on('session.detach', (_$, e) => ({ clientId: e.clientId }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('config.list', () => ({ value: [] }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.panes', () => ({ value: [] }))
  on('session.compact', (_$, e) => {
    w.compacts.push(String(e.trigger))
    return { messages: e.messages ?? [SUMMARY] }
  })
  on('command.run', (_$, e) => {
    w.commands.push(e.args === '' ? e.command : `${e.command} ${e.args}`)
    if (e.command === 'clear') w.sessionId = 'sess-2'
    return { text: '' } as never
  })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('session.id', () => ({ value: w.sessionId }))
  on('session.cwd', () => ({ value: CWD }))
  on('session.repo', () => ({ value: { root: ROOT, remote: null, internal: false, name: null } }))
  on('session.model', () => ({ value: 'claude-opus-5-5[1m]' }))
  on('fs.read', (_$, e) => {
    const file = w.files[e.path]
    if (file !== undefined) return { value: file.text }
    if (e.path === `${HOME}/.claude.json`) {
      return { value: JSON.stringify({ oauthAccount: { emailAddress: 'me@example.com', displayName: 'Me', organizationName: 'Acme', organizationRole: 'admin', billingType: 'stripe_subscription' } }) }
    }
    throw new Error('ENOENT')
  })
  on('fs.stat', (_$, e) => {
    const file = w.files[e.path]
    if (file !== undefined) return { value: { kind: 'file', size: file.text.length, mtimeMs: 2_000_000, isLink: false } }
    if (e.path === ROOT || e.path === CWD) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } }
    throw new Error('ENOENT')
  })
  on('fs.list', (_$, e) => {
    const prefix = `${e.path.replace(/\/$/, '')}/`
    const names = new Set<string>()
    for (const path of Object.keys(w.files)) if (path.startsWith(prefix)) names.add(path.slice(prefix.length).split('/')[0]!)
    if (names.size === 0) throw new Error('ENOENT')
    return { value: [...names].map(name => ({ name, kind: w.files[`${prefix}${name}`] !== undefined ? 'file' : 'dir' })) } as never
  })
  on('fs.write', (_$, e) => {
    w.files[e.path] = { text: e.text }
    return { value: undefined }
  })
  on('http.fetch', (_$, e) => {
    const body = e.init?.body
    const embeds = typeof body === 'string' ? (JSON.parse(body) as { embeds?: { title?: unknown }[] }).embeds : undefined
    if (embeds?.[0]?.title !== undefined) w.notified.push(String(embeds[0].title))
    return { value: { status: 200, ok: true, headers: {}, text: '{"id":"m1"}' } }
  })
  on('session.append', (_$, e, next) => {
    const message = (e as { message?: { type?: string; content?: { type: string; text?: string }[] } }).message
    w.rows.push({ type: message?.type ?? '', text: message?.content?.map(part => part.text ?? '').join('') ?? '' })
    return next(e)
  })
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_$, e) => {
    const argv = e.argv
    const script = argv.findIndex(word => word.endsWith('/scripts/auto-run'))
    if (script > 0) {
      const dir = argv[script - 1]!
      const words = argv.slice(script + 3)
      const verb = words[0] ?? ''
      const exit = AUTO in w.files ? (w.exits[verb] ?? 0) : 3
      w.calls.push({ dir, words, exit })
      if (!(AUTO in w.files)) return result(exit)
      const state = stateOf(w)
      if (exit === 0 && verb === 'rebind') Object.assign(state, { session: words[2], pending: 'resume', rebind: false })
      if (exit === 0 && verb === 'resumed' && state.pending === 'resume') state.pending = null
      if (exit === 0 && verb === 'compacted') state.compactions = Number(state.compactions) + 1
      if (exit === 5 && verb === 'failure') Object.assign(state, { active: false, pending: null, stopped: `2 failures: ${String(words[2])}` })
      w.files[AUTO] = { text: JSON.stringify(state) }
      return result(exit)
    }
    const text = argv.join(' ')
    if (text === 'node --version') return result(0, 'v24.18.0\n')
    const toplevel = /^git -C (.+) rev-parse --show-toplevel$/.exec(text)
    if (toplevel !== null) return result(0, `${toplevel[1]}\n`)
    if (text === 'git rev-parse --show-toplevel') return result(0, `${ROOT}\n`)
    if (text.startsWith('git rev-parse')) return result(0, `${ROOT}/.git\n`)
    return result(0, '# branch.oid abc1234def\n# branch.head main\n')
  })
  on('ui.render', ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    if (e.component === 'PromptHint') return h(Text, {}, e.props.tail ?? '') as RenderElement
    return h(Box, { key: 'engine' }) as RenderElement
  })
  return clock
}

const fresh = (state: { text: string } | null, exits: Record<string, number> = {}, files: Record<string, { text: string }> = {}): World => ({
  tokens: 100_000,
  window: 1_000_000,
  sessionId: 'sess-1',
  files: { ...(state === null ? {} : { [AUTO]: state }), ...files },
  rows: [],
  prompts: [],
  compacts: [],
  commands: [],
  notified: [],
  exits,
  calls: [],
})
const said = (w: World) => w.calls.map(call => call.words.join(' '))
const callsOf = (w: World, verb: string) => w.calls.filter(call => call.words[0] === verb)

/** Lets timers at the current instant fire and their work finish. */
async function settle(clock: ReturnType<typeof world>) {
  for (let i = 0; i < 10; i++) await clock.advance(1)
}

async function begin($: Parameters<TestBody>[0], on: On, w: World) {
  const clock = world(on, w)
  await $.session.start(START)
  await settle(clock)
  return clock
}

const answer = ($: Parameters<TestBody>[0], text: string) =>
  $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' } as never)

// task budget is 300,000, the plan line's limit 450,000 and the final-phase
// limit 680,000.
const ATTENDED_NOTE =
  'dagents: budget: 300k of 300k — handoff. Finish the task in flight through its completion line, then hand off with the dagents handoff skill. Start no new task.'
const PLAN_OF_FIVE = `# Plan\n\n${[1, 2, 3, 4, 5].map(n => `### Task ${n}: Step ${n}\n`).join('\n')}`
const ledgerOf = (done: number) =>
  [
    '# SDD ledger — plan: docs/plans/p.md',
    ...Array.from({ length: done }, (_, i) => `Task ${i + 1}: complete (commits a..b, review clean) — done: x; verified: y; remaining: none; discovered: none; assumptions: none`),
  ].join('\n')
// Two of five tasks left: the plan's tail.
const TAIL_FILES = { [`${ROOT}/.dagents/sdd/p/progress.md`]: { text: ledgerOf(3) }, [`${ROOT}/docs/plans/p.md`]: { text: PLAN_OF_FIVE } }
const notes = (w: World) => w.rows.filter(row => row.type === 'user' && row.text.includes('budget:')).map(row => row.text)
const bash = ($: Parameters<TestBody>[0]) => $.tool.call({ tool: 'Bash', command: 'ls' })
const skill = ($: Parameters<TestBody>[0], name: string) => $.tool.call({ tool: 'Skill', skill: `dagents:${name}` })
const at = async ($: Parameters<TestBody>[0], w: World, tokens: number) => {
  w.tokens = tokens
  await bash($)
}
// Fast mode: a `Process: fast` line the main session writes after the current prompt.
const goFast = async ($: Parameters<TestBody>[0]) => {
  await $.turn.start({ text: 'Fix the typo in the README.', turnId: 'fast-1' })
  await $.session.append({ message: { type: 'assistant', role: 'assistant', content: [{ type: 'text', text: 'Process: fast — a one-line fix' }] }, door: 'response', origin: { kind: 'model' }, uuid: 'fm-1' } as never)
}
const budgeted = (run: { text: string } | null, config: Record<string, unknown> = {}, files: Record<string, { text: string }> = {}): World =>
  fresh(run, {}, { ...files, [CONFIG]: { text: JSON.stringify({ handoffTokens: 300_000, ...config }) } })

const PHASES = ['spec', 'plan', 'execute', 'final', 'finish'] as const
const planOf = (phase: string) => (phase === 'spec' ? null : 'docs/plan.md')

describe('a turn ending on Auto run: clearing', () => {
  for (const phase of PHASES)
    test(`clears the session, rebinds the run and submits the handoff's first prompt (${phase})`, async ($, on) => {
      const w = fresh(runState({ phase, plan: planOf(phase), pending: 'clear', rebind: true, resumePrompt: 'FIRST PROMPT' }))
      const clock = await begin($, on, w)
      await answer($, SENTINEL('clearing'))
      await settle(clock)
      expect(w.commands).toEqual(['clear'])
      expect(callsOf(w, 'rebind')).toHaveLength(1)
      expect(callsOf(w, 'rebind')[0]!.words.join(' ')).toBe('rebind --to sess-2 --run legacy')
      expect(w.prompts).toEqual(['FIRST PROMPT'])
      expect(stateOf(w).session).toBe('sess-2')
    })
})

describe('compactions', () => {
  for (const pending of [null, 'clear', 'switch', 'resume'])
    for (const trigger of ['auto', 'manual', 'pane'] as const)
      test(`a compaction of the run's session is booked once and nothing follows (pending ${pending ?? 'none'}, ${trigger})`, async ($, on) => {
        const w = fresh(runState({ pending }))
        const clock = await begin($, on, w)
        if (trigger === 'pane') {
          const ui = await $.ui.mount(PANE)
          await ui.press({ key: 'pane-compact' })
        } else await $.session.compact({ trigger, messages: [SUMMARY] })
        await settle(clock)
        expect(callsOf(w, 'compacted')).toHaveLength(1)
        expect(stateOf(w).pending).toBe(pending)
        const made = w.calls.length
        await clock.advance(60_000)
        await settle(clock)
        expect(w.calls).toHaveLength(made)
        expect(w.prompts).toEqual([])
        expect(w.commands).toEqual([])
        expect(w.compacts).toHaveLength(1)
      })

  for (const phase of PHASES)
    test(`a turn ending on Auto run: compacting schedules no stage and calls no compaction (${phase})`, async ($, on) => {
      const w = fresh(runState({ phase, plan: planOf(phase) }))
      const clock = await begin($, on, w)
      const before = w.calls.length
      await answer($, SENTINEL('compacting'))
      await settle(clock)
      await clock.advance(60_000)
      await settle(clock)
      expect(w.compacts).toEqual([])
      expect(w.commands).toEqual([])
      expect(callsOf(w, 'compacted')).toEqual([])
      expect(w.calls.slice(before).filter(call => call.words[0] !== 'stalled' && call.words[0] !== 'total')).toEqual([])
      expect(w.prompts.filter(text => !/^The auto run stalled: /.test(text))).toEqual([])
    })
})

describe('a run file from before the change', () => {
  for (const pending of ['compact', 'after-compact', 'handoff'])
    test(`the cockpit schedules no stage and prints the pane line (pending ${pending}, regime high)`, async ($, on) => {
      const w = fresh(runState({ pending, regime: 'high' }))
      const clock = await begin($, on, w)
      const ui = await $.ui.mount(PANE)
      await settle(clock)
      expect(await ui.find({ type: 'Text', text: /Auto run · execute · 0 compactions · 0 resumes/ })).toBeDefined()
      await clock.advance(30_000)
      await settle(clock)
      expect(w.compacts).toEqual([])
      expect(w.commands).toEqual([])
      expect(callsOf(w, 'compacted')).toEqual([])
      expect(w.prompts).toEqual([])
    })
})

describe("the pane's run line", () => {
  for (const [phase, compactions, resumes] of [['spec', 0, 0], ['final', 2, 3], ['execute', 7, 4]] as const)
    test(`reads Auto run · ${phase} · ${compactions} compactions · ${resumes} resumes`, async ($, on) => {
      const w = fresh(runState({ phase, plan: planOf(phase), compactions, totals: { resumes } }))
      const clock = await begin($, on, w)
      const ui = await $.ui.mount(PANE)
      await settle(clock)
      expect(await ui.find({ type: 'Text', text: new RegExp(`Auto run · ${phase} · ${compactions} compactions · ${resumes} resumes`) })).toBeDefined()
    })
})

describe("a run's handoff note", () => {
  const limits = [['execute', 300_000], ['plan', 450_000], ['spec', 450_000]] as const
  for (const [phase, limit] of limits)
    test(`one handoff note at the limit of the phase line, none again until the size has been below it (${phase})`, async ($, on) => {
      const w = budgeted(runState({ phase, plan: planOf(phase) }))
      await begin($, on, w)
      await at($, w, limit - 1)
      expect(notes(w)).toEqual([])
      await at($, w, limit)
      expect(notes(w)).toHaveLength(1)
      expect(notes(w)[0]).toContain('§Clears')
      expect(notes(w)[0]).toMatch(/handoff/)
      await at($, w, limit + 20_000)
      await bash($)
      expect(notes(w)).toHaveLength(1)
      await at($, w, limit - 1)
      expect(notes(w)).toHaveLength(1)
      await at($, w, limit)
      expect(notes(w)).toHaveLength(2)
    })

  // dagents has no hard limit and, in strict mode, no handoff in its final line or its tail.
  for (const [name, fields, files] of [
    ['final phase', { phase: 'final', plan: 'docs/plans/p.md' }, {}],
    ['finish phase', { phase: 'finish', plan: 'docs/plans/p.md' }, {}],
    ['execute, two tasks left', { phase: 'execute', plan: 'docs/plans/p.md' }, TAIL_FILES],
  ] as const)
    test(`no note where the line never says handoff (${name})`, async ($, on) => {
      const w = budgeted(runState(fields), {}, files)
      await begin($, on, w)
      await skill($, 'executing-plans')
      for (const tokens of [300_000, 360_000, 450_000, 700_000]) await at($, w, tokens)
      expect(notes(w)).toEqual([])
    })

  for (const [name, config, mode] of [['fast mode', {}, 'fast'], ['no skill run', {}, 'none'], ['nudgeModel off', { nudgeModel: false }, 'skill']] as const)
    test(`the note is sent in any mode (${name})`, async ($, on) => {
      const w = budgeted(runState(), config)
      await begin($, on, w)
      if (mode === 'skill') await skill($, 'executing-plans')
      if (mode === 'fast') {
        await skill($, 'brainstorming')
        await goFast($)
      }
      await at($, w, 300_000)
      expect(notes(w)).toHaveLength(1)
    })

  for (const phase of PHASES)
    test(`no note names a compaction (${phase})`, async ($, on) => {
      const w = budgeted(runState({ phase, plan: planOf(phase) }))
      await begin($, on, w)
      for (const tokens of [290_000, 300_000, 360_000, 450_000, 700_000]) await at($, w, tokens)
      for (const text of notes(w)) expect(text).not.toMatch(/compact/i)
    })
})

describe('an attended session', () => {
  test('the attended handoff note is what it was', async ($, on) => {
    const w = budgeted(null)
    await begin($, on, w)
    await skill($, 'executing-plans')
    await at($, w, 299_999)
    expect(notes(w)).toEqual([])
    await at($, w, 300_000)
    expect(notes(w)).toEqual([ATTENDED_NOTE])
    await at($, w, 320_000)
    expect(notes(w)).toEqual([ATTENDED_NOTE])
  })

  test('an attended session in fast mode gets no note', async ($, on) => {
    const w = budgeted(null)
    await begin($, on, w)
    await skill($, 'brainstorming')
    await goFast($)
    await at($, w, 300_000)
    await bash($)
    expect(notes(w)).toEqual([])
  })

  test('an attended session books and prompts nothing for a compaction', async ($, on) => {
    const w = budgeted(null)
    const clock = await begin($, on, w)
    await $.session.compact({ trigger: 'auto', messages: [SUMMARY] })
    await settle(clock)
    await clock.advance(60_000)
    await settle(clock)
    expect(w.prompts).toEqual([])
    expect(w.calls).toEqual([])
  })
})
