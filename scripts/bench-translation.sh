#!/usr/bin/env bash
# Offline synthetic benchmarks for translation lookup, history writes and streaming.
set -euo pipefail
cd "$(dirname "$0")/.."
usage() {
  echo "Usage / 用法 / 用法  $0 [REV | --clipboard [REV | --self | --reverse [REV]] | --round13 [REV | --self | --reverse [REV]] | --round12 [REV | --self | --reverse [REV]] | --round11 [REV | --self | --reverse [REV]] | --round10 [REV | --self | --reverse [REV]] | --round9 [REV | --self | --reverse [REV]] | --round8 [REV | --self] | --write [REV] | --stream [REV | --self | --reverse [REV]] | --offline [REV | --self | --reverse [REV]]]" >&2
  exit 2
}

if [[ ${1:-} == --offline ]]; then
  shift
  if [[ $# -eq 1 && $1 == --self ]]; then
    exec node --single-threaded scripts/bench-offline.js --self
  fi
  order=--forward
  if [[ ${1:-} == --reverse ]]; then
    order=--reverse
    shift
  fi
  if [[ $# -gt 1 || ( $# -eq 1 && ( -z "$1" || "$1" == -* ) ) ]]; then
    usage
  fi
  # Pair each main window with its own error classification and localization.
  export GIT_NO_LAZY_FETCH=1
  base=$(git rev-parse --verify --end-of-options "${1:-a0cff1ce5354}^{commit}")
  {
    git show "$base:ui/main.js"
    printf '\0'
    git show "$base:ui/lib/i18n.js"
  } | node --single-threaded scripts/bench-offline.js "${base:0:12}" "$order"
  exit
fi
if [[ ${1:-} == --stream ]]; then
  shift
  export GIT_NO_LAZY_FETCH=1
  order=--forward
  if [[ $# -eq 1 && $1 == --self ]]; then
    base=self
  else
    if [[ ${1:-} == --reverse ]]; then
      order=--reverse
      shift
    fi
    if [[ $# -gt 1 || ( $# -eq 1 && ( -z "$1" || "$1" == -* ) ) ]]; then
      usage
    fi
    base=$(git rev-parse --verify --end-of-options "${1:-6a219cb35242}^{commit}")
  fi
  stream_source() {
    if [[ $base == self ]]; then
      cat "$1"
    else
      git show "$base:$1"
    fi
  }
  # Both parsers run in the same process with the app's serde features.
  mkdir -p src-tauri/target
  tmp=$(mktemp -d ./src-tauri/target/stream.XXXXXXXX)
  trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,before.rs,after.rs}; rmdir "$tmp"' EXIT
  extract_parser() {
    echo '#[derive(Debug, PartialEq, Eq)]'
    sed -n '
      /^pub enum StreamEnd {/,/^}/p
      /^const MAX_SSE_LINE_BYTES:/p
      /^fn check_error(/,/^#\[cfg(test)\]/ {
        /^#\[cfg(test)\]/!p
      }
    '
  }
  # Swap the actual modules as well as the labels to expose code layout effects.
  if [[ $order == --reverse ]]; then
    base_module=after
    tree_module=before
    label="worktree -> ${base:0:12}"
  else
    base_module=before
    tree_module=after
    label="${base:0:12} -> worktree"
  fi
  stream_source src-tauri/src/translate.rs | extract_parser > "$tmp/$base_module.rs"
  extract_parser < src-tauri/src/translate.rs > "$tmp/$tree_module.rs"
  cp scripts/bench-stream.rs "$tmp/main.rs"
  cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-stream-bench"
version = "0.0.0"
edition = "2021"
publish = false
[[bin]]
name = "bench-stream"
path = "main.rs"
[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = { version = "1", features = ["raw_value"] }
memchr = "2"
[profile.release]
opt-level = "s"
codegen-units = 1
panic = "abort"
TOML
  cargo run --offline --release --quiet -j 1 --target-dir src-tauri/target/bench-stream \
    --manifest-path "$tmp/Cargo.toml" -- "$label"
  stream_source ui/main.js | node --single-threaded scripts/bench-stream.js "$order"
  exit
fi
if [[ ${1:-} == --write && $# -le 2 && ( $# -eq 1 || ( -n "$2" && "$2" != -* ) ) ]]; then
  export GIT_NO_LAZY_FETCH=1
  base=$(git rev-parse --verify --end-of-options "${2:-9930b74d8774}^{commit}")
  mkdir -p src-tauri/target
  tmp=$(mktemp -d "$PWD/src-tauri/target/translation-write.XXXXXXXX")
  trap 'rm -rf -- "${tmp:?}"' EXIT
  export TMPDIR="$tmp"
  cp src-tauri/src/{cache,storage,translation_request}.rs "$tmp/"
  sed -n '/^mod config {/,/^}/p' scripts/bench-translation.rs > "$tmp/config_stub.rs"
  # Share the atomic writer, but keep each history paired with its own index.
  stage_history() {
    sed -e 's/^    fn load_at(/    pub(crate) fn load_at(/' \
        -e 's/^    fn index_translations(/    pub(crate) fn index_translations(/'
  }
  git show "$base:src-tauri/src/cache.rs" > "$tmp/baseline_cache.rs"
  git show "$base:src-tauri/src/history.rs" | stage_history |
    sed 's/crate::cache::/crate::baseline_cache::/g' > "$tmp/baseline.rs"
  stage_history < src-tauri/src/history.rs > "$tmp/history.rs"
  cp scripts/bench-translation-write.rs "$tmp/main.rs"
  cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-translation-write"
version = "0.0.0"
edition = "2021"
publish = false
[[bin]]
name = "bench-translation-write"
path = "main.rs"
[dependencies]
serde = { version = "1", features = ["derive", "rc"] }
serde_json = "1"
log = "0.4"
[profile.release]
opt-level = "s"
codegen-units = 1
panic = "abort"
TOML
  args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-translation-write --manifest-path "$tmp/Cargo.toml")
  cargo test "${args[@]}" -- --test-threads=1
  cargo run "${args[@]}" -- "$tmp" "${base:0:12}"
  exit
fi
flags=(--edition=2021 -D warnings -C codegen-units=1)
reverse=false
if [[ ( ${1:-} == --clipboard || ${1:-} == --round9 || ${1:-} == --round10 || ${1:-} == --round11 || ${1:-} == --round12 || ${1:-} == --round13 ) && ${2:-} == --reverse ]]; then
  [[ ${3:-} != --self ]] || usage
  reverse=true
  set -- "$1" "${@:3}"
fi
if [[ ${1:-} == --clipboard || ${1:-} == --round8 || ${1:-} == --round9 || ${1:-} == --round10 || ${1:-} == --round11 || ${1:-} == --round12 || ${1:-} == --round13 ]]; then
  [[ $# -le 2 && ( $# -eq 1 || $2 == --self || ( -n "$2" && "$2" != -* ) ) ]] || usage
  flags+=(--cfg "${1#--}")
  if [[ $1 == --clipboard ]]; then
    base=${2:-77eadf66ec56}
  elif [[ $1 == --round13 ]]; then
    base=${2:-4c5a3b789782}
  elif [[ $1 == --round12 ]]; then
    # Keep all earlier traces, including the repeated-slot controls.
    flags+=(--cfg round10 --cfg round11)
    base=${2:-a01a798f14ab}
  elif [[ $1 == --round11 ]]; then
    # Include the complete round-ten corpus and controls.
    flags+=(--cfg round10)
    base=${2:-9215730a0c62}
  elif [[ $1 == --round10 ]]; then
    base=${2:-0dac8be8da0a}
  elif [[ $1 == --round9 ]]; then
    base=${2:-9ad4b0e814f1}
  else
    base=${2:-c30da7a71699}
  fi
elif [[ $# -le 1 && ( $# -eq 0 || ( -n "$1" && "$1" != -* ) ) ]]; then
  base=${1:-}
else
  usage
fi
current=''
if [[ -n $base ]]; then
  export GIT_NO_LAZY_FETCH=1
  worktree='working tree / 工作区 / 工作區'
  right=$worktree
  if [[ $base == --self ]]; then
    base=''
    label=$worktree
  else
    base=$(git rev-parse --verify --end-of-options "${base}^{commit}")
    label=${base:0:12}
  fi
  # Exchange the compiled modules as well as the labels.
  if [[ $reverse == true ]]; then
    current=$base
    base=''
    right=$label
    label=$worktree
  fi
  flags+=(--cfg compare)
  printf 'A = %s | B = %s | %s\n' "$label" "$right" "$(rustc --version)"
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/translation.XXXXXXXX)
trap 'rm -rf -- "${tmp:?}"' EXIT
cp scripts/bench-translation.rs "$tmp/bench.rs"
if [[ ${1:-} == --clipboard ]]; then
  cp scripts/bench-clipboard.rs "$tmp/clipboard.rs"
  sed -n '/^pub fn supported_target_languages(/,/^}/p; /^pub fn normalize_target_lang(/,/^}/p' \
    src-tauri/src/config.rs > "$tmp/languages.rs"
fi

source_file() {
  if [[ -n "$1" ]]; then
    git show "$1:src-tauri/src/$2.rs"
  else
    cat "src-tauri/src/$2.rs"
  fi
}

# Use the production lookup and index methods on synthetic, in-memory records.
stage_lookup() {
  local dir=$1 rev=$2
  mkdir -p "$dir"
  source_file "$rev" cache > "$dir/cache.rs"
  source_file "$rev" translation_request > "$dir/translation_request.rs"
  {
    # Only the record queue and the revision's index are used in this harness.
    echo '#[derive(Default)] struct History { items: VecDeque<Record>,'
    source_file "$rev" history | sed -n '
      /^pub struct History {/,/^}/ {
        /^    by_tag:/ {
          s/HashMap</std::collections::HashMap</
          s/TagIndex/cache::TagIndex/
          p
        }
      }'
    echo '}'
    echo 'impl AppState {'
    source_file "$rev" main | sed -n '
      /^    fn cached_translation(/,/^    }/p
      /^    fn invalidate_translations(/,/^    }/p'
    echo '}'
    echo 'impl History {'
    source_file "$rev" history | sed -n '
      /^    fn index_translations(/,/^    }/p
      /^    pub fn cached(/,/^    }/p'
    echo '}'
    source_file "$rev" main | sed -n '/^const CACHE_CAP:/p'
  } > "$dir/lookup.rs"
  if [[ -f "$tmp/clipboard.rs" ]]; then
    source_file "$rev" textproc > "$dir/textproc.rs"
    # Before the owned-input helper, start_clipboard checked trim() and copied it.
    if ! grep -q '^pub fn trim_clipboard(' "$dir/textproc.rs"; then
      cat >> "$dir/textproc.rs" <<'RS'
pub fn trim_clipboard(text: String) -> String {
    if text.trim().is_empty() { String::new() } else { text.trim().to_string() }
}
RS
    fi
    source_file "$rev" main | sed -n '/^fn auto_mode(/,/^}/p' >> "$dir/lookup.rs"
  fi
}
stage_lookup "$tmp" "$current"
if [[ $# -ne 0 ]]; then
  stage_lookup "$tmp/baseline" "$base"
  if grep -q 'pub fn cache_tag(' "$tmp/baseline/translation_request.rs"; then
    flags+=(--cfg tagged_baseline)
  fi
  if grep -q '^pub struct TranslationCache ' "$tmp/baseline/translation_request.rs"; then
    flags+=(--cfg prefix_baseline)
  fi
fi
rustc "${flags[@]}" --test "$tmp/bench.rs" -o "$tmp/tests"
"$tmp/tests" --test-threads=1 --quiet
rustc "${flags[@]}" -C opt-level=s -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
"$tmp/bench"
