#!/usr/bin/env bash
# No app, user files, network, or Cargo dependencies.
set -euo pipefail
cd "$(dirname "$0")/.."
flags=(--edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort)
case ${1:-} in
  --long) flags+=(--cfg long_terms); shift ;;
  --skew) flags+=(--cfg skewed_header); shift ;;
  --gloss) flags+=(--cfg long_gloss); shift ;;
  --mixed) flags+=(--cfg mixed); shift ;;
  --ocr) flags+=(--cfg ocr); shift ;;
esac
reverse=false
if [[ ${1:-} == --reverse ]]; then
  reverse=true
  shift
fi
rev=${1-}
if (( $# > 1 )) || [[ $# == 1 && -z $rev ]] || [[ $rev == -* && $rev != --self ]] ||
    [[ $reverse == true && ( -z $rev || $rev == --self ) ]]; then
  echo "Usage / 用法 / 用法  $0 [--long | --skew | --gloss | --ocr | --mixed] [REV | --reverse REV | --self]" >&2
  exit 2
fi
if [[ -n $rev && $rev != --self ]]; then
  export GIT_NO_LAZY_FETCH=1
  if ! base=$(git rev-parse --verify --quiet --end-of-options "${rev}^{commit}"); then
    echo 'Unknown local revision / 本地版本不存在 / 本機版本不存在' >&2
    exit 2
  fi
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/dictionary.XXXXXXXX)
trap 'rm -f "$tmp"/{bench,bench.rs,baseline.rs,dictionary.rs,synthetic.tsv}; rmdir "$tmp"' EXIT
src=scripts/bench-dictionary.rs
if [[ -n $rev ]]; then
  if [[ $reverse == true ]]; then
    cp src-tauri/src/dictionary.rs "$tmp/baseline.rs"
    git show "$base:src-tauri/src/dictionary.rs" > "$tmp/dictionary.rs"
    printf 'A = working tree / 工作区 / 工作區 | B = %.12s\n' "$base"
  elif [[ $rev == --self ]]; then
    cp src-tauri/src/dictionary.rs "$tmp/dictionary.rs"
    cp "$tmp/dictionary.rs" "$tmp/baseline.rs"
    printf 'A = B = working tree / 工作区 / 工作區\n'
  else
    cp src-tauri/src/dictionary.rs "$tmp/dictionary.rs"
    git show "$base:src-tauri/src/dictionary.rs" > "$tmp/baseline.rs"
    printf 'A = %.12s | B = working tree / 工作区 / 工作區\n' "$base"
  fi
  cp "$src" "$tmp/bench.rs"
  src="$tmp/bench.rs"
  flags+=(--cfg compare)
fi
rustc "${flags[@]}" "$src" -o "$tmp/bench"
"$tmp/bench" "$tmp/synthetic.tsv"
