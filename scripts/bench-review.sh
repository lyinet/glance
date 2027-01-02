#!/usr/bin/env bash
# Compare local revisions on synthetic books only. Never fetch missing objects.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
base=78c3b07c20fe
candidate=workspace
mode=round
if (( $# )); then
  if (( $# > 2 )) || [[ $1 != --grade && $1 != --build ]] ||
     [[ -z ${2-HEAD} || ( ${2-} == -* && ${2-} != --self && ${2-} != --reverse ) ]]; then
    echo 'Usage / 用法 / 用法  ./scripts/bench-review.sh [--grade [REV | --self | --reverse] | --build [REV | --self | --reverse]]' >&2
    exit 2
  fi
  mode=${1#--}
  base=4d645db954f5
  if [[ ${2-} != --reverse ]]; then
    base=${2-$base}
  fi
fi
if [[ $base == --self ]]; then
  base=workspace
elif ! base=$(git rev-parse --verify --quiet --short=12 --end-of-options "${base}^{commit}"); then
  echo 'Unknown local revision / 本地版本不存在 / 本機版本不存在' >&2
  exit 2
fi
if [[ ${2-} == --reverse ]]; then
  candidate=$base
  base=workspace
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/review.XXXXXXXX")
trap 'rm -rf -- "${tmp:?}"' EXIT
cp src-tauri/src/{wordbook,wordbook_backup}.rs "$tmp/"
# Split the actual sync out of the atomic write without changing production or tests.
if [[ $mode == grade ]]; then
  sed 's/^        file\.sync_all()$/        crate::storage::sync_all(\&file)/' src-tauri/src/storage.rs > "$tmp/storage.rs"
  if ! grep -qF 'crate::storage::sync_all(&file)' "$tmp/storage.rs"; then
    echo 'Missing file sync / 未找到文件同步调用 / 找不到檔案同步呼叫' >&2
    exit 2
  fi
else
  cp src-tauri/src/storage.rs "$tmp/"
fi
cp scripts/bench-review.rs "$tmp/main.rs"
# Time only the actual cache constructor in grade runs. Tests keep the real clock.
prepare() {
  sed -e 's/^    fn load_at(/    pub(crate) fn load_at(/' \
      -e '/^impl ReviewRows {$/,/^}$/ {
/-> serde_json::Result<ReviewCache> {$/a\
        #[cfg(all(feature = "grade", not(test)))] let _timer = crate::storage::BuildTimer(Instant::now());
}' \
      -e '/^pub fn now() -> u64 {/i\
#[cfg(not(test))] pub fn now() -> u64 { crate::BENCH_TIME }\
#[cfg(test)]
'
}
prepare_side() {
  if [[ $1 == workspace ]]; then
    prepare < src-tauri/src/lexicon.rs
  else
    git show "$1:src-tauri/src/lexicon.rs" | prepare
  fi
}
prepare_side "$candidate" > "$tmp/lexicon.rs"
prepare_side "$base" | sed \
  -e '/^#\[path = "wordbook.rs"\]/d' -e '/^pub mod wordbook;/d' \
  -e '/^mod tests {/,$d' > "$tmp/baseline.rs"
echo 'mod tests {}' >> "$tmp/baseline.rs"
if [[ $mode == build ]]; then
  if ! grep -q '^impl ReviewRows {' "$tmp/baseline.rs" ||
     ! grep -q 'blocks: Vec<Vec<u8>>' "$tmp/baseline.rs"; then
    echo 'REV needs block-based ReviewRows / 基线需有分块缓存 / 基準需有分塊快取' >&2
    exit 2
  fi
  for side in baseline lexicon; do
    echo 'bench_build!();' >> "$tmp/$side.rs"
  done
fi
if [[ $mode == grade ]] && ! grep -q 'pub fn grade_due(' "$tmp/baseline.rs"; then
  echo 'REV needs grade_due / 基线需有 grade_due / 基準需有 grade_due' >&2
  exit 2
fi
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
[features]
grade = []
build = ["grade"]
[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = { version = "1", features = ["raw_value"] }
log = "0.4"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
export TMPDIR="$tmp"
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-review --manifest-path "$tmp/Cargo.toml")
if [[ $mode != round ]]; then
  args+=(--features "$mode")
fi
cargo test "${args[@]}" -- --test-threads=1
echo "A $base / B $candidate · µs p50/p95 · Synthetic data / 合成数据 / 合成資料"
cargo run "${args[@]}" -- "$tmp"
