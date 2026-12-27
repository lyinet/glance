#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-i18n.sh' >&2
  exit 2
fi
git show 5da9674e106f:ui/lib/i18n.js | node --single-threaded scripts/bench-i18n.js
