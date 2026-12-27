#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-retry.sh' >&2
  exit 2
fi
baseline=98f48ff0aca1
{
  git show "$baseline:ui/main.js"
  printf '\0'
  git show "$baseline:ui/lib/i18n.js"
} | node --single-threaded scripts/bench-retry.js "$baseline"
