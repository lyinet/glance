#!/usr/bin/env bash
# Synthetic configuration and text only. No screen, app settings, models or network.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法: ./scripts/bench-ocr.sh' >&2
  exit 2
fi
base=4f7b9b35dabd
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/ocr.XXXXXXXX")
trap 'rm -f "$tmp"/{old.rs,language.rs,bench.rs,tests,bench}; rmdir "$tmp"' EXIT
git show "$base:src-tauri/src/ocr.rs" | sed -n '/^pub const AUTO_VISION_LANGUAGES/,/^}/p' > "$tmp/old.rs"
cp src-tauri/src/ocr/language.rs "$tmp/"
cp scripts/bench-ocr.rs "$tmp/bench.rs"
rustc --edition=2021 -C codegen-units=1 --test "$tmp/language.rs" -o "$tmp/tests"
"$tmp/tests" --quiet --test-threads=1
rustc --edition=2021 -C opt-level=s -C codegen-units=1 "$tmp/bench.rs" -o "$tmp/bench"
printf '%s → working tree / 工作区 / 工作區 | %s | %s\n' "$base" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
