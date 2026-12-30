#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-settings-search.js
elif [[ $# == 1 && $1 == --compare ]]; then
  baseline=7a1281fd3031
elif [[ $# == 1 && $1 == --five ]]; then
  baseline=7a483ec7c570
elif [[ $# == 1 && $1 == --six ]]; then
  baseline=baf3960e1c74
elif [[ $# == 1 && $1 == --seven ]]; then
  baseline=ddf0e5ad4096
elif [[ $# == 1 && $1 == --eight ]]; then
  baseline=54ef3b3e45b2
elif [[ $# == 1 && $1 == --nine ]]; then
  baseline=9cdb91634a3f
elif [[ $# == 1 && $1 == --ten ]] || [[ $# == 2 && $1 == --ten && $2 == --reverse ]]; then
  baseline=2be5e746c472
elif [[ $# == 1 && $1 == --eleven ]] || [[ $# == 2 && $1 == --eleven && $2 == --reverse ]]; then
  baseline=ec162ddcce68
elif [[ $# == 1 && $1 == --twelve ]] || [[ $# == 2 && $1 == --twelve && $2 == --reverse ]]; then
  baseline=ff2211042e8c
elif [[ $# == 2 && ( $1 == --seven || $1 == --eight || $1 == --nine || $1 == --ten || $1 == --eleven || $1 == --twelve ) && $2 == --self ]]; then
  exec node --single-threaded scripts/bench-settings-search.js "$1" --self
else
  echo 'Usage / 用法 / 用法  ./scripts/bench-settings-search.sh [--compare|--five|--six|--seven [--self]|--eight [--self]|--nine [--self]|--ten [--self|--reverse]|--eleven [--self|--reverse]|--twelve [--self|--reverse]]' >&2
  exit 2
fi

export GIT_NO_LAZY_FETCH=1
{
  git show "$baseline:ui/main.js"
  printf '\0'
  git show "$baseline:ui/lib/settings-search.js"
} | node --single-threaded scripts/bench-settings-search.js "$1" "$baseline" "${@:2}"
