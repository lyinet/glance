# Glance 瞥译

> 看懂此刻，记住遇见。

macOS 菜单栏常驻的「框选即翻译」工具：按下快捷键 → 框选屏幕任意区域（视频字幕、图片、网页、PDF、App 界面）→ 本地 Apple Vision OCR → 调用你自己的大模型（任何 OpenAI 兼容端点，含本机 Ollama）流式翻译。你查过的每个词自动收进遇见本，之后它在屏幕上再次出现时 Glance 会认出它——屏幕就是你的课本。

当前版本：**v0.99.0（Release Candidate）**

## 功能一览

**截图翻译**
- Rust + Tauri 2，系统 WebKit 渲染，无 Electron，安装包几 MB
- Apple Vision 本地 OCR：离线、走神经引擎，截图不上传；识别语言可选 auto / en-US / ja-JP / ko-KR / zh-Hans / zh-Hant / fr-FR / de-DE / es-ES
- 原生框选：调用系统 `screencapture`，与 ⌘⇧4 同样手感（空格切窗口模式，Esc 取消），Esc 取消与权限/系统错误分类提示
- 流式 SSE 输出，首字快；新请求自动打断旧请求；兼容不支持流式的中转站（自动回退非流式）
- OCR 碎行自动拼回自然段、修复行尾连字符、中日文断行不加空格；短词自动进入词典模式（音标、词性、释义、例句）
- 翻译模式：整句翻译 / 词典查词 / 讲讲（俚语、梗、文化背景、言外之意）/ 字幕模式
- 目标语言 zh-CN / zh-TW / en / ja / ko / auto；翻译风格 balanced / literal / casual / technical / concise
- 结果缓存：同一段文字不重复请求；毛玻璃窗口跟随系统深/浅色，可浮在全屏视频之上

**多模型方案**
- 多套接口配置（profiles）随时切换：OpenAI 兼容端点、中转站、本机 Ollama / LM Studio
- 方案级 API Key 全部存进 macOS 钥匙串，config.json 不落明文；底栏快捷下拉即切即译
- 接口地址严格校验：拒绝内嵌凭证与非 HTTP(S)；http:// 仅限本机端点（可显式放行）
- 「测试连接」走真实请求探测；自定义系统提示词（长度受限、控制字符过滤）

**字幕镜 Live Lens v2（⌘⇧3）**
- 框一次字幕区域后持续翻译：画面没变不 OCR、字幕没变不翻译、久无新字幕自动降频、新字幕立刻打断旧请求
- 多显示器：框选遮罩可用快捷键在屏幕间轮换；运行中「重新框选」不打断会话
- 前几句字幕作上下文，代词/人名/语气更准；译文条不抢焦点，悬停出控制（原文显隐、字号、透明度、暂停、关闭）
- 字幕里的单词可点，带语境查词；老朋友出现会提示

**遇见本 Lexicon v2（⌘B）**
- 自动收词 + 词形还原（studies → study）+ 多词短语索引（take off）+ 手动收词
- 每次遇见记下原句与来源 App；标签、筛选（全部 / 学习中 / 已掌握 / 归档）、星标、编辑释义与笔记
- 导出：CSV、Anki TSV（含挖空）双格式，UTF-8；整包 JSON 备份/恢复（含历史与配置快照）
- 数据只存本机：`~/Library/Application Support/Glance/lexicon.json`

**回响复习 Echo v2（⌘3）**
- SM-2 四档评分（Again / Hard / Good / Easy），复习卡片用你自己遇见的原句挖空
- 「真实遇见 = 自动复习」：快到期时又在屏幕上碰到，自动记一次复习
- 每日目标、连续复习天数 streak、到期角标提醒

**历史 History v2（⌘4）**
- 搜索（原文/译文/来源 App）、筛选胶囊、固定永不淘汰、单条删除、两段确认清空
- 保留条数可调（50–1000，默认 200）；每条记录双击重开

**遇见周报**
- 一键生成 1080×1440 分享图（本周新词、重逢次数、Top 词与原句），自适应浅/深色，存「下载」并复制进剪贴板

**安全与隐私**
- API Key 全量进钥匙串，日志逐字脱敏（密钥、Bearer、authorization、kv 字段、sk- 前缀全遮罩）
- CSP 收紧（`default-src 'self'`）、前端零 `innerHTML`（全 DOM 构造）、跨域重定向拦截（Authorization 不泄漏）
- Glance 自己的窗口设为不被截屏/录屏捕获；配置文件权限 600
- 诊断面板：权限状态、数据 schema 版本、最近翻译耗时、损坏留档清单、一键复制诊断 / 打开日志目录
- 数据模式版本化（`schema_version = 1`）：旧版无损迁移 + 逐字节留档，未来版本文件快照后尽力读、绝不回写降级

## 快捷键

| 操作 | 默认键 |
|---|---|
| 截图翻译 / 剪贴板翻译 / 字幕镜 | ⌘⇧1 / ⌘⇧2 / ⌘⇧3（设置中可改） |
| 视图：翻译结果 / 遇见本 / 回响 / 历史 | ⌘1 / ⌘2 / ⌘3 / ⌘4 |
| 设置 / 遇见本 / 讲讲 / 朗读原文 | ⌘, / ⌘B / ⌘E / ⌘S |
| 重新截图 / 钉住窗口 / 复制译文 | ⌘R / ⌘P / ⌘C（未选中文字时） |
| 编辑原文后重新翻译 | ⌘↩ |
| 遇见本内搜索 | ⌘F |
| 回响：揭晓答案 / 翻遇见记录 / 评分 | Space / ←→ / 1-4 |
| 遇见本列表 | ↑↓ 移动焦点，Enter 展开 |
| 字幕镜框选：切显示器 | Tab（多屏时） |
| 退出（分层） | Esc：弹层 → 返回整句 → 主视图 → 隐藏 |

## 开发

```bash
# 1. 依赖：Rust + Xcode CLT + Tauri CLI
xcode-select --install
cargo install tauri-cli --version "^2" --locked

# 2. 开发运行
cd src-tauri && cargo tauri dev

# 3. 本地验证门禁（版本同步 → cargo check → clippy -D warnings → Rust 测试 → Node 测试）
./scripts/verify.sh

# 4. 打包 .app / .dmg（产物在 src-tauri/target/release/bundle/）
cargo tauri build
```

发布签名、公证与回滚流程见 [docs/RELEASE.md](docs/RELEASE.md)；模块划分、数据模式与并发模型见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 项目结构

```
src-tauri/src/
  main.rs       托盘、全局快捷键、窗口、事件流水线、Tauri 命令
  config.rs     配置 schema、多方案、接口校验、钥匙串账户
  storage.rs    原子写盘、schema 版本探测/迁移、留档
  cache.rs      LRU 翻译缓存
  capture.rs    框选截图、TempFileGuard、剪贴板读写
  ocr.rs        Apple Vision 识别（objc2-vision）
  textproc.rs   OCR 行合并、词典判断、编辑距离
  translate.rs  SSE 流式翻译、重试/取消/超时、错误分类、共享连接池
  lens.rs       字幕镜会话（截屏→OCR→去重→翻译→浮条）
  lexicon.rs    遇见本词条、SM-2 复习、streak、导入导出
  history.rs    翻译历史、固定/淘汰、搜索
  platform.rs   窗口定位、权限探测、剪贴板、前台 App 名
  logging.rs    轻量 log 实现、日志轮转、密钥脱敏、诊断
ui/             原生 HTML/CSS/JS，零框架零构建步骤
tests/          Node 单测（纯函数 + CSP/HTML 静态门禁）
scripts/verify.sh  本地验证门禁
docs/           ARCHITECTURE.md · RELEASE.md
```

## 首次使用

1. 启动后自动打开设置：填接口地址（如 `https://你的端点/v1` 或 `http://localhost:11434/v1`）、API Key（本机端点可留空）、模型名，点「测试连接」。
2. 第一次框选时 macOS 会请求「屏幕录制」权限：系统设置 → 隐私与安全性 → 屏幕录制，勾选 Glance（开发模式下勾选你的终端），然后重启应用。

配置保存在 `~/Library/Application Support/Glance/`（config.json 权限 600，Key 在钥匙串）。
