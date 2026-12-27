# macOS CI and distribution signature (draft)

## English

Both workflows are drafts outside `.github/workflows`. Review the runner, pin the actions to reviewed revisions and test with a real Mac before enabling them. Neither workflow publishes a release.

1. [macos.yml](macos.yml) runs the locked Rust checks, Node tests and local bundle audit in sequence for pull requests or manual runs. Local ad-hoc signing is allowed here.
2. [signature.yml](signature.yml) is a reusable check for a trusted release workflow. The caller must first upload the final signed and stapled app as the artifact `glance-signed-macos` in the same run. It must contain `Glance.zip`, created with `ditto -c -k --keepParent Glance.app Glance.zip`. Set the repository variable `GLANCE_TEAM_ID` to the expected public team identifier. Require the check to pass before distributing that same archive. Recheck any rebuilt or repackaged artifact.
3. To verify locally with that variable set, run `./scripts/check-signature.sh /path/to/Glance.app`. The script checks the bundle identifier and version, strict signature validation, Developer ID Application and team, bound Info.plist, hardened runtime, timestamp, stapled ticket and Gatekeeper. Missing evidence fails the check. It never signs or repairs the bundle. DMG and clean-machine checks remain separate.

## 简体中文

两份草案都在 `.github/workflows` 之外。启用前请确认运行环境，把 Actions 固定到已审查的版本，并在真实 Mac 上验证。两份流程均不会发布版本。

1. [macos.yml](macos.yml) 用于拉取请求或手动运行，依次执行锁定依赖的 Rust 检查、Node 测试与本地打包审计。此处允许临时签名。
2. [signature.yml](signature.yml) 供可信发布流程调用。调用方先在同一次运行中上传最终签名且附有公证票据的应用，产物名为 `glance-signed-macos`，其中包含用 `ditto -c -k --keepParent Glance.app Glance.zip` 生成的 `Glance.zip`。将仓库变量 `GLANCE_TEAM_ID` 设为预期的公开团队标识。检查通过后才能分发同一归档，重新构建或打包后须重新验证。
3. 本地设置上述变量后，运行 `./scripts/check-signature.sh /path/to/Glance.app`。脚本检查应用标识和版本、严格验签、Developer ID Application 及团队、Info.plist 绑定、强化运行时、时间戳、公证票据与 Gatekeeper。缺项即失败，不补签、不修改产物。DMG 与干净机器检查另做。

## 繁體中文

兩份草案都放在 `.github/workflows` 之外。啟用前請確認執行環境，將 Actions 固定到已審查的版本，並在實體 Mac 上驗證。兩份流程均不會發佈版本。

1. [macos.yml](macos.yml) 適用於拉取請求或手動執行，依序執行鎖定相依套件的 Rust 檢查、Node 測試與本機封裝稽核。此處允許臨時簽章。
2. [signature.yml](signature.yml) 供可信任的發佈流程呼叫。呼叫端先在同一次執行中上傳最終簽署且附有公證票證的應用程式，產物名稱為 `glance-signed-macos`，內含以 `ditto -c -k --keepParent Glance.app Glance.zip` 建立的 `Glance.zip`。將儲存庫變數 `GLANCE_TEAM_ID` 設為預期的公開團隊識別碼。通過檢查後才能分發同一份封存檔，重新建置或封裝後須重新驗證。
3. 在本機設定上述變數後，執行 `./scripts/check-signature.sh /path/to/Glance.app`。指令碼會檢查應用程式識別碼與版本、嚴格驗章、Developer ID Application 與團隊、Info.plist 綁定、強化執行階段、時間戳記、公證票證與 Gatekeeper。缺項即失敗，不補簽、不變更產物。DMG 與全新機器檢查另行執行。
