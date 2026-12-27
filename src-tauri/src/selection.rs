//! Subtitle selector geometry. A display, its cursor and the capture rectangle
//! share the same global point space. Backing pixels are only for the size label.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct LogicalRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Display {
    pub bounds: LogicalRect,
    pub scale: f64,
}

pub const MIN_W: f64 = 24.0;
pub const MIN_H: f64 = 12.0;

impl LogicalRect {
    fn valid(self) -> bool {
        self.w > 0.0
            && self.w <= i32::MAX as f64
            && self.h > 0.0
            && self.h <= i32::MAX as f64
            && [self.x, self.y, self.x + self.w, self.y + self.h]
                .into_iter()
                .all(f64::is_finite)
    }

    pub fn contains(self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }

    // Involutive conversion between AppKit (bottom left) and capture (top left).
    // Always use the *primary* top, including for vertically stacked screens.
    #[cfg(any(target_os = "macos", test))]
    pub fn flip_y(self, primary_top: f64) -> Self {
        Self {
            y: primary_top - (self.y + self.h),
            ..self
        }
    }

    /// Intersect first, then round the two endpoints outwards. Rounding origin
    /// and width independently loses pixels on either side of the desktop origin.
    pub fn capture_region(self, local: Self) -> Option<Self> {
        if !self.valid() || !local.valid() {
            return None;
        }
        let axis = |origin: f64, length: f64, start: f64, size: f64, minimum: f64| {
            let a = start.max(0.0);
            let b = (start + size).min(length);
            if b - a < minimum {
                return None;
            }
            // Only whole points contained by this display may reach -R.
            let left = (origin + a).floor().max(origin.ceil());
            let right = (origin + b).ceil().min((origin + length).floor());
            (right - left >= minimum && left >= i32::MIN as f64 && right <= i32::MAX as f64)
                .then_some((left, right - left))
        };
        let (x, w) = axis(self.x, self.w, local.x, local.w, MIN_W)?;
        let (y, h) = axis(self.y, self.h, local.y, local.h, MIN_H)?;
        Some(Self { x, y, w, h })
    }

    /// Only called on the integer result of capture_region, once per selection.
    pub fn region_arg(self) -> String {
        format!(
            "{},{},{},{}",
            self.x as i64, self.y as i64, self.w as i64, self.h as i64
        )
    }
}

#[cfg(any(not(target_os = "macos"), test))]
pub fn from_physical(px: i32, py: i32, pw: u32, ph: u32, scale: f64) -> Display {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    Display {
        bounds: LogicalRect {
            x: px as f64 / scale,
            y: py as f64 / scale,
            w: pw as f64 / scale,
            h: ph as f64 / scale,
        },
        scale,
    }
}

pub fn preferred_index(
    displays: &[Display],
    prefer: Option<LogicalRect>,
    cursor: Option<(f64, f64)>,
) -> usize {
    let at = |(x, y)| displays.iter().position(|d| d.bounds.contains(x, y));
    prefer
        .and_then(|r| at((r.x + r.w / 2.0, r.y + r.h / 2.0)))
        .or_else(|| cursor.and_then(at))
        .unwrap_or(0)
}

/// Keep screen and generation under a single lock. A delayed mouse-up must
/// never be applied to a new screen, even after a complete Tab cycle.
#[derive(Default)]
pub struct Selector {
    displays: Vec<Display>,
    index: usize,
    revision: u32,
}

impl Selector {
    pub fn open(&mut self, displays: Vec<Display>, index: usize) {
        self.displays = displays;
        self.index = index;
        self.revision = self.revision.wrapping_add(1);
    }

    pub fn close(&mut self) {
        self.displays.clear();
    }

    pub fn current(&self) -> Option<(u32, Display, usize)> {
        Some((
            self.revision,
            *self.displays.get(self.index)?,
            self.displays.len(),
        ))
    }

    pub fn next(&mut self, revision: u32) -> Option<Display> {
        if revision != self.revision || self.displays.len() < 2 {
            return None;
        }
        self.index = (self.index + 1) % self.displays.len();
        self.revision = self.revision.wrapping_add(1);
        self.displays.get(self.index).copied()
    }

    pub fn selected(&self, revision: u32, local: LogicalRect) -> Option<(LogicalRect, Display)> {
        if self.revision != revision {
            return None;
        }
        let display = *self.displays.get(self.index)?;
        Some((display.bounds.capture_region(local)?, display))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(x: f64, y: f64, w: f64, h: f64) -> LogicalRect {
        LogicalRect { x, y, w, h }
    }

    #[test]
    fn retina_and_fractional_physical_sizes() {
        assert_eq!(
            from_physical(0, 0, 1920, 1080, 1.).bounds,
            r(0., 0., 1920., 1080.)
        );
        assert_eq!(
            from_physical(0, 0, 2880, 1800, 2.).bounds,
            r(0., 0., 1440., 900.)
        );
        assert_eq!(
            from_physical(-2560, 180, 2560, 1440, 2.).bounds,
            r(-1280., 90., 1280., 720.)
        );
        assert_eq!(
            from_physical(0, 0, 3840, 2160, 1.5).bounds,
            r(0., 0., 2560., 1440.)
        );
        for bad in [0., -1., f64::NAN, f64::INFINITY] {
            assert_eq!(from_physical(0, 0, 100, 100, bad).scale, 1.);
        }
    }

    #[test]
    fn mixed_desktop_edges_and_vertical_offsets() {
        let primary = from_physical(0, 0, 2880, 1800, 2.);
        let right = from_physical(1440, 0, 1920, 1080, 1.);
        let above = r(-120., 900., 1280., 720.).flip_y(900.);
        assert_eq!(above, r(-120., -720., 1280., 720.));
        assert_eq!(above.flip_y(900.), r(-120., 900., 1280., 720.));
        let below = r(-300., -720., 1280., 720.).flip_y(900.);
        let screens = [
            primary,
            right,
            Display {
                bounds: above,
                scale: 2.,
            },
            Display {
                bounds: below,
                scale: 1.,
            },
        ];
        for (x, y, i) in [
            (1439.5, 0., 0),
            (1440., 0., 1),
            (1600., 180., 1),
            (-120., -720., 2),
            (0., -0.5, 2),
            (0., 900., 3),
        ] {
            assert_eq!(preferred_index(&screens, None, Some((x, y))), i);
        }
        assert_eq!(
            preferred_index(&screens, Some(above), Some((1530., 10.))),
            2
        );
        assert_eq!(
            preferred_index(&screens[..2], Some(above), Some((1530., 10.))),
            1
        );
        assert_eq!(preferred_index(&screens, None, Some((5000., 0.))), 0);
        assert!(!right.bounds.contains(3360., 0.));
        assert!(!right.bounds.contains(1440., 1080.));
    }

    #[test]
    fn clip_before_minimum_and_rounding() {
        let m = r(-1920., -120., 1920., 1080.);
        assert_eq!(
            m.capture_region(r(-50., -20., 200., 100.)),
            Some(r(-1920., -120., 150., 80.))
        );
        assert_eq!(
            m.capture_region(r(1880., 1060., 100., 60.)),
            Some(r(-40., 940., 40., 20.))
        );
        assert_eq!(
            m.capture_region(r(0., 0., 24., 12.)),
            Some(r(-1920., -120., 24., 12.))
        );
        for invalid in [
            r(-50., 0., 73.9, 20.),
            r(0., 0., 40., 11.9),
            r(1921., 0., 120., 80.),
            r(0., 0., -30., 20.),
            r(0., 0., 0., 0.),
        ] {
            assert_eq!(m.capture_region(invalid), None);
        }
    }

    #[test]
    fn negative_and_fractional_edges_cover_the_selection() {
        for (m, local, arg) in [
            (
                r(0., 0., 1440., 900.),
                r(10.25, 20.75, 100.1, 30.5),
                "10,20,101,32",
            ),
            (
                r(-1440., 25., 1440., 900.),
                r(10., 20., 100., 40.),
                "-1430,45,100,40",
            ),
            (
                r(-1440., -900., 1440., 900.),
                r(1399.5, 869.25, 80., 40.),
                "-41,-31,41,31",
            ),
            (
                r(-1440.5, 10.25, 1440.5, 900.5),
                r(0., 0., 1450., 1000.),
                "-1440,11,1440,899",
            ),
        ] {
            assert_eq!(m.capture_region(local).unwrap().region_arg(), arg);
        }
    }

    #[test]
    fn malformed_input_never_reaches_screencapture() {
        let ok = r(0., 0., 1280., 720.);
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, f64::MAX] {
            for invalid in [
                r(bad, 0., 80., 40.),
                r(0., bad, 80., 40.),
                r(0., 0., bad, 40.),
                r(0., 0., 80., bad),
            ] {
                assert!(ok.capture_region(invalid).is_none());
                assert!(invalid.capture_region(ok).is_none());
            }
        }
    }

    #[test]
    fn tab_cancel_reopen_and_old_replies() {
        let primary = from_physical(0, 0, 2880, 1800, 2.);
        let left = from_physical(-1920, 0, 1920, 1080, 1.);
        let mut selector = Selector::default();
        let local = r(10., 10., 100., 30.);
        selector.open(vec![primary, left], 0);
        let rev = selector.current().unwrap().0;
        assert_eq!(selector.next(rev), Some(left));
        assert!(selector.next(rev).is_none());
        assert!(selector.selected(rev, local).is_none());
        let second = selector.current().unwrap().0;
        assert_eq!(selector.selected(second, local).unwrap().0.x, -1910.);
        assert_eq!(selector.next(second), Some(primary));
        assert!(selector.selected(rev, local).is_none());
        let last = selector.current().unwrap().0;
        selector.close();
        assert!(selector.selected(last, local).is_none());
        assert!(selector.next(last).is_none());
        selector.open(vec![primary], 0);
        assert!(selector.selected(last, local).is_none());
        assert!(selector.next(selector.current().unwrap().0).is_none());
    }
}
