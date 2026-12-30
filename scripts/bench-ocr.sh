#!/usr/bin/env bash
# Synthetic configuration and text only. No screen, app settings, models or network.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
base=4f7b9b35dabd
round7=42ecb504ba3a
round8=806ac8f657b0
round9=ec9d2713b191
round10=92ad2cc1b7cd
round11=d2b2ac76af53
rounds=0
tree='working tree / 工作区 / 工作區'
flags=(-C opt-level=s -C codegen-units=1)
if (( $# )); then
  if [[ $# == 1 && ( $1 == --self || $1 == --text ) ]]; then
    base=working-tree
  elif [[ ( $1 == --compare || $1 == --reverse || $1 == --text || $1 == --nine || $1 == --ten || $1 == --eleven || $1 == --twelve ) && ( $# == 1 || ( $# == 2 && $2 =~ ^[0-9a-fA-F]{7,40}$ ) ) ]]; then
    if [[ $1 == --twelve ]]; then
      rounds=12
      base=${2-$round11}
      flags+=(--cfg twelve)
    elif [[ $1 == --eleven ]]; then
      rounds=11
      base=${2-$round10}
      flags+=(--cfg eleven)
    elif [[ $1 == --ten ]]; then
      rounds=10
      base=${2-$round9}
      flags+=(--cfg ten)
    elif [[ $1 == --nine ]]; then
      rounds=9
      base=${2-$round8}
    else
      base=${2-$round7}
    fi
    git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
  else
    echo 'Usage / 用法 / 用法  ./scripts/bench-ocr.sh [--compare [COMMIT] | --reverse [COMMIT] | --self | --text [COMMIT] | --nine [COMMIT] | --ten [COMMIT] | --eleven [COMMIT] | --twelve [COMMIT]]' >&2
    exit 2
  fi
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/ocr.XXXXXXXX")
trap 'rm -f "$tmp"/{old.rs,language.rs,base.rs,tree.rs,bench.rs,tests,bench,ab,ba,aa,left,right}; rmdir "$tmp"' EXIT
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

test_language() {
  rustc --edition=2021 -C codegen-units=1 --test "$tmp/$1" -o "$tmp/tests"
  "$tmp/tests" --quiet --test-threads=1
}

cp scripts/bench-ocr.rs "$tmp/bench.rs"
if (( rounds )); then
  copy_language base.rs
  cp "$source_file" "$tmp/tree.rs"
  test_language base.rs
  test_language tree.rs
  printf '%s → %s | %s | %s\n' "$base" "$tree" "$(rustc --version)" "$(uname -sm)"

  # Build each layout once. Each timed run starts a fresh process.
  build_text() {
    local mode=text_only
    cp "$tmp/$2.rs" "$tmp/language.rs"
    if [[ $# == 3 ]]; then
      cp "$tmp/$3.rs" "$tmp/old.rs"
      mode=compare
    fi
    rustc --edition=2021 "${flags[@]}" --cfg multi_round --cfg "$mode" "$tmp/bench.rs" -o "$tmp/$1"
  }
  build_text ab tree base
  build_text ba base tree
  build_text aa tree tree
  build_text left base
  build_text right tree

  for ((i = 1; i <= rounds; i++)); do
    if (( i % 2 )); then
      order=(ab ba aa left right)
    else
      order=(right left aa ba ab)
    fi
    for mode in "${order[@]}"; do
      printf '@ %s %s\n' "$i" "$mode"
      "$tmp/$mode"
    done
  done | LC_ALL=C awk -v rounds="$rounds" -f scripts/bench-ocr-summary.awk
  exit 0
fi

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
test_language "$current"
rustc --edition=2021 "${flags[@]}" "$tmp/bench.rs" -o "$tmp/bench"
printf '%s | %s | %s\n' "$label" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
