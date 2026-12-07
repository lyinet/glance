#!/usr/bin/env bash
# Glance macOS 打包验证门禁：
#   1) plutil -lint src-tauri/Info.plist
#   2) tauri.conf.json 声明的图标全部存在且非空
#   3) cargo build --release（零编译错误）
#   4) otool -L 动态链接审计：只允许 /System/Library 与 /usr/lib，
#      出现 /opt/homebrew、/usr/local 或其他本地绝对路径即失败
#   5) 可选 --bundle：若 cargo-tauri 可用，跑 cargo tauri build --bundles app
#      并审计 Glance.app（plutil、CFBundleShortVersionString、LSUIElement、链接）
#
# 用法：./scripts/package-check.sh [--bundle]
set -u -o pipefail

cd "$(dirname "$0")/.."
fail=0
step() { printf '\n=== %s ===\n' "$1"; }
ok()   { echo "$1: PASS"; }
bad()  { echo "$1: FAIL"; fail=1; }

WITH_BUNDLE=0
for arg in "$@"; do
  case "$arg" in
    --bundle) WITH_BUNDLE=1 ;;
    *) echo "未知参数: $arg（仅支持 --bundle）" >&2; exit 2 ;;
  esac
done

step "1/5 Info.plist 语法（plutil -lint）"
if plutil -lint src-tauri/Info.plist; then
  ok "Info.plist"
else
  bad "Info.plist"
fi

step "2/5 bundle.icon 图标存在性"
icons=$(sed -n '/"icon"[[:space:]]*:/,/]/p' src-tauri/tauri.conf.json | sed -n 's/.*"\(icons\/[^"]*\)".*/\1/p')
if [ -z "$icons" ]; then
  bad "icons（tauri.conf.json 未声明 bundle.icon）"
else
  icon_fail=0
  for rel in $icons; do
    if [ -s "src-tauri/$rel" ]; then
      echo "  $rel 存在 ($(stat -f%z "src-tauri/$rel") bytes)"
    else
      echo "  $rel 缺失或为空"
      icon_fail=1
    fi
  done
  if [ "$icon_fail" -eq 0 ]; then ok "icons"; else bad "icons"; fi
fi

step "3/5 cargo build --release"
if (cd src-tauri && cargo build --release); then
  ok "cargo build --release"
else
  bad "cargo build --release"
fi

BIN=src-tauri/target/release/glance
step "4/5 动态链接审计（otool -L）"
if [ ! -x "$BIN" ]; then
  bad "otool（$BIN 不存在，先跑第 3 步）"
else
  ls -lh "$BIN"
  otool -L "$BIN"
  # 白名单：/System/Library/...、/usr/lib/...、@rpath/@loader_path/@executable_path 相对路径
  bad_links=$(otool -L "$BIN" | awk 'NR>1 {print $1}' \
    | grep -vE '^(/System/Library/|/usr/lib/|@rpath/|@loader_path/|@executable_path/)' || true)
  if [ -n "$bad_links" ]; then
    echo "发现非系统动态库依赖："
    echo "$bad_links"
    bad "linkage（存在 /opt/homebrew、/usr/local 或本地绝对路径依赖）"
  else
    ok "linkage（仅 Apple 系统库）"
  fi
fi

step "5/5 .app bundle 构建与审计（--bundle）"
APP_DIR=src-tauri/target/release/bundle/macos/Glance.app
if [ "$WITH_BUNDLE" -eq 0 ]; then
  echo "跳过（加 --bundle 启用）；若已有产物仍会审计"
elif ! (cd src-tauri && cargo tauri --version) >/dev/null 2>&1; then
  bad "cargo-tauri 未安装（cargo install tauri-cli --version \"^2\" --locked）"
elif (cd src-tauri && cargo tauri build --bundles app); then
  # 本地无 Developer ID 时，Tauri 产物常只有链接器裸签名（Info.plist 未绑定）。
  # 立刻补一张 ad-hoc bundle 签名：TCC 才能稳定按 bundle id 登记与展示 Glance。
  sig_before=$(codesign -dv "$APP_DIR" 2>&1 || true)
  case "$sig_before" in *'Info.plist=not bound'*) needs_adhoc_sign=1 ;; *) needs_adhoc_sign=0 ;; esac
  if [ "$needs_adhoc_sign" -eq 1 ]; then
    echo "检测到裸链接签名，补 ad-hoc bundle 签名（identifier=app.glance.translator）"
    if codesign --force --deep --sign - --identifier app.glance.translator "$APP_DIR"; then
      ok "ad-hoc bundle signature"
    else
      bad "ad-hoc bundle signature"
    fi
  fi
  ok "cargo tauri build --bundles app"
else
  bad "cargo tauri build --bundles app"
fi

if [ -d "$APP_DIR" ]; then
  echo "-- 审计 $APP_DIR --"
  du -sh "$APP_DIR"
  plutil -lint "$APP_DIR/Contents/Info.plist" || bad ".app Info.plist"
  short_ver=$(plutil -extract CFBundleShortVersionString raw -o - "$APP_DIR/Contents/Info.plist" 2>/dev/null || true)
  lsuielement=$(plutil -extract LSUIElement raw -o - "$APP_DIR/Contents/Info.plist" 2>/dev/null || true)
  conf_ver=$(sed -n 's/.*"version": *"\(.*\)".*/\1/p' src-tauri/tauri.conf.json | head -1)
  echo "  CFBundleShortVersionString=${short_ver}（期望 ${conf_ver}）  LSUIElement=${lsuielement}（期望 1/true）"
  case "${lsuielement}" in 1|true|YES) ls_ok=1 ;; *) ls_ok=0 ;; esac
  [ "${short_ver}" = "${conf_ver}" ] && [ "${ls_ok}" = "1" ] \
    && ok ".app metadata" || bad ".app metadata"
  app_bad_links=$(otool -L "$APP_DIR/Contents/MacOS/"* 2>/dev/null | awk 'NR>1 {print $1}' \
    | grep -vE '^(/System/Library/|/usr/lib/|@rpath/|@loader_path/|@executable_path/)' | sort -u || true)
  if [ -n "$app_bad_links" ]; then
    echo ".app 内发现非系统动态库依赖："
    echo "$app_bad_links"
    bad ".app linkage"
  else
    ok ".app linkage"
  fi
  if codesign --verify --deep --strict "$APP_DIR"; then
    ok ".app codesign --verify --deep --strict"
  else
    bad ".app codesign --verify --deep --strict"
  fi
  siginfo=$(codesign -dv "$APP_DIR" 2>&1 || true)
  printf '%s\n' "$siginfo" | head -12
  case "$siginfo" in *'Identifier=app.glance.translator'*) has_bundle_identifier=1 ;; *) has_bundle_identifier=0 ;; esac
  case "$siginfo" in *'Info.plist=not bound'*) info_plist_unbound=1 ;; *) info_plist_unbound=0 ;; esac
  if [ "$has_bundle_identifier" -eq 1 ] && [ "$info_plist_unbound" -eq 0 ]; then
    ok ".app codesign identity（bundle id 已绑定 Info.plist）"
  else
    bad ".app codesign identity（期望 Identifier=app.glance.translator 且 Info.plist 已绑定）"
  fi
else
  [ "$WITH_BUNDLE" -eq 1 ] && bad ".app（$APP_DIR 未生成）" \
    || echo "未发现 $APP_DIR（未跑 --bundle，跳过审计）"
fi

echo
if [ "$fail" -eq 0 ]; then
  echo "package-check.sh: ALL PASS"
else
  echo "package-check.sh: FAILED"
  exit 1
fi
