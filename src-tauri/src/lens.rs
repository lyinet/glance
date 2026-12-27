//! 字幕镜 Live Lens：框一次字幕区域，之后它一直盯着，字幕一变就翻译。
//! 看没有中文字幕的 YouTube、直播、发布会、网课、游戏过场都能用。
//!
//! 省资源的做法：
//! - 只截取那一小块区域；画面没变（PNG 字节哈希相同）就跳过 OCR
//! - 识别结果命中 5 行滑动窗口（OCR 抖动 / A→B→A 闪烁回环）就跳过翻译
//! - 连续一段时间没新字幕就自动放慢采样
//! - 新字幕到来立刻打断旧的翻译请求；重复台词命中缓存
//!
//! 坐标系约定：框选遮罩、screencapture -R、窗口 position/size 全部使用
//! 屏幕逻辑点。显示器 position/size 是物理像素，统一除以 scale_factor
//! 换成逻辑点（Retina ÷2、分数缩放 ÷1.5、负原点副屏照常成立）。
use crate::{capture, config, lexicon, logging, ocr, platform, textproc, translate, AppState};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder};

/// 屏幕逻辑点坐标系下的矩形（screencapture -R 与窗口定位共用）
#[derive(Debug, Clone, Copy, Deserialize, Serialize, Default)]
pub struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Default)]
pub struct LensState {
    session: AtomicU64,
    /// 只有新窗口注册完事件监听后才可消费一次该会话。
    pending_start: AtomicU64,
    running: AtomicBool,
    paused: AtomicBool,
    /// 重框途中：采样暂停、会话保留，框完接着盯
    reselecting: AtomicBool,
    /// 重框前要恢复的暂停状态（用户本来就暂停时别再放回去跑）
    resume_paused: AtomicBool,
    line: AtomicU64,
    /// 框选遮罩可落脚的显示器（逻辑点）与当前遮罩所在下标
    monitors: Mutex<Vec<LogicalRect>>,
    monitor_idx: Mutex<usize>,
    /// 正在盯的字幕区域与其所在显示器（逻辑点）
    region: Mutex<LogicalRect>,
    region_monitor: Mutex<LogicalRect>,
    app_name: Mutex<String>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum LensEvent {
    Listening { id: u64, app: String },
    Source { id: u64, text: String },
    Delta { id: u64, text: String },
    Done { id: u64 },
    Error { id: u64, message: String },
    Hits { id: u64, hits: Vec<lexicon::Hit> },
    Hint { message: String },
}

/// 框选遮罩页自检信息：显示器数量决定提示语（Tab 换屏只在多屏时出现）
#[derive(Clone, Serialize)]
pub struct SelectorMeta {
    pub monitor_count: usize,
    pub reselect: bool,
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
        return;
    }
    // 预检屏幕录制权限：没授权就不盖遮罩白忙一场，
    // 在主窗口直接给出可操作的引导（授权后需重启 Glance）
    if !platform::has_screen_capture_permission() {
        let _ = platform::request_screen_capture_permission();
        let st = app.state::<AppState>();
        let id = st.generation.fetch_add(1, Ordering::SeqCst) + 1;
        crate::show_on_main(app);
        crate::emit(
            app,
            crate::UiEvent::Error { id, message: platform::SCREEN_PERMISSION_HINT.to_string() },
        );
        log::warn!("字幕镜启动被拒绝：屏幕录制权限未授权");
        return;
    }
    begin_select(app);
}

// ---------------- 坐标换算（纯函数，可测） ----------------

/// 显示器物理像素边界 → 屏幕逻辑点
fn logical_monitor_rect(px: i32, py: i32, pw: u32, ph: u32, scale_factor: f64) -> LogicalRect {
    let sf = if scale_factor.is_finite() && scale_factor > 0.0 { scale_factor } else { 1.0 };
    LogicalRect {
        x: px as f64 / sf,
        y: py as f64 / sf,
        w: pw as f64 / sf,
        h: ph as f64 / sf,
    }
}

/// 物理像素点落在哪台显示器里（cursor_position 返回的是物理像素）
fn monitor_index_at(monitors: &[(i32, i32, u32, u32)], x: f64, y: f64) -> Option<usize> {
    monitors.iter().position(|&(px, py, pw, ph)| {
        x >= px as f64 && x < px as f64 + pw as f64 && y >= py as f64 && y < py as f64 + ph as f64
    })
}

/// 逻辑点是否落在矩形内（右/下边界开区间）
fn rect_contains(r: LogicalRect, x: f64, y: f64) -> bool {
    x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h
}

/// 遮罩上的框选坐标 → 屏幕逻辑点坐标
fn to_absolute(local: LogicalRect, monitor: LogicalRect) -> LogicalRect {
    LogicalRect { x: monitor.x + local.x, y: monitor.y + local.y, w: local.w, h: local.h }
}

/// 字幕区域下限（逻辑点）：再小就没有可识别的字幕了
const MIN_REGION_W: f64 = 16.0;
const MIN_REGION_H: f64 = 12.0;

/// 把框选结果裁进显示器边界：越界部分切掉，退化/太小的区域丢弃
fn clamp_region(abs: LogicalRect, monitor: LogicalRect) -> Option<LogicalRect> {
    let x = abs.x.max(monitor.x);
    let y = abs.y.max(monitor.y);
    let w = (abs.x + abs.w).min(monitor.x + monitor.w) - x;
    let h = (abs.y + abs.h).min(monitor.y + monitor.h) - y;
    if w >= MIN_REGION_W && h >= MIN_REGION_H {
        Some(LogicalRect { x, y, w, h })
    } else {
        None
    }
}

/// screencapture -R 的区域参数：四舍五入、宽高至少 1
fn region_arg(r: LogicalRect) -> String {
    format!(
        "{},{},{},{}",
        r.x.round() as i64,
        r.y.round() as i64,
        r.w.round().max(1.0) as i64,
        r.h.round().max(1.0) as i64
    )
}

/// 译文条放在字幕区域正下方；下方放不下就放上方。返回 (宽, x, y)
fn bar_geometry(region: LogicalRect, monitor: LogicalRect) -> (f64, f64, f64) {
    let w = region.w.clamp(420.0, 980.0).min(monitor.w - 24.0);
    let mut x = region.x + region.w / 2.0 - w / 2.0;
    x = x.clamp(monitor.x + 12.0, monitor.x + monitor.w - w - 12.0);
    let mut y = region.y + region.h + 10.0;
    if y + 132.0 > monitor.y + monitor.h - 8.0 {
        y = region.y - 132.0 - 10.0;
    }
    (w, x, y.max(monitor.y + 28.0))
}

/// 连续没有新字幕时自适应放慢采样：4 帧内保持原速，之后阶梯退避，
/// 封顶 3 秒；画面一有变化 idle 归零、立即回到 base_ms
fn sample_interval(base_ms: u64, idle_frames: u32) -> u64 {
    match idle_frames {
        0..=4 => base_ms,
        5..=11 => (base_ms * 3 / 2).min(2400),
        12..=24 => (base_ms * 2).min(3000),
        _ => 3000.max(base_ms),
    }
}

/// 截帧 PNG 字节哈希：画面没变就跳过 OCR。
/// FNV-1a 64 位逐字节（字幕小裁图，确定性灵敏）；>64KB 的大缓冲改按
/// 4096 点定距采样并把长度揉进哈希——零分配、亚微秒级
fn frame_hash(bytes: &[u8]) -> u64 {
    const FNV_OFFSET: u64 = 0xcbf2_9ce4_8422_2325;
    const FNV_PRIME: u64 = 0x0000_0100_0000_01b3;
    const SAMPLED_OVER: usize = 64 * 1024;
    const SAMPLE_POINTS: usize = 4096;
    let mut h = FNV_OFFSET;
    if bytes.len() <= SAMPLED_OVER {
        for &b in bytes {
            h = (h ^ u64::from(b)).wrapping_mul(FNV_PRIME);
        }
    } else {
        let stride = bytes.len() / SAMPLE_POINTS + 1;
        for i in (0..bytes.len()).step_by(stride) {
            h = (h ^ u64::from(bytes[i])).wrapping_mul(FNV_PRIME);
        }
        h = (h ^ bytes.len() as u64).wrapping_mul(FNV_PRIME);
    }
    h
}

/// 会话级截帧临时文件：整个 session 反复覆写同一路径，
/// 循环退出（停止/重开/异常返回）时随 TempFileGuard 的 drop 自动删除
fn session_frame(session: u64) -> capture::TempFileGuard {
    capture::TempFileGuard::at(std::env::temp_dir().join(format!("glance-lens-{session}.png")))
}

// ---------------- 框选遮罩 ----------------

/// 第一步：盖一层半透明遮罩，让用户框出字幕所在区域
pub fn begin_select(app: &AppHandle) {
    open_selector(app, None);
}

/// 运行中「重框」：暂停采样，遮罩优先落在现有区域所在屏；
/// Esc 取消则恢复原区域继续盯
pub fn reselect(app: &AppHandle) {
    if !is_running(app) {
        return;
    }
    let st = app.state::<AppState>();
    if st.lens.reselecting.swap(true, Ordering::SeqCst) {
        return; // 已经在重框
    }
    st.lens
        .resume_paused
        .store(st.lens.paused.swap(true, Ordering::SeqCst), Ordering::SeqCst);
    let prefer = *st.lens.region_monitor.lock();
    open_selector(app, Some(prefer));
}

/// 打开/重开框选遮罩：prefer 是期望落脚的显示器（逻辑点，命中其中心所在屏）
fn open_selector(app: &AppHandle, prefer: Option<LogicalRect>) {
    let st = app.state::<AppState>();
    let front = platform::frontmost_app();
    if !front.is_empty() && front != "Glance" {
        *st.lens.app_name.lock() = front;
    }
    let monitors = app.available_monitors().unwrap_or_default();
    if monitors.is_empty() {
        resume_from_select(app);
        return;
    }
    // 物理像素边界 → 逻辑点，同一坐标系后面不再换算
    let rects: Vec<LogicalRect> = monitors
        .iter()
        .map(|m| {
            logical_monitor_rect(
                m.position().x,
                m.position().y,
                m.size().width,
                m.size().height,
                m.scale_factor(),
            )
        })
        .collect();
    let phys: Vec<(i32, i32, u32, u32)> = monitors
        .iter()
        .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
        .collect();

    let idx = prefer
        .and_then(|r| {
            rects
                .iter()
                .position(|m| rect_contains(*m, r.x + r.w / 2.0, r.y + r.h / 2.0))
        })
        .or_else(|| {
            app.cursor_position()
                .ok()
                .and_then(|c| monitor_index_at(&phys, c.x, c.y))
        })
        .or_else(|| {
            app.primary_monitor().ok().flatten().and_then(|p| {
                monitors
                    .iter()
                    .position(|m| *m.position() == *p.position() && *m.size() == *p.size())
            })
        })
        .unwrap_or(0);

    {
        let mut ms = st.lens.monitors.lock();
        *ms = rects.clone();
        *st.lens.monitor_idx.lock() = idx.min(ms.len() - 1);
    }
    place_selector(app, rects[idx]);
    // 重框途中遮罩创建失败：恢复原区域继续，别卡在暂停态
    if app.get_webview_window("selector").is_none() {
        resume_from_select(app);
    }
}

/// 把框选遮罩铺到指定显示器（已存在就挪过去，不存在就创建）
fn place_selector(app: &AppHandle, r: LogicalRect) {
    if let Some(w) = app.get_webview_window("selector") {
        let _ = w.set_position(LogicalPosition::new(r.x, r.y));
        let _ = w.set_size(LogicalSize::new(r.w, r.h));
        let _ = w.set_focus();
        return;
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

/// 遮罩上的 Tab：把框选层挪到下一台显示器（多屏才轮得动）
pub fn selector_next_monitor(app: &AppHandle) {
    let st = app.state::<AppState>();
    let r = {
        let monitors = st.lens.monitors.lock();
        if monitors.len() < 2 {
            return;
        }
        let mut idx = st.lens.monitor_idx.lock();
        *idx = (*idx + 1) % monitors.len();
        monitors[*idx]
    };
    place_selector(app, r);
}

/// 遮罩页自检：显示器数量与重框标志决定提示语
pub fn selector_meta(app: &AppHandle) -> SelectorMeta {
    let st = app.state::<AppState>();
    let n = st.lens.monitors.lock().len();
    let monitor_count = if n > 0 {
        n
    } else {
        app.available_monitors().map(|m| m.len()).unwrap_or(1)
    };
    SelectorMeta {
        monitor_count,
        reselect: st.lens.reselecting.load(Ordering::SeqCst),
    }
}

fn close_selector(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("selector") {
        let _ = w.destroy();
    }
}

/// Esc 取消框选；重框途中取消则恢复原区域继续盯
pub fn cancel_select(app: &AppHandle) {
    close_selector(app);
    resume_from_select(app);
}

/// 重框收尾：恢复之前的暂停状态（用户本来就暂停则维持暂停）
fn resume_from_select(app: &AppHandle) {
    let st = app.state::<AppState>();
    if st.lens.reselecting.swap(false, Ordering::SeqCst) {
        let prev = st.lens.resume_paused.load(Ordering::SeqCst);
        st.lens.paused.store(prev, Ordering::SeqCst);
    }
}

// ---------------- 启动 / 热更新 / 停止 ----------------

/// 第二步：用户框好了（坐标相对遮罩窗口，单位是逻辑点）
pub fn region_selected(app: &AppHandle, local: LogicalRect) {
    close_selector(app);
    let st = app.state::<AppState>();
    let monitor = st.lens.current_monitor();
    let region = monitor.and_then(|m| clamp_region(to_absolute(local, m), m));
    if st.lens.reselecting.load(Ordering::SeqCst) {
        match (monitor, region) {
            (Some(m), Some(r)) => apply_region(app, r, m),
            _ => resume_from_select(app), // 区域退化：回老区域继续盯
        }
        return;
    }
    if let (Some(m), Some(r)) = (monitor, region) {
        start(app, r, m);
    }
}

fn start(app: &AppHandle, region: LogicalRect, monitor: LogicalRect) {
    let st = app.state::<AppState>();
    let session = st.lens.session.fetch_add(1, Ordering::SeqCst) + 1;
    st.lens.pending_start.store(session, Ordering::SeqCst);
    st.lens.running.store(true, Ordering::SeqCst);
    st.lens.paused.store(false, Ordering::SeqCst);
    *st.lens.region.lock() = region;
    *st.lens.region_monitor.lock() = monitor;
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
    let lang = crate::ui_language::labels(&app.state::<AppState>().config.lock().ui_lang);
    let built = WebviewWindowBuilder::new(app, "lens", WebviewUrl::App("lens.html".into()))
        .initialization_script(format!("window.__GLANCE_LENS_SESSION__ = {session};"))
        .title(lang.lens_title)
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
        }
    }
}

fn take_start(lens: &LensState, session: u64) -> bool {
    session != 0
        && lens.running.load(Ordering::SeqCst)
        && lens.session.load(Ordering::SeqCst) == session
        && lens
            .pending_start
            .compare_exchange(session, 0, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
}

pub fn ready(app: AppHandle, session: u64) {
    if !take_start(&app.state::<AppState>().lens, session) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let st = app.state::<AppState>();
        if loop_gate(&st.lens, session) == Gate::Dead {
            return;
        }
        emit(&app, LensEvent::Listening {
            id: st.lens.line.load(Ordering::SeqCst),
            app: st.lens.app_name_clone(),
        });
        run_loop(app, session).await;
    });
}

/// 重框确认：换成新区域、把译文条挪过去、解除暂停继续盯（会话与窗口都保留）
fn apply_region(app: &AppHandle, region: LogicalRect, monitor: LogicalRect) {
    let st = app.state::<AppState>();
    *st.lens.region.lock() = region;
    *st.lens.region_monitor.lock() = monitor;
    // 打断正在翻译的旧行（区域都换了，旧结果没意义）
    let id = st.lens.line.fetch_add(1, Ordering::SeqCst) + 1;
    st.lens.reselecting.store(false, Ordering::SeqCst);
    if let Some(win) = app.get_webview_window("lens") {
        let (w, x, y) = bar_geometry(region, monitor);
        let _ = win.set_position(LogicalPosition::new(x, y));
        let _ = win.set_size(LogicalSize::new(w, 132.0));
    }
    st.lens
        .paused
        .store(st.lens.resume_paused.load(Ordering::SeqCst), Ordering::SeqCst);
    log::info!(
        "字幕镜重框 → {}x{} @{},{}",
        region.w.round() as i64,
        region.h.round() as i64,
        region.x.round() as i64,
        region.y.round() as i64
    );
    emit(app, LensEvent::Listening { id, app: st.lens.app_name_clone() });
}

pub fn stop(app: &AppHandle) {
    let st = app.state::<AppState>();
    log::info!("字幕镜停止 session={}", st.lens.session.load(Ordering::SeqCst));
    st.lens.session.fetch_add(1, Ordering::SeqCst);
    st.lens.line.fetch_add(1, Ordering::SeqCst);
    st.lens.running.store(false, Ordering::SeqCst);
    st.lens.reselecting.store(false, Ordering::SeqCst);
    st.lens.paused.store(false, Ordering::SeqCst);
    close_selector(app);
    if let Some(w) = app.get_webview_window("lens") {
        let _ = w.destroy();
    }
}

pub fn set_paused(app: &AppHandle, paused: bool) {
    let st = app.state::<AppState>();
    // 重框途中点暂停：只改恢复态，别提前放行采样
    if st.lens.reselecting.load(Ordering::SeqCst) {
        st.lens.resume_paused.store(paused, Ordering::SeqCst);
    } else {
        st.lens.paused.store(paused, Ordering::SeqCst);
    }
}

// ---------------- 字幕防抖与去重 ----------------

/// 字幕防抖窗口容量：最近 5 条已接受行，A→B→A / A→B→C→A 回环都会被按住
const RECENT_CAP: usize = 5;
/// 喂给 LLM 的上下文行数
const CONTEXT_CAP: usize = 3;

/// 新帧显著延伸了当前行（字幕逐词吐出）：放行成更新而不是误杀。
/// 归一化文本前缀相同且长出至少 1/3（短行至少多 4 字符）才算延伸。
fn extends_line(current: &str, next: &str) -> bool {
    !current.is_empty()
        && next.len() > current.len() + (current.len() / 3).max(4)
        && next.starts_with(current)
}

/// 新帧是当前行被截短的回读（OCR 少认了尾巴）：不算新句
fn truncates_line(current: &str, next: &str) -> bool {
    !next.is_empty() && current.len() > next.len() + 4 && current.starts_with(next)
}

/// 字幕识别结果的防抖/去重状态机：
/// - 与当前行近似 / 当前行被截短的回读 → OCR 抖动，跳过
/// - 命中最近 5 行窗口 → A→B→A 类闪烁回环，跳过
/// - 其余 → 接受为新字幕行，并维护 ≤3 行 LLM 上下文
#[derive(Default)]
struct SubtitleTracker {
    /// 最近接受行（规范化文本），队首最旧，最多 RECENT_CAP 条
    recent: VecDeque<String>,
    /// 上下文原文，队首最旧，最多 CONTEXT_CAP 条
    context: VecDeque<String>,
    /// 当前正在显示的行（规范化文本）
    current: String,
    /// 连续无新内容的 tick 数（自适应降采样用）
    idle: u32,
}

impl SubtitleTracker {
    /// 画面没变 / OCR 空结果 / 判定重复：累计一次空闲
    fn note_idle(&mut self) {
        self.idle = self.idle.saturating_add(1);
    }

    /// 画面变了：空闲计数归零，下一轮立即按 base 频率采样
    fn wake(&mut self) {
        self.idle = 0;
    }

    fn idle(&self) -> u32 {
        self.idle
    }

    /// 到现在还没见过任何字幕（屏幕录制权限提示的依据）
    fn seen_any(&self) -> bool {
        !self.current.is_empty()
    }

    /// 判决新识别文本：接受则返回此前的上下文快照（≤3 行原文）
    fn accept(&mut self, text: &str, norm: &str) -> Option<Vec<String>> {
        if textproc::same_line(norm, &self.current) || truncates_line(&self.current, norm) {
            self.note_idle();
            return None;
        }
        // 命中滑动窗口是闪烁回环；但对当前行的显著延伸放行（字幕逐词补全）
        if !extends_line(&self.current, norm)
            && self.recent.iter().any(|p| textproc::same_line(norm, p))
        {
            self.note_idle();
            return None;
        }
        self.idle = 0;
        self.current = norm.to_string();
        self.recent.push_back(norm.to_string());
        if self.recent.len() > RECENT_CAP {
            self.recent.pop_front();
        }
        let ctx = self.context.iter().cloned().collect();
        self.context.push_back(text.to_string());
        if self.context.len() > CONTEXT_CAP {
            self.context.pop_front();
        }
        Some(ctx)
    }
}

// ---------------- 采样主循环 ----------------

/// 采样循环的会话闸口：每个 await（sleep/截屏/OCR）返回后都必须过一遍——
/// stop()/重开会话已把 session 换掉，暂停与重框也可能在等待期间生效。
/// Dead 退出循环；Skip 丢弃本帧下一轮再采；Alive 才许碰 tracker/词典/事件/翻译。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Gate {
    Alive,
    Skip,
    Dead,
}

fn loop_gate(lens: &LensState, session: u64) -> Gate {
    if lens.session.load(Ordering::SeqCst) != session {
        Gate::Dead
    } else if lens.paused.load(Ordering::SeqCst) || lens.reselecting.load(Ordering::SeqCst) {
        Gate::Skip
    } else {
        Gate::Alive
    }
}

fn line_canceled(lens: &LensState, session: u64, id: u64) -> bool {
    lens.session.load(Ordering::SeqCst) != session || lens.line.load(Ordering::SeqCst) != id
}

// 重框可能在一次 await 内开始且结束，单看 paused/reselecting 会漏掉旧区域。
fn frame_gate(lens: &LensState, session: u64, id: u64) -> Gate {
    match loop_gate(lens, session) {
        Gate::Alive if lens.line.load(Ordering::SeqCst) != id => Gate::Skip,
        gate => gate,
    }
}

async fn run_loop(app: AppHandle, session: u64) {
    let st = app.state::<AppState>();
    // 整会话复用同一个临时帧文件；循环退出时守卫的 Drop 负责清掉
    let tmp = session_frame(session);
    let mut first = true;
    let mut line_id = st.lens.line.load(Ordering::SeqCst);
    let mut last_hash = None;
    let mut tracker = SubtitleTracker::default();
    let mut empty_ticks = 0u32;
    let mut hinted = false;

    loop {
        // 监听就绪后立即采首帧。失败、暂停和空帧也必须走下一轮退避。
        if !first {
            let base = st
                .config
                .lock()
                .lens_interval_ms
                .clamp(config::LENS_INTERVAL_MIN, config::LENS_INTERVAL_MAX);
            let wait = sample_interval(base, tracker.idle());
            tokio::time::sleep(Duration::from_millis(wait)).await;
        }
        first = false;
        match loop_gate(&st.lens, session) {
            Gate::Dead => break,
            Gate::Skip => continue,
            Gate::Alive => {}
        }

        // 重框会递增行号，新区域与旧区域的帧、去重历史和上下文互不复用。
        let current = st.lens.line.load(Ordering::SeqCst);
        if current != line_id {
            line_id = current;
            last_hash = None;
            tracker = SubtitleTracker::default();
            empty_ticks = 0;
            hinted = false;
        }
        let region = *st.lens.region.lock();
        let rarg = region_arg(region);
        let ok = tokio::process::Command::new("/usr/sbin/screencapture")
            .args(["-x", "-o", "-t", "png", "-R", &rarg])
            .arg(tmp.path())
            .status()
            .await
            .map(|s| s.success())
            .unwrap_or(false);
        // screencapture 是外部进程，返回时会话可能已停/暂停/重框：先过闸口
        match frame_gate(&st.lens, session, line_id) {
            Gate::Dead => break,
            Gate::Skip => continue,
            Gate::Alive => {}
        }
        if !ok {
            log::debug!("字幕镜截屏失败（screencapture 非 0 退出）");
            continue;
        }
        let Ok(bytes) = tokio::fs::read(tmp.path()).await else { continue };
        match frame_gate(&st.lens, session, line_id) {
            Gate::Dead => break,
            Gate::Skip => continue,
            Gate::Alive => {}
        }
        let hash = frame_hash(&bytes);
        if Some(hash) == last_hash {
            tracker.note_idle();
            continue;
        }
        tracker.wake(); // 画面有变化：立即回到基础采样率

        let p = tmp.path().to_path_buf();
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
        // OCR 动辄几百毫秒：出结果前会话失效就整帧丢弃，不许再碰
        // SubtitleTracker / 词典扫描 / LensEvent / 翻译任务
        match frame_gate(&st.lens, session, line_id) {
            Gate::Dead => break,
            Gate::Skip => continue,
            Gate::Alive => {}
        }
        // 只有成功识别且仍有效的帧才可复用，失败后同一画面仍会重试。
        last_hash = Some(hash);
        let text = textproc::merge(&lines).replace("\n\n", "\n");
        let norm = textproc::normalize(&text);
        if norm.len() < 2 {
            tracker.note_idle();
            empty_ticks += 1;
            if empty_ticks == 12 && !hinted && !tracker.seen_any() {
                hinted = true;
                log::warn!("字幕镜长时间没有看到字幕（可能缺少屏幕录制权限）");
                emit(&app, LensEvent::Hint {
                    message: "还没看到字幕。若一直如此，请在「系统设置 → 隐私与安全性 → 屏幕录制」允许 Glance，并重启 Glance 生效".into(),
                });
            }
            continue;
        }
        empty_ticks = 0;
        let Some(ctx) = tracker.accept(&text, &norm) else { continue };

        let id = line_id + 1;
        if st
            .lens
            .line
            .compare_exchange(line_id, id, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            continue;
        }
        line_id = id;
        emit(&app, LensEvent::Source { id, text: text.clone() });

        let app_name = st.lens.app_name.lock().clone();
        let hits = st.lexicon.lock().scan(&text, &app_name);
        if !hits.is_empty() {
            let echoed = hits.iter().any(|h| h.echoed);
            emit(&app, LensEvent::Hits { id, hits });
            if echoed {
                crate::refresh_review_badge(&app);
            }
        }

        translate_line(app.clone(), session, id, text, ctx);
    }
    // TempFileGuard drop：会话结束自动删临时帧文件
}

fn translate_line(app: AppHandle, session: u64, id: u64, text: String, previous: Vec<String>) {
    if textproc::check_input_len(&text).is_err() {
        log::warn!("字幕镜跳过超长字幕行（{} 字）", text.chars().count());
        emit(&app, LensEvent::Done { id });
        return;
    }
    tauri::async_runtime::spawn(async move {
        let st = app.state::<AppState>();
        let canceled = || line_canceled(&st.lens, session, id);
        if canceled() {
            return;
        }
        let cfg = st.config.lock().clone();
        // "auto" 时按这句字幕的文字体系解析目标语言，并计入缓存键
        let target_lang = textproc::resolve_target_lang(&text, &cfg.target_lang);
        let mode = translate::Mode::Subtitle { previous };
        let key = mode.cache_key(&cfg, target_lang, &text).memory;
        let cached = st.cache.lock().get(&key);
        if let Some(hit) = cached {
            if canceled() {
                return;
            }
            logging::record_translate_ms(0);
            emit(&app, LensEvent::Delta { id, text: hit });
            emit(&app, LensEvent::Done { id });
            return;
        }
        let started = std::time::Instant::now();
        let mut full = String::new();
        let res = translate::stream(
            &cfg,
            &text,
            mode,
            target_lang,
            translate::STREAM_TIMEOUT,
            canceled,
            |d| {
                if canceled() {
                    return false;
                }
                full.push_str(d);
                emit(&app, LensEvent::Delta { id, text: d.to_string() });
                true
            },
        )
        .await;
        if canceled() {
            return;
        }
        match translate::completed(res, &full) {
            Ok(()) => {
                logging::record_translate_ms(started.elapsed().as_millis() as u64);
                st.cache.lock().put(key, full);
                emit(&app, LensEvent::Done { id });
            }
            Err(message) => {
                log::warn!("字幕镜翻译未完成");
                emit(&app, LensEvent::Error { id, message });
            }
        }
    });
}

impl LensState {
    pub fn app_name_clone(&self) -> String {
        self.app_name.lock().clone()
    }

    /// 遮罩当前所在显示器的逻辑边界
    fn current_monitor(&self) -> Option<LogicalRect> {
        let monitors = self.monitors.lock();
        monitors.get(*self.monitor_idx.lock()).copied()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> LogicalRect {
        LogicalRect { x, y, w, h }
    }

    // ---------- 坐标换算 ----------

    #[test]
    fn monitor_rect_physical_to_logical() {
        // 1x 主屏：原样
        let m = logical_monitor_rect(0, 0, 1920, 1080, 1.0);
        assert_eq!([m.x, m.y, m.w, m.h], [0.0, 0.0, 1920.0, 1080.0]);
        // 2x Retina 主屏：物理 ÷2
        let m = logical_monitor_rect(0, 0, 2880, 1800, 2.0);
        assert_eq!([m.x, m.y, m.w, m.h], [0.0, 0.0, 1440.0, 900.0]);
        // 1x 副屏在主屏左侧：负原点保留
        let m = logical_monitor_rect(-1920, 0, 1920, 1080, 1.0);
        assert_eq!([m.x, m.y, m.w, m.h], [-1920.0, 0.0, 1920.0, 1080.0]);
        // 1.5x 分数缩放
        let m = logical_monitor_rect(0, 0, 3840, 2160, 1.5);
        assert_eq!([m.x, m.y, m.w, m.h], [0.0, 0.0, 2560.0, 1440.0]);
        // 2x Retina 副屏负原点：物理 -2560 → 逻辑 -1280
        let m = logical_monitor_rect(-2560, 180, 2560, 1440, 2.0);
        assert_eq!([m.x, m.y, m.w, m.h], [-1280.0, 90.0, 1280.0, 720.0]);
        // 非法 scale_factor 兜底 1x
        assert_eq!(logical_monitor_rect(0, 0, 100, 100, 0.0).w, 100.0);
        assert_eq!(logical_monitor_rect(0, 0, 100, 100, f64::NAN).w, 100.0);
    }

    #[test]
    fn monitor_index_at_physical_point() {
        let mons = [(0, 0, 1440, 900), (-1920, 0, 1920, 1080)];
        assert_eq!(monitor_index_at(&mons, 100.0, 100.0), Some(0));
        assert_eq!(monitor_index_at(&mons, -100.0, 50.0), Some(1));
        assert_eq!(monitor_index_at(&mons, 1439.0, 899.0), Some(0));
        // 右/下缘开区间之外 → 落空
        assert_eq!(monitor_index_at(&mons, 1440.0, 0.0), None);
        assert_eq!(monitor_index_at(&mons, 5000.0, 0.0), None);
    }

    #[test]
    fn rect_contains_edges() {
        let m = r(-1920.0, 0.0, 1920.0, 1080.0);
        assert!(rect_contains(m, -1920.0, 0.0));
        assert!(rect_contains(m, -1.0, 1079.0));
        assert!(!rect_contains(m, 0.0, 0.0)); // 右缘开区间
        assert!(!rect_contains(m, -1921.0, 0.0));
    }

    #[test]
    fn clamp_region_cuts_overflow() {
        let m = r(0.0, 0.0, 1440.0, 900.0);
        // 区域拖出右/下边界 → 裁回屏内
        let c = clamp_region(r(1400.0, 880.0, 100.0, 60.0), m).unwrap();
        assert_eq!([c.x, c.y, c.w, c.h], [1400.0, 880.0, 40.0, 20.0]);
        // 左上越界 → 裁到原点
        let c = clamp_region(r(-50.0, -20.0, 200.0, 100.0), m).unwrap();
        assert_eq!([c.x, c.y, c.w, c.h], [0.0, 0.0, 150.0, 80.0]);
        // 完全落屏外 → 丢弃
        assert!(clamp_region(r(2000.0, 0.0, 100.0, 40.0), m).is_none());
        assert!(clamp_region(r(0.0, 0.0, 0.0, 0.0), m).is_none());
    }

    #[test]
    fn clamp_region_rejects_tiny() {
        let m = r(0.0, 0.0, 1440.0, 900.0);
        assert!(clamp_region(r(100.0, 100.0, 15.9, 40.0), m).is_none()); // <16 宽
        assert!(clamp_region(r(100.0, 100.0, 40.0, 11.9), m).is_none()); // <12 高
        assert!(clamp_region(r(100.0, 100.0, 16.0, 12.0), m).is_some()); // 下限合法
    }

    #[test]
    fn clamp_region_on_negative_monitor() {
        // 负原点副屏上的裁切（坐标系整体左移）
        let m = r(-1920.0, 0.0, 1920.0, 1080.0);
        let c = clamp_region(r(-100.0, 500.0, 200.0, 60.0), m).unwrap();
        assert_eq!([c.x, c.y, c.w, c.h], [-100.0, 500.0, 100.0, 60.0]);
        // 完全在主屏上 → 对这块副屏来说是屏外
        assert!(clamp_region(r(100.0, 500.0, 200.0, 60.0), m).is_none());
    }

    #[test]
    fn frame_hash_deterministic_and_sensitive() {
        // 同一输入 → 同一哈希；改 1 个字节 → 不同哈希（小缓冲逐字节哈希）
        let mut png = b"fake-png-bytes-for-subtitle-crop".to_vec();
        let h1 = frame_hash(&png);
        assert_eq!(h1, frame_hash(&png));
        let i = png.len() / 2;
        png[i] ^= 0xFF;
        assert_ne!(h1, frame_hash(&png));
        assert_ne!(frame_hash(b""), frame_hash(b"a"));
    }

    #[test]
    fn frame_hash_large_buffer_sampled_but_deterministic() {
        // >64KB 走定距采样：确定性不变；落在采样点上的差异仍可辨
        let big = vec![0xABu8; 200 * 1024];
        assert_eq!(frame_hash(&big), frame_hash(&big));
        let mut changed = big.clone();
        changed[0] ^= 0xFF; // 下标 0 必在采样点里
        assert_ne!(frame_hash(&big), frame_hash(&changed));
        // 长度差异（采样点相同）也靠长度因子区分开
        let longer = vec![0xABu8; 200 * 1024 + 1];
        assert_ne!(frame_hash(&big), frame_hash(&longer));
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
    fn bar_stays_inside_negative_monitor() {
        // 副屏在原点左侧：译文条照样夹回屏内
        let monitor = r(-1920.0, 0.0, 1920.0, 1080.0);
        let (w, x, _) = bar_geometry(r(-1500.0, 700.0, 600.0, 50.0), monitor);
        assert!(x >= -1920.0 + 12.0 - 1e-9);
        assert!(x + w <= -1920.0 + 1920.0 - 12.0 + 1e-9);
    }

    #[test]
    fn sampling_adaptive_backoff_ladder() {
        // 0–4 帧：原速
        for i in 0..=4 {
            assert_eq!(sample_interval(700, i), 700, "idle={i}");
        }
        // 5–11 帧：1.5x，封顶 2400
        assert_eq!(sample_interval(700, 5), 1050);
        assert_eq!(sample_interval(700, 11), 1050);
        assert_eq!(sample_interval(2000, 8), 2400);
        // 12–24 帧：2x，封顶 3000
        assert_eq!(sample_interval(700, 12), 1400);
        assert_eq!(sample_interval(700, 24), 1400);
        assert_eq!(sample_interval(2000, 20), 3000);
        // ≥25 帧：3 秒（base 已超 3000 时保持 base）
        assert_eq!(sample_interval(700, 25), 3000);
        assert_eq!(sample_interval(300, 999), 3000);
        assert_eq!(sample_interval(3500, 30), 3500);
        // 帧变化后 idle=0 → 立即回 base
        assert_eq!(sample_interval(700, 0), 700);
    }

    // ---------- 会话失效闸口（截屏 / OCR 返回后必须再过一遍） ----------

    #[test]
    fn ready_is_consumed_once_only_by_the_current_window() {
        let lens = LensState::default();
        assert!(!take_start(&lens, 0));
        lens.session.store(3, Ordering::SeqCst);
        lens.pending_start.store(3, Ordering::SeqCst);
        assert!(!take_start(&lens, 3));
        lens.running.store(true, Ordering::SeqCst);
        assert!(!take_start(&lens, 1));
        assert!(take_start(&lens, 3));
        assert!(!take_start(&lens, 3));
        lens.pending_start.store(4, Ordering::SeqCst);
        lens.session.store(5, Ordering::SeqCst);
        assert!(!take_start(&lens, 4));
    }

    #[test]
    fn live_translation_continues_and_stale_frames_are_dropped() {
        let lens = LensState::default();
        lens.session.store(4, Ordering::SeqCst);
        lens.line.store(8, Ordering::SeqCst);
        assert!(!line_canceled(&lens, 4, 8));
        assert_eq!(frame_gate(&lens, 4, 8), Gate::Alive);
        lens.paused.store(true, Ordering::SeqCst);
        assert_eq!(frame_gate(&lens, 4, 8), Gate::Skip);
        lens.line.store(9, Ordering::SeqCst);
        lens.paused.store(false, Ordering::SeqCst);
        assert_eq!(frame_gate(&lens, 4, 8), Gate::Skip);
        assert!(line_canceled(&lens, 4, 8));
        assert!(!line_canceled(&lens, 4, 9));
        lens.session.store(5, Ordering::SeqCst);
        assert!(line_canceled(&lens, 4, 9));
        assert_eq!(frame_gate(&lens, 4, 9), Gate::Dead);
    }

    #[test]
    fn gate_dead_when_session_superseded() {
        let lens = LensState::default();
        lens.session.store(1, Ordering::SeqCst);
        assert_eq!(loop_gate(&lens, 1), Gate::Alive);
        // stop() / 新一轮 start() 把 session 换掉：本循环必须判死退出
        lens.session.store(2, Ordering::SeqCst);
        assert_eq!(loop_gate(&lens, 1), Gate::Dead);
        // 新会话自己是活的
        assert_eq!(loop_gate(&lens, 2), Gate::Alive);
    }

    #[test]
    fn gate_skips_when_paused_or_reselecting() {
        let lens = LensState::default();
        lens.session.store(1, Ordering::SeqCst);
        lens.paused.store(true, Ordering::SeqCst);
        assert_eq!(loop_gate(&lens, 1), Gate::Skip);
        lens.paused.store(false, Ordering::SeqCst);
        lens.reselecting.store(true, Ordering::SeqCst);
        assert_eq!(loop_gate(&lens, 1), Gate::Skip);
        lens.reselecting.store(false, Ordering::SeqCst);
        assert_eq!(loop_gate(&lens, 1), Gate::Alive);
        // 会话失效优先于暂停：直接判死，循环不再回来
        lens.paused.store(true, Ordering::SeqCst);
        lens.session.store(9, Ordering::SeqCst);
        assert_eq!(loop_gate(&lens, 1), Gate::Dead);
    }

    #[test]
    fn tracker_idle_resets_on_frame_change() {
        let mut t = SubtitleTracker::default();
        t.note_idle();
        t.note_idle();
        assert_eq!(t.idle(), 2);
        t.wake();
        assert_eq!(t.idle(), 0);
    }

    // ---------- SubtitleTracker ----------

    fn acc(t: &mut SubtitleTracker, text: &str) -> Option<Vec<String>> {
        t.accept(text, &textproc::normalize(text))
    }

    #[test]
    fn tracker_rejects_flicker_loop_aba() {
        let mut t = SubtitleTracker::default();
        assert!(acc(&mut t, "Now is the time").is_some());
        assert!(acc(&mut t, "For all good men").is_some());
        // A→B→A：A 已落在窗口里，回环算闪烁不算新句
        assert!(acc(&mut t, "Now is the time").is_none());
    }

    #[test]
    fn tracker_rejects_flicker_loop_abca() {
        let mut t = SubtitleTracker::default();
        assert!(acc(&mut t, "line alpha one").is_some());
        assert!(acc(&mut t, "line bravo two").is_some());
        assert!(acc(&mut t, "line charlie three").is_some());
        // A→B→C→A 同样按住
        assert!(acc(&mut t, "line alpha one").is_none());
    }

    #[test]
    fn tracker_window_evicts_oldest() {
        let mut t = SubtitleTracker::default();
        // 六条差异足够大的台词，全部先被接受
        let lines = [
            "the quick brown fox",
            "jumps over lazy dogs",
            "pack my box with five",
            "dozen liquor jugs now",
            "how vexingly quick daft",
            "zebras jump and play",
        ];
        for l in &lines {
            assert!(acc(&mut t, l).is_some(), "{l} should be new");
        }
        // 窗口容量 5：第 0 行已被挤出，再出现算新句（窗口变 [1..5, 0]）
        assert!(acc(&mut t, lines[0]).is_some());
        // 第 5 行还在窗口里 → 仍被按住
        assert!(acc(&mut t, lines[5]).is_none());
    }

    #[test]
    fn tracker_context_keeps_last_three() {
        let mut t = SubtitleTracker::default();
        assert!(acc(&mut t, "ctx line 0").unwrap().is_empty());
        assert_eq!(acc(&mut t, "ctx line 1").unwrap(), vec!["ctx line 0"]);
        for i in 2..5 {
            acc(&mut t, &format!("ctx line {i}"));
        }
        // 只保留最近 3 行
        assert_eq!(
            acc(&mut t, "ctx line 5").unwrap(),
            vec!["ctx line 2", "ctx line 3", "ctx line 4"]
        );
    }

    #[test]
    fn tracker_ignores_same_line_jitter() {
        let mut t = SubtitleTracker::default();
        assert!(acc(&mut t, "I can't believe you did that").is_some());
        // 一个 OCR 误字仍算同行
        assert!(acc(&mut t, "I can't beIieve you did that").is_none());
    }

    #[test]
    fn tracker_accepts_growing_line() {
        let mut t = SubtitleTracker::default();
        assert!(acc(&mut t, "I think we").is_some());
        // 同一句显著变长（逐词补全）→ 接受为更新
        assert!(acc(&mut t, "I think we should really go now").is_some());
    }

    #[test]
    fn tracker_rejects_truncated_echo() {
        let mut t = SubtitleTracker::default();
        assert!(acc(&mut t, "This is a much longer subtitle line").is_some());
        // OCR 少认了尾巴 → 旧句的截短回读，不算新句
        assert!(acc(&mut t, "This is a").is_none());
    }

    #[test]
    fn tracker_idle_counts_and_resets() {
        let mut t = SubtitleTracker::default();
        assert_eq!(t.idle(), 0);
        assert!(!t.seen_any());
        t.note_idle();
        t.note_idle();
        assert_eq!(t.idle(), 2);
        assert!(acc(&mut t, "a fresh line").is_some());
        assert_eq!(t.idle(), 0);
        assert!(t.seen_any());
        // 重复也算空闲
        assert!(acc(&mut t, "a fresh line").is_none());
        assert_eq!(t.idle(), 1);
    }

    #[test]
    fn extends_and_truncates_helpers() {
        assert!(extends_line("ithinkwe", "ithinkweshouldgo"));
        assert!(!extends_line("ithinkwe", "ithinkwe"));          // 没变长
        assert!(!extends_line("", "anything"));                 // 当前为空
        assert!(!extends_line("abc", "abdextraextra"));         // 前缀不同
        assert!(!extends_line("ithinkwe", "ithi"));             // 变短
        assert!(truncates_line("ithinkweshouldgo", "ithink"));
        assert!(!truncates_line("ithink", "ithinkweshouldgo")); // 方向反了
        assert!(!truncates_line("abc", "ab"));                  // 截得太少（<5 差）
        assert!(!truncates_line("abc", ""));
    }
}
