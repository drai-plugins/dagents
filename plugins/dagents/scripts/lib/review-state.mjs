// Extend a worktree snapshot with explicitly protected workflow directories.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const native = value => process.platform === 'win32'
  ? value.replace(/^\/(?:cygdrive\/)?([a-z])\//i, '$1:/') : value;
function canonical(value) {
  const absolute = path.resolve(native(value));
  if (fs.existsSync(absolute)) return fs.realpathSync(absolute);
  const parent = path.dirname(absolute);
  if (parent === absolute) return absolute;
  return path.join(canonical(parent), path.basename(absolute));
}
function within(root, file) {
  const relative = path.relative(root, file);
  return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}
function manifest(root) {
  const entries = [];
  function visit(file, relative) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) { entries.push({ path: relative, kind: 'missing' }); return; }
    const entry = { path: relative, mode: stat.mode & 0o777 };
    if (stat.isSymbolicLink()) {
      throw new Error(`protected state contains a symlink: ${file}; use enforced read-only review`);
    } else if (stat.isDirectory()) {
      entries.push({ ...entry, kind: 'directory' });
      for (const name of fs.readdirSync(file).sort()) visit(path.join(file, name), relative ? `${relative}/${name}` : name);
    } else if (stat.isFile()) {
      entries.push({ ...entry, kind: 'file', hash: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') });
    } else throw new Error(`unsupported protected state entry: ${file}`);
  }
  visit(root, '');
  return entries;
}

try {
  const [snapshotFile, output, ...requested] = process.argv.slice(2);
  if (!snapshotFile || !output || !requested.length) throw new Error('supply the snapshot, destination, and protected workflow roots');
  const snapshot = JSON.parse(fs.readFileSync(snapshotFile, 'utf8'));
  const roots = [...new Set(requested.map(value => path.resolve(native(value))))].sort();
  const destination = canonical(output);
  if ([canonical(snapshot.root), ...roots.map(canonical)].some(root => within(root, destination))) throw new Error('review snapshot must be outside the worktree and protected state');
  const outputStat = fs.lstatSync(native(output), { throwIfNoEntry: false });
  if (outputStat && !outputStat.isFile()) throw new Error('review snapshot destination must be a regular file');
  snapshot.reviewRoots = roots;
  snapshot.reviewState = roots.map(root => ({ root, resolved: canonical(root), entries: manifest(canonical(root)) }));
  process.stdout.write(JSON.stringify(snapshot));
} catch (error) {
  console.error(`review-snapshot: ${error.message}`);
  process.exitCode = 2;
}
