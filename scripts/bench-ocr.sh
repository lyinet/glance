#!/usr/bin/env bash
# Synthetic configuration and text only. No screen, app settings, models or network.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
base=4f7b9b35dabd
flags=(-C opt-level=s -C codegen-units=1)
if (( $# )); then
  if [[ $# == 1 && $1 == --self ]]; then
    base=working-tree
  elif [[ ( $1 == --compare || $1 == --reverse ) && ( $# == 1 || ( $# == 2 && $2 =~ ^[0-9a-fA-F]{7,40}$ ) ) ]]; then
    base=${2-62a5493ed089}
    git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
  else
    echo 'Usage / 用法 / 用法  ./scripts/bench-ocr.sh [--compare [COMMIT] | --reverse [COMMIT] | --self]' >&2
    exit 2
  fi
  flags+=(--cfg compare)
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/ocr.XXXXXXXX")
trap 'rm -f "$tmp"/{old.rs,language.rs,bench.rs,tests,bench}; rmdir "$tmp"' EXIT
tree='working tree / 工作区 / 工作區'
left=$base
right=$tree
current=language.rs
baseline=old.rs
# Swap module positions as well as timing columns. Always test the working tree.
if [[ ${1-} == --reverse ]]; then
  current=old.rs
  baseline=language.rs
  left=$tree
  right=$base
fi
cp src-tauri/src/ocr/language.rs "$tmp/$current"
if [[ $base == working-tree ]]; then
  cp "$tmp/$current" "$tmp/$baseline"
  left=$tree
elif (( $# )); then
  git show "$base:src-tauri/src/ocr/language.rs" > "$tmp/$baseline"
else
  git show "$base:src-tauri/src/ocr.rs" | sed -n '/^pub const AUTO_VISION_LANGUAGES/,/^}/p' > "$tmp/old.rs"
fi
cp scripts/bench-ocr.rs "$tmp/bench.rs"
rustc --edition=2021 -C codegen-units=1 --test "$tmp/$current" -o "$tmp/tests"
"$tmp/tests" --quiet --test-threads=1
rustc --edition=2021 "${flags[@]}" "$tmp/bench.rs" -o "$tmp/bench"
printf '%s → %s | %s | %s\n' "$left" "$right" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
