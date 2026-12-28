#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
baseline=997c0798e4d9
if [[ $# == 1 && $1 == --compare ]]; then
  baseline=65ed98a31f84
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-onboarding.sh [--compare]' >&2
  exit 2
fi
export GIT_NO_LAZY_FETCH=1
{
  git show "$baseline:ui/main.js"
  printf '\0'
  git show "$baseline:ui/index.html"
} | node --single-threaded scripts/bench-onboarding.js "$baseline" "$@"
