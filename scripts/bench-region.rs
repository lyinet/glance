//! Offline selection OCR post-processing. Only synthetic Vision observations.
#![allow(dead_code)]
#[cfg_attr(reverse, path = "current.rs")]
mod baseline;
mod config;
#[cfg_attr(reverse, path = "baseline.rs")]
mod current;

use std::hint::black_box;
use std::time::Instant;

const ROUNDS: usize = if cfg!(round13) {
    13
} else if cfg!(round12) {
    12
} else if cfg!(round11) {
    11
} else if cfg!(round10) {
    10
} else if cfg!(round9) {
    9
} else {
    3
};
const SUMMARY: bool = cfg!(any(round9, round10, round11, round12, round13));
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

fn batch_size(lines: &[current::Line]) -> usize {
    1024 / lines.len().max(4)
}

// Each row contains A p50, A p95, B p50 and B p95 in ns/op.
fn measure(round: usize, lines: &[current::Line], lens: bool) -> [f64; 4] {
    let old = before(lines);
    let count = batch_size(lines);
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
            lines,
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
    [left[mid], left[tail], right[mid], right[tail]]
}

fn summarize(rounds: &[[f64; 4]; ROUNDS]) -> ([f64; 4], [usize; 2]) {
    let medians = std::array::from_fn(|i| {
        let mut values = rounds.map(|row| row[i]);
        values.sort_by(f64::total_cmp);
        // For even counts, average the two middle values before rounding.
        (values[(ROUNDS - 1) / 2] + values[ROUNDS / 2]) / 2.0
    });
    let lower = std::array::from_fn(|i| rounds.iter().filter(|row| row[i + 2] < row[i]).count());
    (medians, lower)
}

fn print_row(round: impl std::fmt::Display, name: &str, count: usize, [a, b, c, d]: [f64; 4]) {
    print!(
        "{round} {name:<15} {count:>3} {a:>9.1} {b:>9.1} {c:>9.1} {d:>9.1} {:>5.2}x",
        a / c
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
    let mut subtitles = vec![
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
        // The two suffixes together cost 512 or 513 bytes. A fourth pair must survive lookahead.
        (
            "lens/three512",
            format!("A\n\nB\n\nxx\n\n{}", "y".repeat(254)),
        ),
        (
            "lens/three513",
            format!("A\n\nB\n\nxxx\n\n{}", "y".repeat(254)),
        ),
        ("lens/six", "字幕\n\n\n\n\n\n続き".into()),
        ("lens/three-lf", "🙂\n\n二\n\n三\r\n\n文\n末".into()),
        ("lens/four-pairs", "a中\n\n".repeat(4) + "B"),
        // The three suffixes total gap + 8 + 3 * 167 bytes.
        (
            "lens/four512",
            format!("A\n\nB\n\nxxx\n\nz\n\n{}", "y".repeat(167)),
        ),
        (
            "lens/four513",
            format!("A\n\nB\n\nxxxx\n\nz\n\n{}", "y".repeat(167)),
        ),
        ("lens/five-pairs", "a中\n\n".repeat(5) + "B"),
        ("lens/long-run", format!("簡{}繁", "\n".repeat(256))),
        ("lens/dense16", "several words.\n\n".repeat(64) + "B"),
        ("lens/far4", "A\n\n".repeat(3) + &"x".repeat(4096) + "\n\nB"),
        ("lens/far5", "A\n\n".repeat(4) + &"x".repeat(4096) + "\n\nB"),
        (
            "lens/no-fifth",
            "A\n\n".repeat(4) + &"字\r\n".repeat(256) + "B",
        ),
        // Long gaps after the second pair, with and without a third pair.
        ("lens/far3", format!("A\n\nB\n\n{}\n\nC", "x".repeat(4096))),
        ("lens/twofar", format!("A\n\nB\n\n{}\nC", "x".repeat(4096))),
        (
            "lens/no-third",
            "A\n\nB\n\n".to_owned() + &"字\r\n".repeat(256) + "C",
        ),
        ("lens/over", "A\n\nB\n\n".to_owned() + &"x".repeat(513)),
    ];
    if cfg!(any(round10, round11, round12, round13)) {
        subtitles.extend([
            // The suffix includes the text after the final LF.
            ("lens/short47", "x\n\n".repeat(5) + &"y".repeat(35)),
            ("lens/short48", "x\n\n".repeat(5) + &"y".repeat(36)),
            ("lens/odd-runs", "文\n\n\n\n\n".repeat(5) + "末"),
            (
                "lens/split-run",
                format!("A{}\r{}字", "\n".repeat(23), "\n".repeat(21)),
            ),
            (
                "lens/late-pairs",
                "x".repeat(4096) + &"字\n\n".repeat(5) + "B",
            ),
            ("lens/odd255", format!("字{}末", "\n".repeat(255))),
            (
                "lens/run-tail",
                "字\n\n\n\n\n\n".to_owned() + &"y".repeat(4096),
            ),
            ("lens/near-run", format!("字{}\r\n末", "\n".repeat(255))),
        ]);
    }
    if cfg!(any(round11, round12, round13)) {
        // Vary the gap before the second pair independently of the move budget.
        let wide = format!("A\n\n{}", "字".repeat(1365) + "x");
        subtitles.extend([
            // The three lookahead slots fill inside the first long run.
            (
                "lens/second-run",
                format!("A\n\n{}{}末", "x".repeat(1024), "\n".repeat(256)),
            ),
            (
                "lens/more-runs",
                format!("ab\n\n{}B", format!("Z{}", "\n".repeat(63)).repeat(8)),
            ),
            ("lens/wide-lf", format!("{wide}\n尾")),
            ("lens/wide-odd", format!("{wide}\n\n\n尾")),
            ("lens/wide-five", format!("{wide}{}尾", "\n\nx".repeat(4))),
            ("lens/wide512", format!("{wide}\n\n{}", "y".repeat(512))),
            ("lens/wide513", format!("{wide}\n\n{}", "y".repeat(513))),
            // Four further pairs. Their suffixes total 12 + 4 * tail bytes.
            (
                "lens/runs512",
                format!("{wide}{}{}", "\n".repeat(8), "y".repeat(125)),
            ),
            (
                "lens/runs516",
                format!("{wide}{}{}", "\n".repeat(8), "y".repeat(126)),
            ),
            (
                "lens/gap-four",
                format!("A\n\nB\n\n{}\n\nz\n\nY", "x".repeat(501)),
            ),
        ]);
    }
    if cfg!(any(round12, round13)) {
        // Cross the 8- and 16-byte search boundaries with both ASCII and UTF-8 gaps.
        subtitles.extend([
            ("lens/dense7", "中ab\n\n".repeat(128) + "末"),
            ("lens/dense8", "繁體\n\n".repeat(128) + "末"),
            ("lens/dense9", "🙂abc\n\n".repeat(128) + "末"),
            ("lens/dense15", "a short line.\n\n".repeat(64) + "B"),
            ("lens/dense17", "Another example\n\n".repeat(64) + "B"),
            (
                "lens/mixed-gap",
                "甲\n\n🙂\r\n字\n\nshort text\n\n\n".repeat(40) + "末",
            ),
            // Longer gaps probe the second half of the 32-position window.
            ("lens/dense18", "Four small words\n\n".repeat(64) + "B"),
            ("lens/dense32", ("繁體".repeat(5) + "\n\n").repeat(32) + "B"),
            // A fifth pair starts the copying path. Keep long gaps on that path visible.
            (
                "lens/five-crlf",
                "A\n\n".repeat(5) + &"字\r\n".repeat(256) + "B",
            ),
            (
                "lens/five-far",
                "A\n\n".repeat(5) + &"字".repeat(1365) + "\n\nB",
            ),
            // A full 16-byte block follows three known LFs. Vary the final partial block.
            ("lens/run18", format!("簡{}繁", "\n".repeat(18))),
            ("lens/run19", format!("簡{}繁", "\n".repeat(19))),
            ("lens/run34", format!("簡{}繁", "\n".repeat(34))),
            ("lens/run35", format!("簡{}繁", "\n".repeat(35))),
            (
                "lens/run-mixed",
                format!(
                    "a{}🙂{}中{}\r\n尾",
                    "\n".repeat(33),
                    "\n".repeat(65),
                    "\n".repeat(62)
                ),
            ),
            // The three suffixes total 511, 512 and 513 bytes, including the UTF-8 tail.
            (
                "lens/utf511",
                format!("首\n\n甲\n\né\n\nz\n\n{}末", "🙂".repeat(41)),
            ),
            (
                "lens/utf512",
                format!("首\n\n甲\n\n字\n\nz\n\n{}末", "🙂".repeat(41)),
            ),
            (
                "lens/utf513",
                format!("首\n\n甲\n\n🙂\n\nz\n\n{}末", "🙂".repeat(41)),
            ),
        ]);
    }
    let subtitles = subtitles.into_iter().map(|(name, raw)| {
        let lines = column(&[&raw]);
        assert_eq!(
            current::merge_subtitle(lines.clone()),
            raw.trim().replace("\n\n", "\n")
        );
        (name, lines, true)
    });
    for seed in 0..32 {
        for n in 0..64 {
            check(&fixture(n, seed));
        }
    }
    let mut cases = vec![
        ("capture/1", fixture(1, 0), false),
        ("capture/2", fixture(2, 0), false),
        ("capture/pair", pair, false),
        ("capture/hyphen", hyphen, false),
        ("capture/32", fixture(32, 0), false),
        ("varied/256", fixture(256, 7), false),
        ("capture/prose", prose, false),
        ("capture/wrap", wrapped, false),
        ("capture/cjk", cjk, false),
        ("lens/1", fixture(1, 4), true),
        ("lens/2", fixture(2, 4), true),
        ("lens/gap", gap, true),
        ("lens/paragraph", paragraph, true),
        ("lens/short", short, true),
        ("lens/pairs", pairs, true),
        ("lens/block", block, true),
    ];
    cases.extend(subtitles);
    if cfg!(round13) {
        // Exercise the same two observations in both OCR callers.
        for (capture, lens, texts) in [
            (
                "capture/pad2",
                "lens/pad2",
                ["  First line\t", "\r\n next line  "],
            ),
            (
                "capture/mix2",
                "lens/mix2",
                [" \u{2003}簡體\t", "\r繁體\u{3000} "],
            ),
            ("capture/han2", "lens/han2", ["简体中文", "繁體中文"]),
            ("capture/ko2", "lens/ko2", ["한글", "단어"]),
            ("capture/cut2", "lens/cut2", [" pr-\t", " écis "]),
            ("capture/lead2", "lens/lead2", ["\u{3000}\t", "  Text "]),
            ("capture/tail2", "lens/tail2", [" 字幕 ", "\u{a0}"]),
            ("capture/none2", "lens/none2", ["\t", " \r\n"]),
            ("capture/lf2", "lens/lf2", ["a\n\nb", "c\n\n\nd"]),
        ] {
            let lines = column(&texts);
            cases.push((capture, lines.clone(), false));
            cases.push((lens, lines, true));
        }
        let mut list = column(&["Intro", "12) item"]);
        list[0].w = 0.25;
        assert_eq!(current::merge_recognized(list.clone()), "Intro\n12) item");
        cases.push(("capture/list2", list.clone(), false));
        cases.push(("lens/list2", list, true));
    }
    for (_, lines, _) in &cases {
        check(lines);
    }
    println!("2048 × 2 OK | {ROUNDS} × ({WARMUP} + {SAMPLES}) | ns/op | OCR post-processing / 识别后处理 / 辨識後處理");
    println!("R = round / 轮次 / 輪次 | ops = calls per batch / 每批调用 / 每批呼叫");
    if SUMMARY {
        println!("M = median / 中位数 / 中位數 | B < A = rounds with lower B time / B 耗时更低的轮数 / B 耗時較低的輪數");
        println!(
            "R case            ops     A p50     A p95     B p50     B p95  A/B50  B < A p50/p95"
        );
    } else {
        println!("R case            ops     A p50     A p95     B p50     B p95  A/B50");
    }
    let mut results = vec![[[0.0; 4]; ROUNDS]; cases.len()];
    for round in 1..=ROUNDS {
        for ((name, lines, lens), rows) in cases.iter().zip(&mut results) {
            let row = measure(round, lines, *lens);
            if SUMMARY {
                rows[round - 1] = row;
            } else {
                print_row(round, name, batch_size(lines), row);
                println!();
            }
        }
    }
    if SUMMARY {
        for ((name, lines, _), rows) in cases.iter().zip(&results) {
            let (medians, [p50, p95]) = summarize(rows);
            print_row("M", name, batch_size(lines), medians);
            println!("  {p50}/{p95}");
        }
    }
}
