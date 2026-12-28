#!/usr/bin/env bash
# Synthetic configuration and text only. No screen, app settings, models or network.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
base=4f7b9b35dabd
flags=(-C opt-level=s -C codegen-units=1)
if [[ $# == 1 && $1 == --compare ]]; then
  base=5ea84da8a3a8
  flags+=(--cfg compare)
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-ocr.sh [--compare]' >&2
  exit 2
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/ocr.XXXXXXXX")
trap 'rm -f "$tmp"/{old.rs,language.rs,bench.rs,tests,bench}; rmdir "$tmp"' EXIT
if (( $# )); then
  git show "$base:src-tauri/src/ocr/language.rs" > "$tmp/old.rs"
else
  git show "$base:src-tauri/src/ocr.rs" | sed -n '/^pub const AUTO_VISION_LANGUAGES/,/^}/p' > "$tmp/old.rs"
fi
cp src-tauri/src/ocr/language.rs "$tmp/"
cp scripts/bench-ocr.rs "$tmp/bench.rs"
rustc --edition=2021 -C codegen-units=1 --test "$tmp/language.rs" -o "$tmp/tests"
"$tmp/tests" --quiet --test-threads=1
rustc --edition=2021 "${flags[@]}" "$tmp/bench.rs" -o "$tmp/bench"
printf '%s → working tree / 工作区 / 工作區 | %s | %s\n' "$base" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
