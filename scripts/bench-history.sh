#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-history.js
fi
usage() {
  echo 'Usage / 用法 / 用法  ./scripts/bench-history.sh [--compare [COMMIT | --reverse [COMMIT] | --self]]' >&2
  exit 2
}
[[ $1 == --compare ]] || usage
shift
if [[ ${1-} == --self && $# == 1 ]]; then
  exec node --single-threaded scripts/bench-history.js --self
fi
order=forward
if [[ ${1-} == --reverse ]]; then
  order=reverse
  shift
fi
base=${1-f8efd8d57512}
[[ $# -le 1 && $base =~ ^[0-9a-fA-F]{7,40}$ ]] || usage
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
{
  git show "$base:ui/lib/helpers.js"
  printf '\0'
  git show "$base:ui/main.js"
} | node --single-threaded scripts/bench-history.js "$base" "$order"
