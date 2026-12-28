//! Real in-memory queries and response serialization. No Tauri, files or UI.
#![allow(dead_code)]
mod history;
mod lexicon;
mod storage;
mod textproc;
mod logging {
    pub fn record_corrupt_backup(_: &std::path::Path) {}
}

use lexicon::{Entry, Lexicon};
use std::hint::black_box;
use std::time::Instant;

const WARM: usize = 10;
const PAIRS: usize = 101;

fn encode(value: impl serde::Serialize) -> Vec<u8> {
    serde_json::to_vec(&value).unwrap()
}

fn sample<T: PartialEq>(run: impl FnOnce() -> T, expected: &T) -> f64 {
    let start = Instant::now();
    let result = black_box(run());
    let elapsed = start.elapsed();
    assert!(&result == expected);
    elapsed.as_secs_f64() * 1e6
}

fn stats(mut times: Vec<f64>) -> String {
    times.sort_by(f64::total_cmp);
    let p = |n: usize| times[(PAIRS * n).div_ceil(100) - 1];
    format!("{:.3}/{:.3}", p(50), p(95))
}

fn bench(size: usize, full: bool, expire: bool, label: &str) {
    let mut book = Lexicon::default();
    let entries = (0..size)
        .map(|i| Entry {
            word: format!("term{i:05}"),
            due: if i % 3 == 0 { 1 } else { u64::MAX },
            ..Entry::default()
        })
        .collect();
    assert_eq!(book.import_entries(entries, false), (size, 0));
    let words = book.old_words();
    let due = book.old_due_count();
    let first = book.focus_snapshot(None);
    assert_eq!(first.words.as_ref(), Some(&words));
    assert_eq!(first.due, due);
    assert_eq!(due, size.div_ceil(3));
    let revision = (!full).then_some(first.revision);
    let expected = book.focus_snapshot(revision);
    assert_eq!(expected.words.as_ref(), full.then_some(&words));
    assert_eq!(expected.due, due);
    let a = (encode(words), encode(due));
    let b = encode(expected);
    let mut old = Vec::with_capacity(PAIRS);
    let mut new = Vec::with_capacity(PAIRS);
    for i in 0..WARM + PAIRS {
        for before in [i % 2 == 0, i % 2 != 0] {
            let time = if before {
                sample(
                    || (encode(book.old_words()), encode(book.old_due_count())),
                    &a,
                )
            } else {
                if expire {
                    book.expire_count();
                }
                sample(|| encode(book.focus_snapshot(black_box(revision))), &b)
            };
            if i >= WARM {
                if before {
                    old.push(time);
                } else {
                    new.push(time);
                }
            }
        }
    }
    println!(
        "{label} {size:4}  {} → {}  | {} → {} B",
        stats(old),
        stats(new),
        a.0.len() + a.1.len(),
        b.len()
    );
}

fn main() {
    println!("Rust + JSON · µs p50/p95 · {WARM} + {PAIRS}");
    for n in [0, 200, 5000] {
        bench(n, false, false, "Reuse / 复用 / 重用");
    }
    bench(5000, false, true, "Recount / 重算 / 重算");
    bench(5000, true, true, "Full / 全量 / 全量");
}
