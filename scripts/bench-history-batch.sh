#!/usr/bin/env bash
# Compare the previous one-write-per-row commands with the new durable batch.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-history-batch.sh' >&2
  exit 2
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/history-batch.XXXXXXXX")
trap 'rm -rf -- "${tmp:?}"' EXIT
cp src-tauri/src/{cache,storage}.rs "$tmp/"
cp scripts/bench-history-batch.rs "$tmp/main.rs"
# Isolated crate, synthetic directory only. One test requires the full translation stack.
sed -e 's/^    fn load_at(/    pub(crate) fn load_at(/' \
    -e '/^    fn switching_target_preserves_/i\
    #[cfg(any())]
' src-tauri/src/history.rs > "$tmp/history.rs"
git show 40410fe28cd9:src-tauri/src/history.rs | sed \
  -e 's/^    fn load_at(/    pub(crate) fn load_at(/' \
  -e '/^mod tests {/,$d' > "$tmp/baseline.rs"
echo 'mod tests {}' >> "$tmp/baseline.rs"
cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-history-batch"
version = "0.0.0"
edition = "2021"
[[bin]]
name = "glance-history-batch"
path = "main.rs"
[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
log = "0.4"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
export TMPDIR="$tmp"
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-history-batch --manifest-path "$tmp/Cargo.toml")
cargo test "${args[@]}" -- --test-threads=1
cargo run "${args[@]}" -- "$tmp"
