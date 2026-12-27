const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

const root = join(__dirname, '..');
const version = JSON.parse(fs.readFileSync(join(root, 'src-tauri/tauri.conf.json'))).version;

// The mock commands have a strict argument allowlist. No real signing tools or identities.
const tool = `#!/bin/bash
set -eu
case "\${0##*/}" in
  uname) echo Darwin ;;
  plutil)
    case "$2" in
      CFBundleIdentifier) if [[ $CASE == bundle ]]; then echo wrong; else echo app.glance.translator; fi ;;
      CFBundleShortVersionString) if [[ $CASE == version ]]; then echo 0; else echo "$VERSION"; fi ;;
      *) exit 2 ;;
    esac ;;
  codesign)
    if [[ $1 == --verify ]]; then
      [[ $2 == --deep && $3 == --strict && $4 == -R=* && $4 == *"$GLANCE_TEAM_ID"* && $5 == "$APP" ]]
      [[ $CASE != damaged ]]
      exit
    fi
    [[ $1 == -d && $2 == --verbose=4 && $3 == "$APP" && $CASE != unreadable ]]
    echo 'private mock metadata'
    if [[ $CASE == adhoc ]]; then echo 'Signature=adhoc'; exit; fi
    if [[ $CASE == identifier ]]; then echo 'Identifier=app.glance.translator.bad'; else echo 'Identifier=app.glance.translator'; fi
    if [[ $CASE == team ]]; then echo 'TeamIdentifier=other'; else echo "TeamIdentifier=$GLANCE_TEAM_ID"; fi
    if [[ $CASE != authority ]]; then echo "Authority=Developer ID Application: Example ($GLANCE_TEAM_ID)"; fi
    if [[ $CASE == plist ]]; then echo 'Info.plist=not bound'; else echo 'Info.plist=19 entries'; fi
    if [[ $CASE != runtime ]]; then echo 'CodeDirectory v=20500 size=1 flags=0x10000(runtime)'; fi
    if [[ $CASE != timestamp ]]; then echo 'Timestamp=Example'; fi ;;
  xcrun) [[ $1 == stapler && $2 == validate && $3 == "$APP" && $CASE != ticket ]] ;;
  spctl) [[ $1 == --assess && $2 == --type && $3 == execute && $4 == "$APP" && $CASE != policy ]] ;;
  *) exit 2 ;;
esac
`;

test('distribution gate requires a complete signed bundle and fails closed at each step', t => {
  const target = join(root, 'src-tauri/target');
  fs.mkdirSync(target, { recursive: true });
  const tmp = fs.mkdtempSync(join(target, 'signature-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const app = join(tmp, 'Test Folder', 'Glance.app');
  fs.mkdirSync(join(app, 'Contents'), { recursive: true });
  fs.writeFileSync(join(app, 'Contents/Info.plist'), 'mock');
  for (const name of ['uname', 'plutil', 'codesign', 'xcrun', 'spctl']) {
    fs.writeFileSync(join(tmp, name), tool, { mode: 0o755 });
  }
  for (const [scenario, stage] of Object.entries({
    valid: '', missing: 'GLANCE_TEAM_ID', malformed: 'GLANCE_TEAM_ID',
    bundle: 'CFBundleIdentifier', version: 'CFBundleShortVersionString',
    damaged: 'codesign --verify', unreadable: 'codesign -d', adhoc: 'ad-hoc',
    identifier: 'Identifier', team: 'TeamIdentifier', authority: 'Developer ID Application',
    plist: 'Info.plist binding', runtime: 'Hardened Runtime', timestamp: 'Timestamp',
    ticket: 'stapler validate', policy: 'Gatekeeper',
  })) {
    const result = spawnSync('/bin/bash', [join(root, 'scripts/check-signature.sh'), app], {
      encoding: 'utf8',
      env: {
        PATH: tmp + ':/usr/bin:/bin', CASE: scenario, APP: app, VERSION: version,
        GLANCE_TEAM_ID: scenario === 'missing' ? '' : scenario === 'malformed' ? '.*' : 'TESTTEAM00',
      },
    });
    assert.equal(result.status, stage ? 1 : 0, scenario);
    assert.ok(stage ? result.stderr.includes(stage) : result.stdout.includes('PASS'), scenario);
    assert.doesNotMatch(result.stdout + result.stderr, /TESTTEAM00|private mock metadata|Example|Test Folder/);
  }
});
