#!/usr/bin/env bash
# Compare a committed cache.rs with the working tree, without Tauri or Cargo.
set -euo pipefail
cd "$(dirname "$0")/.."
base=$(git rev-parse --verify "${1:-d9e68f2fa6ff}^{commit}")
tmp=$(mktemp -d ./cache-bench.XXXXXXXX)
trap 'rm -f "$tmp"/{baseline.rs,current.rs,bench.rs,bench}; rmdir "$tmp"' EXIT
git show "$base:src-tauri/src/cache.rs" > "$tmp/baseline.rs"
cp src-tauri/src/cache.rs "$tmp/current.rs"
cp scripts/bench-cache.rs "$tmp/bench.rs"
rustc --edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
printf '%.12s -> working tree | %s\n' "$base" "$(rustc --version)"
"$tmp/bench"
