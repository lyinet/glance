#!/usr/bin/env bash
# Pass the local baseline over stdin. No temporary files or Node child processes.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} == --live || ${1:-} == --hotkey ]]; then
  if [[ $(uname -s) != Darwin ]]; then
    echo "capture_bench $1 requires macOS / 仅支持 macOS / 僅支援 macOS" >&2
    exit 2
  fi
  export GLANCE_BENCH_CAPTURE=1 CARGO_BUILD_JOBS=1
  if [[ $1 == --hotkey ]]; then
    export GLANCE_BENCH_CAPTURE=hotkey
  fi
  exec cargo run --release --locked --manifest-path src-tauri/Cargo.toml
fi
base=$(git rev-parse --verify --end-of-options "${1:-caf8b1af9425}^{commit}")
git show "$base:ui/main.js" | node --single-threaded scripts/bench-capture.js "$base"
