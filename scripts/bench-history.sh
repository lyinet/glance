#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# == 0 )); then
  exec node --single-threaded scripts/bench-history.js
fi
usage() {
  echo 'Usage / 用法 / 用法  ./scripts/bench-history.sh [--compare|--nine|--ten|--eleven|--twelve [COMMIT | --reverse [COMMIT] | --self]]' >&2
  exit 2
}
case $1 in
  --compare) default=f8efd8d57512 ;;
  --nine) default=8ed7cbc27f86; rounds=9 ;;
  --ten) default=158e609ac02f; rounds=10 ;;
  --eleven) default=941d3b04e775; rounds=11 ;;
  --twelve) default=aae0cfffc11d; rounds=12 ;;
  *) usage ;;
esac
mode=$1
shift
order=forward
if [[ ${1-} == --self && $# == 1 ]]; then
  base=--self
else
  if [[ ${1-} == --reverse ]]; then
    order=reverse
    shift
  fi
  base=${1-$default}
  [[ $# -le 1 && $base =~ ^[0-9a-fA-F]{7,40}$ ]] || usage
  git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
fi
bench=(node --single-threaded scripts/bench-history.js)
measure() {
  if [[ $base == --self ]]; then
    "${bench[@]}" "$base" "$order" "$mode"
  else
    {
      git show "$base:ui/lib/helpers.js"
      printf '\0'
      git show "$base:ui/main.js"
    } | "${bench[@]}" "$base" "$order" "$mode"
  fi
}
if [[ $mode == --compare ]]; then
  measure
else
  # Use a fresh Node process per round, just like separate --compare runs.
  samples=()
  for ((round=0; round<rounds; round++)); do
    sample=$(measure)
    samples+=("$sample")
  done
  printf '%s\n' "${samples[@]}" | "${bench[@]}" --summary "$mode"
fi
