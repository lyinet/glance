#!/usr/bin/env bash
# Exercise only the isolated decoder and simulated UI, without network or app state.
set -euo pipefail
cd "$(dirname "$0")/.."
mode=${1-}
case "$#:${1-}" in
  0:) ;;
  1:--compare) base=e617bc062d75 ;;
  1:--chunks) base=0dd29c801448 ;;
  1:--notes) base=bd0b3d6e56da ;;
  1:--escapes) base=3cb35f851fa3 ;;
  1:--round7) base=6f916f9 ;;
  1:--round8) base=d37068ec369a ;;
  1:--round9) base=e4cff3b804ef ;;
  *)
    echo 'Usage / 用法 / 用法  ./scripts/bench-updates.sh [--compare|--chunks|--notes|--escapes|--round7|--round8|--round9]' >&2
    exit 2 ;;
esac

mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/updates.XXXXXXXX")
trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,updates.rs,baseline.rs}; rmdir "$tmp"' EXIT
if (( $# )); then
  GIT_NO_LAZY_FETCH=1 git show "$base:src-tauri/src/updates.rs" > "$tmp/baseline.rs"
  echo "Baseline / 基线 / 基準: $base"
  set -- --features "${1#--}"
fi
cp src-tauri/src/updates.rs "$tmp/"
cp scripts/bench-updates.rs "$tmp/main.rs"
cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-updates-bench"
version = "0.0.0"
edition = "2021"
[[bin]]
name = "glance-updates-bench"
path = "main.rs"
[features]
compare = []
chunks = []
notes = ["chunks"]
escapes = ["notes"]
round7 = ["escapes"]
round8 = ["round7"]
round9 = ["round8"]
[dependencies]
serde = { version = "1", features = ["derive", "rc"] }
serde_json = "1"
memchr = "2"
semver = "1"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-updates --manifest-path "$tmp/Cargo.toml")
# Test the same decoder pair and feature set that will be timed.
cargo test "${args[@]}" "$@" -- --test-threads=1
cargo run "${args[@]}" "$@"
node --single-threaded scripts/bench-updates.js "$mode"
