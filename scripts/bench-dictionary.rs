//! Short serial benchmark of the production loader and resolver.
#[cfg(compare)]
#[rustfmt::skip]
mod baseline;
#[cfg_attr(not(compare), path = "../src-tauri/src/dictionary.rs")]
#[rustfmt::skip]
mod dictionary;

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

const VERSIONS: usize = if cfg!(compare) { 2 } else { 1 };
type Samples = [Vec<f64>; VERSIONS];

// Alternate the first run on each identical input. Validation is outside timing.
fn record(samples: &mut Samples, i: usize, warmup: usize, run: impl Fn(usize) -> f64) {
    for step in 0..VERSIONS {
        let version = if cfg!(compare) { (i + step) % 2 } else { step };
        let elapsed = run(version);
        if i >= warmup {
            samples[version].push(elapsed);
        }
    }
}

fn percentiles(samples: &mut [f64]) -> String {
    samples.sort_unstable_by(f64::total_cmp);
    let rank = |p: usize| samples[(samples.len() * p).div_ceil(100) - 1];
    format!("{:.2}/{:.2}", rank(50), rank(95))
}

fn loads(path: &Path, size: usize) -> Samples {
    let mut samples = Samples::default();
    for i in 0..=LOADS {
        let n = i * (size - 1) / LOADS;
        let word = term(n);
        let expected = format!("{word}\n{}", definition(n));
        record(&mut samples, i, 1, |_version| {
            // Both modules have the same API but different concrete Pack types.
            macro_rules! load {
                ($module:ident) => {{
                    let start = Instant::now();
                    let pack = black_box($module::Pack::load(black_box(path))).unwrap();
                    let us = start.elapsed().as_secs_f64() * 1e6;
                    assert_eq!(pack.count(), size);
                    assert_eq!(pack.lookup(LANGS[n % 3], &word), Some(expected.as_str()));
                    us
                }};
            }
            #[cfg(compare)]
            if _version == 0 {
                return load!(baseline);
            }
            load!(dictionary)
        });
    }
    samples
}

#[derive(Clone, Copy)]
enum Case {
    Exact,
    Normalized,
    Miss,
}

type Query = (&'static str, String, Option<String>);

fn time_batch<'a>(inputs: &[Query], resolve: impl Fn(&str, &str) -> Option<&'a str>) -> f64 {
    let mut actual = [None; BATCH];
    let start = Instant::now();
    for ((target, word, _), out) in inputs.iter().zip(&mut actual) {
        *out = resolve(black_box(target), black_box(word));
    }
    black_box(&actual);
    let ns = start.elapsed().as_secs_f64() * 1e9 / BATCH as f64;
    for ((_, _, expected), got) in inputs.iter().zip(actual) {
        assert_eq!(got, expected.as_deref());
    }
    ns
}

struct Packs {
    current: dictionary::Loaded,
    #[cfg(compare)]
    reference: baseline::Loaded,
}

fn queries(packs: &Packs, size: usize, case: Case) -> Samples {
    let mut samples = Samples::default();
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
        record(&mut samples, batch, 5, |_version| {
            #[cfg(compare)]
            if _version == 0 {
                return time_batch(&inputs, |lang, term| {
                    baseline::resolve(black_box(&packs.reference), lang, term, false).unwrap()
                });
            }
            time_batch(&inputs, |lang, term| {
                dictionary::resolve(black_box(&packs.current), lang, term, false).unwrap()
            })
        });
    }
    samples
}

fn main() {
    let file = std::env::args_os().nth(1).unwrap();
    let path = Path::new(&file);
    println!("p50/p95 | warm load/热加载/熱載入 µs × {LOADS} | lookup/查询/查詢 ns × {BATCHES} × {BATCH}");
    println!("entries/条目/條目 | load/加载/載入 | exact/精确/精確 | normalized/归一化/正規化 | miss/未命中");
    for size in [1_000, 20_000, 100_000] {
        fixture(path, size);
        let load = loads(path, size);
        let packs = Packs {
            current: dictionary::Pack::load(path),
            #[cfg(compare)]
            reference: baseline::Pack::load(path),
        };
        let mut measurements = [
            load,
            queries(&packs, size, Case::Exact),
            queries(&packs, size, Case::Normalized),
            queries(&packs, size, Case::Miss),
        ];
        for version in 0..VERSIONS {
            let label = if cfg!(compare) {
                ["A ", "B "][version]
            } else {
                ""
            };
            print!("{label}{size}");
            for samples in &mut measurements {
                print!(" | {}", percentiles(&mut samples[version]));
            }
            println!();
        }
    }
}
