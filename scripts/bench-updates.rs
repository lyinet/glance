//! Offline microbenchmark. See bench-updates.sh for the isolated crate.
pub mod updates;
use serde_json::json;
use std::{hint::black_box, time::Instant};
use updates::{CheckError, ReleaseBody, VersionCheck};

fn process(input: &[u8]) -> Result<VersionCheck, CheckError> {
    let mut body = ReleaseBody::new(200, Some(input.len() as u64))?;
    for part in input.chunks(4096) {
        body.append(part)?;
    }
    body.compare("0.99.0")
}

fn main() {
    const BATCH: usize = 16;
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
        let mut samples = Vec::with_capacity(101);
        for round in 0..122 {
            let start = Instant::now();
            let results: [_; BATCH] = std::array::from_fn(|_| process(black_box(&input)));
            let us = start.elapsed().as_secs_f64() * 1e6 / BATCH as f64;
            for result in results {
                assert_eq!(serde_json::to_value(result.unwrap()).unwrap(), expected);
            }
            if round >= 21 {
                samples.push(us);
            }
        }
        samples.sort_unstable_by(f64::total_cmp);
        println!(
            "{size:5} B  {tag:9}  p50 {:.3}  p95 {:.3}",
            samples[50], samples[95]
        );
    }
}
