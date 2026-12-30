//! Real history writes on synthetic rows only. Startup and verification are untimed.
#![allow(dead_code)]
mod baseline;
mod cache;
#[path = "storage.rs"]
mod disk;
mod history;
#[cfg(test)]
mod translation_request;
#[cfg(test)]
include!("config_stub.rs");
mod logging {
    pub fn record_corrupt_backup(_: &std::path::Path) {}
}

// Both revisions call the same real writer. Count writes and time them inside
// each sample so filesystem jitter need not hide changes to the rest of batch().
mod storage {
    pub use crate::disk::*;
    use std::cell::Cell;
    use std::time::{Duration, Instant};

    thread_local! {
        pub static WRITES: Cell<(usize, Duration)> = const { Cell::new((0, Duration::ZERO)) };
    }

    pub fn atomic_write(
        path: &std::path::Path,
        bytes: &[u8],
        private: bool,
    ) -> std::io::Result<()> {
        let start = Instant::now();
        let result = crate::disk::atomic_write(path, bytes, private);
        let elapsed = start.elapsed();
        let (count, total) = WRITES.get();
        WRITES.set((count + 1, total + elapsed));
        result
    }
}

use history::{Action, History};
use std::path::Path;
use std::time::{Duration, Instant};

const WARM: usize = 2;
const SAMPLES: usize = 21;
const ROWS: u64 = 200;
const BATCH: u64 = 8;

struct Sample {
    ms: f64,
    outside_write_us: f64,
    with_response_us: f64,
    file: Vec<u8>,
    report: Option<Vec<u8>>,
}

fn sample(path: &Path, initial: &[u8], action: Action, current: bool, unchanged: bool) -> Sample {
    std::fs::write(path, initial).unwrap();
    storage::WRITES.take();
    // The two revisions define separate Rust types. Keep the timed calls identical.
    macro_rules! batch {
        ($module:ident) => {{
            let mut h = $module::History::load_at(path.into(), ROWS as usize);
            let selected = $module::Selection {
                revision: 0,
                ids: (1..=BATCH).map(|id| id.to_string()).collect(),
            };
            let op = match action {
                Action::Pin => $module::Action::Pin,
                Action::Unpin => $module::Action::Unpin,
                Action::Delete => $module::Action::Delete,
            };
            let start = Instant::now();
            let report = h.batch(&selected, op).unwrap();
            let elapsed = start.elapsed();
            // Also measure work deferred to IPC encoding, including releasing the snapshot.
            let response = serde_json::to_vec(&report).unwrap();
            let (changed, removed) = (report.changed, report.removed);
            drop(report);
            let completed = start.elapsed();
            assert_eq!(changed, if unchanged { 0 } else { BATCH as usize });
            assert_eq!(
                removed,
                if action == Action::Delete {
                    BATCH as usize
                } else {
                    0
                }
            );
            (elapsed, completed, Some(response))
        }};
    }
    let (elapsed, completed, report) = if current {
        batch!(history)
    } else {
        #[cfg(feature = "compare")]
        {
            batch!(baseline)
        }
        #[cfg(not(feature = "compare"))]
        {
            let mut h = baseline::History::load_at(path.into(), ROWS as usize);
            let start = Instant::now();
            for id in 1..=BATCH {
                match action {
                    Action::Delete => assert!(h.delete(id)),
                    Action::Pin => assert_eq!(h.toggle_pin(id), Some(true)),
                    Action::Unpin => assert_eq!(h.toggle_pin(id), Some(false)),
                }
            }
            let elapsed = start.elapsed();
            (elapsed, elapsed, None)
        }
    };
    let (writes, write_time) = storage::WRITES.take();
    let serial = !current && !cfg!(feature = "compare");
    assert_eq!(
        writes,
        if serial {
            BATCH as usize
        } else {
            usize::from(!unchanged)
        }
    );
    let list = History::load_at(path.into(), ROWS as usize).list();
    let deleted = if action == Action::Delete { BATCH } else { 0 };
    assert_eq!(list.len(), (ROWS - deleted) as usize);
    for (index, row) in list.iter().enumerate() {
        assert_eq!(row.id, index as u64 + 1 + deleted);
        assert_eq!(row.pinned, action == Action::Pin && row.id <= BATCH);
    }
    let file = std::fs::read(path).unwrap();
    if unchanged {
        assert!(file == initial, "unchanged pin rewrote the file");
    }
    let excluding_write = |duration: Duration| (duration - write_time).as_secs_f64() * 1_000_000.0;
    Sample {
        ms: elapsed.as_secs_f64() * 1000.0,
        outside_write_us: excluding_write(elapsed),
        with_response_us: excluding_write(completed),
        file,
        report,
    }
}

// Keep each round's tail separate. Pooling the samples changes the p95.
fn summarize(mut times: [Vec<f64>; 2]) -> ([[f64; 2]; 2], [usize; 2]) {
    let mut faster = [0; 2];
    let mut summary = [[0.0; 2]; 2];
    assert_eq!(times[0].len(), times[1].len());
    let rounds = times.each_mut().map(|side| {
        let (rounds, remainder) = side.as_chunks_mut::<SAMPLES>();
        assert!(!rounds.is_empty() && remainder.is_empty());
        for round in rounds.iter_mut() {
            round.sort_by(f64::total_cmp);
        }
        rounds
    });
    for (i, rank) in [SAMPLES / 2, SAMPLES * 95 / 100].into_iter().enumerate() {
        let [old, new] = rounds
            .each_ref()
            .map(|side| side.iter().map(|r| r[rank]).collect::<Vec<_>>());
        faster[i] = old.iter().zip(&new).filter(|(a, b)| b < a).count();
        for (out, mut values) in summary.iter_mut().zip([old, new]) {
            values.sort_by(f64::total_cmp);
            let n = values.len();
            out[i] = (values[(n - 1) / 2] + values[n / 2]) / 2.0;
        }
    }
    (summary, faster)
}

#[cfg(test)]
fn samples<const N: usize>(rows: [(u32, u32); N]) -> Vec<f64> {
    rows.into_iter()
        .flat_map(|(middle, tail)| {
            let mut v = [f64::from(middle); SAMPLES];
            v[..2].fill(f64::from(tail));
            v
        })
        .collect()
}

#[test]
fn six_rounds_use_paired_counts_and_separate_percentile_medians() {
    let old = samples([(1, 60), (2, 50), (3, 40), (4, 30), (5, 20), (6, 10)]);
    let new = samples([(3, 30), (4, 30), (5, 30), (6, 30), (1, 30), (2, 30)]);
    assert_eq!(summarize([old, new]), ([[3.5, 35.0], [3.5, 30.0]], [2, 3]));
}

#[test]
fn eight_rounds_average_the_middle_two_and_exclude_ties_from_wins() {
    // The fastest baseline rounds have the slowest tails.
    let old = samples([1, 2, 3, 4, 5, 6, 7, 8].map(|p50| (p50, (9 - p50) * 10)));
    let new = samples([4, 5, 6, 9, 1, 2, 7, 8].map(|p50| (p50, 40)));
    assert_eq!(summarize([old, new]), ([[4.5, 45.0], [5.5, 40.0]], [2, 4]));
}

#[test]
fn nine_rounds_take_the_fifth_value_and_count_strict_wins_before_sorting() {
    let old = samples([1, 2, 3, 4, 5, 6, 7, 8, 9].map(|p50| (p50, (10 - p50) * 10)));
    let new = samples([6, 7, 8, 9, 1, 2, 3, 4, 9].map(|p50| (p50, 40)));
    assert_eq!(summarize([old, new]), ([[5.0, 50.0], [6.0, 40.0]], [4, 5]));
}

#[test]
fn ten_rounds_average_fifth_and_sixth_and_count_paired_wins() {
    let old = samples([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(|m| (m, 110 - 10 * m)));
    let new = samples([6, 7, 8, 9, 10, 1, 2, 3, 4, 10].map(|m| (m, 40)));
    assert_eq!(summarize([old, new]), ([[5.5, 55.0], [6.5, 40.0]], [4, 6]));
}

#[test]
fn eleven_rounds_take_sixth_values_and_exclude_paired_ties() {
    let old = samples([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(|m| (m, 120 - 10 * m)));
    let new = samples([7, 8, 9, 10, 11, 1, 2, 3, 4, 5, 11].map(|m| (m, 40)));
    assert_eq!(summarize([old, new]), ([[6.0, 60.0], [7.0, 40.0]], [5, 7]));
}

#[test]
fn twelve_rounds_average_sixth_and_seventh_and_count_strict_wins() {
    let old = samples([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(|m| (m, 130 - 10 * m)));
    let new = samples([7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 12].map(|m| (m, 40)));
    assert_eq!(summarize([old, new]), ([[6.5, 65.0], [7.5, 40.0]], [5, 8]));
}

fn print_times(label: &str, before: &str, times: [Vec<f64>; 2]) {
    let rounds = times[0].len() / SAMPLES;
    let ([[p50, p95], [new50, new95]], [wins50, wins95]) = summarize(times);
    print!(
        "{label:6}  {before} {p50:.3}/{p95:.3}  batch {new50:.3}/{new95:.3}  p50 {:.2}x",
        p50 / new50
    );
    if rounds > 1 {
        print!("  [{wins50}/{rounds}, {wins95}/{rounds}]");
    }
    println!();
}

fn round_count(mode: &str) -> usize {
    match mode {
        "" | "--compare" => 1,
        "--six" => 6,
        "--seven" => 7,
        "--eight" => 8,
        "--nine" => 9,
        "--ten" => 10,
        "--eleven" => 11,
        "--twelve" => 12,
        _ => panic!("Unknown mode / 未知模式 / 未知模式"),
    }
}

#[test]
fn benchmark_modes_select_the_requested_round_count() {
    assert_eq!(
        [
            "",
            "--compare",
            "--six",
            "--seven",
            "--eight",
            "--nine",
            "--ten",
            "--eleven",
            "--twelve"
        ]
        .map(round_count),
        [1, 1, 6, 7, 8, 9, 10, 11, 12]
    );
}

fn main() {
    let dir = std::env::args().nth(1).unwrap();
    let mode = std::env::args().nth(2).unwrap_or_default();
    let reverse = std::env::args().nth(3).as_deref() == Some("--reverse");
    let rounds = round_count(&mode);
    let path = Path::new(&dir).join("fixture.json");
    if reverse {
        println!("Baseline starts the first pair / 首对由基线先跑 / 首對由基準先跑");
    }
    if rounds > 1 {
        println!("{rounds} × (warmups + pairs), median p50 / p95, [faster rounds] / 各轮独立预热和计时，分位数取中位数，[耗时下降轮数] / 各輪獨立暖機和計時，分位數取中位數，[耗時下降輪數]");
    }
    println!("{ROWS} rows / {BATCH} selected | {WARM} warmups + {SAMPLES} pairs | p50/p95 ms");
    let before = if cfg!(feature = "compare") {
        "baseline"
    } else {
        "serial"
    };
    for (label, action, unchanged) in [
        ("pin", Action::Pin, false),
        ("unpin", Action::Unpin, false),
        ("delete", Action::Delete, false),
        #[cfg(feature = "compare")]
        ("repin", Action::Pin, true),
    ] {
        let rows: Vec<_> = (1..=ROWS)
            .map(|id| history::Record {
                id,
                source: format!("sample {id}"),
                result: format!("合成译文 {id}"),
                ts: ROWS - id,
                app: "Example".into(),
                mode: "dict".into(),
                // Real tags depend on source text. Preserve the old fixtures for earlier rounds.
                cache_tag: Some(if rounds >= 9 { u64::MAX - id } else { 42 }),
                pinned: (action == Action::Unpin || unchanged) && id <= BATCH,
            })
            .collect();
        let initial =
            serde_json::to_vec(&serde_json::json!({"schema_version": 1, "items": rows})).unwrap();
        let mut times = [Vec::new(), Vec::new()];
        let mut outside = [Vec::new(), Vec::new()];
        let mut with_response = [Vec::new(), Vec::new()];
        // An odd round length reverses which revision runs first on each warm start.
        let round_len = WARM + SAMPLES;
        for i in 0..rounds * round_len {
            let first = (i % 2 == 0) != reverse;
            let a = sample(&path, &initial, action, first, unchanged);
            let b = sample(&path, &initial, action, !first, unchanged);
            assert!(a.file == b.file, "history files differ");
            if cfg!(feature = "compare") {
                assert!(a.report == b.report, "batch reports differ");
            }
            if i % round_len >= WARM {
                for (current, sample) in [(first as usize, a), (!first as usize, b)] {
                    times[current].push(sample.ms);
                    outside[current].push(sample.outside_write_us);
                    with_response[current].push(sample.with_response_us);
                }
            }
        }
        print_times(label, before, times);
        if cfg!(feature = "compare") {
            print_times("  excl. atomic_write (µs)", before, outside);
            print_times(
                "  with response, excl. atomic_write (µs)",
                before,
                with_response,
            );
        }
    }
}
