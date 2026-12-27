#!/usr/bin/env bash
# Read-only distribution gate. No signing credentials, notarization submission or upload.
set -euo pipefail
set +x

fail() {
  printf 'FAIL / 未通过 / 未通過 — %s\n' "$1" >&2
  exit 1
}

[[ $# == 1 ]] || fail 'check-signature.sh Glance.app'
[[ $(uname -s) == Darwin ]] || fail 'macOS'
[[ ${GLANCE_TEAM_ID:-} =~ ^[A-Z0-9]{10}$ ]] || fail 'GLANCE_TEAM_ID'
app=$1
[[ -d "$app" && ! -L "$app" && "$app" != -* ]] || fail 'Glance.app'
plist="$app/Contents/Info.plist"
[[ -f "$plist" && ! -L "$plist" ]] || fail 'Info.plist'
conf=$(dirname "$0")/../src-tauri/tauri.conf.json
version=$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$conf")
[[ -n "$version" ]] || fail 'tauri.conf.json'
identifier=app.glance.translator
bundle_id=$(plutil -extract CFBundleIdentifier raw -o - "$plist" 2>/dev/null) || fail 'CFBundleIdentifier'
bundle_version=$(plutil -extract CFBundleShortVersionString raw -o - "$plist" 2>/dev/null) ||
  fail 'CFBundleShortVersionString'
[[ "$bundle_id" == "$identifier" ]] || fail 'CFBundleIdentifier'
[[ "$bundle_version" == "$version" ]] || fail 'CFBundleShortVersionString'

# Bind the expected identity independently of the downloaded bundle. Do not echo metadata.
requirement="anchor apple generic and identifier \"$identifier\" and certificate leaf[subject.OU] = \"$GLANCE_TEAM_ID\""
codesign --verify --deep --strict -R="$requirement" "$app" >/dev/null 2>&1 ||
  fail 'codesign --verify'
info=$(codesign -d --verbose=4 "$app" 2>&1) || fail 'codesign -d'
if grep -Fxq 'Signature=adhoc' <<<"$info"; then fail 'ad-hoc'; fi
grep -Fxq "Identifier=$identifier" <<<"$info" || fail 'Identifier'
grep -Fxq "TeamIdentifier=$GLANCE_TEAM_ID" <<<"$info" || fail 'TeamIdentifier'
grep -Eq "^Authority=Developer ID Application: .+ \($GLANCE_TEAM_ID\)$" <<<"$info" ||
  fail 'Developer ID Application'
grep -Eq '^Info.plist=[1-9][0-9]* entries' <<<"$info" || fail 'Info.plist binding'
grep -Eq '^CodeDirectory .*flags=.*[(,]runtime[,)]' <<<"$info" || fail 'Hardened Runtime'
grep -Eq '^Timestamp=.+' <<<"$info" || fail 'Timestamp'
xcrun stapler validate "$app" >/dev/null 2>&1 || fail 'stapler validate'
spctl --assess --type execute "$app" >/dev/null 2>&1 || fail 'Gatekeeper'
printf 'PASS / 通过 / 通過 — Glance.app %s\n' "$version"
