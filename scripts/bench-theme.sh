#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-theme.js
fi
if [[ $1 != --compare || ( $# != 1 && ( $# != 3 || ${2-} != --html || -z ${3-} || ${3-} == -* ) ) ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-theme.sh [--compare [--html FILE]]' >&2
  exit 2
fi
export GIT_NO_LAZY_FETCH=1
base=763755d0fd0b
if (( $# == 3 )); then
  git show "$base:ui/style.css" | node --single-threaded scripts/bench-theme.js "$base" "$3"
else
  git show "$base:ui/lib/theme.js" | node --single-threaded scripts/bench-theme.js "$base"
fi
