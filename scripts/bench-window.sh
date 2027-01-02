#!/usr/bin/env bash
# Offline blur decision, pin controls or main-window focus refresh. Synthetic data only.
set -euo pipefail
cd "$(dirname "$0")/.."
usage() {
  echo 'Usage / 用法 / 用法  ./scripts/bench-window.sh [--focus | --pin [--reverse] [REV | --self]]' >&2
  exit 2
}
if [[ ${1:-} == --pin ]]; then
  shift
  order=--forward
  if [[ ${1:-} == --reverse ]]; then
    order=--reverse
    shift
  fi
  if (( $# > 1 )) || [[ $# == 1 && ( -z $1 || ( $1 == -* && $1 != --self ) ) ]]; then usage; fi
  export GIT_NO_LAZY_FETCH=1
  base=${1-85def5fe8f67}
  if [[ $base != --self ]]; then
    base=$(git rev-parse --verify --end-of-options "$base^{commit}")
  fi
  printf '%s → working tree / 工作区 / 工作區 | %s | %s | %s\n' "${base:0:12}" "$order" "$(node -v)" "$(uname -sm)"
  {
    for file in main.js lib/helpers.js index.html; do
      if [[ $base == --self ]]; then
        cat "ui/$file"
      else
        git cat-file blob "$base:ui/$file"
      fi
      printf '\0'
    done
  } | node --single-threaded scripts/bench-pin.js "$order"
  exit
fi
if (( $# > 1 )) || [[ $# == 1 && $1 != --focus ]]; then usage; fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/window.XXXXXXXX")
trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,window_policy.rs,lexicon.rs,wordbook.rs,wordbook_backup.rs,storage.rs,history.rs,textproc.rs}; rmdir "$tmp"' EXIT
cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-window-bench"
version = "0.0.0"
edition = "2021"
publish = false
[[bin]]
name = "bench-window"
path = "main.rs"
[profile.release]
opt-level = "s"
codegen-units = 1
[dependencies]
TOML
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-window --manifest-path "$tmp/Cargo.toml")
export TMPDIR="$tmp"
if (( $# )); then
  export GIT_NO_LAZY_FETCH=1
  base=77318511b913
  printf '%s → working tree / 工作区 / 工作區 | %s | %s | %s\n' "$base" "$(rustc --version)" "$(node -v)" "$(uname -sm)"
  cat >> "$tmp/Cargo.toml" <<'TOML'
serde = { version = "1", features = ["derive"] }
serde_json = { version = "1", features = ["raw_value"] }
log = "0.4"
TOML
  cp src-tauri/src/{lexicon,wordbook,wordbook_backup,storage}.rs "$tmp/"
  cp scripts/bench-focus.rs "$tmp/main.rs"
  sed -n '/^use serde::/p; /^#\[derive(Debug, Clone, Serialize, Deserialize, Default)\]/,/^}/p' src-tauri/src/history.rs > "$tmp/history.rs"
  sed -n '/^pub fn looks_like_term(/,/^}/p' src-tauri/src/textproc.rs > "$tmp/textproc.rs"
  # Both versions read the very same map. Reset only the count for cold samples.
  {
    echo 'impl Lexicon {'
    git show "$base:src-tauri/src/lexicon.rs" | sed -n \
      '/^    pub fn words(/,/^    }/p; /^    pub fn due_count(/,/^    }/p' | sed 's/pub fn /pub fn old_/'
    echo 'pub fn expire_count(&mut self) { self.due_cache = None; }'
    echo '}'
  } >> "$tmp/lexicon.rs"
  cargo run "${args[@]}"
  git show "$base:ui/main.js" | node --single-threaded scripts/bench-focus.js
  exit
fi
cp src-tauri/src/window_policy.rs "$tmp/"
cp scripts/bench-window.rs "$tmp/main.rs"
echo 'parking_lot = "=0.12.5"' >> "$tmp/Cargo.toml"
cargo test "${args[@]}" -- --test-threads=1
printf '8af01071f071 → working tree / 工作区 / 工作區 | %s | %s\n' "$(rustc --version)" "$(uname -sm)"
cargo run "${args[@]}"
