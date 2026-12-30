#!/usr/bin/env bash
# Only synthetic screen coordinates. No desktop, capture process or user data.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
if (( $# )); then
  bench=(node --single-threaded scripts/bench-selection.js)
  usage() {
    echo 'Usage / 用法 / 用法  ./scripts/bench-selection.sh [--compare [--reverse] [COMMIT] | --self | (--nine | --ten | --eleven | --twelve) [--self | [--reverse] [COMMIT]]]' >&2
    exit 2
  }
  mode=$1
  shift
  case $mode in
    --self) (( $# == 0 )) || usage; exec "${bench[@]}" --self ;;
    --compare) default=eb94b030d9b6 ;;
    --nine) default=ad86c3912e2d; count=9 ;;
    --ten) default=2f99bdf0bedf; count=10 ;;
    --eleven) default=f56c21e28753; count=11 ;;
    --twelve) default=2e1234fc5f48; count=12 ;;
    *) usage ;;
  esac
  if [[ $mode != --compare && $# == 1 && $1 == --self ]]; then
    base=--self
    args=(--self)
  else
    if [[ ${1-} == --reverse ]]; then
      shift
      args=("${1-$default}" --reverse)
    else
      args=("${1-$default}")
    fi
    base=${args[0]}
    [[ $# -le 1 && $base =~ ^[0-9a-fA-F]{7,40}$ ]] || usage
    git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
  fi
  measure() {
    if [[ $base == --self ]]; then
      "${bench[@]}" "${args[@]}"
    else
      {
        git show "$base:ui/lib/selection.js"
        printf '\0'
        git show "$base:ui/selector.js"
      } | "${bench[@]}" "${args[@]}"
    fi
  }
  if [[ $mode == --compare ]]; then
    measure
  else
    # A fresh VM process per round. Aggregate only complete, successful runs.
    args+=("$mode")
    rounds=()
    for ((i=0; i<count; i++)); do
      sample=$(measure)
      rounds+=("$sample")
    done
    printf '%s\n' "${rounds[@]}" | "${bench[@]}" --summary "$mode"
  fi
  exit
fi
base=d68354f434c0
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/selection.XXXXXXXX")
trap 'rm -f "$tmp"/{bench.rs,selection.rs,old.rs,tests,bench}; rmdir "$tmp"' EXIT
git show "$base:src-tauri/src/lens.rs" | sed -n '/^fn region_arg(/,/^}/p' > "$tmp/old.rs"
cp scripts/bench-selection.rs "$tmp/bench.rs"
cp src-tauri/src/selection.rs "$tmp/selection.rs"
rustc --edition=2021 --test "$tmp/selection.rs" -o "$tmp/tests"
"$tmp/tests" --test-threads=1 --quiet
node --single-threaded --test --test-isolation=none --test-concurrency=1 --test-reporter=dot tests/selection.test.js
rustc --edition=2021 -C opt-level=s -C codegen-units=1 "$tmp/bench.rs" -o "$tmp/bench"
printf '%s → working tree / 工作区 / 工作區 | %s | %s\n' "$base" "$(rustc --version)" "$(uname -sm)"
"$tmp/bench"
