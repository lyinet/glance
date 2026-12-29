#!/usr/bin/env bash
# Only synthetic screen coordinates. No desktop, capture process or user data.
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
if (( $# )); then
  if [[ $# == 1 && $1 == --self ]]; then
    exec node --single-threaded scripts/bench-selection.js --self
  fi
  usage() {
    echo 'Usage / 用法 / 用法  ./scripts/bench-selection.sh [--compare [--reverse] [COMMIT] | --self]' >&2
    exit 2
  }
  [[ $1 == --compare ]] || usage
  shift
  reverse=
  if [[ ${1-} == --reverse ]]; then
    reverse=--reverse
    shift
  fi
  base=${1-eb94b030d9b6}
  [[ $# -le 1 && $base =~ ^[0-9a-fA-F]{7,40}$ ]] || usage
  git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
  {
    git show "$base:ui/lib/selection.js"
    printf '\0'
    git show "$base:ui/selector.js"
  } | node --single-threaded scripts/bench-selection.js "$base" ${reverse:+"$reverse"}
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
