#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-history.js
fi
if (( $# > 2 )) || [[ $1 != --compare || ( $# == 2 && ! ${2-} =~ ^[0-9a-fA-F]{7,40}$ ) ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-history.sh [--compare [COMMIT]]' >&2
  exit 2
fi
base=${2-b61e20f6d4bf}
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
{
  git show "$base:ui/lib/helpers.js"
  printf '\0'
  git show "$base:ui/main.js"
} | node --single-threaded scripts/bench-history.js "$base"
