#!/usr/bin/env bash
# Exercise only the isolated decoder and simulated UI, without network or app state.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )) && [[ $# != 1 || $1 != --compare ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-updates.sh [--compare]' >&2
  exit 2
fi

mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/updates.XXXXXXXX")
trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,updates.rs,baseline.rs}; rmdir "$tmp"' EXIT
if (( $# )); then
  base=e617bc062d75
  git show "$base:src-tauri/src/updates.rs" > "$tmp/baseline.rs"
  echo "Baseline / 基线 / 基準: $base"
  set -- --features compare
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
[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
semver = "1"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-updates --manifest-path "$tmp/Cargo.toml")
cargo test "${args[@]}" -- --test-threads=1
cargo run "${args[@]}" "$@"
node --single-threaded scripts/bench-updates.js
