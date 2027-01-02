// v0.9.3 起：非测试构建里裸 `.unwrap()` / `.expect()` 是 clippy 警告，
// `verify.sh` 的 `-D warnings` 会把它挡下来——生产路径零 panic
// （release 是 panic=abort，任何 panic 都是整崩）。
// 测试代码（#[cfg(test)] 与 e2e_tests.rs）不受此约束。
#![cfg_attr(not(test), warn(clippy::unwrap_used, clippy::expect_used))]

mod cache;
mod capture;
mod capture_bench;
mod hotkey_bench;
mod hotkeys;
mod config;
mod dictionary;
mod flashcards;
mod ui_language;
mod history;
mod lens;
mod lexicon;
use lexicon::wordbook;
use lexicon::review_reminder;
mod logging;
mod ocr;
mod platform;
mod reminder_clock;
mod selection;
mod settings;
mod storage;
mod textproc;
mod translate;
mod translation_request;
mod updates;
mod window_policy;

#[cfg(test)]
mod e2e_tests;
#[cfg(test)]
mod panic_audit;

use config::Config;
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewWindow, WindowEvent};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use translation_request::{Mode, TranslationCache};
use window_policy::{CaptureStart, WindowPolicy};

const CACHE_CAP: usize = 512;

#[derive(Clone)]
struct TrayItems {
    capture: MenuItem<tauri::Wry>,
    clipboard: MenuItem<tauri::Wry>,
    lens: MenuItem<tauri::Wry>,
    book: MenuItem<tauri::Wry>,
    review: MenuItem<tauri::Wry>,
    settings: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

#[derive(Default)]
struct UpdateSession {
    client: Option<reqwest::Client>,
    cache: updates::ReleaseCache,
}

pub struct AppState {
    // A translation holds an immutable snapshot. Edits detach the old snapshot
    // and its cached prefix, even when no request is currently in flight.
    pub config: Mutex<Arc<Config>>,
    /// 每次新请求 +1，旧的流式请求看到编号变了就自动停止
    generation: AtomicU64,
    window_policy: WindowPolicy,
    capture_bench: Option<Mutex<capture_bench::Bench>>,
    hotkey_bench: Option<Mutex<hotkey_bench::Bench>>,
    pub cache: Mutex<TranslationCache>,
    update_session: tokio::sync::Mutex<UpdateSession>,
    dictionary: tokio::sync::Mutex<Option<Arc<dictionary::Loaded>>>,
    pub lexicon: Mutex<lexicon::Lexicon>,
    reminders: Mutex<review_reminder::Store>,
    pending_wordbook: Mutex<wordbook::Pending>,
    /// 最近一次截图时的前台应用（遇见本记录「在哪里遇见」）
    last_app: Mutex<String>,
    pub lens: lens::LensState,
    history: Mutex<history::History>,
    tray_items: Mutex<Option<TrayItems>>,
    active_hotkeys: Mutex<Vec<hotkeys::Binding<Shortcut>>>,
    hotkey_recording: AtomicU32,
    hotkey_errors: Mutex<Vec<String>>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum UiEvent<'a> {
    Recognizing { id: u64 },
    Source {
        id: u64,
        text: String,
        mode: &'static str,
        ocr_ms: Option<u64>, // None 是剪贴板或点词，Some(0) 仍是一次截图
        detected_language: Option<&'static str>,
        app: String,
        capture_bench: bool,
    },
    Delta { id: u64, text: String },
    Retranslating { id: u64 },
    Done {
        id: u64,
        // Local lookups already have the whole reply. Streams send it via Delta.
        #[serde(skip_serializing_if = "Option::is_none")]
        local_text: Option<&'a str>,
        ms: u64,
        cached: bool,
        from_history: bool,
        from_dictionary: bool,
        target_lang: &'static str,
    },
    Error { id: u64, message: String },
    /// 屏幕上出现了遇见本里的老朋友
    Hits { id: u64, hits: Vec<lexicon::Hit> },
    /// 新词收进遇见本
    Collected { id: u64, word: String, encounters: u32, is_new: bool },
}

fn emit(app: &AppHandle, ev: UiEvent<'_>) {
    let _ = app.emit_to("main", "glance", ev);
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

/// 在鼠标附近弹出窗口。用光标所在显示器的真实 work_area 定位——
/// macOS 上它已排除菜单栏、刘海安全区和任意边缘的 Dock，
/// 浮窗永远不会藏到系统 UI 底下（几何计算见 platform::place_near_cursor）。
fn show_near_cursor(app: &AppHandle) {
    let Some(win) = main_window(app) else { return };
    // Keep a visible pinned result where the user placed it across lookups.
    if app.state::<AppState>().window_policy.is_pinned() && focus_visible(&win) {
        return;
    }
    if let (Ok(cursor), Ok(size)) = (app.cursor_position(), win.outer_size()) {
        let monitor = win.available_monitors().ok().and_then(|ms| {
            ms.into_iter().find(|m| {
                let p = m.position();
                let s = m.size();
                cursor.x >= p.x as f64
                    && cursor.x < (p.x + s.width as i32) as f64
                    && cursor.y >= p.y as f64
                    && cursor.y < (p.y + s.height as i32) as f64
            })
        });
        let (mut x, mut y) = (cursor.x as i32 + 16, cursor.y as i32 + 16);
        if let Some(m) = monitor {
            let wa = m.work_area();
            let pad = (12.0 * m.scale_factor()) as i32;
            (x, y) = platform::place_near_cursor(
                (cursor.x as i32, cursor.y as i32),
                (size.width as i32, size.height as i32),
                platform::WorkArea {
                    x: wa.position.x,
                    y: wa.position.y,
                    w: wa.size.width as i32,
                    h: wa.size.height as i32,
                },
                pad,
            );
        }
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }
    let _ = win.show();
    let _ = win.set_focus();
}

fn hide(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.hide();
    }
}

fn show_on_main(app: &AppHandle) {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || show_near_cursor(&a));
}

/// 已有实例被再次启动（或用户又点了一次图标）：把主窗口唤到眼前。
/// 窗口藏着就挪到鼠标附近亮相；已经开着就只抢焦点，不打断它现在的位置。
fn focus_main(app: &AppHandle) {
    if !main_window(app).as_ref().is_some_and(focus_visible) {
        show_near_cursor(app);
    }
}

fn focus_visible(win: &WebviewWindow) -> bool {
    if !win.is_visible().unwrap_or(false) {
        return false;
    }
    let _ = win.unminimize();
    let _ = win.set_focus();
    true
}

fn dictionary_dir() -> Result<std::path::PathBuf, dictionary::LoadError> {
    std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_absolute())
        .map(|p| p.join("Library/Application Support/Glance/dictionaries"))
        .ok_or(dictionary::LoadError::Unreadable)
}

impl AppState {
    // Serialize the first read and explicit reloads. Cache missing/bad files too,
    // so a normal lookup never polls disk. Readers retain an immutable snapshot.
    async fn dictionary_pack(&self, reload: bool) -> Arc<dictionary::Loaded> {
        let mut slot = self.dictionary.lock().await;
        if !reload {
            if let Some(loaded) = slot.as_ref() {
                return Arc::clone(loaded);
            }
        }
        let loaded = tauri::async_runtime::spawn_blocking(|| {
            dictionary::Pack::load(&dictionary_dir()?.join("dictionary.tsv"))
        })
        .await
        .unwrap_or(Err(dictionary::LoadError::Unreadable));
        let loaded = Arc::new(loaded);
        *slot = Some(Arc::clone(&loaded));
        loaded
    }

    /// The memory lock is released before taking the history lock. Promote a
    /// cold hit while history is locked so a concurrent clear also removes it.
    fn cached_translation(
        &self,
        cfg: &Arc<Config>,
        request: &Mode,
        target: &'static str,
        text: &str,
        mode: &str,
    ) -> (u64, Option<(String, bool)>) {
        let (tag, cached) = if matches!(request, Mode::Translate) {
            self.cache.lock().lookup_translation(cfg, target, text)
        } else {
            let tag = request.cache_tag(cfg, target, text);
            (tag, self.cache.lock().get(tag, text))
        };
        if let Some(hit) = cached {
            return (tag, Some((hit, false)));
        }
        let history = self.history.lock();
        let Some(hit) = history.cached(text, mode, tag) else {
            return (tag, None);
        };
        self.cache.lock().put_borrowed(tag, text, &hit);
        (tag, Some((hit, true)))
    }

    fn invalidate_translations(&self) {
        *self.cache.lock() = TranslationCache::new(CACHE_CAP);
    }
}

fn remember_front_app(app: &AppHandle) {
    let name = platform::frontmost_app();
    if !name.is_empty() && name != "Glance" {
        *app.state::<AppState>().last_app.lock() = name;
    }
}

/// 菜单栏「回响复习（N）」和主窗口角标
pub fn refresh_review_badge(app: &AppHandle) {
    let st = app.state::<AppState>();
    let n = st.lexicon.lock().due_count();
    publish_review_badge(app, n);
}

fn publish_review_badge(app: &AppHandle, n: usize) {
    let st = app.state::<AppState>();
    let lang = ui_language::labels(&st.config.lock().ui_lang);
    let items = st.tray_items.lock().clone();
    if let Some(items) = items {
        let _ = items.review.set_text(lang.review_title(n));
    }
    if let Some(tray) = app.tray_by_id("tray") {
        let _ = tray.set_tooltip(Some(lang.tooltip(n)));
    }
    let _ = app.emit_to("main", "review-count", n);
}

/// dev 构建（debug_assertions）不写 LaunchAgent：target/debug/glance 是
/// 易变的开发产物，注册进 ~/Library/LaunchAgents 会让登录自启残留指向
/// 一个随时被 cargo clean 掉的路径。纯函数便于单测。
fn should_apply_autostart(is_debug: bool) -> bool {
    !is_debug
}

/// 应用「登录时自动启动」设置；返回是否真正写入了自启项
/// （dev 构建直接跳过并记录日志，返回 false）
fn apply_autostart(app: &AppHandle, on: bool) -> bool {
    if !should_apply_autostart(cfg!(debug_assertions)) {
        log::info!("开发构建：跳过登录自启注册（target/debug 不写 LaunchAgent）");
        return false;
    }
    let al = app.autolaunch();
    if al.is_enabled().unwrap_or(false) != on {
        let _ = if on { al.enable() } else { al.disable() };
    }
    true
}

fn auto_mode(cfg: &Config, text: &str) -> &'static str {
    if cfg.dictionary_mode && textproc::looks_like_term(text) {
        "dict"
    } else {
        "translate"
    }
}

/// 发起翻译（流式），结果通过事件推给前端
fn run_translation(app: AppHandle, id: u64, text: String, mode: &'static str, context: Option<String>) {
    // 所有原文入口（剪贴板/手动重译/OCR/查词）统一过长度闸门：
    // 误粘的几 MB 剪贴板不该悄悄发给 LLM 烧钱
    if let Err(message) = textproc::check_input_len(&text) {
        emit(&app, UiEvent::Error { id, message });
        return;
    }
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let stale = || state.generation.load(Ordering::SeqCst) != id;
        if stale() {
            return;
        }
        let cfg = Arc::clone(&state.config.lock());
        let started = Instant::now();
        // 只记模式与长度，原文和用户隐私文本不进日志
        log::info!("翻译开始 mode={mode} 字符数={}", text.chars().count());
        // "auto" 时按原文文字体系解析出具体目标语言
        let target_lang = textproc::resolve_target_lang(&text, &cfg.target_lang);
        let finish = |full: &str, provider_tag: Option<u64>| {
            if stale() {
                return;
            }
            let collect = mode == "dict" && cfg.auto_collect;
            if provider_tag.is_some() || collect {
                let app_name = state.last_app.lock().clone();
                // Only fresh provider results belong in the translation history.
                if let Some(tag) = provider_tag {
                    state.history.lock().push(history::Record {
                        source: text.clone(),
                        result: full.to_string(),
                        mode: mode.to_string(),
                        cache_tag: Some(tag),
                        app: app_name.clone(),
                        ts: lexicon::now(),
                        ..Default::default()
                    });
                }
                if collect {
                    let added = state.lexicon.lock().add(&text, full, context.as_deref(), &app_name);
                    if let Some((word, encounters, is_new)) = added {
                        emit(&app, UiEvent::Collected { id, word, encounters, is_new });
                    }
                }
            }
            if cfg.auto_copy && mode != "explain" {
                if let Err(e) = platform::clipboard_write_text(full) {
                    log::warn!("自动复制到剪贴板失败：{e}");
                }
            }
        };

        if mode == "dict" {
            let pack = state.dictionary_pack(false).await;
            if stale() {
                return;
            }
            match dictionary::resolve(&pack, target_lang, &text, cfg.offline_dictionary_only) {
                Ok(Some(hit)) => {
                    let ms = started.elapsed().as_millis() as u64;
                    logging::record_translate_ms(ms);
                    emit(&app, UiEvent::Done {
                        id, local_text: Some(hit), ms, cached: false, from_history: false,
                        from_dictionary: true, target_lang,
                    });
                    finish(hit, None);
                    return;
                }
                Err(message) => {
                    emit(&app, UiEvent::Error { id, message: message.into() });
                    return;
                }
                Ok(None) => {}
            }
        }

        let tmode = match mode {
            "dict" => translate::Mode::Dictionary { context: context.clone() },
            "explain" => translate::Mode::Explain,
            _ => translate::Mode::Translate,
        };
        // 在发送事件、写历史和访问剪贴板之前释放缓存锁。
        let (tag, cached) = state.cached_translation(&cfg, &tmode, target_lang, &text, mode);
        if let Some((hit, from_history)) = cached {
            if stale() {
                return;
            }
            log::info!("翻译命中缓存 mode={mode}");
            logging::record_translate_ms(0);
            emit(&app, UiEvent::Done {
                id, local_text: Some(&hit), ms: 0, cached: true, from_history,
                from_dictionary: false, target_lang,
            });
            finish(&hit, None);
            return;
        }

        let mut full = String::new();
        // 请求已过时（用户发起了新请求/收起窗口）就立刻停，重试也不白等
        let res = translate::stream(&cfg, &text, tmode, target_lang, translate::STREAM_TIMEOUT, &stale, |d| {
            if stale() {
                return false;
            }
            full.push_str(d);
            emit(&app, UiEvent::Delta { id, text: d.to_string() });
            true
        })
        .await;

        if state.generation.load(Ordering::SeqCst) != id {
            return;
        }
        match translate::completed(res, &full) {
            Ok(()) => {
                let ms = started.elapsed().as_millis() as u64;
                logging::record_translate_ms(ms);
                log::info!("翻译完成 mode={mode} 耗时={ms}ms");
                state.cache.lock().put_borrowed(tag, &text, &full);
                finish(&full, Some(tag));
                emit(&app, UiEvent::Done {
                    id, local_text: None, ms, cached: false, from_history: false,
                    from_dictionary: false, target_lang,
                });
            }
            Err(message) => {
                log::warn!("翻译未完成 mode={mode}");
                emit(&app, UiEvent::Error { id, message });
            }
        }
    });
}

/// 新的一段屏幕文字：通知前端 → 认出老朋友 → 翻译
fn ingest(
    app: &AppHandle,
    id: u64,
    text: String,
    ocr_ms: Option<u64>,
    detected_language: Option<&'static str>,
) {
    let state = app.state::<AppState>();
    if state.generation.load(Ordering::SeqCst) != id {
        return;
    }
    let mode = auto_mode(&state.config.lock(), &text);
    let app_name = state.last_app.lock().clone();
    let capture_bench = ocr_ms.is_some() && state.capture_bench.is_some();
    emit(app, UiEvent::Source {
        id, text: text.clone(), mode, ocr_ms, detected_language, app: app_name.clone(), capture_bench,
    });
    if capture_bench {
        return; // 仅测本地识别和首帧，跳过遇见本和翻译
    }
    let hits = state.lexicon.lock().scan(&text, &app_name);
    if !hits.is_empty() {
        let echoed = hits.iter().any(|h| h.echoed);
        emit(app, UiEvent::Hits { id, hits });
        if echoed {
            refresh_review_badge(app);
        }
    }
    run_translation(app.clone(), id, text, mode, None);
}

/// 截图 → OCR → 翻译
fn start_capture(app: &AppHandle, pressed: Option<Instant>) {
    let state = app.state::<AppState>();
    if state.hotkey_bench.is_some() && pressed.is_none() {
        return; // 快捷键基准不接受托盘或前端触发
    }
    let start = state.window_policy.begin_capture();
    if start == CaptureStart::Busy {
        return; // 已经在框选中
    }
    remember_front_app(app);
    // 先把自己藏起来，免得挡住要截的内容
    if start == CaptureStart::Hide {
        hide(app);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        // 预检屏幕录制权限：缺失时直接给出可操作引导，
        // 不让用户框选完才发现 OCR 只读到一张桌面壁纸
        if !platform::has_screen_capture_permission() {
            let _ = platform::request_screen_capture_permission();
            state.window_policy.end_capture();
            log::warn!("截图翻译被拒绝：屏幕录制权限未授权");
            let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
            show_on_main(&app);
            emit(&app, UiEvent::Error { id, message: platform::SCREEN_PERMISSION_HINT.into() });
            return;
        }
        if let (Some(pressed), Some(bench)) = (pressed, &state.hotkey_bench) {
            let sample = capture::measure_hotkey(pressed).await;
            bench.lock().record(sample);
            state.window_policy.end_capture();
            return; // 不进入 OCR、历史或翻译
        }
        let started = Instant::now();
        let shot = capture::interactive().await;
        state.window_policy.end_capture();
        let guard = match shot {
            capture::CaptureOutcome::Captured(g) => g,
            capture::CaptureOutcome::Cancelled => return, // 用户按了 Esc
            capture::CaptureOutcome::PermissionDenied => {
                log::warn!("截图失败：screencapture 提示缺少屏幕录制权限");
                let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
                show_on_main(&app);
                emit(&app, UiEvent::Error { id, message: platform::SCREEN_PERMISSION_HINT.into() });
                return;
            }
            capture::CaptureOutcome::Failed(e) => {
                log::error!("截图失败：{e}");
                let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
                show_on_main(&app);
                emit(&app, UiEvent::Error { id, message: format!("截图失败：{e}") });
                return;
            }
        };
        let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
        if let Some(bench) = &state.capture_bench {
            bench.lock().begin(id, started, platform::seconds_since_left_up(), Instant::now());
        }
        show_on_main(&app);
        emit(&app, UiEvent::Recognizing { id });

        let t0 = Instant::now();
        // guard 活到 OCR 结束：无论哪个分支离开作用域，临时 PNG 都随 Drop 删除
        let p2 = guard.path().to_path_buf();
        let languages = ocr::Languages::resolve(&state.config.lock().ocr_languages);
        let worker = app.clone();
        let recognition = tauri::async_runtime::spawn_blocking(move || {
            let lines = ocr::recognize(&p2, &languages);
            let ocr_ms = t0.elapsed().as_millis() as u64;
            logging::record_ocr_ms(ocr_ms);
            log::info!("OCR 完成 {ocr_ms} ms");
            let lines = lines?;
            if worker.state::<AppState>().generation.load(Ordering::SeqCst) != id {
                return Ok::<_, anyhow::Error>(None);
            }
            let text = textproc::merge_recognized(lines);
            let detected = if languages.automatic() {
                ocr::detected_language(&text)
            } else {
                None
            };
            Ok(Some((text, ocr_ms, detected)))
        }).await;
        if state.generation.load(Ordering::SeqCst) != id {
            return; // 合行和语言检测期间也可能被新请求取代
        }

        let (text, ocr_ms, detected) = match recognition {
            Ok(Ok(Some(result))) => result,
            Ok(Ok(None)) => return,
            Ok(Err(e)) => {
                log::warn!("OCR 识别失败: {e}");
                return emit(&app, UiEvent::Error { id, message: e.to_string() });
            }
            Err(e) => {
                log::warn!("OCR 任务失败: {e}");
                return emit(&app, UiEvent::Error { id, message: e.to_string() });
            }
        };
        if text.trim().is_empty() {
            emit(&app, UiEvent::Error {
                id,
                message: "没有识别到文字。若是第一次使用，请在「系统设置 → 隐私与安全性 → 屏幕录制」中允许 Glance。".into(),
            });
            return;
        }
        ingest(&app, id, text, Some(ocr_ms), detected);
    });
}

fn start_clipboard(app: &AppHandle) {
    remember_front_app(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
        show_on_main(&app);
        let text = match platform::clipboard_read_text() {
            Ok(t) => textproc::trim_clipboard(t),
            Err(e) => {
                log::warn!("读取剪贴板失败：{e}");
                emit(&app, UiEvent::Error { id, message: format!("读取剪贴板失败：{e}") });
                return;
            }
        };
        if text.is_empty() {
            emit(&app, UiEvent::Error { id, message: "剪贴板里没有文字".into() });
            return;
        }
        ingest(&app, id, text, None, None);
    });
}

fn open_lexicon(app: &AppHandle) {
    show_near_cursor(app);
    let _ = app.emit_to("main", "open-lexicon", ());
}

fn hotkey_values(cfg: &Config) -> [&str; 3] {
    [&cfg.hotkey_capture, &cfg.hotkey_clipboard, &cfg.hotkey_lens]
}

fn reserved_hotkeys() -> &'static [Shortcut] {
    // Compare parsed accelerators, including aliases and the macOS Command mapping.
    static RESERVED: std::sync::OnceLock<Vec<Shortcut>> = std::sync::OnceLock::new();
    RESERVED.get_or_init(|| {
        let mut keys = vec!["CommandOrControl+Q".to_string()];
        for modifier in ["CommandOrControl", "Control"] {
            for code in [
                "1", "2", "3", "4", "R", "P", "B", "E", "S", "C", "F", "Comma", "Enter",
            ] {
                keys.push(format!("{modifier}+{code}"));
            }
        }
        keys.iter().filter_map(|key| key.parse().ok()).collect()
    })
}

fn plan_hotkeys(
    cfg: &Config,
    active: &[hotkeys::Binding<Shortcut>],
) -> Result<Option<Vec<hotkeys::Binding<Shortcut>>>, String> {
    hotkeys::prepare_update(
        active,
        hotkey_values(cfg),
        |text| text.parse().ok(),
        reserved_hotkeys(),
    )
}

fn bind_hotkey(app: &AppHandle, accel: &str, which: u8) -> Result<(), String> {
    let timed = which == 0 && app.state::<AppState>().hotkey_bench.is_some();
    let recorded = accel.to_string();
    app.global_shortcut()
        .on_shortcut(accel, move |app, _sc, ev| {
            if ev.state() != ShortcutState::Pressed {
                return;
            }
            let session = app
                .state::<AppState>()
                .hotkey_recording
                .load(Ordering::Acquire);
            if session != 0 {
                let _ = app.emit_to("main", "hotkey-recorded", (session, recorded.as_str()));
                return;
            }
            match which {
                0 => start_capture(app, timed.then(Instant::now)),
                1 => start_clipboard(app),
                _ => lens::toggle(app),
            }
        })
        .map_err(|e| e.to_string())
}

fn update_tray_hotkeys(state: &AppState, active: &[hotkeys::Binding<Shortcut>]) {
    let items = state.tray_items.lock().clone();
    if let Some(items) = items {
        for (slot, item) in [items.capture, items.clipboard, items.lens]
            .iter()
            .enumerate()
        {
            let key = active
                .iter()
                .find(|b| b.slot as usize == slot)
                .map(|b| b.text.as_str());
            if item.set_accelerator(key).is_err() {
                let _ = item.set_accelerator(None::<&str>);
                log::warn!("Could not update tray accelerator for slot {slot}");
            }
        }
    }
}

fn startup_hotkeys(app: &AppHandle, cfg: &Config) {
    let state = app.state::<AppState>();
    let mut plan = hotkeys::plan(
        hotkey_values(cfg),
        |text| text.parse().ok(),
        reserved_hotkeys(),
    );
    let mut active = state.active_hotkeys.lock();
    for binding in plan.bindings {
        if bind_hotkey(app, &binding.text, binding.slot).is_ok() {
            active.push(binding);
        } else {
            plan.failures.push(format!("shortcutFailed:{}", binding.slot));
        }
    }
    if !plan.failures.is_empty() {
        log::warn!("Some global shortcuts are unavailable at startup");
    }
    *state.hotkey_errors.lock() = plan.failures;
    update_tray_hotkeys(&state, &active);
}

fn register_hotkeys<T>(
    app: &AppHandle,
    config: Config,
    persist: impl FnOnce(Config) -> Result<T, String>,
) -> Result<T, String> {
    let state = app.state::<AppState>();
    let mut active = state.active_hotkeys.lock();
    let next = plan_hotkeys(&config, &active)?;
    let changed = next.is_some();
    let result = if let Some(next) = next {
        hotkeys::apply(
            &mut active,
            next,
            |binding, bind| {
                if bind {
                    bind_hotkey(app, &binding.text, binding.slot).is_ok()
                } else {
                    app.global_shortcut()
                        .unregister(binding.text.as_str())
                        .is_ok()
                }
            },
            || persist(config),
        )
    } else {
        persist(config)
    };
    let restore_failed = matches!(&result, Err(error) if error == "hotkeyRestoreFailed");
    if result.is_ok() || restore_failed {
        let mut errors = state.hotkey_errors.lock();
        errors.clear();
        if restore_failed {
            errors.push("hotkeyRestoreFailed".into());
        }
        drop(errors);
        if changed {
            update_tray_hotkeys(&state, &active);
        }
    }
    result
}

#[tauri::command]
fn set_hotkey_recording(state: State<AppState>, session: u32, active: bool) {
    if active {
        state.hotkey_recording.store(session, Ordering::Release);
    } else {
        // A late cancellation must not stop a newer recording.
        let _ = state.hotkey_recording.compare_exchange(
            session, 0, Ordering::AcqRel, Ordering::Acquire,
        );
    }
}

#[tauri::command]
fn hotkey_status(state: State<AppState>) -> Vec<String> {
    state.hotkey_errors.lock().clone()
}

#[derive(Serialize)]
struct WindowStartupStatus {
    pinned: bool,
    hotkey_errors: Vec<String>,
}

// Both values are already in memory. Keep startup independent of config and lexicon I/O.
#[tauri::command]
fn window_startup_status(state: State<AppState>) -> WindowStartupStatus {
    WindowStartupStatus {
        pinned: state.window_policy.is_pinned(),
        hotkey_errors: hotkey_status(state),
    }
}

// ---------------- 前端调用的命令 ----------------

#[tauri::command]
fn get_config(state: State<AppState>) -> Config {
    state.config.lock().as_ref().clone()
}

// Child windows only need the interface language.
#[tauri::command]
fn get_ui_lang(state: State<AppState>) -> String {
    state.config.lock().ui_lang.clone()
}

fn update_ui_language(app: &AppHandle, lang: &ui_language::Labels) {
    let items = app.state::<AppState>().tray_items.lock().clone();
    if let Some(items) = items {
        let _ = items.capture.set_text(lang.capture);
        let _ = items.clipboard.set_text(lang.clipboard);
        let _ = items.lens.set_text(lang.lens);
        let _ = items.book.set_text(lang.book);
        let _ = items.settings.set_text(lang.settings);
        let _ = items.quit.set_text(lang.quit);
    }
    if let Some(lens) = app.get_webview_window("lens") {
        let _ = lens.set_title(lang.lens_title);
    }
    refresh_review_badge(app);
    let _ = app.emit("ui-language", lang.code);
}

#[tauri::command]
fn save_config(app: AppHandle, state: State<AppState>, mut config: Config) -> Result<(), String> {
    // 语言字段统一收敛成代码；快捷键先确认能注册上，失败就不把坏配置写进磁盘/内存
    config.normalize();
    {
        // 前端看不到非激活方案的 Key（序列化时被跳过）：提交回来的空 Key
        // 不能当真，用内存里的旧 Key 回填；激活方案的 Key 以表单为准
        let cur = state.config.lock();
        for p in &mut config.profiles {
            if p.api_key.is_empty() {
                if let Some(old) = cur.profiles.iter().find(|o| o.id == p.id) {
                    p.api_key = old.api_key.clone();
                }
            }
        }
    }
    // 表单编辑的是顶层字段：回写进激活方案，再镜像回来保持一致
    config.commit_active_profile();
    config.sync_active_profile();
    // 接口地址安全门：所有方案（含未激活的）都要过校验，非本机明文 HTTP
    // 必须显式勾选「允许非本机 HTTP」才放行
    for p in &config.profiles {
        config::validate_endpoint_url(&p.base_url, config.allow_insecure_http)?;
    }
    config::validate_endpoint_url(&config.base_url, config.allow_insecure_http)?;
    let lang = ui_language::labels(&config.ui_lang);
    let autostart = config.launch_at_login;
    let history_limit = config.history_limit;
    let language_changed = register_hotkeys(&app, config, |mut config| {
        let mut current = state.config.lock();
        // Read the latest Lens edits under the same lock as the write.
        settings::preserve_appearance(&mut config, &current);
        config.save().map_err(|e| e.to_string())?;
        let changed = current.ui_lang != config.ui_lang;
        state.window_policy.set_hide_on_blur(config.hide_on_blur);
        *current = Arc::new(config);
        Ok(changed)
    })?;
    apply_autostart(&app, autostart);
    state.history.lock().set_limit(history_limit);
    if language_changed {
        update_ui_language(&app, lang);
    }
    Ok(())
}

#[tauri::command]
fn export_settings(state: State<AppState>) -> Result<String, String> {
    let prefs = settings::Preferences::from(state.config.lock().as_ref());
    let requested = std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(std::path::PathBuf::from)
        .ok_or("missingHome")?
        .join("Downloads")
        .join(format!(
            "Glance-settings-{}.json",
            lexicon::timestamp_utc(lexicon::now())
        ));
    let path = storage::atomic_write_unique(&requested, &prefs.encode()?, true)
        .map_err(|_| "settingsExportFailed")?;
    let _ = std::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&path)
        .spawn();
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
fn preview_settings(
    state: State<AppState>,
    json_content: String,
) -> Result<settings::Preview, String> {
    let incoming = settings::Preferences::decode(&json_content)?;
    let current = settings::Preferences::from(state.config.lock().as_ref());
    Ok(settings::Preview { current, incoming })
}

#[tauri::command]
fn preview_settings_reset(state: State<AppState>) -> settings::Preview {
    settings::Preview::reset(&state.config.lock())
}

#[tauri::command]
fn import_settings(
    app: AppHandle,
    state: State<AppState>,
    preview: settings::Preview,
) -> Result<(), String> {
    let (language, appearance) = {
        let mut cfg = state.config.lock();
        let old_lang = cfg.ui_lang.clone();
        let mut old = cfg.lens_prefs();
        preview.apply(Arc::make_mut(&mut cfg))?;
        state.window_policy.set_hide_on_blur(cfg.hide_on_blur);
        let prefs = cfg.lens_prefs();
        old.interval_ms = prefs.interval_ms;
        (
            (old_lang != cfg.ui_lang).then(|| ui_language::labels(&cfg.ui_lang)),
            (old != prefs).then_some(prefs),
        )
    };
    if let Some(lang) = language {
        update_ui_language(&app, lang);
    }
    if let Some(prefs) = appearance {
        let _ = app.emit_to("lens", "lens-prefs", prefs);
    }
    Ok(())
}

/// 切换激活的模型方案，返回切换后的完整配置视图
#[tauri::command]
fn switch_profile(state: State<AppState>, id: String) -> Result<Config, String> {
    let mut cfg = state.config.lock();
    if !Arc::make_mut(&mut cfg).switch_active(&id) {
        return Err("找不到这个模型方案".into());
    }
    cfg.save().map_err(|e| e.to_string())?;
    logging::register_secret(&cfg.api_key);
    log::info!("已切换模型方案 profile={}", cfg.active_profile_id);
    Ok(cfg.as_ref().clone())
}

/// 删除模型方案：最后一个方案不可删；返回删除后的完整配置视图
#[tauri::command]
fn delete_profile(state: State<AppState>, id: String) -> Result<Config, String> {
    let mut cfg = state.config.lock();
    let removed = Arc::make_mut(&mut cfg).remove_profile(&id)?;
    config::delete_profile_key(&removed);
    cfg.save().map_err(|e| e.to_string())?;
    log::info!("已删除模型方案 profile={removed}，当前激活 {}", cfg.active_profile_id);
    Ok(cfg.as_ref().clone())
}

#[tauri::command]
fn retranslate(app: AppHandle, state: State<AppState>, text: String, mode: Option<String>, context: Option<String>) -> u64 {
    let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let mode: &'static str = match mode.as_deref() {
        Some("dict") => "dict",
        Some("explain") => "explain",
        Some("translate") => "translate",
        _ => auto_mode(&state.config.lock(), &text),
    };
    // A memory hit may finish before the invoke promise resolves.
    emit(&app, UiEvent::Retranslating { id });
    run_translation(app, id, text, mode, context);
    id
}

#[tauri::command]
fn cancel(state: State<AppState>) {
    state.generation.fetch_add(1, Ordering::SeqCst);
}

#[tauri::command]
fn capture_now(app: AppHandle) {
    start_capture(&app, None);
}

#[tauri::command]
fn capture_source_frame(state: State<AppState>, id: u64) {
    let frame = Instant::now();
    if let Some(bench) = &state.capture_bench {
        let mut bench = bench.lock();
        if state.generation.load(Ordering::SeqCst) == id {
            bench.finish(id, frame);
        }
    }
}

/// 屏幕录制权限只读预检：true = 已授权（非 macOS 平台恒 true，只查不弹窗）
#[tauri::command]
fn check_screen_permission() -> bool {
    platform::has_screen_capture_permission()
}

/// 一键直达「系统设置 → 隐私与安全性 → 屏幕录制」面板
#[tauri::command]
fn open_screen_permission_settings() -> Result<(), String> {
    platform::open_screen_recording_settings().map_err(|e| e.to_string())
}

/// 在 Finder 中定位 Glance.app，便于用户手动把它加进系统权限列表
#[tauri::command]
fn reveal_app_in_finder() -> Result<(), String> {
    platform::reveal_app_in_finder().map_err(|e| e.to_string())
}

#[tauri::command]
fn copy(text: String) -> Result<(), String> {
    platform::clipboard_write_text(&text).map_err(|e| e.to_string())
}

#[tauri::command]
fn hide_window(app: AppHandle, state: State<AppState>) {
    // 收起窗口时取消还在流的翻译，免得后台白烧 token
    state.generation.fetch_add(1, Ordering::SeqCst);
    // 顺手把 scan 攒下的遇见落盘（节流延迟的数据不能丢）
    state.lexicon.lock().flush_now();
    hide(&app);
}

#[tauri::command]
fn is_pinned(state: State<AppState>) -> bool {
    state.window_policy.is_pinned()
}

#[tauri::command]
async fn set_pinned(app: AppHandle, pinned: bool) -> Result<(), &'static str> {
    // Serialize the native change and the policy update on the same thread
    // as focus notifications. A failed dispatch must also reach the button.
    let (tx, rx) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let state = handle.state::<AppState>();
        let result = state.window_policy.set_pinned(pinned, |value| {
            let win = main_window(&handle).ok_or("pinFailed")?;
            platform::set_main_pinned(&win, value)
        });
        let _ = tx.send(result);
    })
    .map_err(|_| "pinFailed")?;
    rx.await.map_err(|_| "pinFailed")?
}

/// 测连的核心探测：与 Tauri 状态解耦，E2E 测试直接复用同一链路
async fn probe_connection(config: &Config) -> Result<String, String> {
    config::validate_endpoint_url(&config.base_url, config.allow_insecure_http)?;
    let t = Instant::now();
    let mut out = String::new();
    let lang = textproc::resolve_target_lang("Hello, world!", &config.target_lang);
    translate::stream(config, "Hello, world!", translate::Mode::Translate, lang, Duration::from_secs(15), || false, |d| {
        out.push_str(d);
        true
    })
    .await
    .map_err(|e| logging::redact_secrets(&e.to_string()))?;
    let lang = ui_language::labels(&config.ui_lang);
    Ok(format!("{} · {} ms · {}", lang.connected, t.elapsed().as_millis(), out.trim()))
}

#[tauri::command]
async fn test_connection(_state: State<'_, AppState>, config: Config) -> Result<String, String> {
    probe_connection(&config).await
}

#[tauri::command]
fn lexicon_list(state: State<AppState>) -> Vec<lexicon::Entry> {
    state.lexicon.lock().list()
}

#[tauri::command]
fn lexicon_words(state: State<AppState>) -> Vec<String> {
    state.lexicon.lock().words()
}

#[tauri::command]
fn window_focus_snapshot(state: State<AppState>, revision: Option<u64>) -> lexicon::FocusSnapshot {
    state.lexicon.lock().focus_snapshot(revision)
}

#[tauri::command]
fn lexicon_delete(app: AppHandle, state: State<AppState>, word: String) -> Result<(), String> {
    state.lexicon.lock().remove(&word).map_err(|_| "lexDeleteFailed".to_string())?;
    refresh_review_badge(&app);
    Ok(())
}

#[tauri::command]
fn lexicon_batch_tag(
    state: State<AppState>,
    words: Vec<String>,
    tag: String,
    remove: bool,
) -> Result<lexicon::TagReport, String> {
    state.lexicon.lock().batch_tag(&words, &tag, remove).map_err(str::to_owned)
}

/// 用户编辑词条：释义/笔记/标签/星标/归档一次写全
#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn lexicon_update(
    app: AppHandle,
    state: State<AppState>,
    word: String,
    gloss: String,
    note: String,
    tags: Vec<String>,
    starred: bool,
    archived: bool,
) -> Result<lexicon::Entry, String> {
    let e = state
        .lexicon
        .lock()
        .update_entry(&word, &gloss, &note, &tags, starred, archived)
        .ok_or_else(|| "这个词不在遇见本里".to_string())?;
    refresh_review_badge(&app);
    Ok(e)
}

#[tauri::command]
fn lexicon_toggle_star(state: State<AppState>, word: String) -> Result<lexicon::Entry, String> {
    state
        .lexicon
        .lock()
        .toggle_star(&word)
        .ok_or_else(|| "这个词不在遇见本里".to_string())
}

#[tauri::command]
fn lexicon_toggle_archive(app: AppHandle, state: State<AppState>, word: String) -> Result<lexicon::Entry, String> {
    let e = state
        .lexicon
        .lock()
        .toggle_archive(&word)
        .ok_or_else(|| "这个词不在遇见本里".to_string())?;
    refresh_review_badge(&app);
    Ok(e)
}

fn write_wordbook(
    state: State<'_, AppState>,
    name: &str,
    write: impl FnOnce(&lexicon::Lexicon, &std::path::Path) -> Result<std::path::PathBuf, wordbook::Error>,
) -> Result<String, wordbook::Error> {
    write_download(name, |path| write(&state.lexicon.lock(), path))
}

fn write_download(
    name: &str,
    write: impl FnOnce(&std::path::Path) -> Result<std::path::PathBuf, wordbook::Error>,
) -> Result<String, wordbook::Error> {
    let requested = std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(std::path::PathBuf::from)
        .ok_or(wordbook::Error::Export)?
        .join("Downloads")
        .join(name);
    let path = write(&requested)?;
    let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(&path).spawn();
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
async fn lexicon_export(state: State<'_, AppState>) -> Result<String, wordbook::Error> {
    write_wordbook(state, "Glance-遇见本.csv", |book, path| {
        book.export_csv(path).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn lexicon_export_tsv(
    state: State<'_, AppState>,
    options: Option<lexicon::AnkiExportOptions>,
) -> Result<String, wordbook::Error> {
    let options = options.unwrap_or_default();
    write_wordbook(state, "Glance-遇见本-Anki.tsv", move |book, path| {
        book.export_tsv_with_options(path, options)
    })
}

#[tauri::command]
async fn lexicon_export_selected_tsv(
    state: State<'_, AppState>,
    words: Vec<String>,
    options: Option<lexicon::AnkiExportOptions>,
) -> Result<String, wordbook::Error> {
    let options = options.unwrap_or_default();
    write_wordbook(state, "Glance-遇见本-Anki-selected.tsv", |book, path| {
        book.export_tsv_for_words_with_options(path, &words, options)
    })
}

#[tauri::command]
async fn lexicon_export_tag_tsv(
    state: State<'_, AppState>,
    tag: String,
    options: Option<lexicon::AnkiExportOptions>,
) -> Result<String, wordbook::Error> {
    let options = options.unwrap_or_default();
    write_wordbook(state, "Glance-遇见本-Anki-tag.tsv", |book, path| {
        book.export_tsv_for_tag_with_options(path, &tag, options)
    })
}

#[tauri::command]
async fn lexicon_export_json(state: State<'_, AppState>) -> Result<String, wordbook::Error> {
    write_wordbook(state, "Glance-wordbook.json", lexicon::Lexicon::export_json)
}

#[tauri::command]
async fn preview_wordbook(
    state: State<'_, AppState>,
    content: String,
) -> Result<wordbook::FilePreview, wordbook::Error> {
    let id = state.pending_wordbook.lock().begin();
    if !content.trim_start_matches('\u{feff}').trim_start().starts_with('{') {
        let parsed = wordbook::ParsedTable::parse(&content)?;
        let table = parsed.plan(&state.lexicon.lock());
        return state.pending_wordbook.lock().finish_table(id, table);
    }
    let batch = wordbook::Batch::decode(&content)?;
    let report = batch.preview(&state.lexicon.lock());
    state.pending_wordbook.lock().finish(id, batch, report).map(wordbook::FilePreview::Classic)
}

#[tauri::command]
async fn preview_pasted_words(
    state: State<'_, AppState>,
    content: String,
) -> Result<wordbook::PastePreview, wordbook::Error> {
    let id = state.pending_wordbook.lock().begin();
    let mut paste = wordbook::Paste::parse(&content)?;
    paste.exclude_existing(&state.lexicon.lock());
    paste.finish(&mut state.pending_wordbook.lock(), id)
}

#[tauri::command]
fn pasted_words_page(
    state: State<'_, AppState>,
    id: u64,
    offset: usize,
) -> Result<Vec<wordbook::Sample>, wordbook::Error> {
    state.pending_wordbook.lock().paste_page(id, offset)
}

#[tauri::command]
fn discard_wordbook(state: State<'_, AppState>, id: u64) {
    let mut pending = state.pending_wordbook.lock();
    let _ = pending.take_import(id);
    let _ = pending.take_merge(id);
}

#[tauri::command]
async fn preview_wordbook_merge(
    state: State<'_, AppState>, first: Option<String>, second: String,
) -> Result<wordbook::merge::Preview, wordbook::Error> {
    let id = state.pending_wordbook.lock().begin();
    let inputs = wordbook::merge::Inputs::decode(first.as_deref(), &second)?;
    let plan = inputs.plan(&state.lexicon.lock())?;
    state.pending_wordbook.lock().finish_merge(id, plan)
}

#[tauri::command]
fn wordbook_merge_page(
    state: State<AppState>, id: u64, offset: usize,
) -> Result<Vec<wordbook::merge::Row>, wordbook::Error> {
    state.pending_wordbook.lock().merge_page(id, offset)
}

#[tauri::command]
async fn apply_wordbook_merge(
    app: AppHandle, state: State<'_, AppState>, id: u64,
    policy: wordbook::merge::Policy, overrides: Vec<(usize, wordbook::merge::Policy)>,
) -> Result<wordbook::FileReport, wordbook::Error> {
    let plan = state.pending_wordbook.lock().take_merge(id)?;
    let report = plan.apply(&mut state.lexicon.lock(), policy, overrides)?;
    if report.added + report.merged > 0 {
        state.invalidate_translations();
        refresh_review_badge(&app);
    }
    Ok(report)
}

#[tauri::command]
async fn import_wordbook(
    app: AppHandle,
    state: State<'_, AppState>,
    id: u64,
    merge: Option<bool>,
) -> Result<wordbook::FileReport, wordbook::Error> {
    let batch = state.pending_wordbook.lock().take_import(id)?;
    let report = batch.apply(&mut state.lexicon.lock(), merge.unwrap_or(false))?;
    if report.added + report.merged > 0 {
        state.invalidate_translations();
    }
    if report.added > 0 {
        refresh_review_badge(&app);
    }
    Ok(report)
}

#[tauri::command]
fn wordbook_import_history(state: State<AppState>) -> Vec<wordbook::imports::Info> {
    state.lexicon.lock().import_history()
}

#[tauri::command]
fn wordbook_import_details(
    state: State<AppState>, id: u64, offset: usize,
) -> Result<wordbook::imports::Details, wordbook::Error> {
    state.lexicon.lock().import_details(id, offset)
}

#[tauri::command]
async fn preview_import_undo(
    state: State<'_, AppState>, id: u64,
) -> Result<wordbook::imports::UndoPreview, wordbook::Error> {
    state.lexicon.lock().preview_import_undo(id)
}

#[tauri::command]
async fn undo_wordbook_import(
    app: AppHandle, state: State<'_, AppState>, id: u64, revision: String,
) -> Result<wordbook::imports::Impact, wordbook::Error> {
    let result = state.lexicon.lock().undo_import(id, &revision)?;
    state.invalidate_translations();
    refresh_review_badge(&app);
    Ok(result)
}

#[tauri::command]
async fn export_wordbook_backup(state: State<'_, AppState>) -> Result<String, wordbook::backup::Error> {
    let data = state.lexicon.lock().backup_json()?;
    let name = format!("Glance-wordbook-backup-{}.json", lexicon::timestamp_utc(lexicon::now()));
    write_download(&name, |path| {
        storage::atomic_write_unique(path, &data, true).map_err(|_| wordbook::Error::Export)
    }).map_err(|_| wordbook::backup::Error::Save)
}

#[tauri::command]
async fn preview_wordbook_backup(
    state: State<'_, AppState>, content: String,
) -> Result<Option<wordbook::backup::Preview>, wordbook::backup::Error> {
    state.lexicon.lock().preview_restore(&content)
}

#[tauri::command]
async fn restore_wordbook_backup(
    app: AppHandle, state: State<'_, AppState>, content: String,
    mode: wordbook::backup::Mode, expected: String, current: String,
) -> Result<wordbook::backup::Report, wordbook::backup::Error> {
    let report = state.lexicon.lock().restore_backup(&content, mode, &expected, &current)?;
    if report.added + report.updated + report.plans_applied > 0 {
        state.invalidate_translations();
        refresh_review_badge(&app);
    }
    Ok(report)
}

/// 全量备份：遇见本 + 历史 + 递归剥离密钥后的设置，原子写进下载目录
#[tauri::command]
fn export_backup(state: State<AppState>) -> Result<String, String> {
    let mut settings_safe = serde_json::to_value(state.config.lock().as_ref()).map_err(|e| e.to_string())?;
    lexicon::strip_secrets(&mut settings_safe);
    let bundle = lexicon::BackupBundle {
        app: "Glance".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        exported_at: lexicon::now(),
        schema_version: storage::CURRENT_SCHEMA_VERSION,
        lexicon: state.lexicon.lock().list(),
        history: state.history.lock().list(),
        settings_safe,
    };
    let home = std::env::var_os("HOME").map(std::path::PathBuf::from).ok_or("找不到用户目录")?;
    let path = home
        .join("Downloads")
        .join(format!("glance-backup-{}.json", lexicon::timestamp_utc(bundle.exported_at)));
    let json = serde_json::to_vec_pretty(&bundle).map_err(|e| e.to_string())?;
    crate::storage::atomic_write(&path, &json, false).map_err(|e| e.to_string())?;
    log::info!("已导出备份 {}", path.display());
    let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(&path).spawn();
    Ok(path.to_string_lossy().into_owned())
}

/// 恢复备份：解析校验 → 给现有 lexicon/history 留档 → 合并（默认）或覆盖 → 原子落盘
#[tauri::command]
fn import_backup(
    app: AppHandle,
    state: State<AppState>,
    json_content: String,
    merge: Option<bool>,
) -> Result<lexicon::ImportReport, String> {
    // 先完整解析：坏文件在这里就报错，不碰任何现有数据
    let bundle = lexicon::parse_backup(&json_content)?;
    let merge = merge.unwrap_or(true);
    // 动手前把当前数据文件留档成 *.pre-import.<ts>.bak
    let ts = lexicon::now();
    for p in [state.lexicon.lock().file_path(), state.history.lock().file_path()] {
        if p.exists() {
            let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let bak = p.with_file_name(format!("{name}.pre-import.{ts}.bak"));
            if let Err(e) = std::fs::copy(&p, &bak) {
                log::warn!("恢复前留档 {} 失败：{e}", bak.display());
            }
        }
    }
    let (lexicon_added, lexicon_updated) = state.lexicon.lock().import_entries(bundle.lexicon, merge);
    let history_added = state.history.lock().import_records(bundle.history, merge);
    state.invalidate_translations();
    refresh_review_badge(&app);
    log::info!("备份恢复完成 merge={merge} 词条新增{lexicon_added} 更新{lexicon_updated} 历史新增{history_added}");
    Ok(lexicon::ImportReport { lexicon_added, lexicon_updated, history_added })
}

#[tauri::command]
fn echo_round(state: State<AppState>) -> lexicon::ReviewRound {
    state.lexicon.lock().review_round()
}

#[tauri::command]
fn wrong_book(state: State<AppState>) -> Vec<lexicon::FocusBookItem> {
    state.lexicon.lock().focused_book(lexicon::ReviewFocus::Wrong)
}

#[tauri::command]
fn wrong_round(state: State<AppState>) -> lexicon::ReviewRound {
    state.lexicon.lock().focused_round(lexicon::ReviewFocus::Wrong)
}

#[tauri::command]
fn leech_plan(state: State<AppState>) -> Vec<lexicon::leech::Item> {
    state.lexicon.lock().leech_plan()
}

#[tauri::command]
fn leech_edit(
    app: AppHandle, state: State<AppState>, check: lexicon::leech::Item, action: lexicon::leech::Action,
) -> Result<lexicon::leech::Item, &'static str> {
    let item = state.lexicon.lock().leech_edit(check, action)?;
    refresh_review_badge(&app);
    Ok(item)
}

#[tauri::command]
fn cause_round(state: State<AppState>, words: Vec<String>) -> lexicon::cause_practice::Batch {
    state.lexicon.lock().cause_round(words)
}

#[tauri::command]
fn cause_review_grade(
    app: AppHandle, state: State<AppState>, word: String, grade: String, check: lexicon::ReviewMarker,
) -> Result<lexicon::EchoStats, String> {
    let grade = lexicon::ReviewGrade::parse(&grade).ok_or("reviewSaveFailed")?;
    let stats = state.lexicon.lock().cause_grade(&word, grade, check)
        .map_err(|err| grade_error(err, "reviewChanged"))?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

#[tauri::command]
fn leech_round(state: State<AppState>) -> lexicon::ReviewRound {
    state.lexicon.lock().leech_round()
}

#[tauri::command]
fn leech_review_grade(
    app: AppHandle, state: State<AppState>, word: String, grade: String, check: lexicon::ReviewMarker,
) -> Result<lexicon::EchoStats, String> {
    let grade = lexicon::ReviewGrade::parse(&grade).ok_or("reviewSaveFailed")?;
    let stats = state.lexicon.lock().leech_grade(&word, grade, check)
        .map_err(|err| grade_error(err, "leechChanged"))?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

#[tauri::command]
fn stubborn_book(state: State<AppState>) -> Vec<lexicon::FocusBookItem> {
    state.lexicon.lock().focused_book(lexicon::ReviewFocus::Stubborn)
}

#[tauri::command]
fn stubborn_round(state: State<AppState>) -> lexicon::ReviewRound {
    state.lexicon.lock().focused_round(lexicon::ReviewFocus::Stubborn)
}

#[tauri::command]
fn repeat_book(state: State<AppState>) -> Vec<lexicon::FocusBookItem> {
    state.lexicon.lock().focused_book(lexicon::ReviewFocus::Repeat)
}

#[tauri::command]
fn repeat_round(state: State<AppState>) -> lexicon::ReviewRound {
    state.lexicon.lock().focused_round(lexicon::ReviewFocus::Repeat)
}

#[tauri::command]
fn repeat_review_grade(
    app: AppHandle, state: State<AppState>, word: String, grade: String, check: lexicon::RepeatCheck,
) -> Result<lexicon::EchoStats, String> {
    let grade = lexicon::ReviewGrade::parse(&grade).ok_or("reviewSaveFailed")?;
    let stats = state.lexicon.lock().grade_repeat(&word, grade, check)
        .map_err(|err| grade_error(err, "repeatChanged"))?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

#[tauri::command]
fn echo_today(state: State<AppState>) -> lexicon::TodayQueue {
    state.lexicon.lock().today_queue()
}

#[tauri::command]
fn review_decks(state: State<AppState>) -> Vec<lexicon::review_decks::Deck> {
    state.lexicon.lock().review_decks()
}

#[tauri::command]
fn save_review_deck(
    state: State<AppState>, previous: Option<lexicon::review_decks::Deck>, deck: Option<lexicon::review_decks::Deck>,
) -> Result<Vec<lexicon::review_decks::Deck>, &'static str> {
    state.lexicon.lock().save_review_deck(previous, deck)
}

#[tauri::command]
fn preview_review_deck(
    state: State<AppState>, filter: lexicon::review_decks::Filter,
) -> Result<lexicon::review_decks::Counts, &'static str> {
    state.lexicon.lock().preview_review_deck(filter)
}

#[tauri::command]
fn echo_deck(
    state: State<AppState>, deck: lexicon::review_decks::Deck,
) -> Result<lexicon::review_decks::Session, &'static str> {
    state.lexicon.lock().deck_session(&deck)
}

#[tauri::command]
fn echo_deck_grade(
    app: AppHandle, state: State<AppState>, word: String, grade: String,
    deck: lexicon::review_decks::Deck, check: lexicon::ReviewMarker,
) -> Result<lexicon::EchoStats, &'static str> {
    let grade = lexicon::ReviewGrade::parse(&grade).ok_or("reviewSaveFailed")?;
    let stats = state.lexicon.lock().grade_deck(&word, grade, deck, check)
        .map_err(|err| grade_error(err, "deckCardChanged"))?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

#[tauri::command]
fn word_parts(state: State<AppState>) -> lexicon::word_parts::Overview {
    state.lexicon.lock().word_parts()
}

#[tauri::command]
fn word_part_detail(
    state: State<AppState>, part: String,
) -> Result<lexicon::word_parts::Detail, &'static str> {
    state.lexicon.lock().word_part_detail(&part).ok_or("partsChanged")
}

#[tauri::command]
fn grade_word_part(
    app: AppHandle, state: State<AppState>, part: String,
    card: lexicon::word_parts::Card, remembered: bool,
) -> Result<lexicon::EchoStats, &'static str> {
    let stats = state.lexicon.lock().grade_word_part(&part, card, remembered)
        .map_err(|err| grade_error(err, "partsChanged"))?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

#[tauri::command]
fn listening_round(
    state: State<AppState>, mode: lexicon::listening::Mode,
) -> lexicon::listening::Round {
    state.lexicon.lock().listening_round(mode)
}

#[tauri::command]
fn listening_playback(
    state: State<AppState>, id: String, index: usize, speed: lexicon::listening::Speed,
) -> Result<lexicon::listening::Playback, &'static str> {
    state.lexicon.lock().listening_playback(&id, index, speed)
}

#[tauri::command]
fn answer_listening(
    app: AppHandle, state: State<AppState>, id: String, index: usize, choice: usize,
) -> Result<lexicon::listening::Receipt, &'static str> {
    let receipt = state.lexicon.lock().answer_listening(&id, index, choice)?;
    if !receipt.correct {
        let due = state.lexicon.lock().due_count();
        publish_review_badge(&app, due);
    }
    Ok(receipt)
}

#[tauri::command]
fn collocation_round(
    state: State<AppState>, level: lexicon::collocations::Level,
) -> lexicon::collocations::Round {
    state.lexicon.lock().collocation_round(level)
}

#[tauri::command]
fn answer_collocation(
    app: AppHandle, state: State<AppState>, id: String, index: usize, choice: usize,
) -> Result<lexicon::collocations::Receipt, &'static str> {
    let receipt = state.lexicon.lock().answer_collocation(&id, index, choice)?;
    if !receipt.correct {
        let due = state.lexicon.lock().due_count();
        publish_review_badge(&app, due);
    }
    Ok(receipt)
}

#[tauri::command]
fn spelling_race_overview(state: State<AppState>) -> lexicon::spelling_race::Overview {
    state.lexicon.lock().spelling_race_overview()
}

#[tauri::command]
fn start_spelling_race(
    state: State<AppState>, level: lexicon::spelling_race::Level,
) -> Result<lexicon::spelling_race::Start, &'static str> {
    state.lexicon.lock().start_spelling_race(level)
}

#[tauri::command]
fn answer_spelling_race(
    app: AppHandle, state: State<AppState>, id: String, index: usize, answer: Option<String>,
) -> Result<lexicon::spelling_race::Step, &'static str> {
    let step = state.lexicon.lock().answer_spelling_race(&id, index, answer.as_deref())?;
    if step.finished.is_some() {
        let due = state.lexicon.lock().due_count();
        publish_review_badge(&app, due);
    }
    Ok(step)
}

#[tauri::command]
fn sentence_round(state: State<AppState>) -> lexicon::sentence_practice::Round {
    state.lexicon.lock().sentence_round()
}

#[tauri::command]
fn answer_sentence(
    app: AppHandle, state: State<AppState>, check: lexicon::sentence_practice::Check, answer: String,
) -> Result<lexicon::sentence_practice::Receipt, &'static str> {
    let receipt = state.lexicon.lock().answer_sentence(check, &answer)?;
    publish_review_badge(&app, receipt.stats.due_count);
    Ok(receipt)
}

#[tauri::command]
fn echo_focus_session(
    state: State<AppState>, start: bool,
) -> Result<lexicon::review_focus::Session, &'static str> {
    state.lexicon.lock().focus_session(start)
}

#[tauri::command]
fn echo_tag(state: State<AppState>, tag: String) -> lexicon::TodayQueue {
    state.lexicon.lock().tag_queue(&tag)
}

#[tauri::command]
fn echo_overdue_round(
    state: State<AppState>,
    items: Vec<(String, u64)>,
    before: u64,
    tag: Option<String>,
) -> Result<lexicon::ReviewRound, &'static str> {
    state.lexicon.lock().overdue_round(&items, before, tag.as_deref()).map_err(|_| "reviewChanged")
}

#[tauri::command]
fn echo_weak(state: State<AppState>) -> lexicon::WeakQueue {
    state.lexicon.lock().weak_queue()
}

#[tauri::command]
fn lexicon_due(state: State<AppState>) -> Vec<lexicon::Entry> {
    state.lexicon.lock().due(30)
}

#[tauri::command]
fn lexicon_review(app: AppHandle, state: State<AppState>, word: String, remembered: bool) -> Option<lexicon::EchoStats> {
    let r = state.lexicon.lock().review(&word, remembered);
    refresh_review_badge(&app);
    r
}

fn grade_error(err: lexicon::GradeError, stale: &'static str) -> &'static str {
    match err {
        lexicon::GradeError::Stale => stale,
        lexicon::GradeError::Save => "reviewSaveFailed",
        lexicon::GradeError::NewLimit => "planNewReached",
        lexicon::GradeError::ReviewLimit => "planReviewReached",
    }
}

/// 回响 v2：四档评分（again/hard/good/easy）→ SM-2 排程 → 返回最新学习统计
#[tauri::command]
fn echo_review_grade(
    app: AppHandle,
    state: State<AppState>,
    word: String,
    grade: String,
    overdue: Option<lexicon::OverdueCheck>,
    dictation: Option<lexicon::dictation::Completion>,
) -> Result<lexicon::EchoStats, String> {
    let g = lexicon::ReviewGrade::parse(&grade).ok_or_else(|| format!("无效的回响评分 {grade}"))?;
    let stale = if dictation.is_some() { "dictationChanged" } else { "reviewChanged" };
    let result = {
        let mut book = state.lexicon.lock();
        match (overdue, dictation) {
            (Some(check), None) => book.grade_overdue(&word, g, &check),
            (None, Some(input)) => book.grade_dictation(&word, g, false, input),
            (None, None) => book.grade_due(&word, g),
            (Some(_), Some(_)) => Err(lexicon::GradeError::Stale),
        }
    };
    let s = result.map_err(|err| grade_error(err, stale))?;
    publish_review_badge(&app, s.due_count);
    Ok(s)
}

#[tauri::command]
fn echo_undo_grade(
    app: AppHandle, state: State<AppState>, word: String, undo_id: String,
) -> Result<lexicon::EchoStats, String> {
    let stats = state.lexicon.lock().undo_grade(&word, &undo_id).map_err(|err| match err {
        lexicon::GradeError::Save => "reviewUndoFailed",
        _ => "reviewUndoStale",
    })?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

fn grade_focused(
    app: AppHandle,
    state: State<AppState>,
    focus: lexicon::ReviewFocus,
    word: String,
    grade: String,
) -> Result<lexicon::EchoStats, String> {
    let g = lexicon::ReviewGrade::parse(&grade).ok_or("reviewSaveFailed")?;
    let stale = match focus {
        lexicon::ReviewFocus::Wrong => "wrongChanged",
        lexicon::ReviewFocus::Stubborn => "stubbornChanged",
        lexicon::ReviewFocus::Repeat => "repeatChanged",
    };
    let s = state.lexicon.lock().grade_focused(focus, &word, g).map_err(|err| grade_error(err, stale))?;
    publish_review_badge(&app, s.due_count);
    Ok(s)
}

#[tauri::command]
fn wrong_review_grade(
    app: AppHandle, state: State<AppState>, word: String, grade: String,
    dictation: Option<lexicon::dictation::Completion>,
) -> Result<lexicon::EchoStats, String> {
    let Some(input) = dictation else {
        return grade_focused(app, state, lexicon::ReviewFocus::Wrong, word, grade);
    };
    let g = lexicon::ReviewGrade::parse(&grade).ok_or("reviewSaveFailed")?;
    let stats = state.lexicon.lock().grade_dictation(&word, g, true, input)
        .map_err(|err| grade_error(err, "dictationChanged"))?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

#[tauri::command]
fn finish_skipped_dictation(state: State<AppState>, dictation: lexicon::dictation::Completion) -> Result<(), String> {
    state.lexicon.lock().finish_skipped_dictation(dictation)
        .map_err(|err| grade_error(err, "dictationChanged").to_owned())
}

#[tauri::command]
fn dictation_training_round(state: State<AppState>) -> lexicon::dictation::training::Round {
    state.lexicon.lock().dictation_training_round()
}

#[tauri::command]
fn finish_dictation_training(
    app: AppHandle, state: State<AppState>, check: lexicon::dictation::training::Check,
    dictation: lexicon::dictation::Completion,
) -> Result<lexicon::dictation::training::Receipt, String> {
    let receipt = state.lexicon.lock().finish_dictation_training(check, dictation)
        .map_err(|err| grade_error(err, "dictationChanged"))?;
    publish_review_badge(&app, receipt.stats.due_count);
    Ok(receipt)
}

#[tauri::command]
fn queue_dictation_words(
    state: State<AppState>, latest: String, words: Vec<lexicon::dictation::Candidate>,
) -> Result<lexicon::dictation::Report, String> {
    state.lexicon.lock().queue_dictation_words(&latest, &words).map_err(|err| match err {
        lexicon::GradeError::Save => "dictationQueueFailed".to_owned(),
        _ => "dictationQueueChanged".to_owned(),
    })
}

#[tauri::command]
fn stubborn_review_grade(
    app: AppHandle,
    state: State<AppState>,
    word: String,
    grade: String,
) -> Result<lexicon::EchoStats, String> {
    grade_focused(app, state, lexicon::ReviewFocus::Stubborn, word, grade)
}

#[tauri::command]
fn tag_plans(state: State<AppState>) -> Vec<lexicon::TagPlanProgress> {
    state.lexicon.lock().tag_plans()
}

#[tauri::command]
fn review_workload(state: State<AppState>) -> lexicon::review_load::HomeForecast {
    state.lexicon.lock().review_workload()
}

#[tauri::command]
fn review_reminder(
    state: State<AppState>, draft: Option<review_reminder::Plan>,
) -> Result<review_reminder::Preview, &'static str> {
    let store = state.reminders.lock();
    let mut book = state.lexicon.lock();
    store.preview(draft, reminder_clock::local(lexicon::now())?, &mut book)
}

#[tauri::command]
fn save_review_reminder(
    state: State<AppState>, plan: review_reminder::Plan,
) -> Result<review_reminder::Preview, &'static str> {
    let mut store = state.reminders.lock();
    let clock = reminder_clock::local(lexicon::now())?;
    store.save(plan, clock)?;
    store.preview(None, clock, &mut state.lexicon.lock())
}

fn take_review_reminder(state: &AppState) -> Result<Option<review_reminder::Notice>, &'static str> {
    let mut store = state.reminders.lock();
    if !store.enabled() {
        return Ok(None);
    }
    let mut book = state.lexicon.lock();
    store.poll(reminder_clock::local(lexicon::now())?, &mut book)
}

async fn check_review_reminder(app: &AppHandle) {
    let state = app.state::<AppState>();
    let notice = match take_review_reminder(&state) {
        Ok(Some(notice)) => notice,
        Ok(None) => return,
        Err(_) => {
            log::warn!("Could not check or record the review reminder");
            return;
        }
    };
    let _ = app.emit_to("main", "review-reminder", notice);
    let labels = ui_language::labels(&state.config.lock().ui_lang);
    // Fixed AppleScript. Pass only localized labels and counts as arguments.
    // The in-app notice remains available if macOS suppresses notifications.
    let mut command = tokio::process::Command::new("/usr/bin/osascript");
    command.kill_on_drop(true)
        .arg("-e")
        .arg("on run argv\ndisplay notification (item 1 of argv) with title (item 2 of argv)\nend run")
        .arg(labels.reminder_body(notice.due, notice.goal))
        .arg(labels.reminder_title());
    let sent = tokio::time::timeout(Duration::from_secs(5), command.output()).await;
    if !matches!(sent, Ok(Ok(output)) if output.status.success()) {
        log::warn!("Could not post the macOS review reminder");
    }
}

#[tauri::command]
fn exam_plan(state: State<AppState>) -> Result<Option<lexicon::exam_plan::Schedule>, &'static str> {
    state.lexicon.lock().exam_plan(lexicon::now())
}

#[tauri::command]
fn set_exam_date(
    state: State<AppState>, date: Option<String>, target: usize,
) -> Result<Option<lexicon::exam_plan::Schedule>, &'static str> {
    state.lexicon.lock().set_exam_date(date, target, lexicon::now())
}

#[tauri::command]
fn grade_exam(
    app: AppHandle, state: State<AppState>, date: String, today: String, target: usize,
    marker: lexicon::ReviewMarker, remembered: bool,
) -> Result<lexicon::EchoStats, &'static str> {
    let stats = state.lexicon.lock().grade_exam(&date, &today, target, marker, remembered)
        .map_err(|err| grade_error(err, "examChanged"))?;
    publish_review_badge(&app, stats.due_count);
    Ok(stats)
}

#[tauri::command]
fn review_goal_forecast(
    state: State<AppState>, minutes: u32,
) -> Result<lexicon::review_planner::Forecast, &'static str> {
    state.lexicon.lock().review_goal_forecast(minutes, lexicon::now())
}

#[tauri::command]
fn apply_review_goal(
    state: State<AppState>, preview: lexicon::review_planner::Forecast,
) -> Result<lexicon::EchoStats, &'static str> {
    state.lexicon.lock().apply_review_goal(&preview, lexicon::now())
}

#[tauri::command]
fn preview_backlog(
    state: State<AppState>, limit: usize, days: usize,
) -> Result<lexicon::backlog::Preview, lexicon::backlog::Error> {
    state.lexicon.lock().preview_backlog(limit, days)
}

#[tauri::command]
fn discard_backlog(state: State<AppState>, id: String) {
    state.lexicon.lock().discard_backlog(&id);
}

#[tauri::command]
fn apply_backlog(
    app: AppHandle, state: State<AppState>, id: String,
) -> Result<usize, lexicon::backlog::Error> {
    let moved = state.lexicon.lock().apply_backlog(&id)?;
    refresh_review_badge(&app);
    Ok(moved)
}

#[tauri::command]
fn undo_backlog(
    app: AppHandle, state: State<AppState>, id: String, expected: usize,
) -> Result<lexicon::backlog::UndoSummary, lexicon::backlog::Error> {
    let result = state.lexicon.lock().undo_backlog(&id, expected)?;
    refresh_review_badge(&app);
    Ok(result)
}

#[tauri::command]
fn apply_load_suggestion(
    state: State<AppState>, tag: String, date: String, limits: lexicon::TagLimits,
    previous: Option<lexicon::TagLimits>,
) -> Result<Vec<lexicon::TagPlanProgress>, &'static str> {
    state.lexicon.lock().apply_load_suggestion(tag, date, limits, previous)
}

#[tauri::command]
fn set_tag_plan(
    state: State<AppState>, tag: String, limits: Option<lexicon::TagLimits>,
) -> Result<Vec<lexicon::TagPlanProgress>, &'static str> {
    state.lexicon.lock().set_tag_plan(tag, limits)
}

#[tauri::command]
fn review_calibration(state: State<AppState>) -> lexicon::calibration::Snapshot {
    state.lexicon.lock().review_calibration()
}

#[tauri::command]
fn set_review_calibration(
    state: State<AppState>,
    expected: lexicon::calibration::Snapshot,
    reset: bool,
) -> Result<lexicon::calibration::Snapshot, &'static str> {
    state.lexicon.lock().set_review_calibration(expected, reset)
}

#[tauri::command]
fn vocabulary_stats(state: State<AppState>) -> lexicon::VocabularyStats {
    state.lexicon.lock().vocabulary_stats()
}

#[tauri::command]
async fn export_mastered_json(json: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered.json", |path| {
        lexicon::export_mastered_json(path, &json).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_mastered_json_compact(json: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered-compact.json", |path| {
        lexicon::export_mastered_json_compact(path, &json).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_mastered_csv(csv: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered.csv", |path| {
        lexicon::export_mastered_csv(path, &csv).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_mastered_csv_rows(csv: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered-rows.csv", |path| {
        lexicon::export_mastered_csv_rows(path, &csv).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_mastered_tsv(tsv: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered.tsv", |path| {
        lexicon::export_mastered_tsv(path, &tsv).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_mastered_plain_text(text: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered.txt", |path| {
        lexicon::export_mastered_plain_text(path, &text).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_mastered_markdown_list(markdown: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered-list.md", |path| {
        lexicon::export_mastered_markdown_list(path, &markdown).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_mastered_markdown(markdown: String) -> Result<String, wordbook::Error> {
    write_download("Glance-mastered.md", |path| {
        lexicon::export_mastered_markdown(path, &markdown).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_review_stats(rows: Vec<[String; 9]>) -> Result<String, wordbook::Error> {
    write_download("Glance-review-stats.csv", |path| {
        lexicon::export_review_stats_csv(path, &rows).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
fn review_queue_meanings(
    state: State<'_, AppState>,
    words: Vec<String>,
    due: Vec<u64>,
    as_of: u64,
    tag: Option<String>,
) -> Result<Vec<String>, wordbook::Error> {
    state.lexicon.lock().queue_meanings(&words, &due, as_of, tag.as_deref())
}

#[tauri::command]
fn review_queue_anki_tsv(
    state: State<'_, AppState>,
    words: Vec<String>,
    due: Vec<u64>,
    as_of: u64,
) -> Result<String, wordbook::Error> {
    state.lexicon.lock().queue_anki_tsv(&words, &due, as_of)
}

#[tauri::command]
fn review_weak_meanings(
    state: State<'_, AppState>,
    snapshot: lexicon::WeakSnapshot,
) -> Result<Vec<String>, wordbook::Error> {
    state.lexicon.lock().weak_meanings(&snapshot)
}

#[tauri::command]
fn review_weak_anki_tsv(
    state: State<'_, AppState>,
    snapshot: lexicon::WeakSnapshot,
) -> Result<String, wordbook::Error> {
    state.lexicon.lock().weak_anki_tsv(&snapshot)
}

#[tauri::command]
fn review_overdue_anki_tsv(
    state: State<'_, AppState>,
    words: Vec<String>,
    due: Vec<u64>,
    as_of: u64,
    before: u64,
) -> Result<String, wordbook::Error> {
    state.lexicon.lock().overdue_anki_tsv(&words, &due, as_of, before)
}

#[tauri::command]
fn review_tomorrow_anki_tsv(
    state: State<'_, AppState>,
    words: Vec<String>,
    due: Vec<u64>,
) -> Result<String, wordbook::Error> {
    state.lexicon.lock().local_queue_anki_tsv(&words, &due)
}

#[tauri::command]
fn review_upcoming_queue(state: State<'_, AppState>, start: u64, end: u64) -> Vec<(String, u64)> {
    // Keep meanings, examples and tags out of the stats preview.
    state.lexicon.lock().upcoming_entries(start, end)
        .map(|e| (e.word.clone(), e.due))
        .collect()
}

#[tauri::command]
fn review_upcoming_anki_tsv(
    state: State<'_, AppState>,
    words: Vec<String>,
    due: Vec<u64>,
    start: u64,
    end: u64,
) -> Result<String, wordbook::Error> {
    state.lexicon.lock().upcoming_anki_tsv(&words, &due, start, end)
}

#[tauri::command]
async fn export_review_flashcards(
    state: State<'_, AppState>,
    words: Vec<String>,
    as_of: u64,
    tag: Option<String>,
    lang: String,
    labels: [String; 3],
) -> Result<String, wordbook::Error> {
    let date = lexicon::day_key(as_of);
    let (name, html) = {
        let book = state.lexicon.lock();
        let entries = book.queue_export_entries(&words, as_of, tag.as_deref())?;
        let cards = entries.into_iter().map(|e| flashcards::Card {
            word: &e.word,
            gloss: &e.gloss,
            definition: &e.definition,
            example: e.sightings.iter().rev()
                .map(|s| s.sentence.trim())
                .find(|s| !s.is_empty())
                .unwrap_or_default(),
        });
        flashcards::render(&date, &lang, &labels, cards)
    };
    write_download(&name, |path| {
        storage::atomic_write_unique(path, html.as_bytes(), true).map_err(|_| wordbook::Error::Export)
    })
}

#[tauri::command]
async fn export_review_calendar(ics: String) -> Result<String, wordbook::Error> {
    write_download("Glance-review-calendar.ics", |path| {
        lexicon::export_review_calendar_ics(path, &ics).map_err(|_| wordbook::Error::Export)
    })
}

/// 回响顶栏胶囊数据：今日进度 / 连续天数 / 掌握分布 / 到期数
#[tauri::command]
fn echo_stats(state: State<AppState>) -> lexicon::EchoStats {
    state.lexicon.lock().echo_stats()
}

/// 四档评分各自的下次间隔预览（天），给评分按钮做下标
#[tauri::command]
fn echo_preview(state: State<AppState>, word: String) -> Result<lexicon::IntervalPreview, String> {
    state
        .lexicon
        .lock()
        .preview(&word)
        .ok_or_else(|| "这个词不在遇见本里".to_string())
}

/// 每日复习目标（收敛 5..=100），返回最新学习统计
/// Serialize the snapshot and the sidecar update with other Wordbook changes.
#[tauri::command]
fn achievement_wall(
    state: State<AppState>, articles: Vec<String>,
) -> Result<lexicon::achievements::Wall, &'static str> {
    state.lexicon.lock().achievement_wall(articles, lexicon::now())
}

#[tauri::command]
fn check_in_calendar(
    state: State<AppState>, month: Option<String>,
) -> Result<lexicon::check_ins::Calendar, &'static str> {
    state.lexicon.lock().check_in_calendar(month.as_deref(), lexicon::now())
}

#[tauri::command]
fn make_up_check_in(
    state: State<AppState>, date: String, today: String,
) -> Result<lexicon::check_ins::Calendar, &'static str> {
    state.lexicon.lock().make_up_check_in(&date, &today, lexicon::now())
}

#[tauri::command]
fn echo_set_goal(state: State<AppState>, goal: u32) -> Result<lexicon::EchoStats, String> {
    state.lexicon.lock().set_goal(goal).map_err(|_| "reviewGoalFailed".to_string())
}

/// 遇见周报 v2：遇见/重逢、连续天数、掌握分布、来源应用与高频词
#[tauri::command]
fn weekly_stats(state: State<AppState>) -> lexicon::WeeklyReport {
    state.lexicon.lock().weekly_stats()
}

#[tauri::command]
fn review_count(state: State<AppState>) -> usize {
    state.lexicon.lock().due_count()
}

#[tauri::command]
fn history_list(state: State<AppState>) -> history::Snapshot {
    state.history.lock().snapshot()
}

/// 导出当前历史搜索结果为 CSV，保留原文、译文、模式、来源和固定状态。
#[tauri::command]
fn history_export(
    state: State<AppState>,
    selection: history::Selection,
) -> Result<String, String> {
    let home = std::env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(std::path::PathBuf::from)
        .ok_or("missingHome")?;
    let timestamp = lexicon::timestamp_utc(lexicon::now());
    let requested = home
        .join("Downloads")
        .join(format!("Glance-history-{timestamp}.csv"));
    let path = state.history.lock().export_csv(&requested, &selection)?;
    let _ = std::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(&path)
        .spawn();
    Ok(path.to_string_lossy().into_owned())
}

/// One validated snapshot and at most one durable write for the whole selection.
#[tauri::command]
fn history_batch(
    state: State<AppState>,
    selection: history::Selection,
    action: history::Action,
) -> Result<history::BatchResult, String> {
    let mut history = state.history.lock();
    let report = history.batch(&selection, action)?;
    if report.removed > 0 {
        state.invalidate_translations();
    }
    Ok(report)
}

/// Only the selected token may leave the reader. Do not trigger the result
/// window's auto-collect, history, clipboard or stream events.
#[tauri::command]
async fn reading_lookup(state: State<'_, AppState>, word: String) -> Result<String, &'static str> {
    let word = lexicon::reading::term(&word)?;
    let cfg = Arc::clone(&state.config.lock());
    let target = textproc::resolve_target_lang(&word, &cfg.target_lang);
    let pack = state.dictionary_pack(false).await;
    if let Some(hit) = dictionary::resolve(&pack, target, &word, cfg.offline_dictionary_only)? {
        return Ok(hit.to_owned());
    }
    let mode = translate::Mode::Dictionary { context: None };
    let (tag, cached) = state.cached_translation(&cfg, &mode, target, &word, "dict");
    if let Some((hit, _)) = cached {
        return Ok(hit);
    }
    let mut result = String::new();
    let end = translate::stream(&cfg, &word, mode, target, translate::STREAM_TIMEOUT, || false, |delta| {
        result.push_str(delta);
        true
    }).await;
    translate::completed(end, &result).map_err(|_| "readerLookupFailed")?;
    state.cache.lock().put_borrowed(tag, &word, &result);
    Ok(result)
}

/// The quiz can consult the local pack, never a translation provider or history.
#[tauri::command]
async fn reading_quiz_glosses(
    state: State<'_, AppState>, words: Vec<String>,
) -> Vec<(String, String)> {
    let cfg = Arc::clone(&state.config.lock());
    let pack = state.dictionary_pack(false).await;
    let Ok(pack) = pack.as_ref() else { return Vec::new() };
    words.into_iter().take(512).filter_map(|raw| {
        let word = lexicon::reading::term(&raw).ok()?;
        let target = textproc::resolve_target_lang(&word, &cfg.target_lang);
        let definition = pack.lookup(target, &word)?;
        Some((word, definition.chars().take(500).collect()))
    }).collect()
}

#[tauri::command]
fn queue_confusion_miss(
    handle: AppHandle, state: State<AppState>,
    target: lexicon::confusion::Word, other: lexicon::confusion::Word,
) -> Result<[lexicon::ReviewMarker; 2], &'static str> {
    let result = state.lexicon.lock().queue_confusion_miss(target, other)?;
    refresh_review_badge(&handle);
    Ok(result)
}

#[tauri::command]
fn queue_writing_miss(
    handle: AppHandle, state: State<AppState>, marker: lexicon::ReviewMarker,
) -> Result<lexicon::ReviewMarker, &'static str> {
    let result = state.lexicon.lock().queue_writing_miss(marker)?;
    refresh_review_badge(&handle);
    Ok(result)
}

#[tauri::command]
fn queue_reading_miss(
    handle: AppHandle, state: State<AppState>, miss: lexicon::reading::QuizMiss,
) -> Result<lexicon::reading::Addition, &'static str> {
    let result = state.lexicon.lock().queue_reading_miss(miss)?;
    refresh_review_badge(&handle);
    Ok(result)
}

#[tauri::command]
fn add_reading_word(
    handle: AppHandle,
    state: State<AppState>,
    word: String,
    definition: String,
    sentence: String,
) -> Result<lexicon::reading::Addition, &'static str> {
    let result = state.lexicon.lock().add_reading_word(&word, &definition, &sentence)?;
    if result.added {
        refresh_review_badge(&handle);
    }
    Ok(result)
}

/// 手动收词：结果页「收词」按钮——划词选中的短语或短原文直接进遇见本
#[tauri::command]
fn lexicon_add_manual(
    handle: AppHandle,
    state: State<AppState>,
    word: String,
    gloss: String,
    sentence: String,
    app: String,
) -> Result<lexicon::Entry, String> {
    let e = state.lexicon.lock().add_manual(&word, &gloss, &sentence, &app)?;
    refresh_review_badge(&handle);
    log::info!("手动收词已入遇见本");
    Ok(e)
}

/// 「遇见周报」保存结果：copied 告诉前端图片是否真的进了剪贴板，别对用户撒谎
#[derive(Serialize)]
struct SaveReportResult {
    path: String,
    copied: bool,
}

/// 周报 PNG 解码上限：前端 canvas 导出的报告图再大也到不了 10 MiB
const MAX_REPORT_BYTES: usize = 10 * 1024 * 1024;
const PNG_MAGIC: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// 解码并校验周报 PNG：
/// - base64 体积先挡（≈原文 ×4/3），超限负载不解码、不分配
/// - 解码后再查一次真实大小
/// - 必须是合法的 PNG（8 字节魔数），别的内容不许写盘/进剪贴板
fn decode_validated_png(png_base64: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let b64 = png_base64.split(',').next_back().unwrap_or_default();
    let limit_msg = || format!("报告图片超过 {} MiB 上限", MAX_REPORT_BYTES / 1024 / 1024);
    if b64.len() > MAX_REPORT_BYTES / 3 * 4 + 8 {
        return Err(limit_msg());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_REPORT_BYTES {
        return Err(limit_msg());
    }
    if bytes.len() < PNG_MAGIC.len() || bytes[..PNG_MAGIC.len()] != PNG_MAGIC {
        return Err("报告数据不是有效的 PNG 图片".into());
    }
    Ok(bytes)
}

/// 保存「遇见周报」图片到下载文件夹，并复制到剪贴板，方便直接发朋友圈/小红书
#[tauri::command]
fn save_report(png_base64: String, date: String) -> Result<SaveReportResult, String> {
    let bytes = decode_validated_png(&png_base64)?;
    let home = std::env::var_os("HOME").map(std::path::PathBuf::from).ok_or("找不到用户目录")?;
    let date: String = date.chars().filter(|c| c.is_ascii_digit() || *c == '-').take(10).collect();
    let path = home.join("Downloads").join(format!("Glance-遇见周报-{date}.png"));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    // 文件已落盘；复制进剪贴板失败时如实上报，由前端提示用户
    let copied = platform::clipboard_write_png(&bytes).is_ok();
    let _ = std::process::Command::new("/usr/bin/open").arg("-R").arg(&path).spawn();
    Ok(SaveReportResult { path: path.to_string_lossy().into_owned(), copied })
}

/// 设置页「诊断与日志」面板的数据
#[derive(Serialize)]
struct DiagnosticsSummary {
    version: &'static str,
    /// 本机数据文件的模式版本（v0.8.5 起 config/lexicon/history 带 schema_version）
    schema_version: u32,
    log_path: String,
    last_ocr_ms: Option<u64>,
    last_translate_ms: Option<u64>,
    total_translations: u64,
    last_error: Option<String>,
    corrupt_backups: Vec<String>,
    /// 最近日志行（已脱敏），最新在尾部
    recent_logs: Vec<String>,
}

#[tauri::command]
fn get_diagnostics() -> DiagnosticsSummary {
    let d = logging::snapshot();
    DiagnosticsSummary {
        version: env!("CARGO_PKG_VERSION"),
        schema_version: storage::CURRENT_SCHEMA_VERSION,
        log_path: logging::log_path().to_string_lossy().into_owned(),
        last_ocr_ms: d.last_ocr_ms,
        last_translate_ms: d.last_translate_ms,
        total_translations: d.total_translations,
        last_error: d.last_error,
        corrupt_backups: d.corrupt_backups,
        recent_logs: d.lines.into_iter().collect(),
    }
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum DictionaryStatus {
    Ready { count: usize },
    Missing,
    Unreadable,
    Empty,
    TooLarge,
    Invalid { line: usize },
}

#[tauri::command]
async fn dictionary_status(state: State<'_, AppState>, reload: bool) -> Result<DictionaryStatus, ()> {
    use dictionary::LoadError;
    Ok(match state.dictionary_pack(reload).await.as_ref() {
        Ok(pack) => DictionaryStatus::Ready { count: pack.count() },
        Err(LoadError::Missing) => DictionaryStatus::Missing,
        Err(LoadError::Unreadable) => DictionaryStatus::Unreadable,
        Err(LoadError::Empty) => DictionaryStatus::Empty,
        Err(LoadError::TooLarge) => DictionaryStatus::TooLarge,
        Err(LoadError::Invalid(line)) => DictionaryStatus::Invalid { line: *line },
    })
}

#[tauri::command]
fn open_dictionary_dir() -> Result<(), ()> {
    let dir = dictionary_dir().map_err(|_| ())?;
    std::fs::create_dir_all(&dir).map_err(|_| ())?;
    std::process::Command::new("/usr/bin/open")
        .arg(dir)
        .spawn()
        .map(|_| ())
        .map_err(|_| ())
}

/// Manual check only. Never reuse the translation client, its headers or its settings.
#[tauri::command]
async fn check_for_updates(
    state: State<'_, AppState>,
) -> Result<updates::VersionCheck, updates::CheckError> {
    use reqwest::header::{ACCEPT, CACHE_CONTROL, ETAG, IF_NONE_MATCH};
    use updates::{CheckError, ReleaseResponse};
    let mut session = state.update_session.lock().await;
    let UpdateSession { client, cache } = &mut *session;
    // Build on the first manual check. Failed builds leave the next click free to retry.
    let client = match client {
        Some(client) => client,
        None => client.insert(
            reqwest::Client::builder()
                .user_agent("Glance")
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(10))
                .pool_max_idle_per_host(1)
                .build()
                .map_err(|_| CheckError::Network)?,
        ),
    };
    let mut request = client
        .get(updates::LATEST_RELEASE)
        .header(ACCEPT, "application/vnd.github+json");
    if let Some(tag) = cache.validator() {
        request = request.header(IF_NONE_MATCH, tag);
    }
    let mut response = request.send().await.map_err(|_| CheckError::Network)?;
    let headers = response.headers();
    let values = headers.get_all(ETAG);
    let mut tags = values.iter();
    let etag = match (tags.next(), tags.next()) {
        (None, _) => None,
        (Some(tag), None) => Some(tag.to_str().unwrap_or_default()),
        _ => Some(""),
    };
    let store = headers
        .get_all(CACHE_CONTROL)
        .iter()
        .all(|value| value.to_str().is_ok_and(updates::allows_storage));
    let download = match cache.begin(
        response.status().as_u16(),
        response.content_length(),
        etag,
        store,
    )? {
        ReleaseResponse::Unchanged(result) => return Ok(result),
        ReleaseResponse::Download(download) => download,
    };
    let first = response
        .chunk()
        .await
        .map_err(|_| CheckError::Network)?
        .ok_or(CheckError::Invalid)?;
    let mut body = download.start(&first)?;
    while let Some(chunk) = response.chunk().await.map_err(|_| CheckError::Network)? {
        body.append(&chunk)?;
    }
    cache.finish(body, env!("CARGO_PKG_VERSION"))
}

/// Only the fixed project page can be opened, even if a release contains other links.
#[tauri::command]
async fn open_releases() -> Result<(), ()> {
    let status = tokio::process::Command::new("/usr/bin/open")
        .arg(updates::RELEASES_PAGE)
        .status()
        .await
        .map_err(|_| ())?;
    status.success().then_some(()).ok_or(())
}

/// 在 Finder 里打开日志目录（不存在就先建好）
#[tauri::command]
fn open_log_dir() -> Result<String, String> {
    let dir = logging::ensure_log_dir().map_err(|e| e.to_string())?;
    std::process::Command::new("/usr/bin/open")
        .arg(&dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// 把诊断快照 + 最近 30 行日志复制到剪贴板（内容已全部脱敏）
#[tauri::command]
fn copy_diagnostics() -> Result<(), String> {
    let d = get_diagnostics();
    let opt = |v: Option<u64>| v.map(|n| format!("{n} ms")).unwrap_or_else(|| "—".into());
    let mut text = format!(
        "Glance 诊断信息\n版本: v{}\n数据模式: v{}\n日志: {}\n最近一次识别: {}\n最近一次翻译: {}\n累计翻译: {} 次\n最近错误: {}\n损坏备份: {}\n\n最近日志:\n",
        d.version,
        d.schema_version,
        d.log_path,
        opt(d.last_ocr_ms),
        opt(d.last_translate_ms),
        d.total_translations,
        d.last_error.as_deref().unwrap_or("无"),
        if d.corrupt_backups.is_empty() { "无".to_string() } else { d.corrupt_backups.join(", ") },
    );
    for line in d.recent_logs.iter().skip(d.recent_logs.len().saturating_sub(30)) {
        text.push_str(line);
        text.push('\n');
    }
    platform::clipboard_write_text(&text).map_err(|e| e.to_string())
}

#[tauri::command]
fn lens_toggle(app: AppHandle) {
    hide(&app);
    lens::toggle(&app);
}

#[tauri::command]
fn lens_ready(app: AppHandle, session: u64) {
    lens::ready(app, session);
}

#[tauri::command]
fn lens_region_selected(app: AppHandle, revision: u32, x: f64, y: f64, w: f64, h: f64) -> bool {
    lens::region_selected(&app, revision, selection::LogicalRect { x, y, w, h })
}

#[tauri::command]
fn lens_select_cancel(app: AppHandle) {
    lens::cancel_select(&app);
}

/// 框选遮罩上按 Tab：把遮罩挪到下一台显示器
#[tauri::command]
fn lens_selector_next_monitor(app: AppHandle, revision: u32) -> Option<lens::SelectorMeta> {
    lens::selector_next_monitor(&app, revision)
}

/// 遮罩页自检信息（显示器数量决定 Tab 提示是否出现）
#[tauri::command]
fn lens_selector_meta(app: AppHandle) -> Option<lens::SelectorMeta> {
    lens::selector_meta(&app)
}

/// 字幕镜「重框」：暂停采样 → 开遮罩重新框选 → 确认换区 / Esc 还原
#[tauri::command]
fn lens_reselect(app: AppHandle) {
    lens::reselect(&app);
}

/// 字幕镜悬浮条偏好（字号/原文开关/采样间隔/透明度）
#[tauri::command]
fn lens_get_prefs(state: State<AppState>) -> config::LensPrefs {
    state.config.lock().lens_prefs()
}

#[tauri::command]
fn lens_save_prefs(
    state: State<AppState>,
    expected: config::LensPrefs,
    prefs: config::LensPrefs,
) -> Result<config::LensPrefs, String> {
    Ok(settings::save_appearance(
        Arc::make_mut(&mut state.config.lock()),
        expected,
        prefs,
    )?)
}

#[tauri::command]
fn lens_pause(app: AppHandle, paused: bool) {
    lens::set_paused(&app, paused);
}

#[tauri::command]
fn lens_stop(app: AppHandle) {
    lens::stop(&app);
    // 字幕镜扫到的遇见可能还压在节流队列里，停镜时落盘
    app.state::<AppState>().lexicon.lock().flush_now();
}

/// 字幕镜里点了某个词：在主窗口里用词典模式查它（带语境）
#[tauri::command]
fn lens_lookup(app: AppHandle, state: State<AppState>, word: String, context: String) {
    let id = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    *state.last_app.lock() = state.lens.app_name_clone();
    show_near_cursor(&app);
    emit(&app, UiEvent::Source {
        id, text: word.clone(), mode: "dict", ocr_ms: None, detected_language: None,
        app: state.last_app.lock().clone(), capture_bench: false,
    });
    run_translation(app.clone(), id, word, "dict", Some(context));
}

// Tauri 入口是全进程唯一允许 expect 的位置：Builder 构建失败时
// 应用根本没有可回退的运行形态，立即带信息退出是唯一正确行为。
#[allow(clippy::expect_used)]
fn main() {
    let log_dir = logging::init();
    let config = Config::load();
    // 所有方案的 API Key 都登记为逐字脱敏项，任何日志行里出现都会被抹掉
    for p in &config.profiles {
        logging::register_secret(&p.api_key);
    }
    logging::register_secret(&config.api_key);
    log::info!(
        "Glance v{} 启动 · {} · 日志 {}",
        env!("CARGO_PKG_VERSION"),
        platform::os_version(),
        log_dir.join("glance.log").display()
    );
    // HTTP 客户端是进程级单例（translate::shared_client），连接池全功能共享
    let capture_mode = std::env::var("GLANCE_BENCH_CAPTURE").ok();
    let app = tauri::Builder::default()
        // 单实例：第二次启动把窗口唤出来即可，托盘/快捷键/数据文件都不必再抢一遍
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .manage(AppState {
            config: Mutex::new(Arc::new(config.clone())),
            generation: AtomicU64::new(0),
            window_policy: WindowPolicy::new(config.hide_on_blur),
            capture_bench: (capture_mode.as_deref() == Some("1"))
                .then(|| Mutex::new(capture_bench::Bench::default())),
            hotkey_bench: (capture_mode.as_deref() == Some("hotkey"))
                .then(|| Mutex::new(hotkey_bench::Bench::default())),
            cache: Mutex::new(TranslationCache::new(CACHE_CAP)),
            update_session: tokio::sync::Mutex::default(),
            dictionary: tokio::sync::Mutex::new(None),
            lexicon: Mutex::new(lexicon::Lexicon::load()),
            reminders: Mutex::new(review_reminder::Store::load()),
            pending_wordbook: Mutex::new(wordbook::Pending::default()),
            last_app: Mutex::new(String::new()),
            lens: lens::LensState::default(),
            history: Mutex::new(history::History::load_with_limit(config.history_limit)),
            tray_items: Mutex::new(None),
            active_hotkeys: Mutex::new(Vec::new()),
            hotkey_recording: AtomicU32::new(0),
            hotkey_errors: Mutex::new(Vec::new()),
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            get_ui_lang,
            set_hotkey_recording,
            hotkey_status,
            window_startup_status,
            save_config,
            export_settings,
            preview_settings,
            preview_settings_reset,
            import_settings,
            switch_profile,
            delete_profile,
            retranslate,
            cancel,
            capture_now,
            capture_source_frame,
            check_screen_permission,
            open_screen_permission_settings,
            reveal_app_in_finder,
            copy,
            hide_window,
            is_pinned,
            set_pinned,
            test_connection,
            lexicon_list,
            lexicon_words,
            window_focus_snapshot,
            lexicon_delete,
            lexicon_batch_tag,
            lexicon_update,
            lexicon_toggle_star,
            lexicon_toggle_archive,
            lexicon_export,
            lexicon_export_tsv,
            lexicon_export_selected_tsv,
            lexicon_export_tag_tsv,
            lexicon_export_json,
            preview_wordbook,
            preview_pasted_words,
            pasted_words_page,
            discard_wordbook,
            preview_wordbook_merge,
            wordbook_merge_page,
            apply_wordbook_merge,
            import_wordbook,
            wordbook_import_history,
            wordbook_import_details,
            preview_import_undo,
            undo_wordbook_import,
            export_wordbook_backup,
            preview_wordbook_backup,
            restore_wordbook_backup,
            export_backup,
            import_backup,
            lens_toggle,
            lens_ready,
            lens_region_selected,
            lens_select_cancel,
            lens_selector_next_monitor,
            lens_selector_meta,
            lens_reselect,
            lens_get_prefs,
            lens_save_prefs,
            lens_pause,
            lens_stop,
            lens_lookup,
            echo_round,
            echo_today,
            review_decks,
            save_review_deck,
            preview_review_deck,
            echo_deck,
            echo_deck_grade,
            word_parts,
            word_part_detail,
            grade_word_part,
            spelling_race_overview,
            collocation_round,
            answer_collocation,
            listening_round,
            listening_playback,
            answer_listening,
            start_spelling_race,
            answer_spelling_race,
            sentence_round,
            answer_sentence,
            echo_focus_session,
            echo_tag,
            echo_overdue_round,
            echo_weak,
            wrong_book,
            wrong_round,
            cause_round,
            cause_review_grade,
            stubborn_book,
            stubborn_round,
            stubborn_review_grade,
            leech_plan,
            leech_edit,
            leech_round,
            leech_review_grade,
            repeat_book,
            repeat_round,
            repeat_review_grade,
            lexicon_due,
            lexicon_review,
            echo_review_grade,
            echo_undo_grade,
            wrong_review_grade,
            finish_skipped_dictation,
            queue_dictation_words,
            dictation_training_round,
            finish_dictation_training,
            echo_stats,
            tag_plans,
            review_workload,
            review_goal_forecast,
            exam_plan,
            set_exam_date,
            grade_exam,
            review_reminder,
            save_review_reminder,
            apply_review_goal,
            apply_load_suggestion,
            preview_backlog,
            discard_backlog,
            apply_backlog,
            undo_backlog,
            set_tag_plan,
            vocabulary_stats,
            review_calibration,
            set_review_calibration,
            export_mastered_json,
            export_mastered_json_compact,
            export_mastered_csv,
            export_mastered_csv_rows,
            export_mastered_tsv,
            export_mastered_plain_text,
            export_mastered_markdown_list,
            export_mastered_markdown,
            export_review_stats,
            export_review_calendar,
            review_queue_meanings,
            review_queue_anki_tsv,
            review_weak_meanings,
            review_weak_anki_tsv,
            review_overdue_anki_tsv,
            review_tomorrow_anki_tsv,
            review_upcoming_queue,
            review_upcoming_anki_tsv,
            export_review_flashcards,
            echo_preview,
            echo_set_goal,
            check_in_calendar,
            achievement_wall,
            make_up_check_in,
            weekly_stats,
            review_count,
            history_list,
            history_export,
            history_batch,
            lexicon_add_manual,
            reading_lookup,
            reading_quiz_glosses,
            queue_reading_miss,
            queue_writing_miss,
            queue_confusion_miss,
            add_reading_word,
            save_report,
            get_diagnostics,
            check_for_updates,
            open_releases,
            open_log_dir,
            open_dictionary_dir,
            dictionary_status,
            copy_diagnostics
        ])
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let handle = app.handle().clone();

            // 菜单栏
            let lang = ui_language::labels(&config.ui_lang);
            let cap = MenuItem::with_id(app, "capture", lang.capture, true, None::<&str>)?;
            let clip = MenuItem::with_id(app, "clipboard", lang.clipboard, true, None::<&str>)?;
            let lens_item = MenuItem::with_id(app, "lens", lang.lens, true, None::<&str>)?;
            let book = MenuItem::with_id(app, "lexicon", lang.book, true, None::<&str>)?;
            let review = MenuItem::with_id(app, "review", lang.review, true, None::<&str>)?;
            let settings = MenuItem::with_id(app, "settings", lang.settings, true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", lang.quit, true, Some("CmdOrCtrl+Q"))?;
            let sep = PredefinedMenuItem::separator(app)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&cap, &clip, &lens_item, &sep, &review, &book, &settings, &sep2, &quit])?;
            let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;
            TrayIconBuilder::with_id("tray")
                .icon_templated(icon)
                .tooltip(lang.brand)
                .menu(&menu)
                .on_menu_event(|app, ev| match ev.id().as_ref() {
                    "capture" => start_capture(app, None),
                    "clipboard" => start_clipboard(app),
                    "lens" => lens::toggle(app),
                    "lexicon" => open_lexicon(app),
                    "review" => {
                        show_near_cursor(app);
                        let _ = app.emit_to("main", "open-review", ());
                    }
                    "settings" => {
                        show_near_cursor(app);
                        let _ = app.emit_to("main", "open-settings", ());
                    }
                    "quit" => {
                        // 退出前把节流中的遇见落盘（RunEvent::Exit 里还有一道兜底）
                        app.state::<AppState>().lexicon.lock().flush_now();
                        app.exit(0)
                    }
                    _ => {}
                })
                .build(app)?;

            if let Some(win) = main_window(&handle) {
                platform::make_overlay(&win, platform::Level::Normal);
                let h = handle.clone();
                win.on_window_event(move |ev| {
                    if matches!(ev, WindowEvent::Focused(false)) {
                        let state = h.state::<AppState>();
                        state.hotkey_recording.store(0, Ordering::Release);
                        if !state.window_policy.should_hide_on_blur() {
                            return;
                        }
                        if let Some(win) = main_window(&h).filter(platform::can_hide_after_blur) {
                            let _ = win.hide();
                        }
                    }
                });
            }

            *handle.state::<AppState>().tray_items.lock() = Some(TrayItems {
                capture: cap, clipboard: clip, lens: lens_item, book, review, settings, quit,
            });
            refresh_review_badge(&handle);
            apply_autostart(&handle, config.launch_at_login);
            // Keep local reminders running even while the WebView is hidden.
            // The menu count keeps its independent half-hour cadence.
            let h2 = handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut last_badge = Instant::now();
                loop {
                    tokio::time::sleep(Duration::from_secs(15)).await;
                    check_review_reminder(&h2).await;
                    if last_badge.elapsed() >= Duration::from_secs(1800) {
                        refresh_review_badge(&h2);
                        last_badge = Instant::now();
                    }
                }
            });
            // 遇见本节流写盘的兜底：每 5 秒看一眼脏标记，到间隔就落盘
            let h3 = handle.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                    h3.state::<AppState>().lexicon.lock().flush_if_due();
                }
            });

            startup_hotkeys(&handle, &config);
            // 首次运行或权限缺失时直接亮出主窗口：两步引导卡覆盖接口配置与屏幕录制授权，
            // 不再抢跑 open-settings（本机 Ollama / LM Studio 端点不要求 API Key）
            let needs_setup = config.api_key.is_empty() && !config::is_local_endpoint(&config.base_url);
            if needs_setup || !platform::has_screen_capture_permission() {
                show_near_cursor(&handle);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Glance");
    app.run(|app, ev| {
        // 最后一道兜底：退出（Cmd+Q / 托盘退出 / 系统登出）时遇见本必须落盘
        if matches!(ev, tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }) {
            app.state::<AppState>().lexicon.lock().flush_now();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn done_event_carries_resolved_speech_target() {
        let reply = String::from("  詞\n🌿 ");
        let event = UiEvent::Done {
            id: 1,
            local_text: Some(&reply),
            ms: 0,
            cached: true,
            from_history: true,
            from_dictionary: false,
            target_lang: "zh-TW",
        };
        let data = serde_json::to_value(event).unwrap();
        assert_eq!(data["kind"], "done");
        assert_eq!(data["localText"], reply);
        assert_eq!(data["fromHistory"], true);
        assert_eq!(data["fromDictionary"], false);
        assert_eq!(data["targetLang"], "zh-TW");
    }

    #[test]
    fn streamed_done_omits_text_to_keep_the_delta_protocol() {
        let event = UiEvent::Done {
            id: 2,
            local_text: None,
            ms: 42,
            cached: false,
            from_history: false,
            from_dictionary: false,
            target_lang: "ja",
        };
        let data = serde_json::to_value(event).unwrap();
        assert!(data.get("localText").is_none());
        assert_eq!(data["targetLang"], "ja");
    }

    #[test]
    fn hotkey_plan_accepts_defaults() {
        let plan = plan_hotkeys(&Config::default(), &[]).unwrap().unwrap();
        assert!(plan_hotkeys(&Config::default(), &plan).unwrap().is_none());
        assert_eq!(
            plan.into_iter().map(|b| (b.text, b.slot)).collect::<Vec<_>>(),
            vec![
                ("CommandOrControl+Shift+1".to_string(), 0),
                ("CommandOrControl+Shift+2".to_string(), 1),
                ("CommandOrControl+Shift+3".to_string(), 2),
            ]
        );
    }

    #[test]
    fn hotkey_plan_skips_empty() {
        let cfg = Config {
            hotkey_lens: "  ".into(),
            hotkey_clipboard: String::new(),
            ..Config::default()
        };
        let plan = plan_hotkeys(&cfg, &[]).unwrap().unwrap();
        assert_eq!(plan.len(), 1);
        assert_eq!(plan[0].text, "CommandOrControl+Shift+1");
        assert_eq!(plan[0].slot, 0);
    }

    #[test]
    fn hotkey_plan_rejects_duplicates() {
        let cfg = Config {
            hotkey_clipboard: "CommandOrControl+Shift+1".into(),
            ..Config::default()
        };
        let err = plan_hotkeys(&cfg, &[]).unwrap_err();
        assert_eq!(err, "duplicateShortcut:1");
    }

    #[test]
    fn hotkey_plan_reserves_local_routes_and_quit() {
        for shortcut in [
            "CommandOrControl+Q",
            "Control+P",
            "CommandOrControl+Digit4",
            "Control+Enter",
        ] {
            let cfg = Config {
                hotkey_lens: shortcut.into(),
                ..Config::default()
            };
            assert_eq!(plan_hotkeys(&cfg, &[]).unwrap_err(), "hotkeyReserved:2");
        }
    }

    #[test]
    fn hotkey_plan_rejects_equivalent_duplicates() {
        // 写法不同但解析出同一个键，也算重复
        let cfg = Config {
            hotkey_clipboard: "shift+cmdorcontrol+digit1".into(),
            ..Config::default()
        };
        assert!(plan_hotkeys(&cfg, &[]).is_err());
    }

    // ---------- v0.7.0：密钥绝不外泄的回归测试 ----------

    #[test]
    fn canary_secret_never_leaks_anywhere() {
        const CANARY: &str = "sk-TEST-LEAK-CANARY-99999";
        let mut cfg = Config { api_key: CANARY.into(), ..Config::default() };
        // normalize 用顶层字段造出 "default" 方案，Key 一并带进去
        cfg.normalize();
        assert_eq!(cfg.profiles[0].api_key, CANARY);

        // 落盘视图的 config.json：save() 会清空顶层 Key、profiles 的 Key skip_serializing
        let mut on_disk = cfg.clone();
        on_disk.normalize();
        on_disk.sync_active_profile();
        on_disk.api_key.clear();
        let disk_json = serde_json::to_string(&on_disk).unwrap();
        assert!(!disk_json.contains(CANARY), "config.json 泄漏密钥：{disk_json}");

        // 备份文件：strip_secrets 后序列化绝不能含 canary
        let mut settings = serde_json::to_value(&cfg).unwrap();
        lexicon::strip_secrets(&mut settings);
        let bundle = lexicon::BackupBundle {
            app: "Glance".into(),
            version: env!("CARGO_PKG_VERSION").into(),
            exported_at: 0,
            schema_version: storage::CURRENT_SCHEMA_VERSION,
            lexicon: vec![],
            history: vec![],
            settings_safe: settings,
        };
        let bundle_json = serde_json::to_string(&bundle).unwrap();
        assert!(!bundle_json.contains(CANARY), "备份泄漏密钥：{bundle_json}");

        // 脱敏管道：sk- 形态本身就被规则抹掉，注册后更是逐字抹除
        logging::register_secret(CANARY);
        for s in [
            format!("error upstream: {CANARY} tail"),
            format!("Authorization: Bearer {CANARY}"),
            format!("token={CANARY}&x=1"),
            format!("x-api-key: {CANARY}"),
        ] {
            let out = logging::redact_secrets(&s);
            assert!(!out.contains(CANARY), "脱敏漏了：{s} → {out}");
        }

        // 诊断快照：所有日志行/最近错误都已脱敏，不应出现 canary
        let d = logging::snapshot();
        for line in d.lines.iter() {
            assert!(!line.contains(CANARY), "诊断日志泄漏：{line}");
        }
        if let Some(e) = d.last_error.as_deref() {
            assert!(!e.contains(CANARY), "诊断错误泄漏：{e}");
        }
    }

    #[test]
    fn autostart_guard_skips_dev_builds() {
        // dev 构建（debug_assertions）绝不写 LaunchAgent；release 构建照常
        assert!(!should_apply_autostart(true));
        assert!(should_apply_autostart(false));
    }

    #[test]
    fn hotkey_plan_rejects_invalid() {
        let mut cfg = Config {
            hotkey_capture: "Shift+NotAKey".into(),
            ..Config::default()
        };
        let err = plan_hotkeys(&cfg, &[]).unwrap_err();
        assert_eq!(err, "invalidShortcut:0");

        cfg.hotkey_capture = "Shift+".into();
        assert!(plan_hotkeys(&cfg, &[]).is_err());
    }

    // ---------- v0.99.0：save_report 负载上限与 PNG 签名 ----------

    fn b64enc(bytes: &[u8]) -> String {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    #[test]
    fn decode_validated_png_accepts_real_png() {
        let mut png = PNG_MAGIC.to_vec();
        png.extend_from_slice(b"fake-png-body");
        // 裸 base64
        assert_eq!(decode_validated_png(&b64enc(&png)).unwrap(), png);
        // data URL 前缀（canvas.toDataURL 的原生形态）
        let with_prefix = format!("data:image/png;base64,{}", b64enc(&png));
        assert_eq!(decode_validated_png(&with_prefix).unwrap(), png);
    }

    #[test]
    fn decode_validated_png_rejects_non_png() {
        let e = decode_validated_png(&b64enc(b"GIF89a-not-a-png")).unwrap_err();
        assert!(e.contains("PNG"), "{e}");
        // 空负载 / 太短的负载同样拒绝
        assert!(decode_validated_png("").is_err());
        assert!(decode_validated_png(&b64enc(b"\x89P")).is_err());
    }

    #[test]
    fn decode_validated_png_rejects_bad_base64() {
        assert!(decode_validated_png("!!!not-base64!!!").is_err());
        assert!(decode_validated_png("data:image/png;base64,%%%%").is_err());
    }

    #[test]
    fn decode_validated_png_rejects_oversize() {
        // base64 原文远超上限：解码前就被拒，不产生大分配
        let huge_b64 = "A".repeat(MAX_REPORT_BYTES * 2);
        let e = decode_validated_png(&huge_b64).unwrap_err();
        assert!(e.contains("上限"), "{e}");
        // base64 合法但解码后 >10MiB：第二道闸门
        let big = [PNG_MAGIC.to_vec(), vec![0u8; MAX_REPORT_BYTES + 8]].concat();
        let e = decode_validated_png(&b64enc(&big)).unwrap_err();
        assert!(e.contains("上限"), "{e}");
    }
}
