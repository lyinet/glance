#!/usr/bin/env bash
# Exercise only the isolated decoder and simulated UI, without network or app state.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )) && [[ $# != 1 || ( $1 != --compare && $1 != --chunks && $1 != --notes ) ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-updates.sh [--compare|--chunks|--notes]' >&2
  exit 2
fi

mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/updates.XXXXXXXX")
trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,updates.rs,baseline.rs}; rmdir "$tmp"' EXIT
if (( $# )); then
  case $1 in
    --compare) base=e617bc062d75 ;;
    --chunks) base=0dd29c801448 ;;
    --notes) base=bd0b3d6e56da ;;
  esac
  git show "$base:src-tauri/src/updates.rs" > "$tmp/baseline.rs"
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
cargo test "${args[@]}" -- --test-threads=1
cargo run "${args[@]}" "$@"
node --single-threaded scripts/bench-updates.js
