#!/usr/bin/env bash
# Glance 本地验证门禁：clippy 零警告 + Rust 单测 + Node 单测（前端纯函数 & CSP 静态检查）。
# 任一步失败继续跑完剩余步骤，最后统一汇报并退出非 0。
set -u -o pipefail

cd "$(dirname "$0")/.."
fail=0
step() { printf '\n=== %s ===\n' "$1"; }

step "版本同步：Cargo.toml ↔ tauri.conf.json"
cargo_ver=$(sed -n 's/^version = "\(.*\)"/\1/p' src-tauri/Cargo.toml | head -1)
tauri_ver=$(sed -n 's/.*"version": *"\(.*\)".*/\1/p' src-tauri/tauri.conf.json | head -1)
lock_ver=$(sed -n '/^name = "glance"$/,/^\[\[/s/^version = "\(.*\)"/\1/p' src-tauri/Cargo.lock | head -1)
if [ -n "$cargo_ver" ] && [ "$cargo_ver" = "$tauri_ver" ] && [ "$cargo_ver" = "$lock_ver" ]; then
  echo "version sync: PASS (v$cargo_ver)"
else
  echo "version sync: FAIL (Cargo.toml=$cargo_ver tauri.conf.json=$tauri_ver Cargo.lock=$lock_ver)"
  echo "提示：改完 Cargo.toml 版本后跑一次 cargo check 刷新 Cargo.lock"
  fail=1
fi

step "cargo check（非 test 构建：防止 dev-deps 特性合并掩盖缺失特性）"
if (cd src-tauri && cargo check --locked); then
  echo "cargo check: PASS"
else
  echo "cargo check: FAIL"
  fail=1
fi

step "cargo clippy --all-targets -- -D warnings"
if (cd src-tauri && cargo clippy --locked --all-targets -- -D warnings); then
  echo "clippy: PASS"
else
  echo "clippy: FAIL"
  fail=1
fi

step "cargo test"
if (cd src-tauri && cargo test --locked); then
  echo "cargo test: PASS"
else
  echo "cargo test: FAIL"
  fail=1
fi

step "node --test --test-concurrency=1 tests/*.test.js"
if ! command -v node >/dev/null 2>&1; then
  echo "node: NOT FOUND（需要 Node.js 来跑前端单测）"
  fail=1
elif node --test --test-concurrency=1 tests/*.test.js; then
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
