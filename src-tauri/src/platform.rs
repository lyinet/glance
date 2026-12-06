//! macOS 原生细节：前台应用名、悬浮窗口层级、防截屏
use tauri::WebviewWindow;

#[derive(Clone, Copy)]
pub enum Level {
    /// 浮在普通窗口和全屏视频之上
    Floating,
    /// 框选遮罩：盖住菜单栏和 Dock
    Selector,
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
            ns.setLevel(match level {
                Level::Floating => objc2_app_kit::NSStatusWindowLevel,
                Level::Selector => objc2_app_kit::NSScreenSaverWindowLevel,
            });
            ns.setHidesOnDeactivate(false);
            // 我们自己的窗口不出现在截图里：字幕镜不会把译文条再识别一遍，录屏也更干净
            ns.setSharingType(NSWindowSharingType::None);
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn make_overlay(_win: &WebviewWindow, _level: Level) {}
