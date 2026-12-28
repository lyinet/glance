#!/usr/bin/env bash
# Offline only. No config, WebView, global key registration or network access.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# > 2 )) || [[ $# != 0 && $1 != --compare ]] || [[ $# == 2 && ($2 == -* || -z $2) ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-hotkeys.sh [--compare [REV]]' >&2
  exit 2
fi
mkdir -p src-tauri/target
work=$(mktemp -d "$PWD/src-tauri/target/shortcut-bench.XXXXXXXX")
trap 'rm -f "$work/bench" "$work/helpers.js"; rmdir "$work"' EXIT
if (( $# )); then
  rev=$(git rev-parse --verify "${2-2cd8d49f1173}^{commit}")
  git show "$rev:ui/lib/helpers.js" > "$work/helpers.js"
  node --single-threaded scripts/bench-hotkeys.js "$work/helpers.js" "${rev:0:12}"
  exit
fi
rustc --edition=2021 -O -D warnings scripts/bench-hotkeys.rs -o "$work/bench"
"$work/bench"
node --single-threaded scripts/bench-hotkeys.js
