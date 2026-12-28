#!/usr/bin/env bash
# Only synthetic screen coordinates. No desktop, capture process or user data.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# == 1 && $1 == --compare ]]; then
  base=99883a54e8f9
  {
    git show "$base:ui/lib/selection.js"
    printf '\0'
    git show "$base:ui/selector.js"
  } | node --single-threaded scripts/bench-selection.js "$base"
  exit
fi
if (( $# != 0 )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-selection.sh [--compare]' >&2
  exit 2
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
