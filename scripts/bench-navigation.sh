#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node_args=(--single-threaded)
if (( $# == 0 )); then
  base=7386dd3f478f
elif (( $# == 1 )) && [[ $1 == --compare ]]; then
  base=289f712a6752
elif (( $# == 1 )) && [[ $1 == --select-all ]]; then
  base=83ff9b273cd0
elif (( $# == 1 )) && [[ $1 == --range ]]; then
  base=54c53cb0d63c
elif (( $# == 1 )) && [[ $1 == --page ]]; then
  base=38e9689acc76
elif (( $# == 1 || $# == 2 )) && [[ ( $1 == --word-page || $1 == --word-edge || $1 == --row-focus || $1 == --row-target ) && ( $# == 1 || $2 == --reverse || $2 == --self ) ]]; then
  if [[ $1 == --row-target ]]; then
    base=2b7ce708908c
  elif [[ $1 == --row-focus ]]; then
    base=39991a7cbf34
  elif [[ $1 == --word-edge ]]; then
    base=f4a8d8d1cc33
    node_args+=(--expose-gc)
  else
    base=66e5b2e5f5ae
  fi
  if [[ ${2:-} == --self ]]; then
    exec node "${node_args[@]}" scripts/bench-navigation.js "$@" < ui/main.js
  fi
else
  echo 'Usage / 用法 / 用法  ./scripts/bench-navigation.sh [--compare | --select-all | --range | --page | --word-page [--reverse | --self] | --word-edge [--reverse | --self] | --row-focus [--reverse | --self] | --row-target [--reverse | --self]]' >&2
  exit 2
fi
git show "$base:ui/main.js" | node "${node_args[@]}" scripts/bench-navigation.js "$@"
