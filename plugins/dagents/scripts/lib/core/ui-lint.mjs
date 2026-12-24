// scripts/ui-lint: high-precision UI defect patterns for the ui-ux skill, one
// line per finding, `<file>:<line>: <rule> <message>`. Each rule has a failing
// and a passing fixture in the repository's tests/dagents/fixtures/ui-lint/.
// Patterns read one line at a time (an Android image element across lines);
// a pattern that would need a parser does not belong here.
// Exit: 0 no finding, 1 findings, 2 usage or a lint that failed.
import { readFileSync, statSync } from 'node:fs';
import { failAt } from './env.mjs';
import { fsPath } from './paths.mjs';

const WEB = /\.(tsx|jsx|vue|svelte|astro|html|css|scss|sass|less)$/;
const XAML = /\.(xaml|axaml)$/;
const ANDROID = /res\/layout\/[\s\S]*\.xml$/;
const TOKEN = /token|theme|palette|variables|\.config\./;

const RAW_COLOR = /(^|[^A-Za-z0-9_-])(color|background|fill|stroke|border|shadow|outline)[A-Za-z-]*["']?[ \t]*[:=][^;]*(#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]*([^0-9a-zA-Z_-]|$)|rgba?\(|hsla?\()/;
const RAW_COLOR_ARBITRARY = /-\[(#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]|rgba?\(|hsla?\()/;

function kindOf(file) {
  if (WEB.test(file)) return 'web';
  if (XAML.test(file)) return 'xaml';
  if (ANDROID.test(file)) return 'android';
  return '';
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function lintText(file, kind, token, text) {
  const found = [];
  const hit = (n, rule, message) => found.push(`${file}:${n}: ${rule} ${message}`);
  const lines = text.replace(/\r/g, '').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  let focusVisible = false;
  const outlines = [];
  let inImage = false;
  let imageLine = 0;
  let described = false;
  lines.forEach((line, index) => {
    const n = index + 1;
    if (kind === 'web') {
      if (/focus-visible/.test(line)) focusVisible = true;
      if (!token && (RAW_COLOR.test(line) || RAW_COLOR_ARBITRARY.test(line))) hit(n, 'raw-color', 'raw colour value; use the design system token');
      if (/outline[ \t]*:[ \t]*(none|0)([ \t;!]|$)/.test(line) || /(^|[ "'`])outline-none([ "'`]|$)/.test(line)) outlines.push(n);
      if (/<(div|span|li|td|p|img|section|article)[ \t][^>]*(onClick=|@click=|on:click=|v-on:click=)/.test(line) &&
          !/role=/.test(line) && !/(onKeyDown|onKeyUp|onKeyPress|@keydown|@keyup|on:keydown|on:keyup)/.test(line)) {
        hit(n, 'click-non-interactive', 'click handler on a non-interactive element without a role and a key handler; use a button');
      }
      if (/<img[ \t]/.test(line) && /<img[^>]*>/.test(line) && !/<img[^>]*[ \t]alt=/.test(line)) hit(n, 'img-alt', 'image without alt text');
      if (/transition[ \t]*:[ \t]*all([ \t;]|$)/.test(line) || /(^|[ "'`])transition-all([ "'`]|$)/.test(line)) {
        hit(n, 'transition-all', 'transition: all animates layout properties; name the properties');
      }
      if (/user-scalable[ \t]*=[ \t]*(no|0)/.test(line) || /maximum-scale[ \t]*=[ \t]*1(\.0)?([^0-9.]|$)/.test(line)) hit(n, 'zoom-disabled', 'the viewport blocks zoom');
      if (/tab[Ii]ndex[ \t]*=[ \t]*[{"']*[ \t]*[1-9]/.test(line)) hit(n, 'tabindex-positive', 'a positive tabIndex breaks the natural focus order');
      if ((/onPaste=/.test(line) && /preventDefault/.test(line)) || /@paste\.prevent/.test(line) || /on:paste\|preventDefault/.test(line)) {
        hit(n, 'paste-blocked', 'blocking paste stops password managers and assistive input');
      }
    } else if (kind === 'xaml') {
      if (/(Foreground|Background|Fill|Stroke|BorderBrush)="#[0-9A-Fa-f][0-9A-Fa-f][0-9A-Fa-f]/.test(line)) {
        hit(n, 'xaml-hardcoded-brush', 'hard-coded brush; use a ThemeResource or StaticResource');
      }
    } else {
      if (/android:(textColor|background|tint|backgroundTint)="#/.test(line)) hit(n, 'android-hardcoded-color', 'hard-coded colour; use @color/ or a theme attribute');
      if (/android:(text|hint|contentDescription)="[^@?"]/.test(line)) hit(n, 'android-hardcoded-text', 'hard-coded text; use a @string/ resource');
      if (/<(ImageView|ImageButton)([ \t>/]|$)/.test(line)) {
        inImage = true;
        imageLine = n;
        described = false;
      }
      if (inImage && /android:contentDescription=|android:importantForAccessibility="no"/.test(line)) described = true;
      if (inImage && />/.test(line)) {
        if (!described) hit(imageLine, 'android-image-description', 'image without contentDescription');
        inImage = false;
      }
    }
  });
  if (!focusVisible) for (const n of outlines) hit(n, 'outline-removed', 'focus outline removed with no :focus-visible replacement');
  return found;
}

// open maps a file as named to the path fs reads: the wrapper's caller may
// spell it as a POSIX path, a hook passes native paths.
export function lintFiles(files, open = file => file) {
  const findings = [];
  for (const file of files) {
    const kind = kindOf(file);
    if (!kind) continue;
    const path = open(file);
    if (!isFile(path)) continue;
    const token = TOKEN.test(file.slice(file.lastIndexOf('/') + 1));
    try {
      if (failAt('ui-lint-engine')) throw new Error('DAGENTS_FAIL_AT=ui-lint-engine');
      findings.push(...lintText(file, kind, token, readFileSync(path, 'latin1')));
    } catch {
      return { findings, status: 2, failed: file };
    }
  }
  return { findings, status: findings.length > 0 ? 1 : 0, failed: '' };
}

export function main(args) {
  if (args.length === 0) {
    process.stderr.write('usage: ui-lint FILE...\n');
    return 2;
  }
  const { findings, status, failed } = lintFiles(args, fsPath);
  if (findings.length > 0) process.stdout.write(`${findings.join('\n')}\n`);
  if (status === 2) process.stderr.write(`ui-lint: lint failed on ${failed}\n`);
  return status;
}
