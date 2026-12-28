// Compare only the registration phase after parsing. The mock counts individual
// bindings removed even when the original implementation uses unregister_all.
#[path = "../src-tauri/src/hotkeys.rs"]
mod hotkeys;
use hotkeys::Binding;
use std::{hint::black_box, time::Instant};

const BATCH: usize = 128;
const PAIRS: usize = 101;
type Plan = Vec<Binding<usize>>;
fn parse(s: &str) -> Option<usize> {
    s.strip_prefix("Alt+")?.parse().ok()
}

#[derive(Clone)]
struct Trial {
    active: Plan,
    next: Plan,
    slots: [Option<u8>; 6],
    // [released, successfully registered, rejected]
    changes: [usize; 3],
    ok: bool,
}

#[inline(never)]
fn change(
    slots: &mut [Option<u8>; 6],
    changes: &mut [usize; 3],
    b: &Binding<usize>,
    bind: bool,
) -> bool {
    if bind && (b.key == 5 || slots[b.key].is_some()) {
        changes[2] += 1;
        return false;
    }
    if !bind {
        assert_eq!(slots[b.key], Some(b.slot));
    }
    slots[b.key] = bind.then_some(b.slot);
    changes[usize::from(bind)] += 1;
    true
}

// 5755105f17a3: snapshot, unregister all, register in order, restore on failure.
fn original(t: &mut Trial) -> bool {
    let next = std::mem::take(&mut t.next);
    let previous = t.active.clone();
    t.slots.fill(None);
    t.changes[0] += previous.len();
    let mut registered = Vec::new();
    for b in &next {
        if !change(&mut t.slots, &mut t.changes, b, true) {
            for entry in &registered {
                assert!(change(&mut t.slots, &mut t.changes, entry, false));
            }
            for entry in &previous {
                assert!(change(&mut t.slots, &mut t.changes, entry, true));
            }
            return false;
        }
        registered.push(b.clone());
    }
    t.active = registered;
    true
}

fn current(t: &mut Trial) -> bool {
    hotkeys::apply(
        &mut t.active,
        std::mem::take(&mut t.next),
        |b, bind| change(&mut t.slots, &mut t.changes, b, bind),
        || Ok(()),
    )
    .is_ok()
}

fn measure(
    trial: &Trial,
    run: fn(&mut Trial) -> bool,
    expected: &Plan,
    counts: [usize; 3],
    ok: bool,
) -> f64 {
    let mut batch = vec![trial.clone(); BATCH];
    let start = Instant::now();
    for t in &mut batch {
        t.ok = run(black_box(t));
    }
    let elapsed = start.elapsed().as_nanos() as f64 / BATCH as f64;
    for t in &batch {
        assert_eq!(t.ok, ok);
        assert_eq!(&t.active, expected);
        assert_eq!(t.changes, counts);
        assert_eq!(t.slots.iter().flatten().count(), expected.len());
        for b in expected {
            assert_eq!(t.slots[b.key], Some(b.slot));
        }
    }
    elapsed
}

fn main() {
    println!("Rust · mock registry / 模拟注册表 / 模擬註冊表 · ns/save · p50/p95 · [−, +, ×]");
    for (name, last, before, after) in [
        ("unchanged / 未改 / 未改", "Alt+3", [3, 3, 0], [0, 0, 0]),
        ("one edit / 改一键 / 改一鍵", "Alt+4", [3, 3, 0], [1, 1, 0]),
        ("busy / 占用 / 占用", "Alt+5", [5, 5, 1], [0, 0, 1]),
    ] {
        let startup = hotkeys::plan(["Alt+1", "Alt+2", "Alt+3"], parse, &[]);
        assert!(startup.failures.is_empty());
        let active = startup.bindings;
        let next = hotkeys::prepare_update(&active, ["Alt+1", "Alt+2", last], parse, &[])
            .unwrap()
            .unwrap_or_else(|| active.clone());
        let trial = Trial {
            active,
            next,
            slots: [None, Some(0), Some(1), Some(2), None, None],
            changes: [0; 3],
            ok: false,
        };
        let ok = last != "Alt+5";
        let expected = if ok { &trial.next } else { &trial.active };
        let mut samples = [Vec::new(), Vec::new()];
        for pair in 0..10 + PAIRS {
            for i in [pair % 2, 1 - pair % 2] {
                let ns = measure(
                    &trial,
                    if i == 0 { original } else { current },
                    expected,
                    [before, after][i],
                    ok,
                );
                if pair >= 10 {
                    samples[i].push(ns);
                }
            }
        }
        print!("{name}");
        for (mut times, counts) in samples.into_iter().zip([before, after]) {
            times.sort_by(f64::total_cmp);
            print!(
                "  {:.2}/{:.2} {counts:?}",
                times[PAIRS / 2],
                times[(PAIRS * 95).div_ceil(100) - 1]
            );
        }
        println!();
    }
}
