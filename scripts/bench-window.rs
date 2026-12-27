//! Benchmark just the predicate, including the old uncontended config lock.
mod window_policy;

use parking_lot::Mutex;
use std::hint::black_box;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;
use window_policy::{CaptureStart, WindowPolicy};

const WARMUP: usize = 10;
const PAIRS: usize = 101;
const BATCH: usize = 256;

// 8af01071f071, main.rs WindowEvent::Focused(false). Only the bool from
// Config is needed, with the same mutex type, ordering and short circuit.
struct Baseline {
    hide_on_blur: Mutex<bool>,
    pinned: AtomicBool,
    busy_capture: AtomicBool,
}

impl Baseline {
    fn should_hide_on_blur(&self) -> bool {
        let hide_on_blur = *self.hide_on_blur.lock();
        hide_on_blur
            && !self.pinned.load(Ordering::SeqCst)
            && !self.busy_capture.load(Ordering::SeqCst)
    }
}

fn timed(decide: impl Fn() -> bool, expected: bool) -> f64 {
    let mut results = [false; BATCH];
    let start = Instant::now();
    for slot in &mut results {
        *slot = decide();
    }
    let elapsed = start.elapsed();
    assert!(black_box(results).iter().all(|&value| value == expected));
    elapsed.as_secs_f64() * 1e9 / BATCH as f64
}

fn stats(mut times: Vec<f64>) -> (f64, f64) {
    times.sort_unstable_by(f64::total_cmp);
    let rank = |p: usize| times[(p * times.len()).div_ceil(100) - 1];
    (rank(50), rank(95))
}

fn bench(label: &str, auto: bool, pinned: bool, capturing: bool, expected: bool) {
    let old = Baseline {
        hide_on_blur: Mutex::new(auto),
        pinned: AtomicBool::new(pinned),
        busy_capture: AtomicBool::new(capturing),
    };
    let new = WindowPolicy::new(true);
    new.set_hide_on_blur(auto);
    assert_eq!(new.set_pinned(pinned, |_| Ok::<_, ()>(())), Ok(()));
    if capturing {
        assert_eq!(new.begin_capture(), CaptureStart::Hide);
    }
    let before = || timed(|| black_box(&old).should_hide_on_blur(), expected);
    let after = || timed(|| black_box(&new).should_hide_on_blur(), expected);
    let mut baseline = Vec::with_capacity(PAIRS);
    let mut current = Vec::with_capacity(PAIRS);
    for i in 0..WARMUP + PAIRS {
        let (a, b) = if i % 2 == 0 {
            (before(), after())
        } else {
            let b = after();
            (before(), b)
        };
        if i >= WARMUP {
            baseline.push(a);
            current.push(b);
        }
    }
    if capturing {
        new.end_capture();
        assert!(new.should_hide_on_blur());
    }
    let (old50, old95) = stats(baseline);
    let (new50, new95) = stats(current);
    println!("{label}  {old50:.3}/{old95:.3} → {new50:.3}/{new95:.3}");
}

fn main() {
    println!("Blur decision / 失焦判断 / 失焦判斷 · ns/op p50/p95 · {PAIRS} × {BATCH}");
    bench("Hide / 隐藏 / 隱藏", true, false, false, true);
    bench("Pinned / 置顶 / 置頂", true, true, false, false);
    bench(
        "Auto-hide off / 关闭自动隐藏 / 關閉自動隱藏",
        false,
        false,
        false,
        false,
    );
    bench("Capturing / 截图中 / 截圖中", true, false, true, false);
}
