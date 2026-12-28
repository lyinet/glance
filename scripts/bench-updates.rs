//! Offline microbenchmark. See bench-updates.sh for the isolated crate.
#[cfg(feature = "compare")]
pub mod baseline;
pub mod updates;
use serde::Serialize;
use serde_json::json;
use std::{hint::black_box, time::Instant};
use updates::{CheckError, ReleaseCache, ReleaseResponse, VersionCheck};

const BATCH: usize = 16;
const ETAG: &str = "W/\"stable-release\"";

#[cfg(feature = "compare")]
fn original(input: &[u8]) -> Result<baseline::VersionCheck, baseline::CheckError> {
    let mut body = baseline::ReleaseBody::new(200, Some(input.len() as u64))?;
    for part in input.chunks(4096) {
        body.append(part)?;
    }
    body.compare("0.99.0")
}

fn process(
    cache: &mut ReleaseCache,
    input: &[u8],
    status: u16,
) -> Result<VersionCheck, CheckError> {
    let length = (status == 200).then_some(input.len() as u64);
    match cache.begin(status, length, Some(ETAG), true)? {
        ReleaseResponse::Unchanged(result) => Ok(result),
        ReleaseResponse::Download(mut body) => {
            for part in input.chunks(4096) {
                body.append(part)?;
            }
            cache.finish(body, "0.99.0")
        }
    }
}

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

fn main() {
    println!("Rust · µs/check · 21 warm-up + 101 timed batches × {BATCH}");
    for (size, tag, expected) in [
        (4096, "v0.100.0", "available"),
        (65536, "v0.99.0", "current"),
    ] {
        let mut release = json!({
            "draft": false, "prerelease": false, "tag_name": tag,
            "body": "", "assets": [{"name":"example.dmg", "size":42}]
        });
        release["body"] = json!("x".repeat(size - release.to_string().len()));
        let input = serde_json::to_vec(&release).unwrap();
        assert_eq!(input.len(), size);
        let expected = json!({"status":expected, "current":"0.99.0", "latest": &tag[1..]});
        let mut cache = ReleaseCache::default();
        process(&mut cache, &input, 200).unwrap();
        let mut cases = [
            ("200", Vec::with_capacity(101)),
            ("304", Vec::with_capacity(101)),
            #[cfg(feature = "compare")]
            ("base", Vec::with_capacity(101)),
        ];
        for round in 0..122 {
            cases.rotate_left(1);
            for (case, samples) in &mut cases {
                assert_eq!(cache.validator(), Some(ETAG));
                let us = match *case {
                    #[cfg(feature = "compare")]
                    "base" => measure(&expected, || original(black_box(&input))),
                    "200" => measure(&expected, || process(&mut cache, black_box(&input), 200)),
                    "304" => measure(&expected, || process(&mut cache, black_box(&[]), 304)),
                    _ => unreachable!(),
                };
                if round >= 21 {
                    samples.push(us);
                }
            }
        }
        for (case, mut samples) in cases {
            samples.sort_unstable_by(f64::total_cmp);
            let bytes = if case == "304" { 0 } else { size };
            println!(
                "{tag:9} {case:4} {bytes:5} B  p50 {:.3}  p95 {:.3}",
                samples[50], samples[95]
            );
        }
    }
}
