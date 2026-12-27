//! Metadata only. Never request images or inspect window titles.
use objc2_core_foundation::{CFDictionary, CFNumber, CFString, CFType, CGRect};
use objc2_core_graphics::{
    kCGWindowBounds, kCGWindowLayer, kCGWindowNumber, kCGWindowOwnerName, kCGWindowOwnerPID,
    CGRectMakeWithDictionaryRepresentation, CGWindowListCopyWindowInfo, CGWindowListOption,
};

pub fn windows(child: Option<u32>) -> Option<Vec<u32>> {
    let options =
        CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
    let list = CGWindowListCopyWindowInfo(options, 0)?;
    // SAFETY: the window list consists of CFString-keyed dictionaries of CF
    // values. Check each value's dynamic type before interpreting it.
    let list = unsafe { list.cast_unchecked::<CFDictionary<CFString, CFType>>() };
    let ids = list.iter().filter_map(|window| {
        let number = |key| window.get(key)?.downcast_ref::<CFNumber>()?.as_i32();
        // SAFETY: these are immutable CoreGraphics dictionary keys.
        let (layer, pid, owner, bounds, id) = unsafe {
            (
                kCGWindowLayer,
                kCGWindowOwnerPID,
                kCGWindowOwnerName,
                kCGWindowBounds,
                kCGWindowNumber,
            )
        };
        if number(layer)? <= 0 {
            return None;
        }
        let pid = u32::try_from(number(pid)?).ok()?;
        if child != Some(pid) {
            // Some system versions delegate the selection UI to a helper.
            let name = window.get(owner)?;
            if !name
                .downcast_ref::<CFString>()?
                .to_string()
                .eq_ignore_ascii_case("screencaptureui")
            {
                return None;
            }
        }
        let value = window.get(bounds)?;
        let dict = value.downcast_ref::<CFDictionary>()?;
        let mut rect = CGRect::default();
        // SAFETY: kCGWindowBounds is a CGRect dictionary; rect is writable.
        if !unsafe { CGRectMakeWithDictionaryRepresentation(Some(dict), &mut rect) }
            || rect.size.width < 200.0
            || rect.size.height < 200.0
        {
            return None; // exclude the cursor, tool palette and small indicators
        }
        u32::try_from(number(id)?).ok()
    });
    Some(ids.collect())
}
