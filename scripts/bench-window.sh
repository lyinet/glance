#!/usr/bin/env bash
# Offline comparison of the blur decision. No live window, config or credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法: ./scripts/bench-window.sh' >&2
  exit 2
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/window.XXXXXXXX")
trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,window_policy.rs}; rmdir "$tmp"' EXIT
cp src-tauri/src/window_policy.rs "$tmp/"
cp scripts/bench-window.rs "$tmp/main.rs"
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
[dependencies]
parking_lot = "=0.12.5"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-window --manifest-path "$tmp/Cargo.toml")
export TMPDIR="$tmp"
cargo test "${args[@]}" -- --test-threads=1
printf '8af01071f071 → working tree / 工作区 / 工作區 | %s | %s\n' "$(rustc --version)" "$(uname -sm)"
cargo run "${args[@]}"
