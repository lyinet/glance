// Run via bench-cache.sh, which stages both implementations next to this file.
// Older revisions may export probes unused by this read-only comparison.
#[allow(dead_code)]
mod baseline;
mod current;

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::hint::black_box;
use std::time::Instant;

const CAP: usize = 512;
const OPS: usize = CAP * 2;
const WARMUP: usize = 4;
const SAMPLES: usize = 41;
const ROUNDS: usize = 3;

struct Key {
    tag: u64,
    source: String,
    #[cfg(not(tagged_baseline))]
    encoded: String,
}

impl Key {
    fn new(tag: u64, source: String) -> Self {
        Self {
            tag,
            #[cfg(not(tagged_baseline))]
            encoded: format!("{tag:016x}{source}"),
            source,
        }
    }
}

fn batch(keys: &[Key], trace: &[usize], mut get: impl FnMut(&Key) -> Option<String>) -> f64 {
    let start = Instant::now();
    for &index in trace {
        let result = black_box(get(black_box(&keys[index])));
        assert_eq!(result.is_some(), index < CAP, "unexpected cache result");
    }
    start.elapsed().as_nanos() as f64 / trace.len() as f64
}

fn percentiles(mut samples: Vec<f64>) -> (f64, f64) {
    samples.sort_unstable_by(f64::total_cmp);
    (
        samples[samples.len() / 2],
        samples[(samples.len() * 95).div_ceil(100) - 1],
    )
}

fn compare(name: &str, keys: &[Key], index: impl FnMut(usize) -> usize) {
    let trace: Vec<_> = (0..OPS).map(index).collect();
    let values: Vec<_> = (0..CAP).map(|i| format!("{i:0128}")).collect();
    let mut before = Vec::new();
    let mut after = Vec::new();
    for round in 0..ROUNDS {
        let mut old = baseline::Cache::new(CAP);
        let mut new = current::Cache::new(CAP);
        for (key, value) in keys.iter().zip(&values) {
            #[cfg(not(tagged_baseline))]
            old.put(key.encoded.clone(), value.clone());
            #[cfg(tagged_baseline)]
            old.put(key.tag, key.source.clone(), value.clone());
            new.put(key.tag, key.source.clone(), value.clone());
        }
        assert_eq!((old.len(), new.len()), (CAP, CAP));
        #[cfg(not(tagged_baseline))]
        let mut get_old = |k: &Key| old.get(&k.encoded);
        #[cfg(tagged_baseline)]
        let mut get_old = |k: &Key| old.get(k.tag, &k.source);
        let mut get_new = |k: &Key| new.get(k.tag, &k.source);
        for sample in 0..WARMUP + SAMPLES {
            let mut a = || batch(keys, &trace, &mut get_old);
            let mut b = || batch(keys, &trace, &mut get_new);
            let (x, y) = if (round + sample) % 2 == 0 {
                (a(), b())
            } else {
                let y = b();
                (a(), y)
            };
            if sample >= WARMUP {
                before.push(x);
                after.push(y);
            }
        }
        // Replay outside the timer. A hit with another entry's value is a failure.
        for &i in &trace {
            assert_eq!(get_old(&keys[i]).as_ref(), values.get(i), "A {name} {i}");
            assert_eq!(get_new(&keys[i]).as_ref(), values.get(i), "B {name} {i}");
        }
    }
    let (p50, p95) = percentiles(before);
    let (q50, q95) = percentiles(after);
    println!(
        "{name:12} {p50:8.1} {p95:8.1}  {q50:8.1} {q95:8.1}  {:6.2}x {:6.2}x",
        p50 / q50,
        p95 / q95
    );
}

fn main() {
    // A saved slot must never follow a collision to another entry.
    let mut recent = current::Cache::new(3);
    recent.put(7, "a".into(), "first".into());
    recent.put(7, "b".into(), "second".into());
    recent.put(11, "b".into(), "third".into());
    let (saved, value) = recent.get_with_slot(7, "b").unwrap();
    assert_eq!(value, "second");
    let (oldest, value) = recent.get_with_slot(11, "b").unwrap();
    assert_eq!(value, "third");
    assert_eq!(recent.get(7, "a").as_deref(), Some("first"));
    assert_eq!(recent.get_at(saved, "a"), None);
    assert_eq!(saved.tag(), 7);
    let restored = current::HitSlot::from_compact(saved.compact_index().unwrap(), saved.tag());
    assert!(restored == saved);
    assert_eq!(recent.get_at(saved, "b").as_deref(), Some("second"));
    // Reading a filter reference leaves the oldest entry eligible for reuse.
    assert_eq!(recent.source_at(oldest), Some("b"));
    recent.put(15, "c".into(), "fourth".into());
    assert_eq!(recent.source_at(oldest), None);
    assert_eq!(recent.get(11, "b"), None);
    assert_eq!(recent.get(7, "b").as_deref(), Some("second"));

    let keys: Vec<_> = (0..2 * CAP)
        .map(|i| {
            // Sequential tags would place exactly one entry in every bucket.
            let source = format!("{i:048}");
            let mut hasher = DefaultHasher::new();
            source.hash(&mut hasher);
            Key::new(hasher.finish(), source)
        })
        .collect();
    println!("{ROUNDS} x {SAMPLES} batches of {OPS} reads | ns/op per batch");
    println!("# bucket-hit / 同桶命中 / 同桶命中 · bucket-miss / 同桶未命中 / 同桶未命中");
    println!("               old p50  old p95   new p50  new p95      p50     p95");
    compare("repeat", &keys, |_| CAP - 1);
    compare("cycle", &keys, |i| i % CAP);
    compare("90% hot", &keys, |i| {
        if i % 10 == 0 {
            (i / 10) % (CAP - 1)
        } else {
            CAP - 1
        }
    });
    compare("alternate", &keys, |i| CAP - 1 - i % 2);
    let mut seed = 42_u32;
    compare("scatter", &keys, |_| {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 16) as usize % CAP
    });
    compare("miss", &keys, |i| CAP + i % CAP);

    // Each occupied bucket has two tags × two sources. Misses reuse the
    // sources and low tag bits but change the full tag.
    let collisions: Vec<_> = (0..2 * CAP)
        .map(|i| {
            let source = i % (CAP / 2);
            let bucket = source % (CAP / 4);
            let tag = bucket + (i / (CAP / 2)) * CAP;
            Key::new(tag as u64, format!("{source:048}"))
        })
        .collect();
    compare("bucket-hit", &collisions, |i| i % CAP);
    compare("bucket-miss", &collisions, |i| CAP + i % CAP);
}
