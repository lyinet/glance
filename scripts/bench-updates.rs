//! Offline microbenchmark. See bench-updates.sh for the isolated crate.
#[cfg(any(feature = "compare", feature = "chunks"))]
pub mod baseline;
pub mod updates;
use serde::Serialize;
use serde_json::json;
use std::{hint::black_box, time::Instant};
use updates::ReleaseCache;

const BATCH: usize = 16;
const ROUNDS: usize = if cfg!(feature = "round9") {
    9
} else if cfg!(feature = "round8") {
    8
} else {
    1
};
const WARMUP: usize = 21;
const TIMED: usize = 101;
const ETAG: &str = "W/\"stable-release\"";

#[cfg(feature = "compare")]
fn original(input: &[u8]) -> Result<baseline::VersionCheck, baseline::CheckError> {
    let mut body = baseline::ReleaseBody::new(200, Some(input.len() as u64))?;
    for part in input.chunks(4096) {
        body.append(part)?;
    }
    body.compare("0.99.0")
}

#[cfg(all(feature = "chunks", not(feature = "notes")))]
fn previous(
    cache: &mut baseline::ReleaseCache,
    input: &[u8],
    status: u16,
    chunk_size: usize,
) -> Result<baseline::VersionCheck, baseline::CheckError> {
    let length = (status == 200).then_some(input.len() as u64);
    match cache.begin(status, length, Some(ETAG), true)? {
        baseline::ReleaseResponse::Unchanged(result) => Ok(result),
        baseline::ReleaseResponse::Download(mut body) => {
            for part in input.chunks(chunk_size) {
                body.append(part)?;
            }
            cache.finish(body, "0.99.0")
        }
    }
}

// Rounds four and later have the same streaming interface.
macro_rules! processor {
    ($name:ident, $decoder:ident) => {
        fn $name(
            cache: &mut $decoder::ReleaseCache,
            input: &[u8],
            status: u16,
            chunk_size: usize,
        ) -> Result<$decoder::VersionCheck, $decoder::CheckError> {
            use $decoder::{CheckError, ReleaseResponse};
            let length = (status == 200).then_some(input.len() as u64);
            match cache.begin(status, length, Some(ETAG), true)? {
                ReleaseResponse::Unchanged(result) => Ok(result),
                ReleaseResponse::Download(download) => {
                    let mut parts = input.chunks(chunk_size);
                    let mut body = download.start(parts.next().ok_or(CheckError::Invalid)?)?;
                    for part in parts {
                        body.append(part)?;
                    }
                    cache.finish(body, "0.99.0")
                }
            }
        }
    };
}

processor!(process, updates);
#[cfg(feature = "notes")]
processor!(previous, baseline);

fn measure<T: Serialize, E: std::fmt::Debug>(
    expected: &serde_json::Value,
    mut check: impl FnMut() -> Result<T, E>,
) -> f64 {
    let start = Instant::now();
    let results: [_; BATCH] = std::array::from_fn(|_| check());
    let us = start.elapsed().as_secs_f64() * 1e6 / BATCH as f64;
    for result in results {
        assert_eq!(serde_json::to_value(result.unwrap()).unwrap(), *expected);
    }
    us
}

fn response(size: usize, tag: &str, kind: &str) -> Vec<u8> {
    let mut release = json!({
        "draft": false, "prerelease": false, "tag_name": tag,
        "body": "", "assets": [{"name":"example.dmg", "size":42}]
    });
    if kind == "assets" {
        let asset = json!({
            "name": "example.dmg", "size": 123456, "download_count": 123,
            "browser_download_url": "https://example.invalid/download/example.dmg",
        });
        let count = (size - release.to_string().len()) / (asset.to_string().len() + 1);
        release["assets"] = json!(vec![asset; count]);
    }
    let space = size - release.to_string().len();
    let line = match kind {
        "mixed" => concat!(
            "Keyboard navigation keeps the selected history entry in view. ",
            "使用键盘浏览历史时，选中的记录始终可见。",
            "使用鍵盤瀏覽歷史時，選取的記錄始終可見。\n"
        ),
        "dense" => "- Fix · 修正\r\n",
        "lines" => "Keep the selected history entry in view.\r\n",
        "short" => "- A\n",
        "quotes" => "Open \"A\\B\" · 打开 · 開啟\n",
        "runs" => "\t\r\n\\\"",
        _ => "x",
    };
    let width = json!(line).to_string().len() - 2; // encoded bytes excluding quotes
    release["body"] = json!(line.repeat(space / width) + &"x".repeat(space % width));
    let input = serde_json::to_vec(&release).unwrap();
    assert_eq!(input.len(), size);
    input
}

// Summarize each round separately so a single noisy run cannot dominate p95.
fn summarize(samples: &mut [f64]) -> (f64, f64) {
    fn median(mut values: Vec<f64>) -> f64 {
        values.sort_unstable_by(f64::total_cmp);
        let mid = values.len() / 2;
        (values[(values.len() - 1) / 2] + values[mid]) / 2.0
    }
    let (p50, p95) = samples
        .as_chunks_mut::<TIMED>()
        .0
        .iter_mut()
        .map(|round| {
            round.sort_unstable_by(f64::total_cmp);
            (round[50], round[95])
        })
        .unzip();
    (median(p50), median(p95))
}

#[test]
fn summarize_takes_the_median_of_each_percentile_for_even_and_odd_rounds() {
    let mut samples = Vec::new();
    for offset in [700, 100, 500, 0, 600, 200, 400, 300] {
        // The four fastest rounds at p50 have the slowest tails.
        samples.extend((0..TIMED).rev().map(|n| {
            let spike = if offset < 400 && n >= 95 { 1000 } else { 0 };
            (n + offset + spike) as f64
        }));
    }
    assert_eq!(summarize(&mut samples[..TIMED]), (750.0, 795.0));
    assert_eq!(summarize(&mut samples), (400.0, 945.0));
    samples.extend((0..TIMED).rev().map(|n| (n + 800) as f64));
    assert_eq!(summarize(&mut samples), (450.0, 895.0));
}

fn main() {
    if ROUNDS > 1 {
        println!("Median / 中位数 / 中位數 × {ROUNDS}");
    }
    println!("Rust · µs/check · {WARMUP} warm-up + {TIMED} timed batches × {BATCH}");
    for (size, chunk, tag, expected, kind) in [
        #[cfg(feature = "notes")]
        (1024, 1024, "v0.100.0", "available", "small"),
        (4096, 4096, "v0.100.0", "available", "plain"),
        #[cfg(feature = "chunks")]
        (65536, 65536, "v0.99.0", "current", "plain"),
        (65536, 4096, "v0.99.0", "current", "plain"),
        #[cfg(feature = "notes")]
        (65536, 4096, "v0.98.9", "ahead", "mixed"),
        #[cfg(feature = "notes")]
        (65536, 4096, "v0.99.0", "current", "dense"),
        #[cfg(feature = "escapes")]
        (4096, 4096, "v0.100.0", "available", "dense"),
        #[cfg(feature = "escapes")]
        (65536, 65536, "v0.99.0", "current", "dense"),
        #[cfg(feature = "escapes")]
        (65536, 4096, "v0.98.9", "ahead", "lines"),
        #[cfg(feature = "escapes")]
        (65536, 4096, "v0.99.0", "current", "short"),
        #[cfg(feature = "escapes")]
        (65536, 4096, "v0.100.0", "available", "quotes"),
        #[cfg(feature = "escapes")]
        (65536, 4096, "v0.98.9", "ahead", "runs"),
        #[cfg(feature = "notes")]
        (65536, 4096, "v0.99.0", "current", "assets"),
    ] {
        let input = response(size, tag, kind);
        let expected = json!({"status":expected, "current":"0.99.0", "latest": &tag[1..]});
        let mut cache = ReleaseCache::default();
        process(&mut cache, &input, 200, chunk).unwrap();
        #[cfg(feature = "chunks")]
        let mut old_cache = {
            let mut old = baseline::ReleaseCache::default();
            previous(&mut old, &input, 200, chunk).unwrap();
            old
        };
        let samples = || Vec::with_capacity(TIMED * ROUNDS);
        let mut cases = vec![
            ("200", samples()),
            #[cfg(feature = "chunks")]
            ("old200", samples()),
            #[cfg(feature = "compare")]
            ("base", samples()),
        ];
        if !cfg!(feature = "chunks") || (kind == "plain" && size == chunk) {
            cases.push(("304", samples()));
            #[cfg(feature = "chunks")]
            cases.push(("old304", samples()));
        }
        for batch in 0..(WARMUP + TIMED) * ROUNDS {
            let within_round = batch % (WARMUP + TIMED);
            if cfg!(feature = "chunks") {
                // Alternate which revision runs first in each pair, and which pair starts.
                // Flip the first revision between rounds as well (101 is odd).
                if batch == 0 || within_round != 0 {
                    cases.reverse();
                }
                if batch % 2 == 0 {
                    cases.rotate_left(2);
                }
            } else {
                cases.rotate_left(1);
            }
            for (case, samples) in &mut cases {
                assert_eq!(cache.validator(), Some(ETAG));
                #[cfg(feature = "chunks")]
                assert_eq!(old_cache.validator(), Some(ETAG));
                let us = match *case {
                    #[cfg(feature = "compare")]
                    "base" => measure(&expected, || original(black_box(&input))),
                    #[cfg(feature = "chunks")]
                    "old200" => measure(&expected, || {
                        previous(&mut old_cache, black_box(&input), 200, chunk)
                    }),
                    #[cfg(feature = "chunks")]
                    "old304" => measure(&expected, || {
                        previous(&mut old_cache, black_box(&[]), 304, chunk)
                    }),
                    "200" => measure(&expected, || {
                        process(&mut cache, black_box(&input), 200, chunk)
                    }),
                    "304" => measure(&expected, || {
                        process(&mut cache, black_box(&[]), 304, chunk)
                    }),
                    _ => unreachable!(),
                };
                if within_round >= WARMUP {
                    samples.push(us);
                }
            }
        }
        for (case, mut samples) in cases {
            assert_eq!(samples.len(), TIMED * ROUNDS);
            let (p50, p95) = summarize(&mut samples);
            let bytes = if case.ends_with("304") { 0 } else { size };
            if cfg!(feature = "notes") {
                print!("{kind:6} ");
            }
            println!(
                "{tag:9} {case:6} {:2} × {:5} B  p50 {p50:.3}  p95 {p95:.3}",
                bytes / chunk,
                chunk.min(bytes),
            );
        }
    }
}
