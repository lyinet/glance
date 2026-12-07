# 发布手册（macOS）

Glance 是 macOS-only 的 Tauri 2 应用，产物为 `.app` 与 `.dmg`。
本文件覆盖：本地验证 → 构建 → 签名 → 公证 → 校验 → 发布 → 升级/回滚。

## 0. 发布前门禁

```bash
./scripts/verify.sh              # 必须 ALL PASS：版本同步、cargo check、clippy -D warnings、cargo test、node --test
./scripts/package-check.sh       # macOS 打包审计：Info.plist、图标、release 构建、otool -L 链接白名单
./scripts/package-check.sh --bundle   # 额外跑 cargo tauri build --bundles app 并审计 .app 产物
```

发版 checklist：
- `src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`Cargo.lock` 三处版本一致（verify.sh 自动校验）。
- `CHANGELOG.md` 已写该版本条目。
- 在真机跑过一次冒烟：截图翻译、剪贴板翻译、字幕镜、遇见本、回响、历史、设置保存。

## 1. 构建

```bash
cd src-tauri
cargo tauri build          # 产物：target/release/bundle/macos/Glance.app
                           #       target/release/bundle/dmg/Glance_<ver>_aarch64.dmg
```

release 配置（`Cargo.toml`）：`opt-level = "s"`、`lto = true`、
`codegen-units = 1`、`panic = "abort"`、`strip = true`。
最低系统：macOS 11.0（`tauri.conf.json` → `bundle.macOS.minimumSystemVersion`）。

## 2. 代码签名（Developer ID）

无签名配置时 Tauri 用 ad-hoc 签名——Gatekeeper 会拦。分发前必须正式签名：

1. Apple Developer Program 账号，Xcode → Settings → Accounts → Manage Certificates
   导出 **Developer ID Application** 证书到登录钥匙串：
   `security find-identity -v -p codesigning` 应能看到
   `Developer ID Application: Your Name (TEAMID)`。
2. `tauri.conf.json` → `bundle.macOS` 加：
   ```json
   "signingIdentity": "Developer ID Application: Your Name (TEAMID)",
   "providerShortName": "TEAMID",
   "entitlements": null
   ```
   或在构建环境导出 `APPLE_SIGNING_IDENTITY`。
3. 重新 `cargo tauri build`；校验签名：
   ```bash
   codesign -dv --verbose=4 target/release/bundle/macos/Glance.app
   codesign --verify --deep --strict target/release/bundle/macos/Glance.app
   spctl -a -vv target/release/bundle/macos/Glance.app   # 公证前会是 rejected，属正常
   ```

注意：应用使用 `macos-private-api`（窗口防截屏）——私有 API 不影响签名/公证，
但不要上架 Mac App Store。

## 3. 公证（Notarization）

用 App Store Connect API Key 或 Apple ID 专用密码公证 `.app`（对 .app 本身公证，
DMG 也可单独公证）：

```bash
# 打成 zip 提交（.app 公证要 zip，不是 dmg）
ditto -c -k --keepParent target/release/bundle/macos/Glance.app Glance.zip

xcrun notarytool submit Glance.zip \
  --keychain-profile "glance-notary" \   # 首次先 --apple-id/--team-id/--password 存档
  --wait                                # 阻塞到完成，一般几分钟

xcrun notarytool log <submission-id> --keychain-profile "glance-notary"  # 失败时查详情
```

成功后给 app 钉上票据并重打 DMG（或单独公证 DMG）：

```bash
xcrun stapler staple target/release/bundle/macos/Glance.app
cargo tauri build   # 重出带已公证 app 的 dmg；或对 dmg 本身 notarytool + stapler
```

## 4. 发布物校验

```bash
# Gatekeeper 视角（公证过应输出 accepted, source=Notarized Developer ID）
spctl -a -vv target/release/bundle/macos/Glance.app

# DMG 完整性 + 内部 app 签名状态
hdiutil verify target/release/bundle/dmg/*.dmg
hdiutil attach -nobrowse -readonly target/release/bundle/dmg/*.dmg
codesign -dv /Volumes/Glance*/Glance.app
spctl -a -vv /Volumes/Glance*/Glance.app
hdiutil detach /Volumes/Glance*

# 干净机器冒烟：拖到 /Applications 双击应直接打开（不再「已损坏/无法验证」）
```

## 5. 分发

发布物：`Glance_<ver>_aarch64.dmg`（命名里含版本与架构）。
附上版本号、SHA-256（`shasum -a 256 *.dmg`）与 CHANGELOG 摘要。

## 6. 升级 / 回滚 runbook

**升级**：用户替换 `/Applications/Glance.app` 即可。数据全部在
`~/Library/Application Support/Glance/`，与应用本体解耦：

- 旧版数据文件（config/lexicon/history）载入时按 `schema_version` 自动无损迁移；
  迁移前原件逐字节留档 `<file>.v0.pre-migrate.bak`，绝不覆盖已有留档。
- API Key 在钥匙串（service `app.glance.translator`），升级不受影响；
  跨机器迁移需重新填 Key（钥匙串不随文件走）。
- 降级运行（新版数据 + 旧版 app）：磁盘 `schema_version` 高于旧版认知时，
  旧版快照 `<file>.future-v<n>.bak` 后按 serde 缺省尽力读，**绝不回写降级**——
  因此回滚安全；但高版本新增字段对旧版不可见属预期。

**回滚**：装回旧 `.app`。如需恢复到迁移前数据，把对应的
`.v0.pre-migrate.bak` 改名回 `config.json`/`lexicon.json`/`history.json`。
损坏文件留档在 `*.corrupt.<ts>`，可人工检视。

**故障排查**：`glance.log`（同目录，0600）+ 设置页「诊断与日志」一键复制诊断
（含 schema 版本、权限状态、损坏留档清单）；`open x-apple.systempreferences:...Privacy_ScreenCapture`
直达屏幕录制权限面板。
