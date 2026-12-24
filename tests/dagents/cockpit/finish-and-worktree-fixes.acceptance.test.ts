import { describe, expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'
import type { On } from 'claude-code'

// The guard in a linked worktree. A mod test cannot run real git,
// so the engine answers every git question the plugin may ask about the
// session's folder the way git would for a primary checkout or a linked
// worktree: each `git rev-parse` flag prints its own line, and `git worktree
// list --porcelain` names the primary first. The plugin is reached only
// through the engine's tool.call event.

const PLUGIN = 'dagents'
const CONFIG = '/home/me/.dagents/config.json'
type Repos = { primary: string; linked: string; sha: string }
const repos = (): Repos => ({ primary: '/home/me/code/shop', linked: '/home/me/code/shop-feat', sha: 'abc1234def5678abc1234def5678abc1234def56' })

const out = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: exitCode === 0 ? '' : 'fatal: not a git repository\n', isStdoutTruncated: false, isStderrTruncated: false } })

/** What git prints for `git <args>` in a session whose folder is `cwd`, a checkout of the repository at `r.primary`. */
function gitAnswer(args: string[], cwd: string, r: Repos) {
  const linked = cwd === r.linked
  const common = `${r.primary}/.git`
  const gitDir = linked ? `${common}/worktrees/shop-feat` : common
  if (args[0] === 'rev-parse') {
    const lines: string[] = []
    for (const flag of args.slice(1)) {
      if (flag === '--git-dir' || flag === '--absolute-git-dir') lines.push(gitDir)
      else if (flag === '--git-common-dir') lines.push(common)
      else if (flag === '--show-toplevel') lines.push(cwd)
      else if (flag === '--show-superproject-working-tree') continue
      else if (flag === '--is-inside-work-tree') lines.push('true')
      else if (flag === '--is-bare-repository') lines.push('false')
      else if (flag === '--show-cdup') lines.push('')
      else if (flag === '--abbrev-ref' || flag === 'HEAD') lines.push(linked ? 'feat' : 'main')
    }
    return out(lines.length === 0 ? '' : `${lines.join('\n')}\n`)
  }
  if (args[0] === 'worktree' && args[1] === 'list') {
    const entries = [`worktree ${r.primary}\nHEAD ${r.sha}\nbranch refs/heads/main\n`, `worktree ${r.linked}\nHEAD ${r.sha}\nbranch refs/heads/feat\n`]
    return out(entries.join('\n'))
  }
  return out('')
}

/** The engine for one session whose folder is `cwd`. */
function world(on: On, cwd: string, r: Repos, config?: Record<string, unknown>) {
  mock.env(on, config === undefined ? {} : { HOME: '/home/me' })
  mock.clock(on, { now: 1_000_000 })
  on('command.register', () => ({ value: undefined }) as never)
  on('session.start', (_$, e) => e as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 10_000, window: 650_000 }, rateLimits: [], cost: { usd: 1.5 } } }))
  on('settings.read', () => ({ value: {} }))
  on('tool.call', () => ({ result: 'ok', text: 'ok' }))
  on('session.id', () => ({ value: 'sess-1' }))
  on('process.run', (_$, e) => {
    const argv = [...e.argv]
    if (argv[0] !== 'git') return out('')
    let at = cwd
    while (argv[1] === '-C') {
      at = argv[2] ?? cwd
      argv.splice(1, 2)
    }
    return gitAnswer(argv.slice(1), at, r)
  })
  on('fs.stat', () => {
    throw new Error('ENOENT')
  })
  on('fs.list', () => {
    throw new Error('ENOENT')
  })
  on('fs.write', () => ({ value: undefined }))
  on('fs.exists', (_$, e) => ({ value: config !== undefined && e.path === CONFIG }))
  on('fs.read', (_$, e) => {
    if (config !== undefined && e.path === CONFIG) return { value: JSON.stringify(config) }
    throw new Error('ENOENT')
  })
  on('ui.panes', () => ({ value: [{ id: 'dagents', title: 'Cockpit', isShown: true, isFocused: false, isPlaced: true }] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }) as never)
  on('ui.toast', () => ({ value: undefined }))
  on('session.append', (_$, e, next) => next(e))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
}

const start = (cwd: string) => ({ cwd, surface: 'terminal', isInteractive: true }) as never

const TWO_DENIED = [
  { tool: 'Bash', command: 'git worktree add ../x -b y' },
  { tool: 'EnterWorktree' },
]
const passing = (sha: string) => [
  { tool: 'Bash', command: `git worktree add --detach /tmp/review-tree ${sha}` },
  { tool: 'EnterWorktree', path: '/tmp/some-other-worktree' },
  { tool: 'Bash', command: "rg 'git worktree add' ." },
  { tool: 'Bash', command: 'git commit -m "docs: a worktree is never made with git worktree add from inside one"' },
]

async function outcomes($: Parameters<TestBody>[0], calls: object[]): Promise<(string | undefined)[]> {
  const got: (string | undefined)[] = []
  for (const call of calls) got.push((await $.tool.call(call as never)).deny)
  return got
}

describe('the nested worktree guard', () => {
  test('with the setting on and the session in a linked worktree, it denies git worktree add and EnterWorktree with no path, naming the setting', async ($, on) => {
    const r = repos()
    {
      world(on, r.linked, r, {})
      await $.session.start(start(r.linked))
      const got = await outcomes($, TWO_DENIED)
      expect(got.map(one => one !== undefined)).toEqual([true, true])
      for (const one of got) expect(one).toContain('guardNestedWorktree')
    }
  })

  test('with the setting on and the session in a linked worktree, it lets four calls through', async ($, on) => {
    const r = repos()
    {
      world(on, r.linked, r, {})
      await $.session.start(start(r.linked))
      expect(await outcomes($, passing(r.sha))).toEqual([undefined, undefined, undefined, undefined])
    }
  })

  test('in a primary checkout it lets all six through', async ($, on) => {
    const r = repos()
    {
      world(on, r.primary, r, {})
      await $.session.start(start(r.primary))
      expect(await outcomes($, [...TWO_DENIED, ...passing(r.sha)])).toEqual(Array(6).fill(undefined))
    }
  })

  test('with the setting off, in a linked worktree, it lets all six through', async ($, on) => {
    const r = repos()
    {
      world(on, r.linked, r, { guardNestedWorktree: false })
      await $.session.start(start(r.linked))
      expect(await outcomes($, [...TWO_DENIED, ...passing(r.sha)])).toEqual(Array(6).fill(undefined))
    }
  })
})
