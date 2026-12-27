#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-onboarding.sh' >&2
  exit 2
fi
baseline=997c0798e4d9
{
  git show "$baseline:ui/main.js"
  printf '\0'
  git show "$baseline:ui/index.html"
} | node --single-threaded scripts/bench-onboarding.js "$baseline"
