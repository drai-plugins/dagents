import type { CockpitAutoRun, CockpitFinish, CockpitShell, CockpitStoppedRun } from '../../types'

// Pure helpers, kept apart from the hooks so tests can reach them directly.

/** The strip's handoff reading shows from this share of the budget. */
export const WARN_AT = 0.8

/**
 * The handoff budget: `configured`, else `env`, else dagents's own rule
 * (reference/session-budget.md): the compaction point minus one task's worst
 * growth, min(autoCompactWindow, window) × 93% − 140,000. Small windows, where
 * that comes out near zero, hold a fifth of the window. `configured` is
 * handoffTokens as the settings resolve it, where DAGENTS_BUDGET already
 * overrides the file; `env` is a raw DAGENTS_BUDGET for a caller without them.
 */
export function budgetFor(configured: number, env: string | undefined, window: number, compactWindow?: number): number {
  if (configured > 0) return Math.round(configured)
  const pinned = Number(env)
  if (Number.isFinite(pinned) && pinned > 0) return Math.round(pinned)
  const room = compactWindow !== undefined && compactWindow > 0 ? Math.min(window, compactWindow) : window
  return Math.max(Math.floor(room * 0.93) - 140_000, Math.floor(room / 5))
}

/**
 * The final-phase limit (reference/session-budget.md): 85% of min(autoCompactWindow, window).
 * Relaxed handoff measures every task against it.
 */
export function finalLimitFor(window: number, compactWindow?: number): number {
  const room = compactWindow !== undefined && compactWindow > 0 ? Math.min(window, compactWindow) : window
  return Math.floor(room * 0.85)
}

/** A positive whole number from a settings value, else undefined. */
export function positive(value: unknown): number | undefined {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined
}

export type Level = 'quiet' | 'warn' | 'handoff'

export function levelOf(tokens: number, limit: number, warnAt: number = WARN_AT): Level {
  if (tokens >= limit) return 'handoff'
  return tokens >= limit * warnAt ? 'warn' : 'quiet'
}

/** The warnAt setting, a percentage, as a share: 80 → 0.8, held to 1-99. */
export function warnShare(percent: number): number {
  return Number.isFinite(percent) && percent > 0 ? Math.min(Math.max(Math.round(percent), 1), 99) / 100 : WARN_AT
}

export const SECTIONS = ['account', 'context', 'usage', 'shells', 'agents', 'plan', 'repo', 'guard'] as const
export type Section = (typeof SECTIONS)[number]

/** The sections setting, "plan, context" → ['plan', 'context']: known names in the order given, each once. */
export function sectionsFrom(text: string): Section[] {
  const names = text
    .split(/[\s,]+/)
    .map(name => name.trim().toLowerCase())
    .filter((name): name is Section => (SECTIONS as readonly string[]).includes(name))
  const once = [...new Set(names)]
  return once.length === 0 ? [...SECTIONS] : once
}

/**
 * The sections setting after turning one section on or off: the shown order
 * kept, a section turned on added last, and the last one left never turned
 * off. All of them in their own order is the empty setting.
 */
export function sectionsToggled(shown: readonly Section[], name: Section): string {
  const next = shown.includes(name)
    ? shown.length === 1
      ? [...shown]
      : shown.filter(one => one !== name)
    : [...shown, name]
  const isDefault = next.length === SECTIONS.length && next.every((one, index) => one === SECTIONS[index])
  return isDefault ? '' : next.join(',')
}

/** The collapsed setting, "repo, usage" → ['usage', 'repo']: known names, each once, in SECTIONS order. */
export function collapsedFrom(text: string): Section[] {
  const names = text.split(/[\s,]+/).map(name => name.trim().toLowerCase())
  return SECTIONS.filter(name => names.includes(name))
}

/** The collapsed setting after collapsing or expanding one section, in SECTIONS order; empty when none is collapsed. */
export function collapsedToggled(collapsed: readonly Section[], name: Section): string {
  const next = collapsed.includes(name) ? collapsed.filter(one => one !== name) : [...collapsed, name]
  return SECTIONS.filter(one => next.includes(one)).join(',')
}

export type AgentGroupKey = 'waiting' | 'working' | 'failed' | 'done'
const AGENT_GROUPS: readonly { key: AgentGroupKey; name: string }[] = [
  { key: 'waiting', name: 'Waiting on you' },
  { key: 'working', name: 'Working' },
  { key: 'failed', name: 'Failed' },
  { key: 'done', name: 'Done' },
]

/**
 * The Agents section's groups in order, each left out while empty: the
 * running agents an open approval names, the other running ones, then the
 * recent ended ones (up to `shown` rows with the running) as failed or done.
 * A record without an outcome that ended reads as done. `spawns` must run
 * oldest first: the ended ones kept are the last ones.
 */
export function agentGroups<T extends { agentId: string; isDone: boolean; outcome?: 'done' | 'failed' | null }>(
  spawns: readonly T[],
  waiting: readonly string[],
  shown = 6,
): { key: AgentGroupKey; name: string; spawns: T[] }[] {
  const running = spawns.filter(one => !one.isDone)
  const room = Math.max(0, shown - running.length)
  // slice(-0) would keep every ended agent.
  const ended = room === 0 ? [] : spawns.filter(one => one.isDone).slice(-room)
  const members: Record<AgentGroupKey, T[]> = {
    waiting: running.filter(one => waiting.includes(one.agentId)),
    working: running.filter(one => !waiting.includes(one.agentId)),
    failed: ended.filter(one => one.outcome === 'failed'),
    done: ended.filter(one => one.outcome !== 'failed'),
  }
  return AGENT_GROUPS.map(group => ({ ...group, spawns: members[group.key] })).filter(group => group.spawns.length > 0)
}

/** 465000 → "465k"; 1234567 → "1.2M"; 999500, which rounds to 1000k, → "1.0M". */
export function kTokens(n: number): string {
  if (n >= 999_500) return `${(n / 1_000_000).toFixed(1)}M`
  return `${Math.round(n / 1000)}k`
}

/** A seat's input, cached share and output, the cached share behind a glyph. */
export function seatCounts(input: number, cachedPercent: number, output: number): string {
  return `${kTokens(input)} in · ↻${cachedPercent}% · ${kTokens(output)} out`
}

/** The cells a seat row's bar gets beside its counts and the space between; 0 when fewer than 6 are left. */
export function seatBarCells(rowCells: number, counts: string): number {
  const left = rowCells - 1 - cellWidth(counts)
  return left >= 6 ? left : 0
}

// A Co-authored-by trailer: at a line start, real or escaped (`\n` as a JSON
// string or a shell $'…' spells it), and running to the next real or escaped
// newline. Only a trailer naming an AI counts (isAiAuthor).
const CO_AUTHOR = /(?:^|\n|\\n)[ \t]*(co-authored-by:[^\n\\]*(?:\\(?!n)[^\n\\]*)*)/gi
// The same trailer anywhere in a text: for a command whose message the guard
// cannot see whole, as `echo "Co-authored-by: …" >> msg` builds one.
const CO_AUTHOR_ANYWHERE = /(co-authored-by:[^\n\\]*(?:\\(?!n)[^\n\\]*)*)/gi
// An AI identity: an AI product's name, alone or followed only by model and
// product words ("Claude Opus 4.5", "GitHub Copilot"), or an address at an AI
// vendor's domain. A person named Claude has a surname that is none of these.
const AI_NAME = /^(?:claude|codex|copilot|github[ \t]+copilot|chatgpt|openai[ \t]+codex)(?:[ \t]+(?:opus|sonnet|haiku|fable|code|cli|agent|\d[\w.-]*))*$/i
const AI_ADDRESS = /@(?:[\w-]+\.)*(?:anthropic|openai)\.com$/i
const QUOTING_TAIL = /[\\"'`}\],\s]+$/
// A name may also end a $(…) or a command: `echo 'Co-authored-by: Claude')`.
const NAME_TAIL = /[\\"'`}\]),;\s]+$/

function isAiAuthor(trailer: string): boolean {
  const body = trailer.replace(/^co-authored-by:/i, '')
  const at = body.indexOf('<')
  const name = (at < 0 ? body : body.slice(0, at)).replace(NAME_TAIL, '').trim()
  const address = at < 0 ? '' : (body.slice(at + 1).split('>')[0] ?? '').trim()
  return AI_NAME.test(name) || AI_ADDRESS.test(address)
}

const ATTRIBUTION = [
  /claude-session:/i,
  /generated with \[?claude code/i,
  /claude\.ai\/code\/session_/i,
]

const FIRST_PERSON = /(?:^|[^A-Za-z0-9/._-])(I'll|I've|I'm|I'd|I|[Mm][Yy][Ss][Ee][Ll][Ff]|[Mm][Ii][Nn][Ee]|[Mm][Ee]|[Mm][Yy])(?![A-Za-z0-9/._-])/

/**
 * The first first-person word in a question, or null: I and its contractions
 * with a capital I only, me, my, mine and myself in any case. Text between two
 * backticks or two double quotes on one line is not searched, and a word that
 * touches a letter, a digit, "/", ".", "-" or "_" is not one (I/O, my.cnf).
 */
export function firstPersonWord(text: string): string | null {
  return FIRST_PERSON.exec(text.replace(/`[^`\n]*`/g, ' ').replace(/"[^"\n]*"/g, ' '))?.[1] ?? null
}

/**
 * The first AI attribution line in a text, if any, without the quoting around
 * it: a shell command's closing quote, or a JSON string's escapes. A
 * co-author trailer counts at a line start only, or anywhere with isAnywhere.
 */
export function attributionIn(text: string, isAnywhere = false): string | undefined {
  for (const match of text.matchAll(isAnywhere ? CO_AUTHOR_ANYWHERE : CO_AUTHOR)) {
    const line = match[1] ?? ''
    if (isAiAuthor(line)) return line.replace(QUOTING_TAIL, '').trim()
  }
  for (const pattern of ATTRIBUTION) {
    const match = pattern.exec(text)
    if (match) {
      const line = text.slice(match.index).split(/\n|\\n/)[0] ?? ''
      return line.replace(QUOTING_TAIL, '').trim()
    }
  }
  return undefined
}

/** Whether a shell command writes a commit, a merge or a pull request. */
export function writesGitText(command: string): boolean {
  return judgedCommands(command).some(one => isGitWriteCommand(one.words))
}

/**
 * Whether a tool call would make a worktree: EnterWorktree with no path, or a
 * Bash command that runs `git [-C <dir> | -c <name>=<value>]… worktree add` at
 * a command position (a simple command's start, or after a `finish-lock with
 * … --` prefix) with no `--detach` or `-d` among its words. A detached add is
 * a review tree, which never holds the work.
 */
export function nestedWorktreeCall(tool: string, input: unknown): boolean {
  const field = (name: string) => {
    const value = typeof input === 'object' && input !== null ? (input as Record<string, unknown>)[name] : undefined
    return typeof value === 'string' ? value : ''
  }
  if (tool === 'EnterWorktree') return field('path').trim() === ''
  if (tool !== 'Bash') return false
  return judgedCommands(field('command')).some(one => addsWorktree(one.words))
}

function addsWorktree(words: readonly string[]): boolean {
  let at = 0
  const lock = words.findIndex((word, index) => isProgram(word, 'finish-lock') && words[index + 1] === 'with')
  if (lock >= 0) {
    const end = words.indexOf('--', lock + 2)
    if (end >= 0) at = end + 1
  }
  if (!isProgram(words[at] ?? '', 'git')) return false
  const sub = gitSubcommand(words, at)
  if (sub < 0 || words[sub] !== 'worktree' || words[sub + 1] !== 'add') return false
  return !words.slice(sub + 2).some(word => word === '--detach' || word === '-d')
}

// The shells whose -c operand is a command, and how deep commands nested in
// commands are read.
const SHELLS = ['sh', 'bash', 'zsh', 'dash', 'ksh']
const NEST_DEPTH = 4

// The command texts a simple command runs inside it: a shell's -c operand,
// an eval's words (unless they are already a git write, read in place), and
// each $(…) or `…` body in its words.
function nestedTexts(words: readonly string[]): string[] {
  const texts: string[] = []
  const head = words.findIndex(word => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(word))
  const name = head < 0 ? '' : (words[head] ?? '')
  // At any distance, so a wrapper such as `timeout 600 bash -c …`, `env X=1
  // bash -c …` or `sudo bash -c …` is read too.
  const shell = words.findIndex(word => SHELLS.some(one => isProgram(word, one)))
  if (shell >= 0) {
    const flag = words.findIndex((word, at) => at > shell && /^-[A-Za-z]*c[A-Za-z]*$/.test(word))
    const operand = flag < 0 ? undefined : words[flag + 1]
    if (operand !== undefined) texts.push(operand)
  }
  if (name === 'eval' && !isGitWriteCommand(words)) texts.push(words.slice(head + 1).join(' '))
  for (const word of words) {
    for (let i = 0; i < word.length; i++) {
      if (word[i] === '$' && word[i + 1] === '(' && word[i + 2] !== '(') {
        const end = substEnd(word, i + 2)
        texts.push(word.slice(i + 2, word[end - 1] === ')' ? end - 1 : end))
        i = end - 1
      } else if (word[i] === '`') {
        const end = backtickEnd(word, i)
        texts.push(word.slice(i + 1, word[end - 1] === '`' ? end - 1 : end))
        i = end - 1
      }
    }
  }
  return texts
}

/**
 * A shell command's simple commands, each with the subshell parentheses around
 * it taken off and followed by the commands nested in it (nestedTexts), so
 * `(git commit …)`, `bash -c "git commit …"` and `out=$(git commit …)` are
 * judged as the git commands they run.
 */
export function judgedCommands(src: string, depth = 0): { raw: string; words: string[] }[] {
  return shellCommands(src).flatMap(one => {
    const words = subshellEdges(one.words, Number.POSITIVE_INFINITY).words
    const nested = depth < NEST_DEPTH ? nestedTexts(words).flatMap(text => judgedCommands(text, depth + 1)) : []
    return [{ raw: one.raw, words }, ...nested]
  })
}

// A program word by its last path segment, so `/usr/bin/git` is git.
const isProgram = (word: string, name: string) => word.replace(/^.*[\\/]/, '').replace(/\.exe$/i, '') === name

// git's options that take the next word as their value.
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source'])

// The index of git's subcommand: the first word after `git` that is no option
// and no option's value; -1 when there is none.
function gitSubcommand(words: readonly string[], git: number): number {
  for (let at = git + 1; at < words.length; at++) {
    const word = words[at] ?? ''
    if (GIT_VALUED.has(word)) at++
    else if (!word.startsWith('-')) return at
  }
  return -1
}

/**
 * Whether a simple command's words write a commit, a merge or a pull request:
 * `git` with the subcommand `commit`, `merge` or `commit-tree`, or `gh` then
 * `pr` then `create`, `edit` or `merge`, each at any distance.
 */
export function isGitWriteCommand(words: readonly string[]): boolean {
  // Every git word, so `git submodule foreach git commit …` is judged.
  for (let git = 0; git < words.length; git++) {
    if (!isProgram(words[git] ?? '', 'git')) continue
    const sub = words[gitSubcommand(words, git)] ?? ''
    if (sub === 'commit' || sub === 'merge' || sub === 'commit-tree') return true
  }
  const gh = words.findIndex(word => isProgram(word, 'gh'))
  if (gh < 0) return false
  const pr = words.indexOf('pr', gh + 1)
  return pr >= 0 && words.slice(pr + 1).some(word => word === 'create' || word === 'edit' || word === 'merge')
}

/** Every string inside a value, nested ones included: a tool call's text fields. */
export function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsIn)
  return []
}

// Where a here-document's operator and delimiter word end, and the delimiter.
function heredocAt(src: string, at: number): { delim: string; isTabbed: boolean; end: number } | null {
  const match = /^<<(-?)[ \t]*(?:\\([A-Za-z0-9_.-]+)|(['"]?)([A-Za-z0-9_.-]+)\3)/.exec(src.slice(at))
  return match === null || src[at + 2] === '<' ? null : { delim: match[2] ?? match[4] ?? '', isTabbed: match[1] === '-', end: at + match[0].length }
}

// Past the bodies of the here-documents opened on the line that ended at `at`.
function heredocsEnd(src: string, at: number, docs: readonly { delim: string; isTabbed: boolean }[]): number {
  let at2 = at
  for (const doc of docs) {
    while (at2 < src.length) {
      const next = src.indexOf('\n', at2)
      const end = next < 0 ? src.length : next
      const line = src.slice(at2, end).replace(/\r$/, '')
      at2 = next < 0 ? src.length : next + 1
      if ((doc.isTabbed ? line.replace(/^\t+/, '') : line) === doc.delim) break
    }
  }
  return at2
}

// Past the quoted text that opens at `at` (a ' or a ").
function quoteEnd(src: string, at: number): number {
  if (src[at] === "'") {
    const close = src.indexOf("'", at + 1)
    return close < 0 ? src.length : close + 1
  }
  let i = at + 1
  while (i < src.length) {
    const c = src[i]
    if (c === '\\') i += 2
    else if (c === '"') return i + 1
    else if (c === '$' && src[i + 1] === '(') i = substEnd(src, i + 2)
    else if (c === '`') i = backtickEnd(src, i)
    else i++
  }
  return src.length
}

function backtickEnd(src: string, at: number): number {
  let i = at + 1
  while (i < src.length && src[i] !== '`') i += src[i] === '\\' ? 2 : 1
  return Math.min(i + 1, src.length)
}

// Past the `)` closing a command substitution whose `$(` ends just before
// `at`, here-documents inside it included.
function substEnd(src: string, at: number): number {
  let depth = 1
  let docs: { delim: string; isTabbed: boolean }[] = []
  let i = at
  while (i < src.length) {
    const c = src[i]
    const doc = c === '<' && src[i + 1] === '<' ? heredocAt(src, i) : null
    if (c === '\\') i += 2
    else if (c === "'" || c === '"') i = quoteEnd(src, i)
    else if (c === '`') i = backtickEnd(src, i)
    else if (doc !== null) {
      docs.push(doc)
      i = doc.end
    } else if (c === '\n' && docs.length > 0) {
      i = heredocsEnd(src, i + 1, docs)
      docs = []
    } else {
      if (c === '(') depth++
      if (c === ')' && --depth === 0) return i + 1
      i++
    }
  }
  return src.length
}

/**
 * A shell command's simple commands, each as its words with the quoting
 * removed (a `$(…)` or `…` kept as written) and its source text.
 * Here-document bodies belong to no word, so their text never splits one.
 */
export function shellCommands(src: string): { raw: string; words: string[] }[] {
  const out: { raw: string; words: string[] }[] = []
  let words: string[] = []
  let word: string | null = null
  let start = 0
  let docs: { delim: string; isTabbed: boolean }[] = []
  const endWord = () => {
    if (word !== null) words.push(word)
    word = null
  }
  const endCommand = (at: number) => {
    endWord()
    if (words.length > 0) out.push({ raw: src.slice(start, at), words })
    words = []
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]!
    const doc = c === '<' && src[i + 1] === '<' ? heredocAt(src, i) : null
    if (c === ' ' || c === '\t' || c === '\r') {
      endWord()
      i++
    } else if ((c === '&' || c === '|') && (src[i - 1] === '>' || src[i - 1] === '<' || (c === '&' && src[i + 1] === '>'))) {
      // A redirection (`2>&1`, `&>file`, `>|file`), not a command separator.
      word = (word ?? '') + c
      i++
    } else if (c === '\n' || c === ';' || c === '&' || c === '|') {
      endCommand(i)
      i++
      if (c === '\n' && docs.length > 0) {
        i = heredocsEnd(src, i, docs)
        docs = []
      }
      start = i
    } else if (doc !== null) {
      endWord()
      docs.push(doc)
      i = doc.end
    } else if (c === '#' && word === null) {
      const next = src.indexOf('\n', i)
      i = next < 0 ? src.length : next
    } else if (c === "'") {
      const end = quoteEnd(src, i)
      word = (word ?? '') + src.slice(i + 1, end - 1)
      i = end
    } else if (c === '"') {
      const end = quoteEnd(src, i)
      word = (word ?? '') + src.slice(i + 1, end - 1).replace(/\\([\\"$`\n])/g, '$1')
      i = end
    } else if (c === '$' && src[i + 1] === "'") {
      let j = i + 2
      while (j < src.length && src[j] !== "'") j += src[j] === '\\' ? 2 : 1
      word = (word ?? '') + src.slice(i + 2, j)
      i = Math.min(j + 1, src.length)
    } else if (c === '$' && src[i + 1] === '(') {
      const end = substEnd(src, i + 2)
      word = (word ?? '') + src.slice(i, end)
      i = end
    } else if (c === '`') {
      const end = backtickEnd(src, i)
      word = (word ?? '') + src.slice(i, end)
      i = end
    } else if (c === '\\') {
      if (src[i + 1] !== '\n') word = (word ?? '') + (src[i + 1] ?? '')
      i += 2
    } else {
      word = (word ?? '') + c
      i++
    }
  }
  endCommand(src.length)
  return out
}

type MessageKind = 'text' | 'trailer' | 'file'
// The long options whose value is a commit's, merge's or pull request's text,
// a trailer, or a file holding the text: git's --message, --trailer and
// --file, gh pr's --title, --body, --body-file and --subject.
const LONG_OPTIONS = new Map<string, MessageKind>([
  ['message', 'text'],
  ['title', 'text'],
  ['body', 'text'],
  ['subject', 'text'],
  ['trailer', 'trailer'],
  ['file', 'file'],
  ['body-file', 'file'],
])
// git takes a long option by any unambiguous prefix, so each is read from the
// shortest prefix no other commit or merge option shares: --m is --message,
// --tr --trailer (--t is also --template), --fil --file (--fi is also --fixup).
const ABBREVIABLE = new Map([
  ['message', 1],
  ['trailer', 2],
  ['file', 3],
])
// The names a message file can give stdin by.
const STDIN_PATH = /^(?:-|\/dev\/stdin|\/dev\/fd\/0|\/proc\/self\/fd\/0)$/
// A `$(cat <<'EOF' … EOF)` message: its text is the body as written when the
// delimiter is quoted, or when the body expands nothing.
const CAT_HEREDOC = /^\$\(\s*cat\s+<<-?[ \t]*(\\|['"])?([A-Za-z0-9_.-]+)['"]?[ \t]*\n([\s\S]*)\n[ \t]*\2[ \t]*\n?\s*\)$/

// A `$(cat file)` or `$(< file)` message word: the file it names, read as a
// -F file is.
const CAT_FILE = /^\$\(\s*(?:cat[ \t]+|<[ \t]*)([^\s$`'"\\()<>;&|]+)\s*\)$/

// Whether a message word expands to text the command does not spell out.
function isExpanding(text: string): boolean {
  const doc = CAT_HEREDOC.exec(text)
  if (doc !== null) return doc[1] === undefined && /[$`]/.test(doc[3] ?? '')
  return /[$`]/.test(text)
}

// The option a word opens, with its value when the word holds it. A
// single-dash cluster is read left to right: the first m, t or b takes the
// rest of the word as text (a leading = dropped), the first F takes it as a
// file, and either takes the next word when it ends the cluster.
function messageOption(word: string): { kind: MessageKind; value: string | undefined } | undefined {
  const long = /^--([a-z][a-z-]*)(?:=([\s\S]*))?$/.exec(word)
  if (long !== null) {
    const given = long[1] ?? ''
    const name = LONG_OPTIONS.has(given) ? given : [...ABBREVIABLE].find(([one, least]) => given.length >= least && one.startsWith(given))?.[0]
    const kind = name === undefined ? undefined : LONG_OPTIONS.get(name)
    return kind === undefined ? undefined : { kind, value: long[2] }
  }
  if (!/^-[A-Za-z]/.test(word)) return undefined
  for (let at = 1; at < word.length; at++) {
    const letter = word[at] ?? ''
    if (!/[A-Za-z]/.test(letter)) return undefined
    const kind: MessageKind | undefined = letter === 'm' || letter === 't' || letter === 'b' ? 'text' : letter === 'F' ? 'file' : undefined
    if (kind === undefined) continue
    const rest = word.slice(at + 1)
    return { kind, value: rest === '' ? undefined : kind === 'text' ? rest.replace(/^=/, '') : rest }
  }
  return undefined
}

// Every message option in a simple command's words: its kind, its value, the
// option's word and the word holding the value. A value word is read as an
// option too: a letter that takes no value in this command (gh pr merge's -m)
// must not hide the option after it.
function messageOptions(words: readonly string[]): { kind: MessageKind; value: string; at: number; valueAt: number }[] {
  const out: { kind: MessageKind; value: string; at: number; valueAt: number }[] = []
  for (let at = 0; at < words.length; at++) {
    const option = messageOption(words[at] ?? '')
    if (option === undefined) continue
    if (option.value !== undefined) {
      out.push({ kind: option.kind, value: option.value, at, valueAt: at })
    } else if (at + 1 < words.length) {
      out.push({ kind: option.kind, value: words[at + 1] ?? '', at, valueAt: at + 1 })
    }
  }
  return out
}

/**
 * The texts a commit or pull request command writes from its arguments
 * (`--trailer` values included), and whether its message may hold text those
 * do not show, so the whole command must be read: a message from stdin (`-F
 * -`), which the command's own here-document or pipe gives; a message word
 * that expands a variable or a command; a message file the command itself
 * writes, or a process substitution. A file that exists before the command
 * runs is read by the caller.
 */
export function gitMessageTexts(command: string): { texts: string[]; isWhole: boolean } {
  const texts: string[] = []
  let isWhole = false
  const all = judgedCommands(command)
  for (const one of all) {
    if (!isGitWriteCommand(one.words)) continue
    for (const { kind, value, at, valueAt } of messageOptions(one.words)) {
      if (kind === 'text') {
        texts.push(value)
        if (isExpanding(value)) isWhole = true
        continue
      }
      if (kind === 'trailer') {
        texts.push(value.replace(/^([\w-]+)[ \t]*=[ \t]*/, '$1: '))
        if (isExpanding(value)) isWhole = true
        continue
      }
      // By the last path segment, so `> msg.txt` and `-F ./msg.txt` name one file.
      const tail = (p: string) => p.replace(/^.*[\\/]/, '')
      const isWritten = all.some(other =>
        other.words.some((w, wAt) => (other !== one || (wAt !== at && wAt !== valueAt)) && tail(w.replace(/^\d*(?:&>>?|>>?\|?)/, '')) === tail(value)),
      )
      if (STDIN_PATH.test(value) || value.startsWith('<(') || isExpanding(value) || isWritten) isWhole = true
    }
  }
  return { texts, isWhole }
}

// Whether a directory word names its directory as written: not one that
// expands, the previous directory (-) or a home directory (~).
const isSpelled = (word: string) => word !== '-' && !/[$`]/.test(word) && !word.startsWith('~')

// The shell words that may open a simple command without being its program;
// a cd after one moves the shell as a bare cd does.
const KEYWORDS = new Set(['{', '!', 'if', 'then', 'elif', 'else', 'do', 'while', 'until', 'time'])

// The directory a cd or pushd simple command moves to; null when its words do
// not spell it out, for a pushd rotation (+N, -N), or for a popd, which returns
// to a directory they do not name; undefined for any other command.
function dirChange(words: readonly string[]): string | null | undefined {
  let head = 0
  while (KEYWORDS.has(words[head] ?? '')) head++
  const name = words[head] ?? ''
  if (name === 'popd') return null
  if (name !== 'cd' && name !== 'pushd') return undefined
  const operands = words.slice(head + 1).filter(word => !/^-[LPe@]+$/.test(word))
  const target = operands[0] === '--' ? operands[1] : operands[0]
  return target === undefined || target === '' || /^[+-]\d+$/.test(target) || !isSpelled(target) ? null : target
}

// A simple command's words with the subshell parentheses around them taken
// off, and how many subshells open before it and close after it. A close is
// counted only while a subshell is open, so a word such as `$(cat x)` or a
// message ending in `)` keeps its text.
function subshellEdges(words: readonly string[], depth: number): { words: string[]; opens: number; closes: number } {
  const all = [...words]
  let opens = 0
  while (all.length > 0 && (all[0] ?? '').startsWith('(')) {
    const first = all[0] ?? ''
    const bare = first.replace(/^\(+/, '')
    opens += first.length - bare.length
    if (bare !== '') {
      all[0] = bare
      break
    }
    all.shift()
  }
  let closes = 0
  let end = redirectionsStart(all)
  while (end > 0 && closes < depth + opens) {
    const last = all[end - 1] ?? ''
    let bare = last
    let unbalanced = (last.match(/\)/g)?.length ?? 0) - (last.match(/\(/g)?.length ?? 0)
    while (unbalanced > 0 && bare.endsWith(')') && closes < depth + opens) {
      bare = bare.slice(0, -1)
      unbalanced--
      closes++
    }
    if (bare !== '') {
      all[end - 1] = bare
      break
    }
    all.splice(end - 1, 1)
    end--
  }
  return { words: all, opens, closes }
}

// A redirection operator alone, and one with its target in the same word.
const REDIRECTION_BARE = /^(?:\d*|&)(?:>>?\|?|<)$/
const REDIRECTION_ATTACHED = /^(?:\d*|&)(?:>>?\|?|<)(?!\()\S+$/

// Whether a word holds more closing parentheses than opening ones.
const closesMore = (word: string) => (word.match(/\)/g)?.length ?? 0) > (word.match(/\(/g)?.length ?? 0)

// Where a simple command's trailing redirections begin: a subshell closes
// before them, as in `(cd sub && make) > log`. A target that closes a
// parenthesis, as in `(cd sub && make > log)`, is inside the subshell and
// ends the scan.
function redirectionsStart(words: readonly string[]): number {
  let end = words.length
  for (;;) {
    const last = words[end - 1] ?? ''
    if (end >= 1 && REDIRECTION_ATTACHED.test(last) && !closesMore(last)) end -= 1
    else if (end >= 2 && REDIRECTION_BARE.test(words[end - 2] ?? '') && !closesMore(last)) end -= 2
    else return end
  }
}

// The -C directories a git command runs in, in order, read before its
// subcommand (commit's own -C names a commit); null when one is not spelled out.
function gitDirs(words: readonly string[]): string[] | null {
  const dirs: string[] = []
  const git = words.findIndex(word => isProgram(word, 'git'))
  if (git < 0) return dirs
  for (let at = git + 1; at < words.length; at++) {
    const word = words[at] ?? ''
    if (word === 'commit' || word === 'merge' || word === 'commit-tree') break
    if (word !== '-C') continue
    const dir = words[at + 1]
    if (dir === undefined || !isSpelled(dir)) return null
    dirs.push(dir)
    at++
  }
  return dirs
}

// The files a simple command writes afresh: its truncating redirection
// targets, and tee's operands unless it appends. An appending write (`>>`,
// `tee -a`) keeps the text already there, so that file is still read.
function writtenFiles(words: readonly string[]): string[] {
  const files: string[] = []
  words.forEach((word, at) => {
    const redirect = /^(?:\d*|&)>(?!>)\|?(.*)$/.exec(word)
    const target = redirect === null ? undefined : redirect[1] === '' ? words[at + 1] : redirect[1]
    if (target !== undefined && !target.startsWith('&')) files.push(target)
  })
  const tee = words.findIndex(word => isProgram(word, 'tee'))
  const options = words.slice(tee + 1).filter(word => word.startsWith('-'))
  if (tee >= 0 && !options.some(word => word === '--append' || /^-[a-z]*a/.test(word))) files.push(...words.slice(tee + 1).filter(word => !word.startsWith('-')))
  return files
}

/** A file's path: `base` with each of `parts` applied in turn, an absolute part replacing what came before. */
export function sourcePath(base: string, parts: readonly string[]): string {
  return parts.reduce((path, part) => (isAbsolutePath(part) || path === '' ? part : `${path.replace(/[\\/]+$/, '')}/${part}`), base)
}

// A path below `cwd` (the session's directory, `.` when unknown), or absolute,
// with its . and .. segments applied, so two spellings of one file compare
// equal; null when a directory before it is not spelled out.
function sourceKey(cwd: string, dirs: readonly string[] | null, file: string): string | null {
  if (dirs === null && !isAbsolutePath(file)) return null
  const segments: string[] = []
  for (const segment of sourcePath(cwd === '' ? '.' : cwd, [...(dirs ?? []), file]).split('/')) {
    if (segment === '.' || (segment === '' && segments.length > 0)) continue
    if (segment === '..' && segments.length > 0 && segments[segments.length - 1] !== '..' && segments[segments.length - 1] !== '') segments.pop()
    else segments.push(segment)
  }
  return segments.join('/')
}

/** A file a commit or pull request command takes its text from. */
export type GitTextSource = {
  file: string
  /** The directories the file is read below, in order (cd and pushd targets, git -C values); null when one is not spelled out. */
  dirs: string[] | null
  /** Whether an earlier command writes the file, so its text before the command runs is not what git reads. */
  isWritten: boolean
}

/**
 * The files a commit or pull request command takes its text from (`git commit
 * -F`, `gh pr create --body-file`, a `$(cat file)` message), each with the
 * directories it is read below; stdin's names are the command's own text.
 * `cwd`, the session's directory, lets an absolute and a relative spelling of
 * one written file compare equal; `home` expands a file's leading `~/`.
 */
export function gitTextSources(command: string, cwd = '', home = ''): GitTextSource[] {
  const expand = (file: string) => (home !== '' && file.startsWith('~/') ? `${home.replace(/[\\/]+$/, '')}${file.slice(1)}` : file)
  const sources: GitTextSource[] = []
  const written: string[] = []
  // A nested command (nestedTexts) starts in the directories in force where
  // it appears, and a cd inside it ends with it.
  const walk = (text: string, start: string[] | null, depth: number) => {
    let dirs = start
    // The directories in force where each open subshell began: a cd inside one
    // ends with it.
    const outer: (string[] | null)[] = []
    for (const one of shellCommands(text)) {
      const { words, opens, closes } = subshellEdges(one.words, outer.length)
      for (let n = 0; n < opens; n++) outer.push(dirs)
      if (isGitWriteCommand(words)) {
        const own = gitDirs(words)
        const gitRuns = dirs === null || own === null ? null : [...dirs, ...own]
        for (const { kind, value } of messageOptions(words)) {
          const cat = kind === 'text' ? CAT_FILE.exec(value)?.[1] : undefined
          // A substitution runs where the shell is: git -C moves only git.
          const source = kind === 'file' && value !== '' && !STDIN_PATH.test(value) ? { file: expand(value), dirs: gitRuns } : cat === undefined ? undefined : { file: expand(cat), dirs }
          if (source === undefined) continue
          const key = sourceKey(cwd, source.dirs, source.file)
          sources.push({ ...source, isWritten: key !== null && written.includes(key) })
        }
      }
      if (depth < NEST_DEPTH) for (const body of nestedTexts(words)) walk(body, dirs, depth + 1)
      for (const file of writtenFiles(words)) {
        const key = sourceKey(cwd, dirs, file)
        if (key !== null) written.push(key)
      }
      const change = dirChange(words)
      if (change !== undefined) dirs = dirs === null || change === null ? null : [...dirs, change]
      for (let n = 0; n < closes; n++) dirs = outer.pop() ?? dirs
    }
  }
  walk(command, [], 0)
  return sources
}

/** The files a commit or pull request command takes its text from: each source's file (gitTextSources). */
export function gitTextFiles(command: string): string[] {
  return gitTextSources(command).map(source => source.file)
}

/** Whether a tool by this name writes a pull or merge request or commits files. */
export function isGitWriteTool(tool: string): boolean {
  return /pull_request|merge_request|create_commit|create_or_update_file|push_files/.test(tool) && !/read|list|search|get_/.test(tool)
}

/** Whether a subagent type or skill name belongs to dagents. */
export function isDagents(name: string): boolean {
  return name.startsWith('dagents:')
}

/** The agent.spawn fields the seat check reads. */
export type SeatSpawn = {
  subagentType: string
  description: string
  fork: boolean
  model?: string
  parentAgentId?: string
  workflow?: unknown
  isTeammate?: true
  resume?: unknown
}

/**
 * The cockpit's one line while dagents shares the session with another
 * workflow plugin: the plugin ids the standalone workflow-guard check printed,
 * from its `{ exitCode, stdout }` (null when it failed to start). Exit 3 only;
 * any other answer is no conflict.
 */
export function guardLine(result: { exitCode: number | null; stdout: string } | null, root: string): string | null {
  if (result === null || result.exitCode !== 3) return null
  const ids = result.stdout.split('\n').map(line => line.trim().split(/\s+/)[0] ?? '').filter(id => id !== '')
  return `${ids.join(', ')} are enabled together; run node ${root}/scripts/workflow-guard.mjs --host claude`
}

/**
 * What the last `Process:` line of a response says about fast mode
 * (reference/fast-mode.md): 'session' for `Process: fast (session)`, on until
 * another Process line; 'request' for any other `Process: fast`, on for its
 * request; false for any other Process line; null when the text has none.
 * scripts/lib/fast-mode.sh reads the same grammar for the Stop and edit hooks.
 */
export function fastModeLine(text: string): 'session' | 'request' | false | null {
  let found: 'session' | 'request' | false | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^[\s`*]+/, '')
    if (!line.startsWith('Process:')) continue
    found = /^Process:\s*fast\s*\(session\)/.test(line) ? 'session' : /^Process:\s*fast(?![\w-])/.test(line) ? 'request' : false
  }
  return found
}

/** The engine's catch-all agent types: what a dispatch naming no type resolves to. */
const CATCH_ALL = ['general-purpose', 'claude']

/**
 * Why a dagents session's main loop may not start this agent, or null. A fork
 * inherits the session's context and model, and an untyped agent given no
 * model inherits the model: the costs typed seats exist to avoid. Workflow
 * agents, teammates, resumes and spawns inside a subagent are not the main
 * loop's dispatch, and nothing is checked before a dagents skill or agent ran.
 */
export function seatDenial(spawn: SeatSpawn, isPlanSession: boolean): string | null {
  if (!isPlanSession || spawn.parentAgentId !== undefined || spawn.workflow !== undefined || spawn.isTeammate === true || spawn.resume !== undefined) return null
  if (spawn.fork) {
    return "dagents: forks are kept out of dagents sessions. Use dagents:judge-sonnet-high for a read-only check; plans are drafted in the session. See using-dagents §Seats."
  }
  if (CATCH_ALL.includes(spawn.subagentType) && spawn.model === undefined) {
    return 'dagents: name a seat for this dispatch: dagents:judge-sonnet-high or dagents:judge-opus for a review or read-only check, or pass an explicit model (model: "sonnet") to general-purpose. A plan task goes to the implementer seat its **Implementer:** line names, such as dagents:impl-sonnet-medium, unless the plan\'s Execution line names inline. See using-dagents §Seats.'
  }
  return null
}

/** 0.8 → "▰▰▰▰▰▰▰▰▱▱" at width 10; never full below 100%. */
export function bar(share: number, width: number): string {
  const clamped = Math.min(Math.max(share, 0), 1)
  let on = Math.round(clamped * width)
  if (on === width && clamped < 1) on = width - 1
  return '▰'.repeat(on) + '▱'.repeat(width - on)
}

/** The usage ramp: green, yellow, orange, then red. */
export function rampColor(percent: number): string {
  if (percent >= 90) return 'error'
  if (percent >= 75) return '#ff8700'
  return percent >= 50 ? 'warning' : 'success'
}

/** Milliseconds → "3h40m", "2d4h", "12m"; nothing under a minute, so a caller says "now" or "<1m" itself. */
export function duration(ms: number): string {
  if (!(ms >= 60_000)) return ''
  const minutes = Math.floor(ms / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `${days}d${hours}h`
  return hours > 0 ? `${hours}h${minutes % 60}m` : `${minutes}m`
}

/** A handoff's age as the resume offer says it: "handed off 2h5m ago", "handed off just now". */
export function handedOff(ms: number): string {
  return ms < 60_000 ? 'handed off just now' : `handed off ${duration(ms)} ago`
}

/** five_hour → "5h", seven_day → "7d", spend_limit → "spend". */
export function limitLabel(kind: string): string {
  if (kind === 'five_hour') return '5h'
  if (kind === 'seven_day') return '7d'
  return kind.replace(/_limit$/, '').replace(/_/g, ' ')
}

export type PlanStatus = 'pending' | 'in_progress' | 'completed'
export type PlanItem = { id: string; text: string; status: PlanStatus }

/** A TodoWrite call replaces the whole list. */
export function planFromTodos(todos: readonly { content: string; status: PlanStatus }[]): PlanItem[] {
  return todos.map((todo, index) => ({ id: `todo-${index}`, text: todo.content, status: todo.status }))
}

/** A TaskUpdate call moves or retitles one task; `deleted` drops it. */
export function planWithUpdate(
  items: readonly PlanItem[],
  id: string,
  change: { subject?: string; status?: PlanStatus | 'deleted' },
): PlanItem[] {
  const { subject, status } = change
  if (status === 'deleted') return items.filter(item => item.id !== id)
  return items.map(item =>
    item.id === id ? { ...item, text: subject ?? item.text, status: status ?? item.status } : item,
  )
}

export type RepoState = { branch: string; ahead: number; behind: number; changed: number; untracked: number }

/** Reads `git status --porcelain=v2 --branch`. */
export function repoFromPorcelain(text: string): RepoState | null {
  const state: RepoState = { branch: '', ahead: 0, behind: 0, changed: 0, untracked: 0 }
  let oid = ''
  for (const line of text.split('\n')) {
    if (line.startsWith('# branch.oid ')) oid = line.slice(13).trim()
    else if (line.startsWith('# branch.head ')) state.branch = line.slice(14).trim()
    else if (line.startsWith('# branch.ab ')) {
      const match = /\+(\d+) -(\d+)/.exec(line)
      if (match) {
        state.ahead = Number(match[1])
        state.behind = Number(match[2])
      }
    } else if (line.startsWith('? ')) state.untracked += 1
    else if (/^[12u] /.test(line)) state.changed += 1
  }
  if (state.branch === '') return null
  if (state.branch === '(detached)') state.branch = oid === '' ? 'detached' : `@${oid.slice(0, 7)}`
  return state
}

const SPARKS = '▁▂▃▄▅▆▇█'

/** Readings → "▁▃▅█" scaled between their least and most; flat readings sit mid-height. */
export function sparkline(values: readonly number[]): string {
  if (values.length === 0) return ''
  const low = Math.min(...values)
  const span = Math.max(...values) - low
  return values
    .map(value => SPARKS[span === 0 ? 3 : Math.round(((value - low) / span) * (SPARKS.length - 1))])
    .join('')
}

/** One run of a meter: filled, empty, or a mark standing at a share of the width. */
export type TrackPart = { text: string; kind: 'fill' | 'empty' | 'mark'; mark?: string }

/**
 * A meter `width` cells wide filled to `share`, with each mark's glyph in the
 * cell its share lands on (a later mark wins a shared cell). Never full below 100%.
 */
export function track(share: number, width: number, marks: readonly { at: number; glyph: string; name: string }[]): TrackPart[] {
  const filled = bar(share, width)
  const cells: TrackPart[] = [...filled].map(cell => ({ text: cell, kind: cell === '▰' ? 'fill' : 'empty' }))
  for (const mark of marks) {
    if (!(mark.at >= 0 && mark.at <= 1)) continue
    const index = Math.min(width - 1, Math.floor(mark.at * width))
    cells[index] = { text: mark.glyph, kind: 'mark', mark: mark.name }
  }
  // Neighbouring cells of one kind join into one run.
  return cells.reduce<TrackPart[]>((runs, cell) => {
    const last = runs[runs.length - 1]
    if (last !== undefined && last.kind === cell.kind && cell.kind !== 'mark') last.text += cell.text
    else runs.push({ ...cell })
    return runs
  }, [])
}

/**
 * Splits `width` cells among values in proportion, largest remainders first,
 * every nonzero value at least one cell while the width lasts.
 */
export function stackedRuns(values: readonly number[], width: number): number[] {
  const total = values.reduce((sum, value) => sum + Math.max(0, value), 0)
  if (total === 0) return values.map(() => 0)
  const exact = values.map(value => (Math.max(0, value) / total) * width)
  const runs = exact.map(Math.floor)
  let left = width - runs.reduce((sum, run) => sum + run, 0)
  const order = exact.map((value, index) => ({ index, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest)
  for (const { index } of order) {
    if (left === 0) break
    runs[index] = (runs[index] ?? 0) + 1
    left--
  }
  for (const [index, run] of runs.entries()) {
    if (run > 0 || (values[index] ?? 0) <= 0) continue
    const donor = runs.indexOf(Math.max(...runs))
    if ((runs[donor] ?? 0) > 1) {
      runs[donor] = (runs[donor] ?? 0) - 1
      runs[index] = 1
    }
  }
  return runs
}

const WINDOW_MS: Record<string, number> = { five_hour: 5 * 3_600_000, seven_day: 7 * 86_400_000 }

/** How far through its window a rate limit is, 0 to 1, or null for a window of unknown length. */
export function windowElapsed(kind: string, resetsAt: number | null, now: number): number | null {
  const length = WINDOW_MS[kind]
  if (length === undefined || resetsAt === null) return null
  return Math.min(1, Math.max(0, 1 - (resetsAt - now) / length))
}

/** One stretch of text in the status strip, with how it is painted. */
export type Run = { text: string; color?: string; bold?: boolean; dim?: boolean }

/** What the band can show, as the bandLine1 and bandLine2 settings name them. */
export const BAND_SEGMENTS = ['dir', 'git', 'model', 'effort', 'style', 'turn', 'run', 'agents', 'shells', 'ctx', 'cache', 'cost', '5h', '7d', 'time'] as const
export type BandSegment = (typeof BAND_SEGMENTS)[number]
export type BandLayout = readonly [readonly BandSegment[], readonly BandSegment[]]

export const BAND_DEFAULT_LINES: BandLayout = [
  ['dir', 'git', 'model', 'effort', 'style', 'turn', 'run', 'agents', 'shells'],
  ['ctx', 'cache', 'cost', '5h', '7d'],
]

/**
 * The band's lines from the bandLine1 and bandLine2 settings: known names in
 * the order given, each once. Empty is the line's default and none hides it;
 * a segment both lines name stays on the first.
 */
export function bandLinesFrom(one: string, two: string): [BandSegment[], BandSegment[]] {
  const line = (text: string, index: 0 | 1): BandSegment[] => {
    const names = text
      .split(/[\s,]+/)
      .map(name => name.trim().toLowerCase())
      .filter(name => name !== '')
    if (names.length === 0) return [...BAND_DEFAULT_LINES[index]]
    return [...new Set(names.filter((name): name is BandSegment => (BAND_SEGMENTS as readonly string[]).includes(name)))]
  }
  const first = line(one, 0)
  return [first, line(two, 1).filter(name => !first.includes(name))]
}

/**
 * The bandLine1 and bandLine2 settings after turning one segment on or off
 * on a line: turned on, it goes last there and leaves the other line. A line
 * left empty is none; a line in its default order is the empty setting.
 */
export function bandLineToggled(lines: BandLayout, index: 0 | 1, name: BandSegment): [string, string] {
  const next = lines.map((line, at) =>
    at === index && !line.includes(name) ? [...line, name] : line.filter(one => one !== name),
  )
  const setting = (at: 0 | 1): string => {
    const line = next[at] ?? []
    const fallback = BAND_DEFAULT_LINES[at]
    if (line.length === fallback.length && line.every((one, position) => one === fallback[position])) return ''
    return line.length === 0 ? 'none' : line.join(',')
  }
  return [setting(0), setting(1)]
}

/** What the minimized cockpit's band draws. */
export type BandInput = {
  /** The segments each line shows, in order; the defaults when absent. */
  lines?: BandLayout
  cwd: string | null
  /** The repository's root, when the working directory is in one. */
  root: string | null
  home: string | null
  repo: RepoState | null
  /** The context against the handoff budget, over the model's window. */
  context: { tokens: number; limit: number; window: number } | null
  turnsLeft: number | null
  limits: readonly { kind: string; percent: number; resetsAt: number | null }[]
  agents: number
  /** Background shells running, and how long the oldest has run. */
  shells: { count: number; longest: number }
  now: number
  model?: string | null
  effort?: string | null
  /** The output style's name; null for the default style. */
  style?: string | null
  /** The share of the last main turn's input served from the cache, 0 to 1. */
  cache?: number | null
  usd?: number | null
  /** The main turn while it runs, waits on the person or has failed. */
  turn?: { kind: 'running' | 'waiting' | 'asking' | 'failed'; since: number; tool: string | null } | null
  /** A dagents run's tasks, and the review round of the task in flight. */
  run?: { done: number; total: number; round: string | null; blocked: number } | null
  /** True while the main conversation's background work runs: the line holding agents, shells or the turn leads with ◐. */
  isBackground?: boolean
}

const DIR = 'blue'
const GIT = 'magenta'
const AMBER_RUN = '#ff8700'
const COST = '#af87ff'
// The effort's hue rises with it, away from the meters' green-to-red ramp, so
// a color never means both near a limit and set to max.
const EFFORT_COLORS: Record<string, string> = { low: 'gray', medium: 'blue', high: 'cyan', xhigh: '#af87ff', max: 'magenta' }
// Bar widths per tier; 0 draws no bar.
const BAND_WIDTHS = [
  { ctx: 10, limit: 8 },
  { ctx: 6, limit: 5 },
  { ctx: 0, limit: 0 },
  { ctx: 0, limit: 0 },
] as const
export const BAND_TIERS = BAND_WIDTHS.length

/** A shell's age: seconds under a minute, then minutes, hours and days. */
export function shellAge(ms: number): string {
  return ms < 60_000 ? elapsed(ms) : duration(ms)
}

/** The band's two lines at one tier: 0 is the fullest, 3 the most compact. */
export function bandLines(input: BandInput, tier: number): [Run[], Run[]] {
  const sep: Run = { text: tier < 2 ? '  ·  ' : ' · ', dim: true }
  const join = (segments: (Run[] | null)[]) =>
    segments.filter((one): one is Run[] => one !== null && one.length > 0).flatMap((one, index) => (index === 0 ? one : [sep, ...one]))
  const widths = BAND_WIDTHS[Math.min(tier, BAND_TIERS - 1)] ?? BAND_WIDTHS[0]
  const meter = (parts: TrackPart[], color: string, marks: Record<string, string>): Run[] =>
    parts.map(part => ({ text: part.text, color: part.kind === 'fill' ? color : part.kind === 'mark' ? (marks[part.mark ?? ''] ?? color) : undefined, dim: part.kind === 'empty', bold: part.kind === 'mark' }))

  let ctx: Run[] | null = null
  if (input.context !== null) {
    const { tokens, limit, window } = input.context
    const percent = (tokens / limit) * 100
    const color = rampColor(percent)
    const turns = input.turnsLeft
    ctx = [
      { text: 'ctx ', dim: true },
      ...(widths.ctx > 0 ? [...meter(track(tokens / window, widths.ctx, [{ at: limit / window, glyph: '┃', name: 'handoff' }]), color, { handoff: color }), { text: ' ' }] : []),
      { text: `${Math.round(percent)}%`, color, bold: true },
      ...(turns === null || tier >= 3 ? [] : [{ text: tier < 2 ? ` · ≈${turns} ${turns === 1 ? 'turn' : 'turns'}` : ` ≈${turns}t`, color: turns <= 3 ? AMBER_RUN : undefined, dim: turns > 3 }]),
    ]
  }

  const limitOf = (kind: string): Run[] | null => {
    const limit = input.limits.find(one => one.kind === kind)
    if (limit === undefined) return null
    const color = rampColor(limit.percent)
    const gone = windowElapsed(limit.kind, limit.resetsAt, input.now)
    const forecast = limitForecast(limit.kind, limit.percent, limit.resetsAt, input.now)
    const pace: Run[] =
      tier >= 3
        ? []
        : forecast === 'pace'
          ? [{ text: tier < 2 ? ' on pace' : ' ✓', color: 'success' }]
          : typeof forecast === 'number'
            ? [{ text: tier < 2 ? ` out in ${duration(forecast) || '<1m'}` : ` ${duration(forecast) || '<1m'}`, color: AMBER_RUN }]
            : []
    const reset = tier === 0 && limit.resetsAt !== null && forecast !== null && typeof forecast !== 'number' ? [{ text: ` · ${duration(limit.resetsAt - input.now) || 'now'}`, dim: true }] : []
    return [
      { text: `${limitLabel(limit.kind)} `, dim: true },
      ...(widths.limit > 0 ? [...meter(track(limit.percent / 100, widths.limit, gone === null ? [] : [{ at: gone, glyph: '┊', name: 'pace' }]), color, { pace: 'text' }), { text: ' ' }] : []),
      { text: `${Math.round(limit.percent)}%`, color, bold: true },
      ...pace,
      ...reset,
    ]
  }

  const agents: Run[] | null =
    input.agents === 0 ? null : [{ text: '● ', color: 'cyan' }, { text: tier < 2 ? `${input.agents} ${input.agents === 1 ? 'agent' : 'agents'}` : `${input.agents}`, color: 'cyan' }]
  const { count, longest } = input.shells
  const shells: Run[] | null =
    count === 0
      ? null
      : [
          { text: '$ ', color: 'yellow', bold: true },
          { text: tier < 2 ? `${count} ${count === 1 ? 'shell' : 'shells'}` : `${count}`, color: 'yellow' },
          ...(tier >= 3 ? [] : [{ text: tier < 1 ? ' · longest ' : ' · ', dim: true }, { text: shellAge(longest), color: 'yellow' }]),
        ]

  let dir: Run[] | null = null
  if (input.cwd !== null) {
    const { lead, anchor, inner } = pathParts(input.cwd, input.root, input.home)
    const parts = inner.split('/').filter(Boolean)
    const leaf = parts[parts.length - 1] ?? anchor
    dir = (
      tier === 0
        ? [{ text: lead, color: DIR, dim: true }, { text: anchor, color: DIR, bold: true }, { text: inner, color: DIR }]
        : tier === 1
          ? [{ text: anchor, color: DIR, bold: true }, { text: parts.length > 1 ? `/…/${leaf}` : inner, color: DIR }]
          : [{ text: input.root === null ? leaf : anchor, color: DIR, bold: true }]
    ).filter(run => run.text !== '')
  }
  let git: Run[] = []
  if (input.repo !== null) {
    const r = input.repo
    const branch = tier >= 2 && r.branch.length > 16 ? `${r.branch.slice(0, 15)}…` : r.branch
    const counters = [
      r.ahead > 0 ? `↑${r.ahead}` : '',
      tier < 3 && r.behind > 0 ? `↓${r.behind}` : '',
      tier < 2 && r.changed > 0 ? `~${r.changed}` : '',
      tier < 2 && r.untracked > 0 ? `?${r.untracked}` : '',
    ].filter((text, index) => text !== '' && (tier < 3 || index === 0))
    git = [
      { text: '⎇ ', color: GIT },
      { text: branch, color: GIT, bold: true },
      ...(r.changed > 0 || r.untracked > 0 ? [{ text: '*', color: GIT }] : []),
      ...(counters.length > 0 && tier < 3 ? [{ text: ` ${counters.join(' ')}`, color: GIT }] : []),
    ]
  }
  const model: Run[] | null = input.model == null ? null : [{ text: modelName(input.model, tier >= 3), color: 'cyan', bold: true }]
  const effort: Run[] | null = input.effort == null ? null : [{ text: input.effort, color: EFFORT_COLORS[input.effort] ?? 'gray' }]
  const style: Run[] | null = input.style == null ? null : [{ text: tier >= 2 ? clipped(input.style, 12) : input.style, dim: true }]
  const cost: Run[] | null = input.usd == null ? null : [{ text: `$${input.usd.toFixed(2)}`, color: COST, bold: true }]
  const clock = new Date(input.now)
  const time: Run[] = [{ text: `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`, dim: true }]

  let cache: Run[] | null = null
  if (input.cache != null) {
    const percent = input.cache * 100
    // A high hit rate is the good reading, so the ramp runs on what missed.
    const color = rampColor(100 - percent)
    cache = [
      { text: 'cache ', dim: true },
      ...(widths.limit > 0 ? [...meter(track(input.cache, widths.limit, []), color, {}), { text: ' ' }] : []),
      { text: `${Math.round(percent)}%`, color, bold: true },
    ]
  }

  let turn: Run[] | null = null
  if (input.turn != null) {
    const { kind, since, tool } = input.turn
    const age = elapsed(input.now - since)
    turn =
      kind === 'running'
        ? [{ text: '▸ ', color: 'cyan', bold: true }, { text: age, color: 'cyan' }, ...(tier < 2 && tool !== null ? [{ text: ` · ${clipped(tool, 20)}`, dim: true }] : [])]
        : kind === 'failed'
          ? [{ text: 'turn failed', color: 'red', bold: true }]
          : [{ text: kind === 'waiting' ? 'approve? ' : 'asking ', color: 'yellow', bold: true }, { text: age, color: 'yellow' }]
  }

  let run: Run[] | null = null
  if (input.run != null && input.run.total > 0) {
    const { done, total, round, blocked } = input.run
    run =
      blocked > 0
        ? [{ text: `run ${done}/${total}`, color: 'red', bold: true }, ...(tier < 2 ? [{ text: ' blocked', color: 'red' }] : [])]
        : [{ text: `run ${done}/${total}`, color: 'yellow' }, ...(tier < 2 && round !== null ? [{ text: ` r${round}`, color: 'yellow' }] : [])]
  }

  const pieces: Record<BandSegment, Run[] | null> = {
    dir,
    git,
    model,
    effort,
    style,
    turn,
    run,
    agents,
    shells,
    ctx,
    cache,
    cost,
    '5h': limitOf('five_hour'),
    '7d': limitOf('seven_day'),
    time,
  }
  const lineOf = (names: readonly BandSegment[]): Run[] => {
    const parts: Run[][] = []
    let last: BandSegment | null = null
    for (const name of names) {
      const runs = pieces[name]
      if (runs === null || runs.length === 0) continue
      // The branch rides on the path it belongs to, without a separator.
      if (name === 'git' && last === 'dir') parts.push([...(parts.pop() ?? []), { text: ' ' }, ...runs])
      else parts.push(runs)
      last = name
    }
    return join(parts)
  }
  const layout = input.lines ?? BAND_DEFAULT_LINES
  const out: [Run[], Run[]] = [lineOf(layout[0]), lineOf(layout[1])]
  if (input.isBackground === true) {
    const at = layout.findIndex(names => names.some(name => name === 'agents' || name === 'shells' || name === 'turn')) === 1 ? 1 : 0
    out[at] = [{ text: '◐ ', color: AMBER_RUN, bold: true }, ...out[at]]
  }
  return out
}

function clipped(text: string, cells: number): string {
  return text.length > cells ? `${text.slice(0, cells - 1)}…` : text
}

/**
 * Each band line at the fullest tier that fits `width`, stepping down on its
 * own; a line too wide even at the last tier is cut.
 */
export function fitBand(input: BandInput, width: number): [Run[], Run[]] {
  const fit = (which: 0 | 1): Run[] => {
    for (let tier = 0; tier < BAND_TIERS; tier++) {
      const line = bandLines(input, tier)[which]
      if (runsWidth(line) <= width) return line
    }
    return runsCut(bandLines(input, BAND_TIERS - 1)[which], width)
  }
  return [fit(0), fit(1)]
}

// A terminal draws a combining mark, a joiner or a variation selector in no
// cell of its own, and an emoji or an East Asian wide or fullwidth character in
// two. An emoji drawn as text by default (⚠) takes two once U+FE0F asks for its
// emoji presentation (⚠️).
const ZERO_CELLS = /[\p{Mn}\p{Me}\u200b-\u200f\ufe00-\ufe0f]/u
const TWO_CELLS = /[\p{Emoji_Presentation}\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u
const EMOJI = /\p{Emoji}/u

/** The terminal cells a text takes. */
export function cellWidth(text: string): number {
  let cells = 0
  let previous = ''
  for (const char of text) {
    const isWidened = char === '\ufe0f' && EMOJI.test(previous) && !TWO_CELLS.test(previous)
    cells += isWidened ? 1 : ZERO_CELLS.test(char) ? 0 : TWO_CELLS.test(char) ? 2 : 1
    previous = char
  }
  return cells
}

/** The cells a row of runs takes. */
export function runsWidth(runs: readonly Run[]): number {
  return runs.reduce((sum, run) => sum + cellWidth(run.text), 0)
}

/** A row cut to `width` cells, ending in an ellipsis when anything was cut. */
export function runsCut(runs: readonly Run[], width: number): Run[] {
  if (runsWidth(runs) <= width) return [...runs]
  const out: Run[] = []
  let left = Math.max(0, width - 1)
  for (const run of runs) {
    const cells = cellWidth(run.text)
    if (cells <= left) {
      out.push(run)
      left -= cells
      continue
    }
    let text = ''
    for (const char of run.text) {
      if (cellWidth(text + char) > left) break
      text += char
    }
    if (text !== '') out.push({ ...run, text })
    break
  }
  if (width > 0) out.push({ text: '…', dim: true })
  return out
}

// The named colors the rows use, as the theme keys that mean the same.
const THEME_KEYS: Record<string, string> = { green: 'success', red: 'error', yellow: 'warning', cyan: 'suggestion', blue: 'suggestion', magenta: 'planMode', gray: 'subtle', white: 'text' }

/** A named color as the theme key that means the same, so the desktop's theme draws it; a theme key, a hex or any other name passes through. */
export function themeColor(name: string | undefined): string | undefined {
  return name === undefined ? undefined : (THEME_KEYS[name] ?? name)
}

/** A terminal color: a 256-color number becomes hex, orange its own hex, a name stays. */
export function termColor(name: string | null | undefined): string | undefined {
  if (name === null || name === undefined || name === '' || name === 'default') return undefined
  if (name === 'orange') return '#ff8700'
  if (!/^\d{1,3}$/.test(name)) return name
  const n = Number(name)
  if (n > 255) return undefined
  const base = ['#000000', '#800000', '#008000', '#808000', '#000080', '#800080', '#008080', '#c0c0c0',
    '#808080', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#ffffff']
  if (n < 16) return base[n]
  const hex = (v: number) => v.toString(16).padStart(2, '0')
  if (n >= 232) {
    const v = 8 + (n - 232) * 10
    return `#${hex(v)}${hex(v)}${hex(v)}`
  }
  const steps = [0, 95, 135, 175, 215, 255]
  const i = n - 16
  return `#${hex(steps[Math.floor(i / 36)] ?? 0)}${hex(steps[Math.floor(i / 6) % 6] ?? 0)}${hex(steps[i % 6] ?? 0)}`
}

/** "claude-opus-5-5[1m]" → "Opus 5.5", or "Opus" when short. */
export function modelName(id: string, isShort = false): string {
  // Bedrock (us.anthropic.claude-…-v1:0), Vertex (…@20250929) and the older
  // claude-3-5-sonnet order all name the same parts.
  const bare = id
    .replace(/\[.*?\]$/, '')
    .replace(/^.*?claude-/, '')
    .replace(/@.*$/, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/-\d{8}$/, '')
  const parts = bare.split('-')
  const family = parts.find(part => !/^\d+$/.test(part)) ?? bare
  const name = family.charAt(0).toUpperCase() + family.slice(1)
  const version = parts.filter(part => /^\d+$/.test(part)).join('.')
  return isShort || version === '' ? name : `${name} ${version}`
}

/** The account's key: its config directory, "~"-relative under home. */
export function accountKey(configDir: string, home: string): string {
  const dir = slashes(configDir)
  const base = slashes(home)
  if (dir === base) return '~'
  return base !== '' && dir.startsWith(`${base}/`) ? `~${dir.slice(base.length)}` : dir
}

// Frame colors that read on light and dark terminals alike.
const ACCOUNT_COLORS = ['#af87ff', '#5fafff', '#5fd7af', '#ffaf5f', '#ff87af', '#87d75f', '#d787ff', '#5fd7ff'] as const

/** The account's frame color: one of eight, picked from its key, so each account keeps its own. */
export function accountColor(key: string): string {
  let hash = 0
  for (const ch of key) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return ACCOUNT_COLORS[hash % ACCOUNT_COLORS.length] ?? ACCOUNT_COLORS[0]
}

/** Claude's billing type, "stripe_subscription" → "subscription". */
export function billingLabel(billing: string | null): string | null {
  if (billing === null || billing === '') return null
  return billing.replace(/^(stripe|apple|google)_/, '').replace(/_/g, ' ')
}

/** Whether a path is absolute on any platform: rooted at a slash or a drive letter. */
export function isAbsolutePath(path: string): boolean {
  return /^([\\/]|[a-z]:[\\/])/i.test(path)
}

/**
 * Whether a stat rejection means the path does not exist: only for ENOENT, or,
 * with no code, when the path above it is a directory and not a link. Any other
 * code refuses.
 */
export function statMissing(error: unknown, isAboveDir: boolean): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code === 'ENOENT' : isAboveDir
}

/**
 * Where a ledger's plan name may be read, in order: an absolute name as
 * written; a document name under each checkout's own docs directory; any
 * other name under each checkout. The session's checkout comes first. An older
 * ledger cites its plan as docs/dforge/<rest>, docs/forge/<rest> or
 * docs/superpowers/<rest>; each still names docs/dagents/<rest>: ledgers are
 * never rewritten.
 */
export function planCandidates(plan: string, checkouts: readonly { root: string; docsDir: string }[]): string[] {
  if (isAbsolutePath(plan)) return [plan]
  const name = plan.replace(/^\.\//, '')
  const doc = /^docs\/(?:dagents|dforge|forge|superpowers)(?:\/(.*))?$/.exec(name)
  const under = (dir: string) => (doc?.[1] ? `${dir}/${doc[1]}` : dir)
  const seen = new Set<string>()
  return checkouts.filter(one => !seen.has(one.root) && Boolean(seen.add(one.root))).map(one => (doc ? under(one.docsDir) : `${one.root}/${name}`))
}

function slashes(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '')
}

/**
 * The working directory in three tones: what leads to the
 * repository, the repository's name, and the path inside it.
 */
export function pathParts(cwd: string, root: string | null, home: string | null): { lead: string; anchor: string; inner: string } {
  const tilde = (path: string) => {
    const h = home === null ? '' : slashes(home)
    return h !== '' && (path === h || path.startsWith(`${h}/`)) ? `~${path.slice(h.length)}` : path
  }
  const at = slashes(cwd)
  const top = root === null ? null : slashes(root)
  const anchorPath = top !== null && (at === top || at.startsWith(`${top}/`)) ? top : at
  const cut = anchorPath.lastIndexOf('/')
  const lead = cut <= 0 ? '' : tilde(anchorPath.slice(0, cut + 1))
  return { lead, anchor: anchorPath.slice(cut + 1) || anchorPath, inner: at.slice(anchorPath.length) }
}

/**
 * The repository's name: `owner/name` from its origin remote (scp-style or
 * URL, `.git` dropped), else the root folder's name.
 */
export function repoName(remote: string | null, root: string): string {
  const path = (remote ?? '')
    .trim()
    .replace(/\.git\/?$/, '')
    .replace(/\/+$/, '')
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*\//i, '')
    .replace(/^[^@/]+@[^:/]+:/, '')
  const parts = path.split('/').filter(Boolean)
  if (parts.length >= 2) return parts.slice(-2).join('/')
  if (parts.length === 1) return parts[0] ?? ''
  const top = slashes(root).replace(/\/+$/, '')
  return top.slice(top.lastIndexOf('/') + 1) || top
}

/** The working folder: the way there dim, the repository bold, the rest plain. */
export function folderRuns(cwd: string, root: string | null, home: string | null): Run[] {
  const { lead, anchor, inner } = pathParts(cwd, root, home)
  return [
    ...(lead === '' ? [] : [{ text: lead, color: DIR, dim: true }]),
    { text: anchor, color: DIR, bold: true },
    ...(inner === '' ? [] : [{ text: inner, color: DIR }]),
  ]
}

/**
 * How many main turns until the context reaches the budget, at the average
 * growth of the last few turns; null with too little to go on, no growth, or
 * already past it.
 */
export function turnsToBudget(perTurn: readonly number[], limit: number): number | null {
  const recent = perTurn.slice(-6)
  const last = recent[recent.length - 1]
  if (recent.length < 3 || last === undefined || last >= limit) return null
  // A compaction's drop is no step; a turn that added nothing still counts.
  const steps = recent.slice(1).map((value, index) => value - (recent[index] ?? value)).filter(step => step >= 0)
  const growth = steps.length === 0 ? 0 : steps.reduce((sum, step) => sum + step, 0) / steps.length
  if (growth === 0) return null
  return Math.max(1, Math.ceil((limit - last) / growth))
}

/**
 * Where a rate limit is headed at the pace spent so far in its window: the
 * milliseconds until it runs out when that comes before the reset, 'pace' when
 * it lasts, null when the window is too young or its length unknown.
 */
export function limitForecast(kind: string, percent: number, resetsAt: number | null, now: number): number | 'pace' | null {
  const length = WINDOW_MS[kind]
  if (length === undefined || resetsAt === null || percent <= 0 || percent >= 100) return null
  const spent = length - (resetsAt - now)
  if (spent < 10 * 60_000) return null
  const left = ((100 - percent) / percent) * spent
  return now + left < resetsAt ? left : 'pace'
}

/** One task's state in a dagents SDD ledger. */
export type LedgerTask = {
  n: number
  state: 'assigned' | 'complete' | 'blocked' | 'waiting' | 'deferred'
  /** The fix or review round in flight, "2/5" or "1/2". */
  round: string | null
  /** The seat the task was assigned to. */
  seat: string | null
  isClean: boolean
  reason: string | null
  /** What a waiting task asks, the text after "waiting — ". */
  question: string | null
}

/** What a run's ledger says: its plan, each task it names, and whether the final review came back clean. */
export type Ledger = { plan: string | null; tasks: LedgerTask[]; isFinished: boolean }

/** Reads the subagent-driven-development ledger (progress.md) as its grammar writes it. */
export function parseLedger(text: string): Ledger {
  const tasks = new Map<number, LedgerTask>()
  const task = (n: number) => {
    const found: LedgerTask = tasks.get(n) ?? { n, state: 'assigned', round: null, seat: null, isClean: false, reason: null, question: null }
    tasks.set(n, found)
    return found
  }
  let plan: string | null = null
  let isFinished = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const header = /^#\s*SDD ledger\s*[—-]+\s*plan:\s*(.+)$/.exec(line)
    if (header) {
      plan = header[1]?.trim() ?? null
      continue
    }
    if (/^Final review: clean/.test(line)) {
      isFinished = true
      continue
    }
    const group = /^Group (\d+-\d+|\d+(?:,\d+)*): review round (\d+\/\d+)/.exec(line)
    if (group) {
      const list = group[1] ?? ''
      const range = /^(\d+)-(\d+)$/.exec(list)
      const named: number[] = []
      if (range) for (let n = Number(range[1]); n <= Number(range[2]); n++) named.push(n)
      else named.push(...list.split(',').map(Number))
      for (const n of named) {
        const one = task(n)
        if (one.state === 'assigned') one.round = group[2] ?? null
      }
      continue
    }
    const match = /^Task (\d+): (.*)$/.exec(line)
    if (!match) continue
    // A Ruling, parked or deferred line names a task without starting it.
    const n = Number(match[1])
    const rest = match[2] ?? ''
    const assigned = /^implementer (\S+) \(assigned/.exec(rest)
    if (assigned) {
      const one = task(n)
      one.seat = assigned[1] ?? null
      if (one.state !== 'complete' && one.state !== 'deferred') one.state = 'assigned'
      one.reason = null
      one.question = null
      continue
    }
    const round = /^fix round (\d+\/\d+)/.exec(rest)
    if (round) {
      task(n).round = round[1] ?? null
      continue
    }
    if (/^complete\b/.test(rest)) {
      const one = task(n)
      // Only the parenthesised clause before " — " says how it closed: the checkpoint after it is free text.
      const clause = /^complete\s*(\([^)]*\))?/.exec(rest)?.[1] ?? ''
      one.state = /^\(deferred by the auto run\)$/.test(clause) ? 'deferred' : 'complete'
      one.round = null
      one.isClean = /review clean/.test(clause)
      one.question = null
      continue
    }
    const waiting = /^waiting\s+[—–-]\s+(.*)$/.exec(rest)
    if (waiting) {
      const one = task(n)
      if (one.state === 'complete' || one.state === 'deferred') continue
      one.state = 'waiting'
      one.question = waiting[1]?.trim() || null
      continue
    }
    const blocked = /^BLOCKED\s*[—-]+\s*(.*)$/.exec(rest)
    if (blocked) {
      const one = task(n)
      one.state = 'blocked'
      one.reason = blocked[1]?.trim() || null
    }
  }
  return { plan, tasks: [...tasks.values()].sort((a, b) => a.n - b.n), isFinished }
}

/** A plan file's tasks, from its "### Task N: title" headings outside fenced blocks, as plan_tasks in scripts/lib/plan.sh reads them. */
export function planTasks(text: string): { n: number; title: string }[] {
  const out: { n: number; title: string }[] = []
  // CommonMark's rule, as plan.sh has it: a fence closes only at a bare marker of its character at least as long.
  let fence = ''
  for (const line of text.split(/\r?\n/)) {
    if (fence !== '') {
      const marker = line.replace(/^ {0,3}/, '').trimEnd()
      if (/^(`+|~+)$/.test(marker) && marker[0] === fence[0] && marker.length >= fence.length) fence = ''
      continue
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (open) {
      fence = open[1] ?? ''
      continue
    }
    const match = /^#+[ \t]+Task[ \t]+(\d+)(?=[ \t:.-]|$)[ \t]*[:.\-—]?[ \t]*(.*)$/.exec(line)
    if (match && !out.some(one => one.n === Number(match[1]))) out.push({ n: Number(match[1]), title: (match[2] ?? '').trim() })
  }
  return out
}

// A plan's last tasks join its final phase once this many or fewer remain
// (CTX_TAIL_TASKS in scripts/lib/context.sh).
const TAIL_TASKS = 2

/**
 * Whether a run is at its plan's tail or in its final phase: at most
 * TAIL_TASKS tasks left by its plan, or its final review clean. Neither hands
 * off. Without the plan the ledger names only the tasks begun, so only the
 * final review counts.
 */
export function isPlanTail(run: { done: number; total: number; isFinished: boolean; isPlanRead: boolean }): boolean {
  return run.isFinished || (run.isPlanRead && run.total > 0 && run.total - run.done <= TAIL_TASKS)
}

const RUN_ORDER: Readonly<Record<string, number>> = { assigned: 0, waiting: 0, blocked: 1, pending: 2, complete: 3, deferred: 3 }

/** The first `size` of a run's tasks as the Run card lists them: in flight, blocked, not started, then done, each in plan order. */
export function runList<T extends { n: number; state: string }>(tasks: readonly T[], size: number): T[] {
  return [...tasks].sort((a, b) => (RUN_ORDER[a.state] ?? 2) - (RUN_ORDER[b.state] ?? 2) || a.n - b.n).slice(0, size)
}

/** Milliseconds → "42s", "2m14s", "1h05m": a turn's clock, to the second under an hour. */
export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}m`
}

/** What the session is doing, as the Now row reads it. */
export type ActivityInput = {
  kind: 'idle' | 'running' | 'waiting' | 'asking' | 'failed' | 'interrupted' | 'background'
  since: number
  turnStartedAt: number | null
  step: number
  tool: string | null
  agent: string | null
  detail: string | null
  lastTurnMs: number | null
  endedAt: number | null
  isSent: boolean
}

const AMBER = '#ffaf5f'

/** The main conversation's background work, as the Now row names it. */
export type ActivityWork = { shells: readonly { command: string; startedAt: number }[]; agents: number }

/** A command's first line that is not blank, trimmed; empty when every line is. */
export function commandLine(command: string): string {
  return (command.split('\n').find(line => line.trim() !== '') ?? '').trim()
}

/** A shell's name on its row: its description's first line that is not blank, else its command's. */
export function shellName(shell: CockpitShell): string {
  return commandLine(shell.description ?? '') || commandLine(shell.command)
}

/** Text cut to `width` characters, the last an ellipsis. */
export function clip(text: string, width: number): string {
  const chars = [...text]
  return chars.length <= width ? text : chars.slice(0, width - 1).join('') + '…'
}

/** A command's first line, cut to `width` characters with an ellipsis. */
function commandExcerpt(command: string, width: number): string {
  const chars = [...commandLine(command)]
  return chars.length <= width ? chars.join('') : `${chars.slice(0, width - 1).join('')}…`
}

/** The Now row: one line, whatever the state, so the pane never jumps. */
export function nowLine(now: ActivityInput, at: number, work: ActivityWork = { shells: [], agents: 0 }): Run[] {
  const sep: Run = { text: ' · ', dim: true }
  const sent: Run[] = now.isSent ? [sep, { text: 'Discord ✓', dim: true }] : []
  switch (now.kind) {
    case 'running':
      return [
        { text: '● ', color: 'cyan', bold: true },
        { text: 'running ' },
        { text: elapsed(at - (now.turnStartedAt ?? now.since)), color: 'cyan', bold: true },
        ...(now.step > 0 ? [sep, { text: `step ${now.step}`, dim: true }] : []),
        ...(now.tool === null ? [] : [sep, { text: now.tool }]),
        ...(now.tool !== null && now.agent !== null ? [{ text: ' in ', dim: true }, { text: now.agent, color: 'magenta' }] : []),
      ]
    case 'waiting':
      return [
        { text: '⏳ approve? ', color: AMBER, bold: true },
        ...(now.detail === null ? [] : [{ text: now.detail }, sep]),
        { text: elapsed(at - now.since), color: AMBER, bold: true },
        ...sent,
      ]
    case 'asking':
      return [
        { text: '❓ Claude is asking ', color: AMBER, bold: true },
        { text: elapsed(at - now.since), color: AMBER, bold: true },
        ...(now.detail === null ? [] : [sep, { text: now.detail }]),
        ...sent,
      ]
    case 'failed':
      return [
        { text: '✗ last turn failed', color: 'error', bold: true },
        ...(now.detail === null ? [] : [{ text: ` ${now.detail}` }]),
        ...(now.lastTurnMs === null ? [] : [sep, { text: elapsed(now.lastTurnMs), dim: true }]),
        ...sent,
      ]
    case 'interrupted':
      return [
        { text: '■ interrupted', color: AMBER, bold: true },
        ...(now.detail === null ? [] : [sep, { text: now.detail }]),
        ...(now.endedAt === null ? [] : [sep, { text: at - now.endedAt < 60_000 ? 'just now' : `${duration(at - now.endedAt)} ago`, dim: true }]),
      ]
    case 'background': {
      const count = work.shells.length
      const newest = work.shells.reduce<{ command: string; startedAt: number } | null>((last, shell) => (last === null || shell.startedAt > last.startedAt ? shell : last), null)
      const oldest = count === 0 ? null : Math.min(...work.shells.map(shell => shell.startedAt))
      const line = newest === null ? '' : commandExcerpt(newest.command, 40)
      return [
        { text: '◐ background', color: AMBER, bold: true },
        ...(count === 0 ? [] : [sep, { text: `${count} ${count === 1 ? 'shell' : 'shells'}` }]),
        ...(line === '' ? [] : [sep, { text: line, dim: true }]),
        ...(oldest === null ? [] : [sep, { text: shellAge(at - oldest), color: AMBER, bold: true }]),
        ...(work.agents === 0 ? [] : [sep, { text: `${work.agents} ${work.agents === 1 ? 'agent' : 'agents'}`, color: 'cyan' }]),
        ...sent,
      ]
    }
    default:
      return [
        { text: '○ idle', dim: true },
        ...(now.lastTurnMs === null ? [] : [sep, { text: 'last turn ', dim: true }, { text: elapsed(now.lastTurnMs) }]),
        ...(now.endedAt === null ? [] : [sep, { text: `ended ${duration(at - now.endedAt) || '<1m'} ago`, dim: true }]),
      ]
  }
}

// Commands that start something meant to run until stopped: a dev server, a
// watcher, a followed log.
const SERVICES = [
  /^(npm|pnpm|yarn|bun)( run)? (dev|start|serve|preview|watch)(:(?!build\b)|\s|$)/,
  /^((npx|bunx|pnpm exec) )?(vite(?! build)(\s|$)|next (dev|start)|nuxt dev|astro dev|webpack serve|ng serve|nodemon)/,
  /^python3? -m http\.server/,
  /^(uvicorn|flask run|rails (s|server))(\s|$)/,
  /^docker(-| )compose up(?!.*\s(-d|--detach)(\s|$))/,
  /^tail -[fF](\s|$)/,
  /^cargo watch(\s|$)/,
  /\s--watch(All)?(=(?!(false|0)(\s|$))|\s|$)/,
]

/** Whether a background command, by its first line, starts a service that never ends on its own. */
export function isServiceCommand(command: string): boolean {
  return command
    .split('\n')[0]!
    .split(/&&|\|\||;/)
    .map(part => part.trim().replace(/^(\w+=\S*\s+)+/, ''))
    .some(part => SERVICES.some(pattern => pattern.test(part)))
}

/** Whether a release (`2.1.295`) is at least `least`, compared part by part; an unreadable one is not. */
export function isAtLeast(base: string | undefined, least: string): boolean {
  const parts = (text: string) => text.split('-')[0]!.split('.').map(Number)
  if (base === undefined || !/^\d+\.\d+\.\d+/.test(base)) return false
  const have = parts(base)
  const want = parts(least)
  for (let i = 0; i < want.length; i++) {
    if ((have[i] ?? 0) !== want[i]) return (have[i] ?? 0) > want[i]!
  }
  return true
}

/**
 * What a handoff note offers to resume: the `**Next:**` line of its
 * `## Next session` block. scripts/next-step writes a first prompt into that
 * block only when a next session has work to start, so without one (a finished
 * plan, or a blocked task its human partner must rule on) there is no offer.
 */
export function resumeOfferOf(text: string): { next: string; prompt: string | null } | null {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex(line => /^## Next session\s*$/.test(line))
  if (start < 0) return null
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '))
  const block = lines.slice(start + 1, end < 0 ? undefined : end)
  const paste = block.findIndex(line => line.trim() === 'Paste as the first prompt:')
  if (paste < 0) return null
  const next = block.find(line => line.startsWith('**Next:**'))?.slice('**Next:**'.length).trim() ?? ''
  if (next === '') return null
  const open = block.findIndex((line, index) => index > paste && line.trim() !== '')
  const close = open < 0 || !block[open]?.startsWith('```') ? -1 : block.findIndex((line, index) => index > open && line.startsWith('```'))
  const prompt = close < 0 ? '' : block.slice(open + 1, close).join('\n').trim()
  return { next, prompt: prompt === '' ? null : prompt }
}

/**
 * The last next-step marker line in a text: what the block was computed from,
 * and when, in milliseconds. `subject=` runs to the last ` at=`; `-` is none.
 */
export function markerOf(text: string): { kind: string; subject: string | null; at: number } | null {
  const lines = text.split(/\r?\n/)
  for (let index = lines.length - 1; index >= 0; index--) {
    const fields = /^<!-- next-step: (.*) at=(-?\d+) -->$/.exec(lines[index]!.trim())
    if (fields === null) continue
    const kind = /(?:^| )kind=(\S+)/.exec(fields[1]!)?.[1] ?? ''
    const subject = / subject=(.*)$/.exec(fields[1]!)?.[1] ?? '-'
    return { kind, subject: subject === '-' ? null : subject, at: Number(fields[2]) * 1000 }
  }
  return null
}

/** The registers a next-step ruling prompt names: "Continue the work recorded in `a.md`, `b.md`: …". */
export function promptRegisters(prompt: string): string[] {
  const names = /^Continue the work recorded in (.*?): /.exec(prompt)?.[1] ?? ''
  return [...names.matchAll(/`([^`]+\.md)`/g)].map(match => match[1] ?? '')
}

// The states scripts/lib/register.sh counts as unresolved (REGISTER_UNRESOLVED).
const UNRESOLVED_STATES = ['open', 'planned', 'doing', 'verify']

/** Whether a register's table holds a row whose state is still unresolved. */
export function hasUnresolvedRows(text: string): boolean {
  return text.split(/\r?\n/).some(line => {
    const cells = line.split(/(?<!\\)\|/)
    return cells.length === 8 && /^\d+$/.test(cells[1]?.trim() ?? '') && UNRESOLVED_STATES.includes(cells[5]?.trim() ?? '')
  })
}

/** finish.json as dagents's finish-choice writes it; null when unreadable. */
export function parseFinish(text: string): CockpitFinish | null {
  try {
    const raw = JSON.parse(text) as Record<string, unknown>
    const action = raw.action
    if (action !== 'merge' && action !== 'pr' && action !== 'keep' && action !== 'wait') return null
    return {
      action,
      base: typeof raw.base === 'string' ? raw.base : null,
      answer: typeof raw.answer === 'string' ? raw.answer : null,
    }
  } catch {
    return null
  }
}

/**
 * The Run card's finish row: the option chosen before the run, until
 * finishing carries it out or you answer the menu yourself.
 */
export function finishLine(finish: CockpitFinish): Run[] {
  if (finish.answer !== null) return []
  const label =
    finish.action === 'merge'
      ? `merge into ${finish.base ?? 'the base branch'}`
      : finish.action === 'pr'
        ? 'push and open a PR'
        : finish.action === 'keep'
          ? 'keep the branch'
          : 'ask me'
  return [{ text: 'Finish ', dim: true }, { text: label, bold: finish.action !== 'wait' }, { text: ' when done', dim: true }]
}

/** A background task's end as its notification reads: `<task-id>` and `<status>`. */
export function tasksEnded(text: string): { id: string; status: string }[] {
  const ended: { id: string; status: string }[] = []
  for (const block of text.split('<task-notification>').slice(1)) {
    const id = /<task-id>\s*([^<\s]+)\s*<\/task-id>/.exec(block)?.[1]
    if (id === undefined) continue
    ended.push({ id, status: /<status>\s*([^<\s]+)\s*<\/status>/.exec(block)?.[1] ?? 'completed' })
  }
  return ended
}

/** A remote client's surface as a person names the device. */
export function deviceName(surface: string): string {
  return surface === 'mobile' ? 'phone' : surface === 'desktop' ? 'desktop app' : surface === 'vscode' ? 'VS Code' : surface
}

/** Remote Control as the cockpit can see it: the devices attached, or the startup setting. */
export function remoteRuns(clients: readonly { surface: string }[], setting: string | null): Run[] {
  if (clients.length > 0) {
    const names = [...new Set(clients.map(one => deviceName(one.surface)))]
    const what = clients.length === 1 ? names[0]! : names.length === 1 ? `${clients.length} ${names[0]}s` : `${clients.length} devices`
    return [{ text: '● ', color: 'green', bold: true }, { text: 'connected' }, { text: ' · ', dim: true }, { text: what, color: 'green' }]
  }
  if (setting === 'true') return [{ text: '○ ', color: 'green' }, { text: 'on', color: 'green' }, { text: ' · no device yet', dim: true }]
  return [{ text: '○ not connected', dim: true }]
}

/** The run in an auto-run state file when it is bound to `sessionId`, active or not; else null. */
export function autoRunFor(text: string, sessionId: string): CockpitAutoRun | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const s = parsed as Record<string, unknown>
  if (s.session !== sessionId) return null
  const word = (value: unknown) => (typeof value === 'string' ? value : null)
  const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  const launch = (typeof s.launch === 'object' && s.launch !== null ? s.launch : {}) as Record<string, unknown>
  const mismatch = (typeof s.mismatch === 'object' && s.mismatch !== null ? s.mismatch : {}) as Record<string, unknown>
  return {
    active: s.active === true,
    phase: word(s.phase) ?? 'spec',
    pending: s.pending === 'clear' || s.pending === 'resume' || s.pending === 'switch' ? s.pending : null,
    plan: word(s.plan),
    compactions: count(s.compactions),
    // The run's total; s.resumes is the self-resume cap's count, reset at each task.
    resumes: count(typeof s.totals === 'object' && s.totals !== null ? (s.totals as Record<string, unknown>).resumes : 0),
    stopped: word(s.stopped),
    resumePrompt: word(s.resumePrompt),
    stalledAt: typeof s.stalledAt === 'number' && Number.isFinite(s.stalledAt) ? s.stalledAt : null,
    launch: typeof launch.model === 'string' && typeof launch.effort === 'string' ? { model: launch.model, effort: launch.effort } : null,
    // A resume rewrites the run's version: the first mismatch stays in the
    // state for the finishing counters but is no longer live.
    mismatch: typeof mismatch.run === 'string' && typeof mismatch.call === 'string' && !(typeof s.version === 'string' && s.version !== mismatch.run)
      ? { run: mismatch.run, call: mismatch.call }
      : null,
  }
}

function runFields(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** The session's run among run files (scripts/lib/auto-run.sh ar_path): its active one, else the one it started last; null when none names it. */
export function autoRunPick(files: { path: string; text: string }[], sessionId: string): { path: string; text: string } | null {
  let latest: { file: { path: string; text: string }; startedAt: string } | null = null
  for (const file of files) {
    const s = runFields(file.text)
    if (s === null || s.session !== sessionId) continue
    if (s.active === true) return file
    const startedAt = typeof s.startedAt === 'string' ? s.startedAt : ''
    if (latest === null || startedAt >= latest.startedAt) latest = { file, startedAt }
  }
  return latest?.file ?? null
}

/** The texts of the active runs whose owner `isAlive` judges gone (false); an unknown liveness (null) is not gone. */
export function goneRuns(texts: string[], isAlive: (session: string) => boolean | null): string[] {
  return texts.filter(text => {
    const owner = activeRunOwner(text)
    return owner !== null && isAlive(owner) === false
  })
}

/** A spec path as the pane names it: the file name without its `YYYY-MM-DD-` prefix and `-design.md`. */
export function specName(spec: string): string {
  return (spec.split(/[\\/]/).pop() ?? spec).replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/-design\.md$/, '')
}

/**
 * A run file's box when one of `sessionIds` stopped it because its owner was
 * gone (scripts/auto-run stop --stale): C10's rows; null otherwise.
 */
export function stoppedRunBox(text: string, sessionIds: readonly string[]): CockpitStoppedRun | null {
  const s = runFields(text)
  if (s === null || s.active === true) return null
  const { stopped, stoppedBy, spec } = s
  if (typeof stopped !== 'string' || !stopped.startsWith('owner session ') || !stopped.includes(' is gone')) return null
  if (typeof stoppedBy !== 'string' || !sessionIds.includes(stoppedBy)) return null
  // A repository can ship a run file, and ↻ Resume run puts its id and spec in
  // a prompt submitted as the person's own: only plain ones get a box, and a
  // workspace holding a control character gets none. The workspace itself never
  // reaches the prompt: it is only cd-prefix --dir's argument, which prints
  // git's own spelling of a checkout of this repository, or nothing.
  const id = runIdOf(text)
  const path = typeof spec === 'string' ? spec : ''
  const named = typeof s.workspace === 'string' && s.workspace !== '' ? s.workspace : null
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(id) || !/^[A-Za-z0-9._/\\-]{0,240}$/.test(path)) return null
  if (named !== null && /[\u0000-\u001f\u007f-\u009f]/.test(named)) return null
  const workspace = named !== null && named.length <= 4096 ? named : null
  const questions = (Array.isArray(s.decisions) ? s.decisions : []).map(one =>
    typeof one === 'object' && one !== null && typeof (one as Record<string, unknown>).question === 'string' ? String((one as Record<string, unknown>).question) : '',
  )
  const n = questions.length
  const name = specName(path)
  return {
    id,
    spec: path,
    workspace,
    startedAt: typeof s.startedAt === 'string' ? s.startedAt : '',
    lines: [
      n === 0 ? `⏹ stopped ${name}` : `⏹ ${n} decision${n === 1 ? '' : 's'} · stopped ${name}`,
      'left by a closed session',
      ...questions.slice(0, 3).map(question => `· ${question.replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ')}`),
      ...(n > 3 ? [`+${n - 3} more`] : []),
    ],
  }
}

/** The prompt `↻ Resume run` submits; `prefix` is what `auto-run cd-prefix --dir` printed. */
export function stoppedRunPrompt(root: string, prefix: string, run: { id: string; spec: string }, resumeSkill: string): string {
  return `Resume the stopped auto run ${run.id} (${run.spec}): run ${prefix}bash ${root}/scripts/auto-run resume --run ${run.id}, then continue it with ${resumeSkill}.`
}

/** The settings notice from a doctor report (`{at, count, backup, keys}`); null when it names no key or does not parse. */
export function settingsNoticeOf(text: string, plugin: string): string | null {
  const keys = runFields(text)?.keys
  if (!Array.isArray(keys)) return null
  const named = keys.filter((key): key is string => typeof key === 'string' && key !== '')
  if (named.length === 0) return null
  return `removed ${named[0]}${named.length > 1 ? ` +${named.length - 1} more` : ''} · backup in ~/.${plugin}`
}

/** A run file's id: its runId, `legacy` without one. */
export function runIdOf(text: string): string {
  const runId = runFields(text)?.runId
  return typeof runId === 'string' && runId !== '' ? runId : 'legacy'
}

/** The session that owns an active run in an auto-run state file; null when no run is active or the file does not parse. */
export function activeRunOwner(text: string): string | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const s = parsed as Record<string, unknown>
  return s.active === true && typeof s.session === 'string' && s.session !== '' ? s.session : null
}

/** The plan file the last task-brief, task-step or next-step call in a shell command names; null when none names one. */
export function namedPlan(command: string): string | null {
  let found: string | null = null
  for (const { words } of shellCommands(command)) {
    const at = words.findIndex(word => PLAN_SCRIPT.test(word))
    if (at < 0) continue
    for (let i = at + 1; i < words.length; i++) {
      const word = words[i] ?? ''
      if (VALUED_OPTIONS.has(word)) i++
      else if (word.startsWith('--')) continue
      else if (word.endsWith('.md')) {
        found = word
        break
      }
    }
  }
  return found
}

const PLAN_SCRIPT = /scripts[\\/](?:task-brief|task-step|next-step)$/
// The options of those scripts whose value is a separate word, a .md path among them.
const VALUED_OPTIONS = new Set(['--notes', '--draft', '--handoff', '--key', '--host', '--next', '--phase', '--suite', '--suite-base', '--rereview', '--review'])

/** The line an auto run's turn ends on, by the pending action it answers. */
export const AUTO_SENTINELS: Readonly<Record<string, string>> = { clear: 'Auto run: clearing', switch: 'Auto run: switching' }

/** Whether `answer`'s last non-blank line is the sentinel for `pending`. */
export function endsOnSentinel(answer: string, pending: string | null): boolean {
  const sentinel = pending === null ? undefined : AUTO_SENTINELS[pending]
  if (sentinel === undefined) return false
  const lines = answer.split('\n').map(line => line.trimEnd()).filter(line => line !== '')
  return lines[lines.length - 1] === sentinel
}

/**
 * The next step for a bound run held only by background work, taken every
 * RECONCILE_MS: another prompt, or, once `cap` prompts in a row found the same
 * launches under the same pending action, the failure of the stage that action
 * names (`isStaged`) in place of a further prompt.
 */
export function reconcileStep(
  seen: { key: string; count: number },
  key: string,
  isStaged: boolean,
  cap: number,
): { action: 'prompt' | 'fail'; seen: { key: string; count: number } } {
  const count = seen.key === key ? seen.count : 0
  if (isStaged && count >= cap) return { action: 'fail', seen: { key: '', count: 0 } }
  return { action: 'prompt', seen: { key, count: count + 1 } }
}

/**
 * The budget line an auto run's phase prints (reference/session-budget.md), as
 * the cockpit measures it: `limit` is the budget the pane shows and `note` the
 * size at which the run's handoff note is sent, null where the phase never
 * hands off; `hard` is always null, since no line here has a hard limit.
 * Strict mode gives the plan lines 150% of the task budget and lets a plan's
 * tail, its final phase and finishing run past the budget. Relaxed mode
 * measures against the final-phase limit, the plan lines against 150% of the
 * computed task budget, and never hands off once every task is complete.
 */
export function runLimits(
  phase: string,
  plan: { isTail: boolean; isDone: boolean },
  isRelaxed: boolean,
  configured: number,
  window: number,
  compactWindow?: number,
): { limit: number; note: number | null; hard: number | null } {
  const final = finalLimitFor(window, compactWindow)
  const budget = budgetFor(isRelaxed ? 0 : configured, undefined, window, compactWindow)
  if (phase === 'spec' || phase === 'plan') {
    const limit = Math.min(Math.floor((budget * 150) / 100), final)
    return { limit, note: limit, hard: null }
  }
  if (isRelaxed) return { limit: final, note: phase === 'final' || phase === 'finish' || plan.isDone ? null : final, hard: null }
  return { limit: budget, note: phase === 'final' || phase === 'finish' || plan.isTail || plan.isDone ? null : budget, hard: null }
}
