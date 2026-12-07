<div align="center">

<img src="docs/assets/hero.svg" alt="Glance — native macOS translation with contextual memory" width="100%" />

[简体中文](README.md) · **English**

<br/>

[![macOS 11+](https://img.shields.io/badge/macOS-11%2B-0D101B?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/lyinet/glance)
[![Rust + Tauri 2](https://img.shields.io/badge/Rust%20%2B%20Tauri-2-4D7CFE?style=for-the-badge&logo=rust&logoColor=white)](https://github.com/lyinet/glance)
[![App Size ~4.6 MB](https://img.shields.io/badge/App%20Size-~4.6%20MB-6B5CE7?style=for-the-badge)](https://github.com/lyinet/glance/releases)
[![Tests 340 passing](https://img.shields.io/badge/Tests-340%20passing-1E9E5A?style=for-the-badge)](https://github.com/lyinet/glance)
[![Release v0.99.0 RC](https://img.shields.io/badge/Release-v0.99.0%20RC-F2542D?style=for-the-badge)](https://github.com/lyinet/glance/releases)
[![GitHub Stars](https://img.shields.io/github/stars/lyinet/glance?style=for-the-badge&logo=github&label=Stars)](https://github.com/lyinet/glance/stargazers)

[Features](#features) · [How it works](#how-it-works) · [Quick start](#quick-start) · [Shortcuts](#shortcuts) · [Development](#development)

</div>

# Glance

> **Understand the moment. Remember what you meet.**  
> 看懂此刻，记住遇见。

Glance is a native macOS menu-bar translator with a memory loop. Select any text-shaped pixels on screen — subtitles, images, PDFs, webpages, or app UI — and Glance recognizes them locally with Apple Vision, then streams a translation through your own OpenAI-compatible model. Words you look up are remembered in the Lexicon; when they appear on your screen again, Glance recognizes the encounter and brings back the sentence where you first met them.

**Your screen becomes your textbook.**

---

## Why Glance

| Dimension | **Glance** | Traditional Electron translators | Cloud-only capture translators |
|---|---|---|---|
| App size | **~4.6 MB** native `.app` | Usually ships a full Chromium runtime | Light client, heavy cloud dependency |
| OCR privacy | **On-device Apple Vision OCR**; screenshots are not uploaded | Implementation-dependent | Screenshots usually leave the machine |
| Memory loop | **Lexicon + SM-2 Echo review**, with real-world re-encounters | Often stops at history | Mostly one-shot translation |
| Model freedom | OpenAI / DeepSeek / SiliconFlow / **Ollama / LM Studio** | Often tied to built-in service | Often tied to subscriptions and fixed models |
| macOS integration | Menu bar, global shortcuts, Keychain, native capture, System WebKit | Heavier cross-platform shell | Browser/account-first experience |

---

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Capture Translation & Dictionary</h3>
      <p>Press <kbd>⌘⇧1</kbd> and select any screen region with the familiar native capture feel. OCR fragments are joined back into natural paragraphs, translations stream token by token, and short phrases automatically open dictionary mode with pronunciation, part of speech, senses, and examples.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Live Lens v2</h3>
      <p>Press <kbd>⌘⇧3</kbd>, frame a subtitle area once, and Glance keeps translating videos, streams, lectures, and launches. It skips OCR when pixels do not change, skips translation when subtitles repeat, and interrupts stale work as soon as a new line arrives.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Lexicon v2</h3>
      <p>Words you meet are collected automatically with lemmatization, phrase indexing, source app, and the original sentence. When an old friend reappears on screen, Glance tells you which encounter this is.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Echo Review & Weekly Report</h3>
      <p>Review cards use cloze deletions from sentences you actually met. SM-2 scheduling is complemented by automatic review when a due word genuinely reappears on screen. A one-click weekly report turns your encounters into a shareable image.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Profiles, BYOK & Ollama</h3>
      <p>Switch between multiple OpenAI-compatible endpoints: OpenAI, DeepSeek, SiliconFlow, relays, Ollama, or LM Studio. Every profile stores its API key in the macOS Keychain rather than in plain configuration files.</p>
    </td>
    <td width="50%" valign="top">
      <h3>Defense in Depth</h3>
      <p>Strict CSP, zero <code>innerHTML</code>, cross-origin redirect blocking, secret-redacting logs, mode-600 configuration, lossless schema migration, and <code>NSWindowSharingType::None</code> so Glance itself stays out of screen captures.</p>
    </td>
  </tr>
</table>

---

## How it works

<div align="center">
  <img src="docs/assets/pipeline.svg" alt="Glance pipeline: capture, local OCR, streaming translation, memory loop" width="100%" />
</div>

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for module boundaries, persistence, and concurrency design.

---

## Quick start

### Prerequisites

- macOS **11+**
- Xcode Command Line Tools
- Rust toolchain
- Tauri CLI v2

### Build from source

```bash
xcode-select --install
cargo install tauri-cli --version "^2" --locked

git clone https://github.com/lyinet/glance.git
cd glance
./scripts/package-check.sh --bundle
open src-tauri/target/release/bundle/macos/Glance.app
```

For development:

```bash
cd src-tauri
cargo tauri dev
```

You can also inspect [Releases](https://github.com/lyinet/glance/releases) or [Tags](https://github.com/lyinet/glance/tags). The current source line is **v0.99.0 Release Candidate**.

### First run in two steps

1. **Configure a model endpoint.** When setup or Screen Recording permission is incomplete, Glance opens its two-step onboarding card. Enter an OpenAI-compatible endpoint, model, and API key. Local Ollama or LM Studio endpoints may leave the key empty.

2. **Allow Screen Recording.** Choose **打开系统设置** in Step 2. Glance first registers itself with macOS TCC, then opens **System Settings → Privacy & Security → Screen & System Audio Recording**. If Glance still does not appear, choose **定位 Glance.app**, add it with the **+** button in System Settings, enable it, and restart Glance.

Configuration lives in `~/Library/Application Support/Glance/`; `config.json` is mode 600 and API keys live only in the macOS Keychain.

---

## Shortcuts

<details>
<summary><strong>Open the full shortcut table</strong></summary>

| Action | Default shortcut |
|---|---|
| Capture translate / clipboard translate / Live Lens | <kbd>⌘⇧1</kbd> / <kbd>⌘⇧2</kbd> / <kbd>⌘⇧3</kbd> |
| Main / Lexicon / Echo / History views | <kbd>⌘1</kbd> / <kbd>⌘2</kbd> / <kbd>⌘3</kbd> / <kbd>⌘4</kbd> |
| Settings / Lexicon / Explain / Speak source | <kbd>⌘,</kbd> / <kbd>⌘B</kbd> / <kbd>⌘E</kbd> / <kbd>⌘S</kbd> |
| Recapture / pin / copy translation | <kbd>⌘R</kbd> / <kbd>⌘P</kbd> / <kbd>⌘C</kbd> |
| Retranslate edited source | <kbd>⌘↩</kbd> |
| Search in Lexicon | <kbd>⌘F</kbd> |
| Echo reveal / navigate / grade | <kbd>Space</kbd> / <kbd>←→</kbd> / <kbd>1–4</kbd> |
| Live Lens monitor switching | <kbd>Tab</kbd> on multi-monitor setups |
| Layered escape | <kbd>Esc</kbd>: overlay → sentence → main view → hide |

</details>

## Project map

<details>
<summary><strong>Open the source map</strong></summary>

```text
src-tauri/src/
  main.rs       tray, hotkeys, windows, event pipeline, Tauri commands
  config.rs     schema, profiles, endpoint validation, Keychain accounts
  storage.rs    atomic persistence, schema detection/migration, backups
  cache.rs      LRU translation cache
  capture.rs    interactive capture, temp-file guard, clipboard
  ocr.rs        Apple Vision OCR through objc2-vision
  textproc.rs   OCR line joining, dictionary detection, edit distance
  translate.rs  streaming SSE, retry/cancel/timeout, error taxonomy
  lens.rs       Live Lens capture → OCR → dedupe → translate loop
  lexicon.rs    entries, SM-2 review, streaks, import/export
  history.rs    pinned/searchable translation history
  platform.rs   window placement, permissions, clipboard, frontmost app
  logging.rs    rotating logs, secret redaction, diagnostics
ui/             vanilla HTML/CSS/JS; no framework, no build step
tests/          Node tests for helpers and static security contracts
scripts/        verify.sh and package-check.sh quality gates
docs/           ARCHITECTURE.md · RELEASE.md · assets/
```

</details>

---

## Development

```bash
# Version sync, cargo check, clippy -D warnings, Rust tests, Node tests
./scripts/verify.sh

# Bundle build and audit: plist, icons, linkage, metadata, ad-hoc bundle signature
./scripts/package-check.sh --bundle
```

Current quality baseline:

- **273 Rust tests + 67 Node tests = 340 automated checks**
- Zero warnings under `cargo clippy --all-targets -- -D warnings`
- Dynamic linking restricted to `/System/Library` and `/usr/lib`
- Bundle verification checks `Identifier=app.glance.translator`, bound Info.plist, and sealed resources

## Documentation

- [CHANGELOG.md](CHANGELOG.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/RELEASE.md](docs/RELEASE.md)

---

<div align="center">
  <strong>Understand the moment. Remember what you meet.</strong><br/>
  <sub>Glance · Rust + Tauri 2 · Apple Vision OCR · BYOK</sub>
</div>
