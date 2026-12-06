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
