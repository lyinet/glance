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
        "J" => Some(7),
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

fn compare(name: &str, live: Draft, draft: Draft, expected_calls: usize, error: Option<&str>) {
    let old = prior::plan(live, parse, &RESERVED);
    let new = current::plan(live, parse, &RESERVED);
    assert!(old.failures.is_empty() && new.failures.is_empty(), "{name}");
    let (old, new) = (old.bindings, new.bindings);
    // Resolve the no-change case back to the live list and compare the whole
    // result, including slot order, spelling, key identity or exact first error.
    let calls = Cell::new(0);
    let counted = |s: &str| {
        calls.set(calls.get() + 1);
        parse(s)
    };
    let a = before(&old, draft, counted).map(|v| v.unwrap_or_else(|| old.clone()));
    let count_a = calls.replace(0);
    let update = current::prepare_update(&new, draft, counted, &RESERVED);
    assert_eq!(update.as_ref().err().map(String::as_str), error, "{name}");
    assert_eq!(
        matches!(update, Ok(None)),
        draft.map(str::trim) == live.map(str::trim),
        "{name}"
    );
    let b = update.map(|v| v.unwrap_or_else(|| new.clone()));
    let count_b = calls.get();
    assert_eq!(count_b, expected_calls, "{name}");
    let full = prior::plan(draft, parse, &RESERVED);
    let expected = full
        .failures
        .into_iter()
        .next()
        .map_or(Ok(full.bindings), Err);
    assert_eq!(a, expected, "{name}");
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
    for (name, live, draft, calls, error) in [
        ("unchanged / 未改 / 未改", DEFAULTS, DEFAULTS, 0, None),
        ("edit / 改一栏 / 改一欄", DEFAULTS, [a, b, "Alt+K"], 1, None),
        ("swap / 互换 / 互換", DEFAULTS, [b, a, c], 0, None),
        (
            "replace / 全改 / 全改",
            DEFAULTS,
            ["Alt+K", "Control+Shift+J", "F24"],
            3,
            None,
        ),
        ("retry / 缺键重试 / 缺鍵重試", [a, "", c], DEFAULTS, 1, None),
        (
            "alias / 别名重复 / 別名重複",
            DEFAULTS,
            [a, b, "shift+cmd+digit1"],
            1,
            Some("duplicateShortcut:2"),
        ),
        (
            "reserved / 保留键 / 保留鍵",
            DEFAULTS,
            [a, b, "CommandOrControl+P"],
            1,
            Some("hotkeyReserved:2"),
        ),
        (
            "invalid / 首栏无效 / 首欄無效",
            DEFAULTS,
            ["J", "Alt+K", "F24"],
            1,
            Some("invalidShortcut:0"),
        ),
        (
            "duplicate / 第二栏重复 / 第二欄重複",
            DEFAULTS,
            [b, b, "F24"],
            0,
            Some("duplicateShortcut:1"),
        ),
        (
            "padded / 带空白 / 帶空白",
            [a, "", "F24"],
            [a, " ", " F24 "],
            0,
            None,
        ),
        ("clear / 清空 / 清空", DEFAULTS, ["", "", ""], 0, None),
    ] {
        compare(name, live, draft, calls, error);
    }
}
