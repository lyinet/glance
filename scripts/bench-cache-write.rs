// Staged by bench-cache.sh --round12. Every timed batch starts with a full cache.
#[allow(dead_code)]
mod baseline;
#[allow(dead_code)]
mod current;

use std::fmt::Write;
use std::time::Instant;

const CAP: usize = 512;
const OPS: usize = CAP * 2;
const ROUNDS: usize = 12;
const WARMUP: usize = 2;
const SAMPLES: usize = 21;

#[derive(Clone, Copy)]
enum Action {
    Evict,
    Update,
    Resize,
}

struct Trace {
    action: Action,
    padding: String,
    spare: [usize; 2],
}

impl Trace {
    fn entry(&self, id: usize) -> (u64, String, String) {
        let key = match self.action {
            Action::Update => id % CAP,
            _ => id,
        };
        // Alternating 127 and 128 bytes forces a size change on every reuse.
        let skip = usize::from(matches!(self.action, Action::Resize) && id % OPS < CAP);
        let suffix = &self.padding[skip..];
        let text = |n: usize, extra| {
            let mut s = String::with_capacity(8 + suffix.len() + extra);
            write!(s, "{n:08}").unwrap();
            s.push_str(suffix);
            s
        };
        (
            key as u64,
            text(key, self.spare[0]),
            text(id + OPS, self.spare[1]),
        )
    }

    fn batch(&self, first: usize, mut put: impl FnMut(u64, String, String)) -> f64 {
        let mut entries: Vec<_> = (first..first + OPS).map(|i| self.entry(i)).collect();
        let start = Instant::now();
        for (tag, source, value) in entries.drain(..) {
            put(tag, source, value);
        }
        start.elapsed().as_nanos() as f64 / OPS as f64
    }

    fn verify(&self, end: usize, mut get: impl FnMut(u64, &str) -> Option<String>) {
        for i in end - OPS..end {
            let (tag, source, value) = self.entry(i);
            if i >= end - CAP {
                assert_eq!(get(tag, &source), Some(value));
            } else if !matches!(self.action, Action::Update) {
                assert_eq!(get(tag, &source), None);
            }
        }
    }
}

fn compare(name: &str, action: Action, len: usize, spare: [usize; 2]) {
    let trace = Trace {
        action,
        padding: "x".repeat(len - 8),
        spare,
    };
    let mut rounds = Vec::with_capacity(ROUNDS);
    for round in 0..ROUNDS {
        let mut a = baseline::Cache::new(CAP);
        let mut b = current::Cache::new(CAP);
        let mut left = Vec::with_capacity(SAMPLES);
        let mut right = Vec::with_capacity(SAMPLES);
        for batch in 0..WARMUP + SAMPLES {
            let first = batch * OPS;
            let mut run_a = || trace.batch(first, |t, s, v| a.put(t, s, v));
            let mut run_b = || trace.batch(first, |t, s, v| b.put(t, s, v));
            let (x, y) = if (round + batch) % 2 == 0 {
                (run_a(), run_b())
            } else {
                let y = run_b();
                (run_a(), y)
            };
            assert_eq!((a.len(), b.len()), (CAP, CAP));
            if batch >= WARMUP {
                left.push(x);
                right.push(y);
            }
        }
        let end = (WARMUP + SAMPLES) * OPS;
        trace.verify(end, |t, s| a.get(t, s));
        trace.verify(end, |t, s| b.get(t, s));
        left.sort_unstable_by(f64::total_cmp);
        right.sort_unstable_by(f64::total_cmp);
        let p95 = (SAMPLES * 95).div_ceil(100) - 1;
        rounds.push([left[SAMPLES / 2], left[p95], right[SAMPLES / 2], right[p95]]);
    }
    let [a, b, c, d] = [0, 1, 2, 3].map(|col| {
        rounds.sort_unstable_by(|x, y| x[col].total_cmp(&y[col]));
        (rounds[ROUNDS / 2 - 1][col] + rounds[ROUNDS / 2][col]) / 2.0
    });
    println!("{name:<16} {a:8.2} {b:8.2}  {c:8.2} {d:8.2}");
}

fn main() {
    use Action::*;
    println!("# put / 写入 / 寫入 · {ROUNDS} × {SAMPLES} × {OPS} · ns/op");
    println!("# evict / 淘汰 / 淘汰 · update / 更新 / 更新 · resize / 变长 / 變長");
    println!("# exact / 无预留 / 無預留 · spare / 各预留 / 各預留 256 B · value / 仅译文 / 僅譯文");
    println!("# tight / 各预留 / 各預留 8 B · min / 各预留 / 各預留 16 B");
    println!("                    A p50    A p95     B p50    B p95");
    compare("evict-exact", Evict, 128, [0, 0]);
    compare("evict-spare", Evict, 128, [256, 256]);
    compare("evict-tight", Evict, 128, [8, 8]);
    compare("evict-min", Evict, 128, [16, 16]);
    compare("evict-value", Evict, 128, [0, 256]);
    compare("update-exact", Update, 128, [0, 0]);
    compare("update-spare", Update, 128, [256, 256]);
    compare("resize-spare", Resize, 128, [256, 256]);
    compare("evict-spare-32", Evict, 32, [256, 256]);
    compare("evict-spare-256", Evict, 256, [256, 256]);
    compare("evict-spare-4KiB", Evict, 4096, [256, 256]);
}
