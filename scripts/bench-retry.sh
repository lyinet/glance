#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
baseline=98f48ff0aca1
if [[ $# == 1 && $1 == --compare ]]; then
  baseline=0dd29c801448
elif [[ $# == 1 && $1 == --five ]]; then
  baseline=3cb35f851fa3
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-retry.sh [--compare|--five]' >&2
  exit 2
fi
export GIT_NO_LAZY_FETCH=1
{
  git show "$baseline:ui/main.js"
  printf '\0'
  git show "$baseline:ui/lib/i18n.js"
} | node --single-threaded scripts/bench-retry.js "$baseline" "$@"
