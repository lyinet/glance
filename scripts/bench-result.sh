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
elif [[ ${1-} == --collect ]]; then
  base=8f6fc8d9310e
  scenario=collect
  shift
elif [[ ${1-} == --snapshot ]]; then
  base=0122c6a37db9
  scenario=snapshot
  shift
fi
paired=false
if [[ $scenario == tail || $scenario == revisit || $scenario == collect || $scenario == snapshot ]]; then
  paired=true
  if [[ ${1-} == --self || ( -n ${1-} && $1 != -* ) ]]; then
    base=$1
    shift
  fi
fi
if [[ $# != 0 && ( $# != 2 || $1 != --html || -z $2 || $2 == -* ) ]]; then
  echo 'Usage / 用法 / 用法   ./scripts/bench-result.sh [--compare | --lookup | --highlights | --tail [REV | --self] | --revisit [REV | --self] | --collect [REV | --self] | --snapshot [REV | --self]] [--html FILE]' >&2
  exit 2
fi
export GIT_NO_LAZY_FETCH=1
if [[ $base != --self ]]; then
  base=$(git rev-parse --verify --end-of-options "$base^{commit}")
fi
read_version() {
  if [[ $base == --self ]]; then
    cat "ui/$1"
  else
    git cat-file blob "$base:ui/$1"
  fi
}
{
  read_version main.js
  printf '\0'
  read_version style.css
  if [[ $scenario == highlights || $paired == true ]]; then
    printf '\0'
    read_version lib/helpers.js
  fi
} | node --single-threaded scripts/bench-result.js "${base:0:12}" "$scenario" "${2-}"
