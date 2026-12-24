#!/usr/bin/env node
// Releases a plugin once a commit since its last release has changed one of its files:
//   node scripts/release.mjs <plugin> --checked <commit> [--tag <prefix>] [--branch <name>] [--dry-run]
// The commits' words choose the version: `feat:` raises the middle number, `!` behind the type
// or a BREAKING CHANGE the first, anything else the last. A plugin that has no tag yet goes out
// as the version in its manifest. <branch> is what the marketplace installs from: it moves here
// and nowhere else, so nobody receives a commit that is not released.
// In GitHub Actions the step's output `made` is the tag of a release that this run made.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values: { checked, tag: prefix, branch, 'dry-run': isDryRun }, positionals: [plugin] } = parseArgs({
  allowPositionals: true,
  options: { checked: { type: 'string' }, tag: { type: 'string', default: 'v' }, branch: { type: 'string' }, 'dry-run': { type: 'boolean', default: false } },
});
if (plugin === undefined || checked === undefined) throw new Error('usage: release.mjs <plugin> --checked <commit> [--tag <prefix>] [--branch <name>] [--dry-run]');
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', timeout: 60_000, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const git = (...args) => run('git', args);
const lines = text => text.split('\n').filter(Boolean);

const manifests = ['.claude-plugin', '.codex-plugin'].map(dir => `plugins/${plugin}/${dir}/plugin.json`).filter(path => existsSync(path));
const current = JSON.parse(readFileSync(manifests[0], 'utf8')).version;
const last = lines(git('tag', '--list', `${prefix}[0-9]*`, '--sort=-v:refname', '--merged', 'HEAD'))[0];

const FIRST = 'The first release of dagents: brainstorming, planning and execution by implementer agents on a model ladder, with a judge for each task, external Codex and Antigravity executors, and on Claude Code a cockpit and auto run.';

function commitsSince(tag) {
  const out = git('log', '--no-merges', '--format=%h%x1f%s%x1f%b%x1e', ...(tag ? [`${tag}..HEAD`] : []), '--', `plugins/${plugin}/`);
  return out.split('\x1e').map(one => one.trim()).filter(Boolean).map(one => {
    const [hash, subject, body = ''] = one.split('\x1f');
    const [, type = '', mark, words = subject] = /^(\w+)(?:\([^)]*\))?(!)?: (.+)$/.exec(subject) ?? [];
    return { hash, type, words, isBreaking: mark === '!' || /^BREAKING[ -]CHANGE:/m.test(body) };
  });
}
function next(version, commits) {
  const [major, minor, patch] = version.split('.').map(Number);
  if (commits.some(one => one.isBreaking)) return `${major + 1}.0.0`;
  if (commits.some(({ type }) => type === 'feat')) return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}
/** What a user of the plugin reads: the subjects in groups, without those that change nothing for them. */
function notesOf(commits) {
  const groups = { Added: [], Fixed: [], Changed: [] };
  for (const { hash, type, words, isBreaking } of commits) {
    if (['test', 'ci', 'chore', 'style'].includes(type) && !isBreaking) continue;
    const group = isBreaking ? 'Changed' : { feat: 'Added', fix: 'Fixed' }[type] ?? 'Changed';
    groups[group].push(`- ${isBreaking ? '**Breaking:** ' : ''}${words[0].toUpperCase()}${words.slice(1)} (${hash})`);
  }
  const written = Object.entries(groups).filter(([, list]) => list.length > 0).map(([name, list]) => `### ${name}\n\n${list.join('\n')}`);
  return written.join('\n\n') || 'Nothing that you would notice.';
}
const titleOf = tag => `${plugin} ${tag.slice(prefix.length)}`;
function publish(tag) {
  if (lines(run('gh', ['release', 'list', '--limit', '200', '--json', 'tagName', '--jq', '.[].tagName'])).includes(tag)) return;
  run('gh', ['release', 'create', tag, '--verify-tag', '--title', titleOf(tag), '--notes', git('tag', '--list', tag, '--format=%(contents:body)')]);
  console.log(`published ${titleOf(tag)}`);
}
let made;
function release() {
  const moved = `main has moved on from ${checked.slice(0, 7)}: the run of its newest commit releases it`;
  if (git('rev-parse', 'HEAD') !== checked) return moved;
  const commits = commitsSince(last);
  if (commits.length === 0) return `no commit since ${last} changes ${plugin}: nothing to release`;
  const version = last ? next(current, commits) : current;
  const tag = `${prefix}${version}`;
  const notes = last ? notesOf(commits) : FIRST;
  if (isDryRun) return `would release ${plugin} ${version}\n${notes}`;
  if (last) {
    for (const path of manifests) {
      const text = readFileSync(path, 'utf8');
      const raised = text.replace(`"version": "${current}"`, `"version": "${version}"`);
      if (raised === text) throw new Error(`${path} does not say version ${current}`);
      writeFileSync(path, raised);
    }
    git('commit', '--quiet', '-m', `chore(${plugin}): release ${version}`, '--', ...manifests);
  }
  // The notes' headings begin with #, which Git else takes for a comment.
  git('tag', '-a', tag, '--cleanup=whitespace', '-m', titleOf(tag), '-m', notes);
  // In one step: main never holds a release commit without its tag, and the marketplace never one without main.
  try {
    git('push', '--quiet', '--atomic', 'origin', 'HEAD:refs/heads/main', `refs/tags/${tag}`, ...(branch ? [`HEAD:refs/heads/${branch}`] : []));
  } catch (error) {
    git('fetch', '--quiet', 'origin', 'main');
    if (git('rev-parse', 'FETCH_HEAD') === checked) throw error;
    return moved;
  }
  made = tag;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `made=${tag}\n`);
  return `released ${plugin} ${version}`;
}
console.log(release());
// Last, and for the release before as well: one whose page GitHub refused gets it from the next run.
if (!isDryRun) for (const tag of [last, made].filter(Boolean)) publish(tag);
