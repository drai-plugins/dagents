import { describe, expect, mock, test } from 'claude-code/testing'
import type { On, RenderElement } from 'claude-code'

import { nativeRun } from '../hooks/cockpit/native'

// The dialog's first-person check, the Shells card and a desktop chip, reached through the engine's
// events only.

const HOME = '/home/me'
const REPO = '/home/me/code/shop'
const START = { cwd: `${REPO}/web`, surface: 'terminal', isInteractive: true } as never
const PANE = {
  plugin: 'dagents',
  component: 'Pane',
  requestId: 'dagents',
  props: { title: 'Cockpit', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const
const SIGNED_IN = { oauthAccount: { emailAddress: 'me@example.com', displayName: 'Me', organizationName: 'Acme', organizationRole: 'admin', billingType: 'stripe_subscription' } }
const OK = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
const RULE = 'Questions name the agent: write "Claude" where "I", "me" or "my" would stand, and "you" only for your human partner.'

function world(on: On) {
  let n = 0
  mock.env(on, { HOME })
  const clock = mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: undefined }) as never)
  on('session.start', (_$, e) => e as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 284_000, window: 650_000 }, rateLimits: [], cost: { usd: 1.5 } } }))
  on('settings.read', () => ({ value: { effortLevel: 'xhigh' } }))
  on('tool.call', (_$, e) =>
    e.tool === 'Bash' && (e as { run_in_background?: boolean }).run_in_background
      ? { result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: `b${++n}` }, text: 'Running in the background' }
      : { result: 'ok', text: 'ok' })
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.submit', (_$, e) => ({ text: e.text }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('session.attach', (_$, e) => ({ clientId: e.clientId }))
  on('session.detach', (_$, e) => ({ clientId: e.clientId }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('config.list', () => ({ value: [] }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }) as never)
  on('session.compact', (_$, e) => ({ messages: e.messages ?? [{ role: 'user', text: 'Summary.', toolUses: [] }] }))
  on('command.run', () => ({ text: '' }) as never)
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('process.run', (_$, e) => {
    const argv = e.argv.join(' ')
    if (argv === 'node --version') return { value: { ...OK, stdout: 'v24.18.0\n' } }
    if (argv === 'git rev-parse --show-toplevel') return { value: { ...OK, stdout: `${REPO}\n` } }
    if (argv === 'git worktree list --porcelain') return { value: { ...OK, stdout: `worktree ${REPO}\nHEAD 1234567\nbranch refs/heads/main\n` } }
    const stdout = argv === 'hostname' ? 'devbox\n' : argv.startsWith('git rev-parse') ? `${REPO}/.git\n` : '# branch.oid abc1234def\n# branch.head main\n'
    return { value: { ...OK, stdout } }
  })
  on('session.id', () => ({ value: 'sess-1' }))
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('fs.list', () => {
    throw new Error('ENOENT')
  })
  on('fs.write', () => ({ value: undefined }))
  on('fs.exists', () => ({ value: false }))
  on('fs.read', (_$, e) => {
    if (e.path === `${HOME}/.claude.json`) return { value: JSON.stringify(SIGNED_IN) }
    throw new Error('ENOENT')
  })
  on('session.cwd', () => ({ value: `${REPO}/web` }))
  on('session.repo', () => ({ value: { root: REPO, remote: null, internal: false, name: null } }))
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

const texts = async (ui: { findAll: (query: { type: string }) => Promise<{ text: string }[]> }) => (await ui.findAll({ type: 'Text' })).map(one => one.text)
const bash = (command: string, description: string) => ({ tool: 'Bash', command, description, run_in_background: true }) as never
const dialog = (question: string, label = 'Yes', description = 'Merge') => ({ tool: 'AskUserQuestion', questions: [{ question, options: [{ label, description }] }] }) as never
const denial = (word: string) => `${RULE} Found "${word}". Reword the dialog; the same call sent again passes.`

describe('the Shells card shows the description', () => {
  const LONG = 'abcdefghij'.repeat(12)

  test('a description, cut to 40 characters with an ellipsis, in the terminal and the desktop', async ($, on) => {
    world(on)
    await $.session.start(START)
    await $.tool.call(bash('npm run dev -- --port 3000', 'Dev server'))
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await texts(ui)).some(text => /^\$ Dev server \d+s$/.test(text))).toBe(true)
    await ui.unmount()
    const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await texts(desk)).some(text => text === '$ Dev server')).toBe(true)
    await desk.unmount()
    await $.tool.call(bash('npm test', LONG))
    const wide = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const cut = (await texts(wide)).map(text => /^\$ (a[a-j]+…) \d+s$/.exec(text)?.[1]).find(Boolean) as string
    expect(cut.length).toBeGreaterThanOrEqual(39)
    expect(cut.length).toBeLessThanOrEqual(41)
    expect(LONG.startsWith(cut.slice(0, -1))).toBe(true)
    await wide.unmount()
    const desk2 = await $.ui.mount({ ...PANE, surface: 'desktop' })
    const deskCut = (await texts(desk2)).map(text => /^\$ (a[a-j]+…)$/.exec(text)?.[1]).find(Boolean) as string
    expect(deskCut).toBe(cut)
  })

  test('an empty description falls back to the command, the first line of several wins, a token is masked', async ($, on) => {
    world(on)
    await $.session.start(START)
    const TOKEN = 'ghp_0123456789abcdefghijklmnopqrstuvwxyzAB'
    await $.tool.call(bash('\n  npm test\nmore', ''))
    await $.tool.call(bash('make site', '\n  Build the site\nthen deploy it'))
    await $.tool.call(bash('make deploy', `deploy with ${TOKEN}`))
    for (const surface of ['terminal', 'desktop'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      const rows = await texts(ui)
      expect(rows.some(text => /^\$ npm test( \d+s)?$/.test(text))).toBe(true)
      expect(rows.some(text => /^\$ Build the site( \d+s)?$/.test(text))).toBe(true)
      expect(rows.some(text => text.includes('then deploy it'))).toBe(false)
      expect(rows.some(text => /^\$ deploy with \S+( \d+s)?$/.test(text) && !text.includes(TOKEN))).toBe(true)
      expect(JSON.stringify(await ui.drawn())).not.toContain(TOKEN)
      await ui.unmount()
    }
  })

  test('the description still shows after the mod reloads', async ($, on) => {
    world(on)
    on('state.get', { plugin: 'dagents', key: 'shells' } as never, (async (_$: unknown, e: unknown, next: (e: unknown) => Promise<{ value: { version: number } }>) => {
      const held = await next(e)
      return { value: { value: [{ id: 'b1', command: 'npm run dev', description: 'Dev server', startedAt: 0 }], version: held.value.version } }
    }) as never)
    await $.session.start(START)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    expect((await texts(ui)).some(text => /^\$ Dev server \S+$/.test(text))).toBe(true)
    await ui.unmount()
    const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
    expect((await texts(desk)).some(text => text === '$ Dev server')).toBe(true)
  })
})

describe('desktop chips', () => {
  test('a chip is caption-size text with no background colour', () => {
    const TABLE = { Box: 'Box', Text: 'Text', Svg: 'Svg' } as never
    const chip = nativeRun(TABLE, 'k', { text: 'x', chip: true }) as { props: Record<string, unknown> }
    expect(chip.props.size).toBe('caption')
    expect(Object.keys(chip.props)).not.toContain('backgroundColor')
    const colored = nativeRun(TABLE, 'k', { text: 'x', color: 'cyan', chip: true }) as { props: Record<string, unknown> }
    expect(colored.props.size).toBe('caption')
    expect(Object.keys(colored.props)).not.toContain('backgroundColor')
  })
})

describe('the question wording check on a dialog', () => {
  test('a first-person dialog is denied once with the rule, and the same call passes', async ($, on) => {
    world(on)
    await $.session.start(START)
    await $.turn.start({ text: 'go', turnId: 't1' })
    expect((await $.tool.call(dialog('Should I merge now?'))).deny).toBe(denial('I'))
    expect((await $.tool.call(dialog('Should I merge now?'))).deny).toBeUndefined()
  })

  test('the option label and the option description are checked too', async ($, on) => {
    world(on)
    await $.session.start(START)
    await $.turn.start({ text: 'go', turnId: 't1' })
    expect((await $.tool.call(dialog('Should Claude merge now?', 'Ask me later', 'Merge'))).deny).toBe(denial('me'))
    expect((await $.tool.call(dialog('Should Claude merge now?', 'Yes', 'Keep my branch'))).deny).toBe(denial('my'))
  })

  test('at most two denials in one turn, and an error in the check lets the call through', async ($, on) => {
    world(on)
    await $.session.start(START)
    await $.turn.start({ text: 'go', turnId: 't1' })
    const seen: (string | undefined)[] = []
    for (const question of ['Should I merge now?', 'Is that fine with me?', 'Is my branch ready?']) seen.push((await $.tool.call(dialog(question))).deny)
    expect(seen).toEqual([denial('I'), denial('me'), undefined])
    for (const call of [{ tool: 'AskUserQuestion', questions: 'x' }, { tool: 'AskUserQuestion', questions: [null, { question: 'Should I merge now?' }] }])
      expect((await $.tool.call(call as never)).deny).toBeUndefined()
  })
})
