#!/usr/bin/env bash
# Offline only. No config, WebView, global key registration or network access.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# > 2 )) || [[ $# != 0 && $1 != --compare && $1 != --hints && $1 != --plan ]] || [[ $# == 2 && ($2 == -* || -z $2) ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-hotkeys.sh [--compare [REV] | --hints [REV] | --plan [REV]]' >&2
  exit 2
fi
mkdir -p src-tauri/target
work=$(mktemp -d "$PWD/src-tauri/target/shortcut-bench.XXXXXXXX")
trap 'rm -f "$work/bench" "$work/helpers.js" "$work/main.js" "$work/plan.rs" "$work/prior.rs" "$work/current.rs"; rmdir "$work"' EXIT
if (( $# )); then
  export GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL=''
  base=2cd8d49f1173
  if [[ $1 == --hints ]]; then base=eeb794571caa; fi
  if [[ $1 == --plan ]]; then base=49c1550cb470; fi
  rev=$(git rev-parse --verify --end-of-options "${2-$base}^{commit}")
  if [[ $1 == --plan ]]; then
    git show "$rev:src-tauri/src/hotkeys.rs" > "$work/prior.rs"
    cp src-tauri/src/hotkeys.rs "$work/current.rs"
    cp scripts/bench-hotkey-plan.rs "$work/plan.rs"
    flags=(--edition=2021 -C codegen-units=1 -O -D warnings)
    if grep -q '^pub fn prepare_update<' "$work/prior.rs"; then flags+=(--cfg prior_update); fi
    rustc "${flags[@]}" "$work/plan.rs" -o "$work/bench"
    "$work/bench" "${rev:0:12}"
    exit
  fi
  git show "$rev:ui/lib/helpers.js" > "$work/helpers.js"
  if [[ $1 == --hints ]]; then
    git show "$rev:ui/main.js" > "$work/main.js"
    node --single-threaded scripts/bench-hotkey-hints.js "$work" "${rev:0:12}"
  else
    node --single-threaded scripts/bench-hotkeys.js "$work/helpers.js" "${rev:0:12}"
  fi
  exit
fi
rustc --edition=2021 -C codegen-units=1 -O -D warnings scripts/bench-hotkeys.rs -o "$work/bench"
"$work/bench"
node --single-threaded scripts/bench-hotkeys.js
