//! Compare both versions on the same map, including identical encounter order for ties.
use std::collections::{BinaryHeap, HashMap};
use std::hint::black_box;
use std::time::Instant;

struct Lexicon {
    entries: HashMap<String, Entry>,
}

include!("queries.rs");

const SAMPLES: usize = 101;
const WARMUP: usize = 5;
const LIMIT: usize = 30;

fn book(size: usize) -> Lexicon {
    let mut entries = HashMap::with_capacity(size);
    for i in 0..size {
        let word = format!("word-{i:05}");
        let entry = Entry {
            word: word.clone(),
            gloss: format!("Meaning {i}"),
            definition: "A short dictionary entry with examples. ".repeat(4),
            encounters: (i % 31 + 1) as u32,
            last_seen: (i * 137 % size / 3) as u64,
            due: if i % 10 == 0 {
                u64::MAX
            } else {
                (i * 71 % 601) as u64
            },
            archived: i % 13 == 0,
            stage: (i % 9) as u8,
            tags: vec![format!("tag-{}", i % 11)],
            note: "A reminder".into(),
            sightings: vec![Sighting {
                sentence: format!("A sentence containing {word}."),
                app: "Reader".into(),
                ts: 1,
            }],
            ..Entry::default()
        };
        entries.insert(word, entry);
    }
    Lexicon { entries }
}

type Query = fn(&Lexicon) -> Vec<Entry>;

fn compare(name: &str, book: &Lexicon, queries: [Query; 2]) {
    let expected = queries[0](book);
    let mut times = [Vec::with_capacity(SAMPLES), Vec::with_capacity(SAMPLES)];
    for i in 0..(WARMUP + SAMPLES) {
        for j in [i % 2, 1 - i % 2] {
            let start = Instant::now();
            let result = black_box(queries[j](black_box(book)));
            let us = start.elapsed().as_secs_f64() * 1e6;
            // Check full fields and order outside the timer. Never dump the payload.
            assert!(result == expected, "{name}: result mismatch");
            if i >= WARMUP {
                times[j].push(us);
            }
        }
    }
    let [[a, b], [c, d]] = times.map(|mut v| {
        v.sort_unstable_by(f64::total_cmp);
        [50, 95].map(|p| v[(SAMPLES * p).div_ceil(100) - 1])
    });
    println!(
        "{:>5} {name:>10} n={:<5} | {a:.2}/{b:.2} -> {c:.2}/{d:.2} | p95 {:.2}x",
        book.entries.len(),
        expected.len(),
        b / d
    );
}

fn main() {
    println!(
        "Rust {} -> worktree | {SAMPLES} pairs | p50/p95 µs",
        std::env::args().nth(1).unwrap()
    );
    for size in [1_000, 5_000, 20_000] {
        let mut book = book(size);
        compare("list", &book, [Lexicon::before_list, Lexicon::list]);
        let due: [Query; 2] = [|l| l.before_due(LIMIT), |l| l.due(LIMIT)];
        compare("due(30)", &book, due);
        for (i, e) in book.entries.values_mut().enumerate() {
            e.due = if i < 10 { 1 } else { u64::MAX };
            e.archived = false;
            e.stage = 0;
        }
        compare("due(10/30)", &book, due);
    }
}
