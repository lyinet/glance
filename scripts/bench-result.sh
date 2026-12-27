#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# != 0 && ( $# != 2 || $1 != --html || -z $2 ) ]]; then
  echo 'Usage / 用法 / 用法   ./scripts/bench-result.sh [--html FILE]' >&2
  exit 2
fi
base=471d80c95376
{
  git show "$base:ui/main.js"
  printf '\0'
  git show "$base:ui/style.css"
} | node --single-threaded scripts/bench-result.js "$@"
