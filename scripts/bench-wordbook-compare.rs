//! Paired preview + confirmation. Check results and reload files outside the timer.
use super::{black_box, Instant, Lexicon, SAMPLES, WARM, WORDS};
use crate::lexicon::{prior, wordbook};
use std::path::Path;

type Times = [f64; 3];
const LARGE: usize = 10_000;
const QUOTED: &str = "She said, \"看这里\".\r\n\"a\",\"b\",\"c\",\"d\". ";
const TAGS: [&str; 4] = ["reading", "旅行", "everyday", "日本語"];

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

struct Expected {
    word: String,
    gloss: String,
    // Sentence and definition for six-column CSV and native JSON.
    details: Option<(String, String)>,
}

fn sample(
    input: &str,
    baseline: bool,
    local: &str,
    overlap: usize,
    expected: &[Expected],
    tagged: bool,
    path: Option<&Path>,
) -> Times {
    let mut book = path
        .map(|p| Lexicon::load_at(p.to_owned()))
        .unwrap_or_default();
    let existing = if local.is_empty() {
        0
    } else {
        // Seed both sides with the same implementation, outside the timer.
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
    for Expected {
        word,
        gloss,
        details,
    } in expected
    {
        let entry = &entries[word];
        assert_eq!(&entry.word, word);
        assert_eq!(&entry.gloss, gloss);
        if let Some((sentence, definition)) = details {
            assert_eq!(entry.encounters, 4);
            assert_eq!(entry.sightings.len(), 1);
            assert_eq!(entry.sightings[0].app, "Demo");
            assert_eq!(&entry.sightings[0].sentence, sentence);
            assert_eq!(&entry.definition, definition);
        } else {
            assert_eq!(entry.encounters, 1);
            assert!(entry.sightings.is_empty());
            assert_eq!(&entry.definition, gloss);
        }
        if tagged && gloss != "local" {
            assert_eq!(entry.tags, TAGS);
        } else {
            assert!(entry.tags.is_empty());
        }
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
    const HEADER: &str = "word,meaning\n";
    let two_columns = |key: fn(usize) -> String| {
        let mut input = String::from(HEADER);
        for n in 0..WORDS {
            input.push_str(&format!("{},词{n}\n", key(n)));
        }
        input
    };
    let mut plain = String::from("word,meaning,encounters,context,app,definition\r\n");
    let mut quotes = plain.clone();
    let mut long = plain.clone();
    let paragraph = "Long definition, 例句. ".repeat(64);
    let escaped = QUOTED.repeat(4).replace('"', "\"\"");
    for n in 0..WORDS {
        plain.push_str(&format!(
            "word {n},词{n},4,Example {n},Demo,Definition {n}\r\n"
        ));
        long.push_str(&format!(
            "word {n},词{n},4,Example {n},Demo,\"{paragraph}{n}\"\r\n"
        ));
        quotes.push_str(&format!(
            "word {n},'=词{n},4,Example {n},Demo,\"{escaped}{n}\"\r\n"
        ));
    }
    let simple = two_columns(|n| format!("Word {n}"));
    let crlf = simple.replace('\n', "\r\n");
    let mut quoted = String::from(HEADER);
    for n in 0..WORDS {
        quoted.push_str(&format!("Word {n},\"词{n}\"\n"));
    }
    let unicode = two_columns(|n| format!("日本語 {n}"));
    let mixed_case = two_columns(|n| format!("日本語 ABC{n}"));
    let spaces = two_columns(|n| format!("  日本語\u{3000}  ABC{n}\u{a0}"));
    let cased = two_columns(|n| format!("漢字 ΟΣ İ{n}"));
    let mixed = two_columns(|n| {
        if n % 2 == 0 {
            format!("group{n} fresh")
        } else {
            format!("term{n}")
        }
    });
    // Long and short phrases fall on either side of the existing bucket.
    let alternating = two_columns(|n| match n % 4 {
        0 => format!("word much longer {n}"),
        2 => format!("word {n}"),
        _ => format!("term{n}"),
    });
    // Equal-length phrases also land inside the existing sorted range.
    let interleaved = two_columns(|n| match n % 3 {
        0 => format!("word much longer {n}"),
        1 => format!("word local{n}x"),
        _ => format!("word {n}"),
    });
    // Fixed-width even keys in the local bucket leave room for odd keys
    // without changing the length-first sort order or creating duplicates.
    let stride = two_columns(|n| format!("word local{:05}", 20 * n + 1));
    let dense_tail = two_columns(|n| format!("word local{:05}", 2 * (LARGE - WORDS + n) + 1));
    let descending = two_columns(|n| format!("word local{:05}", 2 * (LARGE - n) - 1));
    let sparse = two_columns(|n| match n {
        0..=2 => format!("word local{:05}", 9_000 * n + 1),
        _ => format!("term{n}"),
    });
    let existing = WORDS * 9 / 10;
    // Keep the same words, schedules and sightings as the native export.
    let mut package: serde_json::Value = serde_json::from_str(json).unwrap();
    let entries = package["entries"].as_array_mut().unwrap();
    for entry in entries {
        entry["tags"] = serde_json::json!(TAGS);
    }
    let tagged = package.to_string();
    package["entries"].as_array_mut().unwrap().reverse();
    let reverse = package.to_string();
    let mut local = String::from(HEADER);
    for n in 0..existing {
        local.push_str(&format!("word {n},local\n"));
    }
    let mut large = String::from(HEADER);
    let mut dense = large.clone();
    let mut even = large.clone();
    for n in 0..LARGE {
        large.push_str(&format!("group{} item{n},local\n", n % WORDS));
        dense.push_str(&format!("word local{n},local\n"));
        even.push_str(&format!("word local{:05},local\n", 2 * n));
    }
    // With 21 timed pairs, alternate which side goes first on successive rounds.
    let round = std::env::args()
        .nth(2)
        .map_or(1, |v| v.parse::<usize>().unwrap());
    let focus = std::env::args().nth(3);
    println!("p50 / p95 · baseline → current · p50 ratio / 中位数比值 / 中位數比值");
    for (label, input, seed, overlap, has_tags, path) in [
        ("JSON", json, "", 0, false, None),
        ("CSV-6", csv, "", 0, false, None),
        ("CSV-6 plain", &plain, "", 0, false, None),
        ("CSV-6 quotes", &quotes, "", 0, false, None),
        ("CSV-6 long", &long, "", 0, false, None),
        ("CSV-2", &simple, "", 0, false, None),
        ("CSV-2 CRLF", &crlf, "", 0, false, None),
        ("CSV-2 quoted", &quoted, "", 0, false, None),
        ("CSV-2 Unicode", &unicode, "", 0, false, None),
        ("CSV-2 mixed", &mixed_case, "", 0, false, None),
        ("CSV-2 spaces", &spaces, "", 0, false, None),
        ("CSV-2 case", &cased, "", 0, false, None),
        (
            "JSON-90% local",
            json,
            local.as_str(),
            existing,
            false,
            None,
        ),
        ("JSON tags", &tagged, "", 0, true, None),
        ("JSON tags-90%", &tagged, &local, existing, true, None),
        ("JSON reverse", &reverse, "", 0, true, None),
        ("CSV-2 + 10k", &mixed, &large, 0, false, None),
        ("CSV-2 1×10k", &simple, &dense, 0, false, None),
        ("CSV-2 alternate", &alternating, &dense, 0, false, None),
        ("CSV-2 overlap", &interleaved, &dense, 0, false, None),
        ("CSV-2 stride", &stride, &even, 0, false, None),
        ("CSV-2 dense", &dense_tail, &even, 0, false, None),
        ("CSV-2 desc", &descending, &even, 0, false, None),
        ("CSV-2 sparse", &sparse, &even, 0, false, None),
        ("JSON + disk", json, "", 0, false, Some(disk)),
    ] {
        let merge = matches!(label, "CSV-2 stride" | "CSV-2 dense" | "CSV-2 sparse");
        let selected = match focus.as_deref() {
            Some("--eleven") => merge,
            Some("--twelve") => merge || matches!(label, "CSV-2" | "CSV-2 CRLF" | "CSV-2 quoted"),
            _ => true,
        };
        if !selected {
            continue;
        }
        let pairs = input
            .strip_prefix(HEADER)
            .or_else(|| input.strip_prefix("word,meaning\r\n"));
        let expected: Vec<_> = if let Some(rows) = pairs {
            // Only the quoted variant wraps its gloss in one pair of quotes.
            rows.lines()
                .enumerate()
                .map(|(n, row)| {
                    let (key, gloss) = row.split_once(',').unwrap();
                    let gloss = if label == "CSV-2 quoted" {
                        gloss.strip_prefix('"').unwrap().strip_suffix('"').unwrap()
                    } else {
                        gloss
                    };
                    assert_eq!(gloss, format!("词{n}"));
                    Expected {
                        word: crate::lexicon::key(key),
                        gloss: gloss.to_owned(),
                        details: None,
                    }
                })
                .collect()
        } else {
            (0..WORDS)
                .map(|n| {
                    let word = format!("word {n}");
                    if n < overlap {
                        return Expected {
                            word,
                            gloss: "local".to_owned(),
                            details: None,
                        };
                    }
                    let (gloss, definition) = match label {
                        "CSV-6 plain" => (format!("词{n}"), format!("Definition {n}")),
                        "CSV-6 quotes" => (format!("=词{n}"), format!("{}{n}", QUOTED.repeat(4))),
                        "CSV-6 long" => (format!("词{n}"), format!("{paragraph}{n}")),
                        _ => (format!("词, \"{n}\""), format!("Definition\n{n}")),
                    };
                    Expected {
                        word,
                        gloss,
                        details: Some((format!("Example {n}"), definition)),
                    }
                })
                .collect()
        };
        assert_eq!(expected.len(), WORDS);
        let mut baseline = Vec::with_capacity(SAMPLES);
        let mut current = Vec::with_capacity(SAMPLES);
        for i in 0..WARM + SAMPLES {
            let measure = |old| sample(input, old, seed, overlap, &expected, has_tags, path);
            let (old, new) = if i % 2 != round % 2 {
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
                "{label:<15} {name:<8} {a:.6} / {b:.6} → {c:.6} / {d:.6}   {:.2}×",
                a / c
            );
        }
    }
}
