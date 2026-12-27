//! Short serial benchmark of the production loader and resolver.
#[path = "../src-tauri/src/dictionary.rs"]
mod dictionary;

use dictionary::{resolve, Loaded, Pack};
use std::fmt::Write;
use std::hint::black_box;
use std::path::Path;
use std::time::Instant;

const LOADS: usize = 21;
const BATCH: usize = 128;
const BATCHES: usize = 101;
const LANGS: [&str; 3] = ["en", "zh-CN", "zh-TW"];

fn term(mut n: usize) -> String {
    let mut s = String::from("look ");
    for _ in 0..4 {
        s.push(char::from(b'a' + (n % 26) as u8));
        n /= 26;
    }
    s
}

fn definition(n: usize) -> String {
    let gloss = ["sample", "示例", "範例"][n % 3];
    format!("n. {gloss} {n}")
}

fn fixture(path: &Path, size: usize) {
    let mut text = String::with_capacity(32 * size);
    for n in 0..size {
        writeln!(text, "{}\t{}\t{}", LANGS[n % 3], term(n), definition(n)).unwrap();
    }
    std::fs::write(path, text).unwrap();
}

fn percentiles(mut samples: Vec<f64>) -> (f64, f64) {
    samples.sort_unstable_by(f64::total_cmp);
    let rank = |p: usize| samples[(samples.len() * p).div_ceil(100) - 1];
    (rank(50), rank(95))
}

fn loads(path: &Path, size: usize) -> (f64, f64) {
    let mut samples = Vec::with_capacity(LOADS);
    for i in 0..=LOADS {
        let start = Instant::now();
        let pack = black_box(Pack::load(black_box(path))).unwrap();
        let us = start.elapsed().as_secs_f64() * 1e6;
        assert_eq!(pack.count(), size);
        let n = i * (size - 1) / LOADS;
        let word = term(n);
        let expected = format!("{word}\n{}", definition(n));
        assert_eq!(pack.lookup(LANGS[n % 3], &word), Some(expected.as_str()));
        if i != 0 {
            samples.push(us);
        }
    }
    percentiles(samples)
}

#[derive(Clone, Copy)]
enum Case {
    Exact,
    Normalized,
    Miss,
}

fn queries(loaded: &Loaded, size: usize, case: Case) -> (f64, f64) {
    let mut samples = Vec::with_capacity(BATCHES);
    let mut actual = [None; BATCH];
    for batch in 0..BATCHES + 5 {
        let inputs: Vec<_> = (0..BATCH)
            .map(|i| {
                let n = ((batch * BATCH + i) * 7919) % size;
                let word = term(n);
                let target = LANGS[n % 3];
                let expected = format!("{word}\n{}", definition(n));
                match case {
                    Case::Exact => (target, word, Some(expected)),
                    Case::Normalized => (
                        target,
                        word.to_ascii_uppercase().replace(' ', "  "),
                        Some(expected),
                    ),
                    Case::Miss => (target, term(size + n), None),
                }
            })
            .collect();
        let start = Instant::now();
        for ((target, word, _), out) in inputs.iter().zip(&mut actual) {
            *out = resolve(black_box(loaded), black_box(target), black_box(word), false).unwrap();
        }
        black_box(&actual);
        let ns = start.elapsed().as_secs_f64() * 1e9 / BATCH as f64;
        for ((_, _, expected), got) in inputs.iter().zip(actual) {
            assert_eq!(got, expected.as_deref());
        }
        if batch >= 5 {
            samples.push(ns);
        }
    }
    percentiles(samples)
}

fn main() {
    let file = std::env::args_os().nth(1).unwrap();
    let path = Path::new(&file);
    println!("p50/p95 | warm load/热加载/熱載入 µs × {LOADS} | lookup/查询/查詢 ns × {BATCHES} × {BATCH}");
    println!("entries/条目/條目 | load/加载/載入 | exact/精确/精確 | normalized/归一化/正規化 | miss/未命中");
    for size in [1_000, 20_000, 100_000] {
        fixture(path, size);
        let load = loads(path, size);
        let loaded = Pack::load(path);
        let pair = |(p50, p95): (f64, f64)| format!("{p50:.2}/{p95:.2}");
        println!(
            "{size} | {} | {} | {} | {}",
            pair(load),
            pair(queries(&loaded, size, Case::Exact)),
            pair(queries(&loaded, size, Case::Normalized)),
            pair(queries(&loaded, size, Case::Miss))
        );
    }
}
