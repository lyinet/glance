#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-navigation.sh' >&2
  exit 2
fi
git show 7386dd3f478f:ui/main.js | node --single-threaded scripts/bench-navigation.js
