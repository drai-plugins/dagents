#!/usr/bin/env bash
# ui-lint holds only high-precision UI defect patterns: every rule reports its
# failing fixture and stays silent on its passing one. Fixtures are stored as
# *.fixture (tsc type-checks tests/) and copied to their real extension here;
# android ones under res/layout/, where the rule applies.
set -uo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LINT="$HERE/../../plugins/dagents/scripts/ui-lint"
FIX="$HERE/fixtures/ui-lint"

pass=0 fail=0
check() { # check <name> <got> <want>
  if [ "$2" = "$3" ]; then printf 'ok   - %s\n' "$1"; pass=$((pass + 1))
  else printf 'FAIL - %s\n       want: [%s]\n       got:  [%s]\n' "$1" "$3" "$2"; fail=$((fail + 1)); fi
}

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

RULES="raw-color outline-removed click-non-interactive img-alt transition-all zoom-disabled tabindex-positive paste-blocked xaml-hardcoded-brush android-hardcoded-color android-hardcoded-text android-image-description"
for rule in $RULES; do
  check "$rule: has a failing and a passing fixture" "$(ls "$FIX" | grep -cE "^$rule\.(bad|good)\.[a-z]+\.fixture$")" "2"
done

for f in "$FIX"/*.fixture; do
  name=$(basename "$f" .fixture)          # <rule>.<bad|good>.<ext>
  rule=${name%%.*}
  rest=${name#*.}
  kind=${rest%%.*}
  case $rule in android-*) rel="res/layout/$name" ;; *) rel=$name ;; esac
  mkdir -p "$WORK/$(dirname "$rel")"
  cp "$f" "$WORK/$rel"
  out=$(cd "$WORK" && bash "$LINT" "$rel"); st=$?
  if [ "$kind" = bad ]; then
    check "$rule: the failing fixture is reported" "$(grep -c "^$rel:[0-9]*: $rule " <<<"$out")" "1"
    check "$rule: exit 1 on findings" "$st" "1"
  else
    check "$rule: the passing fixture is silent" "$out" ""
    check "$rule: exit 0 without findings" "$st" "0"
  fi
done

printf '<div>ok</div>\n' > "$WORK/plain.md"
check "a file of no UI kind is skipped" "$(cd "$WORK" && bash "$LINT" plain.md; echo "exit $?")" "exit 0"
bash "$LINT" >/dev/null 2>&1; check "usage: no file exits 2" "$?" "2"

lint_out() { (cd "$WORK" && bash "$LINT" "$1"); }
printf '.btn { color: #1a56db; }\n:root { --ring: #1a56db; }\n' > "$WORK/theme.css"
check "a token file may hold raw colours" "$(lint_out theme.css)" ""
printf ':root {\n  --brand-color: #1a56db;\n}\n' > "$WORK/main.css"
check "a custom property definition is not a raw colour" "$(lint_out main.css)" ""
printf ':root { --brand-color: #1a56db; --shadow-sm: 0 1px #000 }\n' > "$WORK/main.css"
check "custom properties defined on one line are not raw colours" "$(lint_out main.css)" ""
printf ':root { --gap: 4px; color: #1a56db }\n' > "$WORK/main.css"
check "a colour after a custom property on its line is reported" "$(lint_out main.css | grep -c 'raw-color')" "1"
printf '.a { border-color: #1a56db; }\n' > "$WORK/main.css"
check "a hyphenated colour property is reported" "$(lint_out main.css | grep -c 'raw-color')" "1"
printf '.btn { color: #1a56db; }\n' > "$WORK/main.css"
check "the same colour in an ordinary file is reported" "$(lint_out main.css | grep -c 'raw-color')" "1"
printf '<meta name="viewport" content="width=device-width, maximum-scale=1.5">\n' > "$WORK/zoom.html"
check "zoom: maximum-scale above 1 is allowed" "$(lint_out zoom.html)" ""
printf '<meta name="viewport" content="width=device-width, user-scalable=no">\n' > "$WORK/zoom.html"
check "zoom: user-scalable=no is reported" "$(lint_out zoom.html | grep -c 'zoom-disabled')" "1"
printf '<div tabIndex={0} />\n<div tabIndex={-1} />\n' > "$WORK/tab.tsx"
check "tabindex: 0 and -1 are allowed" "$(lint_out tab.tsx)" ""

mkdir -p "$WORK/res/layout"
printf '<LinearLayout>\n  <TextView\n      android:text="@string/x" />\n  <ImageView\n      android:id="@+id/a"\n      android:src="@drawable/b"\n      />\n</LinearLayout>\n' > "$WORK/res/layout/img.xml"
check "android: a multi-line image reports its opening line" "$(lint_out res/layout/img.xml)" "res/layout/img.xml:4: android-image-description image without contentDescription"
printf '<LinearLayout>\n  <TextView\n      android:text="@string/x" />\n  <ImageView\n      android:src="@drawable/b"\n      android:contentDescription="@string/d"\n      />\n</LinearLayout>\n' > "$WORK/res/layout/img.xml"
check "android: a description before the close is enough" "$(lint_out res/layout/img.xml)" ""

printf '<img src="a.png">\n' > "$WORK/bad.tsx"
out=$(cd "$WORK" && DAGENTS_FAIL_AT=ui-lint-engine bash "$LINT" bad.tsx 2>"$WORK/err"); st=$?
check "a failed lint is exit 2, never a clean pass" "$st" "2"
check "a failed lint names the file on stderr" "$(cat "$WORK/err")" "ui-lint: lint failed on bad.tsx"

mkdir -p "$WORK/nonode"
out=$(cd "$WORK" && PATH="$WORK/nonode" "$BASH" "$LINT" a.tsx 2>"$WORK/err"); st=$?
check "no node: exit 2" "$st" "2"
check "no node: the wrappers' node line" "$(cat "$WORK/err")" "ui-lint: node is required but not on PATH"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
