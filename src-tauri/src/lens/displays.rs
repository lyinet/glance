//! Native display coordinates for the subtitle selector.
use crate::selection::Display;
use tauri::{AppHandle, WebviewWindow};

pub struct Layout {
    pub displays: Vec<Display>,
    pub cursor: Option<(f64, f64)>,
}

#[cfg(target_os = "macos")]
mod native {
    use super::*;
    use crate::selection::LogicalRect;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSEvent, NSScreen, NSWindow};
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    fn rect(frame: NSRect) -> LogicalRect {
        LogicalRect {
            x: frame.origin.x,
            y: frame.origin.y,
            w: frame.size.width,
            h: frame.size.height,
        }
    }

    // Physical origins scaled independently by each monitor can overlap.
    // Read frames AND the mouse in the same AppKit point coordinate system.
    pub fn layout(_app: &AppHandle) -> Option<Layout> {
        let screens = NSScreen::screens(MainThreadMarker::new()?);
        let primary = rect(screens.firstObject()?.frame());
        let top = primary.y + primary.h;
        let mouse = NSEvent::mouseLocation();
        let displays = screens
            .iter()
            .map(|screen| Display {
                bounds: rect(screen.frame()).flip_y(top),
                scale: screen.backingScaleFactor(),
            })
            .collect();
        Some(Layout {
            displays,
            cursor: Some((mouse.x, top - mouse.y)),
        })
    }

    // Move and resize the borderless overlay in one AppKit operation. After a
    // display change, reject the drag if the window no longer covers this screen.
    pub fn align(win: &WebviewWindow, display: Display, place: bool) -> bool {
        let Some(mtm) = MainThreadMarker::new() else {
            return false;
        };
        let screens = NSScreen::screens(mtm);
        let Some(primary) = screens.firstObject() else {
            return false;
        };
        let top = primary.frame().origin.y + primary.frame().size.height;
        let target = display.bounds.flip_y(top);
        if !screens
            .iter()
            .any(|s| rect(s.frame()) == target && s.backingScaleFactor() == display.scale)
        {
            return false;
        }
        let Ok(ptr) = win.ns_window() else {
            return false;
        };
        // SAFETY: Tauri owns this live NSWindow. Only borrow it synchronously
        // on the main thread, without keeping the pointer across callbacks.
        let Some(ns) = (unsafe { (ptr as *const NSWindow).as_ref() }) else {
            return false;
        };
        if place {
            let frame = NSRect::new(
                NSPoint::new(target.x, target.y),
                NSSize::new(target.w, target.h),
            );
            ns.setFrame_display(frame, true);
        }
        rect(ns.frame()) == target
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    use super::*;
    use crate::selection::from_physical;
    use tauri::{LogicalPosition, LogicalSize};

    pub fn layout(app: &AppHandle) -> Option<Layout> {
        let mut monitors = app.available_monitors().ok()?;
        if let Some(primary) = app.primary_monitor().ok().flatten() {
            monitors.sort_by_key(|m| m.position() != primary.position());
        }
        let mouse = app.cursor_position().ok();
        let mut cursor = None;
        let displays = monitors
            .iter()
            .map(|m| {
                let p = m.position();
                let s = m.size();
                let display = from_physical(p.x, p.y, s.width, s.height, m.scale_factor());
                if let Some(c) = mouse {
                    let point = (c.x / display.scale, c.y / display.scale);
                    if cursor.is_none() && display.bounds.contains(point.0, point.1) {
                        cursor = Some(point);
                    }
                }
                display
            })
            .collect();
        Some(Layout { displays, cursor })
    }

    pub fn align(win: &WebviewWindow, display: Display, place: bool) -> bool {
        let r = display.bounds;
        !place
            || (win.set_position(LogicalPosition::new(r.x, r.y)).is_ok()
                && win.set_size(LogicalSize::new(r.w, r.h)).is_ok())
    }
}

pub use native::{align, layout};
