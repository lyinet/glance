// Pure point math and the cost of preparing one owned -R value, never an OS capture.
#[allow(dead_code)]
mod selection;
use selection::{preferred_index, Display, LogicalRect, Selector};
use std::ffi::OsString;
use std::hint::black_box;
use std::time::Instant;
include!("old.rs");

const BATCH: usize = 128;
const WARMUP: usize = 10;
const SAMPLES: usize = 101;

fn r(x: f64, y: f64, w: f64, h: f64) -> LogicalRect {
    LogicalRect { x, y, w, h }
}

fn timed<T: Default + std::fmt::Debug + PartialEq>(f: impl Fn() -> T, expected: &T) -> f64 {
    let mut results: [T; BATCH] = std::array::from_fn(|_| T::default());
    let start = Instant::now();
    for slot in &mut results {
        *slot = black_box(f());
    }
    let elapsed = start.elapsed().as_nanos() as f64 / BATCH as f64;
    for result in &results {
        assert_eq!(result, expected);
    }
    elapsed
}

fn stats(mut samples: Vec<f64>) -> String {
    samples.sort_unstable_by(f64::total_cmp);
    format!("{:.2}/{:.2}", samples[50], samples[95])
}

fn main() {
    let screens = [
        Display {
            bounds: r(0., 0., 1440., 900.),
            scale: 2.,
        },
        Display {
            bounds: r(1440., 0., 1920., 1080.),
            scale: 1.,
        },
        Display {
            bounds: r(-1920., -120., 1920., 1080.),
            scale: 1.5,
        },
        Display {
            bounds: r(-120., -720., 1280., 720.),
            scale: 2.,
        },
    ];
    let cases = [
        (
            "2x",
            (0., 0.),
            r(10.25, 20.75, 100.1, 30.5),
            r(10., 20., 101., 32.),
            "10,20,101,32",
        ),
        (
            "1x →",
            (1440., 0.),
            r(1810.5, 1000.5, 420., 200.),
            r(3250., 1000., 110., 80.),
            "3250,1000,110,80",
        ),
        (
            "1.5x ←",
            (-0.5, 40.),
            r(-20., 100.5, 200.25, 30.),
            r(-1920., -20., 181., 31.),
            "-1920,-20,181,31",
        ),
        (
            "2x ↑",
            (0., -0.5),
            r(0., 650.25, 1280., 100.),
            r(-120., -70., 1280., 70.),
            "-120,-70,1280,70",
        ),
    ];
    println!("p50/p95 ns · 101 × 128 | select / 选区 / 選區 | -R per frame / 每帧 / 每幀 | -R cached / 复用 / 重用");
    for (i, (name, cursor, local, expected, arg)) in cases.into_iter().enumerate() {
        let mut state = Selector::default();
        state.open(
            screens.to_vec(),
            preferred_index(&screens, None, Some(cursor)),
        );
        let (revision, display, _) = state.current().unwrap();
        assert_eq!(display, screens[i]);
        let (region, _) = state.selected(revision, local).unwrap();
        let cached = region.region_arg();
        assert_eq!(cached, arg);
        let owned = OsString::from(arg);
        let mut select = Vec::new();
        let mut old = Vec::new();
        let mut reuse = Vec::new();
        // Both variants start from the same confirmed rectangle and include
        // the copy into owned OS argument storage. Only the old one reformats.
        let format_each = || {
            timed(
                || OsString::from(region_arg(black_box(region)).as_str()),
                &owned,
            )
        };
        let copy_cached = || timed(|| OsString::from(black_box(cached.as_str())), &owned);
        for n in 0..WARMUP + SAMPLES {
            let t = timed(
                || {
                    let idx = preferred_index(black_box(&screens), None, Some(black_box(cursor)));
                    screens[idx].bounds.capture_region(black_box(local))
                },
                &Some(expected),
            );
            let (a, b) = if n % 2 == 0 {
                (format_each(), copy_cached())
            } else {
                let b = copy_cached();
                (format_each(), b)
            };
            if n >= WARMUP {
                select.push(t);
                old.push(a);
                reuse.push(b);
            }
        }
        println!(
            "{name:8} | {} | {} | {} | -R {cached}",
            stats(select),
            stats(old),
            stats(reuse)
        );
    }
}
