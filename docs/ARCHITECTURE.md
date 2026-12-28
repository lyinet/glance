# Glance 架构说明（v0.9.3）

macOS 菜单栏「框选即翻译」工具：Tauri 2 + 纯 Rust 后端 + 零构建原生前端。
单进程应用：主线程跑 Tauri 事件循环与 WebKit，Tauri 内嵌 tokio 运行时承载
异步命令与字幕镜轮询任务，OCR 走 `spawn_blocking` 不占运行时线程。

## 模块地图（`src-tauri/src/`）

| 模块 | 职责 |
|---|---|
| `main.rs` | 入口。托盘菜单、全局快捷键注册/回滚（`plan_hotkeys`/`bind_hotkey`）、窗口显示/定位、所有 `#[tauri::command]`、翻译流水线编排（generation 抢占号）、`AppState` 定义 |
| `hotkeys.rs` | `plan` 按解析后的组合检查三个动作，`Plan::checked` 拒绝带冲突的保存，`apply` 增量注册并在失败时逆序恢复。 |
| `config.rs` | `Config` schema 与加载/保存（`save` 原子写 + 权限 600）、多方案 `ProviderProfile` 管理（bootstrap/switch/remove，顶层字段始终镜像激活方案）、接口地址校验（`validate_endpoint_url`：拒控制字符/内嵌凭证/非 HTTP(S)，http:// 仅限本机端点）、OCR/目标语言白名单、内置 `keychain` 模块（`SERVICE = "app.glance.translator"`，账户 `api_key` 与 `profile:<id>`；`#[cfg(test)]` 下全部桩化绝不碰真钥匙串） |
| `storage.rs` | 通用落盘原语：`atomic_write`（临时文件 + rename，崩溃不留半截）、`stray_tmps` 启动清理、`detect_schema_version`、各文件 `parse_*` 的多形态识别、`backup_before_migration`（`.v0.pre-migrate.bak` 逐字节留档）、未来版本快照（`.future-v<n>.bak`）后尽力读、损坏文件 `.corrupt.<ts>` 改名留档 |
| `translation_request.rs` | 主窗和字幕用 `Mode::cache_tag` 计算同一版请求标签，包含实际温度、原文与上下文。更改内置提示词时更新版本。沿用本机历史的可选 `cache_tag`，工具链改变哈希实现后允许未命中。 |
| `updates.rs` | 限制 GitHub 响应大小，解析正式发布标签，用 SemVer 比较本机与发布版本，向界面返回版本号和枚举状态。 |
| `dictionary.rs` | `Pack::load` 校验本地 TSV 并建立只读索引。词包用位图记录实际包含的目标语言，缺少该语言时直接返回未命中，仍由 `resolve` 判断能否回退。建索引和查询共用归一化逻辑，逐字节处理 ASCII 前缀，再按字符处理其余部分，跨边界合并空白。键首字节是目标语言，归一化后至多 21 字节的词条随键存储，较长时单独分配。查询按输入长度选择栈缓冲，按字节查表，再用两个 `u32` 偏移量从连续缓冲中借用原词与释义。 |
| `cache.rs` | 翻译结果 LRU，容量 512。用按标签低位分桶的紧凑索引定位双向环内的槽位，仍复核完整标签和原文。每个槽位只保存一份原文，重复访问最新项直接返回译文副本，满时复用最旧槽位。主窗和字幕在发送事件前释放缓存锁。 |
| `capture.rs` | `/usr/sbin/screencapture -i -x -o` 框选与 `-l` 窗口模式；`TempFileGuard`（PID+原子计数命名，Drop 必删）；`CaptureOutcome` 四分类（Captured/Cancelled/PermissionDenied/Failed）；剪贴板文本/PNG |
| `ocr.rs`、`ocr/language.rs`、`ocr/apple.rs` | 截图和字幕镜共用 Vision Accurate。自动模式缓存支持语言交集，按 revision 和 selector 启用自动检测，显式语言优先。仅自动截图取合行后前 512 个字符，明显假名或谚文直接判断，其余使用本机 Natural Language 候选（阈值 0.70）。可选 `detectedLanguage` 仅用于原文提示，不写历史、不改变翻译目标。纯 ASCII 前缀须至少 4 个字母才查询模型，混排按 Unicode 字符计算比例。字幕镜的 `FrameLanguages` 按原始语言列表及顺序刷新，单项直接引用，多项共享只读快照。切换后丢弃旧帧缓存及去重上下文，OCR 返回时再核对原始列表。 |
| `textproc.rs` | 截图 `merge_recognized` 和字幕 `merge_subtitle` 接收 Vision 行，单行复用原字符串。多行按原顺序拼接，等高或两行时直接求行高，其余选取上中位数。续行先读末字节判断 ASCII 连字符，命中后再判断下一行是否以 Unicode 小写字母开头。短行判定复用紧邻上一行的修剪结果，空行仍参与位置判断。行尾标点和行首项目符号各取一个字符判断，只有 ASCII 数字开头才检查编号（最多三位加一个分隔符）。截图分段用双换行，字幕用单换行。字幕行内按字节定位不重叠的换行对，只有一对时原地删除第二个换行，多对时一次分配并按片段复制。保留连字符修复、中日文衔接、词典判定、字幕归一化与编辑距离、脚本及目标语言检测。 |
| `translate.rs` | `stream()` 主流程：共享 `reqwest::Client` 连接池（`OnceLock`，构建失败返回 `Option`）、`SseParser::feed` 用 `memchr` 定位换行，跨块拼接后校验 UTF-8。仅含译文的紧凑帧由 `content_only` 核对固定外层并将内部完整解析为一个 JSON 字符串。其他单候选帧由 `SseFrame` 直接解析常见元数据，`SseText` 借用未转义文本。多候选、重复字段和接口错误等回退到 `Value`，整行校验后才回调。支持 `tokio::select!` 取消竞速、429/5xx 重试 + `Retry-After`、整体 600s/空闲 120s 超时、非流式回退、`probe_connection` 测连、HTTP/传输错误中文分类 |
| `selection.rs`、`lens/displays.rs` | 字幕选区几何与显示器适配。AppKit 屏幕和光标以主屏顶部为基准转成全局逻辑点。Tab 更新序号，提交时复查屏幕与实际窗口，确认后复用 `-R` 参数。 |
| `ui/selector.js`、`ui/lib/selection.js` | `GlanceSelection.begin` 在按下时固定视口、屏幕和起点。每帧处理同一拖选的最后一次移动，按取整后的矩形更新样式。尺寸变化或切换语言时更新标签。松手立即用原始端点复核最小尺寸。切屏、取消或视口变化使旧拖选失效。 |
| `lens.rs` | 字幕镜会话状态机：selector 遮罩（多屏轮换 `selector_next_monitor`、重框 `lens_reselect`）→ 周期截屏（可降频）→ `spawn_blocking` OCR → 编辑距离去重 → 上下文翻译 → 浮条 `lens.html`；遇见本扫描与点词查 |
| `lexicon.rs` | 词条 `Entry`（sightings 上限、tags、starred/archived）、词形还原变体表、短语倒排索引 `phrase_index`、SM-2 四档评分（Again/Hard/Good/Easy → ease/interval/due）、`daily_counts` streak、`push_sighting`、CSV/TSV(含挖空)/BackupBundle 导入导出、周报统计 |
| `history.rs` | `VecDeque<Record>`：稳定 `id`（载入补发，`saturating_add` 防溢出）、`pinned` 永不淘汰、容量截断最旧未固定、`schema_version=1` 信封 |
| `platform.rs` | macOS 专属：`CGPreflightScreenCaptureAccess` 只读预检（绝不主动弹授权）、`work_area` 安全区窗口定位 `place_near_cursor`、NSPasteboard 读写、前台 App 名；非 macOS 桩 |
| `logging.rs` | 自带 `log::Log` 实现 `FileLogger`（glance.log 轮转 + 0600）、密钥注册表 `SECRETS` + `redact_secrets`（逐字替换 + Authorization/Bearer/kv/sk- 模式脱敏）、`Diag` 诊断聚合 |
| `e2e_tests.rs` | `#[cfg(test)]` 零依赖 mock OpenAI HTTP/1.1 服务器（`TcpListener`）+ 全链路 E2E/压力测试 |
| `panic_audit.rs` | `#[cfg(test)]` 静态审计：非测试代码禁止裸 `.unwrap()`/`.expect()` |

## 数据与 schema（`~/Library/Application Support/Glance/`）

| 文件 | 内容 | schema_version |
|---|---|---|
| `config.json` | `Config`：profiles[]、active_profile_id、OCR/目标语言、快捷键、lens 偏好、history_limit、translation_style、custom_prompt；**无 api_key 明文**（迁移入钥匙串） | 1 |
| `lexicon.json` | `LexiconData`：entries[]（word/gloss/ease/interval_days/due/sightings/tags/starred/archived/daily_goal/daily_counts/best_streak） | 1 |
| `history.json` | `HistoryEnvelope`：items[]（id/source/result/mode/app/ts/pinned） | 1 |
| `glance.log*` | 轮转日志，0600；崩溃/错误均有脱敏记录 | — |

迁移语义：版本低于 1 → 逐字节留档后无损重写 v1；高于 1 → warn + 快照后尽力读，
**未来文件绝不主动回写**；损坏 → `.corrupt.*` 留档后从空开始。`BackupBundle`
同样带 `schema_version`，v0 备份照常导入。

## 并发与锁模型

- `AppState` 全部共享状态走 `parking_lot::Mutex`（无锁中毒）：`config`、`cache`、
  `lexicon`、`history`、lens 子状态（selector/region_arg/region_monitor/app_name 等）。
  锁粒度细：单字段一锁，临界区只做内存操作与短拷贝，**持锁期间绝不 await**。
- 抢占代：`generation: AtomicU64`——新翻译/新字幕请求 +1，旧 SSE 流的
  `canceled()` 闭包比对代际号即停，免显式取消句柄。
- 主窗口 `window_policy.rs` 用一个 `AtomicU8` 保存自动隐藏、会话置顶、正在截图三个位。
  启动从配置初始化，保存或导入成功后在配置锁内更新自动隐藏位。失焦时只读一次，
  仅在开启自动隐藏、未置顶、未截图时再检查窗口是否仍可见且失焦。macOS 原生文件面板附着时跳过隐藏。
  `set_pinned` 在主线程切换主窗口的普通层级与状态窗口层级，成功后才更新置顶位。
  字幕镜和框选层独立。截图进入时用一次原子操作判重并判断是否收起主窗口。
- 主窗口加载时，`window_startup_status` 一次返回会话置顶位和快捷键注册错误，不读取配置或词表。
  缺失的字段分别通过 `is_pinned` 和 `hotkey_status` 补读。设置保存后忽略迟到的快捷键错误，仍同步置顶位。
  图钉只在原生确认后更改 `aria-pressed`，图标样式直接使用该属性。置顶状态不写入设置。
  `scripts/bench-window.sh --pin` 在已加载的模拟主窗口内，对照 `e8bf28028d4b` 重放启动状态读取、点击和 ⌘P。
  计时不含脚本加载、配置和词表读取、真实 IPC、原生层级切换与绘制。
- 主窗口启动或重新获焦时，权限单独检查，`window_focus_snapshot` 在同一把遇见本锁下读取词表版本与待复习数。
  `Lexicon` 在新增、删除和重建索引时推进内存版本。首次请求没有版本，返回全部词；同版本省略 `words`，空数组表示清空。
  待复习数只在上次统计时刻到下一张卡到期前有效。时钟回拨、词条写入、导入或评分成功后重算。统计与版本均不落盘。
  `refreshWindow` 丢弃过期响应，本地收词或删除与读取交错时重读，更新的复习事件优先。字幕镜仍使用 `lexicon_words`。
  `scripts/bench-window.sh --focus` 对照本地提交 `77318511b913`。Rust 共用合成词表，计时含 JSON 编码；
  JS 用同一模拟 DOM 和预构造响应，核对调用次数、高亮、节点身份、滚动位置及角标。两段都不计原生切窗、权限、IPC 与绘制。
- 共享 `reqwest::Client`：`OnceLock` 单例连接池（每主机空闲池 4、TCP keepalive 60s），
  构建失败返回 `None` 由调用侧转中文网络错误——生产路径不 panic。
- 阻塞系统调用（Vision OCR、screencapture）走 `tauri::async_runtime::spawn_blocking`；
  字幕镜轮询是常驻 tokio 任务（`tokio::time::sleep` 间隔 + 静默自适应降频）。
- 无 panic 红线：release `panic = "abort"`。生产代码禁止裸
  `.unwrap()`/`.expect()`（crate 根 `#![cfg_attr(not(test), warn(clippy::unwrap_used, clippy::expect_used))]`
  + `panic_audit` 文本审计 + `verify.sh` `-D warnings`）；唯一例外是
  `main()` 的 Tauri Builder `.expect`（入口失败只能退出）。
  用户文本一切按 `chars()`/char-boundary 处理，不写字节切片。

## 全局快捷键

- `ui/lib/helpers.js` 按 macOS 区分 ⌘ 与 ⌃，统一修饰键顺序、别名及物理键码。空值停用。普通字母等须搭配 ⌘、⌃ 或 ⌥。三项之间的重复和窗口保留键在输入时标出，保存时用插件的 `Shortcut` 再验证。其他程序占用只在系统拒绝注册时可知。
- `ui/main.js` 的录制只改表单。原生回调在录制期间将已注册的组合送到主窗口，携带本次录制编号。迟到的事件或取消不会改动下一行。失焦、隐藏或离开设置时结束录制。
- `startup_hotkeys` 单独尝试每个有效且无歧义的绑定。主窗口通过启动状态获取失败类型及槽位，菜单栏和主窗口仅提示已生效的组合。快捷键留在本机，不随设置文件迁移。
- `register_hotkeys` 在 `active_hotkeys` 锁内串行操作。先申请全新组合，再释放已变更的旧键、重绑交换的动作，最后在配置锁内写盘。注册、释放或写盘失败均逆序撤销已完成的操作。撤销也失败时保留已知的实际绑定并提示重试。快捷键回调只读录制编号，避免重入注册锁。
- `scripts/bench-hotkeys.sh` 使用模拟注册表对照旧版全量重绑和当前增量更新，另测真实前端校验。每批操作结束后校验返回值、绑定、调用次数或错误位置。真实全局键响应需在 macOS 上验证。
- `ui/lib/helpers.js` 的 `normalizeHotkey` 与 `recordedHotkey` 共用修饰键位掩码、16 个规范前缀和物理键表。`inspectHotkeys` 每栏只保留上次解析出的规范键值，别名或非空非法输入会重算。每次重查保留键和跨栏冲突，三条固定冲突提示随语言失效。
- `ui/main.js` 的 `checkHotkeys` 只改有变化的文案与 ARIA 属性。保存复用同一次校验的规范键值，异步注册错误仍比对提交时的原始输入。`./scripts/bench-hotkeys.sh --compare [REV]` 用相同语言表交替测量两版前端函数，覆盖固定输入、单栏编辑、三栏全改、保存准备和录制转换。
- 主窗 `renderHotkeys` 先按系统注册失败状态隐藏不可用的键，再逐栏比较上次显示值。成功重试即便配置未改也会恢复提示。五处提示保留各自的 `<kbd>`，`updateHotkeyHint` 只改动有变化的字形，按行追加缺少的节点。拆下的空键帽最多保留 25 个（五行，每行四个修饰键加一个主键）。换语言重新同步字幕镜标题和朗读按钮，设置草稿不参与显示。
- `./scripts/bench-hotkeys.sh --hints [REV]` 让两版主窗与辅助函数共用当前 HTML、消息表和模拟 DOM。三语分别统计初次加载配置的键帽数，再交替测五组 `renderHotkeys`，每批调用奇数次，使切换场景跨批继续变更。计时外比较每种状态与每批末尾的五行字形、显示状态、菜单提示、标题和朗读 ARIA 快捷键。新建键帽数量在预热后的独立循环统计，计时不含计数器、原生注册或 WebKit 绘制。

## 安全边界

- **CSP**：`default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'`。
- **零 innerHTML**：前端全部 DOM API 构造（`ui/main.js` 的 `elem()`），
  `tests/frontend.test.js` 有静态门禁。
- **钥匙串**：所有 Key 经 `security-framework` 存取；测试侧桩化。
- **重定向隔离**：`safe_redirect_policy` 拦截一切跨源跳转，带
  `Authorization` 的请求不可能被拐到第三方主机（E2E 实测覆盖）。
- **日志脱敏**：注册的明文密钥逐字替换 + `authorization:`/`Bearer`/kv/`sk-` 模式；
  错误提示文本先过 `redact_secrets` 再出。
- **截图隔离**：自身窗口 `macos-private-api` 设为不被捕获；临时截图文件
  Drop 即删。
- **配置/数据文件**：0600；备份导入校验（词条/句长/标签数上限、防 TSV/CSV 公式注入）。

## 前端（`ui/`，零构建）

`index.html` + `main.js`（主窗口全部视图：结果/遇见本/回响/历史/设置/周报），
`lens.html/js/css`（字幕浮条）、`selector.html/js`（框选遮罩）、
`lib/helpers.js`（纯函数，Node 单测直测）。无打包器、无依赖：
`tauri.conf.json` 的 `frontendDist: ../ui` 直接进包，改完即用。

三个窗口共享 `lib/messages.js`，按英文、简中、繁中排列。`lib/i18n.js` 的 `apply` 选择语言列并刷新正文和属性。
`msg` 在没有参数时直接返回模板。首次插值时按模板原文拆分，缓存词表中带参数模板的文字片段和参数名。每次按出现顺序读取参数对象的自有属性，缺少参数时保留占位符。用户文本、渲染结果和未知键不进入缓存。
动态按钮切换动作时须同步更新绑定或在语言切换后重绘。设置导入切换语言时清理临时提示并重绘仍有效的快捷键警告。连接测试返回的是请求发起时的语言，只有消息修订号仍匹配时才能更新状态栏。
`tests/i18n.test.js` 核对 HTML 文字、属性、英文初始值、设置搜索索引、消息参数和三页切换后的实际绑定。间接键在 `indirect` 中单列，有直接引用时从清单移除。固定写法限于语言自称、服务品牌、按键和字号符号。
`scripts/bench-i18n.sh --compare` 对照 `3217ed43aa9a`，无参数对照 `5da9674e106f`。两版共用当前词表，各自使用独立模拟页面。数字和含占位符的文本交替传入，计时后逐项校验结果。三页切换只测 `apply`，不含业务回调、IPC 或原生绘制。

主窗口在样式表之前加载 `lib/theme.js`，同步读取本机 `localStorage` 中的 `glance-theme`。
缺失、非法值和读取失败均跟随系统。保存的是 `system`、`light` 或 `dark`，根元素的 `data-theme` 只表示实际明暗。
固定主题启动时不创建媒体查询。进入跟随模式时复用查询、绑定监听并读取最新明暗，退出时解除监听。
后续系统变化直接使用事件的 `matches`，不写偏好。脚本独占根属性并记住实际明暗，颜色变化才写入。
控件初始化时用已规范化的偏好定位一个单选框。若它尚未选中，只设一次 `checked`，由浏览器取消同组旧选择。
本机存储可用时复用其引用，访问失败后下次手动选择会重新获取。写入失败仍保留本次选择。
警告默认隐藏。首次保存失败时才查找并缓存两条提示，之后仅在成功与失败之间切换时更新可见性。
原文与控件的文字、底色和边框同步切换，避免为每个词创建颜色过渡。按压缩放、显隐与进度动画独立保留。
主题不依赖配置 IPC，不参与表单保存、取消或跨设备传输。周报画布和视频浮层保持各自配色。
`scripts/bench-theme.sh` 串行测量真实处理函数与模拟 DOM、内存存储。加 `--compare` 交替比较基线与工作区，
每批计时后检查偏好、根属性、系统读取和监听。固定模式取消监听后仍计入模拟系统事件的分发成本。
`--controls` 把模拟单选组重置为 HTML 默认值，回放真实的 `DOMContentLoaded` 回调，另测手动浅深切换。
每批 128 次，交替预热 80 对、计时 101 对。逐批核对查询、单选框写入、警告读取和偏好写入。计时不含脚本加载或首屏配色。
`--compare --html FILE` 生成独立 CSS 对照页，两个 320 px 宽的页面各含 480 个词（120 个高亮）、输入框和按钮。
计时从写入根属性到读取末词计算颜色。计时外统计并结束过渡，核对两版最终颜色。两项基准均不含实际绘制。

主窗口的原文保留可选中文本。`renderWords` 给单词提供按钮语义和一个轮换的 Tab 停靠点，
`wordKey` 用相邻元素跳过标点，返回整句按词序号或命中按钮序号恢复焦点。
译文流式更新期间设置 `aria-busy`，完成或出错后解除。输入法组字与编辑控件优先处理按键。

主窗口内存未命中时，`History::cached` 通过按标签低位分桶的紧凑索引找到候选链，按原队列顺序复核完整标签、原文、模式和非空译文。无标签记录不参与重用。索引在加载和修改记录后重建，批量修改仅在写盘成功后更新。历史命中时持历史锁提升到内存，避免清空后旧值回流。字幕只查内存。

历史页的 `history_list` 返回进程内修订号、上限与固定项优先的列表，ID 用十进制字符串传递，避免 JavaScript 丢失大整数精度。磁盘和备份仍用原格式，界面不接收缓存标签。
历史页通过 `setHistorySnapshot` 为每份快照创建独立的 `createHistorySearch` 查询函数、固定项计数和行节点表。`filterHistory` 供单次查询使用。原文、译文、来源应用按原始位置分别缓存小写文本，按需转换。查询先去除首尾空白再转小写。仅当新查询包含上次查询，且筛选相同或之前为全部时，才在上次命中的位置中继续查找。退格、放宽筛选和不相干的查询会回到整份快照。句译包括字幕。结果保留原始对象及顺序。

`renderHistory` 按记录对象复用行按钮，刷新相对时间、索引、展开和选中状态及 Tab 顺序。已隐藏的行保留在当前快照的节点表中，最多每条记录一行。重载、批量回包及离开历史页时丢弃旧查询状态与节点表。搜索不触发 IPC。单次输入仍需把可见行重新放入列表。

`scripts/bench-history.sh --compare` 与本地 `753dae871229` 交替执行。纯筛选预热 20 对、计时 101 对，首次查询包含搜索状态创建，细化查询只计 `word-5` 到 `word-50` 的第二次查询。模拟 DOM 预热 5 对、计时 31 对，每次合计五个输入事件。计时外检查命中对象、顺序或按钮身份、焦点和读取次数。

单条编辑、批量操作、清空未固定记录与 CSV 导出都传修订号及按显示顺序排列的 ID。清空取整个快照中的未固定项。空导出只有表头。修改搜索条件或离开历史页会清除选择和确认状态。
`History::selected` 在历史锁内检查修订号和正整数 ID 的规范十进制写法，再按显示顺序核对每个 ID 在请求中的位置。重复、缺失或乱序均拒绝处理。过期时界面重新读取，不自动重试。
`History::batch` 按队列逻辑下标记录每行的目标固定状态或移除标记。取消固定触发容量回收时先在界面确认，后端从最旧的未固定项开始检查，若会淘汰未选项则拒绝整批操作。没有变化时不写盘。有变化时，`BatchItems` 借用原记录的文本，按同一 v1 格式以 0600 权限原子写入一次，成功后才用 `retain_mut` 原地更新队列并递增修订号。仅固定状态变化时队列下标不变。实际移除记录才重建标签索引并清除翻译内存缓存。
`scripts/bench-history-batch.sh` 复用合成翻译配置运行历史、存储、缓存及请求测试，默认对比旧版逐条写盘。`--compare` 与本地 `20baad62b1a5` 执行相同批量调用，比较文件字节和返回结果，校验原子写入次数。计时包含生成快照，逐样本扣除原子写入的耗时另列。准备数据、重载、序列化返回结果及比对均在计时外完成。

遇见本与历史共用页签面板。每条记录的首个子元素是原生按钮，常规模式展开记录，多选模式切换选中状态，操作按钮和编辑器与它分开。
`navigateLibrary` 沿相邻条目移动，词表越过页边界才重新分页。`resetEntries` 在重绘前记下焦点，
按词或历史 ID 跟随重排，删除后选邻项，空列表返回搜索框。回响揭晓后聚焦答案，评分后聚焦下一题或总结。
`setHistPicking` 只在历史快照和筛选结果不变时复用列表。`setHistoryRowMode` 在同一个按钮上切换
`aria-expanded` 和 `aria-pressed`，进入多选时收起记录、移走单条操作并聚焦当前行。退出时恢复操作和
当前行的 Tab 顺序，焦点回到多选按钮，无匹配时回到搜索框。多选期间搜索产生的新行在退出时才创建单条操作。
选中数不变时不重复写入状态区。确认期间改选会撤销待处理操作，焦点保留在记录上。搜索、筛选或快照变化仍重建列表。
历史多选用 `histDefaultSelected` 表示批量选择后的默认状态，`histToggled` 只保存与默认值不同的记录。
全选后取消 k 条再补选时，`setAllHistSelected` 只遍历这 k 条并更新 `aria-pressed` 和固定数。
反转默认值时跳过已经符合目标的记录。更换结果集会重置两者，提交时仍按 `histRows` 的显示顺序取 ID。
在记录或全选按钮上按 ⌘A 或 Ctrl+A 只全选当前结果，不移动焦点。输入法、文字选择和自定义全局快捷键优先。
`syncHistoryKeys` 仅提示可用组合。确认、忙碌或全选后，按钮不声明全选快捷键。

`scripts/bench-navigation.sh` 交替运行基线与工作区的真实按键处理函数。模拟列表仅匹配直接子项，
每批计时外检查焦点终点和整表查询次数，不推算 WebView、VoiceOver 或整机延迟。
加 `--compare` 对照 `289f712a6752`，分别测量进入多选和取消的单次耗时。两版共用当前标记、文案和模拟 DOM，
每组预热 8 对、计时 41 对。两次计时之间选中首行，计时外检查焦点、按钮身份、ARIA 属性、计数和操作数量。
加 `--select-all` 对照 `83ff9b273cd0`，两版都在按钮上按 Enter。40 和 400 条各预热 80 对、计时 201 对，
全选后在计时外用空格取消中间一条，再分别计时补选和取消全选。预热前单独统计属性写入，随后还原方法。

主窗口的 `syncSetup` 根据已保存的服务配置和本机端点判断是否需要设置，连接可用性由“测试连接”验证。
`renderEmpty` 在配置就绪后即可显示剪贴板入口，屏幕权限仍在检查时不显示截图快捷键。
引导和常规空态共用已生效的快捷键，已显示的结果优先。返回主窗口时，若原权限按钮已隐藏，焦点转到服务设置或截图按钮。
`refreshPermission` 只调用 `check_screen_permission`。检查中、未授权、已授权、读取失败分别显示，
只接受最近一次检查。三处状态标签由 `renderPermission` 直接翻译，切换语言时避免短暂写入“检查中”。
状态不变时跳过标签重绘。引导和设置横幅按组显隐，诊断区始终保留复查按钮。未授权和读取失败共用操作区。
手动复查和打开系统设置、定位应用互斥，
权限变更后丢弃旧操作反馈。引导中只有打开系统设置会调用 `open_screen_permission_settings` 请求登记。
原生截图入口保留自己的预检和请求流程，剪贴板走独立的 `start_clipboard`。

`scripts/bench-onboarding.sh` 串行载入基线和工作区各自的主窗口 HTML 与 JS，共用词表、工具函数及模拟环境。
新窗口在配置就绪后单独计时第一次未授权的 `renderPermission`。后续计时 `refreshPermission`，含模拟异步查询。
两侧按 ID 索引节点，计时外核对三处标签、引导、操作入口、查询次数和状态文字写入次数。没有真实设置、权限请求或绘制。
`--compare` 对照 `65ed98a31f84`，增加未授权与检查失败交替的样本。对两类交替复查，另行统计 13 个节点的
`hidden` 写入和三个标签的 `classList` 调用，不将这些计数作为浏览器重排或绘制次数。

主窗口用 `errorInfo` 将已知原生错误和 HTTP 标题映射为三语提示及可用操作。外部服务的回复不参与权限判断。
`activeRequest` 仅保留当前请求的原文、模式、查词上下文和编号。手动重试沿用 `retranslate` 命令，
原文未改时复用词节点和模式标签，保留原文滚动位置；改写后走完整重置并舍弃旧语境。新截图和剪贴板可在发出 `source` 前失败，此时清空旧原文和返回目标。
`showError` 丢弃待显示的尾段。首字前失败无需再清空译文，流中断只移除已显示的片段和流式样式，已完成或恢复的卡片还须重置朗读、复制和讲解。原文未改的重试可以直接复用这一空结果状态。
等待新编号时丢弃旧编号的尾帧，命令返回前先到的 `retranslating` 可直接绑定编号。返回整句时恢复原错误和重试入口。
`scripts/bench-retry.sh` 用同一 HTML 和词表加载两版主窗口与错误处理逻辑。分别计时错误事件处理和发起重试的同步操作，
计时外校验提示、请求次数与参数、词节点复用和最终结果。模拟调用不含原生通信、网络、绘制和人工等待。
`--compare` 以 `0dd29c801448` 为基线，两版均点击重试。每对样本各依次经历离线、503 和流中断后成功，分别记录三次提示，合并统计三次点击。默认模式保留「编辑 → 重新翻译」对照。

主窗口的 `renderWords` 沿用 `WORD_RE`，一次扫描生成间隔文本、词按钮、UTF-16 偏移和分组索引。
批量插入后只在 `sourceWords` 保留分组索引和键盘停靠点，释放本次插入用的数组。
如果返回目标已有词按钮，`setSource` 会把整句留在隐藏的 `#source-view` 内，查词与后续查词共用 `#lookup-view`。
讲解沿用整句，改写讲解中的原文时才切到第二个容器。两处共用相同的语言标记，只有当前容器接受选词和键盘操作。
词表变化时 `refreshHighlights` 更新当前卡片，只标记隐藏整句。返回时按需核对高亮，直接聚焦原按钮。
返回、新输入或打开历史都会清空查词容器，最多保留一个返回目标。
长截图先显示纯文本，选区释放后再分词。未修改就退出编辑保留原任务，新输入和历史记录不复用旧索引。
`flush` 将相邻帧的译文追加到同一文本节点，合并上限为 4096 个 UTF-16 码元，单个更大的增量原样插入。
`snapshot` 记录待显示的尾段和两层滚动位置，`restoreResult` 在内容装回后恢复位置。
流式更新不读取布局或写入滚动位置。`scripts/bench-result.sh` 默认测模拟 DOM，可用 `--html` 生成离线布局对照页。
加 `--compare` 分别计时首建和四种返回操作，查词、词表变化和校验在计时外。
加 `--lookup` 另测进入查词、普通往返和移出原文的词节点数。先按样本相加进入与普通返回的同步耗时，再取分位数。
词表变更后的返回单独计时。所有模式均不测实际绘制、查词等待和 IPC。

### 原文与译文朗读

- `UiEvent::Done` 携带本次请求已解析的 `targetLang`。内存、历史和离线词典命中时，在发送期间借用完整译文，序列化为 `localText`，省去单独的 `Delta` 和一次译文复制。主窗口直接写入纯文本。服务端流式完成事件省略该字段，主窗口先合并待显示的尾帧。两条路径都由 `setResultActions` 保存完成文本及语言。清空、出错或重新请求时停止旧译文并撤销播放入口。手动打开的历史记录按文字推测发音，不改变历史格式。
- 本地命中不重写翻译历史。仅记录服务结果或自动收词时读取来源应用名，自动复制仍独立执行。断网错误保留原文和重试入口，丢弃已显示及待显示的片段。错误到达时若已在主界面，跳过重复的视图切换。
- `./scripts/bench-translation.sh --offline` 交替运行 `5beb823d2ec8` 与工作区主窗口。模拟内存、4 KiB 历史、词典命中和无译文、已有片段两种连接失败。输入事件和中断前的片段在计时前送达，计时后刷新队列并核对三语状态、原文、译文、复制、朗读和重试入口。预热 21 对，计时 101 对，每个样本为三个界面语言的事件处理均值。耗时不含原生查询、序列化、IPC、网络或真实绘制。
- `snapshot` 记录取词时整句是否仍在接收内容。`restoreResult` 恢复完整译文及其目标语言。未完成的快照可复制，不能朗读。已有全局快捷键优先于本地 ⌘⇧S。
- `lib/speech.js` 的两个朗读入口共用队列。每个任务按自己的位置读取已缓存的分段，播到未缓存处才继续切分。连续假名、汉字和韩文音节可按 220 个 UTF-16 码元切分。普通引号两侧均为简单字符时跳过字素查询，复杂边界仍交给 `Intl.Segmenter`，不支持时保护代理对。
- 缓存最多 8 篇，每篇上限 8,192 个码元。缓存只保存分段、文字体系和是否不含字母，重播最近一篇时无需调整淘汰顺序。按任务确定目标发音，逐段新建发音对象。任务与发音对象均匹配才接受结束或失败事件。下一段仍在微任务中提交。播放状态只更新相应按钮，语言和快捷键变化时同步两枚按钮。隐藏时清空队列缓存及最近使用的引用。
- `./scripts/bench-tts.sh [REV]` 离线测队列和模拟译文按钮。传入可信且兼容的本地提交时，对照该提交和工作区的 `ui/lib/speech.js`、`ui/main.js`，共用当前 HTML、辅助函数、消息表和模拟 DOM。两版各预热 10 对、计时 101 对，每对交换首读与重播顺序，每两对交换版本顺序。计时不含清缓存、断言、真实发声或绘制。

### 回响复习与第二轮练习

- `echo_round` 持一次词库锁，`review_round` 用同一秒计算 `due_entries_at(30, t)` 与 `progress_at(t)`。保留到期时间及同秒遍历顺序。仅复制题面、答案、例句和展示字段，四档间隔由 Rust 的 `preview_intervals` 生成。揭晓和切换例句都在主窗完成。今日进度只读按日计数，完整掌握分布留给 `echo_stats`。
- `echo_review_grade` 通过 `grade_due` 拒绝已移除、已归档、已掌握或尚未到期的词。每次仍按原格式原子写入整个词库。失败时丢弃本次缓存，回滚当前词、按日计数和最长连续天数，保留待写入的遇见记录。目标写入同样可回滚。成功后释放锁，用返回统计的到期数更新角标。
- `save_review` 首次评分时按词库遍历顺序缓存由 `Entry` 编码的 JSON，不直接复用磁盘输入。后续评分只重新编码当前词条，修改目标可复用全部词条，统计字段始终取当前值。超过 32,768 个词条或键与 JSON 合计超过 16 MiB 时改用普通全量编码。编辑、遇见、导入等通过 `mark_dirty` 或 `rebuild_index` 使缓存及超限判断失效。
- `ui/main.js` 用轮次编号隔离迟到回包，评分和改目标互斥。只在保存成功后推进，拒绝将四档评分降为二值重试。第一轮选 Again 的卡片依序保存在内存中，第二轮只揭晓和前进，无评分或统计写入。离开或重载即释放本轮队列。
- `scripts/bench-review.sh` 在项目临时目录对照本地基线与工作区。计时用相同时钟、无同秒歧义的合成到期顺序，测试使用实际时钟。打开及整批揭晓分别预热 5 对、计时 51 对，评分写盘预热 3 对、计时 21 对。返回字段与间隔在计时外逐项核对，写盘后按词排序比对完整 JSON 内容。结果只覆盖 Rust 端。
- `scripts/bench-review.sh --grade [REV]` 分别计时从评分开始到写盘前、真实 `atomic_write`、评分到统计响应编码结束。首次评分在计时外重新加载，预热 1 对、计时 9 对；连续评分预热 3 对、计时 21 对。整批汇总含预热的 3 对，以计入首次建缓存的成本，不含加载和校验。

### 遇见本独立导入导出

- `wordbook.rs` 是 `lexicon` 的子模块。专用 JSON 顶层仅有 `format: "glance-wordbook"`、`version: 1` 和 `entries`，不含设置、历史或按天汇总的复习统计。CSV 接受 UTF-8 BOM、CRLF、引号转义及字段内换行。两列表头为 `word,meaning`，六列与现有导出顺序一致。CSV 用当前时间初始化复习计划。
- 前端按字节预检 20 MiB 并严格解码 UTF-8。仅 `preview_wordbook` 接收原文，在锁外解析，限制 20,000 条。CSV 复用六个字段缓冲区。整批逐行校验，以规范化词条的引用去重，保留首条。即使是重复行，字段不合法也会拒绝整批。
- `AppState.pending_wordbook` 只保留一个有新增词的批次。解析前用 `Pending::begin` 分配编号并替换旧预览，`finish` 拒绝迟到的旧批次。前端只保留编号，取消、改选、切换页签、离开或收到过期回包时用 `discard_wordbook` 丢弃对应批次。确认和取消都只能取走一次，旧编号不影响新预览。批次锁和词表锁分开获取。
- `import_wordbook` 只接收编号。确认时持词表锁重新过滤已有词，返回实际新增与跳过数。CSV 此时统一设置时间，JSON 保留原复习进度。无新增时不写盘。否则 `save_with` 将当前词条、尚未刷盘的遇见记录、学习统计和新词一次原子写入，成功后更新内存与短语索引，释放锁再刷新复习角标。不会调用整包恢复。
- JSON、CSV、Anki TSV 按全词表导出，统一用 `atomic_write_unique` 在下载目录以 0600 权限另存，Finder 和界面均使用实际路径。原始例句及应用名可能涉及隐私。离线复核用 `./scripts/bench-wordbook.sh`。
- `./scripts/bench-wordbook.sh --compare` 在同一进程中交替运行基线与当前导入逻辑，共用词表和存储实现。前四组只测内存操作，最后一组计入原子写盘并在计时外回读验证。合计分位数按每次完整操作计算。未计入 IPC、锁竞争、用户停留、角标与绘制。

### 设置同步

- `previewSettings` 按 13 项白名单比较两个快照，OCR 按顺序逐项比较。差异键仅供预览和更新表单使用。确认前再次检查草稿，仍把完整快照交给 `import_settings` 检查冲突。只有保存成功才更新控件。即使 OCR 首项没变，也会保留新的完整顺序。界面语言变化时刷新本地化标签和两处方案列表。
- 字幕镜将已确认快照和待提交编辑分开。350 ms 内改回原值会跳过保存。若上一笔仍在写入，等回包后再比较。匹配的回包只更新已保存状态及缓存，有差异时采用后端外观并叠加后续编辑。外部导入清空旧编辑，已过期的回包不能覆盖新状态。缓存不可用时仍可通过后端同步。
- `./scripts/bench-settings.sh --compare` 在相同的模拟 DOM 中为静态 ID 建索引，交替测量基线和工作区的处理函数。单项确认只计确认按钮处理时间。计时外核对方案节点、草稿、语言、请求数、缓存写入和最终字号。无参数的 Rust 短测包含隔离文件的同步写盘。

### 设置搜索与重置

- `ui/lib/settings-search.js` 首次搜索时缓存 `data-setting` 列出的三语静态消息和可选的 `data-setting-aliases`。第一个键关联 `data-setting-heading`。NFKC 归一化后忽略大小写，按空白分词，要求同一区块匹配全部词。查询留在当前视图，不发 IPC，不索引表单值、方案名或诊断输出。
- `filterSettings` 只切换区块可见性。离开设置时清空搜索，隐藏同步区时使预览请求失效，校验失败时显示需要修改的控件。快捷键录制和输入法组字优先于搜索快捷键。
- `preview_settings_reset` 从持锁配置与 `Config::default()` 投影出相同的 13 项 `Preferences`。预览与确认各查一次草稿。确认复用 `import_settings` 和 `Preview::apply`，校验当前快照、跳过无变化写入、失败回滚，并同步语言、失焦策略和字幕镜。重置不依赖筛选结果，保留历史上限、启动项、HTTP 开关和所有非同步数据。
- `node --single-threaded scripts/bench-settings-search.js` 使用真实页面标记和模拟 DOM。索引重建是对照实现。每条查询在计时外检查全部命中及顺序。`./scripts/bench-settings.sh` 对每次导入、重置分别计时，写入隔离临时文件后回读比对。

### 手动检查更新

打开设置时从现有 `get_diagnostics` 读取应用版本。只有点击检查才会调用无参数的
`check_for_updates`。独立客户端查询 `https://api.github.com/repos/lyinet/glance/releases/latest`，
不使用翻译配置，不跟随重定向，超时 10 秒。按声明长度和分块累计长度双重限制响应体，最多 256 KiB。
仅接受 JSON 对象，拒绝草稿、预发布和无效标签。可选 v 或 V 前缀，比较时忽略构建元数据。
404 表示未找到公开正式版，403/429 提示请求受限，其余请求失败可手动重试。
检查期间拦截重复点击。保留会话内的最近结果，切换语言只重绘文案。
`open_releases` 仅在点击时用系统浏览器打开固定发布页，忽略响应中的所有链接，不下载或安装。

`AppState.update_cache` 用独立异步锁串行化检查。`ReleaseCache` 只在 `200` 完成版本校验后，
在内存保留一对 ETag 和版本结果，不保留响应体。仅接受单个、带引号、最多 256 字节的可见 ASCII
强或弱标签。无标签或 `Cache-Control: no-store` 不留存。每次手动检查仍发请求，有标签时附带
`If-None-Match`。仅在条件请求收到 `304` 时跳过正文；若回传 ETag，其不透明值必须相同。
无匹配缓存的 `304` 报错。收到其他状态先清空旧条目，网络、限流或校验失败都不以旧结果兜底。

`./scripts/bench-updates.sh` 串行验证真实解析模块并分别测量合成 `200` 分块接收、解析和比较，
以及预先填充缓存后的 `304` 复验。`--compare` 从本地 Git 读取 `e617bc062d75` 的解析模块，
逐批轮换原版、完整下载和复验的测量顺序，计时外核对每个版本结果和缓存标签。
另测三语轮换时按钮处理到结果提示的耗时，计时外检查状态和调用次数。
每组预热 21 批、计时 101 批，每批 16 次。模拟 IPC 和 DOM，不包含 HTTP 客户端、网络、绘制或启动浏览器。

## 测试与门禁

`./scripts/verify.sh`：版本同步（Cargo.toml ↔ tauri.conf.json ↔ Cargo.lock）→
`cargo check`（防 dev-deps 特性合并掩盖）→ `cargo clippy --all-targets -- -D warnings`
→ `cargo test`（含 panic_audit 与 e2e_tests 的真 TCP mock SSE 测试）→
`node --test tests/*.test.js`（helpers 纯函数 + CSP/DOM 静态检查）。
