//! Time actual Rust queries, JSON responses and atomic rating saves, without Tauri.
#![allow(dead_code)]

// Expanded inside the two temporary modules, keeping cache internals private
// in the application. BuildTimer stops before verification or deallocation.
#[cfg(feature = "build")]
macro_rules! bench_build {
    () => {
        impl Lexicon {
            pub(crate) fn bench_build(&self, check: bool) -> usize {
                let ReviewCache::Ready(rows) =
                    ReviewRows::build(&self.entries, b"[", REVIEW_CACHE_MAX_BYTES).unwrap()
                else {
                    panic!("expected a cacheable book");
                };
                if check {
                    let mut actual = rows.blocks.concat();
                    actual.push(b']');
                    let expected =
                        serde_json::to_vec(&self.entries.values().collect::<Vec<_>>()).unwrap();
                    assert!(actual == expected, "cached entries differ from derive");
                }
                std::hint::black_box(rows).bytes
            }
        }
    };
}

mod baseline;
#[cfg(feature = "grade")]
#[path = "storage.rs"]
mod disk;
mod history;
mod lexicon;
#[cfg(not(feature = "grade"))]
mod storage;
#[cfg(feature = "grade")]
mod storage {
    pub use crate::disk::*;
    use std::{cell::Cell, path::Path, time::Instant};

    thread_local! {
        pub static BUILD: Cell<Option<std::time::Duration>> = const { Cell::new(None) };
        pub static WRITE: Cell<Option<(Instant, Instant)>> = const { Cell::new(None) };
        pub static SYNC: Cell<Option<std::time::Duration>> = const { Cell::new(None) };
    }

    pub fn sync_all(file: &std::fs::File) -> std::io::Result<()> {
        if cfg!(test) {
            return file.sync_all();
        }
        let start = Instant::now();
        let result = file.sync_all();
        let previous = SYNC.replace(Some(start.elapsed()));
        assert!(previous.is_none(), "more than one sync");
        result
    }

    pub struct BuildTimer(pub Instant);

    impl Drop for BuildTimer {
        fn drop(&mut self) {
            BUILD.set(Some(self.0.elapsed()));
        }
    }

    fn timed_write(write: impl FnOnce() -> std::io::Result<()>) -> std::io::Result<()> {
        let start = Instant::now();
        let result = write();
        let previous = WRITE.replace(Some((start, Instant::now())));
        assert!(
            cfg!(test) || previous.is_none(),
            "more than one atomic save"
        );
        result
    }

    pub fn atomic_write(path: &Path, bytes: &[u8], private: bool) -> std::io::Result<()> {
        timed_write(|| crate::disk::atomic_write(path, bytes, private))
    }

    pub fn atomic_write_slices(
        path: &Path,
        parts: &mut [std::io::IoSlice<'_>],
        private: bool,
    ) -> std::io::Result<()> {
        timed_write(|| crate::disk::atomic_write_slices(path, parts, private))
    }
}
mod textproc;
mod logging {
    pub fn record_corrupt_backup(_: &std::path::Path) {}
}

use serde_json::{json, Value};
use std::hint::black_box;
use std::path::{Path, PathBuf};
use std::time::Instant;

const BENCH_TIME: u64 = 1_800_000_000;

struct Books {
    a: baseline::Lexicon,
    b: lexicon::Lexicon,
    paths: [PathBuf; 2],
}

fn books(dir: &Path, size: usize, due: usize, prior_days: u64) -> Books {
    synthetic_books(dir, size, due, prior_days, standard_definition, |_, _| {})
}

fn standard_definition(word: &str) -> String {
    format!("{word}\n{}", "An example definition. ".repeat(5))
}

fn synthetic_books(
    dir: &Path,
    size: usize,
    due: usize,
    prior_days: u64,
    definition: impl Fn(&str) -> String,
    customize: impl Fn(usize, &mut Value),
) -> Books {
    // A permutation with unique due times removes any dependency on HashMap tie order.
    let entries = (0..size)
        .map(|i| {
            let rank = i * 137 % size;
            let word = format!("term{i:05}");
            let mut entry = json!({
                "word": word, "added": 1, "gloss": format!("meaning {i}"),
                "definition": definition(&word),
                "encounters": i % 30 + 1, "ease": 2.5, "reviews": i % 5,
                "interval_days": i % 11 + 1, "due": if rank < due {rank as u64} else {u64::MAX},
                "sightings": [{"sentence": format!("Some {word} here."), "app":"Reader", "ts":3}],
                "note": "A short note.", "tags": ["study", "reader"]
            });
            customize(i, &mut entry);
            entry
        })
        .collect::<Vec<_>>();
    let mut book = json!({"schema_version":1, "entries":entries});
    for days_ago in 1..=prior_days {
        let date = lexicon::day_key(BENCH_TIME - days_ago * 86_400);
        book["daily_counts"][date] = json!(1);
    }
    let data = serde_json::to_vec(&book).unwrap();
    let paths = [dir.join("a.json"), dir.join("b.json")];
    for path in &paths {
        std::fs::write(path, &data).unwrap();
    }
    Books {
        a: baseline::Lexicon::load_at(paths[0].clone()),
        b: lexicon::Lexicon::load_at(paths[1].clone()),
        paths,
    }
}

fn compare<T>(
    label: &str,
    warm: usize,
    samples: usize,
    mut run: impl FnMut(usize, usize) -> T,
    check: impl Fn([T; 2]),
) {
    let mut times = [Vec::with_capacity(samples), Vec::with_capacity(samples)];
    for i in 0..warm + samples {
        let mut results = [i % 2, 1 - i % 2].map(|side| {
            let start = Instant::now();
            let result = black_box(run(side, i));
            let elapsed = start.elapsed();
            if i >= warm {
                times[side].push(elapsed.as_secs_f64() * 1e6);
            }
            result
        });
        if i % 2 != 0 {
            results.swap(0, 1);
        }
        check(results);
    }
    report(label, times);
}

fn report(label: &str, times: [Vec<f64>; 2]) {
    let [[a, b], [c, d]] = times.map(|mut t| {
        let samples = t.len();
        t.sort_unstable_by(f64::total_cmp);
        [50, 95].map(|p| t[(samples * p).div_ceil(100) - 1])
    });
    println!(
        "{label:<25} {a:8.2}/{b:8.2} -> {c:8.2}/{d:8.2}   {:.2}x",
        a / c
    );
}

fn encode(x: impl serde::Serialize) -> Vec<u8> {
    serde_json::to_vec(&x).unwrap()
}

fn opening(dir: &Path, size: usize, due: usize) {
    let Books { a, b, .. } = books(dir, size, due, 0);
    let expected = a.due(30);
    let stats = a.echo_stats();
    let round = b.review_round();
    assert_eq!(stats.due_count, due);
    assert_eq!(round.cards.len(), due.min(30));
    assert_eq!(round.progress.today_reviewed, stats.today_reviewed);
    assert_eq!(round.progress.daily_goal, stats.daily_goal);
    assert_eq!(round.progress.current_streak, stats.current_streak);
    for (card, e) in round.cards.iter().zip(&expected) {
        let value = serde_json::to_value(e).unwrap();
        let actual = serde_json::to_value(card).unwrap();
        for field in [
            "word",
            "gloss",
            "definition",
            "added",
            "encounters",
            "sightings",
        ] {
            assert!(
                actual[field] == value[field],
                "card field mismatch: {field}"
            );
        }
        assert!(encode(&card.preview) == encode(a.preview(&e.word)));
    }
    let before = |reveal: bool| {
        let cards = a.due(30);
        let mut data = vec![encode(&cards), encode(a.echo_stats())];
        if reveal {
            data.extend(cards.iter().map(|e| encode(a.preview(&e.word))));
        }
        data
    };
    let after = || vec![encode(b.review_round())];
    let new = after();
    for reveal in [false, true] {
        let old = before(reveal);
        let name = if reveal { "open+reveal" } else { "open" };
        let label = format!("{size:5} {:2} {name}", expected.len());
        compare(
            &label,
            5,
            51,
            |side, _| if side == 0 { before(reveal) } else { after() },
            |[x, y]| assert!(x == old && y == new, "unstable results"),
        );
        if reveal {
            println!(
                "   JSON bytes {} -> {}, replies {} -> 1",
                old.iter().map(Vec::len).sum::<usize>(),
                new[0].len(),
                old.len()
            );
        }
    }
}

fn saved(path: &Path) -> Value {
    let mut doc: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    doc["entries"]
        .as_array_mut()
        .unwrap()
        .sort_unstable_by(|a, b| a["word"].as_str().cmp(&b["word"].as_str()));
    doc
}

// Avoid allocating and freeing a tree of strings for every word immediately
// before the next sample. Verify the whole envelope and the multiset of rows.
// Older revisions may serialize equivalent objects in a different field order.
#[cfg(feature = "grade")]
fn same_save(paths: &[PathBuf; 2]) -> bool {
    #[derive(serde::Deserialize)]
    struct Document<'a> {
        #[serde(borrow)]
        entries: Vec<&'a serde_json::value::RawValue>,
        #[serde(flatten)]
        rest: serde_json::Map<String, Value>,
    }
    let data = paths.each_ref().map(|p| std::fs::read(p).unwrap());
    let [a, b] = data.each_ref().map(|bytes| {
        let mut doc: Document<'_> = serde_json::from_slice(bytes).unwrap();
        doc.entries.sort_unstable_by_key(|row| row.get());
        doc
    });
    a.rest == b.rest
        && (a
            .entries
            .iter()
            .map(|r| r.get())
            .eq(b.entries.iter().map(|r| r.get()))
            || saved(&paths[0]) == saved(&paths[1]))
}

#[cfg(all(feature = "grade", test))]
#[test]
fn saved_comparison_checks_rows_and_stats_independently_of_order() {
    let dir = std::env::temp_dir().join(format!("review-compare-{}", std::process::id()));
    std::fs::create_dir(&dir).unwrap();
    let paths = [dir.join("a.json"), dir.join("b.json")];
    std::fs::write(
        &paths[0],
        br#"{"entries":[{"word":"a","due":1},{"word":"b"}],"daily_goal":5}"#,
    )
    .unwrap();
    for (candidate, expected) in [
        (
            r#"{"entries":[{"word":"b"},{"word":"a","due":1}],"daily_goal":5}"#,
            true,
        ),
        (
            r#"{"entries":[{"word":"b"},{"due":1,"word":"a"}],"daily_goal":5}"#,
            true,
        ),
        (
            r#"{"entries":[{"word":"a","due":1},{"word":"b"}],"daily_goal":6}"#,
            false,
        ),
        (
            r#"{"entries":[{"word":"a","due":2},{"word":"b"}],"daily_goal":5}"#,
            false,
        ),
        (
            r#"{"entries":[{"word":"a","due":1},{"word":"a","due":1}],"daily_goal":5}"#,
            false,
        ),
    ] {
        std::fs::write(&paths[1], candidate).unwrap();
        assert_eq!(same_save(&paths), expected);
    }
    for p in paths {
        std::fs::remove_file(p).unwrap();
    }
    std::fs::remove_dir(dir).unwrap();
}

fn rating(dir: &Path) {
    let Books {
        mut a,
        mut b,
        paths,
    } = books(dir, 1000, 900, 0);
    let cards = a.due(30);
    let labels = ["again", "hard", "good", "easy"];
    compare(
        " 1000    grade+save",
        3,
        21,
        |side, i| {
            let word = &cards[i].word;
            let grade = labels[i % 4];
            if side == 0 {
                let s = a
                    .review_grade(word, baseline::ReviewGrade::parse(grade).unwrap())
                    .unwrap();
                (encode(s), a.due_count())
            } else {
                let s = b
                    .grade_due(word, lexicon::ReviewGrade::parse(grade).unwrap())
                    .unwrap();
                (encode(&s), s.due_count)
            }
        },
        |[x, y]| {
            assert!(x == y, "grade stats mismatch");
            assert!(
                saved(&paths[0]) == saved(&paths[1]),
                "saved schedule mismatch"
            );
        },
    );
}

#[cfg(feature = "grade")]
fn grades(dir: &Path, size: usize, cold: bool, prior_days: u64) {
    let Books {
        mut a,
        mut b,
        paths,
    } = books(dir, size, size * 9 / 10, prior_days);
    let (warm, samples) = if cold { (1, 21) } else { (3, 21) };
    let cards = a.due(warm + samples);
    let mut builds = [(); 2].map(|_| Vec::with_capacity(samples));
    let mut phases = [(); 5].map(|_| [(); 2].map(|_| Vec::with_capacity(samples)));
    let mut batch_ms = [0.0; 2];
    let kind = match (cold, prior_days) {
        (true, _) => "first",
        (false, 0) => "next",
        _ => "history",
    };
    for (i, card) in cards.iter().enumerate() {
        // Reopen the previous save outside the timer for a fresh first rating.
        if cold {
            a = baseline::Lexicon::load_at(paths[0].clone());
            b = lexicon::Lexicon::load_at(paths[1].clone());
        }
        let label = ["again", "hard", "good", "easy"][i % 4];
        let [x, y] = [i % 2, 1 - i % 2].map(|side| {
            storage::BUILD.set(None);
            storage::WRITE.set(None);
            storage::SYNC.set(None);
            let start = Instant::now();
            let result = if side == 0 {
                encode(
                    a.grade_due(&card.word, baseline::ReviewGrade::parse(label).unwrap())
                        .unwrap(),
                )
            } else {
                encode(
                    b.grade_due(&card.word, lexicon::ReviewGrade::parse(label).unwrap())
                        .unwrap(),
                )
            };
            let end = Instant::now();
            // Also account for the first cache build in a complete sequence of ratings.
            batch_ms[side] += (end - start).as_secs_f64() * 1e3;
            let (write, done) = storage::WRITE.take().expect("missing atomic save");
            let sync = storage::SYNC.take().expect("missing file sync");
            assert!(sync <= done - write);
            let build = storage::BUILD.take();
            if side == 1 {
                assert_eq!(build.is_some(), cold || i == 0, "unexpected cache state");
            }
            if i >= warm {
                if let Some(duration) = build {
                    builds[side].push(duration.as_secs_f64() * 1e6);
                }
                for (p, d) in [write - start, done - write, sync, end - done, end - start]
                    .into_iter()
                    .enumerate()
                {
                    phases[p][side].push(d.as_secs_f64() * 1e6);
                }
            }
            result
        });
        assert!(x == y, "grade stats mismatch");
        assert!(same_save(&paths), "saved schedule mismatch");
    }
    assert_eq!(cards.len(), warm + samples);
    let stats = b.echo_stats();
    assert_eq!(stats.today_reviewed as usize, cards.len());
    assert_eq!(u64::from(stats.current_streak), prior_days + 1);
    assert_eq!(stats.best_streak, stats.current_streak);
    // Older revisions have no row cache. Only compare builds when both sides have one.
    if cold && !builds[0].is_empty() {
        assert!(builds.iter().all(|b| b.len() == samples));
        report(&format!("{size:5} first build"), builds);
    }
    for (phase, times) in ["prepare", "atomic", "sync", "after", "total"]
        .into_iter()
        .zip(phases)
    {
        report(&format!("{size:5} {kind} {phase}"), times);
    }
    if !cold {
        let [a, b] = batch_ms;
        println!(
            "{size:5} batch / 整批 ({} ×, ms)  {a:.2} -> {b:.2}   {:.2}x",
            cards.len(),
            a / b
        );
    }
}

#[cfg(feature = "build")]
fn builds(label: &str, Books { a, b, .. }: Books) {
    // Validate each map in its native iteration order before warming up.
    let expected = a.bench_build(true);
    assert_eq!(expected, b.bench_build(true));
    let mut times = [Vec::new(), Vec::new()];
    for i in 0..(5 + 21) {
        for side in [i % 2, 1 - i % 2] {
            storage::BUILD.set(None);
            let bytes = if side == 0 {
                a.bench_build(false)
            } else {
                b.bench_build(false)
            };
            let time = storage::BUILD.take().expect("missing build timer");
            assert_eq!(bytes, expected);
            if i >= 5 {
                times[side].push(time.as_secs_f64() * 1e6);
            }
        }
    }
    report(label, times);
}

#[cfg(feature = "build")]
fn main() {
    let dir = PathBuf::from(std::env::args_os().nth(1).unwrap());
    println!("Cache build / 建缓存 / 建立快取 · 5+21 · A/B ↔ B/A");
    for size in [1000, 5000] {
        builds(
            &format!("{size:5} standard / 标准 / 標準"),
            books(&dir, size, size * 9 / 10, 0),
        );
    }
    builds(
        " 1000 sparse / 精简 / 精簡",
        synthetic_books(
            &dir,
            1000,
            900,
            0,
            |_| String::new(),
            |_, entry| {
                entry["sightings"] = json!([]);
                entry["tags"] = json!([]);
                entry["note"] = json!("");
            },
        ),
    );
    for (label, text) in [
        (
            "plain / 单行 / 單行",
            "A sample gloss of a word with a basic definition. ".repeat(3),
        ),
        (
            "multiline / 多行 / 多行",
            "原文翻译，一段中文定义。→ My example. 🦀 No changes in this sentence.\n".repeat(8),
        ),
        ("dense / 密集转义 / 密集跳脫", "\"\\\n\t\r".repeat(48)),
        (
            "control / 控制字符 / 控制字元",
            "🦀\n\r\\\"\u{0000}\u{1f}a\t".repeat(24),
        ),
    ] {
        let book = synthetic_books(&dir, 1000, 900, 0, |_| text.clone(), |_, _| {});
        builds(&format!(" 1000 {label}"), book);
    }
    // Exercise epoch timestamps, larger counters and fractional schedules
    // separately from the standard fixture. Only the cache build is timed.
    for (label, fractional) in [
        ("whole days / 整天 / 整天", false),
        ("fractional / 非整天 / 非整天", true),
    ] {
        let book = synthetic_books(&dir, 1000, 900, 0, standard_definition, |i, entry| {
            let seen = BENCH_TIME - 86_400 - i as u64;
            entry["added"] = json!(seen - 30 * 86_400);
            entry["last_seen"] = json!(seen);
            entry["sightings"][0]["ts"] = json!(seen);
            entry["due"] = json!(BENCH_TIME - 900 + (i * 137 % 1000) as u64);
            entry["reviews"] = json!(i % 150);
            entry["echoes"] = json!(i % 100);
            if fractional {
                entry["ease"] = json!([1.3, 2.15, 2.35, 2.65][i % 4]);
                entry["interval_days"] = json!((i % 120) as f32 + 0.25);
            } else {
                entry["interval_days"] = json!(i % 121);
            }
        });
        builds(&format!(" 1000 {label}"), book);
    }
}

#[cfg(all(feature = "grade", not(feature = "build")))]
fn main() {
    let dir = PathBuf::from(std::env::args_os().nth(1).unwrap());
    println!("First / 首次 1+21 · Next / 连续 / 連續 3+21 · A/B ↔ B/A");
    println!("Build ⊂ Prepare / 写前含建缓存 / 寫入前含建立快取");
    println!("Sync ⊂ Atomic / 原子写入含文件同步 / 原子寫入含檔案同步");
    println!("Prepare / 写前 / 寫前 · Atomic / 原子写入 / 原子寫入 · After / 写后 / 寫後 · Total / 总计 / 總計");
    for size in [1000, 5000] {
        grades(&dir, size, true, 0);
        grades(&dir, size, false, 0);
    }
    println!("History · 119 prior days / 此前连续 119 天 / 此前連續 119 天");
    grades(&dir, 1000, false, 119);
}

#[cfg(not(feature = "grade"))]
fn main() {
    let dir = PathBuf::from(std::env::args_os().nth(1).unwrap());
    println!("open 5+51 pairs · grade 3+21 pairs · alternating order");
    for size in [1000, 20000] {
        opening(&dir, size, size * 9 / 10);
        opening(&dir, size, 10);
    }
    rating(&dir);
}
