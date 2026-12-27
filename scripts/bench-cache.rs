// Run via bench-cache.sh, which stages both implementations next to this file.
mod baseline;
mod current;

use std::hint::black_box;
use std::time::Instant;

const CAP: usize = 512;
const OPS: usize = CAP * 2;
const WARMUP: usize = 4;
const SAMPLES: usize = 41;
const ROUNDS: usize = 3;

fn batch(keys: &[String], trace: &[usize], mut get: impl FnMut(&str) -> Option<String>) -> f64 {
    let start = Instant::now();
    for &index in trace {
        let result = black_box(get(black_box(&keys[index])));
        assert_eq!(result.is_some(), index < CAP, "unexpected cache result");
    }
    start.elapsed().as_nanos() as f64 / trace.len() as f64
}

fn percentiles(mut samples: Vec<f64>) -> (f64, f64) {
    samples.sort_unstable_by(f64::total_cmp);
    (
        samples[samples.len() / 2],
        samples[(samples.len() * 95).div_ceil(100) - 1],
    )
}

fn compare(name: &str, keys: &[String], index: impl FnMut(usize) -> usize) {
    let trace: Vec<_> = (0..OPS).map(index).collect();
    let mut before = Vec::new();
    let mut after = Vec::new();
    for round in 0..ROUNDS {
        let mut old = baseline::Cache::new(CAP);
        let mut new = current::Cache::new(CAP);
        for (i, key) in keys[..CAP].iter().enumerate() {
            let value = format!("{i:0128}");
            old.put(key.clone(), value.clone());
            new.put(key.clone(), value);
        }
        assert_eq!((old.len(), new.len()), (CAP, CAP));
        for sample in 0..WARMUP + SAMPLES {
            let mut a = || batch(keys, &trace, |k| old.get(k));
            let mut b = || batch(keys, &trace, |k| new.get(k));
            let (x, y) = if (round + sample) % 2 == 0 {
                (a(), b())
            } else {
                let y = b();
                (a(), y)
            };
            if sample >= WARMUP {
                before.push(x);
                after.push(y);
            }
        }
    }
    let (p50, p95) = percentiles(before);
    let (q50, q95) = percentiles(after);
    println!(
        "{name:12} {p50:8.1} {p95:8.1}  {q50:8.1} {q95:8.1}  {:6.2}x {:6.2}x",
        p50 / q50,
        p95 / q95
    );
}

fn main() {
    let keys: Vec<_> = (0..2 * CAP).map(|i| format!("{i:064}")).collect();
    println!("{ROUNDS} x {SAMPLES} batches of {OPS} reads | ns/op per batch");
    println!("               old p50  old p95   new p50  new p95      p50     p95");
    compare("repeat", &keys, |_| CAP - 1);
    compare("cycle", &keys, |i| i % CAP);
    compare("90% hot", &keys, |i| {
        if i % 10 == 0 {
            (i / 10) % (CAP - 1)
        } else {
            CAP - 1
        }
    });
    compare("alternate", &keys, |i| CAP - 1 - i % 2);
    let mut seed = 42_u32;
    compare("scatter", &keys, |_| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 16) as usize % CAP
    });
    compare("miss", &keys, |i| CAP + i % CAP);
}
