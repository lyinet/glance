#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
baseline=5da9674e106f
if (( $# == 1 )) && [[ $1 == --compare ]]; then
  baseline=3217ed43aa9a
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-i18n.sh [--compare]' >&2
  exit 2
fi
git show "$baseline:ui/lib/i18n.js" | node --single-threaded scripts/bench-i18n.js "$baseline"
