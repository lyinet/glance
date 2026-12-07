# 更新日志

## v0.99.0 (Release Candidate)

### 修复（独立对抗性审计）

- **字幕镜会话竞态收口**：`screencapture` 与 Apple Vision OCR 都是长耗时 await，返回后会话可能已被停止/暂停/重框顶替——现在两个 await 之后立即过 `loop_gate` 闸口（循环顶部也统一走同一闸口），失效帧整帧丢弃，不再触碰 `SubtitleTracker`、词典扫描、`LensEvent` 或派生翻译任务；字幕行超长时也不再发起翻译。
- **SSE/响应体双闸门**：`SseParser` 不换行的残余缓冲限 256 KiB（异常上行报错停读），整次响应（流式累计与非流式 JSON 兜底路径）限 2 MiB；错误响应体改为截断读取（前 64 KiB 足够分类）——异常/恶意的上游不再能靠无界流拖垮内存。
- **敏感文件 0600 创建即就位**：`atomic_write` 的临时文件改用 `OpenOptions::mode(0o600)` 在 open 瞬间就落权限，消灭「先按 umask 落地、写完再收紧」的可读窗口；新建的应用数据目录同步收敛 0700。
- **`save_report` 负载与签名校验**：周报 PNG 解码前按 base64 体积先挡（上限 10 MiB）、解码后复核真实大小，并校验 8 字节 PNG 魔数——非 PNG / 超限 / 非法 base64 一律拒绝，不写盘不进剪贴板。
- **翻译输入上限 50,000 字**：所有原文入口（剪贴板、手动重译、OCR、查词、字幕镜）统一过 `check_input_len` 闸门，误粘的巨型文本返回「文本超过 50,000 字上限，请分段翻译」，不再悄悄发给 LLM 烧钱。
- **遇见记录硬上限已核验**：`Entry.sightings` 有 `MAX_SIGHTINGS` 硬顶（新增/导入合并/导入清洗三处都收口），字幕镜高频遇见不再让 `lexicon.json` 无界膨胀；新增回归测试覆盖 scan 路径 50 次遇见后仍只剩最新上限条数。

### 新增

- **IPC 契约静态门禁**：`tests/frontend.test.js` 新增两条自动化契约测试——前端每个 `invoke('cmd')` 都必须在 `tauri::generate_handler!` 注册（52/52 实测通过）；`ui/*.js` 里所有字面 `#id` 查找都能在加载它的 html 里命中（零失效 DOM 引用）。
- **`ImportReport` 序列化契约核验**：后端 `#[serde(rename_all = "camelCase")]` 输出的 `lexiconAdded/lexiconUpdated/historyAdded` 与前端 `import_backup` 读取完全一致，无字段错位。

### 验证数据（v0.99.0 实测）

- `./scripts/verify.sh`：版本同步（Cargo.toml ↔ tauri.conf.json ↔ Cargo.lock 全 0.99.0）、`cargo check`、`clippy -D warnings`、`cargo test`（含新闸口/上限/边界用例）、`node --test` 全部 PASS。
- `./scripts/package-check.sh --bundle`：Info.plist、图标、`cargo build --release`、`otool -L` 链接白名单、`Glance.app` 构建与元数据审计（`CFBundleShortVersionString=0.99.0`、`LSUIElement`）全部 PASS。

## v0.9.6

### 新增

- **macOS 打包审计与真实 `.app` 构建验证**：`Info.plist` 补齐 `NSHighResolutionCapable`（Retina 原生分辨率）并把 `NSScreenCaptureUsageDescription` 改为明确口径——「仅在本地通过 Apple Vision 识别你框选区域的文字，截图不会上传」；`plutil -lint` 通过。`capabilities/default.json` 最小权限审计通过：`main` / `selector` / `lens` 三窗口标签与真实 Tauri 窗口逐一对应，仅 `core:default`、`core:window:allow-start-dragging`、`core:window:allow-set-size`、`core:event:default` 四项，零越权零通配。
- **可复用发布验证脚本 `scripts/package-check.sh`**：一键完成 Info.plist `plutil -lint`、`bundle.icon` 图标存在性、`cargo build --release`、`otool -L` 动态链接白名单审计（出现 `/opt/homebrew`、`/usr/local` 或任何本地绝对路径依赖即失败）；`--bundle` 参数额外执行 `cargo tauri build --bundles app` 并审计 `.app`（plist 合法性、`CFBundleShortVersionString` 与配置版本一致、`LSUIElement`、包内链接）。

### 验证数据（v0.9.6 实测）

- `cargo build --release`（`opt-level="s"` + LTO + `strip` + `panic="abort"`）：编译零警告，二进制 `target/release/glance` 4.8 MB。
- `cargo tauri build --bundles app`：`Glance.app` 4.75 MiB，`CFBundleShortVersionString=0.9.6`、`LSUIElement=true`，plist `plutil -lint` 通过。
- `otool -L` 链接审计（裸二进制与 `.app` 内二进制一致）：仅 `/System/Library/Frameworks/*`（CoreGraphics、Vision、WebKit、AppKit 等 22 个框架）与 `/usr/lib/*`（libSystem、libobjc、libiconv）——零 Homebrew、零 `/usr/local`、零本地绝对路径依赖，可直接分发到其他 Mac。
- `tests/frontend.test.js` 新增三条静态打包门禁：Info.plist 结构良构 + 必备键值（`LSUIElement`/`NSHighResolutionCapable` 为 true、用途说明须含「本地/不会上传」）、声明图标存在且 PNG/ICNS 魔数正确、capabilities 窗口标签与真实窗口双向一致且权限白名单。

## v0.9.3

### 修复

- **生产代码零 panic 审计**：清除全部非测试 `.unwrap()` / `.expect()`（仅保留 Tauri 入口构建失败一处并显式豁免）。共享 HTTP 连接池客户端构建失败（TLS 后端不可用等极端情况）改为返回 `Option`、调用侧按网络错误处理，不再 `expect`；`lexicon` 词形还原的双写尾字母截取改按字符处理，词干以多字节字符结尾不再可能按字节切片 panic。
- **算术溢出加固**：`history` 的 `next_id` 单调补发改用 `saturating_add`（磁盘 id 被手写为 `u64::MAX` 不再溢出）；`lexicon::day_num` 对 `daily_counts` 键做月/日/年范围校验，磁盘上畸形日期键不再触发 `days_from_civil` 下溢 panic。
- **tokio `macros` 特性归位**：`tokio::select!` 在生产路径使用却只在 dev-dependencies 里启用 `macros`，导致裸 `cargo check` / `cargo tauri build` 编译失败（此前被 dev-deps 特性合并掩盖）——移入 `[dependencies]`。

### 新增

- **静态 panic 审计**：crate 根 `#![cfg_attr(not(test), warn(clippy::unwrap_used, clippy::expect_used))]` 让非测试构建里裸 unwrap/expect 变成 clippy 警告（`-D warnings` 拦截）；新增 `panic_audit` 测试做文本级兜底（词法剥离字符串/注释，`#[cfg(test)]` 条目豁免，Tauri 入口白名单）。
- **verify.sh 增强**：新增版本同步检查（Cargo.toml ↔ tauri.conf.json ↔ Cargo.lock）与非 test `cargo check` 步，补上 dev-deps 特性合并掩盖的盲区。

### 文档

- README 全面重写：完整功能集（多语言 OCR、多方案 + Ollama、字幕镜 v2、遇见本 v2、回响 v2、周报 v2、历史 v2、TTS、安全与诊断）、完整快捷键表、开发与验证命令。
- 新增 `docs/ARCHITECTURE.md`（模块地图、数据 schema、并发与锁模型、安全边界、零构建前端）与 `docs/RELEASE.md`（Developer ID 签名、notarytool 公证、DMG 校验、升级/回滚手册）。

## v0.9.0

### 新增

- **零依赖 Mock OpenAI SSE 服务器与真实 E2E 集成测试**：测试内置 `tokio::net::TcpListener` 绑 `127.0.0.1:0` 的裸 HTTP/1.1 模拟服务器（逐帧控制 SSE 分块、HTTP 状态、重定向，并全程记录请求头），`translate::stream` 与 `probe_connection`（由 `test_connection` 命令复用同一逻辑）走真实 localhost TCP 端到端覆盖八条链路：多块 SSE 流式 + UTF-8 多字节汉字跨 TCP 帧切分 + `Authorization` 头校验、无 `[DONE]`/无尾换行的 EOF 尾包冲刷、`application/json` 非流式回退、`429 + Retry-After` 与 `503` 自动重试且增量不重复、`401` 非重试分类中文错误且 API Key 零泄漏、流中取消即刻中止、跨端口 302 重定向拦截且目标服务器收不到 `Authorization`、测连成功/401/500 三态。
- **全链路生命周期与压力/边界测试**：遇见本播种 → 中英日/emoji/RTL 混排扫描 → 临近到期自动复习 → 回响四档全走 → 周统计 → CSV/TSV/BackupBundle 导出 → 全新状态恢复并逐字段 100% 保真断言。`textproc` 对空串、纯空白、100KB 密段、CJK+emoji+RTL+零宽连接符等病态输入零 panic 快速返回；遇见本/缓存/历史 8 线程并发扫描/读写零死锁状态一致；`storage::atomic_write` 8 线程并发写同一目标，最终文件必为完整合法 JSON，绝无半截。

### 修复

- **流中取消即刻生效**：取消判定此前只在两个 SSE 数据块之间检查——上游静默停发时，被取消/被抢占的请求会一直挂到 120 秒 `STREAM_IDLE_TIMEOUT` 才释放。SSE 读取循环改为 `tokio::select!` 让「带空闲超时的读」与「50ms 取消轮询」竞速，重试退避也改为 `sleep_or_canceled` 100ms 步进，取消请求在约 50ms 内中止。

### 其他

- `test_connection` 抽出 `probe_connection` 共享探测逻辑；新增 `#[cfg(test)]` 测试钩子 `Lexicon::for_test/test_reschedule/test_entry` 与 `History::for_test`；tokio 在 `[dev-dependencies]` 启用 `net`/`io-util`/`macros`/`rt-multi-thread`/`time` 特性。

## v0.8.5

### 新增

- **显式数据模式版本与无损迁移引擎**：`config.json` / `lexicon.json` / `history.json` 落盘统一带顶层 `schema_version`（当前版本 1）。三个文件的历史形态全部无损升级：config 旧对象（含 v0.4.1 明文 api_key，载入即迁进钥匙串并清盘）、lexicon 的 v0.6.4 无版本信封 / v0.4.1 裸词条数组 / 更早的 `{词: Entry}` 裸映射、history 的 v0.4.1 裸记录数组（id 单调补发）与无版本信封。升级前原件逐字节留档为 `<file>.v0.pre-migrate.bak`（已存在绝不覆盖），再一次性重写成 v1 信封；已是 v1 的文件载入不产生任何留档。
- **前向兼容兜底**：磁盘 `schema_version` 高于当前版本（如从未来版 Glance 降级回来）时 warn 记日志、快照 `<file>.future-v<ver>.bak`，再按 serde 缺省尽力载入——未知字段绝不静默抹除，除非用户显式保存；且未来文件永不主动回写降级。
- **备份包版本化**：`BackupBundle` 记录 `schema_version: 1`；v0.6.3/v0.6.4 及更早无版本备份解析为 0，照常干净导入（stage→interval_days 播种不丢复习进度）。
- **诊断可见性**：`DiagnosticsSummary` 新增 `schema_version`——诊断面板与「复制诊断信息」直接显示本机数据模式状态。

### 其他

- 新增 Rust 单测（版本检测全形态、迁移留档逐字节/不覆盖、v0.4.1 真实夹具三文件零丢失升级、v1 幂等无冗余留档、v99 未来文件尽力读 + 快照且不回写、损坏文件仍走 corrupt 留档、备份包新旧版本兼容），`Config::load_at`/`History::load_at`/`Lexicon::load_at` 路径可注入便于迁移测试；单测下钥匙串全部桩化，绝不读写本机真实 Key。

## v0.8.0

### 新增

- **屏幕录制权限预检与直达深链**：macOS 下通过 CoreGraphics `CGPreflightScreenCaptureAccess()` 只读查询权限状态（启动路径绝不自动调 `CGRequestScreenCaptureAccess()` 弹授权框）。新 Tauri 命令 `check_screen_permission`（非 macOS 恒 true）与 `open_screen_permission_settings`（`open x-apple.systempreferences:...Privacy_ScreenCapture` 一键直达对应设置面板）。首次运行引导卡第二步与设置页「诊断与日志」面板均显示实时权限状态（已授权 / 未授权），未授权时亮出「打开系统设置」按钮；窗口重获焦点自动刷新。截图翻译与字幕镜启动前统一预检：未授权直接给出中文引导（授权后需重启 Glance），不再框选完才发现 OCR 只读到桌面壁纸。
- **RAII 临时文件清理与截图结果分类**：新增 `capture::TempFileGuard`——PID + 原子计数生成不撞名的临时 PNG 路径，Drop 时无条件删除，取消、提前返回、panic 都不留孤儿文件；字幕镜会话帧文件改由同一守卫托管。`screencapture` 结果分类为 `CaptureOutcome::Captured / Cancelled / PermissionDenied / Failed`，用户 Esc 取消不再与系统/权限错误混为一谈。
- **Dev/Release 自启隔离**：`apply_autostart` 在 `debug_assertions` 构建下直接跳过并记录日志——`target/debug/glance` 这种易变产物不再被注册进 `~/Library/LaunchAgents`；release 构建行为不变。新纯函数 `should_apply_autostart` 便于单测。

### 其他

- 新增 Rust 单测（TempFileGuard drop 清理/提前返回/路径不存在安全/连续调用唯一性、classify_screencapture_result 四种结局、should_apply_autostart 两态、CGPreflightScreenCaptureAccess 链接运行）与 Node 单测（screenPermissionStatus 三态文案、权限状态标签与直达按钮静态门禁、perm-tag 样式类存在）。

## v0.7.3

### 新增

- **历史 v2 · 搜索 / 筛选 / 固定 / 保留策略**：历史记录新增稳定 `id`（旧文件载入时单调补发，两条记录时间戳相同也能精确固定/删除）与 `pinned` 标记；`history_limit` 可调（50–1000，默认 200，设置页可改），容量截断从最旧的未固定条目开始，固定记录永不淘汰。历史页签新增搜索（命中原文/译文/来源应用）与筛选胶囊（全部 / 已固定 / 查词 / 句译），每条记录支持悬停「固定 / 删除」，底部「清空未固定历史」为两段确认按钮（第一次点变「确认清空？」，4 秒不点自动还原，不用浏览器 confirm）。新 Tauri 命令：`history_toggle_pin`、`history_delete`、`history_clear(keep_pinned)`（默认保留固定，返回删除条数）。
- **朗读发音**：结果页新增「朗读」按钮（`⌘S`，`aria-label="朗读原文"`）——调用 WebKit 原生 `speechSynthesis`，按文字体系自动选语言（`guessSpeechLang`：en-US / ja-JP / ko-KR / zh-CN），播放/停止一键切换，新翻译与窗口隐藏时自动取消；设备不支持时状态栏给出安静提示。
- **手动收词**：结果页新增「收词」按钮——在原文里划出词/短语直接收进遇见本；未划词时，词典模式或短原文（≤4 词）整条入本，当前译文作释义，立即提示「已加入遇见本」。新命令 `lexicon_add_manual`（校验：词非空、≤80 字符；已有词条更新释义并记一条遇见，原子落盘）。
- **快捷方案切换**：配置了多个模型方案时，底栏出现紧凑方案下拉——点击即切换激活方案并用新模型立刻重译当前原文。

### 其他

- 新增 Rust 单测（旧 history.json 无 id/pinned 自动升级且 id 唯一、toggle_pin/delete/clear 两态、push 不淘汰固定条目、导入撞 id 补发、上限收敛；`lexicon_add_manual` 校验与遇见记录、`history_limit` 收敛）与 Node 单测（`filterHistory`、`guessSpeechLang`、新控件 a11y 静态门禁）。

## v0.7.2

### 新增

- **安全区窗口定位**：弹窗改用光标所在显示器的真实 `work_area`（macOS visibleFrame 口径，已排除菜单栏、刘海安全区与任意边缘的 Dock）——几何计算抽成纯函数 `platform::place_near_cursor`，默认光标右下、贴边自动翻向左/上，严格夹在工作区内边距里，Retina、超宽屏、负原点副屏下浮窗都不会藏进系统 UI 底下。
- **键盘优先 · 分层 Esc**：Esc 一次只退一步——行内编辑器/弹层/周报预览 → 返回整句（点词下钻中）→ 回主视图（二级视图）→ 隐藏窗口，解析逻辑收敛为纯函数 `resolveEscAction`，行为完全确定。
- **视图直达快捷键**：`⌘1` 翻译结果、`⌘2` 遇见本、`⌘3` 回响复习、`⌘4` 历史记录、`⌘,` 设置；焦点在输入框/文本域/下拉框时除 `Esc` 与 `⌘↩` 外快捷键全部让位，不再抢输入语义。遇见本与历史列表支持 `↑`/`↓` 移动焦点、`Enter` 展开词条。
- **可访问性**：全部图标按钮补 `aria-label`，流式译文、状态行、遇见提示、字幕镜字幕等动态区域标注 `role`/`aria-live="polite"`；新增珊瑚色 `:focus-visible` 键盘焦点环（无默认浏览器描边）；`prefers-reduced-motion` 下关闭全部非必要过渡动画；字幕镜控制条键盘聚焦时自动显现。
- **首次运行两步引导**：未配置接口（远程方案无 Key、也非本机端点）且结果区为空时，空态替换为两步卡片——① 一键跳设置配好模型接口与 Key；② 授予「屏幕录制」权限后按当前实际配置的框选快捷键开始翻译，配好后自动消失回纯净空态。

### 其他

- 320px 窄窗 polish：五个视图横排全部允许换行收缩，按钮不再溢出裁切。新增 Rust 单测（`place_near_cursor` 居中/刘海/Dock/左右缘翻转/负原点副屏/超小工作区等 9 例）与 Node 单测（Esc 分层全迁移、输入控件让位、⌘1-4 路由、快捷键字形、无文字按钮 aria-label、reduced-motion 与注入面静态门禁）。

## v0.7.1

### 性能与资源效率

- **共享连接池 HTTP 客户端**：翻译/测连统一改用 `OnceLock` 懒加载的进程级 `reqwest::Client`（连接复用、每主机空闲池留 4 条、TCP keepalive 60s、连接超时 10s），同源重定向拦截策略保持不变；超时改为按请求设置——流式翻译整请求 10 分钟上限 + 相邻数据块 120 秒静默兜底（慢模型长回复不误切），测连收紧到 15 秒。
- **遇见本扫描 O(文本词数)**：`Lexicon` 新增内存短语索引——多词词条按规范化首词分桶、桶内长词在前，scan 时只有命中的首词才逐词比对，成本与词条总量无关；5,000 词条（4,000 单词 + 1,000 短语）扫一段多句文本仅几十微秒，载入/新增/删除/导入自动同步索引。
- **字幕比较 O(min(m,n)) 空间**：`same_line` 的编辑距离改用单行滚动数组（列方向走短边），完全相等或长度差超阈值时零分配直接返回。
- **字幕镜更省电**：`frame_hash` 换 FNV-1a 64 位（≤64KB 逐字节、更大缓冲按 4096 点定距采样，零分配）；空闲采样改阶梯退避（0–4 帧原速 → 1.5x → 2x → 3 秒封顶），画面一变立即回基础频率；截帧临时 PNG 每会话复用同一路径，随会话结束自动删除。

### 其他

- 新增 Rust 单测：共享 client 指针同一性、5,000 词条扫描正确性与 <50ms 性能断言、短语索引一致性（add/删除/导入/载入）、编辑距离与朴素二维 DP 对拍及早退、FNV 哈希确定性与字节敏感性、采样退避阶梯与帧变化重置。

## v0.7.0

### 安全加固

- **接口地址严格校验与 HTTPS 强制**：新增 `validate_endpoint_url` 安全门——拒绝空地址、控制字符/CRLF 注入、内嵌凭证（`user:pass@host`）与非 HTTP(S) 协议（`file://`、`javascript:`、`data:` 等）；`https://` 一律放行，`http://` 仅允许本机端点（localhost / 127.x / ::1，本地 Ollama、LM Studio 开箱即用），非本机明文 HTTP 必须在设置中显式勾选「允许非本机 HTTP 接口（不推荐）」。`save_config`、`test_connection` 与翻译请求发起前统一校验，前后端口径一致。
- **跨域重定向隔离**：翻译/测连 HTTP 客户端启用自定义重定向策略——任何改变 origin（scheme/host/port）的跳转一律拒绝，同源跳转最多 3 跳，带 `Authorization: Bearer <key>` 的请求不可能被恶意中转站拐到第三方域名。
- **零 innerHTML 结构性 XSS 消除**：全部 `ui/**/*.js` 文件清剿 `.innerHTML` / `.outerHTML` / `insertAdjacentHTML` / `eval` / `new Function`，改用 `createElement` + `textContent` 安全构造 DOM，单词胶囊、遇见高亮、回响挖空卡外观与交互完全保留；新增 Node 静态门禁测试，扫描全部 UI 脚本断言零注入面。
- **备份导入安全边界**：`import_backup` 新增硬上限——原始 JSON ≤20MB、词条 ≤20,000、历史 ≤5,000；导入字段（word/gloss/note/tags/sightings）剥控制字符并按字符数截断，恶意备份无法 OOM 或拖垮 UI，超限备份整体拒绝、不碰现有数据。
- **日志脱敏扩充**：`redact_secrets` 新增 `x-api-key` 头、`token=`、`secret=`、`password=` 字段与任意大小写 `Authorization` 值的识别；翻译链路返回给前端的所有错误字符串统一过脱敏。

### 其他

- 新增 Rust 单测（接口校验全规则、同源判定、对抗性 SSE fuzz——随机二进制/半截 UTF-8/巨型垃圾行/深嵌套 JSON/异常 error 形态不 panic、密钥金丝雀零泄漏、导入边界与字段收敛）与 Node 单测（注入面静态扫描、XSS payload 逃逸、端点校验镜像口径）。

## v0.6.4

### 新增

- **回响 v2 · SM-2 四档间隔复习**：复习从「记得 / 忘了」升级为 `忘了 / 模糊 / 记得 / 很简单` 四档（快捷键 1-4），每个按钮直接标出按下后的下次间隔；词条新增 `ease`（难度系数，1.3–3.0）、`interval_days`（当前间隔，上限 365 天）、`lapses`（遗忘次数）三个字段，旧 `lexicon.json` 零迁移——`interval_days` 缺失时按旧版 stage 从间隔表播种，落盘格式自动升级为带学习统计的对象。
- **每日目标与连续天数**：回响顶栏新增 `今日 X/Y · 连续 N 天` 胶囊与进度条；复习按 UTC 日期计数（自动裁剪保留 120 天），连续天数断档即重数、`best_streak` 记历史最高；点胶囊可在 10/15/20/30 间切换每日目标。
- **反向出题与上下文翻页**：新增「看释义想词」模式（原句挖空 / 看释义想词一键切换）；有多条遇见记录的词可以 `上一句 / 下一句`（或 ←/→）翻页，用你真实见过的每一句话复习。
- **遇见周报 v2**：新增连续天数徽章、掌握分布条（已掌握 / 学习中 / 新遇见）、本周复习次数、Top 3 来源应用与 Top 5 高频词（带遇见时的句子）；报告页内一键切换浅色 / 深色两套配色，画布即时重绘，保存与复制的就是当前配色。
- 新增 Tauri 命令：`echo_review_grade`、`echo_stats`、`echo_preview`、`echo_set_goal`、`weekly_stats`；旧 `lexicon_review` 保留并等价于 Good/Again。

### 其他

- 新增 Rust 单元测试（旧词条/旧文件升级、四档排程、ease 收敛与 365 天封顶、间隔预览、连续天数与 120 天裁剪、掌握分类、周报聚合）与 Node 单测（间隔格式化、SM-2 预览镜像、出题模式 helpers）。

## v0.6.3

### 新增

- **遇见本 v2 · 词条全量编辑**：词条新增笔记、标签（≤10 个、每个 ≤24 字符、自动小写去重）、星标、归档四个字段，v0.4–v0.6.2 的旧 `lexicon.json` 零迁移直接加载；展开词条即可改释义/笔记/标签，一键星标、归档、删除。已归档的词退出回响队列（取消归档即回到队列），屏幕上照常会被认出。
- **遇见本筛选与排序**：新增筛选胶囊（全部 / 星标 / 待回响 / 已归档）、动态标签过滤（词条里有标签时才出现）与三种排序（最近遇见 / 遇见最多 / 字母序）；搜索扩展到笔记与标签，点词条上的 #标签 一下即可按它筛选。
- **全量 JSON 备份与恢复**：「备份 JSON」把遇见本 + 历史 + 脱敏设置原子写入下载目录 `glance-backup-YYYYMMDD-HHMMSS.json`，所有密钥字段（api_key/*key/*secret/*token/*password）递归剥离，备份绝不携带 Key；「恢复备份」经系统文件选择器读入，合并（计数取大、遇见记录并集去重、历史按 (source,mode,ts) 去重）或覆盖两种模式，动手前自动把现有 `lexicon.json`/`history.json` 留档为 `*.pre-import.<ts>.bak`，坏 JSON 干净报错、不碰任何数据。
- **Anki TSV 导出**：正面 = 单词 + 挖空句，背面 = 释义 + 笔记 + #标签；单元格内 Tab/回车清洗为空格、换行转 `<br>`，`= + - @` 开头的字段前缀 `'` 防公式注入。

### 修复

- **遇见本写盘节流**：`scan` 命中不再每次整本写盘——记脏标记，距上次落盘 ≥15 秒才真正写，字幕镜高频扫描不再每秒刷 SSD；后台每 5 秒检查兜底，隐藏窗口、字幕镜停止、托盘退出与 `RunEvent::Exit/ExitRequested` 都强制落盘，任何一次遇见都不会丢。用户主动编辑（增删改、复习、导入）始终立即落盘。

### 其他

- 新增 Rust 单元测试（旧词条反序列化、标签归一化、更新/星标/归档、归档退出回响但仍被认出、脏标记节流与 flush_now、TSV 清洗与注入防护、备份合并/覆盖/坏 JSON 拒绝、密钥剥离）与 Node 单测（标签归一化、筛选/排序纯函数）。

## v0.6.2

### 新增

- **多屏与 Retina 精准框选**：字幕镜坐标全部统一到屏幕逻辑点——显示器物理边界按 scale_factor 换算（Retina ÷2、1.5x 分数缩放、负原点副屏），框选区域裁进目标显示器边界并丢弃过小区域（<16×12 逻辑点），`screencapture -R` 不再偏漂移。多屏时框选遮罩上按 `Tab` 把遮罩挪到下一台显示器，提示语同步显示「Tab 切换屏幕」。
- **5 行滑动窗口字幕去重**：单句比较升级为 `SubtitleTracker`——最近 5 条已接受行做防抖窗口，`A→B→A`、`A→B→C→A` 闪烁回环不再触发重复翻译；同一句字幕逐词补全的显著延伸照常更新，被截短的 OCR 回读被按住；LLM 上下文固定保留最近 3 行。
- **字幕镜「重框」与偏好持久化**：悬浮条新增「重框」按钮，运行中随时暂停采样、重开遮罩换新区域，Esc 取消则回原区域继续盯（用户原本的暂停状态如实恢复）。字号、原文开关、采样间隔、透明度四项偏好落进 config.json（旧配置自动补默认），悬浮条新增透明度档位循环按钮（100%→90%→75%→60%→45%）。

### 其他

- 字幕镜采样间隔默认 700ms → 800ms，合法范围收敛到 300–3000ms。新增 Rust 单元测试（物理→逻辑坐标换算、负原点副屏裁切、最小区域校验、滑动窗口去重/淘汰/上下文截断、偏好收敛与旧配置迁移）与 Node 单测（偏好归一化、透明度档位循环）。

## v0.6.1

### 新增

- **多模型方案（Profiles）**：设置页新增「模型方案」栏——多套接口地址/模型/Key/温度配置一键切换、新建与删除（最后一个方案不可删）；一键预设 OpenAI / DeepSeek / 硅基流动 / Ollama，点一下就填好接口与建议模型。每个方案的 Key 单独存 macOS 钥匙串（内置方案沿用旧账户，老用户不丢 Key），config.json 永远不落 Key；旧版配置文件自动迁移为 "default" 方案，零成本升级。
- **翻译风格**：自然准确 / 精准直译 / 地道口语 / 学术技术 / 简洁字幕 五档风格注入整句与字幕镜提示词（词典、讲讲模式格式固定不受影响）；另有可选「补充指令」（过滤控制字符、最多 500 字）追加到提示词末尾。风格与补充指令都计入翻译缓存键，切换配置不会吃到旧缓存。
- **网络重试与可行动错误**：首个增量发出前，限流/超时/5xx/网络抖动自动退避重试最多两次（尊重 `Retry-After`，上限 5 秒；否则 400ms→1200ms），用户发起新请求或收起窗口时重试立即中止；HTTP 状态码与传输层错误统一翻译成中文可行动提示（Key 无效、地址/模型不存在、限流、服务端故障、超时/TLS），服务端回显内容先脱敏绝不泄露密钥。
- **本机端点免 Key**：接口地址指向 localhost / 127.x / ::1（Ollama、LM Studio 等）时可以不填 API Key，不再强迫塞一个假 Key。
- 主窗口状态栏 tooltip 显示当前方案名与模型。

### 其他

- 新增 Rust 单元测试（旧配置迁移为方案、切换/删除守卫、本地端点判定、钥匙串账户命名、风格与补充指令归一、可重试状态码、Retry-After 解析、错误分类与脱敏、提示词风格与缓存键）与 Node 单测（预设清单、端点判定、风格归一、补充指令清洗、CSP 静态检查）。

## v0.6.0

### 新增

- **多语言 OCR**：识别语言不再只有英文——设置里可选英/日/韩/简中/繁中/法/德/西，「自动检测」时按英中优先、日韩欧在后的多语言清单交给 Apple Vision，并在运行时检查 `automaticallyDetectsLanguage` 是否可用（macOS 11/12 不会崩）。截图翻译与字幕镜共用同一份配置。
- **智能目标语言**：目标语言支持简体中文、繁體中文、English、日本語、한국어，以及「中英自动互译」——按原文文字体系自动判定：中文 → 英文，其它 → 中文。四种翻译模式（整句/词典/讲讲/字幕镜）的提示词全部跟随目标语言。
- **中日文断行感知**：OCR 碎行合并时，中日文首尾相接不再塞多余空格；拉丁/谚文词间空格与行尾连字符修复保持不变。
- 翻译缓存键包含解析后的目标语言，切换语言不会命中旧语言的缓存。
- 设置页新增「识别语言（OCR）」与「目标语言」两个下拉框；旧版 `config.json`（显示名/缺字段）自动迁移，不用重新配置。

### 其他

- 前端 `helpers.js` 同步实现语言代码校验与归一化；新增 Rust 单元测试（配置迁移、语言归一化、Vision 语言清单解析、中日文拼接、文字体系检测、目标语言解析、提示词与缓存键）与 Node 单测。

## v0.5.4

### 新增

- **前端纯函数库 `ui/lib/helpers.js`**：把 `main.js`/`lens.js` 里重复的纯逻辑收敛成零依赖模块——词形还原、原文切词（可点击单词）、句定位、挖空/高亮区间、相对时间、`YYYY-MM-DD` 日期、状态行拼接、温度解析收敛、HTML 转义与设置表单校验（接口地址、模型名、快捷键格式与重复、温度范围）。浏览器 `<script src>` 与 Node `require` 通用，CSP `script-src 'self'` 下照常工作。
- **Node 单测 `tests/frontend.test.js`**：用内置 `node --test` + `node:assert`（零 npm 依赖）覆盖全部纯函数，并静态扫描全部 `ui/*.html`——断言无内联 `<script>` 体、无 `on*=` 事件属性、所有本地 script/link 引用真实存在、`Cargo.toml` 与 `tauri.conf.json` 版本一致。
- **统一验证门禁 `scripts/verify.sh`**：依次跑 `cargo clippy --all-targets -- -D warnings`、`cargo test`、`node --test tests/*.test.js`，任何一步失败汇总后退出非 0。
- 设置保存前先做前端校验，格式错误直接给出中文提示，不再等后端返回。

### 其他

- 字幕镜抽出可测纯函数（帧哈希、区域参数、遮罩坐标换算、译文条落位、空闲降采样），行为不变；新增 12 个 Rust 单元测试（lens 几何/降采样/哈希 + textproc 规范化、同行判定、合并边界），另有 20 个 Node 单测。

## v0.5.3

### 新增

- **结构化滚动文件日志**：日志写入 `~/Library/Application Support/Glance/logs/glance.log`（目录 0700、文件 0600），单文件超过 2 MB 自动滚动为 `.1`~`.3` 最多 3 个旧文件；格式为 UTC 时间戳 + 级别 + 模块 + 消息，自带轻量 `log::Log` 实现，无新增依赖。
- **密钥脱敏**：每行日志落盘前过 `redact_secrets`——`Bearer`/`Authorization` 头、`sk-` 密钥、`api_key` 字段以及显式注册的密钥（如用户配的 API Key）统一替换为 `[REDACTED]`；debug 构建同步镜像到 stderr。
- **设置页「诊断与日志」**：显示版本、最近一次识别/翻译耗时、累计翻译次数与最近错误；「打开日志目录」在 Finder 中打开 logs/，「复制诊断信息」把脱敏快照与最近 30 行日志写进剪贴板。

### 其他

- `eprintln!` 全部换成 `log` 宏，补齐启动、快捷键注册/回滚、OCR 耗时、翻译开始/完成/失败、损坏文件备份、字幕镜启停等关键事件；原文与密钥内容永不进日志（只记模式、字符数、耗时、HTTP 错误摘要）。新增 9 个单元测试覆盖脱敏规则、滚动上限与文件权限、诊断环形缓冲与指标。

## v0.5.2

### 修复

- **剪贴板全面原生化**：读剪贴板文本、写文本、写 PNG 图片全部改用 `objc2-app-kit` 的 `NSPasteboard`，不再 fork `pbpaste`/`pbcopy`/`osascript` 子进程——「遇见周报」写剪贴板由 `osascript «class PNGf»` 换成 `setData:forType` + `NSPasteboardTypePNG`。
- **剪贴板错误不再被吞**：写入失败会真实上报——自动复制失败写日志、`copy` 命令向前端返回错误（按钮提示「复制失败」）、周报保存返回 `{ path, copied }` 结构化结果，文件已保存但复制失败时 UI 如实告知。

### 其他

- 精简 `objc2-app-kit`/`objc2-foundation` feature：移除未使用的 `NSGraphics`，为 PNG 字节新增 `NSData`；`NSResponder` 保留（`NSWindow` 依赖它）。新增 3 个单元测试：经 `NSPasteboard::pasteboardWithName` 私有命名剪贴板做文本与 PNG 往返测试（空串/中文/emoji/换行、合法 PNG 头），不碰用户系统剪贴板。

## v0.5.1

### 修复

- **单实例守护**：重复启动 Glance 不再生成第二个实例抢占托盘图标、全局快捷键和数据文件，已运行的实例会把主窗口唤到鼠标附近（窗口已开着时只抢焦点）。
- **数据文件原子写入**：`config.json`、`lexicon.json`、`history.json` 统一走「临时文件 → fsync → rename」的原子替换，写入中途断电/崩溃不会留下半截文件；JSON 统一收敛为当前用户可读写（0600）。
- **损坏文件留档恢复**：JSON 读不出来或解析失败时，坏文件改名为 `*.corrupt.<时间戳>.bak` 备份后回退默认值，不再被下一次保存悄悄覆盖。
- **真·LRU 缓存**：命中缓存现在会把它提为最近使用（原来是 FIFO，热词也会被挤出去）；重复 `put` 更新取值并刷新热度，`cap == 0` 时安全退化为不缓存。
- **CSV 导出加固**：字段按 RFC 4180 引用（内部 `"` 翻倍，逗号/换行原样保留在引号内），以 `=`、`+`、`-`、`@`、`\t`、`\r` 开头的单元格自动前缀 `'`，Excel/Numbers 打开不再可能执行注入公式；UTF-8 BOM 保留。

### 其他

- 抽出共享存储模块 `storage.rs`（原子写 + 损坏备份）与缓存模块 `cache.rs`；新增 28 个单元测试，覆盖原子写权限与临时文件清理、损坏备份、LRU 淘汰顺序、`endpoint()` 归一化、历史去重/截断/持久化、CSV 引用与公式注入。

## v0.5.0

### 修复

- **框选页 CSP 合规**：`selector.html` 的内联脚本全部移到外部 `selector.js`，`script-src 'self'` 下不再有任何内联脚本；框选只认鼠标左键，右键/中键不再误触发；Esc 取消与窗口失焦时拖拽状态干净复位。
- **快捷键注册原子化**：注册前先校验全部三条快捷键（格式错误、重复设置都会用明确的中文提示报错），任一注册失败时摘掉已注册的并回滚到上一套可用快捷键；校验或注册失败的配置不再写入磁盘。
- **SSE 流式解析**：中转站返回 `"error": null` 不再误报为接口错误；服务端省略末尾换行时，EOF 残余缓冲也会照常解析，不再丢最后一个增量；错误字段为对象或字符串时都能带出具体信息。
- **收起窗口即取消翻译**：`hide_window`（Esc 关闭）会递增 generation，后台流式请求立刻停止，不再白烧 token。
- **温度设置**：非法/空输入回退到默认 0.2（原来会静默变成 0），显式填 0 仍然生效，超出 0–2 范围会被收敛。

### 其他

- 新增 13 个单元测试（SSE 解析状态机、快捷键校验去重），现有 7 个测试全部保留。

## v0.4.1

基线版本：截图 OCR 翻译、剪贴板翻译、字幕镜、遇见本与回响复习、遇见周报、历史记录、自动启动与 Keychain 存储。
