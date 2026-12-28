#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
base=471d80c95376
scenario=initial
if [[ ${1-} == --compare ]]; then
  base=403e8ab3f8a3
  scenario=returns
  shift
elif [[ ${1-} == --lookup ]]; then
  base=bbb8d8ab84a3
  scenario=lookup
  shift
elif [[ ${1-} == --highlights ]]; then
  base=ee18a6fc631a
  scenario=highlights
  shift
elif [[ ${1-} == --tail ]]; then
  base=4551e834a9f9
  scenario=tail
  shift
elif [[ ${1-} == --revisit ]]; then
  base=c57a67a62579
  scenario=revisit
  shift
fi
if [[ $# != 0 && ( $# != 2 || $1 != --html || -z $2 || $2 == -* ) ]]; then
  echo 'Usage / 用法 / 用法   ./scripts/bench-result.sh [--compare | --lookup | --highlights | --tail | --revisit] [--html FILE]' >&2
  exit 2
fi
export GIT_NO_LAZY_FETCH=1
{
  git show "$base:ui/main.js"
  printf '\0'
  git show "$base:ui/style.css"
  if [[ $scenario == highlights || $scenario == tail || $scenario == revisit ]]; then
    printf '\0'
    git show "$base:ui/lib/helpers.js"
  fi
} | node --single-threaded scripts/bench-result.js "$base" "$scenario" "${2-}"
