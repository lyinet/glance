#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-theme.js
fi
export GIT_NO_LAZY_FETCH=1
if [[ $# == 1 && ( $1 == --startup || $1 == --window || $1 == --switch ) ]]; then
  if [[ $1 == --switch ]]; then
    base=19dcd1ca59a0
  elif [[ $1 == --window ]]; then
    base=a86c6c1e95d7
  else
    base=22945c885a28
  fi
  root=$(git show "$base:ui/index.html" | sed -n '/^<html /p')
  git show "$base:ui/lib/theme.js" | node --single-threaded scripts/bench-theme.js "$base" "$1" "$root"
  exit
fi
if [[ $# == 1 && $1 == --controls ]]; then
  base=0bb62c06fd24
  git show "$base:ui/lib/theme.js" | node --single-threaded scripts/bench-theme.js "$base" --controls
  exit
fi
if [[ $1 != --compare || ( $# != 1 && ( $# != 3 || ${2-} != --html || -z ${3-} || ${3-} == -* ) ) ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-theme.sh [--switch | --window | --startup | --controls | --compare [--html FILE]]' >&2
  exit 2
fi
base=763755d0fd0b
if (( $# == 3 )); then
  git show "$base:ui/style.css" | node --single-threaded scripts/bench-theme.js "$base" "$3"
else
  git show "$base:ui/lib/theme.js" | node --single-threaded scripts/bench-theme.js "$base"
fi
