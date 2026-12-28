#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
baseline=5da9674e106f
if (( $# == 1 )) && [[ $1 == --compare ]]; then
  baseline=3217ed43aa9a
elif (( $# == 1 )) && [[ $1 == --audit4 ]]; then
  baseline=f45f1fc63e5a
elif (( $# == 1 )) && [[ $1 == --audit5 ]]; then
  baseline=d843a1b0450e
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-i18n.sh [--compare|--audit4|--audit5]' >&2
  exit 2
fi
git show "$baseline:ui/lib/i18n.js" | node --single-threaded scripts/bench-i18n.js "$baseline" "$@"
