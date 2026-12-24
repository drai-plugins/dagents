// lib/turn-refs.sh's turn_primary, and the base commit turn-end reads from a
// turn stamp's .refs file.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const isDir = (p) => Boolean(statSync(p, { throwIfNoEntry: false })?.isDirectory());

// turnPrimary(commonDir) → the primary checkout: COMMON's parent, or else the
// first worktree git lists for it; '' when that directory is gone.
export function turnPrimary(commonDir) {
  if (!commonDir) return '';
  let dir;
  if (commonDir.endsWith('/.git')) dir = commonDir.slice(0, -'/.git'.length);
  else {
    const result = spawnSync('git', [`--git-dir=${commonDir}`, 'worktree', 'list', '--porcelain'], { encoding: 'utf8', timeout: 10000 });
    const first = (result.stdout || '').replace(/\r/g, '').split('\n')[0];
    dir = first.startsWith('worktree ') ? first.slice('worktree '.length) : '';
  }
  return dir && isDir(dir) ? dir : '';
}

// turnBase(stamp, root) → the commit on the first STAMP.refs line, from line 3
// on, whose worktree is ROOT; '' when there is none.
export function turnBase(stamp, root) {
  let text;
  try {
    text = readFileSync(`${stamp}.refs`, 'utf8');
  } catch {
    return '';
  }
  const lines = text.replace(/\r/g, '').split('\n').slice(2);
  for (const line of lines) {
    const fields = line.split('\t');
    if (fields[1] === root) return fields[0];
  }
  return '';
}
