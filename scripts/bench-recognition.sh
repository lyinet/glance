#!/usr/bin/env bash
# Compare the actual OCR post-processing functions without Cargo, screen access or network.
set -euo pipefail
cd "$(dirname "$0")/.."
default=5295cc07c75d
bench=bench-recognition.rs
if [[ ${1:-} == --selection ]]; then
  default=2b9fa6aa0f71
  bench=bench-region.rs
  shift
fi
if [[ $# -gt 1 || ($# -eq 1 && ( -z "$1" || "$1" == -* )) ]]; then
  echo "Usage / 用法 / 用法  $0 [--selection] [REV]" >&2
  exit 2
fi
export GIT_NO_LAZY_FETCH=1
base=$(git rev-parse --verify --end-of-options "${1:-$default}^{commit}")
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/recognition.XXXXXXXX)
trap 'rm -f "$tmp"/{baseline.rs,current.rs,config.rs,bench.rs,bench,tests.rs,tests}; rmdir "$tmp"' EXIT
git show "$base:src-tauri/src/textproc.rs" > "$tmp/baseline.rs"
cp src-tauri/src/textproc.rs "$tmp/current.rs"
sed -n '/^pub fn supported_target_languages(/,/^}/p; /^pub fn normalize_target_lang(/,/^}/p' \
  src-tauri/src/config.rs > "$tmp/config.rs"
cp "scripts/$bench" "$tmp/bench.rs"
flags=(--edition=2021 -C codegen-units=1)
if [[ $bench == bench-region.rs ]]; then
  # Reproduce the two callers for revisions predating the consuming API.
  if ! grep -q '^pub fn merge_recognized(' "$tmp/baseline.rs"; then
    cat >> "$tmp/baseline.rs" <<'RS'

pub fn merge_recognized(lines: Vec<Line>) -> String { merge(&lines) }
pub fn merge_subtitle(lines: Vec<Line>) -> String { merge(&lines).replace("\n\n", "\n") }
RS
  fi
  printf 'mod config;\nmod current;\n' > "$tmp/tests.rs"
  rustc "${flags[@]}" --test "$tmp/tests.rs" -o "$tmp/tests"
  "$tmp/tests" --test-threads=1 --quiet
fi
rustc "${flags[@]}" -C opt-level=s -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
printf 'A = %.12s | B = working tree / 工作区 / 工作區 | %s | %s\n' "$base" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
