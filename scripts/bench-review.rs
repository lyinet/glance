//! Time actual Rust queries, JSON responses and atomic rating saves, without Tauri.
#![allow(dead_code)]
mod baseline;
mod history;
mod lexicon;
mod storage;
mod textproc;
mod logging {
    pub fn record_corrupt_backup(_: &std::path::Path) {}
}

use serde_json::{json, Value};
use std::hint::black_box;
use std::path::{Path, PathBuf};
use std::time::Instant;

struct Books {
    a: baseline::Lexicon,
    b: lexicon::Lexicon,
    paths: [PathBuf; 2],
}

fn books(dir: &Path, size: usize, due: usize) -> Books {
    // A permutation with unique due times removes any dependency on HashMap tie order.
    let entries = (0..size)
        .map(|i| {
            let rank = i * 137 % size;
            let word = format!("term{i:05}");
            json!({
                "word": word, "added": 1, "gloss": format!("meaning {i}"),
                "definition": format!("{word}\n{}", "An example definition. ".repeat(5)),
                "encounters": i % 30 + 1, "ease": 2.5, "reviews": i % 5,
                "interval_days": i % 11 + 1, "due": if rank < due {rank as u64} else {u64::MAX},
                "sightings": [{"sentence": format!("Some {word} here."), "app":"Reader", "ts":3}],
                "note": "A short note.", "tags": ["study", "reader"]
            })
        })
        .collect::<Vec<_>>();
    let data = serde_json::to_vec(&json!({"schema_version":1, "entries":entries})).unwrap();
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
    let [[a, b], [c, d]] = times.map(|mut t| {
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
    let Books { a, b, .. } = books(dir, size, due);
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

fn rating(dir: &Path) {
    let Books {
        mut a,
        mut b,
        paths,
    } = books(dir, 1000, 900);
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

fn main() {
    let dir = PathBuf::from(std::env::args_os().nth(1).unwrap());
    println!("open 5+51 pairs · grade 3+21 pairs · alternating order");
    for size in [1000, 20000] {
        opening(&dir, size, size * 9 / 10);
        opening(&dir, size, 10);
    }
    rating(&dir);
}
