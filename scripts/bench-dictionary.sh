#!/usr/bin/env bash
# No app, user files, network, or Cargo dependencies.
set -euo pipefail
cd "$(dirname "$0")/.."
flags=(--edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort)
if [[ ${1:-} == --long ]]; then
  flags+=(--cfg long_terms)
  shift
fi
if [[ $# -gt 1 || ($# -eq 1 && ( -z "$1" || "$1" == -* )) ]]; then
  echo "Usage / 用法: $0 [--long] [REV]" >&2
  exit 2
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/dictionary.XXXXXXXX)
trap 'rm -f "$tmp"/{bench,bench.rs,baseline.rs,dictionary.rs,synthetic.tsv}; rmdir "$tmp"' EXIT
src=scripts/bench-dictionary.rs
if [[ $# -eq 1 ]]; then
  export GIT_NO_LAZY_FETCH=1
  base=$(git rev-parse --verify --end-of-options "${1}^{commit}")
  git show "$base:src-tauri/src/dictionary.rs" > "$tmp/baseline.rs"
  cp src-tauri/src/dictionary.rs "$tmp/dictionary.rs"
  cp "$src" "$tmp/bench.rs"
  src="$tmp/bench.rs"
  flags+=(--cfg compare)
  printf 'A = %.12s | B = working tree / 工作区 / 工作區\n' "$base"
fi
rustc "${flags[@]}" "$src" -o "$tmp/bench"
"$tmp/bench" "$tmp/synthetic.tsv"
