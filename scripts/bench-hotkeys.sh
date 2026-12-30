#!/usr/bin/env bash
# Offline only. No config, WebView, global key registration or network access.
set -euo pipefail
cd "$(dirname "$0")/.."
usage() {
  echo 'Usage / 用法 / 用法  ./scripts/bench-hotkeys.sh [--compare [REV] | --hints [REV] | --plan [REV] | --apply [REV | --self | --reverse [REV]]]' >&2
  exit 2
}
reverse= baseline=prior tree=current
if [[ ${1-} == --apply && ${2-} == --reverse ]]; then
  # Swap the two compiled modules as well as the output labels.
  reverse=--reverse baseline=current tree=prior
  set -- --apply "${@:3}"
fi
(( $# <= 2 )) || usage
case ${1-} in
  --compare) base=2cd8d49f1173 ;;
  --hints)   base=eeb794571caa ;;
  --plan)    base=49c1550cb470 ;;
  --apply)   base=263a726aacd3 ;;
  *) (( $# == 0 )) || usage ;;
esac
if [[ $# == 2 && ($2 == -* || -z $2) ]]; then
  [[ $1 == --apply && -z $reverse && $2 == --self ]] || usage
fi
mkdir -p src-tauri/target
work=$(mktemp -d "$PWD/src-tauri/target/shortcut-bench.XXXXXXXX")
trap 'rm -f "$work/bench" "$work/helpers.js" "$work/main.js" "$work/bench.rs" "$work/prior.rs" "$work/current.rs"; rmdir "$work"' EXIT
if (( $# )); then
  export GIT_NO_LAZY_FETCH=1 GIT_ALLOW_PROTOCOL=''
  if [[ ${2-} == --self ]]; then
    rev=--self
  else
    rev=$(git rev-parse --verify --end-of-options "${2-$base}^{commit}")
  fi
  if [[ $1 == --plan || $1 == --apply ]]; then
    cp src-tauri/src/hotkeys.rs "$work/$tree.rs"
    if [[ $rev == --self ]]; then
      cp "$work/$tree.rs" "$work/$baseline.rs"
    else
      git show "$rev:src-tauri/src/hotkeys.rs" > "$work/$baseline.rs"
    fi
    cp "scripts/bench-hotkey-${1#--}.rs" "$work/bench.rs"
    flags=(--edition=2021 -C codegen-units=1 -O -D warnings)
    if [[ $1 == --plan ]] && grep -q '^pub fn prepare_update<' "$work/prior.rs"; then flags+=(--cfg prior_update); fi
    rustc "${flags[@]}" "$work/bench.rs" -o "$work/bench"
    "$work/bench" "${rev:0:12}" ${reverse:+"$reverse"}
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
