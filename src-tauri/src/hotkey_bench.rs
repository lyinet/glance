//! Local --hotkey benchmark. An on-screen selector is a proxy for readiness.
//! Never substitute process launch, mouse release, PNG creation or OCR for it.
use std::time::{Duration, Instant};

#[cfg(target_os = "macos")]
mod overlay;
#[cfg(target_os = "macos")]
pub use overlay::windows;
#[cfg(not(target_os = "macos"))]
pub fn windows(_: Option<u32>) -> Option<Vec<u32>> {
    None
}

pub const POLL: Duration = Duration::from_millis(4);
pub const TIMEOUT: Duration = Duration::from_secs(2);
const BATCH: usize = 10;

pub fn new_window(before: &[u32], current: &[u32]) -> bool {
    current.iter().any(|id| !before.contains(id))
}

// An overlay first observed during a drag would include human reaction time.
pub fn untouched(since_down: f64, elapsed: Duration) -> bool {
    since_down.is_finite() && since_down > elapsed.as_secs_f64()
}

#[derive(Debug, PartialEq)]
pub struct Sample {
    prepare: Duration,
    scan: Duration,
    spawn: Duration,
    overlay: Duration,
    total: Duration,
}

impl Sample {
    pub fn new(
        pressed: Instant,
        scanning: Instant,
        launching: Instant,
        spawned: Instant,
        observed: Instant,
    ) -> Result<Self, &'static str> {
        let elapsed = |end: Instant, start| end.checked_duration_since(start).ok_or("clock");
        let overlay = elapsed(observed, spawned)?;
        if overlay >= TIMEOUT {
            return Err("timeout");
        }
        Ok(Self {
            prepare: elapsed(scanning, pressed)?,
            scan: elapsed(launching, scanning)?,
            spawn: elapsed(spawned, launching)?,
            overlay,
            total: elapsed(observed, pressed)?,
        })
    }
}

#[derive(Default)]
pub struct Bench {
    totals: Vec<Duration>,
}

impl Bench {
    fn summary(&mut self) -> Option<(Duration, Duration)> {
        if self.totals.len() != BATCH {
            return None;
        }
        self.totals.sort_unstable();
        let p50 = self.totals[BATCH / 2 - 1];
        let p95 = self.totals[(BATCH * 95).div_ceil(100) - 1];
        self.totals.clear();
        Some((p50, p95))
    }

    pub fn record(&mut self, result: Result<Sample, &'static str>) {
        match result {
            Err(reason) => eprintln!("hotkey_bench skipped={reason}"),
            Ok(s) => {
                self.totals.push(s.total);
                eprintln!(
                    "hotkey_bench n={} prepare_us={} scan_us={} spawn_us={} overlay_us={} total_us={}",
                    self.totals.len(), s.prepare.as_micros(), s.scan.as_micros(),
                    s.spawn.as_micros(), s.overlay.as_micros(), s.total.as_micros()
                );
                if let Some((p50, p95)) = self.summary() {
                    eprintln!(
                        "hotkey_bench valid={BATCH} p50_us={} p95_us={}",
                        p50.as_micros(),
                        p95.as_micros()
                    );
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_new_windows_before_a_drag_count() {
        assert!(!new_window(&[3, 4], &[]));
        assert!(!new_window(&[3, 4], &[4, 3]));
        assert!(new_window(&[3, 4], &[4, 5]));
        let elapsed = Duration::from_millis(50);
        for age in [f64::NAN, f64::INFINITY, -1., 0., 0.01, 0.05] {
            assert!(!untouched(age, elapsed));
        }
        assert!(untouched(0.051, elapsed));
    }

    #[test]
    fn stages_include_preflight_and_probe_cost_but_stop_at_observation() {
        let start = Instant::now();
        let at = |ms| start + Duration::from_millis(ms);
        let sample = Sample::new(start, at(3), at(5), at(8), at(24)).unwrap();
        assert_eq!(sample.prepare, Duration::from_millis(3));
        assert_eq!(sample.scan, Duration::from_millis(2));
        assert_eq!(sample.spawn, Duration::from_millis(3));
        assert_eq!(sample.overlay, Duration::from_millis(16));
        assert_eq!(sample.total, Duration::from_millis(24));
        assert_eq!(
            Sample::new(start, at(3), at(2), at(8), at(24)),
            Err("clock")
        );
        assert_eq!(
            Sample::new(start, at(3), at(5), at(8), at(2008)),
            Err("timeout")
        );
    }

    #[test]
    fn only_valid_samples_fill_a_batch_and_nearest_ranks_reset() {
        let mut bench = Bench::default();
        bench.record(Err("early_exit"));
        bench.record(Err("timeout"));
        assert!(bench.totals.is_empty());
        let ms = Duration::from_millis;
        for n in (1..=10).rev() {
            assert_eq!(bench.summary(), None);
            bench.totals.push(ms(n));
        }
        assert_eq!(bench.summary(), Some((ms(5), ms(10))));
        assert_eq!(bench.summary(), None);
        assert!(bench.totals.is_empty());
    }
}
