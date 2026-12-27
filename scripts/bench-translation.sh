#!/usr/bin/env bash
# Offline synthetic benchmarks for translation lookup and streaming. No app data or network.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} == --stream && $# -le 2 ]]; then
  base=$(git rev-parse --verify --end-of-options "${2:-db71ff43b693}^{commit}")
  # Both parsers run in the same process. Only serde_json needs a local Cargo cache.
  mkdir -p src-tauri/target
  tmp=$(mktemp -d ./src-tauri/target/stream.XXXXXXXX)
  trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,before.rs,after.rs}; rmdir "$tmp"' EXIT
  extract_parser() {
    echo '#[derive(Debug, PartialEq, Eq)]'
    sed -n '
      /^pub enum StreamEnd {/,/^}/p
      /^const MAX_SSE_LINE_BYTES:/p
      /^fn check_error(/,/^#\[cfg(test)\]/ {
        /^#\[cfg(test)\]/!p
      }
    '
  }
  git show "$base:src-tauri/src/translate.rs" | extract_parser > "$tmp/before.rs"
  extract_parser < src-tauri/src/translate.rs > "$tmp/after.rs"
  cp scripts/bench-stream.rs "$tmp/main.rs"
  cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-stream-bench"
version = "0.0.0"
edition = "2021"
publish = false
[[bin]]
name = "bench-stream"
path = "main.rs"
[dependencies]
serde_json = "1"
[profile.release]
opt-level = "s"
codegen-units = 1
panic = "abort"
TOML
  cargo run --offline --release --quiet -j 1 --target-dir src-tauri/target/bench-stream \
    --manifest-path "$tmp/Cargo.toml" -- "${base:0:12}"
  git show "$base:ui/main.js" | node --single-threaded scripts/bench-stream.js
  exit
fi
if [[ $# != 0 ]]; then
  echo "Usage / 用法: $0 [--stream [REV]]" >&2
  exit 2
fi
tmp=$(mktemp -d ./translation-bench.XXXXXXXX)
trap 'rm -f "$tmp"/{cache.rs,translation_request.rs,lookup.rs,bench.rs,tests,bench}; rmdir "$tmp"' EXIT
cp src-tauri/src/{cache,translation_request}.rs "$tmp/"
cp scripts/bench-translation.rs "$tmp/bench.rs"
{
  # Keep the standalone cache benchmark independent of Tauri and pack loading.
  sed -n '/^const CACHE_CAP:/p' src-tauri/src/main.rs
  echo 'impl AppState {'
  sed -n '/^    fn cached_translation(/,/^    }/p; /^    fn invalidate_translations(/,/^    }/p' src-tauri/src/main.rs
  echo '}'
  echo 'impl History {'
  sed -n '/^    pub fn cached(/,/^    }/p' src-tauri/src/history.rs
  echo '}'
} > "$tmp/lookup.rs"
rustc --edition=2021 --test "$tmp/bench.rs" -o "$tmp/tests"
"$tmp/tests" --test-threads=1 --quiet
rustc --edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
"$tmp/bench"
