//! 字幕镜 Live Lens：框一次字幕区域，之后它一直盯着，字幕一变就翻译。
//! 看没有中文字幕的 YouTube、直播、发布会、网课、游戏过场都能用。
//!
//! 省资源的做法：
//! - 只截取那一小块区域；画面没变（PNG 字节哈希相同）就跳过 OCR
//! - 识别结果与上一句近似相同（OCR 抖动）就跳过翻译
//! - 连续一段时间没新字幕就自动放慢采样
//! - 新字幕到来立刻打断旧的翻译请求；重复台词命中缓存
use crate::{lexicon, logging, ocr, platform, textproc, translate, AppState};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::hash_map::DefaultHasher;
use std::collections::VecDeque;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Clone, Copy, Deserialize, Serialize, Default)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Default)]
pub struct LensState {
    session: AtomicU64,
    running: AtomicBool,
    paused: AtomicBool,
    line: AtomicU64,
    /// 框选遮罩所在显示器（逻辑坐标）
    monitor: Mutex<Rect>,
    app_name: Mutex<String>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum LensEvent {
    Listening { app: String },
    Source { id: u64, text: String },
    Delta { id: u64, text: String },
    Done { id: u64 },
    Error { message: String },
    Hits { hits: Vec<lexicon::Hit> },
    Hint { message: String },
}

fn emit(app: &AppHandle, ev: LensEvent) {
    let _ = app.emit_to("lens", "lens", ev);
}

pub fn is_running(app: &AppHandle) -> bool {
    app.state::<AppState>().lens.running.load(Ordering::SeqCst)
}

pub fn toggle(app: &AppHandle) {
    if is_running(app) {
        stop(app);
    } else {
        begin_select(app);
    }
}

/// 第一步：盖一层半透明遮罩，让用户框出字幕所在区域
pub fn begin_select(app: &AppHandle) {
    let st = app.state::<AppState>();
    let front = platform::frontmost_app();
    if !front.is_empty() && front != "Glance" {
        *st.lens.app_name.lock() = front;
    }
    let monitors = app.available_monitors().unwrap_or_default();
    let cursor = app.cursor_position().ok();
    let mon = cursor
        .and_then(|c| {
            monitors.iter().find(|m| {
                let (p, s) = (m.position(), m.size());
                c.x >= p.x as f64 && c.x < (p.x + s.width as i32) as f64 && c.y >= p.y as f64 && c.y < (p.y + s.height as i32) as f64
            })
        })
        .cloned()
        .or_else(|| app.primary_monitor().ok().flatten());
    let Some(m) = mon else { return };
    let sf = m.scale_factor();
    let r = Rect {
        x: m.position().x as f64 / sf,
        y: m.position().y as f64 / sf,
        w: m.size().width as f64 / sf,
        h: m.size().height as f64 / sf,
    };
    *st.lens.monitor.lock() = r;

    if let Some(old) = app.get_webview_window("selector") {
        let _ = old.destroy();
    }
    let built = WebviewWindowBuilder::new(app, "selector", WebviewUrl::App("selector.html".into()))
        .title("Glance")
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(false)
        .position(r.x, r.y)
        .inner_size(r.w, r.h)
        .focused(true)
        .visible(true)
        .build();
    match built {
        Ok(win) => {
            platform::make_overlay(&win, platform::Level::Selector);
            let _ = win.set_focus();
        }
        Err(e) => log::error!("字幕镜框选窗口创建失败: {e}"),
    }
}

pub fn cancel_select(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("selector") {
        let _ = w.destroy();
    }
}

/// 遮罩上的框选坐标 → 屏幕逻辑坐标
fn to_absolute(local: Rect, monitor: Rect) -> Rect {
    Rect { x: monitor.x + local.x, y: monitor.y + local.y, w: local.w, h: local.h }
}

/// screencapture -R 的区域参数：四舍五入、宽高至少 1
fn region_arg(r: Rect) -> String {
    format!(
        "{},{},{},{}",
        r.x.round() as i64,
        r.y.round() as i64,
        r.w.round().max(1.0) as i64,
        r.h.round().max(1.0) as i64
    )
}

/// 译文条放在字幕区域正下方；下方放不下就放上方。返回 (宽, x, y)
fn bar_geometry(region: Rect, monitor: Rect) -> (f64, f64, f64) {
    let w = region.w.clamp(420.0, 980.0).min(monitor.w - 24.0);
    let mut x = region.x + region.w / 2.0 - w / 2.0;
    x = x.clamp(monitor.x + 12.0, monitor.x + monitor.w - w - 12.0);
    let mut y = region.y + region.h + 10.0;
    if y + 132.0 > monitor.y + monitor.h - 8.0 {
        y = region.y - 132.0 - 10.0;
    }
    (w, x, y.max(monitor.y + 28.0))
}

/// 连续没有新字幕时把采样间隔放慢到 2.5 倍
fn sample_interval(base_ms: u64, idle_ticks: u32) -> u64 {
    if idle_ticks > 20 { base_ms * 5 / 2 } else { base_ms }
}

/// 截帧 PNG 字节哈希：画面没变就跳过 OCR
fn frame_hash(bytes: &[u8]) -> u64 {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    h.finish()
}

/// 第二步：用户框好了（坐标相对遮罩窗口）
pub fn region_selected(app: &AppHandle, local: Rect) {
    cancel_select(app);
    let st = app.state::<AppState>();
    let m = *st.lens.monitor.lock();
    start(app, to_absolute(local, m), m);
}

fn start(app: &AppHandle, region: Rect, monitor: Rect) {
    let st = app.state::<AppState>();
    let session = st.lens.session.fetch_add(1, Ordering::SeqCst) + 1;
    st.lens.running.store(true, Ordering::SeqCst);
    st.lens.paused.store(false, Ordering::SeqCst);
    log::info!(
        "字幕镜启动 session={session} 区域={}x{} @{},{}",
        region.w.round() as i64,
        region.h.round() as i64,
        region.x.round() as i64,
        region.y.round() as i64
    );

    // 译文条放在字幕区域正下方；下方放不下就放上方
    let (w, x, y) = bar_geometry(region, monitor);
    let h = 132.0;

    if let Some(old) = app.get_webview_window("lens") {
        let _ = old.destroy();
    }
    let built = WebviewWindowBuilder::new(app, "lens", WebviewUrl::App("lens.html".into()))
        .title("Glance 字幕镜")
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(true)
        .shadow(false)
        // v0.4：原生深色毛玻璃，真正模糊视频画面（CSS backdrop-filter 透不过窗口）
        .effects(
            tauri::window::EffectsBuilder::new()
                .effect(tauri::window::Effect::HudWindow)
                .state(tauri::window::EffectState::Active)
                .radius(22.0)
                .build(),
        )
        .position(x, y)
        .inner_size(w, h)
        .min_inner_size(320.0, 72.0)
        // 不抢焦点：视频播放器的空格/快捷键照常可用
        .focused(false)
        .visible(true)
        .build();
    match built {
        Ok(win) => platform::make_overlay(&win, platform::Level::Floating),
        Err(e) => {
            log::error!("字幕镜窗口创建失败: {e}");
            st.lens.running.store(false, Ordering::SeqCst);
            return;
        }
    }

    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        // 等前端监听就绪
        tokio::time::sleep(Duration::from_millis(250)).await;
        let name = app2.state::<AppState>().lens.app_name.lock().clone();
        emit(&app2, LensEvent::Listening { app: name });
        run_loop(app2, session, region).await;
    });
}

pub fn stop(app: &AppHandle) {
    let st = app.state::<AppState>();
    log::info!("字幕镜停止 session={}", st.lens.session.load(Ordering::SeqCst));
    st.lens.session.fetch_add(1, Ordering::SeqCst);
    st.lens.line.fetch_add(1, Ordering::SeqCst);
    st.lens.running.store(false, Ordering::SeqCst);
    if let Some(w) = app.get_webview_window("lens") {
        let _ = w.destroy();
    }
}

pub fn set_paused(app: &AppHandle, paused: bool) {
    app.state::<AppState>().lens.paused.store(paused, Ordering::SeqCst);
}

async fn run_loop(app: AppHandle, session: u64, region: Rect) {
    let st = app.state::<AppState>();
    let path = std::env::temp_dir().join(format!("glance-lens-{session}.png"));
    let rarg = region_arg(region);
    let mut last_hash = 0u64;
    let mut last_line = String::new();
    let mut previous: VecDeque<String> = VecDeque::new();
    let mut idle_ticks = 0u32;
    let mut empty_ticks = 0u32;
    let mut hinted = false;

    loop {
        let base = st.config.lock().lens_interval_ms.clamp(250, 5000);
        let wait = sample_interval(base, idle_ticks);
        tokio::time::sleep(Duration::from_millis(wait)).await;
        if st.lens.session.load(Ordering::SeqCst) != session {
            break;
        }
        if st.lens.paused.load(Ordering::SeqCst) {
            continue;
        }

        let ok = tokio::process::Command::new("/usr/sbin/screencapture")
            .args(["-x", "-o", "-t", "png", "-R", &rarg])
            .arg(&path)
            .status()
            .await
            .map(|s| s.success())
            .unwrap_or(false);
        if !ok {
            log::debug!("字幕镜截屏失败（screencapture 非 0 退出）");
            continue;
        }
        let Ok(bytes) = tokio::fs::read(&path).await else { continue };
        let hash = frame_hash(&bytes);
        if hash == last_hash {
            idle_ticks += 1;
            continue;
        }
        last_hash = hash;

        let p = path.clone();
        let ocr_langs = st.config.lock().ocr_languages.clone();
        let lines = match tauri::async_runtime::spawn_blocking(move || ocr::recognize(&p, &ocr_langs)).await {
            Ok(Ok(l)) => l,
            Ok(Err(e)) => {
                log::debug!("字幕镜 OCR 失败: {e}");
                continue;
            }
            Err(e) => {
                log::debug!("字幕镜 OCR 任务失败: {e}");
                continue;
            }
        };
        let text = textproc::merge(&lines).replace("\n\n", "\n");
        let norm = textproc::normalize(&text);
        if norm.len() < 2 {
            idle_ticks += 1;
            empty_ticks += 1;
            if empty_ticks == 12 && !hinted && last_line.is_empty() {
                hinted = true;
                log::warn!("字幕镜长时间没有看到字幕（可能缺少屏幕录制权限）");
                emit(&app, LensEvent::Hint {
                    message: "还没看到字幕。若一直如此，请在「系统设置 → 隐私与安全性 → 屏幕录制」允许 Glance".into(),
                });
            }
            continue;
        }
        empty_ticks = 0;
        if textproc::same_line(&norm, &last_line) {
            idle_ticks += 1;
            continue;
        }
        idle_ticks = 0;
        last_line = norm;

        let id = st.lens.line.fetch_add(1, Ordering::SeqCst) + 1;
        emit(&app, LensEvent::Source { id, text: text.clone() });

        let app_name = st.lens.app_name.lock().clone();
        let hits = st.lexicon.lock().scan(&text, &app_name);
        if !hits.is_empty() {
            let echoed = hits.iter().any(|h| h.echoed);
            emit(&app, LensEvent::Hits { hits });
            if echoed {
                crate::refresh_review_badge(&app);
            }
        }

        let ctx: Vec<String> = previous.iter().cloned().collect();
        previous.push_back(text.clone());
        if previous.len() > 3 {
            previous.pop_front();
        }
        translate_line(app.clone(), session, id, text, ctx);
    }
    let _ = std::fs::remove_file(&path);
}

fn translate_line(app: AppHandle, session: u64, id: u64, text: String, previous: Vec<String>) {
    tauri::async_runtime::spawn(async move {
        let st = app.state::<AppState>();
        let cfg = st.config.lock().clone();
        // "auto" 时按这句字幕的文字体系解析目标语言，并计入缓存键
        let target_lang = textproc::resolve_target_lang(&text, &cfg.target_lang);
        let key = crate::cache_key(&cfg, target_lang, &text, "subtitle");
        if let Some(hit) = st.cache.lock().get(&key) {
            logging::record_translate_ms(0);
            emit(&app, LensEvent::Delta { id, text: hit });
            emit(&app, LensEvent::Done { id });
            return;
        }
        let alive = || st.lens.line.load(Ordering::SeqCst) == id && st.lens.session.load(Ordering::SeqCst) == session;
        let started = std::time::Instant::now();
        let mut full = String::new();
        let res = translate::stream(&st.http, &cfg, &text, translate::Mode::Subtitle { previous }, target_lang, &alive, |d| {
            if !alive() {
                return false;
            }
            full.push_str(d);
            emit(&app, LensEvent::Delta { id, text: d.to_string() });
            true
        })
        .await;
        if !alive() {
            // 被新字幕打断：已经拿到完整结果的才缓存
            return;
        }
        match res {
            Ok(()) => {
                logging::record_translate_ms(started.elapsed().as_millis() as u64);
                if !full.trim().is_empty() {
                    st.cache.lock().put(key, full);
                }
                emit(&app, LensEvent::Done { id });
            }
            Err(e) => {
                log::error!("字幕镜翻译失败: {e}");
                emit(&app, LensEvent::Error { message: e.to_string() });
            }
        }
    });
}

impl LensState {
    pub fn app_name_clone(&self) -> String {
        self.app_name.lock().clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn frame_hash_stable_and_sensitive() {
        assert_eq!(frame_hash(b"same bytes"), frame_hash(b"same bytes"));
        assert_ne!(frame_hash(b"frame-a"), frame_hash(b"frame-b"));
        assert_ne!(frame_hash(b""), frame_hash(b"a"));
    }

    #[test]
    fn region_arg_rounds_and_clamps() {
        assert_eq!(region_arg(r(10.4, 20.6, 100.5, 30.2)), "10,21,101,30");
        assert_eq!(region_arg(r(0.0, 0.0, 0.0, 0.0)), "0,0,1,1");
        assert_eq!(region_arg(r(-3.6, 4.4, 0.4, 0.6)), "-4,4,1,1");
    }

    #[test]
    fn local_region_maps_to_monitor_origin() {
        let abs = to_absolute(r(10.0, 20.0, 100.0, 40.0), r(-1440.0, 25.0, 1440.0, 900.0));
        assert_eq!([abs.x, abs.y, abs.w, abs.h].map(|v| v as i64), [-1430, 45, 100, 40]);
    }

    #[test]
    fn bar_prefers_below_and_centers() {
        let (w, x, y) = bar_geometry(r(400.0, 300.0, 500.0, 60.0), r(0.0, 0.0, 1440.0, 900.0));
        assert_eq!(w as i64, 500);
        assert_eq!(x as i64, 400); // 区域中点居中
        assert_eq!(y as i64, 370); // 300 + 60 + 10，贴在区域下方
    }

    #[test]
    fn bar_flips_above_when_no_room_below() {
        let (_, _, y) = bar_geometry(r(400.0, 800.0, 500.0, 60.0), r(0.0, 0.0, 1440.0, 900.0));
        assert_eq!(y as i64, 658); // 800 - 132 - 10，翻到区域上方
    }

    #[test]
    fn bar_stays_inside_narrow_monitor() {
        let monitor = r(100.0, 50.0, 800.0, 600.0);
        let (w, x, y) = bar_geometry(r(100.0, 60.0, 800.0, 40.0), monitor);
        assert_eq!(w as i64, 776); // 800 - 24 边距
        assert!(x >= 112.0 - 1e-9);
        assert!(x + w <= 100.0 + 800.0 - 12.0 + 1e-9);
        assert!(y >= 50.0 + 28.0 - 1e-9);
    }

    #[test]
    fn sampling_backs_off_when_idle() {
        assert_eq!(sample_interval(700, 0), 700);
        assert_eq!(sample_interval(700, 20), 700);
        assert_eq!(sample_interval(700, 21), 1750);
        assert_eq!(sample_interval(250, 99), 625);
    }
}
