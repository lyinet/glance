#!/usr/bin/env bash
# Compare the local pre-round commands and the working tree, on synthetic books only.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法  ./scripts/bench-review.sh' >&2
  exit 2
fi
base=78c3b07c20fe
git rev-parse --verify "${base}^{commit}" >/dev/null
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/review.XXXXXXXX")
trap 'rm -rf -- "${tmp:?}"' EXIT
cp src-tauri/src/{wordbook,storage}.rs "$tmp/"
cp scripts/bench-review.rs "$tmp/main.rs"
# Both builds get the same clock for byte-equivalent schedules. Tests keep the real clock.
prepare() {
  sed -e 's/^    fn load_at(/    pub(crate) fn load_at(/' \
      -e '/^pub fn now() -> u64 {/i\
#[cfg(not(test))] pub fn now() -> u64 { 1_800_000_000 }\
#[cfg(test)]
'
}
prepare < src-tauri/src/lexicon.rs > "$tmp/lexicon.rs"
git show "$base:src-tauri/src/lexicon.rs" | prepare | sed \
  -e '/^#\[path = "wordbook.rs"\]/d' -e '/^pub mod wordbook;/d' \
  -e '/^mod tests {/,$d' > "$tmp/baseline.rs"
echo 'mod tests {}' >> "$tmp/baseline.rs"
sed -n '/^use serde::/p; /^#\[derive(Debug, Clone, Serialize, Deserialize, Default)\]/,/^}/p' src-tauri/src/history.rs > "$tmp/history.rs"
sed -n '/^pub fn looks_like_term(/,/^}/p' src-tauri/src/textproc.rs > "$tmp/textproc.rs"
cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-review-bench"
version = "0.0.0"
edition = "2021"
[[bin]]
name = "glance-review-bench"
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
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-review --manifest-path "$tmp/Cargo.toml")
cargo test "${args[@]}" -- --test-threads=1
echo "A $base / B workspace · µs p50/p95 · 开启 / Opening · 评分 / Rating · 合成数据 / Synthetic data"
cargo run "${args[@]}" -- "$tmp"
