#!/usr/bin/env bash
# Run the actual lookup code with synthetic, already-loaded records. No app data or network.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d ./translation-bench.XXXXXXXX)
trap 'rm -f "$tmp"/{cache.rs,translation_request.rs,lookup.rs,bench.rs,tests,bench}; rmdir "$tmp"' EXIT
cp src-tauri/src/{cache,translation_request}.rs "$tmp/"
cp scripts/bench-translation.rs "$tmp/bench.rs"
{
  sed -n '/^const CACHE_CAP:/p; /^impl AppState {/,/^}/p' src-tauri/src/main.rs
  echo 'impl History {'
  sed -n '/^    pub fn cached(/,/^    }/p' src-tauri/src/history.rs
  echo '}'
} > "$tmp/lookup.rs"
rustc --edition=2021 --test "$tmp/bench.rs" -o "$tmp/tests"
"$tmp/tests" --test-threads=1 --quiet
rustc --edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
"$tmp/bench"
