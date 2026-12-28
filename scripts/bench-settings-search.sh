#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-settings-search.js
elif [[ $# != 1 || $1 != --compare ]]; then
  echo 'Usage / 用法 / 用法: ./scripts/bench-settings-search.sh [--compare]' >&2
  exit 2
fi

baseline=7a1281fd3031
export GIT_NO_LAZY_FETCH=1
{
  git show "$baseline:ui/main.js"
  printf '\0'
  git show "$baseline:ui/lib/settings-search.js"
} | node --single-threaded scripts/bench-settings-search.js --compare "$baseline"
