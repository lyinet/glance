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
elif (( $# == 1 )) && [[ $1 == --audit6 ]]; then
  baseline=0adee272774a
  # This round changes the catalog's representation. Load both original files.
  {
    git show "$baseline:ui/lib/messages.js"
    printf '\0'
    git show "$baseline:ui/lib/i18n.js"
  } | node --single-threaded scripts/bench-i18n.js "$baseline" "$@"
  exit
elif (( $# == 2 )) && [[ $1 == --audit6 && $2 == --self ]]; then
  exec node --single-threaded scripts/bench-i18n.js workspace "$@" </dev/null
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-i18n.sh [--compare|--audit4|--audit5|--audit6 [--self]]' >&2
  exit 2
fi
git show "$baseline:ui/lib/i18n.js" | node --single-threaded scripts/bench-i18n.js "$baseline" "$@"
