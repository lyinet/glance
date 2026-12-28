//! Paired preview + confirmation. Check results and reload files outside the timer.
use super::{black_box, Instant, Lexicon, SAMPLES, WARM, WORDS};
use crate::lexicon::{prior, wordbook};
use std::path::Path;

type Times = [f64; 3];
const LARGE: usize = 10_000;

// Both versions retain the decoded batch. Keep the timed protocol identical.
macro_rules! measure_import {
    ($module:ident, $input:expr, $book:ident) => {{
        let mut pending = $module::Pending::default();
        let start = Instant::now();
        let id = pending.begin();
        let batch = $module::Batch::decode(black_box($input)).unwrap();
        let report = batch.preview(&$book);
        let p = pending.finish(id, batch, report).unwrap();
        let middle = Instant::now();
        let batch = pending.take(black_box(p.id.unwrap())).unwrap();
        let r = batch.apply(&mut $book).unwrap();
        let end = Instant::now();
        (
            [middle - start, end - middle, end - start],
            (p.report.added, p.report.skipped),
            (r.added, r.skipped),
        )
    }};
}

fn sample(
    input: &str,
    baseline: bool,
    local: &str,
    overlap: usize,
    expected: &[(String, String)],
    path: Option<&Path>,
) -> Times {
    let mut book = path
        .map(|p| Lexicon::load_at(p.to_owned()))
        .unwrap_or_default();
    let existing = if local.is_empty() {
        0
    } else {
        // Seed both sides with round three, outside the timed interval.
        let report = prior::Batch::decode(local)
            .unwrap()
            .apply(&mut book)
            .unwrap();
        assert_eq!(report.added, if overlap > 0 { overlap } else { LARGE });
        report.added
    };
    let (times, preview, saved) = if baseline {
        measure_import!(prior, input, book)
    } else {
        measure_import!(wordbook, input, book)
    };
    assert_eq!(preview, (WORDS - overlap, overlap));
    assert_eq!(saved, preview);
    let entries = book.check_import_index();
    assert_eq!(entries.len(), existing + WORDS - overlap);
    assert_eq!(
        entries.values().filter(|e| e.gloss == "local").count(),
        existing
    );
    for (key, gloss) in expected {
        let entry = &entries[key];
        assert_eq!(&entry.word, key);
        assert_eq!(&entry.gloss, gloss);
    }
    if let Some(path) = path {
        let reload = Lexicon::load_at(path.to_owned());
        assert_eq!(reload.wordbook_json().unwrap(), input.as_bytes());
        std::fs::remove_file(path).unwrap();
    }
    times.map(|d| d.as_secs_f64() * 1000.0)
}

fn percentiles(samples: &[Times], phase: usize) -> (f64, f64) {
    let mut times: Vec<_> = samples.iter().map(|t| t[phase]).collect();
    times.sort_by(f64::total_cmp);
    (times[SAMPLES / 2], times[SAMPLES * 95 / 100])
}

pub fn run(json: &str, csv: &str, disk: &Path) {
    let mut simple = String::from("word,meaning\n");
    let mut unicode = simple.clone();
    let mut local = simple.clone();
    let mut mixed = simple.clone();
    let existing = WORDS * 9 / 10;
    for n in 0..WORDS {
        simple.push_str(&format!("Word {n},词{n}\n"));
        unicode.push_str(&format!("日本語 {n},词{n}\n"));
        // Half single words, half new phrases under existing first words.
        if n % 2 == 0 {
            mixed.push_str(&format!("group{n} fresh,词{n}\n"));
        } else {
            mixed.push_str(&format!("term{n},词{n}\n"));
        }
        if n < existing {
            local.push_str(&format!("word {n},local\n"));
        }
    }
    let mut large = String::from("word,meaning\n");
    let mut dense = large.clone();
    for n in 0..LARGE {
        large.push_str(&format!("group{} item{n},local\n", n % WORDS));
        dense.push_str(&format!("word local{n},local\n"));
    }
    println!("p50 / p95 · baseline → current · p50 ratio / 中位数比值 / 中位數比值");
    for (label, input, seed, overlap, prefix, path) in [
        ("JSON", json, "", 0, "word ", None),
        ("CSV-6", csv, "", 0, "word ", None),
        ("CSV-2", &simple, "", 0, "word ", None),
        ("CSV-2 Unicode", &unicode, "", 0, "日本語 ", None),
        (
            "JSON-90% local",
            json,
            local.as_str(),
            existing,
            "word ",
            None,
        ),
        ("CSV-2 + 10k", &mixed, &large, 0, "term", None),
        ("CSV-2 1×10k", &simple, &dense, 0, "word ", None),
        ("JSON + disk", json, "", 0, "word ", Some(disk)),
    ] {
        let simple_csv = input.starts_with("word,meaning\n");
        let expected: Vec<_> = (0..WORDS)
            .map(|n| {
                let key = if prefix == "term" && n % 2 == 0 {
                    format!("group{n} fresh")
                } else {
                    format!("{prefix}{n}")
                };
                let gloss = if n < overlap {
                    "local".to_owned()
                } else if simple_csv {
                    format!("词{n}")
                } else {
                    format!("词, \"{n}\"")
                };
                (key, gloss)
            })
            .collect();
        let mut baseline = Vec::with_capacity(SAMPLES);
        let mut current = Vec::with_capacity(SAMPLES);
        for i in 0..WARM + SAMPLES {
            let measure = |old| sample(input, old, seed, overlap, &expected, path);
            let (old, new) = if i % 2 == 0 {
                (measure(true), measure(false))
            } else {
                let new = measure(false);
                (measure(true), new)
            };
            if i >= WARM {
                baseline.push(old);
                current.push(new);
            }
        }
        for (phase, name) in ["preview", "confirm", "total"].iter().enumerate() {
            let (a, b) = percentiles(&baseline, phase);
            let (c, d) = percentiles(&current, phase);
            println!(
                "{label:<15} {name:<8} {a:.3} / {b:.3} → {c:.3} / {d:.3}   {:.2}×",
                a / c
            );
        }
    }
}
