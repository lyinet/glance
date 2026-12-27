<div align="center">

<img src="docs/assets/hero.zh-TW.svg" alt="Glance 瞥譯在 macOS 上框選海邊畫面中的英文，顯示中文譯文，並標出第三次遇見的 beacon。" width="100%" />

[简体中文](README.md) · [English](README.en.md) · **繁體中文簡介**

[![MIT 授權條款](https://img.shields.io/badge/License-MIT-1E9E5A?style=for-the-badge)](LICENSE)

</div>

# Glance 瞥譯

Glance 是 macOS 選單列上的翻譯工具。框選影片字幕、圖片或 PDF 中的文字，Apple Vision 會先在本機辨識，再將文字交給你設定的模型翻譯。查過的單字會存進「遇見本」，下次遇見時就能重溫當初的例句。

## 快速上手

首次啟動預設使用英文。在 **Settings → Interface language** 選擇 **English**、**简体中文** 或 **繁體中文**，按 **Save** 後立即生效，重新啟動後保留。翻譯目標與文字辨識語言可分別設定。

1. 在 macOS 11 或更新版本上，按[英文建置指南](README.en.md#build-from-source)或[簡體中文指南](README.md#快速上手)建置應用程式。
2. 設定相容於 OpenAI 的端點與模型，測試連線。在系統設定中允許螢幕錄製，然後重新啟動 Glance。
3. 按 ⌘⇧1 框選翻譯，或按 ⌘⇧2 翻譯剪貼簿內容。在主視窗按 ⌘B 開啟遇見本。

完整功能與快捷鍵請參閱[英文版](README.en.md#features)或[簡體中文版](README.md#核心特性)。

## 快取效能測試

在儲存庫根目錄執行 `./scripts/bench-cache.sh`，即可比較工作區與 `d9e68f2fa6ff` 的快取效能。可用第一個參數指定其他本機 Git 版本。只需 Git、Bash 和 `rustc`。

測試預填 512 筆資料，讓兩個版本交替讀取相同的鍵，統計**每批平均單次耗時**的 p50 和 p95，單位為奈秒。未命中另列，不計 OCR、網路請求與畫面繪製。

## 辨識效能與發佈檢查

執行 `./scripts/bench-recognition.sh`，比較 OCR 合併文字行與字幕去重的耗時。基準版本預設為 `5295cc07c75d`，也能用第一個參數指定本機版本。先核對輸出一致，再交替測量 3 × 101 批，報告每批平均單次耗時的 p50 和 p95，單位為奈秒。不計螢幕擷取、Vision 辨識、翻譯與繪製。

[macOS CI 與簽章檢查草案](docs/ci/README.md)尚未啟用。發佈檢查僅以唯讀方式驗證已簽署且附有公證票證的應用程式。

## 授權條款

Glance 採用 [MIT 授權條款](LICENSE)。著作權所有 © 2026 lyinet。
