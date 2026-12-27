//! Main window only. Publish independent changes without locking the full config
//! (which can be held across a disk write), or losing a concurrent capture update.
use std::sync::atomic::{AtomicU8, Ordering};

const AUTO_HIDE: u8 = 1;
const PINNED: u8 = 2;
const CAPTURING: u8 = 4;

pub struct WindowPolicy(AtomicU8);

#[derive(Debug, PartialEq, Eq)]
pub enum CaptureStart {
    Busy,
    Hide,
    KeepVisible,
}

impl WindowPolicy {
    pub fn new(hide_on_blur: bool) -> Self {
        Self(AtomicU8::new(if hide_on_blur { AUTO_HIDE } else { 0 }))
    }

    fn update(&self, flag: u8, enabled: bool) {
        if enabled {
            self.0.fetch_or(flag, Ordering::SeqCst);
        } else {
            self.0.fetch_and(!flag, Ordering::SeqCst);
        }
    }

    pub fn set_hide_on_blur(&self, enabled: bool) {
        self.update(AUTO_HIDE, enabled);
    }

    pub fn is_pinned(&self) -> bool {
        self.0.load(Ordering::SeqCst) & PINNED != 0
    }

    /// Serialized on the UI thread. Publish only after the native level changed.
    pub fn set_pinned<E>(
        &self,
        pinned: bool,
        apply: impl FnOnce(bool) -> Result<(), E>,
    ) -> Result<(), E> {
        if self.is_pinned() != pinned {
            apply(pinned)?;
            self.update(PINNED, pinned);
        }
        Ok(())
    }

    pub fn should_hide_on_blur(&self) -> bool {
        // Exactly one allowed combination: enabled, unpinned and idle.
        self.0.load(Ordering::SeqCst) == AUTO_HIDE
    }

    pub fn begin_capture(&self) -> CaptureStart {
        let previous = self.0.fetch_or(CAPTURING, Ordering::SeqCst);
        if previous & CAPTURING != 0 {
            CaptureStart::Busy
        } else if previous & PINNED != 0 {
            CaptureStart::KeepVisible
        } else {
            CaptureStart::Hide
        }
    }

    pub fn end_capture(&self) {
        self.update(CAPTURING, false);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_and_all_blur_combinations() {
        for auto in [true, false] {
            let policy = WindowPolicy::new(auto);
            assert!(!policy.is_pinned());
            for pinned in [false, true] {
                policy.set_pinned(pinned, |_| Ok::<_, ()>(())).unwrap();
                assert_eq!(policy.should_hide_on_blur(), auto && !pinned);
                let expected = if pinned {
                    CaptureStart::KeepVisible
                } else {
                    CaptureStart::Hide
                };
                assert_eq!(policy.begin_capture(), expected);
                assert_eq!(policy.begin_capture(), CaptureStart::Busy);
                assert!(!policy.should_hide_on_blur());
                policy.end_capture();
                assert_eq!(policy.should_hide_on_blur(), auto && !pinned);
            }
        }
    }

    #[test]
    fn native_failure_and_duplicate_requests_preserve_state() {
        let policy = WindowPolicy::new(true);
        for requested in [true, false] {
            assert_eq!(policy.set_pinned(requested, |_| Err(42)), Err(42));
            assert_ne!(policy.is_pinned(), requested);
            assert_eq!(policy.should_hide_on_blur(), requested);
            policy
                .set_pinned(requested, |value| {
                    assert_eq!(value, requested);
                    assert_ne!(policy.is_pinned(), value);
                    Ok::<_, ()>(())
                })
                .unwrap();
            assert_eq!(policy.set_pinned(requested, |_| Err(42)), Ok(()));
            assert_eq!(policy.is_pinned(), requested);
        }
    }

    #[test]
    fn preference_and_capture_changes_survive_native_calls() {
        let policy = WindowPolicy::new(false);
        policy
            .set_pinned(true, |_| {
                policy.set_hide_on_blur(true);
                assert_eq!(policy.begin_capture(), CaptureStart::Hide);
                Ok::<_, ()>(())
            })
            .unwrap();
        assert_eq!(policy.begin_capture(), CaptureStart::Busy);
        policy.set_pinned(false, |_| Ok::<_, ()>(())).unwrap();
        assert!(!policy.should_hide_on_blur());
        policy.end_capture();
        assert!(policy.should_hide_on_blur());
        policy.set_hide_on_blur(false);
        assert!(!policy.should_hide_on_blur());
    }
}
