//! Compare real history mutations using synthetic records in an isolated directory.
#![allow(dead_code)]
#[cfg(not(test))]
mod baseline;
#[cfg(not(test))]
mod baseline_cache;
mod cache;
mod history;
mod storage;
mod translation_request;
include!("config_stub.rs");
mod logging {
    pub fn record_corrupt_backup(_: &std::path::Path) {}
}

#[cfg(not(test))]
use history::History;
#[cfg(not(test))]
use std::hint::black_box;
#[cfg(not(test))]
use std::time::Instant;

const WARMUP: usize = 2;
const SAMPLES: usize = 21;
const REBUILDS: usize = 16;

fn source(n: usize) -> String {
    format!("Example sentence {n:04}.")
}

fn result(n: usize) -> String {
    format!("{n:04} {}", "合成译文 / Synthetic. ".repeat(5))
}

fn tag(n: usize) -> u64 {
    translation_request::Mode::Translate.cache_tag(&config::Config::default(), "en", &source(n))
}

#[cfg(not(test))]
macro_rules! row {
    ($module:ident, $n:ident) => {
        $module::Record {
            id: 0,
            pinned: false,
            source: source($n),
            result: result($n),
            mode: "translate".into(),
            cache_tag: Some(tag($n)),
            app: "Example".into(),
            ts: $n as u64,
        }
    };
}

fn percentiles(mut values: Vec<f64>) -> (f64, f64) {
    values.sort_unstable_by(f64::total_cmp);
    (
        values[SAMPLES / 2],
        values[(SAMPLES * 95).div_ceil(100) - 1],
    )
}

#[cfg(not(test))]
fn main() {
    let mut args = std::env::args().skip(1);
    let dir = std::path::PathBuf::from(args.next().unwrap());
    let base = args.next().unwrap();
    println!("A = {base} | B = working tree / 工作区 / 工作區");
    println!("{WARMUP} warmups / 预热 / 預熱 + {SAMPLES} pairs / 对 / 對 | µs | index × {REBUILDS} (mean / 均值 / 平均) | push × 1");
    println!("index / 重建索引 / 重建索引 · push / 追加并落盘 / 新增並寫入磁碟");
    println!("rows path       A p50     A p95     B p50     B p95   p50    p95");

    for size in [200, 1000] {
        let a = dir.join("a.json");
        let b = dir.join("b.json");
        let rows: Vec<_> = (0..size)
            .rev()
            .map(|n| history::Record {
                id: n as u64 + 1,
                ..row!(history, n)
            })
            .collect();
        let initial =
            serde_json::to_vec(&serde_json::json!({"schema_version": 1, "items": rows})).unwrap();
        std::fs::write(&a, &initial).unwrap();
        std::fs::write(&b, &initial).unwrap();
        let mut old = baseline::History::load_at(a.clone(), size);
        let mut new = History::load_at(b.clone(), size);

        macro_rules! sample {
            ($module:ident, $history:ident, $n:ident) => {{
                let record = row!($module, $n);
                let start = Instant::now();
                for _ in 0..REBUILDS {
                    black_box(&mut $history).index_translations();
                }
                let index = start.elapsed().as_secs_f64() * 1e6 / REBUILDS as f64;
                let start = Instant::now();
                $history.push(record);
                let push = start.elapsed().as_secs_f64() * 1e6;
                assert_eq!(
                    $history.cached(&source($n), "translate", tag($n)),
                    Some(result($n))
                );
                assert_eq!(
                    $history.cached(&source($n - size), "translate", tag($n - size)),
                    None
                );
                [index, push]
            }};
        }

        let mut times = [[Vec::new(), Vec::new()], [Vec::new(), Vec::new()]];
        for i in 0..WARMUP + SAMPLES {
            let n = size + i;
            let (before, after) = if i % 2 == 0 {
                (sample!(baseline, old, n), sample!(history, new, n))
            } else {
                let after = sample!(history, new, n);
                (sample!(baseline, old, n), after)
            };
            // A failed push can leave memory ahead of disk. Check both after every pair.
            assert!(std::fs::read(&a).unwrap() == std::fs::read(&b).unwrap());
            let disk = History::load_at(b.clone(), size);
            assert_eq!(
                disk.cached(&source(n), "translate", tag(n)),
                Some(result(n))
            );
            assert_eq!(disk.cached(&source(i), "translate", tag(i)), None);
            if i >= WARMUP {
                for j in 0..2 {
                    times[j][0].push(before[j]);
                    times[j][1].push(after[j]);
                }
            }
        }
        for (name, [before, after]) in ["index", "push"].into_iter().zip(times) {
            let (a, b) = percentiles(before);
            let (c, d) = percentiles(after);
            println!(
                "{size:4} {name:5} {a:9.2} {b:9.2} {c:9.2} {d:9.2}  {:5.2}x {:5.2}x",
                a / c,
                b / d
            );
        }
    }
}
