#!/usr/bin/env bash
# Compare the actual OCR post-processing functions without Cargo, screen access or network.
set -euo pipefail
cd "$(dirname "$0")/.."
base=$(git rev-parse --verify "${1:-5295cc07c75d}^{commit}")
tmp=$(mktemp -d ./recognition-bench.XXXXXXXX)
trap 'rm -f "$tmp"/{baseline.rs,current.rs,config.rs,bench.rs,bench}; rmdir "$tmp"' EXIT
git show "$base:src-tauri/src/textproc.rs" > "$tmp/baseline.rs"
cp src-tauri/src/textproc.rs "$tmp/current.rs"
sed -n '/^pub fn supported_target_languages(/,/^}/p; /^pub fn normalize_target_lang(/,/^}/p' \
  src-tauri/src/config.rs > "$tmp/config.rs"
cp scripts/bench-recognition.rs "$tmp/bench.rs"
rustc --edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
printf '%.12s -> working tree | %s | %s\n' "$base" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
