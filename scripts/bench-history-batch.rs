//! Real history writes on synthetic rows only. Startup and verification are untimed.
#![allow(dead_code)]
mod baseline;
mod cache;
mod history;
mod storage;
mod logging {
    pub fn record_corrupt_backup(_: &std::path::Path) {}
}

use history::{Action, History, Selection};
use std::path::Path;
use std::time::Instant;

const WARM: usize = 2;
const SAMPLES: usize = 21;
const ROWS: u64 = 200;
const BATCH: u64 = 8;

fn sample(path: &Path, initial: &[u8], action: Action, batch: bool) -> (f64, Vec<u8>) {
    std::fs::write(path, initial).unwrap();
    let elapsed = if batch {
        let mut h = History::load_at(path.into(), ROWS as usize);
        let selected = Selection {
            revision: 0,
            ids: (1..=BATCH).map(|id| id.to_string()).collect(),
        };
        let start = Instant::now();
        let report = h.batch(&selected, action).unwrap();
        let elapsed = start.elapsed();
        assert_eq!(report.changed, BATCH as usize);
        elapsed
    } else {
        let mut h = baseline::History::load_at(path.into(), ROWS as usize);
        let start = Instant::now();
        for id in 1..=BATCH {
            match action {
                Action::Delete => assert!(h.delete(id)),
                Action::Pin => assert_eq!(h.toggle_pin(id), Some(true)),
                Action::Unpin => assert_eq!(h.toggle_pin(id), Some(false)),
            }
        }
        start.elapsed()
    };
    let list = History::load_at(path.into(), ROWS as usize).list();
    let deleted = if action == Action::Delete { BATCH } else { 0 };
    assert_eq!(list.len(), (ROWS - deleted) as usize);
    for (index, row) in list.iter().enumerate() {
        assert_eq!(row.id, index as u64 + 1 + deleted);
        assert_eq!(row.pinned, action == Action::Pin && row.id <= BATCH);
    }
    (elapsed.as_secs_f64() * 1000.0, std::fs::read(path).unwrap())
}

fn main() {
    let dir = std::env::args().nth(1).unwrap();
    let path = Path::new(&dir).join("fixture.json");
    println!("{ROWS} rows / {BATCH} selected | {WARM} warmups + {SAMPLES} pairs | p50/p95 ms");
    for (label, action) in [
        ("pin", Action::Pin),
        ("unpin", Action::Unpin),
        ("delete", Action::Delete),
    ] {
        let rows: Vec<_> = (1..=ROWS)
            .map(|id| history::Record {
                id,
                source: format!("sample {id}"),
                result: format!("合成译文 {id}"),
                ts: ROWS - id,
                app: "Example".into(),
                mode: "dict".into(),
                cache_tag: Some(42),
                pinned: action == Action::Unpin && id <= BATCH,
            })
            .collect();
        let initial =
            serde_json::to_vec(&serde_json::json!({"schema_version": 1, "items": rows})).unwrap();
        let mut times = [Vec::new(), Vec::new()];
        for i in 0..WARM + SAMPLES {
            let first = i % 2 == 0;
            let (a, left) = sample(&path, &initial, action, first);
            let (b, right) = sample(&path, &initial, action, !first);
            assert!(left == right, "serial and batch files differ");
            if i >= WARM {
                times[first as usize].push(a);
                times[!first as usize].push(b);
            }
        }
        let [old, new] = times.map(|mut v| {
            v.sort_by(f64::total_cmp);
            (v[SAMPLES / 2], v[SAMPLES * 95 / 100])
        });
        println!(
            "{label:6}  serial {:.3}/{:.3}  batch {:.3}/{:.3}  p50 {:.2}x",
            old.0,
            old.1,
            new.0,
            new.1,
            old.0 / new.0
        );
    }
}
