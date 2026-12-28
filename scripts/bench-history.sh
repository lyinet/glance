#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-history.js
fi
if (( $# != 1 )) || [[ $1 != --compare ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-history.sh [--compare]' >&2
  exit 2
fi
base=753dae871229
{
  git show "$base:ui/lib/helpers.js"
  printf '\0'
  git show "$base:ui/main.js"
} | node --single-threaded scripts/bench-history.js "$base"
