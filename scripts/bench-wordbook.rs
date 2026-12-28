//! Real codecs, indexes and atomic writes on synthetic words, without application state.
#![allow(dead_code)]
#[cfg(feature = "compare")]
#[path = "compare.rs"]
mod compare;
mod history;
mod lexicon;
mod storage;
mod textproc;
mod logging {
    pub fn record_corrupt_backup(_: &std::path::Path) {}
}

use lexicon::{wordbook::Batch, Lexicon};
use std::hint::black_box;
use std::time::Instant;

const WORDS: usize = 1000;
const WARM: usize = 3;
const SAMPLES: usize = 21;

fn measure<T>(label: &str, mut run: impl FnMut() -> T, check: impl Fn(T)) {
    let mut times = Vec::with_capacity(SAMPLES);
    for i in 0..WARM + SAMPLES {
        let start = Instant::now();
        let result = black_box(run());
        let elapsed = start.elapsed();
        check(result);
        if i >= WARM {
            times.push(elapsed.as_secs_f64() * 1000.0);
        }
    }
    times.sort_by(f64::total_cmp);
    println!(
        "{label:<29} p50 {:7.3}   p95 {:7.3}",
        times[SAMPLES / 2],
        times[SAMPLES * 95 / 100]
    );
}

fn main() {
    let dir = std::path::PathBuf::from(std::env::args_os().nth(1).unwrap());
    let mut rows = String::from("word,meaning,encounters,context,app,definition\r\n");
    for n in 0..WORDS {
        rows.push_str(&format!(
            "word {n},\"词, \"\"{n}\"\"\",4,Example {n},Demo,\"Definition\n{n}\"\r\n"
        ));
    }
    let mut source = Lexicon::default();
    assert_eq!(
        Batch::decode(&rows)
            .unwrap()
            .apply(&mut source)
            .unwrap()
            .added,
        WORDS
    );
    let csv_path = source.export_csv(&dir.join("words.csv")).unwrap();
    let csv = std::fs::read_to_string(csv_path).unwrap();
    let json = String::from_utf8(source.wordbook_json().unwrap()).unwrap();
    println!(
        "{WORDS} words · JSON {} B · CSV {} B · {WARM} warm-up + {SAMPLES} timed · ms/batch",
        json.len(),
        csv.len()
    );
    #[cfg(feature = "compare")]
    compare::run(&json, &csv, &dir.join("words.json"));
    #[cfg(not(feature = "compare"))]
    standalone(dir.join("words.json"), source, json, csv);
}

fn standalone(path: std::path::PathBuf, mut source: Lexicon, json: String, csv: String) {
    let empty = Lexicon::default();
    measure(
        "JSON encode",
        || source.wordbook_json().unwrap(),
        |bytes| assert_eq!(bytes, json.as_bytes()),
    );
    for (label, input) in [
        ("JSON decode + preview", &json),
        ("CSV decode + preview", &csv),
    ] {
        measure(
            label,
            || Batch::decode(black_box(input)).unwrap().preview(&empty),
            |r| assert_eq!((r.added, r.skipped), (WORDS, 0)),
        );
    }
    measure(
        "JSON repeat import",
        || {
            Batch::decode(black_box(&json))
                .unwrap()
                .apply(&mut source)
                .unwrap()
        },
        |r| assert_eq!((r.added, r.skipped), (0, WORDS)),
    );
    measure(
        "JSON import + atomic save",
        || {
            let mut dst = Lexicon::load_at(path.clone());
            let report = Batch::decode(black_box(&json))
                .unwrap()
                .apply(&mut dst)
                .unwrap();
            (dst, report)
        },
        |(dst, r)| {
            assert_eq!((r.added, r.skipped), (WORDS, 0));
            assert_eq!(dst.wordbook_json().unwrap(), json.as_bytes());
            assert_eq!(
                Lexicon::load_at(path.clone()).wordbook_json().unwrap(),
                json.as_bytes()
            );
            std::fs::remove_file(&path).unwrap();
        },
    );
}
