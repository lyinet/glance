<div align="center">

<img src="docs/assets/hero.zh-CN.svg" alt="Glance 瞥译在 macOS 上框选海边画面中的英文，给出中文译文，并标出第三次遇见的 beacon。" width="100%" />

**简体中文** · [English](README.en.md) · [繁體中文簡介](README.zh-TW.md)

<br/>

[![macOS 11+](https://img.shields.io/badge/macOS-11%2B-0D101B?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/lyinet/glance)
[![Rust + Tauri 2](https://img.shields.io/badge/Rust%20%2B%20Tauri-2-4D7CFE?style=for-the-badge&logo=rust&logoColor=white)](https://github.com/lyinet/glance)
[![App Size ~4.6 MB](https://img.shields.io/badge/App%20Size-~4.6%20MB-6B5CE7?style=for-the-badge)](https://github.com/lyinet/glance/releases)
[![MIT 许可证](https://img.shields.io/badge/License-MIT-1E9E5A?style=for-the-badge)](LICENSE)
[![Release v0.99.0 RC](https://img.shields.io/badge/Release-v0.99.0%20RC-F2542D?style=for-the-badge)](https://github.com/lyinet/glance/releases)
[![GitHub Stars](https://img.shields.io/github/stars/lyinet/glance?style=for-the-badge&logo=github&label=Stars)](https://github.com/lyinet/glance/stargazers)

[核心特性](#核心特性) · [为什么选择 Glance](#为什么选择-glance) · [工作原理](#工作原理) · [快速上手](#快速上手) · [快捷键](#快捷键大全) · [开发与构建](#开发与构建)

</div>

# Glance 瞥译

> **看懂此刻，记住遇见。**<br/>
> **Understand the moment. Remember what you meet.**

Glance 是一款住在 macOS 菜单栏里的原生翻译与语境记忆工具：框选屏幕上的任何英文——视频字幕、图片、PDF、网页、App 界面——本地 Apple Vision 离线识别，再由你自己的 OpenAI 兼容大模型流式翻译。你遇见过的词会住进「遇见本」，下次出现在屏幕上时，Glance 会认出它，并把它最初出现的原句还给你。

**屏幕就是你的课本。**

---

## 为什么选择 Glance

| 维度 | **Glance 瞥译** | 传统 Electron 翻译工具 | 纯云端截屏翻译 |
|---|---|---|---|
| 应用体积 | **约 4.6 MB** 原生 `.app` | 通常携带完整 Chromium 运行时 | 客户端轻，但依赖云端链路 |
| OCR 隐私 | **Apple Vision 本地离线识别**，截图不上传 | 视实现而定 | 截图通常必须上传 |
| 上下文记忆 | **遇见本 + SM-2 回响**，真实再遇见自动复习 | 多停留在历史记录 | 多为一次性翻译 |
| 模型自由 | OpenAI / DeepSeek / SiliconFlow / **Ollama / LM Studio** | 常绑定内置服务 | 常绑定订阅与固定模型 |
| 系统融合 | 菜单栏、全局快捷键、Keychain、原生截图、System WebKit | 跨平台壳体验较重 | 浏览器或云端账号优先 |
| 隐私防护 | CSP、零 `innerHTML`、跨域重定向拦截、窗口防录屏 | 取决于项目 | 数据出机是默认路径 |

---

## 核心特性

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>框选翻译 & 词典</h3>
      <p><kbd>⌘⇧1</kbd> 框选任意屏幕区域，原生 <code>screencapture</code> 手感；OCR 碎行自动拼回自然段，流式译文首字快。短词自动进入词典模式，音标、词性、释义、例句一次给齐。</p>
      <ul>
        <li>整句 / 词典 /「讲讲」/ 字幕模式</li>
        <li>中英自动互译与多目标语言</li>
        <li>结果缓存，新请求自动打断旧请求</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>字幕镜 Live Lens v2</h3>
      <p><kbd>⌘⇧3</kbd> 框一次字幕区域，之后持续跟译视频、直播、发布会和网课。画面没变不 OCR，字幕没变不翻译，新字幕来了立刻打断旧请求。</p>
      <ul>
        <li>多显示器框选与运行中重新框选</li>
        <li>前几句字幕作为上下文，代词和语气更准</li>
        <li>译文条不抢焦点，字幕单词可带语境查询</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>遇见本 Lexicon v2</h3>
      <p>查过的词自动收进遇见本，词形还原、短语索引、来源 App 与原始句子都被记住。它再次出现在屏幕上时，Glance 会告诉你：这是第几次遇见。</p>
      <ul>
        <li>标签、星标、归档、笔记与搜索</li>
        <li>CSV / Anki TSV 导出，JSON 全量备份恢复</li>
        <li>数据只存在本机 Application Support</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>回响复习 Echo v2 & 周报</h3>
      <p>复习卡片不是陌生例句，而是你自己真实遇见的原句挖空。SM-2 四档评分之外，快到期又在屏幕上真实重逢，也会自动记作一次复习。</p>
      <ul>
        <li>每日目标、连续天数、到期角标</li>
        <li>遇见周报一键生成 1080×1440 分享图</li>
        <li>翻译历史可搜索、按模式筛选、固定、双击重开，并可导出当前结果 CSV</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>多模型方案 & Ollama</h3>
      <p>多套 OpenAI 兼容接口配置随切随译：OpenAI、DeepSeek、硅基流动、中转站、本机 Ollama / LM Studio。每个方案的 API Key 都单独存入 macOS 钥匙串。</p>
      <ul>
        <li>接口地址严格校验，http 默认仅限本机</li>
        <li>方案级模型、温度与自定义提示词</li>
        <li>底栏快捷切换，切完即可重新翻译</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>安全与隐私纵深防护</h3>
      <p>本地优先不是一句口号：OCR 在神经引擎上离线完成，截图不上传；API Key 不落配置文件，日志逐字脱敏；Glance 自己的窗口设为不参与截屏/录屏。</p>
      <ul>
        <li>严格 CSP，前端零 <code>innerHTML</code></li>
        <li>跨域重定向阻断，Authorization 不外泄</li>
        <li>配置文件权限 600，schema 版本化无损迁移</li>
      </ul>
    </td>
  </tr>
</table>

---

## 工作原理

<div align="center">
  <img src="docs/assets/pipeline.svg" alt="Glance pipeline: capture, local OCR, streaming translation, memory loop" width="100%" />
</div>

架构、数据模式、并发设计与模块边界见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

---

## 快速上手

首次启动默认使用英文。在 **Settings → Interface language** 选择 **English**、**简体中文** 或 **繁體中文**，点击 **Save** 后立即生效，重启后保留。翻译目标和文字识别语言独立设置。

**设置 → 窗口主题** 可选 **跟随系统**（默认）、**浅色** 或 **深色**。选择后立即生效，自动保存在这台 Mac 上。点取消仍会保留主题，其他设置照常点保存。主题只影响主窗口，不随设置文件迁移。周报配色、字幕镜和框选遮罩保持独立。

**设置 → 识别语言** 默认自动识别。截图和字幕镜都在本机使用 Apple Vision，系统不支持自动检测时按可用语言识别。自动模式下，截图结果会在来源旁提示推测的语言。文字太短、混排或判断不确定时可能不显示。识别不准时可手动指定语言，保存后字幕镜会重新识别相同画面。此设置与界面语言、翻译目标各自独立。

### 环境要求

- macOS **11+**（Apple Silicon / Intel）
- Xcode Command Line Tools
- Rust toolchain
- Tauri CLI v2

### 从源码构建

```bash
# 1. 安装系统与 Rust 依赖
xcode-select --install
cargo install tauri-cli --version "^2" --locked

# 2. 克隆并构建 Glance.app
git clone https://github.com/lyinet/glance.git
cd glance
./scripts/package-check.sh --bundle

# 3. 打开刚构建的应用
open src-tauri/target/release/bundle/macos/Glance.app
```

开发模式：

```bash
cd src-tauri
cargo tauri dev
```

也可以浏览 [Releases](https://github.com/lyinet/glance/releases) 或 [Tags](https://github.com/lyinet/glance/tags) 页面查看发布状态；当前源码线是 **v0.99.0 Release Candidate**。

### 首次启动与屏幕权限

1. **配置翻译服务。** 默认界面为英文。点 **Set up service**，填写兼容 OpenAI 的地址和模型，按服务要求填写密钥。本机 Ollama 或 LM Studio 可留空。点 **Test connection** 验证连接，再点 **Save**。引导中的“已配置”只表示设置已填好。
2. **先试剪贴板。** 复制文字，按引导显示的快捷键（默认 ⌘⇧2），或在菜单栏选择 **Translate Clipboard**。这条路径无需屏幕录制权限。
3. **需要截图或字幕镜时再授权。** 文字在本机识别，翻译服务接收识别出的文字。引导、窗口回焦和“重新检查”只读取权限状态。点 **Open System Settings** 可能弹出授权提示。在“隐私与安全性”里为 Glance 开启屏幕录制。如果不在列表中，点 **Show Glance.app**，再用 **+** 添加。返回后点 **Check again**，若仍显示未授权，退出并重启 Glance。也可在设置的诊断区复查。

配置保存在 `~/Library/Application Support/Glance/`；`config.json` 权限为 600，API Key 只存 macOS 钥匙串。

---

### 离线词典包

在**设置 → 离线词典**中打开词典目录，放入[示例 dictionary.tsv](docs/dictionary.tsv)，点击**重新加载词典包**。目录为 `~/Library/Application Support/Glance/dictionaries/`。将翻译目标设为简体中文，在词典模式查询 `glance`，应显示 `n. 一瞥` 和“离线词典”标记。首次查词或打开设置时加载，更换或删除文件后请重新加载或重启。

使用无表头的 UTF-8 文件。每行依次填写目标语言代码（`zh-CN`、`zh-TW`、`en`、`ja`、`ko`）、词条、纯文本释义，字段用制表符分隔。空行和以 `#` 开头的注释会被忽略。文件上限 16 MiB、20 万条，词条和释义分别最多 128 和 8,192 字节。匹配时忽略英文字母大小写，合并连续空白，统一直撇号和右弯撇号。任一行格式错误或同一目标语言下词条重复，整包拒绝加载，重载失败后旧包也停用。

词典模式按实际目标语言优先查包，点词查语境时也返回词包中的固定释义。命中时不请求翻译服务、不写翻译历史，自动复制和收藏仍按设置生效。**未命中或加载失败**时仍可查缓存、历史并请求翻译服务。如需禁止回退，请勾选**词典模式仅使用离线词典包**并保存。该选项默认关闭，整句翻译、讲解和字幕翻译仍可能联网。

### 朗读原文和译文

点原文下的「朗读」或按 ⌘S 听原文。译文完整显示后，点上方的「朗读译文」或按 ⌘⇧S 听译文。再按一次停止，换到另一项会从头读。若全局快捷键已占用 ⌘⇧S，仍可点按钮。编辑或切换原文、离开结果页会停读，重新翻译时也会停止旧译文。

Glance 按句子和换行分段，长句优先在空格或标点处分开。系统一次朗读一段。译文中的纯汉字或数字可借助本次翻译的目标语言选择发音。手动打开的历史记录没有目标语言，按每段文字推测。

原文与译文共用窗口内存中的 8 篇分段缓存。超过 8,192 个 UTF-16 码元的文本边读边分段，跳过缓存。隐藏窗口时清空缓存。Glance 不保存朗读音频。

### 批量管理历史记录

按 ⌘4 打开**历史**，先搜索或筛选，再点**多选**。焦点回到当前记录。用 ↑、↓ 移动，Home 和 End 跳到首尾，回车、空格或单击切换选中状态。**全选匹配项**只选中当前结果。可批量固定、取消固定、导出所选 CSV 或删除。删除前会显示所选总数和其中的固定条数。Esc 取消确认，再按一次退出多选。更改搜索、筛选或切换页签会取消选择。

**清空未固定历史**作用于全部未固定记录，不受筛选限制。取消固定可能触发历史上限，此时会先提示。若会淘汰未选记录，操作将停止。列表在后台发生变化时会刷新，请核对后重新选择。

### 回响复习与第二轮练习

按 ⌘3 打开回响，每轮按到期先后取最多 30 个词。按空格揭晓，用 1–4 选择「忘了、模糊、记得、很简单」。有多条例句时可用 ← → 切换。评分保存成功才会进入下一张。保存失败可在原卡重试，词条已不再到期时请重新加载。

本轮结束后，选择**再练没记住的词**，按原顺序再看一遍选了「忘了」的词。揭晓后按回车或空格前进。第二轮不计分，不改变下次复习时间、今日计数或连续天数。退出复习或开始新一轮就会清空这组练习。还有到期词时，选择**继续复习**即可加载下一批。

### 生词本导入导出

按 ⌘B 打开**遇见本**。**导出词条 JSON** 会保存全部词条，包括笔记、标签、例句及来源应用、星标、归档状态和复习进度。文件不含翻译历史、设置或每日统计，请妥善保管。JSON、CSV 和 Anki TSV 均保存到“下载”文件夹。重名时自动加上 `-2` 等后缀，保留原文件。

选择**导入词条…**，核对新增和跳过数量后点击**添加新词**，按 Esc 可取消。已有词条不变。匹配时忽略大小写和多余空格，文件内重复词只取第一条。迁移复习进度请用遇见本专用 JSON，也可使用以下带表头的 UTF-8 CSV，每条记录对应一个词条。

```csv
word,meaning
take off,"起飞，离开"
```

也支持瞥译导出的六列 CSV（`word,meaning,encounters,context,app,definition`）。从 CSV 导入会重新安排复习。Anki TSV 仅供导出，完整备份请用**恢复**。单次导入上限为 20 MiB、20,000 条，任一条格式错误都会取消整次导入。

运行 `./scripts/bench-wordbook.sh` 可执行隔离测试和 1,000 条合成词的离线短基准，分别测量 JSON 编码、两种格式的预览、重复导入及含原子写盘的导入。需要 Bash、Rust 和本地 Cargo 依赖缓存。

### 检查更新

在**设置 → 软件更新**查看当前版本。点击**检查更新**才会查询 [GitHub](https://github.com/lyinet/glance/releases) 最新公开正式版，不发送翻译原文、截图或服务设置。如果当前版本更高，可继续使用。点击**查看 GitHub 发布页**会打开浏览器，下载与安装由你手动完成。

### 搜索设置与恢复默认偏好

在设置中按 <kbd>⌘F</kbd>，输入英文、简体或繁体关键词。用空格组合多个词，例如 `OCR 日语`。搜索只匹配内置文案和别名，保留尚未保存的修改。按 <kbd>Esc</kbd> 依次取消预览、清除搜索、返回主界面。

选择 **同步与重置 → 重置偏好设置…**，核对每一项的新旧值，再点 **恢复默认并保存**。确认后立即保存下方同步范围内的偏好，界面恢复英文。搜索不会缩小重置范围。若有未保存的偏好修改，请先保存或取消。服务方案、凭据、提示词、快捷键、主题、启动项、历史记录和遇见本均保留。

### 在 Mac 之间同步设置

1. 打开 **设置 → 同步与重置**，选择 **导出设置**。Glance 在“下载”中新建仅当前用户可读写（0600）的 `Glance-settings-*.json`。导出使用已保存的偏好，如需带上草稿，请先保存。
2. 自行把文件传到另一台 Mac，选择 **导入设置…**。核对差异后点 **应用更改** 立即保存。取消会保留原设置。预览期间偏好有变化时，请重新打开文件。

可同步界面语言（首次启动默认英文）、翻译目标和风格、按顺序排列的识别语言、词典选项、自动收词、自动复制、自动隐藏与字幕镜偏好。已打开的窗口会更新语言和字幕外观。快捷键、登录启动、历史容量、服务方案、凭据、提示词、HTTP 策略、遇见本、历史和离线词典包留在本机。Glance 不会上传或轮询设置。只接受版本 1、最大 16 KiB 的 Glance 设置 JSON，遇见本备份另用独立格式。

### 窗口置顶与失焦隐藏

主窗口启动时不置顶，默认在失去焦点时隐藏。点击图钉或按 **⌘P** 可让窗口保持在上层，切换应用时依然可见。窗口置顶且可见时，再次查词或截图会保留当前位置。关闭按钮和主视图的 **Esc** 仍能收起窗口。

再次按 **⌘P** 恢复普通层级。想让窗口在后台保留、允许其他窗口盖住它，可以在设置里关闭失焦自动隐藏。这个偏好会保存并随设置导入导出，置顶只在本次运行有效。截图框选前，未置顶的主窗口会先收起，避免遮挡选区。

运行 `./scripts/bench-window.sh` 可离线对比四种状态下的失焦判断，需本机已缓存 Rust 依赖 `parking_lot 0.12.5`。输出为每批平均耗时的 p50 / p95（纳秒），不含系统窗口操作、IPC 或绘制。

切回主窗口时，应用仍会检查屏幕录制权限并更新待复习数。遇见本的词表未变时，窗口沿用已有高亮。运行 `./scripts/bench-window.sh --focus` 可用合成词表对比重新获焦的开销。需要本地 Git 历史、Node.js 和已缓存的 Rust 依赖。结果分别列出 Rust 查询与 JSON 编码、模拟页面处理的 p50 / p95（微秒），不含真实权限检查、IPC 或绘制。

### 翻译失败后

主窗口出现「重试」时，单击它或按 <kbd>⌘↩</kbd> 可用当前设置再次请求。原文未变时会保留查词的上下文或讲解模式。编辑后按同一快捷键会提交修改后的原文。配置有误可直接打开设置，原文过长时先分段。截图或剪贴板读取失败时，请按提示重新取词，应用不会重发上一条原文。

## 快捷键大全

在**设置 → 快捷键**中可更改截图翻译、剪贴板翻译和字幕镜的全局快捷键。点**录制**后按组合键，按 Esc 取消。也可手输 `Alt+K`、`Cmd+Shift+9` 或 `F6`。**清空**可停用单项，**恢复默认**会填回 ⌘⇧1、⌘⇧2、⌘⇧3。点**保存**后生效，快捷键只保存在本机。

输入时会标出重复项和 Glance 已占用的组合。保存时向系统注册，遇到占用请按提示更换按键或释放后重试。保存失败会尝试恢复原绑定。启动时会跳过不可用的组合，仍可用菜单栏操作。

<details>
<summary><strong>展开完整快捷键表</strong></summary>

| 操作 | 默认键 |
|---|---|
| 截图翻译 / 剪贴板翻译 / 字幕镜 | <kbd>⌘⇧1</kbd> / <kbd>⌘⇧2</kbd> / <kbd>⌘⇧3</kbd>（设置中可改） |
| 视图：翻译结果 / 遇见本 / 回响 / 历史 | <kbd>⌘1</kbd> / <kbd>⌘2</kbd> / <kbd>⌘3</kbd> / <kbd>⌘4</kbd> |
| 设置 / 遇见本 / 讲讲 / 朗读原文 | <kbd>⌘,</kbd> / <kbd>⌘B</kbd> / <kbd>⌘E</kbd> / <kbd>⌘S</kbd> |
| 朗读译文 | <kbd>⌘⇧S</kbd> |
| 重新截图 / 切换窗口置顶 / 复制译文 | <kbd>⌘R</kbd> / <kbd>⌘P</kbd> / <kbd>⌘C</kbd>（未选中文字时） |
| 提交编辑后的原文，或在显示「重试」时重试 | <kbd>⌘↩</kbd> |
| 在遇见本或设置内搜索 | <kbd>⌘F</kbd> |
| 回响：揭晓答案 / 翻遇见记录 / 评分 | <kbd>Space</kbd> / <kbd>←→</kbd> / <kbd>1–4</kbd> |
| 原文查词 | <kbd>Tab</kbd> 进入原文，<kbd>← →</kbd> 选词，<kbd>Enter</kbd> 或空格查词，<kbd>Esc</kbd> 返回原词 |
| 遇见本和历史 | 页签用 <kbd>← →</kbd> 切换，列表用 <kbd>↑ ↓</kbd> 移动，<kbd>Home</kbd> 和 <kbd>End</kbd> 到本页首尾 |
| 词条与历史操作 | <kbd>Enter</kbd> 或空格展开、收起，<kbd>Tab</kbd> 到标签、删除或「打开译文」等按钮 |
| 字幕镜框选：切显示器 | <kbd>Tab</kbd>（多屏时） |
| 退出（分层） | <kbd>Esc</kbd>：弹层 → 返回整句 → 主视图 → 隐藏 |

</details>

## 项目结构

<details>
<summary><strong>展开源码地图</strong></summary>

```text
src-tauri/src/
  main.rs       托盘、全局快捷键、窗口、事件流水线、Tauri 命令
  config.rs     配置 schema、多方案、接口校验、钥匙串账户
  storage.rs    原子写盘、schema 版本探测/迁移、留档
  cache.rs      LRU 翻译缓存
  capture.rs    框选截图、TempFileGuard、剪贴板读写
  ocr.rs        Apple Vision 识别（objc2-vision）
  textproc.rs   OCR 行合并、词典判断、编辑距离
  translate.rs  SSE 流式翻译、重试/取消/超时、错误分类、共享连接池
  lens.rs       字幕镜会话（截屏 → OCR → 去重 → 翻译 → 浮条）
  lexicon.rs    遇见本词条、SM-2 复习、streak、导入导出
  history.rs    翻译历史、固定/淘汰、搜索
  platform.rs   窗口定位、屏幕录制权限、剪贴板、前台 App 名
  logging.rs    轻量 log 实现、日志轮转、密钥脱敏、诊断
ui/             原生 HTML/CSS/JS，零框架零构建步骤
tests/          Node 单测（纯函数 + CSP/HTML/IPC 静态门禁）
scripts/        verify.sh 与 package-check.sh 质量门禁
docs/           ARCHITECTURE.md · RELEASE.md · assets/
```

</details>

---

## 开发与构建

```bash
# 全量本地门禁：版本同步、cargo check、clippy -D warnings、Rust + Node 测试
./scripts/verify.sh

# 打包审计：Info.plist、图标、系统库链接、.app 元数据与 ad-hoc bundle 签名
./scripts/package-check.sh --bundle
```

**断网时可用的译文**　离线词典包未处理的请求先查 512 条内存缓存，再查本机历史。原文、模式、实际目标语言、方案、接口、模型、温度、风格、指令和语境匹配时，重启后也能直接显示已保存的译文，无需联网。命中不会重写历史。旧版和导入的历史仍可查看，不会自动复用。字幕只用内存，匹配时包含前文。

切换目标语言后，已固定的译文仍会保留。保存新译文时，历史只会替换原文和模式相同的未固定译文。

除仅离线查词外，缓存未命中时仍会请求当前服务。连接失败会保留原文，恢复连接后可点“重新翻译”。空白、损坏或未确认完成的回复不会存入缓存或历史。删除、清空或导入历史会重置内存缓存。

运行 `./scripts/bench-translation.sh` 可用 Bash 和 `rustc` 离线验证两级缓存。有 Git 时，运行 `./scripts/bench-translation.sh f0dd4ef19115` 可让该本地提交与工作区交替计时。基准使用 1,000 条合成记录，测量重复命中、256 条轮换、4 KiB 原文、历史命中并提升到内存，以及 512 个槽位占满时的未命中。每个场景预热 2 批，计时 21 批，每批 1,000 次，按每批平均单次耗时统计 p50 和 p95，单位为纳秒。计时包含生成请求标签，另以微秒报告复用容量时重建历史索引的开销。排除磁盘、网络、OCR 和渲染。

运行 `./scripts/bench-translation.sh --stream` 离线短测流式翻译首字。需要 Git、Bash、Node.js，以及已缓存 `serde`（含 derive）、`serde_json` 和相关依赖的 Cargo。每个场景与二轮基线 `9ddc9a107772` 交替对测 501 组。可追加本地版本号，例如 `--stream db71ff43b693` 对照首轮优化前的版本。

Rust 回放短包、带元数据、Unicode 转义、逐字节、4 KiB 按 16 B 分块和同块多条事件六组样本，报告从开始解析合成 SSE 到首次回调非空白译文的 p50/p95（纳秒）。前端单独测量直接首字和前导空白两种情况，报告从收到该增量到写入模拟 DOM 的 JS 耗时（微秒）及需要帧回调的次数（`deferred`）。脚本手动推进帧。两项均不含网络、模型推理、IPC、等帧和绘制时间。

新结果从顶部显示。点词或查看讲解后返回整句，译文区和原文区会回到先前的滚动位置。重新获焦或收词时只更新有变化的高亮，保留原文选区。

运行 `./scripts/bench-updates.sh` 离线短测更新检查。需要 Bash、Node.js 和已缓存 `serde`、`serde_json`、`semver` 及其依赖的 Cargo。先验证版本解析，再分别测 4 和 64 KiB 响应处理、三语新版本提示和限流提示。每组预热 21 批、计时 101 批，每批 16 次，报告批均单次耗时 p50 与 p95，单位 µs。界面使用模拟命令和 DOM，不计联网、原生通信、绘制及打开浏览器。

运行 `./scripts/bench-onboarding.sh` 离线短测首次引导和权限复查。需要 Bash、Git、Node.js 和本地基线 `997c0798e4d9`。三语轮换，首次未授权渲染预热 3 对、计时 21 对。未授权不变、已授权不变、交替授权各预热 21 对、计时 101 对，每批 16 次。报告 p50/p95 和状态文字写入次数。仅测模拟 DOM 和模拟权限查询，不含应用启动、系统弹窗、原生通信或绘制。

运行 `./scripts/bench-retry.sh` 离线短测错误提示和手动重试。需要 Bash、Git、Node.js 和本地版本 `98f48ff0aca1`。三语轮换，8 词和 512 词各预热 21 对、交替计时 101 对。比较旧版「编辑 → 重新翻译」与新版「重试」的前端耗时，输出 p50 / p95（微秒）。使用模拟 DOM 和合成原文，不含人为等待、绘制、原生通信和网络。

运行 `node --single-threaded --test --test-isolation=none --test-concurrency=1 tests/i18n.test.js` 审计主窗口、字幕镜和框选页的英文初始文案、简繁中文、占位符与无障碍标签。首次启动默认英文，保存的语言优先。用 `./scripts/bench-i18n.sh`（Bash、Git、Node.js）离线对照普通文案、参数替换和三页切换，需本地有基线 `5da9674e106f`。模拟 DOM 不含原生绘制。

使用 `./scripts/bench-navigation.sh`（Bash、Git、Node.js）离线对照 `7386dd3f478f`，测量 40 和 400 条模拟历史记录中上下键的单次耗时分位数与整表查询次数。需保留该提交。计时仅覆盖按键处理和模拟 DOM，不含布局、绘制及读屏。
运行 `./scripts/bench-navigation.sh --compare` 与本地提交 `289f712a6752` 对照，分别测量 Enter 进入多选和 Esc 退出的 p50、p95 及替换的行按钮数。每次计时后核对焦点、选中状态和可用操作。

运行 `./scripts/bench-theme.sh`（Bash、Node.js）离线短测窗口主题。四组依次为手动切换、跟随系统、固定主题时系统变色、仅偏好变化但颜色相同。输出每批平均单次耗时的 p50 / p95（纳秒）及每次事件的根节点和存储写入次数。使用真实处理函数、模拟 DOM 和内存存储，不含实际写盘、布局和绘制。

加上 `--compare` 可与本地提交 `763755d0fd0b` 交替对照，额外统计根属性读取、系统明暗读取、系统回调和当前监听数。固定主题时不监听系统，切回跟随时立即读取最新明暗。运行 `./scripts/bench-theme.sh --compare --html theme.html`，用浏览器在前台打开新生成的离线页，可对照 480 个合成词和控件切换明暗的同步样式计算耗时（微秒）及最大过渡数。请用新文件名。页面只比较 CSS，不测绘制或整窗延迟。

运行 `./scripts/bench-hotkeys.sh`（Bash、Rust、Node.js）离线短测快捷键。Rust 对照旧版全量重绑与增量更新，模拟未改、改一键和新键被占用，方括号依次为成功注销、成功注册、失败次数。Node.js 测三项输入的有效、别名重复和窗口快捷键冲突校验。每组预热 10 批、计时 101 批，每批 128 次，输出批均值 p50 / p95。未测系统注册、写盘、IPC 或界面绘制。

运行 `./scripts/bench-hotkeys.sh --compare` 对照本地基线 `2cd8d49f1173` 与工作区的前端快捷键处理，也可在参数后指定可信的本地 Git 修订。两版交替先跑，预热和计时批数同上，计时外逐项核对结果。前三项重复校验固定输入，已规范化的键值可以复用。另测连续改一栏、每次改三栏、保存前校验与规范化、按键事件转组合键。单位为微秒/次，不含 DOM 更新或系统响应时间。

运行 `./scripts/bench-result.sh`（Bash、Git、Node.js）离线短测结果卡片。与本地版本 `471d80c95376` 交替对照，预热 20 对后测 101 对。分别报告 480 个词的卡片首建、获焦刷新和首段之后 64 次模拟帧更新与滚动的 p50 / p95（µs），并核对节点数量。默认使用模拟 DOM。运行 `./scripts/bench-result.sh --html result.html` 生成独立页面，用浏览器打开可计入同步布局（预热 5 对、计时 31 对），目标文件必须尚不存在。两种方式均不测实际绘制、帧率或 IPC。

运行 `./scripts/bench-result.sh --compare` 对照本地版本 `403e8ab3f8a3`，测量 480 词卡片的首建、查词返回、词表变化后返回、讲解返回和未修改时退出编辑。仅计时建卡或返回操作，查词请求与词表变更在计时外完成。逐次核对原文、译文、词节点和高亮，返回整句时还校验焦点与两层滚动位置。使用 `./scripts/bench-result.sh --compare --html result.html` 可生成这组对照的离线布局页。

遇见本先在全部词条中筛选、排序，再按每页 40 条显示。方向键 ↑ / ↓ 可以跨页，回车展开词条并加载全部例句和编辑器。同一次打开遇见本时，翻页后再展开可以找回未保存的修改。

运行 `node --single-threaded scripts/bench-settings-search.js` 检查三语搜索。每轮 13 条查询，预热 10 轮，交替计时 51 轮，报告每轮平均单次查询的 p50 / p95。对照为每次重建索引，另测索引复用和模拟界面筛选。逐项核对命中顺序，不含布局与绘制。下方 Rust 短测分别计时重置预览和确认写盘，每次重置前先实际导入一份合成配置。

运行 `./scripts/bench-settings.sh`（Bash、Rust，需本机缓存 Serde 依赖）执行离线测试和短基准。每项预热 10 次、计时 101 次，报告 p50 / p95（微秒）。编码、预览和无变更检查在内存中完成。导出、应用更改、字幕镜调整包含隔离临时文件的同步写盘。结果核对、IPC、Finder 和绘制不计时。

运行 `./scripts/bench-settings.sh --compare`（Bash、Git、Node.js）对照本地基线 `8bdbc1a6e515`。每组交替预热 10 对、计时 51 对，报告 p50 / p95（微秒）。分别测相同设置预览、1 或 12 个方案下的单项确认、切换界面语言，以及字幕镜改字号和改回原值。字幕镜每批 16 次操作取单次平均。使用合成设置和模拟 DOM，跳过 350 ms 等待，不计真实 IPC、写盘、布局和绘制。

运行 `./scripts/bench-tts.sh`（Bash、Node.js）离线短测朗读。前三组直接测队列，覆盖短句、64 句混合语言和 8,000 个无标点汉字。后两组在模拟结果页点击「朗读译文」，覆盖 64 段日语目标混合文本和 8,000 字繁中译文。每组预热 10 对，交替计时 101 对，逐段核对文本、语言与顺序。输出空缓存与重播的首段提交和全程 p50 / p95（微秒）。不含翻译、真实渲染、系统发声和播放时间。

运行 `./scripts/bench-dictionary.sh` 离线短测词典包，需 Bash 和 `rustc`。使用 1,000、20,000、100,000 条合成数据。预热 1 次后测 21 次文件读取、校验与建索引总耗时（文件系统热缓存，µs）。精确命中、归一化命中和未命中各预热 5 批，再取 101 批、每批 128 次的单次均耗（ns）。报告 p50/p95，计时外核对结果，不含 IPC、渲染或网络。

要对照本地 Git 版本，运行 `./scripts/bench-dictionary.sh 9f8bbe2ee872`，也可将参数换成其他可信且接口兼容的本地提交。A 是该提交的词典，B 是工作区词典。两版在同一进程中使用同一份合成文件和相同查询，每次加载和每批查询轮换先后顺序。查询分位数取自批均值。无参数时仅测工作区，无需 Git。

运行 `./scripts/bench-review.sh` 可串行对照本地提交 `78c3b07c20fe` 与工作区，需要 Bash、Git、Cargo 及已缓存的 serde、serde_json、log 依赖。用 1,000 和 20,000 条合成词分别测打开、打开并揭晓整批卡片的 Rust 查询与 JSON 编码，用 1,000 条测单词评分含原子写盘。交替计时，输出 p50 / p95 微秒，不含真实 IPC、绘制和用户操作时间。

运行 `./scripts/bench-lexicon.sh [REV]` 可离线短测遇见本与回响复习队列。需要 Bash、Git 和 `rustc`。默认对比 `6bb20c368392` 与工作区，分别使用 1,000、5,000、20,000 条合成词条，测量按最近遇见排序的全量列表，以及大量到期、仅 10 条到期时取最早 30 条的耗时。每组预热 5 对，交替计时 101 对，逐次核对字段和顺序，报告 p50 / p95（微秒）。仅测 Rust 内存查询，不含磁盘、IPC 和界面绘制。

历史搜索分别匹配原文、译文和来源应用，忽略大小写。继续输入时，Glance 可以从上次命中项中缩小范围。退格或放宽筛选时会重新检查当前快照。清空搜索可恢复列表。搜索只在本机进行。

运行 `./scripts/bench-history.sh` 可测量重复搜索的 p50 / p95（微秒）。Node.js 在 1,000、5,000 和 20,000 条合成记录上各取 101 次样本。后两组用于压力测试。加上 `--compare` 可与本地版本 `753dae871229` 交替对照，另测 1,000 条记录的首次查询和连续细化，以及 200 条记录上输入、退格、清空共五次处理的总耗时。首次查询包含创建搜索状态的开销。只有五次输入这组使用模拟 DOM。所有组均不计 IPC、布局、绘制和磁盘读写。

运行 `./scripts/bench-history-batch.sh`，用 200 条合成记录对比逐条和批量处理 8 条的固定、取消固定和删除。需要本地基线 `40410fe28cd9` 及离线 Cargo 依赖。每组交替预热 2 对、计时 21 对，报告每批 p50 / p95 毫秒。计入本机原子写盘，计时后重新载入并逐字节核对文件，不含 IPC 和绘制。

在仓库根目录运行 `./scripts/bench-cache.sh`，即可比较工作区与 `d9e68f2fa6ff` 的缓存性能。可用第一个参数指定其他本地 Git 版本。只需 Git、Bash 和 `rustc`。

这项底层基准使用预先计算的请求标签和 48 字节原文。预填 512 项后，让两个版本交替读取相同的键，统计**每批平均单次耗时**的 p50 和 p95，单位为纳秒，未命中单列。排除标签生成、历史查询、OCR、网络请求和渲染。

**字幕镜多屏框选**支持用 Tab 换屏，重框优先回到原屏，Esc 取消后保留原选区和暂停状态。拖动时同时显示逻辑点和背衬像素。每次只选一块屏幕，越界部分会裁掉。最小选区为 24 × 12 点，小数边界向外取整。Retina 上 300 × 60 点对应 600 × 120 背衬像素（2×），截图坐标仍用点。

运行 `./scripts/bench-selection.sh`（Bash、Git、Rust、Node.js）离线短测。先运行选区回归，再验证 2× 主屏及右、左、上方副屏的截图参数。每组预热 10 批，计时 101 批，每批 128 次。输出选屏与裁切、基线 `d68354f434c0` 逐帧格式化并复制参数、复用参数并复制的批均耗时 p50 / p95（纳秒）。只用合成数据，不访问桌面，不含 IPC、系统截屏或 OCR。

运行 `./scripts/bench-capture.sh` 快测截图原文显示。脚本用 Git、Bash 和 Node.js 对比 `caf8b1af9425`（首个参数可指定其他本地版本）与工作区的原文事件处理。先校验首帧和分词后的原文、词数，再交替采样 101 对，输出两阶段累计 JS 耗时的 p50 / p95（微秒）。使用合成数据和模拟 DOM，不计截屏、Vision、IPC、帧等待或实际绘制。含英文且长度达到 512 个 UTF-16 代码单元的截图先显示全文，下一帧补上点词和高亮。

在 macOS 上短测**快捷键唤起到选区就绪**，先授予屏幕录制权限并退出 Glance，运行 `./scripts/bench-capture.sh --hotkey`。按截图快捷键，等十字光标出现后按 Esc，不要点击或拖拽。重复至 10 个有效样本。只统计全局快捷键，每次退出框选后打印结果。此模式跳过 OCR、历史记录和翻译。

从快捷键回调开始计时，以首次检测到截图进程或其辅助进程新出现的屏幕框选窗口估算就绪时间，无法确认实际首帧或接收输入的时刻。`total_us` 包含应用准备、初始窗口扫描（`scan_us`）、进程启动和等待框选层的耗时（轮询间隔 4 毫秒，另有调度和查询开销）。提前退出、按下鼠标或启动后 2 秒内未检测到窗口均跳过。每组输出最近秩 p50 / p95（微秒，10 个样本时 p95 为最大值）。结束后退出并正常重启。

在 macOS 上先退出已有实例，运行 `./scripts/bench-capture.sh --live`，用截图快捷键反复框选同一段合成文字，松开左键后不要再点击。此模式下截图自动流程在原文显示处停止，跳过遇见本和翻译。以交互期间最后一次左键释放估算选区确认时间，终点为原文可见时首个 `requestAnimationFrame` 回执到达 Rust，含回程 IPC，无法精确测量屏幕亮起的时刻。终端逐次输出截屏、截图就绪到回执和合计耗时，每 20 个有效样本汇总 p50 / p95（微秒）。取消、识别失败、无效释放时间及过期回执不计入。退出并正常重启即可恢复。

运行 `./scripts/bench-ocr.sh`（Bash、Git、Rust）离线短测 OCR 语言选择。与 `4f7b9b35dabd` 交替比较自动及手动配置，另测合成文本的语言判断。每项预热 10 批，计时 101 批，每批 128 次，报告批均耗时的 p50 / p95（纳秒）。系统能力和模型候选使用模拟数据，不含截图、Vision 识别或系统模型推理。

运行 `./scripts/bench-recognition.sh`，比较 OCR 合行和字幕去重耗时。基线默认是 `5295cc07c75d`，也可用首个参数指定本地版本。先核对输出一致，再交替测量 3 × 101 批，报告每批平均单次耗时的 p50 和 p95，单位为纳秒。不计截屏、Vision 识别、翻译和渲染。

用 `./scripts/bench-recognition.sh --selection [REV]` 短测选区识别后的文字处理（Bash、Git、Rust）。默认对照 `6d43fb9006eb`，先跑文字处理测试，再用 2,048 组合成输入逐字核对截图和字幕输出。每个场景串行测三轮，每轮交替执行两版，预热 2 对、计时 21 对，报告批均耗时 p50 / p95（纳秒/次）。计时包含合行和释放输入、输出，排除样本准备、截屏、Vision、语言检测、字幕去重、翻译及显示。

[macOS CI 与签名门草案](docs/ci/README.md)尚未启用。分发检查只读核验已签名且附有公证票据的应用。

### 发布检查

- 运行 Rust 和 Node 测试，要求 `cargo clippy --all-targets -- -D warnings` 零警告
- `.app` 动态链接仅允许 `/System/Library` 与 `/usr/lib`
- 打包后验证 `Identifier=app.glance.translator`、Info.plist 绑定与 sealed resources

## 文档

- [CHANGELOG.md](CHANGELOG.md) — 版本演进与每次发布细节
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构、数据与并发模型
- [docs/RELEASE.md](docs/RELEASE.md) — 签名、公证、发布与回滚流程

## 许可证

Glance 采用 [MIT 许可证](LICENSE)。版权所有 © 2026 lyinet。

---

<div align="center">
  <strong>看懂此刻，记住遇见。</strong><br/>
  <sub>Glance 瞥译 · Rust + Tauri 2 · Apple Vision OCR · BYOK</sub>
</div>
