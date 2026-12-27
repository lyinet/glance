#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -ne 0 ]]; then
  echo 'Usage / 用法 / 用法: ./scripts/bench-tts.sh' >&2
  exit 2
fi
exec node --single-threaded scripts/bench-tts.js
