import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On, RenderElement } from 'claude-code'

// The cockpit writes the ended marker and draws the stopped-run boxes and the settings notice. It is reached
// only through the engine's events: the files it reads and writes (the run
// directory, the sessions' beats, the doctor report), the commands it runs and
// the prompts it submits, and the pane it draws.

const PLUGIN: string = 'dagents'
const STATE = '.dagents'
const HOME = '/home/me'
const PRIMARY = '/home/me/code/shop'
const OTHER_CHECKOUT = '/home/me/code/shop-wt'
const RUNS = `${PRIMARY}/${STATE}/sdd/auto-run`
const SESSIONS = `${HOME}/.claude/${PLUGIN}/sessions`
const BEATS = `${SESSIONS}/cockpit`
const DOCTOR = `${SESSIONS}/doctor/sess-1.json`
const SPEC = `docs/${PLUGIN}/specs/2026-12-01-widget-design.md`
const START = { cwd: `${PRIMARY}/web`, surface: 'terminal', isInteractive: true } as never
const PANE = {
  plugin: PLUGIN,
  component: 'Pane',
  requestId: PLUGIN,
  props: { title: 'Cockpit', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
  surface: 'terminal',
} as never
const NOW_MS = 10_000_000
const NOW_S = NOW_MS / 1000

type Files = Record<string, { text: string; mtimeMs?: number }>
type World = { files: Files; sessionId: string; commands: string[]; prompts: string[]; autoRuns: string[]; writes: { path: string; text: string }[]; hold?: { path: string; release: (() => void) | null; arrive: (() => void) | null; isOn: boolean } }

const SIGNED_IN = { oauthAccount: { emailAddress: 'me@example.com', displayName: 'Me', organizationName: 'Acme', organizationRole: 'admin', billingType: 'stripe_subscription' } }
const OK = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }

const runText = (id: string, fields: Record<string, unknown>) =>
  JSON.stringify({
    active: false,
    session: 'sess-old',
    runId: id,
    phase: 'execute',
    pending: null,
    spec: SPEC,
    plan: null,
    compactions: 0,
    resumes: 0,
    stopped: 'owner session sess-old is gone (beat 31m old; stopped by session sess-1)',
    stoppedAt: '2026-12-04T11:00:00Z',
    stoppedBy: 'sess-1',
    resumePrompt: null,
    launch: null,
    rebind: false,
    decisions: [],
    rulings: [],
    workspace: PRIMARY,
    startedAt: '2026-12-04T10:00:00Z',
    ...fields,
  })
const runFile = (id: string, fields: Record<string, unknown> = {}): Files => ({ [`${RUNS}/${id}.json`]: { text: runText(id, fields), mtimeMs: 1 } })
const questions = (n: number, prefix = 'q') => Array.from({ length: n }, (_, i) => ({ id: `d${i + 1}`, question: `${prefix}${i + 1}?`, options: 'a|b', opusReason: '', task: '1' }))

function world(on: On, w: World) {
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: NOW_MS })
  on('command.register', (_$, e) => ({ value: undefined }) as never)
  on('session.start', (_$, e) => e as never)
  on('session.end', (_$, e) => e as never)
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
    return { text: '' } as never
  })
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('process.run', (_$, e) => {
    const argv = e.argv.join(' ')
    const script = '/scripts/auto-run '
    if (argv.includes(script)) {
      const call = argv.slice(argv.indexOf(script) + script.length)
      w.autoRuns.push(call)
      // cd-prefix --dir DIR prints "cd '<checkout>' && " for a checkout outside the directory the session started in.
      const dir = /cd-prefix --dir (\S+)/.exec(call)?.[1]
      if (dir !== undefined) return { value: { ...OK, stdout: dir.startsWith(`${PRIMARY}`) && !dir.startsWith(OTHER_CHECKOUT) ? '' : `cd '${dir}' && ` } }
      return { value: OK }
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
    return { value: [...names].map(name => ({ name, kind: 'file', size: 0, mtimeMs: 0, isLink: false })) }
  })
  on('fs.write', async (_$, e) => {
    const hold = w.hold
    if (hold !== undefined && hold.isOn && e.path === hold.path) {
      hold.isOn = false
      hold.arrive?.()
      await new Promise<void>(resolve => {
        hold.release = resolve
      })
    }
    w.writes.push({ path: e.path, text: e.text })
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
  on('ui.panes', () => ({ value: [{ id: PLUGIN, title: 'Cockpit', isShown: true, isFocused: false, isPlaced: true }] }))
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
const fresh = (files: Files, sessionId = 'sess-1'): World => ({ files, sessionId, commands: [], prompts: [], autoRuns: [], writes: [] })
const textsOf = async (ui: { findAll: (query: { type?: string }) => Promise<{ text: string }[]> }) => (await ui.findAll({ type: 'Text' })).map(found => found.text)
const boxTexts = async (ui: Parameters<typeof textsOf>[0]) => (await textsOf(ui)).filter(text => text.startsWith('⏹ '))

async function begin($: Parameters<TestBody>[0], on: On, files: Files, w: World = fresh(files)) {
  const clock = world(on, w)
  await $.session.start(START)
  await settle(clock)
  const ui = await $.ui.mount(PANE)
  await settle(clock)
  return { w, clock, ui }
}
// A later run state, read by the cockpit's next poll.
async function poll($: Parameters<TestBody>[0], clock: ReturnType<typeof world>) {
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await clock.advance(30_000)
  await settle(clock)
}

describe('the cockpit marks a cleanly closed session in its beat file', () => {
  const BEAT = `${BEATS}/sess-1`
  for (const reason of ['prompt_input_exit', 'logout', 'other'] as const)
    test(`session.end with ${reason} leaves the beat file as <epoch>, then ended <epoch>, after a beat in flight`, async ($, on) => {
      const w = fresh({}, 'sess-1')
      w.hold = { path: BEAT, release: null, arrive: null, isOn: false }
      const clock = world(on, w)
      await $.session.start(START)
      await settle(clock)
      const arrived = new Promise<void>(resolve => {
        w.hold!.arrive = resolve
      })
      w.hold.isOn = true
      const ticking = clock.advance(61_000)
      await arrived
      const ending = $.session.end({ reason, sessionId: 'sess-1', resume: { id: 'sess-1' } })
      for (let i = 0; i < 50; i++) await Promise.resolve()
      w.hold.release?.()
      await Promise.all([ticking, ending])
      await settle(clock)
      expect(w.files[BEAT]?.text).toMatch(/^\d+\nended \d+\n$/)
      const [first, second] = w.files[BEAT]!.text.split('\n')
      expect(Number(first)).toBeGreaterThan(0)
      expect(second).toBe(`ended ${Number(second!.slice(6))}`)
      expect(Number(second!.slice(6))).toBeGreaterThanOrEqual(Number(first))
    })

  for (const reason of ['clear', 'resume'] as const)
    test(`session.end with ${reason} writes no ended marker, only left`, async ($, on) => {
      const w = fresh({}, 'sess-1')
      const clock = world(on, w)
      await $.session.start(START)
      await settle(clock)
      await $.session.end({ reason, sessionId: 'sess-1', resume: { id: 'sess-1' } })
      await settle(clock)
      expect(w.writes.filter(write => write.path === BEAT).every(write => /^\d+\n(left \d+\n)?$/.test(write.text))).toBe(true)
      expect(w.files[BEAT]?.text ?? '').toMatch(/^\d+\nleft \d+\n$/)
    })

  test('the next beat of the same session id removes the marker', async ($, on) => {
    const w = fresh({ [BEAT]: { text: '9000\nended 9000\n' } }, 'sess-1')
    const clock = world(on, w)
    await $.session.start(START)
    await clock.advance(61_000)
    await settle(clock)
    expect(w.files[BEAT]?.text).toMatch(/^\d+\n$/)
    expect(Number(w.files[BEAT]!.text)).toBeGreaterThan(9000)
  })
})

const other = { startedAt: '2026-12-04T11:00:00Z', spec: `docs/${PLUGIN}/specs/2026-12-02-gadget-design.md`, session: 'sess-old2' }
const third = { startedAt: '2026-12-04T12:00:00Z', spec: `docs/${PLUGIN}/specs/2026-12-03-gizmo-design.md`, session: 'sess-old3' }

describe('a run this cockpit session stopped shows its box', () => {
  test('the box shows the decision count, the spec, the closed-session line, three decisions and +k more, and the Resume button; today\'s stale-run line does not show', async ($, on) => {
    const { ui } = await begin($, on, runFile('100-1-1', { decisions: questions(12) }))
    const texts = await textsOf(ui)
    expect(texts).toContain('⏹ 12 decisions · stopped widget')
    expect(texts).toContain('left by a closed session')
    expect(texts).toContain('· q1?')
    expect(texts).toContain('· q2?')
    expect(texts).toContain('· q3?')
    expect(texts).not.toContain('· q4?')
    expect(texts).toContain('+9 more')
    expect(await ui.find({ type: 'Button', text: '↻ Resume run' })).toBeDefined()
    expect(texts.some(text => /auto run left by a closed session/.test(text))).toBe(false)
    expect(await ui.find({ type: 'Button', text: '■ Stop stale run' })).toBeUndefined()
  })

  test('a box with up to three decisions has no +k more line', async ($, on) => {
    const { ui } = await begin($, on, runFile('100-1-1', { decisions: questions(3) }))
    const texts = await textsOf(ui)
    expect(texts).toContain('⏹ 3 decisions · stopped widget')
    expect(texts.filter(text => text.startsWith('· '))).toEqual(['· q1?', '· q2?', '· q3?'])
    expect(texts.some(text => /^\+\d+ more$/.test(text))).toBe(false)
  })

  test('two stopped runs draw two boxes, the oldest first, and a third shows as +1 more stopped runs · scripts/auto-run list', async ($, on) => {
    const { ui } = await begin($, on, {
      ...runFile('300-3-3', { ...third, decisions: questions(1, 'z') }),
      ...runFile('100-1-1', { decisions: questions(12) }),
      ...runFile('200-2-2', { ...other, decisions: questions(2, 'r') }),
    })
    const texts = await textsOf(ui)
    expect(texts.filter(text => text.startsWith('⏹ '))).toEqual(['⏹ 12 decisions · stopped widget', '⏹ 2 decisions · stopped gadget'])
    expect(texts.filter(text => text === 'left by a closed session')).toHaveLength(2)
    expect(texts).toContain('+1 more stopped runs · scripts/auto-run list')
    expect(await ui.findAll({ type: 'Button', text: '↻ Resume run' })).toHaveLength(2)
    expect(texts.some(text => /gizmo/.test(text))).toBe(false)
  })

  test('with two stopped runs and no third there is no +k more stopped runs line', async ($, on) => {
    const { ui } = await begin($, on, { ...runFile('100-1-1', { decisions: questions(1) }), ...runFile('200-2-2', other) })
    expect((await textsOf(ui)).some(text => /more stopped runs/.test(text))).toBe(false)
  })
})

describe('the pane shows a stopped run from its run file alone', () => {
  test('with no doctor report at all (the doctor was killed by its bound) the run box still shows', async ($, on) => {
    const { ui } = await begin($, on, runFile('100-1-1', { decisions: questions(2) }))
    const texts = await textsOf(ui)
    expect(texts).toContain('⏹ 2 decisions · stopped widget')
    expect(texts.some(text => text.startsWith('removed '))).toBe(false)
  })
})

describe('when no box draws', () => {
  test('no box while this session owns an active run, and the box returns when that run ends', async ($, on) => {
    const files: Files = { ...runFile('100-1-1', { decisions: questions(2) }), ...runFile('900-9-9', { session: 'sess-1', active: true, stopped: null, stoppedBy: null, stoppedAt: null, startedAt: '2026-12-04T09:00:00Z' }) }
    const { ui, clock } = await begin($, on, files)
    expect(await boxTexts(ui)).toEqual([])
    expect(await ui.find({ type: 'Button', text: '↻ Resume run' })).toBeUndefined()
    files[`${RUNS}/900-9-9.json`] = { text: runText('900-9-9', { session: 'sess-1', active: false, stopped: 'owner pressed Stop auto', stoppedBy: null, stoppedAt: null }), mtimeMs: 5 }
    await poll($, clock)
    expect(await boxTexts(ui)).toEqual(['⏹ 2 decisions · stopped widget'])
    expect(await ui.find({ type: 'Button', text: '↻ Resume run' })).toBeDefined()
  })

  test('a run stopped by another cockpit\'s session draws no box', async ($, on) => {
    const { ui } = await begin($, on, { ...runFile('100-1-1', { stoppedBy: 'sess-9', decisions: questions(2) }), ...runFile('200-2-2', { ...other, stoppedBy: null }) })
    expect(await boxTexts(ui)).toEqual([])
    expect(await ui.find({ type: 'Button', text: '↻ Resume run' })).toBeUndefined()
  })

  test('a run stopped by hand (no owner-gone reason) draws no box even with this session in stoppedBy', async ($, on) => {
    const { ui } = await begin($, on, runFile('100-1-1', { stopped: 'owner pressed Stop auto', decisions: questions(2) }))
    expect(await boxTexts(ui)).toEqual([])
  })
})

describe('the Resume button', () => {
  test('pressing it submits the resume prompt naming scripts/auto-run resume --run and dagents:resume-execution, and the box stays until the run reads active', async ($, on) => {
    const files: Files = runFile('100-1-1', { decisions: questions(2) })
    const { w, ui, clock } = await begin($, on, files)
    const [button] = await ui.findAll({ type: 'Button', text: '↻ Resume run' })
    await ui.press({ key: button!.key! })
    await settle(clock)
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]).toMatch(/\/scripts\/auto-run resume --run 100-1-1/)
    expect(w.prompts[0]).toContain(`${PLUGIN}:resume-execution`)
    expect(w.prompts[0]).not.toMatch(/\bcd '/)
    expect(await boxTexts(ui)).toEqual(['⏹ 2 decisions · stopped widget'])
    files[`${RUNS}/100-1-1.json`] = { text: runText('100-1-1', { session: 'sess-9', active: true, stopped: null, stoppedBy: null, stoppedAt: null }), mtimeMs: 6 }
    await poll($, clock)
    expect(await boxTexts(ui)).toEqual([])
    expect(await ui.find({ type: 'Button', text: '↻ Resume run' })).toBeUndefined()
  })

  test('a run whose workspace is another checkout gets the cd prefix in the prompt', async ($, on) => {
    const { w, ui, clock } = await begin($, on, runFile('100-1-1', { workspace: OTHER_CHECKOUT, decisions: questions(1) }))
    await ui.press({ key: (await ui.find({ type: 'Button', text: '↻ Resume run' }))!.key! })
    await settle(clock)
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]).toMatch(/cd '\/home\/me\/code\/shop-wt' && .*\/scripts\/auto-run resume --run 100-1-1/)
    expect(w.prompts[0]).toContain(`${PLUGIN}:resume-execution`)
  })

  test('pressing it on one of two boxes hides the other until the resumed run ends', async ($, on) => {
    const files: Files = { ...runFile('100-1-1', { decisions: questions(2) }), ...runFile('200-2-2', { ...other, decisions: questions(1, 'r') }) }
    const { w, ui, clock } = await begin($, on, files)
    expect(await boxTexts(ui)).toEqual(['⏹ 2 decisions · stopped widget', '⏹ 1 decision · stopped gadget'])
    const [first] = await ui.findAll({ type: 'Button', text: '↻ Resume run' })
    await ui.press({ key: first!.key! })
    await settle(clock)
    expect(w.prompts).toHaveLength(1)
    expect(w.prompts[0]).toMatch(/resume --run 100-1-1/)
    files[`${RUNS}/100-1-1.json`] = { text: runText('100-1-1', { session: 'sess-9', active: true, stopped: null, stoppedBy: null, stoppedAt: null }), mtimeMs: 6 }
    await poll($, clock)
    expect(await boxTexts(ui)).toEqual([])
    files[`${RUNS}/100-1-1.json`] = { text: runText('100-1-1', { session: 'sess-9', active: false, stopped: 'owner pressed Stop auto', stoppedBy: null, stoppedAt: null }), mtimeMs: 7 }
    await poll($, clock)
    expect(await boxTexts(ui)).toEqual(['⏹ 1 decision · stopped gadget'])
  })
})

describe('the settings notice', () => {
  const report = (keys: string[]) => ({ [DOCTOR]: { text: JSON.stringify({ at: 1, count: keys.length, backup: `${HOME}/.${PLUGIN}/config.json.1.bak`, keys }) } })

  test('removed <key> · backup in ~/.dagents shows from the start and is gone after the first turn ends', async ($, on) => {
    const { ui, clock } = await begin($, on, report(['codexLane']))
    expect(await textsOf(ui)).toContain(`removed codexLane · backup in ~/.${PLUGIN}`)
    await $.turn.start({ text: 'go', turnId: 't1' })
    expect(await textsOf(ui)).toContain(`removed codexLane · backup in ~/.${PLUGIN}`)
    await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
    await settle(clock)
    expect((await textsOf(ui)).some(text => text.startsWith('removed '))).toBe(false)
    await clock.advance(60_000)
    await settle(clock)
    expect((await textsOf(ui)).some(text => text.startsWith('removed '))).toBe(false)
  })

  test('a report that lands after the cockpit\'s first read still draws the notice', async ($, on) => {
    const files: Files = {}
    const { ui, clock } = await begin($, on, files)
    expect((await textsOf(ui)).some(text => text.startsWith('removed '))).toBe(false)
    Object.assign(files, report(['codexLane']))
    await clock.advance(60_000)
    await settle(clock)
    expect(await textsOf(ui)).toContain(`removed codexLane · backup in ~/.${PLUGIN}`)
  })

  test('several keys read removed <key> +<k> more', async ($, on) => {
    const { ui } = await begin($, on, report(['codexLane', 'agyLane', 'density']))
    expect(await textsOf(ui)).toContain(`removed codexLane +2 more · backup in ~/.${PLUGIN}`)
  })
})

describe('a run gone but not dead keeps today\'s line and button', () => {
  for (const [name, age] of [['181 s', 181], ['29 minutes', 29 * 60]] as const)
    test(`an owner that beat ${name} ago is not stopped and keeps the stale-run line and ■ Stop stale run`, async ($, on) => {
      const files: Files = { ...runFile('100-1-1', { active: true, stopped: null, stoppedBy: null, stoppedAt: null, decisions: questions(2) }), [`${BEATS}/sess-old`]: { text: `${NOW_S - age}\n` } }
      const before = files[`${RUNS}/100-1-1.json`]!.text
      const { w, ui, clock } = await begin($, on, files)
      await clock.advance(60_000)
      await settle(clock)
      const texts = await textsOf(ui)
      expect(texts.some(text => /auto run left by a closed session/.test(text))).toBe(true)
      // dagents' pane has never had the button, only the line
      expect(texts.filter(text => text.startsWith('⏹ '))).toEqual([])
      expect(await ui.find({ type: 'Button', text: '↻ Resume run' })).toBeUndefined()
      expect(w.files[`${RUNS}/100-1-1.json`]!.text).toBe(before)
      expect(w.writes.filter(write => write.path.startsWith(RUNS))).toEqual([])
      expect(w.autoRuns.filter(call => /\bstop\b/.test(call))).toEqual([])
    })
})

describe('a missing or unreadable doctor report', () => {
  for (const [name, report] of [['missing', undefined], ['empty', ''], ['not JSON', 'not json'], ['truncated', '{"keys":'], ['an array', '[]'], ['without keys', '{"at":1,"count":1}'], ['keys not a list', '{"at":1,"count":1,"backup":"b","keys":"codexLane"}']] as const)
    test(`a ${name} report draws no notice and leaves today's rows as they are`, async ($, on) => {
      const files: Files = report === undefined ? {} : { [DOCTOR]: { text: report } }
      const { ui, clock } = await begin($, on, files)
      await clock.advance(60_000)
      await settle(clock)
      const withReport = await textsOf(ui)
      expect(withReport.some(text => text.startsWith('removed '))).toBe(false)
      delete files[DOCTOR]
      await clock.advance(60_000)
      await settle(clock)
      expect(await textsOf(ui)).toEqual(withReport)
    })
})

describe('the box copy', () => {
  for (const [count, first] of [[0, '⏹ stopped widget'], [1, '⏹ 1 decision · stopped widget'], [2, '⏹ 2 decisions · stopped widget']] as const)
    test(`${count} decisions read ${first}`, async ($, on) => {
      const { ui } = await begin($, on, runFile('100-1-1', { decisions: questions(count) }))
      expect(await boxTexts(ui)).toEqual([first])
    })

  test('the spec name has neither its date prefix nor -design.md', async ($, on) => {
    const { ui } = await begin($, on, runFile('100-1-1', { spec: `docs/${PLUGIN}/specs/2026-11-29-auto-run-per-workspace-design.md`, decisions: questions(1) }))
    expect(await boxTexts(ui)).toEqual(['⏹ 1 decision · stopped auto-run-per-workspace'])
  })
})
