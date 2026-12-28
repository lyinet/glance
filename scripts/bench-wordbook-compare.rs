//! Paired preview + confirmation. Check results and reload files outside the timer.
use super::{black_box, Batch, Instant, Lexicon, SAMPLES, WARM, WORDS};
use crate::lexicon::{prior, wordbook::Pending};
use std::path::Path;

type Times = [f64; 3];

fn sample(input: &str, prior: bool, local: &str, existing: usize, path: Option<&Path>) -> Times {
    let mut book = path
        .map(|p| Lexicon::load_at(p.to_owned()))
        .unwrap_or_default();
    if existing > 0 {
        let local = Batch::decode(local).unwrap().apply(&mut book).unwrap();
        assert_eq!(local.added, existing);
    }
    let mut pending = Pending::default();
    let start = Instant::now();
    let (middle, end, preview, saved) = if prior {
        let p = prior::Batch::decode(black_box(input))
            .unwrap()
            .preview(&book);
        let middle = Instant::now();
        let r = prior::Batch::decode(black_box(input))
            .unwrap()
            .apply(&mut book)
            .unwrap();
        (
            middle,
            Instant::now(),
            (p.added, p.skipped),
            (r.added, r.skipped),
        )
    } else {
        let id = pending.begin();
        let batch = Batch::decode(black_box(input)).unwrap();
        let report = batch.preview(&book);
        let p = pending.finish(id, batch, report).unwrap();
        let middle = Instant::now();
        let batch = pending.take(black_box(p.id.unwrap())).unwrap();
        let r = batch.apply(&mut book).unwrap();
        (
            middle,
            Instant::now(),
            (p.report.added, p.report.skipped),
            (r.added, r.skipped),
        )
    };
    assert_eq!(preview, (WORDS - existing, existing));
    assert_eq!(saved, preview);
    let entries = book.list();
    assert_eq!(entries.len(), WORDS);
    assert_eq!(
        entries.iter().filter(|e| e.gloss == "local").count(),
        existing
    );
    let n = WORDS - 1;
    let key = format!("word {n}");
    let last = entries.iter().find(|e| e.word == key).unwrap();
    let expected = if input.starts_with("word,meaning\n") {
        format!("词{n}")
    } else {
        format!("词, \"{n}\"")
    };
    assert_eq!(last.gloss, expected);
    if let Some(path) = path {
        let reload = Lexicon::load_at(path.to_owned());
        assert_eq!(reload.wordbook_json().unwrap(), input.as_bytes());
        std::fs::remove_file(path).unwrap();
    }
    [middle - start, end - middle, end - start].map(|d| d.as_secs_f64() * 1000.0)
}

fn percentiles(samples: &[Times], phase: usize) -> (f64, f64) {
    let mut times: Vec<_> = samples.iter().map(|t| t[phase]).collect();
    times.sort_by(f64::total_cmp);
    (times[SAMPLES / 2], times[SAMPLES * 95 / 100])
}

pub fn run(json: &str, csv: &str, disk: &Path) {
    let mut simple = String::from("word,meaning\n");
    let mut local = simple.clone();
    let existing = WORDS * 9 / 10;
    for n in 0..WORDS {
        simple.push_str(&format!("Word {n},词{n}\n"));
        if n < existing {
            local.push_str(&format!("word {n},local\n"));
        }
    }
    println!("p50 / p95 · baseline → current · p50 ratio / 中位数比值 / 中位數比值");
    for (label, input, count, path) in [
        ("JSON", json, 0, None),
        ("CSV-6", csv, 0, None),
        ("CSV-2", &simple, 0, None),
        ("JSON-90% local", json, existing, None),
        ("JSON + disk", json, 0, Some(disk)),
    ] {
        let mut baseline = Vec::with_capacity(SAMPLES);
        let mut current = Vec::with_capacity(SAMPLES);
        for i in 0..WARM + SAMPLES {
            let measure = |old| sample(input, old, &local, count, path);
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
