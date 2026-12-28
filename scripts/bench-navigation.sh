#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  base=7386dd3f478f
elif (( $# == 1 )) && [[ $1 == --compare ]]; then
  base=289f712a6752
elif (( $# == 1 )) && [[ $1 == --select-all ]]; then
  base=83ff9b273cd0
else
  echo 'Usage / 用法 / 用法  ./scripts/bench-navigation.sh [--compare | --select-all]' >&2
  exit 2
fi
git show "$base:ui/main.js" | node --single-threaded scripts/bench-navigation.js "$@"
