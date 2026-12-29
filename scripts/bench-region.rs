//! Offline selection OCR post-processing. Only synthetic Vision observations.
#![allow(dead_code)]
mod baseline;
mod config;
mod current;

use std::hint::black_box;
use std::time::Instant;

const SAMPLES: usize = 21;
const WARMUP: usize = 2;

fn fixture(n: usize, seed: usize) -> Vec<current::Line> {
    let texts = [
        "A short line of text",
        "  inter- ",
        "national",
        "简体中文",
        "繁體中文",
        "日本語",
        "の文字",
        "한글",
        "단어",
        "Title. ",
        "• item",
        "12) item",
        "\u{3000}\t ",
        "a\n\nb",
        " -",
        "Up",
        "e\u{301}",
        "🙂",
        "End.”",
        "1. next",
    ];
    let unit = 0.8 / n.max(1) as f64;
    let mut y = 0.99;
    (0..n)
        .map(|i| {
            let k = seed + i * (1 + seed % 5);
            let h = if seed == 0 {
                unit * 0.8
            } else {
                unit * (0.5 + (k * 37 % 23) as f64 / 50.0)
            };
            y -= h + unit * if k % 13 == 7 { 0.95 } else { 0.08 };
            current::Line {
                text: texts[k % texts.len()].into(),
                x: if k % 17 == 11 { 0.42 } else { 0.05 },
                y: if k % 29 == 23 { 0.94 } else { y },
                w: if k % 4 < 2 { 0.8 } else { 0.3 },
                h,
            }
        })
        .collect()
}

fn before(lines: &[current::Line]) -> Vec<baseline::Line> {
    lines
        .iter()
        .map(|l| baseline::Line {
            text: l.text.clone(),
            x: l.x,
            y: l.y,
            w: l.w,
            h: l.h,
        })
        .collect()
}

// A continuous column isolates wrapping from paragraph gaps and column changes.
fn column(texts: &[&str]) -> Vec<current::Line> {
    let step = 0.9 / texts.len() as f64;
    texts
        .iter()
        .enumerate()
        .map(|(i, text)| current::Line {
            text: (*text).into(),
            x: 0.05,
            y: 0.95 - i as f64 * step,
            w: 0.8,
            h: step * 0.8,
        })
        .collect()
}

fn check(lines: &[current::Line]) {
    assert_eq!(
        baseline::merge_recognized(before(lines)),
        current::merge_recognized(lines.to_vec())
    );
    assert_eq!(
        baseline::merge_subtitle(before(lines)),
        current::merge_subtitle(lines.to_vec())
    );
}

fn batch<T: Clone>(lines: &[T], count: usize, merge: fn(Vec<T>) -> String) -> f64 {
    // Prepare independent inputs outside the timer. Both sides own and drop each result.
    let inputs = (0..count).map(|_| lines.to_vec()).collect::<Vec<_>>();
    let start = Instant::now();
    for input in inputs {
        black_box(merge(black_box(input)));
    }
    start.elapsed().as_nanos() as f64 / count as f64
}

fn measure(round: usize, name: &str, lines: Vec<current::Line>, lens: bool) {
    check(&lines);
    let old = before(&lines);
    let count = 1024 / lines.len().max(4);
    let a = || {
        batch(
            &old,
            count,
            if lens {
                baseline::merge_subtitle
            } else {
                baseline::merge_recognized
            },
        )
    };
    let b = || {
        batch(
            &lines,
            count,
            if lens {
                current::merge_subtitle
            } else {
                current::merge_recognized
            },
        )
    };
    let mut left = [0.0; SAMPLES];
    let mut right = [0.0; SAMPLES];
    for i in 0..WARMUP + SAMPLES {
        let (x, y) = if (round + i) & 1 == 0 {
            (a(), b())
        } else {
            let y = b();
            (a(), y)
        };
        if i >= WARMUP {
            left[i - WARMUP] = x;
            right[i - WARMUP] = y;
        }
    }
    left.sort_by(f64::total_cmp);
    right.sort_by(f64::total_cmp);
    let mid = SAMPLES / 2;
    let tail = (SAMPLES * 95).div_ceil(100) - 1;
    println!(
        "{round} {name:<14} {count:>3} {:>9.1} {:>9.1} {:>9.1} {:>9.1} {:>5.2}x",
        left[mid],
        left[tail],
        right[mid],
        right[tail],
        left[mid] / right[mid]
    );
}

fn main() {
    let paragraph = fixture(8, 0);
    assert!(current::merge_recognized(paragraph.clone()).contains("\n\n"));
    // A short line before a long, unnumbered continuation triggers the list check.
    let mut prose = fixture(2, 0);
    prose[0].text = "A short opening".into();
    prose[0].w = 0.3;
    prose[1].text = "words without a list marker ".repeat(16);
    assert!(current::merge_recognized(prose.clone()).starts_with("A short opening words"));
    // Keep the two-line cases separate from the longer wrapping benchmark.
    let pair = column(&["A clear", "second line"]);
    let hyphen = column(&["  inter- ", "\tnational edition "]);
    let mut gap = column(&["Title", "New paragraph"]);
    gap[0].h = 0.12;
    gap[1].h = 0.08;
    assert_eq!(
        current::merge_recognized(pair.clone()),
        "A clear second line"
    );
    assert_eq!(
        current::merge_recognized(hyphen.clone()),
        "international edition"
    );
    assert_eq!(
        current::merge_recognized(gap.clone()),
        "Title\n\nNew paragraph"
    );
    assert_eq!(current::merge_subtitle(gap.clone()), "Title\nNew paragraph");
    let wrapped = column(
        &[
            "This paragraph",
            "in the inter-",
            "national edition",
            "spans four lines.",
        ]
        .repeat(8),
    );
    assert_eq!(
        current::merge_recognized(wrapped.clone()),
        ["This paragraph in the international edition spans four lines."; 8].join(" ")
    );
    let cjk = column(&["简体中文", "繁體中文", "日本語", "の文章"].repeat(8));
    assert_eq!(
        current::merge_recognized(cjk.clone()),
        "简体中文繁體中文日本語の文章".repeat(8)
    );
    let mut short = column(&["Menu:", "Open", "• Save", "12) Close", "More options"]);
    for line in &mut short[..4] {
        line.w = 0.3;
    }
    assert_eq!(
        current::merge_subtitle(short.clone()),
        "Menu:\nOpen\n• Save\n12) Close More options"
    );
    let mut pairs = fixture(1, 0);
    pairs[0].text = "第一行\n\n第二行\n\n\nend".into();
    assert_eq!(
        current::merge_subtitle(pairs.clone()),
        "第一行\n第二行\n\nend"
    );
    let mut block = fixture(1, 0);
    block[0].text = "字幕に含まれる長い行 with mixed scripts\n".repeat(32);
    block[0].text.push_str("\nlast");
    // Vary newline density independently of the number of Vision observations.
    let subtitles = [
        ("lens/ascii", "Single subtitle".into()),
        ("lens/trim", "\u{3000}  A short subtitle\t ".into()),
        ("lens/one-lf", "First line\nSecond line".into()),
        ("lens/four", "字幕\n\n\n\n続き".into()),
        ("lens/isolated", "A\n\nB\n\nC\nD".into()),
        ("lens/three", "一\n\n二\n\n三\n\n四".into()),
        ("lens/boundary", "A\n\nB\n\n".to_owned() + &"x".repeat(512)),
        ("lens/tail", "A\n\nB\n\n".to_owned() + &"x".repeat(4096)),
        ("lens/late", "繁體字幕 with text ".repeat(80) + "\nend"),
        ("lens/sparse", ("x".repeat(256) + "\n").repeat(8) + "end"),
        ("lens/dense", "a\n\n文\n\n".repeat(64) + "end"),
        ("lens/crlf", "字幕\r\n".repeat(128) + "end"),
        // Distinguish the gap between pairs from the suffix moved after the second pair.
        ("lens/wide1k", format!("甲\n\n{}\n\n乙", "🙂".repeat(256))),
        ("lens/wide4k", format!("A\n\n{}\n\nB", "x".repeat(4096))),
        ("lens/wide3", format!("A\n\n{}\n\nB\n\nC", "x".repeat(4096))),
        ("lens/over", "A\n\nB\n\n".to_owned() + &"x".repeat(513)),
    ]
    .map(|(name, raw)| {
        let lines = column(&[&raw]);
        assert_eq!(
            current::merge_subtitle(lines.clone()),
            raw.trim().replace("\n\n", "\n")
        );
        (name, lines)
    });
    for seed in 0..32 {
        for n in 0..64 {
            check(&fixture(n, seed));
        }
    }
    println!("2048 × 2 OK | 3 × ({WARMUP} + {SAMPLES}) | ns/op | OCR post-processing / 识别后处理 / 辨識後處理");
    println!("R = round / 轮次 / 輪次 | ops = calls per batch / 每批调用 / 每批呼叫");
    println!("R case           ops     A p50     A p95     B p50     B p95  A/B50");
    for round in 1..=3 {
        measure(round, "capture/1", fixture(1, 0), false);
        measure(round, "capture/2", fixture(2, 0), false);
        measure(round, "capture/pair", pair.clone(), false);
        measure(round, "capture/hyphen", hyphen.clone(), false);
        measure(round, "capture/32", fixture(32, 0), false);
        measure(round, "varied/256", fixture(256, 7), false);
        measure(round, "capture/prose", prose.clone(), false);
        measure(round, "capture/wrap", wrapped.clone(), false);
        measure(round, "capture/cjk", cjk.clone(), false);
        measure(round, "lens/1", fixture(1, 4), true);
        measure(round, "lens/2", fixture(2, 4), true);
        measure(round, "lens/gap", gap.clone(), true);
        measure(round, "lens/paragraph", paragraph.clone(), true);
        measure(round, "lens/short", short.clone(), true);
        measure(round, "lens/pairs", pairs.clone(), true);
        measure(round, "lens/block", block.clone(), true);
        for (name, lines) in &subtitles {
            measure(round, name, lines.clone(), true);
        }
    }
}
