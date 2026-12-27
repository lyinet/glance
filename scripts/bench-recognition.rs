//! Synthetic inputs only. Compare results before timing and alternate run order.
#![allow(dead_code)]
mod baseline;
mod config;
mod current;

use std::hint::black_box;
use std::time::Instant;

const ROUNDS: usize = 3;
const SAMPLES: usize = 101;

fn batch<T>(f: &impl Fn() -> T, count: usize) -> f64 {
    let start = Instant::now();
    for _ in 0..count {
        black_box(f());
    }
    start.elapsed().as_nanos() as f64 / count as f64
}

fn measure<T: PartialEq>(label: &str, count: usize, old: impl Fn() -> T, new: impl Fn() -> T) {
    assert!(old() == new(), "output mismatch in {label}");
    for _ in 0..4 {
        batch(&old, count);
        batch(&new, count);
    }
    let mut before = Vec::with_capacity(ROUNDS * SAMPLES);
    let mut after = Vec::with_capacity(ROUNDS * SAMPLES);
    for i in 0..ROUNDS * SAMPLES {
        if i % 2 == 0 {
            before.push(batch(&old, count));
            after.push(batch(&new, count));
        } else {
            after.push(batch(&new, count));
            before.push(batch(&old, count));
        }
    }
    before.sort_by(f64::total_cmp);
    after.sort_by(f64::total_cmp);
    let mid = before.len() / 2;
    let tail = (before.len() * 95).div_ceil(100) - 1;
    println!(
        "{label:<16} {count:>5}  {:>9.1} {:>9.1}  {:>9.1} {:>9.1}  {:>7.2}x",
        before[mid],
        after[mid],
        before[tail],
        after[tail],
        before[tail] / after[tail]
    );
}

fn main() {
    println!("{ROUNDS} × {SAMPLES} alternating batches | ns/op | output parity required");
    println!("case               ops    old p50   new p50    old p95   new p95      p95");
    for n in [1, 2, 32, 256] {
        let height = 0.8 / n as f64;
        let input: Vec<_> = (0..n)
            .map(|i| baseline::Line {
                text: match i % 4 {
                    0 => "  A line of English text wraps across the screen with inter-  ",
                    1 => "national examples and different writing systems.",
                    2 => "简体中文和繁體中文在这里换行",
                    _ => "接續上一行的文字。",
                }
                .into(),
                x: 0.05,
                y: 0.99 - (i + 1) as f64 * height * 1.1,
                w: 0.9,
                h: height,
            })
            .collect();
        let copy: Vec<_> = input
            .iter()
            .map(|l| current::Line {
                text: l.text.clone(),
                x: l.x,
                y: l.y,
                w: l.w,
                h: l.h,
            })
            .collect();
        measure(
            &format!("merge/{n}"),
            512 / n,
            || baseline::merge(black_box(&input)),
            || current::merge(black_box(&copy)),
        );
    }
    let line = "wefollowedthefootpathalongtheriveruntilwereachedthebridge";
    let same = line.to_string();
    for (label, a, b, count) in [
        ("same/identical", line, same.as_str(), 4096),
        (
            "same/jitter",
            line,
            "wefollowedthefo0tpathalongtheriveruntilwereachedthebridge",
            16,
        ),
        (
            "same/changed",
            line,
            "theearlytrainleavesthestationbeforethesunrisesintheeast",
            16,
        ),
        (
            "same/mixed",
            "画面中的字幕發生了細微變化test123這裡還有第二行",
            "画面中的字慕發生了細微變化testl23這裡還有第二行",
            32,
        ),
        (
            "same/length",
            "画面中的字幕發生了細微變化test123這裡還有第二行",
            "下一句",
            512,
        ),
    ] {
        measure(
            label,
            count,
            || baseline::same_line(black_box(a), black_box(b)),
            || current::same_line(black_box(a), black_box(b)),
        );
    }
}
