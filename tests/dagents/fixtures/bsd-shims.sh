#!/usr/bin/env bash
# bsd-shims.sh DIR — fills DIR with sed, grep and tr wrappers that read their
# arguments the way the BSD tools macOS ships do, so a Linux host can show what
# a script does there:
#   - a backslash-t is the letter t, in a sed program or a grep pattern;
#   - sed reads a branch label to the end of its expression, so `t;` or `b;`
#     followed by a command is an undefined label;
#   - sed and tr stop at the first byte that is not valid UTF-8 unless
#     LC_ALL=C is set, and `sed --version` is an error.
# Put DIR first on PATH. A wrapper calls the real tool by the path found here.
set -uo pipefail
dir=$1
mkdir -p "$dir"
for tool in sed grep tr; do
  real=$(command -v "$tool") || exit 1
  {
    printf '#!/bin/bash\nREAL=%q\nTOOL=%s\n' "$real" "$tool"
    cat <<'SHIM'
LABEL='(^|[;{])[[:space:]]*[tb][[:space:]]*[;}]'
utf8_ok() { iconv -f UTF-8 -t UTF-8 "$1" >/dev/null 2>&1; }
tmps=()
cleanup() { [ ${#tmps[@]} -eq 0 ] || rm -f "${tmps[@]}"; }
trap cleanup EXIT
fail() { printf '%s: %s\n' "$TOOL" "$1" >&2; exit 1; }
args=() from_file=""
for a in "$@"; do
  if [ -n "$from_file" ]; then
    from_file=""
    prog=$(cat "$a")
    [[ $prog =~ $LABEL ]] && fail "undefined label"
    tmp=$(mktemp); tmps+=("$tmp")
    printf '%s\n' "${prog//\\t/t}" > "$tmp"
    args+=("$tmp"); continue
  fi
  if [ "$TOOL" = sed ]; then
    [ "$a" = --version ] && fail "illegal option -- -"
    if [ "$a" = -f ]; then from_file=1; args+=("$a"); continue; fi
  fi
  if [ "$TOOL" != tr ] && [[ $a != -* || $a == -*[\[\\]* ]] && [ ! -e "$a" ]; then
    [ "$TOOL" = sed ] && [[ $a =~ $LABEL ]] && fail "undefined label"
    a=${a//\\t/t}
  fi
  args+=("$a")
done
if [ "${LC_ALL:-}" != C ] && [ "$TOOL" != grep ]; then
  files=0
  if [ "$TOOL" = sed ]; then
    for a in "${args[@]}"; do
      if [ -f "$a" ]; then files=1; utf8_ok "$a" || fail "illegal byte sequence"; fi
    done
  fi
  if [ "$files" = 0 ] && [ ! -t 0 ]; then
    buf=$(mktemp); tmps+=("$buf")
    cat > "$buf"
    utf8_ok "$buf" || fail "illegal byte sequence"
    "$REAL" "${args[@]}" < "$buf"; exit $?
  fi
fi
"$REAL" "${args[@]}"
exit $?
SHIM
  } > "$dir/$tool"
  chmod +x "$dir/$tool"
done
