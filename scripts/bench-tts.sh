#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# > 1 )) || [[ $# == 1 && ( -z $1 || $1 == -* ) ]]; then
  echo 'Usage / 用法 / 用法  ./scripts/bench-tts.sh [REV]' >&2
  exit 2
fi
if (( ! $# )); then
  exec node --single-threaded scripts/bench-tts.js
fi

# Only compare trusted local revisions. Keep both versions in the same Node process.
export GIT_NO_LAZY_FETCH=1
rev=$(git rev-parse --verify --end-of-options "$1^{commit}")
mkdir -p src-tauri/target
work=$(mktemp -d "$PWD/src-tauri/target/tts-bench.XXXXXXXX")
trap 'rm -f "$work/main.js" "$work/speech.js" "$work/helpers.js" "$work/i18n.js" "$work/messages.js"; rmdir "$work"' EXIT
# Load the revision's detector with the same locale data as the worktree.
cp ui/lib/i18n.js ui/lib/messages.js "$work/"
for file in main.js lib/speech.js lib/helpers.js; do
  git cat-file blob "$rev:ui/$file" > "$work/${file##*/}"
done
node --single-threaded scripts/bench-tts.js "$work" "${rev:0:12}"
