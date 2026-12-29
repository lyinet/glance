#!/usr/bin/env bash
# Synthetic configuration and text only. No screen, app settings, models or network.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
base=4f7b9b35dabd
round7=42ecb504ba3a
tree='working tree / 工作区 / 工作區'
flags=(-C opt-level=s -C codegen-units=1)
if (( $# )); then
  if [[ $# == 1 && ( $1 == --self || $1 == --text ) ]]; then
    base=working-tree
  elif [[ ( $1 == --compare || $1 == --reverse || $1 == --text ) && ( $# == 1 || ( $# == 2 && $2 =~ ^[0-9a-fA-F]{7,40}$ ) ) ]]; then
    base=${2-$round7}
    git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
  else
    echo 'Usage / 用法 / 用法  ./scripts/bench-ocr.sh [--compare [COMMIT] | --reverse [COMMIT] | --self | --text [COMMIT]]' >&2
    exit 2
  fi
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/ocr.XXXXXXXX")
trap 'rm -f "$tmp"/{old.rs,language.rs,bench.rs,tests,bench}; rmdir "$tmp"' EXIT
source_file=src-tauri/src/ocr/language.rs
current=language.rs
baseline=old.rs
label=$base
if [[ $base == working-tree ]]; then
  label=$tree
fi

copy_language() {
  if [[ $base == working-tree ]]; then
    cp "$source_file" "$tmp/$1"
  else
    git show "$base:$source_file" > "$tmp/$1"
  fi
}

if [[ ${1-} == --text ]]; then
  # Compile a single detector to control for code layout in paired builds.
  flags+=(--cfg text_only)
  copy_language "$current"
else
  # Swap both module positions and columns. Test the working tree either way.
  if [[ ${1-} == --reverse ]]; then
    current=old.rs
    baseline=language.rs
    label="$tree → $label"
  else
    label="$label → $tree"
  fi
  cp "$source_file" "$tmp/$current"
  if (( $# )); then
    flags+=(--cfg compare)
    copy_language "$baseline"
  else
    git show "$base:src-tauri/src/ocr.rs" | sed -n '/^pub const AUTO_VISION_LANGUAGES/,/^}/p' > "$tmp/old.rs"
  fi
fi
cp scripts/bench-ocr.rs "$tmp/bench.rs"
rustc --edition=2021 -C codegen-units=1 --test "$tmp/$current" -o "$tmp/tests"
"$tmp/tests" --quiet --test-threads=1
rustc --edition=2021 "${flags[@]}" "$tmp/bench.rs" -o "$tmp/bench"
printf '%s | %s | %s\n' "$label" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
