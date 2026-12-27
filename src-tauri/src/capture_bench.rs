//! Opt-in local screenshot benchmark. Store only monotonic times and a request id.
use std::time::{Duration, Instant};

const BATCH: usize = 20;

#[derive(Default)]
pub struct Bench {
    pending: Option<(u64, Instant, Duration)>,
    totals: Vec<Duration>,
}

impl Bench {
    // Native screencapture does not send us a mouse-up callback. Only use an
    // estimated release inside this interaction, never the hotkey as a fallback.
    pub fn begin(&mut self, id: u64, started: Instant, since_up: f64, ready: Instant) {
        self.pending = Duration::try_from_secs_f64(since_up)
            .ok()
            .filter(|age| !age.is_zero() && *age < ready.duration_since(started))
            .map(|age| (id, ready, age));
        if self.pending.is_none() {
            eprintln!("capture_bench skipped=invalid_release");
        }
    }

    pub fn finish(&mut self, id: u64, frame: Instant) {
        let Some((pending_id, ready, capture)) = self.pending else {
            return;
        };
        if id != pending_id {
            return;
        }
        self.pending = None;
        let Some(to_frame) = frame.checked_duration_since(ready) else {
            return;
        };
        let total = capture + to_frame;
        self.totals.push(total);
        eprintln!(
            "capture_bench n={} capture_us={} ready_to_frame_us={} total_us={}",
            self.totals.len(),
            capture.as_micros(),
            to_frame.as_micros(),
            total.as_micros()
        );
        if self.totals.len() == BATCH {
            self.totals.sort_unstable();
            eprintln!(
                "capture_bench valid={BATCH} p50_us={} p95_us={}",
                self.totals[BATCH / 2 - 1].as_micros(),
                self.totals[BATCH * 95 / 100 - 1].as_micros()
            );
            self.totals.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excludes_drag_time_and_ignores_stale_or_repeated_frames() {
        let mut bench = Bench::default();
        let start = Instant::now();
        let ready = start + Duration::from_secs(5);
        let frame = ready + Duration::from_millis(32);
        bench.begin(1, start, 0.1, ready);
        bench.begin(2, start, 0.008, ready);
        bench.finish(1, frame);
        assert!(bench.totals.is_empty());
        bench.finish(2, frame);
        bench.finish(2, frame);
        assert_eq!(bench.totals, [Duration::from_millis(40)]);
    }

    #[test]
    fn bad_or_out_of_window_releases_never_become_samples() {
        let mut bench = Bench::default();
        let start = Instant::now();
        let ready = start + Duration::from_secs(1);
        for age in [f64::NAN, f64::INFINITY, -1., 0., 1., 20.] {
            bench.begin(1, start, 0.1, ready);
            bench.begin(2, start, age, ready);
            bench.finish(1, ready);
            bench.finish(2, ready);
        }
        assert!(bench.totals.is_empty());
    }

    #[test]
    fn twenty_valid_samples_end_a_batch() {
        let mut bench = Bench::default();
        let start = Instant::now();
        let ready = start + Duration::from_secs(1);
        for id in (1..=20).rev() {
            bench.begin(id, start, 0.001, ready);
            bench.finish(id, ready + Duration::from_millis(id));
        }
        assert!(bench.totals.is_empty());
        bench.begin(21, start, 0.001, ready);
        bench.finish(21, ready + Duration::from_millis(1));
        assert_eq!(bench.totals, [Duration::from_millis(2)]);
    }
}
