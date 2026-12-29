#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export GIT_NO_LAZY_FETCH=1
usage() {
  echo 'Usage / 用法 / 用法  ./scripts/bench-retry.sh [--compare|--five|--six [--self]|--seven [REV | --self]|--eight [REV | --self]|--nine [REV | --self]]' >&2
  exit 2
}
baseline=98f48ff0aca1
if [[ $# == 1 && $1 == --compare ]]; then
  baseline=0dd29c801448
elif [[ $# == 1 && $1 == --five ]]; then
  baseline=3cb35f851fa3
elif [[ $# == 1 && $1 == --six ]]; then
  baseline=6f916f96a343
elif [[ $# == 2 && ( $1 == --six || $1 == --seven || $1 == --eight || $1 == --nine ) && $2 == --self ]]; then
  exec node --single-threaded scripts/bench-retry.js worktree "$1"
elif [[ $# == 1 && $1 == --seven ]]; then
  baseline=d37068ec369a
elif [[ $# == 1 && $1 == --eight ]]; then
  baseline=e4cff3b804ef
elif [[ $# == 1 && $1 == --nine ]]; then
  baseline=a4ec08624d1f
elif [[ $# == 2 && ( $1 == --seven || $1 == --eight || $1 == --nine ) && -n $2 && $2 != -* ]]; then
  baseline=$(git rev-parse --verify --quiet --end-of-options "$2^{commit}") || usage
  set -- "$1"
elif (( $# )); then
  usage
fi
{
  git show "$baseline:ui/main.js"
  printf '\0'
  git show "$baseline:ui/lib/i18n.js"
} | node --single-threaded scripts/bench-retry.js "$baseline" "$@"
