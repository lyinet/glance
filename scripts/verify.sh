#!/usr/bin/env bash
# Glance 本地验证门禁：clippy 零警告 + Rust 单测 + Node 单测（前端纯函数 & CSP 静态检查）。
# 任一步失败继续跑完剩余步骤，最后统一汇报并退出非 0。
set -u -o pipefail

cd "$(dirname "$0")/.."
fail=0
step() { printf '\n=== %s ===\n' "$1"; }

step "cargo clippy --all-targets -- -D warnings"
if (cd src-tauri && cargo clippy --all-targets -- -D warnings); then
  echo "clippy: PASS"
else
  echo "clippy: FAIL"
  fail=1
fi

step "cargo test"
if (cd src-tauri && cargo test); then
  echo "cargo test: PASS"
else
  echo "cargo test: FAIL"
  fail=1
fi

step "node --test tests/*.test.js"
if ! command -v node >/dev/null 2>&1; then
  echo "node: NOT FOUND（需要 Node.js 来跑前端单测）"
  fail=1
elif node --test tests/*.test.js; then
  echo "node --test: PASS"
else
  echo "node --test: FAIL"
  fail=1
fi

echo
if [ "$fail" -eq 0 ]; then
  echo "verify.sh: ALL PASS"
else
  echo "verify.sh: FAILED"
  exit 1
fi
