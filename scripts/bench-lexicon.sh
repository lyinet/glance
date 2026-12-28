#!/usr/bin/env bash
# Offline, single-threaded wordbook and review queries on the same synthetic map.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -gt 1 ]]; then
  echo "Usage / 用法: $0 [REV]" >&2
  exit 2
fi
base=$(git rev-parse --verify --end-of-options "${1:-6bb20c368392}^{commit}")
mkdir -p src-tauri/target
tmp=$(mktemp -d ./src-tauri/target/lexicon.XXXXXXXX)
trap 'rm -f "$tmp"/{queries.rs,bench.rs,bench}; rmdir "$tmp"' EXIT
src=src-tauri/src/lexicon.rs
# Only copy the in-memory types and query methods. No Tauri, persistence or serde.
queries() {
  sed -n '/^    fn ordered_entries(/,/^    }/p; /^    pub fn list(/,/^    }/p; /^    fn due_entries_at(/,/^    }/p; /^    pub fn due(/,/^    }/p'
}
{
  for name in Sighting Entry; do
    echo '#[derive(Clone, Default, Debug, PartialEq)]'
    sed -n "/^pub struct $name {/,/^}/p" "$src" | sed '/#\[serde/d'
  done
  sed -n '/^const INTERVALS:/p; /^pub fn now(/,/^}/p' "$src"
  echo 'impl Entry {'
  sed -n '/^    pub fn mastered(/,/^    }/p' "$src"
  echo '}'
  echo 'impl Lexicon {'
  git show "$base:$src" | queries | sed 's/pub fn /pub fn before_/; s/ordered_entries(/before_ordered_entries(/g; s/due_entries_at(/before_due_entries_at(/g'
  queries < "$src"
  echo '}'
} > "$tmp/queries.rs"
cp scripts/bench-lexicon.rs "$tmp/bench.rs"
rustc --edition=2021 -C opt-level=s -C codegen-units=1 -C panic=abort "$tmp/bench.rs" -o "$tmp/bench"
"$tmp/bench" "${base:0:12}"
