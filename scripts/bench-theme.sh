#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
usage() {
  echo 'Usage / 用法 / 用法  ./scripts/bench-theme.sh [(--switch | --window | --heap | --media) [REV | --self | --reverse [REV]] | --startup | --controls | --compare [--html FILE]]' >&2
  exit 2
}
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-theme.js
fi
export GIT_NO_LAZY_FETCH=1
if [[ $1 == --switch || $1 == --window || $1 == --heap || $1 == --media || ( $1 == --startup && $# == 1 ) ]]; then
  mode=$1
  shift
  node_args=(--single-threaded)
  case $mode in
    --switch) rev=19dcd1ca59a0 ;;
    --window) rev=a86c6c1e95d7 ;;
    --heap) rev=0c77b37fc6e3; node_args+=(--expose-gc) ;;
    --media) rev=a425d9372e31 ;;
    --startup) rev=22945c885a28 ;;
  esac
  if [[ $# == 1 && $1 == --self ]]; then
    root=$(sed -n '/^<html /p' ui/index.html)
    exec node "${node_args[@]}" scripts/bench-theme.js self "$mode" "$root" < ui/lib/theme.js
  fi
  order=forward
  if [[ ${1-} == --reverse ]]; then
    order=--reverse
    shift
  fi
  if (( $# )); then
    [[ $# == 1 && -n $1 && $1 != -* ]] || usage
    rev=$1
  fi
  base=$(git rev-parse --verify --end-of-options "$rev^{commit}")
  root=$(git cat-file blob "$base:ui/index.html" | sed -n '/^<html /p')
  git cat-file blob "$base:ui/lib/theme.js" | node "${node_args[@]}" scripts/bench-theme.js "${base:0:12}" "$mode" "$root" "$order"
  exit
fi
if [[ $# == 1 && $1 == --controls ]]; then
  base=0bb62c06fd24
  git show "$base:ui/lib/theme.js" | node --single-threaded scripts/bench-theme.js "$base" --controls
  exit
fi
if [[ $1 != --compare || ( $# != 1 && ( $# != 3 || ${2-} != --html || -z ${3-} || ${3-} == -* ) ) ]]; then
  usage
fi
base=763755d0fd0b
if (( $# == 3 )); then
  git show "$base:ui/style.css" | node --single-threaded scripts/bench-theme.js "$base" "$3"
else
  git show "$base:ui/lib/theme.js" | node --single-threaded scripts/bench-theme.js "$base"
fi
