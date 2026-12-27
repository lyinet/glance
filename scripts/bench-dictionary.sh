#!/usr/bin/env bash
# No app, user files, network, or Cargo dependencies.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -ne 0 ]]; then
  echo "Usage / 用法: $0" >&2
  exit 2
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/dictionary.XXXXXXXX)
trap 'rm -f "$tmp/bench" "$tmp/synthetic.tsv"; rmdir "$tmp"' EXIT
rustc --edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort \
  scripts/bench-dictionary.rs -o "$tmp/bench"
"$tmp/bench" "$tmp/synthetic.tsv"
