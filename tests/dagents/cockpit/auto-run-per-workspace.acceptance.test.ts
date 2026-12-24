import { describe, expect, mock, test } from 'claude-code/testing'
import type { On, RenderElement } from 'claude-code'

// One auto run per execution workspace. The
// cockpit is reached only through the engine's events: the files it reads (the run
// directory's run files, the sessions' heartbeats, the ledgers), the
// scripts/auto-run calls it makes, the commands it runs and the prompts it
// submits. The script is simulated by its documented behaviour: `clear` marks
// the caller's run as waiting for its next session and `rebind --to ID --run
// RUN` binds the run RUN to ID, exiting 4 unless that run is active and waiting.

const HOME = '/home/me'
const PRIMARY = '/home/me/code/shop'
const RUNS = `${PRIMARY}/.dagents/sdd/auto-run`
const BEATS = `${HOME}/.claude/dagents/sessions/cockpit`
const START = { cwd: `${PRIMARY}/web`, surface: 'terminal', isInteractive: true } as never
const PANE = {
  plugin: 'dagents',
  component: 'Pane',
  requestId: 'dagents',
  props: { title: 'Cockpit', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  surface: 'terminal',
} as never
const PROMPT = 'Execute docs/dagents/plans/p1.md with dagents:executing-plans.'

type Files = Record<string, { text: string; mtimeMs?: number }>
type World = {
  files: Files
  sessionId: string
  commands: string[]
  prompts: string[]
  /** Every scripts/auto-run call, after the script's path. */
  autoRuns: string[]
}

const SIGNED_IN = { oauthAccount: { emailAddress: 'me@example.com', displayName: 'Me', organizationName: 'Acme', organizationRole: 'admin', billingType: 'stripe_subscription' } }
const OK = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

const runBody = (id: string, fields: Record<string, unknown>) =>
  JSON.stringify({
    active: true,
    session: 'sess-1',
    runId: id,
    phase: 'execute',
    regime: 'normal',
    pending: null,
    plan: 'docs/dagents/plans/p1.md',
    compactions: 0,
    resumes: 0,
    stopped: null,
    resumePrompt: null,
    launch: null,
    rebind: false,
    startedAt: '2026-11-29T10:00:00Z',
    ...fields,
  })
const runFile = (id: string, fields: Record<string, unknown>): Files => ({ [`${RUNS}/${id}.json`]: { text: runBody(id, fields), mtimeMs: 1 } })
const stateOf = (w: World, id: string) => JSON.parse(w.files[`${RUNS}/${id}.json`]!.text) as Record<string, unknown>

function world(on: On, w: World) {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', (_$, e) => ({ value: undefined }) as never)
  on('session.start', (_$, e) => e as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 284_000, window: 650_000 }, rateLimits: [], cost: { usd: 1.5 } } }))
  on('settings.read', () => ({ value: { effortLevel: 'xhigh' } }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }))
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_$, e) => {
    w.prompts.push(e.text)
    return { text: e.text }
  })
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('session.attach', (_$, e) => ({ clientId: e.clientId }))
  on('session.detach', (_$, e) => ({ clientId: e.clientId }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('config.list', () => ({ value: [] }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }) as never)
  on('session.compact', (_$, e) => ({ messages: e.messages ?? [{ role: 'user', text: 'Summary.', toolUses: [] }] }))
  on('command.run', (_$, e) => {
    w.commands.push(e.args === '' ? `/${e.command}` : `/${e.command} ${e.args}`)
    if (e.command === 'clear') w.sessionId = 'sess-2'
    return { text: '' } as never
  })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('process.run', (_$, e) => {
    const argv = e.argv.join(' ')
    const script = '/scripts/auto-run '
    if (argv.includes(script)) {
      const call = argv.slice(argv.indexOf(script) + script.length)
      w.autoRuns.push(call)
      const words = call.split(' ')
      const session = words[1] ?? ''
      const word = words[2] ?? ''
      let exitCode = 0
      if (word === 'clear') {
        for (const [path, file] of Object.entries(w.files)) {
          const state = JSON.parse(file.text) as Record<string, unknown>
          if (path.startsWith(`${RUNS}/`) && state.active === true && state.session === session) {
            w.files[path] = { text: JSON.stringify({ ...state, pending: 'clear', rebind: true }), mtimeMs: (file.mtimeMs ?? 0) + 1 }
          }
        }
      }
      if (word === 'rebind') {
        const to = words[words.indexOf('--to') + 1] ?? ''
        const id = words[words.indexOf('--run') + 1] ?? ''
        const path = `${RUNS}/${id}.json`
        const state = w.files[path] === undefined ? null : (JSON.parse(w.files[path]!.text) as Record<string, unknown>)
        if (state === null || state.active !== true || state.rebind !== true) exitCode = 4
        else w.files[path] = { text: JSON.stringify({ ...state, session: to, rebind: false, pending: 'resume', regime: 'normal' }), mtimeMs: (w.files[path]!.mtimeMs ?? 0) + 1 }
      }
      if (word === 'resumed') {
        for (const [path, file] of Object.entries(w.files)) {
          const state = JSON.parse(file.text) as Record<string, unknown>
          if (path.startsWith(`${RUNS}/`) && state.session === session && state.pending === 'resume') {
            w.files[path] = { text: JSON.stringify({ ...state, pending: null }), mtimeMs: (file.mtimeMs ?? 0) + 1 }
          }
        }
      }
      return { value: { ...OK, exitCode } }
    }
    if (argv === 'node --version') return { value: { ...OK, stdout: 'v24.18.0\n' } }
    const common = `${PRIMARY}/.git`
    const toplevel = /^git -C (.+) rev-parse --show-toplevel$/.exec(argv)
    if (toplevel !== null) {
      const isTree = `${toplevel[1]}/.git` === common
      return { value: { ...OK, exitCode: isTree ? 0 : 128, stdout: isTree ? `${toplevel[1]}\n` : '' } }
    }
    if (argv === 'git rev-parse --show-toplevel') return { value: { ...OK, stdout: `${PRIMARY}\n` } }
    if (argv === 'git worktree list --porcelain') return { value: { ...OK, stdout: `worktree ${PRIMARY}\nHEAD 1234567\nbranch refs/heads/main\n` } }
    const stdout = argv === 'hostname' ? 'devbox\n' : argv.startsWith('git rev-parse') ? `${common}\n` : '# branch.oid abc1234def\n# branch.head main\n'
    return { value: { ...OK, stdout } }
  })
  on('session.id', () => ({ value: w.sessionId }))
  on('fs.stat', (_$, e) => {
    const file = w.files[e.path]
    if (file === undefined) throw new Error('ENOENT')
    return { value: { kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs ?? 0, isLink: false } }
  })
  on('fs.list', (_$, e) => {
    const prefix = `${e.path}/`
    const names = new Set(
      Object.keys(w.files)
        .filter(path => path.startsWith(prefix))
        .map(path => path.slice(prefix.length).split('/')[0] ?? ''),
    )
    if (names.size === 0) throw new Error('ENOENT')
    return { value: [...names].map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.write', (_$, e) => {
    w.files[e.path] = { text: e.text, mtimeMs: 2 }
    return { value: undefined }
  })
  on('fs.exists', (_$, e) => ({ value: e.path in w.files }))
  on('fs.read', (_$, e) => {
    const file = w.files[e.path]
    if (file !== undefined) return { value: file.text }
    if (e.path === `${HOME}/.claude.json`) return { value: JSON.stringify(SIGNED_IN) }
    throw new Error('ENOENT')
  })
  on('session.cwd', () => ({ value: `${PRIMARY}/web` }))
  on('session.repo', () => ({ value: { root: PRIMARY, remote: null, internal: false, name: null } }))
  on('session.model', () => ({ value: 'claude-opus-5-5[1m]' }))
  on('http.fetch', () => ({ value: { status: 200, ok: true, headers: {}, text: '{"id":"m1"}' } }))
  on('ui.panes', () => ({ value: [{ id: 'dagents', title: 'Cockpit', isShown: true, isFocused: false, isPlaced: true }] }))
  on('session.append', (_$, e, next) => next(e))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.render', ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    if (e.component === 'PromptHint') return h(Text, {}, e.props.tail ?? '') as RenderElement
    return h(Box, { key: 'engine' }) as RenderElement
  })
  return clock
}

/** Lets timers at the current instant fire and their work finish. */
async function settle(clock: ReturnType<typeof world>) {
  for (let i = 0; i < 10; i++) await clock.advance(1)
}

const fresh = (files: Files, sessionId: string): World => ({ files, sessionId, commands: [], prompts: [], autoRuns: [] })

describe('several live runs in one repository', () => {
  const LEDGER = (plan: string) => `# SDD ledger — plan: ${plan}\nTask 1: implementer dagents:impl-sonnet-low (assigned; base abc1234)\n`
  const PLAN = '# Plan\n\n### Task 1: Add the helpers\n\n### Task 2: Draw the card\n'
  for (const [session, own, other, shown, hidden] of [
    ['sess-1', 'a', 'b', /Auto run · execute · 1 compaction · 0 resumes/, /Auto run · plan /],
    ['sess-2', 'b', 'a', /Auto run · plan · 2 compactions · 0 resumes/, /Auto run · execute /],
  ] as const)
    test(`the pane of ${session} shows its own run's phase and plan among two live runs`, async ($, on) => {
      const w = fresh(
        {
          ...runFile('100-1-1', { session: 'sess-1', phase: 'execute', plan: 'docs/dagents/plans/a.md', compactions: 1 }),
          ...runFile('200-2-2', { session: 'sess-2', phase: 'plan', plan: 'docs/dagents/plans/b.md', compactions: 2 }),
          [`${BEATS}/sess-1`]: { text: '990\n' },
          [`${BEATS}/sess-2`]: { text: '990\n' },
          [`${PRIMARY}/.dagents/sdd/a/progress.md`]: { text: LEDGER('docs/dagents/plans/a.md'), mtimeMs: 2_000_000 },
          [`${PRIMARY}/.dagents/sdd/b/progress.md`]: { text: LEDGER('docs/dagents/plans/b.md'), mtimeMs: 2_000_000 },
          [`${PRIMARY}/docs/dagents/plans/a.md`]: { text: PLAN },
          [`${PRIMARY}/docs/dagents/plans/b.md`]: { text: PLAN },
        },
        session,
      )
      const clock = world(on, w)
      await $.session.start(START)
      // The session works on its run's plan: the workflow's scripts name it.
      await $.tool.call({ tool: 'Bash', command: `bash scripts/task-brief docs/dagents/plans/${own}.md 1` })
      await settle(clock)
      const ui = await $.ui.mount(PANE)
      expect(await ui.find({ type: 'Text', text: shown })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: hidden })).toBeUndefined()
      expect(await ui.find({ type: 'Text', text: `plan docs/dagents/plans/${own}.md` })).toBeDefined()
      expect(await ui.find({ type: 'Text', text: `plan docs/dagents/plans/${other}.md` })).toBeUndefined()
    })

  for (const [name, beat, own, isShown] of [
    ['shown while an active run has a gone owner and the session has no run', '700\n', null, true],
    ['not shown while the other run owner beats', '990\n', null, false],
    ['not shown beside an active run of the session', '700\n', { active: true }, false],
    ['shown beside a stopped run of the session', '700\n', { active: false, stopped: 'done' }, true],
    ['not shown once the gone owner run has stopped', '700\n', null, false],
  ] as const)
    test(`the closed-session notice is ${name}`, async ($, on) => {
      const isStopped = name.includes('has stopped')
      const w = fresh(
        {
          ...runFile('300-3-3', { session: 'sess-9', ...(isStopped ? { active: false, stopped: 'done' } : {}) }),
          [`${BEATS}/sess-9`]: { text: beat },
          ...(own === null ? {} : runFile('100-1-1', { session: 'sess-1', ...own })),
        },
        'sess-1',
      )
      const clock = world(on, w)
      await $.session.start(START)
      await settle(clock)
      const ui = await $.ui.mount(PANE)
      const line = await ui.find({ type: 'Text', text: /auto run left by a closed session/ })
      if (isShown) expect(line).toBeDefined()
      else expect(line).toBeUndefined()
    })
})

describe('a cockpit clear with two live runs', () => {
  test('the new session owns the run its predecessor owned and the other run is unchanged', async ($, on) => {
    const own = runFile('100-1-1', { session: 'sess-1', pending: 'clear', rebind: true, resumePrompt: PROMPT })
    const other = runFile('200-2-2', { session: 'sess-3', pending: 'clear', rebind: true, resumePrompt: 'Execute docs/dagents/plans/b.md.' })
    const w = fresh({ ...own, ...other, [`${BEATS}/sess-3`]: { text: '990\n' } }, 'sess-1')
    const otherBefore = w.files[`${RUNS}/200-2-2.json`]!.text
    const clock = world(on, w)
    await $.session.start(START)
    await $.turn.complete({ answer: 'Handed off.\n\nAuto run: clearing', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await settle(clock)
    expect(w.commands).toEqual(['/clear'])
    expect(stateOf(w, '100-1-1').session).toBe('sess-2')
    expect(stateOf(w, '200-2-2').session).toBe('sess-3')
    expect(w.files[`${RUNS}/200-2-2.json`]!.text).toBe(otherBefore)
  })
})
