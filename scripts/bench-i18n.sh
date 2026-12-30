#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
baseline=5da9674e106f
if (( $# == 1 )) && [[ $1 == --compare ]]; then
  baseline=3217ed43aa9a
elif (( $# == 1 )) && [[ $1 == --audit4 ]]; then
  baseline=f45f1fc63e5a
elif (( $# == 1 )) && [[ $1 == --audit5 ]]; then
  baseline=d843a1b0450e
elif (( $# == 2 )) && [[ $1 =~ ^--audit([6-9]|10|11)$ && $2 == --self ]]; then
  exec node --single-threaded scripts/bench-i18n.js workspace "$@" </dev/null
elif { (( $# == 1 )) && [[ $1 =~ ^--audit([6-9]|10|11)$ ]]; } ||
     { (( $# == 2 )) && [[ $1 == --audit11 && $2 == --reverse ]]; }; then
  case $1 in
    --audit6) baseline=0adee272774a ;;
    --audit7) baseline=73b233af0e0a ;;
    --audit8) baseline=df3a7c7c1c22 ;;
    --audit9) baseline=c3e6ffc843b6 ;;
    --audit10) baseline=f164f6169d86 ;;
    --audit11) baseline=9e2d4f1a9b5c ;;
  esac
  # Compare the original catalog and translation module together.
  {
    git show "$baseline:ui/lib/messages.js"
    printf '\0'
    git show "$baseline:ui/lib/i18n.js"
  } | node --single-threaded scripts/bench-i18n.js "$baseline" "$@"
  exit
elif (( $# )); then
  echo 'Usage / 用法 / 用法  ./scripts/bench-i18n.sh [--compare|--audit4|--audit5|--audit6 [--self]|--audit7 [--self]|--audit8 [--self]|--audit9 [--self]|--audit10 [--self]|--audit11 [--reverse|--self]]' >&2
  exit 2
fi
git show "$baseline:ui/lib/i18n.js" | node --single-threaded scripts/bench-i18n.js "$baseline" "$@"
