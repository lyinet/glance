#!/usr/bin/env bash
# Offline only. No config, WebView, global key registration or network access.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法: ./scripts/bench-hotkeys.sh' >&2
  exit 2
fi
mkdir -p src-tauri/target
work=$(mktemp -d "$PWD/src-tauri/target/shortcut-bench.XXXXXXXX")
trap 'rm -f "$work/bench"; rmdir "$work"' EXIT
rustc --edition=2021 -O -D warnings scripts/bench-hotkeys.rs -o "$work/bench"
"$work/bench"
node --single-threaded scripts/bench-hotkeys.js
