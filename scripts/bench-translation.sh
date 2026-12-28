#!/usr/bin/env bash
# Offline synthetic benchmarks for translation lookup and streaming. No app data or network.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} == --offline && $# -eq 1 ]]; then
  # This revision delivers local hits as delta + done.
  export GIT_NO_LAZY_FETCH=1
  base=5beb823d2ec8
  git show "$base:ui/main.js" | node --single-threaded scripts/bench-offline.js "$base"
  exit
fi
if [[ ${1:-} == --stream && $# -le 2 && ( $# -eq 1 || ( -n "$2" && "$2" != -* ) ) ]]; then
  export GIT_NO_LAZY_FETCH=1
  base=$(git rev-parse --verify --end-of-options "${2:-9ddc9a107772}^{commit}")
  # Both parsers run in the same process with the app's serde features.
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
serde = { version = "1", features = ["derive"] }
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
if [[ $# -gt 1 || ($# -eq 1 && ( -z "$1" || "$1" == -* )) ]]; then
  echo "Usage / 用法 / 用法  $0 [REV | --stream [REV] | --offline]" >&2
  exit 2
fi
flags=(--edition=2021 -D warnings)
if [[ $# -eq 1 ]]; then
  export GIT_NO_LAZY_FETCH=1
  base=$(git rev-parse --verify --end-of-options "${1}^{commit}")
  flags+=(--cfg compare)
  printf 'A = %.12s | B = working tree / 工作区 / 工作區 | %s\n' "$base" "$(rustc --version)"
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/translation.XXXXXXXX)
trap 'rm -rf -- "${tmp:?}"' EXIT
cp scripts/bench-translation.rs "$tmp/bench.rs"

source_file() {
  if [[ -n "$1" ]]; then
    git show "$1:src-tauri/src/$2.rs"
  else
    cat "src-tauri/src/$2.rs"
  fi
}

# Use the production lookup and index methods on synthetic, in-memory records.
stage_lookup() {
  local dir=$1 rev=$2
  mkdir -p "$dir"
  source_file "$rev" cache > "$dir/cache.rs"
  source_file "$rev" translation_request > "$dir/translation_request.rs"
  {
    echo 'impl AppState {'
    source_file "$rev" main | sed -n '
      /^    fn cached_translation(/,/^    }/p
      /^    fn invalidate_translations(/,/^    }/p'
    echo '}'
    echo 'impl History {'
    source_file "$rev" history | sed -n '
      /^    fn index_translations(/,/^    }/p
      /^    pub fn cached(/,/^    }/p'
    echo '}'
    source_file "$rev" main | sed -n '/^const CACHE_CAP:/p'
  } > "$dir/lookup.rs"
}
stage_lookup "$tmp" ''
if [[ $# -eq 1 ]]; then
  stage_lookup "$tmp/baseline" "$base"
  if grep -q 'pub fn cache_tag(' "$tmp/baseline/translation_request.rs"; then
    flags+=(--cfg tagged_baseline)
  fi
fi
rustc "${flags[@]}" --test "$tmp/bench.rs" -o "$tmp/tests"
"$tmp/tests" --test-threads=1 --quiet
rustc "${flags[@]}" -C opt-level=s -C codegen-units=1 -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
"$tmp/bench"
