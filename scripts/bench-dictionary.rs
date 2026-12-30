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
#[cfg(not(any(long_gloss, ocr, mixed)))]
const SIZES: &[usize] = &[1_000, 20_000, 100_000];
// Keep the OCR and mixed-length runs short. 100,000 long glosses would exceed the 16 MiB limit.
#[cfg(any(long_gloss, ocr, mixed))]
const SIZES: &[usize] = &[1_000, 20_000];
// (target, term prefix, gloss). Keep the original short corpus reproducible.
#[cfg(not(any(long_terms, ocr, mixed)))]
const ROWS: &[(&str, &str, &str)] = &[
    ("en", "look ", "sample"),
    ("zh-CN", "look ", "示例"),
    ("zh-TW", "look ", "範例"),
];
#[cfg(long_terms)]
const ROWS: &[(&str, &str, &str)] = &[
    ("en", "多言語の辞書 ", "sample"),
    ("zh-CN", "international ", "示例"),
    ("zh-TW", "don't lose sight of ", "範例"),
    ("ja", "offline dictionary lookup ", "例"),
    ("ko", "翻訳ツール offline ", "예시"),
];
// With the four-letter suffix, keys have 4, 7, 10, 20 and 24 term bytes.
// Doubling the Korean spaces takes the input past the inline boundary.
#[cfg(mixed)]
const ROWS: &[(&str, &str, &str)] = &[
    ("en", "", "sample"),
    ("zh-CN", "go ", "示例"),
    ("zh-TW", "don't ", "範例"),
    ("ja", "語の使い方 ", "例"),
    ("ko", "짧은 단어 찾기", "예시"),
];
#[cfg(ocr)]
const ROWS: &[(&str, &str, &str)] = &[
    ("en", "don't miss the last train ", "sample"),
    ("zh-CN", "it's a small world ", "示例"),
    ("zh-TW", "one's point of view ", "範例"),
    ("ja", "ことばの 使い方 ガイド ", "例"),
    ("ko", "オフライン 辞書 사용법 ", "예시"),
];

fn target(n: usize) -> &'static str {
    ROWS[n % ROWS.len()].0
}

fn term(mut n: usize) -> String {
    let mut s = String::from(ROWS[n % ROWS.len()].1);
    for _ in 0..4 {
        s.push(char::from(b'a' + (n % 26) as u8));
        n /= 26;
    }
    s
}

fn definition(n: usize) -> String {
    let gloss = ROWS[n % ROWS.len()].2;
    if cfg!(long_gloss) {
        format!(
            "n. {gloss} {n}{}",
            " 例句 See usage notes. 詞語，釋義。".repeat(8)
        )
    } else {
        format!("n. {gloss} {n}")
    }
}

fn fixture(path: &Path, size: usize) {
    let mut text = String::with_capacity(32 * size);
    // Change only the header, retaining the original short rows and queries.
    #[cfg(skewed_header)]
    writeln!(text, "#{}", "x".repeat(8190)).unwrap();
    for n in 0..size {
        writeln!(text, "{}\t{}\t{}", target(n), term(n), definition(n)).unwrap();
    }
    std::fs::write(path, text).unwrap();
}

const VERSIONS: usize = if cfg!(compare) { 2 } else { 1 };
type Samples = [Vec<f64>; VERSIONS];

// Alternate the first run on each identical input. Validation is outside timing.
fn record(samples: &mut Samples, i: usize, timed: bool, run: impl Fn(usize) -> f64) {
    for step in 0..VERSIONS {
        let version = if cfg!(compare) { (i + step) % 2 } else { step };
        let elapsed = run(version);
        if timed {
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
        record(&mut samples, i, i > 0, |_version| {
            // Both modules have the same API but different concrete Pack types.
            macro_rules! load {
                ($module:ident) => {{
                    let start = Instant::now();
                    let pack = black_box($module::Pack::load(black_box(path))).unwrap();
                    let us = start.elapsed().as_secs_f64() * 1e6;
                    assert_eq!(pack.count(), size);
                    assert_eq!(pack.lookup(target(n), &word), Some(expected.as_str()));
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
    #[cfg(not(any(long_terms, ocr, mixed)))]
    AbsentTarget,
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

impl Packs {
    // The second pack loaded can have a cache advantage on large fixtures.
    // Run the same queries with each construction order, dropping both in between.
    fn load(path: &Path, _pass: usize) -> Self {
        #[cfg(compare)]
        if _pass == 0 {
            let reference = baseline::Pack::load(path);
            return Self {
                reference,
                current: dictionary::Pack::load(path),
            };
        }
        Self {
            current: dictionary::Pack::load(path),
            #[cfg(compare)]
            reference: baseline::Pack::load(path),
        }
    }
}

fn queries(packs: &Packs, size: usize, case: Case, pass: usize, samples: &mut Samples) {
    // Simulate an OCR gap with an ideographic space, a tab and a no-break space.
    let gap = if cfg!(ocr) { "\u{3000}\t\u{a0}" } else { "  " };
    for batch in 0..BATCHES + 5 {
        let inputs: Vec<_> = (0..BATCH)
            .map(|i| {
                let n = ((batch * BATCH + i) * 7919) % size;
                let word = term(n);
                let target = target(n);
                let expected = format!("{word}\n{}", definition(n));
                match case {
                    Case::Exact => (target, word, Some(expected)),
                    Case::Normalized => (
                        target,
                        word.to_ascii_uppercase()
                            .replace(' ', gap)
                            .replace('\'', "’"),
                        Some(expected),
                    ),
                    Case::Miss => (target, term(size + n), None),
                    #[cfg(not(any(long_terms, ocr, mixed)))]
                    Case::AbsentTarget => ("ja", word, None),
                }
            })
            .collect();
        record(samples, batch + pass, batch >= 5, |_version| {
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
}

fn main() {
    let file = std::env::args_os().nth(1).unwrap();
    let path = Path::new(&file);
    #[cfg(long_terms)]
    println!("Long terms / 长词 / 長詞");
    #[cfg(skewed_header)]
    println!("Comment header / 注释头 / 註解標頭 (8 KiB)");
    #[cfg(long_gloss)]
    println!("Long definitions / 长释义 / 長釋義");
    #[cfg(mixed)]
    println!("Mixed short terms / 混合短词 / 混合短詞");
    #[cfg(ocr)]
    println!("OCR queries / OCR 查询 / OCR 查詢");
    println!("p50/p95 | warm load/热加载/熱載入 µs × {LOADS} | lookup/查询/查詢 ns × {VERSIONS} × {BATCHES} × {BATCH}");
    print!("entries/条目/條目 | load/加载/載入 | exact/精确/精確 | normalized/归一化/正規化 | miss/未命中");
    #[cfg(not(any(long_terms, ocr, mixed)))]
    print!(" | absent target/无该目标语言/無該目標語言");
    println!();
    let cases = [
        Case::Exact,
        Case::Normalized,
        Case::Miss,
        #[cfg(not(any(long_terms, ocr, mixed)))]
        Case::AbsentTarget,
    ];
    for &size in SIZES {
        fixture(path, size);
        let mut load = loads(path, size);
        let mut measurements = cases.map(|_| Samples::default());
        for pass in 0..VERSIONS {
            let packs = Packs::load(path, pass);
            for (case, samples) in cases.iter().zip(&mut measurements) {
                queries(&packs, size, *case, pass, samples);
            }
        }
        for version in 0..VERSIONS {
            let label = if cfg!(compare) {
                ["A ", "B "][version]
            } else {
                ""
            };
            print!("{label}{size} | {}", percentiles(&mut load[version]));
            for samples in &mut measurements {
                print!(" | {}", percentiles(&mut samples[version]));
            }
            println!();
        }
    }
}
