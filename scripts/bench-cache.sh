#!/usr/bin/env bash
# Compare a committed cache.rs with the working tree, without Tauri or Cargo.
set -euo pipefail
cd "$(dirname "$0")/.."
usage() {
  echo "Usage / 用法 / 用法  $0 [REV | --round12 [REV | --self | --reverse [REV]]]" >&2
  exit 2
}
bench=scripts/bench-cache.rs
rev=d9e68f2fa6ff
reverse=false
if [[ ${1:-} == --round12 ]]; then
  shift
  bench=scripts/bench-cache-write.rs
  rev=dd52891a7851
  if [[ ${1:-} == --reverse ]]; then
    reverse=true
    shift
  elif [[ ${1:-} == --self ]]; then
    [[ $# -eq 1 ]] || usage
    rev=''
    shift
  fi
fi
[[ $# -eq 0 || ( $# -eq 1 && -n $1 && $1 != -* ) ]] || usage
export GIT_NO_LAZY_FETCH=1
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/cache-bench.XXXXXXXX)
trap 'rm -f "$tmp"/{baseline.rs,current.rs,bench.rs,bench}; rmdir "$tmp"' EXIT
left=baseline
right=current
if [[ $reverse == true ]]; then
  left=current
  right=baseline
fi
tree='working tree / 工作区 / 工作區'
label=$tree
if [[ -n $rev ]]; then
  base=$(git rev-parse --verify --end-of-options "${1:-$rev}^{commit}")
  label=${base:0:12}
  git show "$base:src-tauri/src/cache.rs" > "$tmp/$left.rs"
else
  cp src-tauri/src/cache.rs "$tmp/$left.rs"
fi
cp src-tauri/src/cache.rs "$tmp/$right.rs"
cp "$bench" "$tmp/bench.rs"
flags=(--edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort)
if [[ $bench == scripts/bench-cache-write.rs ]]; then
  flags+=(-D warnings)
  if [[ $reverse == true ]]; then
    printf 'A = %s | B = %s | %s\n' "$tree" "$label" "$(rustc --version)"
  else
    printf 'A = %s | B = %s | %s\n' "$label" "$tree" "$(rustc --version)"
  fi
elif grep -q 'pub fn get(&mut self, tag: u64,' "$tmp/baseline.rs"; then
  flags+=(--cfg tagged_baseline)
fi
rustc "${flags[@]}" "$tmp/bench.rs" -o "$tmp/bench"
if [[ $bench == scripts/bench-cache.rs ]]; then
  printf '%s -> working tree | %s\n' "$label" "$(rustc --version)"
fi
"$tmp/bench"
