// The one check of this repository, the same for whoever changes it and for CI:
//   node scripts/check.mjs                 before a commit: all but the slow suites; it names what it left out
//   node scripts/check.mjs --all           everything, which takes many minutes: GitHub does it for each push
//   node scripts/check.mjs <part>...       only these parts, each whole, as CI's jobs do
//     manifests  names, addresses and versions agree: the plugin's, the oldest Claude Code, and CI's
//     pages      every relative link, anchor and picture of a page is there, and a picture has its words
//     messages   the form of each commit message, and no AI attribution; --since <commit> says from where
//     validate   `claude plugin validate`
//     names      what the texts call by name is there; the settings' schema is whole
//     shell      the scripts hold nothing that macOS or Git Bash reads in another way, and can be started there
//     types      the cockpit's types, where Claude Code has laid its own
//     tests      the suites of scripts/suites.mjs
//     cockpit    the cockpit's own tests
//   node scripts/check.mjs --installed [--marketplace <source>] [--version <tag>]
//                                          after a release: both apps install the plugin from the marketplace
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = 'plugins/dagents';
const ADDRESS = 'https://github.com/drai-plugins/dagents';
const MARKETPLACE = 'drai-plugins';
const TYPES = ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'build', 'ci', 'chore', 'style', 'revert'];
const SUBJECT = 72;

const read = rel => readFileSync(join(ROOT, rel), 'utf8');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 30_000, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitSays = (...args) => { try { return git(...args); } catch { return null; } };
const lines = text => (text ?? '').split('\n').filter(Boolean);
/** The files of the repository as Git sees them, new ones too, ignored ones not. */
const tracked = (...paths) => lines(git('ls-files', '--cached', '--others', '--exclude-standard', '--', ...paths)).filter(rel => existsSync(join(ROOT, rel)));

// ---- Programs ----

const onWindows = process.platform === 'win32';
/** Runs a program to its end, or for `limit` seconds, and then ends what it started; its words, and null as `code` when it is not there. */
function run(command, args, { limit, env = process.env }) {
  return new Promise(done => {
    let said = '';
    // On Windows npm's programs are .cmd files, which start only through a shell.
    const child = onWindows && command !== process.execPath
      ? spawn([command, ...args].map(one => (/^[\w.@:/\\-]+$/.test(one) ? one : `"${one}"`)).join(' '), { cwd: ROOT, env, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : spawn(command, args, { cwd: ROOT, env, detached: !onWindows, stdio: ['ignore', 'pipe', 'pipe'] });
    const end = () => {
      if (child.exitCode !== null) return;
      if (onWindows) spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { timeout: 10_000, stdio: 'ignore', windowsHide: true });
      else try { process.kill(-child.pid, 'SIGKILL'); } catch {}
    };
    const timer = setTimeout(() => { said += `\nended after its limit of ${limit} s`; end(); }, limit * 1000);
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { said += chunk; });
    child.on('error', error => { clearTimeout(timer); done({ code: error.code === 'ENOENT' ? null : 1, said: error.message }); });
    child.on('close', code => { clearTimeout(timer); done({ code: code ?? 1, said }); });
  });
}
const CLAUDE = process.env.CLAUDE || 'claude';
const hasClaude = () => existsSync(CLAUDE) || spawnSync(onWindows ? 'where' : 'which', [CLAUDE], { timeout: 10_000, stdio: 'ignore', windowsHide: true }).status === 0;

/** Runs `work` with a home of its own, so that no check reads or changes the settings of whoever runs it. */
async function withHome(work) {
  const home = mkdtempSync(join(tmpdir(), 'dagents-check-'));
  try {
    for (const one of ['.claude', '.codex']) mkdirSync(join(home, one));
    return await work({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), CODEX_HOME: join(home, '.codex'), DISABLE_AUTOUPDATER: '1' }, home);
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

// ---- The parts: each answers what is wrong, in lines, and may say what it left out or what it saw ----

function manifests() {
  const faults = [];
  const must = (isSo, words) => { if (!isSo) faults.push(words); };
  const [claude, codex] = ['.claude-plugin', '.codex-plugin'].map(dir => JSON.parse(read(`${PLUGIN}/${dir}/plugin.json`)));
  must(claude.name === 'dagents' && codex.name === 'dagents', `both manifests name the plugin dagents, not ${claude.name} and ${codex.name}`);
  must(/^\d+\.\d+\.\d+$/.test(claude.version), `a version is three numbers, not ${claude.version}`);
  for (const key of ['version', 'description']) must(claude[key] === codex[key], `the two manifests have not the same ${key}: ${claude[key]} | ${codex[key]}`);
  for (const key of ['homepage', 'repository']) must(claude[key] === ADDRESS, `${key} is ${claude[key]}, not ${ADDRESS}`);
  // Without the field Codex would run hooks/hooks.json, which is Claude Code's.
  must(JSON.stringify(codex.hooks) === '{}', "the Codex manifest's hooks are {}");
  for (const one of [claude.types, codex.skills, codex.mcpServers]) must(typeof one === 'string' && existsSync(join(ROOT, PLUGIN, one)), `a manifest names ${one}, which is not there`);
  for (const one of JSON.parse(read(`${PLUGIN}/hooks/hooks.json`)).modules) must(existsSync(join(ROOT, PLUGIN, 'hooks', one)), `hooks/hooks.json names ${one}, which is not there`);
  // The oldest Claude Code: the manifest keeps older ones out, the pages say it, and CI tests with it.
  const oldest = /^>=(\d+\.\d+\.\d+)$/.exec(claude.engines?.['claude-code'])?.[1];
  must(oldest !== undefined, 'engines names the oldest Claude Code, as ">=2.1.353"');
  const told = pagesOf().flatMap(page => [...read(page).matchAll(/\b(\d+\.\d+\.\d+)\s+or\s+newer\b/g)].map(([, version]) => [page, version]));
  must(told.length > 0, `no page says "${oldest} or newer"`);
  for (const [page, version] of told) must(version === oldest, `${page} says ${version} or newer, and engines ${oldest}`);
  const ci = /^ +CLAUDE_VERSION: (\S+)$/m.exec(existsSync(join(ROOT, '.github/workflows/check.yml')) ? read('.github/workflows/check.yml') : '')?.[1];
  must(ci === oldest, `CI's CLAUDE_VERSION is ${ci}, and engines names ${oldest}`);
  return { faults };
}

/** What people and sessions read: not the tests' samples. */
const pagesOf = () => tracked('*.md').filter(rel => !rel.startsWith('tests/'));
const withoutCode = text => text.replace(/^( *)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *\2`*~* *$/gm, '').replace(/(`+)[^`]([\s\S]*?[^`])??\1(?!`)/g, code => code.replace(/[^\n]/g, 'x'));
/** The anchors of a page as GitHub makes them: of each heading, a second one of the same words with a number, and those written by hand. */
function anchorsOf(text) {
  const seen = new Map();
  const bare = text.replace(/^( *)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *\2`*~* *$/gm, '');
  const made = [...bare.matchAll(/^ {0,3}#{1,6} +(.+?)(?: +#+)? *$/gm)].map(([, words]) => {
    const slug = words.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '').replaceAll(' ', '-');
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count === 0 ? slug : `${slug}-${count}`;
  });
  return new Set([...made, ...[...bare.matchAll(/<\w+[^>]* (?:id|name)="([^"]+)"/g)].map(([, id]) => id)]);
}
function pages() {
  const faults = [];
  const anchors = new Map();
  for (const page of pagesOf()) {
    const text = withoutCode(read(page));
    const tags = [...text.matchAll(/<(img|a|source)\b([^>]*)>/g)].map(([, tag, rest]) => ({ tag, ...Object.fromEntries([...rest.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, value])) }));
    const pictures = [...text.matchAll(/!\[([^\]]*)\]\(\s*<?([^)>\s]+)/g)].map(([, alt, src]) => ({ alt, src })).concat(tags.filter(one => one.tag === 'img').map(({ alt, src }) => ({ alt, src })));
    for (const { alt, src } of pictures) if (!alt?.trim()) faults.push(`${page}: the picture ${src} has no words (alt) for whoever does not see it`);
    const written = [...text.matchAll(/\]\(\s*<?([^)>\s]+)/g), ...text.matchAll(/^ {0,3}\[[^\]]+\]:\s*<?([^>\s]+)/gm)].map(([, target]) => target);
    const targets = [...written, ...tags.flatMap(({ src, href, srcset }) => [src, href, ...(srcset ?? '').split(',').map(one => one.trim().split(/\s+/)[0])]).filter(Boolean)];
    for (const target of new Set(targets)) {
      if (/^(?:[a-z][a-z+.-]*:|\/\/)/i.test(target)) continue;
      const [path, anchor] = target.split('#');
      const to = path === '' ? page : posix.normalize(posix.join(path.startsWith('/') ? '' : posix.dirname(page), decodeURIComponent(path.split('?')[0])));
      if (to.startsWith('../') || !existsSync(join(ROOT, to))) faults.push(`${page}: ${target} is not there`);
      else if (anchor && to.endsWith('.md')) {
        if (!anchors.has(to)) anchors.set(to, anchorsOf(read(to)));
        if (!anchors.get(to).has(decodeURIComponent(anchor))) faults.push(`${page}: ${to} has no heading #${anchor}`);
      }
    }
  }
  return { faults };
}

const AI = String.raw`(?:claude(?: (?:code|opus|sonnet|haiku|fable|\d)[^<\n]*)?|(?:openai )?codex|chatgpt|gpt-[^<\n]*|(?:github )?copilot|cursor(?: agent)?|gemini[^<\n]*|devin[^<\n]*)`;
const AI_ADDRESS = String.raw`[^\s<>]*@(?:[\w-]+\.)?(?:anthropic|openai|cursor)\.com|[^\s<>]*copilot[^\s<>]*@users\.noreply\.github\.com`;
const ATTRIBUTION = [
  [new RegExp(String.raw`^co-authored-by:\s*(?:${AI}\s*<|.*<(?:${AI_ADDRESS})>)`, 'im'), 'names an AI as co-author'],
  [/^claude-session:|\bclaude\.ai\/(?:code|chat|share)\b/im, 'links a session'],
  [/🤖|\bgenerated (?:with|by)\b.*\b(?:claude|codex|copilot|chatgpt|cursor|gemini|AI)\b/i, 'says that an AI wrote it'],
];
const AI_PERSON = new RegExp(String.raw`^(?:${AI}\s*<|.*<(?:${AI_ADDRESS})>)`, 'i');
/** The first commit not to read: the one asked for; else the main branch as GitHub has it; null, and so every commit, where there is none. */
function startOf(since) {
  const from = since ?? 'refs/remotes/origin/main';
  // GitHub names no commit for a run started by hand, zeros for the first push of a branch, and one that is gone after a forced push.
  if (from === '' || /^0+$/.test(from)) return null;
  return gitSays('rev-parse', '--verify', '--quiet', '--end-of-options', `${from}^{commit}`);
}
function messages({ since }) {
  if (gitSays('rev-parse', '--verify', 'HEAD') === null) return { faults: [], saw: 'no commit yet' };
  if (git('rev-parse', '--is-shallow-repository') === 'true') return { faults: ['this checkout has only a part of the commits: fetch them all (fetch-depth: 0)'] };
  const start = startOf(since);
  const commits = git('log', '--format=%h%x1f%P%x1f%an <%ae>%x1f%cn <%ce>%x1f%s%x1f%B%x1e', ...(start === null ? [] : [`${start}..HEAD`]), '--').split('\x1e').map(one => one.trim()).filter(Boolean).map(one => one.split('\x1f'));
  const faults = commits.flatMap(([hash, parents, author, committer, subject, body]) => {
    const wrong = [];
    // Git and GitHub write the subject of a merge and of a revert, and a squash gets the pull request's number behind it.
    const isWritten = !parents.includes(' ') && !subject.startsWith('Revert "');
    const own = subject.replace(/ \(#\d+\)$/, '');
    if (isWritten && !new RegExp(`^(?:${TYPES.join('|')})(?:\\([^()]+\\))?!?: \\S`).test(own)) wrong.push(`begins with no type, as "fix(scope): …" does (${TYPES.join(', ')})`);
    if (isWritten && [...own].length > SUBJECT) wrong.push(`has a subject of ${[...own].length} characters, over ${SUBJECT}`);
    for (const [form, words] of ATTRIBUTION) if (form.test(body)) wrong.push(words);
    if (AI_PERSON.test(author) || AI_PERSON.test(committer)) wrong.push('has an AI as author or committer');
    return wrong.map(words => `${hash} "${subject}" ${words}`);
  });
  return { faults, saw: `${commits.length} commits, ${start === null ? 'every one there is' : `since ${start.slice(0, 7)}`}` };
}

/** The settings view of the cockpit draws every setting from the schema, so a fault there shows only on somebody's screen. */
const GROUPS = ['Cockpit', 'Minimized', 'Context', 'Workflow', 'Process', 'Finish', 'Notifications'], UNITS = ['k', '%', 's', 'min'], ZEROS = ['auto', 'off', 'any', 'hidden', 'unset'];
function faultsOfSetting(key, spec) {
  const isNumber = spec?.type === 'number';
  const isIn = value => (spec.min === undefined || value >= spec.min) && (spec.max === undefined || value <= spec.max);
  const doesFit = {
    boolean: () => typeof spec.default === 'boolean',
    // Whole, and never between 0 and the floor.
    number: () => Number.isInteger(spec.default) && isIn(spec.default) && (spec.floor === undefined || spec.default === 0 || spec.default >= spec.floor),
    enum: () => Array.isArray(spec.values) && spec.values.includes(spec.default),
    string: () => typeof spec.default === 'string',
  };
  if (key === 'darkmem') return ['the key is reserved'];
  if (!Object.hasOwn(doesFit, spec?.type)) return [`type is one of ${Object.keys(doesFit).join(', ')}`];
  return [
    [GROUPS.includes(spec.group), `group is one of ${GROUPS.join(', ')}`],
    [['title', 'description', 'label'].every(one => typeof spec[one] === 'string' && spec[one] !== ''), 'title, description and label are texts'],
    [!(spec.label?.length > 16), 'label has at most 16 characters'],
    [['dagents', 'claude'].includes(spec.target), 'target is dagents or claude'],
    [spec.env === undefined || /^[A-Z][A-Z0-9_]*$/.test(spec.env), 'env names a variable'],
    [spec.step === undefined || spec.step > 0, 'step is above 0'],
    [spec.unit === undefined || (isNumber && UNITS.includes(spec.unit)), `unit is one of ${UNITS.join(', ')}, on a number`],
    [spec.zero === undefined || (isNumber && ZEROS.includes(spec.zero)), `zero is one of ${ZEROS.join(', ')}, on a number`],
    [spec.enforcedBy === undefined || ['script', 'skill'].includes(spec.enforcedBy), 'enforcedBy is script or skill'],
    [spec.keepDefault === undefined || spec.keepDefault === true, 'keepDefault is true or not there'],
    [spec.floor === undefined || (isNumber && spec.min === 0 && spec.floor >= 1 && !(spec.floor > spec.max)), 'floor lies between 1 and max, on a number whose min is 0'],
    [doesFit[spec.type](), 'default does not fit its type'],
  ].filter(([isSo]) => !isSo).map(([, words]) => words);
}
async function names() {
  const faults = [];
  const isThere = name => [`skills/${name}/SKILL.md`, `agents/${name}.md`, `commands/${name}.md`].some(one => existsSync(join(ROOT, PLUGIN, one)));
  for (const rel of tracked(PLUGIN)) {
    // A name with `<` behind it is a form to fill in, as impl-<model>-<effort>.
    for (const [index, line] of read(rel).split('\n').entries()) for (const [, name] of line.matchAll(/\bdagents:([a-z0-9-]+)(?![a-z0-9-]*<)/g)) if (!isThere(name)) faults.push(`${rel}:${index + 1}: there is no skill, agent or command dagents:${name}`);
  }
  const { default: schema } = await import(pathToFileURL(join(ROOT, PLUGIN, 'config/schema.mjs')).href);
  for (const [key, spec] of Object.entries(schema)) faults.push(...faultsOfSetting(key, spec).map(words => `${PLUGIN}/config/schema.mjs: ${key}: ${words}`));
  return { faults };
}

/** Without Claude Code a part that somebody asked for has failed: an end with 0 would read as checked. */
const needsClaude = isWhole => (isWhole || process.env.CI ? { faults: ['Claude Code is not installed: `claude`, or the program that CLAUDE names'] } : { faults: [], left: 'Claude Code is not installed' });
const outcome = ({ code, said }) => ({ faults: code === 0 ? [] : [said.trim() || `ended with ${code}`] });
const validate = async ({ isWhole }) => (hasClaude() ? withHome(async env => outcome(await run(CLAUDE, ['plugin', 'validate', PLUGIN], { limit: 60, env }))) : needsClaude(isWhole));

/** The files with a `#!` line that Git holds as plain ones: Linux and macOS refuse to start such a file, and Windows never says so. */
const unstartable = () => lines(git('ls-files', '--stage')).filter(line => line.startsWith('100644')).map(line => line.split('\t')[1])
  .filter(rel => existsSync(join(ROOT, rel)) && read(rel).startsWith('#!'));
async function shell() {
  const { faults } = outcome(await run(process.execPath, ['scripts/lint-portability.mjs'], { limit: 60 }));
  return { faults: [...faults, ...unstartable().map(rel => `${rel}: not executable on Linux and macOS: git update-index --chmod=+x ${rel}`)] };
}

async function types() {
  const ran = await run(process.execPath, ['scripts/test-mod.mjs', '--types', '--limit', '100'], { limit: 120 });
  return ran.code === 3 ? { faults: [], left: ran.said.trim().replace('test-mod: ', '') } : outcome(ran);
}

/** The files that differ from the main branch as GitHub has it, or null where nothing tells. */
function changedFiles() {
  const base = gitSays('merge-base', 'refs/remotes/origin/main', 'HEAD');
  return base === null ? null : new Set([...lines(git('diff', '--name-only', base)), ...lines(git('ls-files', '--others', '--exclude-standard'))]);
}
async function tests({ isWhole }) {
  const suites = async (args, limit = 300) => run(process.execPath, ['scripts/suites.mjs', ...args], { limit });
  const told = ran => {
    const { faults } = outcome(ran);
    return { faults: faults.map(said => said.split('\n').filter(line => !/^(?:ok |   not judged)/.test(line)).join('\n').trim()), ran: Number(/^suites: (\d+) ran/m.exec(ran.said)?.[1] ?? 0) };
  };
  // Every suite has its own limit; this one is for all together.
  if (isWhole) { const { faults, ran } = told(await suites([], 7200)); return { faults, saw: `${ran} suites` }; }
  const listed = async (...args) => lines((await suites([...args, '--list'])).said);
  const [all, quick, changed] = [await listed(), await listed('--quick'), changedFiles() ?? new Set()];
  const slow = all.filter(one => !quick.includes(one));
  const own = [...new Set(slow.map(one => one.split(' ')[0]).filter(path => changed.has(path)))];
  const each = [told(await suites(['--quick'])), ...(own.length === 0 ? [] : [told(await suites(own, 1800))])];
  const left = slow.filter(one => !own.includes(one.split(' ')[0])).length;
  return { faults: each.flatMap(one => one.faults), saw: `${each.reduce((sum, one) => sum + one.ran, 0)} suites`, ...(left === 0 ? {} : { left: `${left} slow suites: node scripts/suites.mjs <name> runs those of what you changed` }) };
}

async function cockpit({ isWhole }) {
  if (!hasClaude()) return needsClaude(isWhole);
  const ran = await run(process.execPath, ['scripts/test-mod.mjs'], { limit: 440 });
  return { ...outcome(ran), saw: `${/^Ran (\d+) tests?\b/m.exec(ran.said)?.[1] ?? 'no'} tests` };
}

const PARTS = { manifests, pages, messages, names, shell, validate, types, tests, cockpit };

// ---- After a release ----

/** Installs dagents in both apps as people do, each in an empty home, and looks at what came. */
async function installed({ marketplace, version }) {
  const wanted = (version ?? JSON.parse(read(`${PLUGIN}/.claude-plugin/plugin.json`)).version).replace(/^\D+/, '');
  if (/^[\w.-]+\/[\w.-]+$/.test(marketplace) && !existsSync(marketplace)) {
    const { status } = await fetch(`https://github.com/${marketplace}`, { method: 'HEAD', signal: AbortSignal.timeout(20_000) });
    if (status !== 200) return { faults: [], left: `the marketplace ${marketplace} is not published yet (GitHub answers ${status})` };
  }
  const id = `dagents@${MARKETPLACE}`;
  const apps = [
    ['Claude Code', CLAUDE, [['marketplace', 'add', marketplace], ['install', id]], '.claude'],
    ['Codex', process.env.CODEX || 'codex', [['marketplace', 'add', marketplace], ['add', id]], '.codex'],
  ];
  const each = await Promise.all(apps.map(([name, program, steps, folder]) => withHome(async (env, home) => {
    for (const step of steps) {
      const { code, said } = await run(program, ['plugin', ...step], { limit: 120, env });
      if (code !== 0) return [`${name}: plugin ${step.join(' ')}: ${said.trim() || `ended with ${code}`}`];
    }
    const cache = join(home, folder, 'plugins/cache', MARKETPLACE, 'dagents');
    const found = existsSync(cache) ? readdirSync(cache) : [];
    if (!found.includes(wanted)) return [`${name} installed ${found.join(', ') || 'nothing'}, and ${wanted} was released`];
    const files = readdirSync(join(cache, wanted), { recursive: true }).map(one => String(one).replaceAll('\\', '/'));
    const missing = ['skills/using-dagents/SKILL.md', 'hooks/cockpit/register.tsx', '.codex-plugin/mcp.json'].filter(one => !files.includes(one));
    const extra = files.filter(one => /\.(?:test|fixture)\b/.test(one));
    return [...missing.map(one => `${name}: ${one} did not come`), ...extra.map(one => `${name}: ${one} came, and is a test's`)];
  })));
  const faults = each.flat();
  return { faults, ...(faults.length === 0 ? { saw: `dagents ${wanted} in both apps` } : {}) };
}

// ---- What was asked ----

function fail(words) {
  console.error(`check: ${words}`);
  process.exit(2);
}
let asked;
try {
  asked = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean', default: false }, since: { type: 'string' }, installed: { type: 'boolean', default: false }, marketplace: { type: 'string', default: `${MARKETPLACE}/marketplace` }, version: { type: 'string' } } });
} catch (error) { fail(error.message); }
const { values: { all, since, installed: isInstalled, marketplace, version }, positionals } = asked;
const unknown = positionals.filter(one => !Object.hasOwn(PARTS, one));
if (unknown.length > 0) fail(`no part is called ${unknown.join(', ')}: ${Object.keys(PARTS).join(', ')}`);
if (isInstalled && (all || positionals.length > 0)) fail('--installed is a check of its own');

const isWhole = all || positionals.length > 0;
const asks = positionals.length > 0 ? positionals : Object.keys(PARTS).filter(one => all || one !== 'cockpit');
const work = isInstalled ? [['installed', () => installed({ marketplace, version })]] : asks.map(name => [name, () => PARTS[name]({ since, isWhole })]);
const results = await Promise.all(work.map(async ([name, does]) => {
  const started = Date.now();
  const result = await Promise.resolve().then(does).catch(error => ({ faults: [error.stack ?? String(error)] }));
  const seconds = Math.round((Date.now() - started) / 1000);
  const [isLeft, isBad] = [result.left !== undefined && result.saw === undefined, result.faults.length > 0];
  if (isBad) console.log(`${name}: FAILED${result.saw === undefined ? '' : `, ${result.saw}`}\n${result.faults.map(one => `  ${one.replace(/\n/g, '\n  ')}`).join('\n')}`);
  else if (!isLeft) console.log(`${name}: ok${result.saw === undefined ? '' : `, ${result.saw}`}${seconds > 1 ? `, ${seconds} s` : ''}`);
  return { name, isBad, left: result.left };
}));
const left = [...results.filter(one => one.left !== undefined).map(one => `${one.name}: ${one.left}`), ...(isWhole || isInstalled ? [] : ["cockpit: its own tests, which take minutes: node scripts/check.mjs --all"])];
for (const one of left) console.log(`${process.env.CI ? '::notice::' : ''}not checked: ${one}`);
const bad = results.filter(one => one.isBad).map(one => one.name);
if (bad.length > 0) console.log(`Failed: ${bad.join(', ')}`);
process.exitCode = bad.length > 0 ? 1 : 0;
