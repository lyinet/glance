#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-theme.sh' >&2
  exit 2
fi
exec node --single-threaded scripts/bench-theme.js
