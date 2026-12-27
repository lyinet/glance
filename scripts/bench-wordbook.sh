#!/usr/bin/env bash
# Standalone wordbook and storage tests, then a short offline benchmark.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-wordbook.sh' >&2
  exit 2
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/wordbook.XXXXXXXX")
cleanup() {
  # Legacy migration/storage tests leave a synthetic backup and an empty folder.
  rm -f "$tmp"/glance-lex-test-*-v1file.json.v0.pre-migrate.bak
  for dir in "$tmp"/glance-storage-test-*-create; do
    if [[ -d "$dir" ]]; then rmdir "$dir"; fi
  done
  rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,lexicon.rs,wordbook.rs,storage.rs,history.rs,textproc.rs,words.json,words.csv}
  rmdir "$tmp"
}
trap cleanup EXIT
cp src-tauri/src/{wordbook,storage}.rs "$tmp/"
cp scripts/bench-wordbook.rs "$tmp/main.rs"
# Expose the real path-taking loader only in this disposable benchmark crate.
sed 's/^    fn load_at(/    pub(crate) fn load_at(/' src-tauri/src/lexicon.rs > "$tmp/lexicon.rs"
sed -n '/^use serde::/p; /^#\[derive(Debug, Clone, Serialize, Deserialize, Default)\]/,/^}/p' src-tauri/src/history.rs > "$tmp/history.rs"
sed -n '/^pub fn looks_like_term(/,/^}/p' src-tauri/src/textproc.rs > "$tmp/textproc.rs"
cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-wordbook-bench"
version = "0.0.0"
edition = "2021"
[[bin]]
name = "glance-wordbook-bench"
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
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-wordbook --manifest-path "$tmp/Cargo.toml")
cargo test "${args[@]}" -- --test-threads=1
cargo run "${args[@]}" -- "$tmp"
