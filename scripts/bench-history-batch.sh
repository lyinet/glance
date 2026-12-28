#!/usr/bin/env bash
# Compare durable history operations on synthetic rows, one sample at a time.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
base=40410fe28cd9
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-history-batch)
if [[ ${1:-} == --compare && ( $# == 1 || ( $# == 2 && $2 =~ ^[0-9a-fA-F]{7,40}$ ) ) ]]; then
  base=${2:-20baad62b1a5}
  git rev-parse --verify --end-of-options "$base^{commit}" >/dev/null || exit 2
  args+=(--features compare)
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-history-batch.sh [--compare [SHA]]' >&2
  exit 2
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/history-batch.XXXXXXXX")
trap 'rm -rf -- "${tmp:?}"' EXIT
cp src-tauri/src/{cache,storage,translation_request}.rs "$tmp/"
sed -n '/^mod config {/,/^}/p' scripts/bench-translation.rs > "$tmp/config_stub.rs"
cp scripts/bench-history-batch.rs "$tmp/main.rs"
# Only expose the path-taking loader. Run all current history tests.
sed 's/^    fn load_at(/    pub(crate) fn load_at(/' src-tauri/src/history.rs > "$tmp/history.rs"
git show "$base:src-tauri/src/history.rs" | sed \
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
[features]
compare = []
[dependencies]
serde = { version = "1", features = ["derive", "rc"] }
serde_json = "1"
log = "0.4"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
export TMPDIR="$tmp"
args+=(--manifest-path "$tmp/Cargo.toml")
echo "Baseline / 基线 / 基準 $base | $(rustc --version)"
cargo test "${args[@]}" -- --test-threads=1
echo 'serial / 逐条 / 逐筆  ·  batch / 批量 / 批次  ·  pin / 固定 / 釘選  ·  unpin / 取消固定 / 取消釘選  ·  delete / 删除 / 刪除'
if [[ ${1:-} == --compare ]]; then
  echo 'repin / 重复固定 / 重複釘選  ·  excl. atomic_write / 扣除原子写入 / 扣除原子寫入'
  echo 'with response / including JSON encoding and snapshot drop / 含返回 JSON 编码和快照释放 / 含回傳 JSON 編碼和快照釋放'
fi
cargo run "${args[@]}" -- "$tmp"
