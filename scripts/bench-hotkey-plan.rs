// The launcher puts both revisions beside this file. Only save preparation
// is timed. The synthetic parser assigns the same ID to equivalent spellings.
#[rustfmt::skip]
#[allow(dead_code)]
mod current;
#[rustfmt::skip]
#[allow(dead_code)]
mod prior;

use std::{cell::Cell, hint::black_box, time::Instant};

type Draft = [&'static str; 3];
type Update<B> = Result<Option<Vec<B>>, String>;
const BATCH: usize = 128;
const PAIRS: usize = 101;
const DEFAULTS: Draft = [
    "CommandOrControl+Shift+1",
    "CommandOrControl+Shift+2",
    "CommandOrControl+Shift+3",
];
const RESERVED: [u8; 27] = [
    10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33,
    34, 35, 36,
];

fn parse(text: &str) -> Option<u8> {
    match text {
        "CommandOrControl+Shift+1" | "shift+cmd+digit1" => Some(1),
        "CommandOrControl+Shift+2" => Some(2),
        "CommandOrControl+Shift+3" => Some(3),
        "Alt+K" => Some(4),
        "Control+Shift+J" => Some(5),
        "F24" => Some(6),
        "CommandOrControl+P" => Some(15),
        _ => None,
    }
}

fn before(
    active: &[prior::Binding<u8>],
    values: Draft,
    parse: impl Fn(&str) -> Option<u8>,
) -> Update<prior::Binding<u8>> {
    #[cfg(prior_update)]
    return prior::prepare_update(active, values, parse, &RESERVED);
    #[cfg(not(prior_update))]
    {
        let _ = active;
        prior::plan(values, parse, &RESERVED).checked().map(Some)
    }
}

fn measure<B>(active: &[B], draft: Draft, run: impl Fn(&[B], Draft) -> Update<B>) -> f64 {
    let start = Instant::now();
    for _ in 0..BATCH {
        drop(black_box(run(black_box(active), black_box(draft))));
    }
    start.elapsed().as_nanos() as f64 / BATCH as f64
}

fn compare(name: &str, live: Draft, draft: Draft) {
    let old = prior::plan(live, parse, &RESERVED).checked().unwrap();
    let new = current::plan(live, parse, &RESERVED).checked().unwrap();
    // Resolve the no-change case back to the live list and compare the whole
    // result, including slot order, spelling, key identity or exact first error.
    let calls = Cell::new(0);
    let counted = |s: &str| {
        calls.set(calls.get() + 1);
        parse(s)
    };
    let a = before(&old, draft, counted).map(|v| v.unwrap_or_else(|| old.clone()));
    let count_a = calls.replace(0);
    let b = current::prepare_update(&new, draft, counted, &RESERVED)
        .map(|v| v.unwrap_or_else(|| new.clone()));
    let count_b = calls.get();
    let expected_calls = draft
        .iter()
        .filter(|text| !text.trim().is_empty() && !live.contains(text))
        .count();
    assert_eq!(count_b, expected_calls, "{name}");
    let expected_error = match draft[2] {
        "shift+cmd+digit1" => Some("duplicateShortcut:2"),
        "CommandOrControl+P" => Some("hotkeyReserved:2"),
        _ => None,
    };
    assert_eq!(
        b.as_ref().err().map(String::as_str),
        expected_error,
        "{name}"
    );
    assert_eq!(a, prior::plan(draft, parse, &RESERVED).checked());
    assert_eq!(
        a.map(|v| v
            .into_iter()
            .map(|b| (b.slot, b.text, b.key))
            .collect::<Vec<_>>()),
        b.map(|v| v
            .into_iter()
            .map(|b| (b.slot, b.text, b.key))
            .collect::<Vec<_>>()),
        "{name}"
    );
    let mut times = [Vec::with_capacity(PAIRS), Vec::with_capacity(PAIRS)];
    for pair in 0..10 + PAIRS {
        for side in [pair % 2, 1 - pair % 2] {
            let ns = if side == 0 {
                measure(&old, draft, |live, values| before(live, values, parse))
            } else {
                measure(&new, draft, |live, values| {
                    current::prepare_update(live, values, parse, &RESERVED)
                })
            };
            if pair >= 10 {
                times[side].push(ns);
            }
        }
    }
    print!("{name}");
    for mut samples in times {
        samples.sort_by(f64::total_cmp);
        print!(
            "  {:.2}/{:.2}",
            samples[PAIRS / 2],
            samples[(PAIRS * 95).div_ceil(100) - 1]
        );
    }
    println!("  {count_a}→{count_b}");
}

fn main() {
    println!(
        "Rust · {} → worktree / 工作区 / 工作區 · ns · p50/p95 · mock parses / 模拟解析次数 / 模擬解析次數",
        std::env::args().nth(1).unwrap()
    );
    let [a, b, c] = DEFAULTS;
    for (name, live, draft) in [
        ("unchanged / 未改 / 未改", DEFAULTS, DEFAULTS),
        ("edit / 改一栏 / 改一欄", DEFAULTS, [a, b, "Alt+K"]),
        ("swap / 互换 / 互換", DEFAULTS, [b, a, c]),
        (
            "replace / 全改 / 全改",
            DEFAULTS,
            ["Alt+K", "Control+Shift+J", "F24"],
        ),
        ("retry / 缺键重试 / 缺鍵重試", [a, "", c], DEFAULTS),
        (
            "alias / 别名重复 / 別名重複",
            DEFAULTS,
            [a, b, "shift+cmd+digit1"],
        ),
        (
            "reserved / 保留键 / 保留鍵",
            DEFAULTS,
            [a, b, "CommandOrControl+P"],
        ),
    ] {
        compare(name, live, draft);
    }
}
