#!/usr/bin/env bash
# checkout.sh DIR PLUGIN — the baseline checkout the pinned digest and report
# were made on: README.md committed as the base, UI files and the profile left
# uncommitted, the report and its judge file copied in when they are pinned.
# Prints the base commit.
set -euo pipefail
dir=$1 plugin=$2
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
git init -q "$dir"
cd "$dir"
git config user.email t@example.com && git config user.name t
printf '# baseline\n' > README.md
git add README.md && git commit -q -m base
mkdir -p src web "docs/$plugin/ui-ux/proofs" proof
printf 'export const App = () => <main className="app">baseline</main>;\n' > src/App.tsx
printf '.app { color: var(--fg); }\n' > src/theme.css
printf 'a {}\n' > "src/caf$(printf '\303\251').css"
printf '<!doctype html>\n<title>baseline</title>\n' > web/index.html
printf 'export const x = 1;\n' > src/util.ts
printf '# UI profile\n\n**Platform:** web\n' > "docs/$plugin/ui-ux/profile.md"
if [ -f "$here/report.md" ]; then cp "$here/report.md" "docs/$plugin/ui-ux/proofs/2026-12-11-baseline.md"; fi
if [ -f "$here/judge.md" ]; then cp "$here/judge.md" proof/baseline.judge.md; fi
git rev-parse HEAD
