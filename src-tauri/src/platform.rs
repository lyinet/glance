//! macOS 原生细节：前台应用名、悬浮窗口层级、防截屏、贴边安全区定位
use tauri::WebviewWindow;

// ---------------- 窗口定位：纯几何，保证浮窗永远落在可用工作区内 ----------------

/// 显示器的可用工作区（物理像素）。macOS 的 visibleFrame 口径：
/// 已排除菜单栏、刘海（notch）安全区和任意边缘的 Dock。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

/// 光标与浮窗之间的间距（物理像素）
const CURSOR_GAP: i32 = 16;

/// 在鼠标附近放窗口的几何计算：
/// 默认放在光标右下方；右缘放不下就翻到光标左侧，下缘放不下就翻到光标上方；
/// 最终严格夹进 work_area 留出 margin 内边距——浮窗绝不躲到菜单栏/刘海/Dock 底下。
/// 副屏负原点、Retina 物理坐标、窗口比工作区还大（钉在内边距左上角）都安全。
pub fn place_near_cursor(cursor: (i32, i32), win_size: (i32, i32), work: WorkArea, margin: i32) -> (i32, i32) {
    let (cx, cy) = cursor;
    let (ww, wh) = win_size;
    let min_x = work.x + margin;
    let min_y = work.y + margin;
    // 允许 max < min（窗口比工作区大）：clamp 时统一钉在 min 上，绝不会 panic
    let max_x = work.x + work.w - ww - margin;
    let max_y = work.y + work.h - wh - margin;

    // 首选右下；放不下就翻向另一侧；两边都放不下交给 clamp
    let x = if cx + CURSOR_GAP <= max_x {
        cx + CURSOR_GAP
    } else if cx - CURSOR_GAP - ww >= min_x {
        cx - CURSOR_GAP - ww
    } else {
        cx + CURSOR_GAP
    };
    let y = if cy + CURSOR_GAP <= max_y {
        cy + CURSOR_GAP
    } else if cy - CURSOR_GAP - wh >= min_y {
        cy - CURSOR_GAP - wh
    } else {
        cy + CURSOR_GAP
    };

    (x.clamp(min_x, max_x.max(min_x)), y.clamp(min_y, max_y.max(min_y)))
}

#[derive(Clone, Copy)]
pub enum Level {
    /// 未置顶的主窗口
    Normal,
    /// 浮在普通窗口和全屏视频之上
    Floating,
    /// 框选遮罩：盖住菜单栏和 Dock
    Selector,
}

#[cfg(target_os = "macos")]
impl Level {
    fn native(self) -> objc2_app_kit::NSWindowLevel {
        match self {
            Self::Normal => objc2_app_kit::NSNormalWindowLevel,
            Self::Floating => objc2_app_kit::NSStatusWindowLevel,
            Self::Selector => objc2_app_kit::NSScreenSaverWindowLevel,
        }
    }
}

#[cfg(target_os = "macos")]
pub fn frontmost_app() -> String {
    use objc2_app_kit::NSWorkspace;
    NSWorkspace::sharedWorkspace()
        .frontmostApplication()
        .and_then(|a| a.localizedName())
        .map(|s| s.to_string())
        .unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
pub fn frontmost_app() -> String {
    String::new()
}

/// 形如 "Version 15.2 (Build 24C101)" 的系统版本串，写进启动日志便于排查
#[cfg(target_os = "macos")]
pub fn os_version() -> String {
    objc2_foundation::NSProcessInfo::processInfo()
        .operatingSystemVersionString()
        .to_string()
}

#[cfg(not(target_os = "macos"))]
pub fn os_version() -> String {
    std::env::consts::OS.to_string()
}

// ---------------- 屏幕录制权限：只读预检 + 直达系统设置面板 ----------------

/// 权限缺失时的统一引导文案：截图报错、字幕镜启动、引导卡、诊断面板共用
pub const SCREEN_PERMISSION_HINT: &str =
    "尚未获得「屏幕录制」权限：请在「系统设置 → 隐私与安全性 → 屏幕与系统音频录制」中允许 Glance（若列表未出现，点「打开系统设置」会自动向系统登记，或点左下角「+」添加 Glance.app；勾选后重启 Glance 生效）";

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    /// CGPreflightScreenCaptureAccess()：只读查询当前进程是否已被授予屏幕录制权限。
    /// 注意：只读预检不触发系统登记；登记/弹窗只发生在用户明确点权限按钮或发起截图时。
    fn CGPreflightScreenCaptureAccess() -> bool;
    /// CGRequestScreenCaptureAccess()：把当前应用登记进屏幕录制列表；符合系统条件时弹原生授权框。
    fn CGRequestScreenCaptureAccess() -> bool;
    fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
}

/// Only used for the opt-in capture benchmark. No event tap or pointer coordinates.
#[cfg(target_os = "macos")]
pub fn seconds_since_left_up() -> f64 {
    const COMBINED_SESSION: i32 = 0;
    const LEFT_MOUSE_UP: u32 = 2;
    // SAFETY: CoreGraphics takes two scalar enum values and returns a time interval.
    unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION, LEFT_MOUSE_UP) }
}

#[cfg(not(target_os = "macos"))]
pub fn seconds_since_left_up() -> f64 {
    f64::NAN
}

#[cfg(target_os = "macos")]
pub fn seconds_since_left_down() -> f64 {
    const COMBINED_SESSION: i32 = 0;
    const LEFT_MOUSE_DOWN: u32 = 1;
    // SAFETY: same scalar query as seconds_since_left_up; no event contents.
    unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION, LEFT_MOUSE_DOWN) }
}

#[cfg(not(target_os = "macos"))]
pub fn seconds_since_left_down() -> f64 {
    f64::NAN
}

/// 屏幕录制权限的只读预检：已授权返回 true，非 macOS 平台恒 true
#[cfg(target_os = "macos")]
pub fn has_screen_capture_permission() -> bool {
    // SAFETY: 只读查询、无副作用，任意线程调用都安全（macOS 10.15+）
    unsafe { CGPreflightScreenCaptureAccess() }
}

#[cfg(not(target_os = "macos"))]
pub fn has_screen_capture_permission() -> bool {
    true
}

/// 明确请求屏幕录制权限：让 macOS TCC 把 Glance 登记进列表（符合条件时弹原生授权框）
#[cfg(target_os = "macos")]
pub fn request_screen_capture_permission() -> bool {
    // SAFETY: CoreGraphics 公开 API，返回调用前是否已授权；任意线程调用都安全
    unsafe { CGRequestScreenCaptureAccess() }
}

#[cfg(not(target_os = "macos"))]
pub fn request_screen_capture_permission() -> bool {
    true
}

/// 一键直达「系统设置 → 隐私与安全性 → 屏幕录制」面板
#[cfg(target_os = "macos")]
pub fn open_screen_recording_settings() -> anyhow::Result<()> {
    // 先登记再打开面板：否则系统设置里可能根本没有 Glance 这一项可勾选
    if !has_screen_capture_permission() {
        let _ = request_screen_capture_permission();
    }
    let st = std::process::Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
        .status()?;
    if st.success() {
        Ok(())
    } else {
        anyhow::bail!("无法打开系统设置（open 退出码 {st}）")
    }
}

#[cfg(not(target_os = "macos"))]
pub fn open_screen_recording_settings() -> anyhow::Result<()> {
    anyhow::bail!("屏幕录制权限设置仅支持 macOS")
}

/// 从可执行文件路径反推外层 .app bundle；普通命令行二进制原样返回
pub fn resolve_app_bundle_path(exe: &std::path::Path) -> std::path::PathBuf {
    exe.ancestors()
        .find(|p| p.extension().is_some_and(|ext| ext == "app"))
        .map_or_else(|| exe.to_path_buf(), std::path::Path::to_path_buf)
}

/// 在 Finder 中定位 Glance.app（开发期直接跑二进制时定位该二进制）
#[cfg(target_os = "macos")]
pub fn reveal_app_in_finder() -> anyhow::Result<()> {
    let exe = std::env::current_exe()?;
    let target = resolve_app_bundle_path(&exe);
    let st = std::process::Command::new("/usr/bin/open").arg("-R").arg(&target).status()?;
    if st.success() {
        Ok(())
    } else {
        anyhow::bail!("无法在 Finder 中定位 {}（open 退出码 {st}）", target.display())
    }
}

#[cfg(not(target_os = "macos"))]
pub fn reveal_app_in_finder() -> anyhow::Result<()> {
    anyhow::bail!("Finder 定位仅支持 macOS")
}

#[cfg(target_os = "macos")]
pub fn make_overlay(win: &WebviewWindow, level: Level) {
    use objc2_app_kit::{NSWindow, NSWindowCollectionBehavior, NSWindowSharingType};
    if let Ok(ptr) = win.ns_window() {
        unsafe {
            let ns: &NSWindow = &*(ptr as *const NSWindow);
            ns.setCollectionBehavior(
                NSWindowCollectionBehavior::CanJoinAllSpaces
                    | NSWindowCollectionBehavior::FullScreenAuxiliary
                    | NSWindowCollectionBehavior::Stationary
                    | NSWindowCollectionBehavior::IgnoresCycle,
            );
            ns.setLevel(level.native());
            ns.setHidesOnDeactivate(false);
            // 我们自己的窗口不出现在截图里：字幕镜不会把译文条再识别一遍，录屏也更干净
            ns.setSharingType(NSWindowSharingType::None);
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn make_overlay(_win: &WebviewWindow, _level: Level) {}

#[cfg(target_os = "macos")]
fn with_native_window<T>(
    win: &WebviewWindow,
    action: impl FnOnce(&objc2_app_kit::NSWindow) -> T,
) -> Option<T> {
    let _main = objc2::MainThreadMarker::new()?;
    let ptr = win.ns_window().ok()?;
    // SAFETY: The WebviewWindow owns this NSWindow. Borrow it only for this
    // synchronous call on the AppKit thread, never across an IPC response.
    let ns = unsafe { ptr.cast::<objc2_app_kit::NSWindow>().as_ref()? };
    Some(action(ns))
}

#[cfg(target_os = "macos")]
pub fn set_main_pinned(win: &WebviewWindow, pinned: bool) -> Result<(), &'static str> {
    let level = if pinned { Level::Floating } else { Level::Normal }.native();
    let applied = with_native_window(win, |ns| {
        ns.setLevel(level);
        ns.level() == level
    });
    if applied == Some(true) {
        Ok(())
    } else {
        Err("pinFailed")
    }
}

#[cfg(not(target_os = "macos"))]
pub fn set_main_pinned(win: &WebviewWindow, pinned: bool) -> Result<(), &'static str> {
    win.set_always_on_top(pinned).map_err(|_| "pinFailed")
}

/// Ignore stale blur notifications, explicit hides and native file pickers.
#[cfg(target_os = "macos")]
pub fn can_hide_after_blur(win: &WebviewWindow) -> bool {
    with_native_window(win, |ns| {
        ns.isVisible() && !ns.isKeyWindow() && ns.attachedSheet().is_none()
    })
    .unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
pub fn can_hide_after_blur(win: &WebviewWindow) -> bool {
    win.is_visible().unwrap_or(false) && !win.is_focused().unwrap_or(true)
}

// ---------------- 剪贴板：原生 NSPasteboard（不再 fork pbpaste/pbcopy/osascript） ----------------

#[cfg(target_os = "macos")]
fn write_text_on(pb: &objc2_app_kit::NSPasteboard, text: &str) -> anyhow::Result<()> {
    use objc2_app_kit::NSPasteboardTypeString;
    use objc2_foundation::NSString;
    pb.clearContents();
    // SAFETY: extern static 常量，只读引用
    let ok = unsafe { pb.setString_forType(&NSString::from_str(text), NSPasteboardTypeString) };
    if ok {
        Ok(())
    } else {
        anyhow::bail!("NSPasteboard 拒绝写入文本")
    }
}

#[cfg(target_os = "macos")]
fn read_text_on(pb: &objc2_app_kit::NSPasteboard) -> String {
    use objc2_app_kit::NSPasteboardTypeString;
    // SAFETY: extern static 常量，只读引用
    unsafe { pb.stringForType(NSPasteboardTypeString) }
        .map(|s| s.to_string())
        .unwrap_or_default()
}

#[cfg(target_os = "macos")]
fn write_png_on(pb: &objc2_app_kit::NSPasteboard, png_bytes: &[u8]) -> anyhow::Result<()> {
    use objc2_app_kit::NSPasteboardTypePNG;
    use objc2_foundation::NSData;
    pb.clearContents();
    let data = NSData::with_bytes(png_bytes);
    // SAFETY: extern static 常量，只读引用
    let ok = unsafe { pb.setData_forType(Some(&data), NSPasteboardTypePNG) };
    if ok {
        Ok(())
    } else {
        anyhow::bail!("NSPasteboard 拒绝写入图片")
    }
}

/// 读系统剪贴板里的纯文本；没有文本时返回空串
#[cfg(target_os = "macos")]
pub fn clipboard_read_text() -> anyhow::Result<String> {
    Ok(read_text_on(&objc2_app_kit::NSPasteboard::generalPasteboard()))
}

/// 把文本写进系统剪贴板（覆盖原有内容）
#[cfg(target_os = "macos")]
pub fn clipboard_write_text(text: &str) -> anyhow::Result<()> {
    write_text_on(&objc2_app_kit::NSPasteboard::generalPasteboard(), text)
}

/// 把 PNG 字节写进系统剪贴板（周报图片可以直接粘贴到微信/小红书）
#[cfg(target_os = "macos")]
pub fn clipboard_write_png(png_bytes: &[u8]) -> anyhow::Result<()> {
    write_png_on(&objc2_app_kit::NSPasteboard::generalPasteboard(), png_bytes)
}

#[cfg(not(target_os = "macos"))]
pub fn clipboard_read_text() -> anyhow::Result<String> {
    Ok(String::new())
}

#[cfg(not(target_os = "macos"))]
pub fn clipboard_write_text(_text: &str) -> anyhow::Result<()> {
    anyhow::bail!("剪贴板写入仅支持 macOS")
}

#[cfg(not(target_os = "macos"))]
pub fn clipboard_write_png(_png_bytes: &[u8]) -> anyhow::Result<()> {
    anyhow::bail!("剪贴板写入仅支持 macOS")
}

// ---------------- place_near_cursor 几何单测（纯函数，全平台可跑） ----------------

#[cfg(test)]
mod geom_tests {
    use super::*;

    /// 1440×900 的 Retina 主屏（2x 物理像素）：菜单栏占顶部 48px，Dock 占底部 100px
    const WA: WorkArea = WorkArea { x: 0, y: 48, w: 2880, h: 1600 };
    const M: i32 = 24; // 12pt @ 2x
    const WIN: (i32, i32) = (920, 840); // 460×420 @2x

    /// 断言窗口完整落在工作区 margin 之内
    fn inside(p: (i32, i32), win: (i32, i32), wa: WorkArea, m: i32) {
        assert!(p.0 >= wa.x + m, "左缘出界 x={}", p.0);
        assert!(p.1 >= wa.y + m, "上缘出界 y={}", p.1);
        assert!(p.0 + win.0 <= wa.x + wa.w - m, "右缘出界 x={}", p.0);
        assert!(p.1 + win.1 <= wa.y + wa.h - m, "下缘出界 y={}", p.1);
    }

    #[test]
    fn center_prefers_below_right() {
        let p = place_near_cursor((1440, 400), WIN, WA, M);
        assert_eq!(p, (1456, 416));
        inside(p, WIN, WA, M);
    }

    #[test]
    fn top_edge_stays_below_notch() {
        // 光标贴着刘海/菜单栏下缘：窗口往下放，顶缘仍留出 margin
        let p = place_near_cursor((300, 48), WIN, WA, M);
        assert!(p.1 >= WA.y + M);
        inside(p, WIN, WA, M);
    }

    #[test]
    fn bottom_edge_flips_above_dock() {
        // 光标贴近 Dock：下方放不下 → 翻到光标上方
        let p = place_near_cursor((1000, 1640), WIN, WA, M);
        assert_eq!(p.1, 1640 - 16 - WIN.1);
        assert!(p.1 + WIN.1 <= WA.y + WA.h - M);
        inside(p, WIN, WA, M);
    }

    #[test]
    fn right_edge_flips_left() {
        let p = place_near_cursor((2860, 400), WIN, WA, M);
        assert_eq!(p.0, 2860 - 16 - WIN.0);
        inside(p, WIN, WA, M);
    }

    #[test]
    fn left_edge_clamps_inside() {
        // 光标贴着工作区左缘：右侧放得下就留在右下，左侧绝不越界
        let p = place_near_cursor((WA.x + M, 500), WIN, WA, M);
        assert_eq!(p.0, WA.x + M + 16);
        inside(p, WIN, WA, M);
        // 极端：光标本身在边界外一点，依然夹回区内
        let p2 = place_near_cursor((WA.x - 50, 500), WIN, WA, M);
        assert_eq!(p2.0, WA.x + M);
        inside(p2, WIN, WA, M);
    }

    #[test]
    fn negative_origin_secondary_monitor() {
        // 主屏左边的竖屏副屏：负原点 + 左侧 Dock
        let wa = WorkArea { x: -2200, y: -300, w: 1200, h: 1600 };
        let p = place_near_cursor((-2150, -250), WIN, wa, M);
        inside(p, WIN, wa, M);
        // 副屏右缘贴边 → 往左翻
        let p2 = place_near_cursor((wa.x + wa.w - 30, 200), WIN, wa, M);
        assert_eq!(p2.0, wa.x + wa.w - 30 - 16 - WIN.0);
        inside(p2, WIN, wa, M);
    }

    #[test]
    fn tiny_work_area_pins_to_margin() {
        // 窗口比工作区还大：钉在内边距左上角，绝不 panic
        let wa = WorkArea { x: 100, y: 100, w: 300, h: 200 };
        let p = place_near_cursor((220, 180), WIN, wa, M);
        assert_eq!(p, (wa.x + M, wa.y + M));
        // 反向：工作区正常、窗口超高也一样
        let p2 = place_near_cursor((500, 500), (400, 4000), WA, M);
        assert_eq!(p2.1, WA.y + M);
        inside(p2, (400, 300), WA, M); // 顶部对齐后宽高内是安全的
    }

    #[test]
    fn corner_cursor_flip_both_axes() {
        // 右下角：两轴都翻
        let p = place_near_cursor((WA.x + WA.w - 10, WA.y + WA.h - 10), WIN, WA, M);
        assert_eq!(p, (WA.x + WA.w - 10 - 16 - WIN.0, WA.y + WA.h - 10 - 16 - WIN.1));
        inside(p, WIN, WA, M);
    }

    #[test]
    fn zero_margin_still_inside() {
        let p = place_near_cursor((1440, 800), WIN, WA, 0);
        inside(p, WIN, WA, 0);
    }

    #[test]
    fn app_bundle_path_prefers_enclosing_bundle() {
        let exe = std::path::Path::new("/Applications/Glance.app/Contents/MacOS/glance");
        assert_eq!(resolve_app_bundle_path(exe), std::path::PathBuf::from("/Applications/Glance.app"));
    }

    #[test]
    fn app_bundle_path_leaves_plain_binary_unchanged() {
        let exe = std::path::Path::new("/tmp/glance");
        assert_eq!(resolve_app_bundle_path(exe), exe);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use objc2::rc::Retained;
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypePNG, NSPasteboardTypeString};
    use objc2_foundation::NSString;

    /// 私有命名剪贴板：跑测试绝不碰用户的 generalPasteboard
    fn test_pb(tag: &str) -> Retained<NSPasteboard> {
        let name = format!("glance-test-{tag}-{}", std::process::id());
        NSPasteboard::pasteboardWithName(&NSString::from_str(&name))
    }

    #[test]
    fn text_roundtrip() {
        let pb = test_pb("text");
        write_text_on(&pb, "hello clipboard").unwrap();
        assert_eq!(read_text_on(&pb), "hello clipboard");
        // 再写一次覆盖旧内容
        write_text_on(&pb, "second write").unwrap();
        assert_eq!(read_text_on(&pb), "second write");
    }

    #[test]
    fn empty_and_unicode_roundtrip() {
        let pb = test_pb("unicode");
        for s in ["", "中文混排 English", "😀🎉 emoji", "换行\n和\ttab"] {
            write_text_on(&pb, s).unwrap();
            assert_eq!(read_text_on(&pb), s);
        }
    }

    #[test]
    fn screen_capture_preflight_links_and_returns_bool() {
        // 能链上 CoreGraphics 并安全返回（true/false 都是合法答案，只断言不崩溃）
        let _granted: bool = has_screen_capture_permission();
    }

    #[test]
    fn png_roundtrip() {
        let pb = test_pb("png");
        // 合法 PNG 文件头 + 随意几个字节
        let png: &[u8] = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR-glance";
        write_png_on(&pb, png).unwrap();
        // SAFETY: extern static 常量，只读引用
        let back = unsafe { pb.dataForType(NSPasteboardTypePNG) }
            .expect("PNG 数据没有写进剪贴板")
            .to_vec();
        assert_eq!(back, png);
        // 剪贴板里是图片时不该读到文本
        assert!(unsafe { pb.stringForType(NSPasteboardTypeString) }.is_none());
    }
}
