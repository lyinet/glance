//! rustc-only microbenchmark. Keep the output alive and validate after timing.
mod language;
mod old;
use language::{detect, Languages, Support};
use std::{hint::black_box, time::Instant};

const BATCH: usize = 128;
const WARMUP: usize = 10;
const SAMPLES: usize = 101;

fn timed<T>(run: impl Fn() -> T, check: impl Fn(&T) -> bool) -> f64 {
    let mut output = Vec::with_capacity(BATCH);
    let start = Instant::now();
    for _ in 0..BATCH {
        output.push(black_box(run()));
    }
    let ns = start.elapsed().as_nanos() as f64 / BATCH as f64;
    assert!(output.iter().all(check));
    ns
}

fn stats(mut times: Vec<f64>) -> String {
    times.sort_by(f64::total_cmp);
    format!("{:.2}/{:.2}", times[50], times[95])
}

fn plan(label: &str, configured: &[&str], expected: &[&str], auto: bool) {
    let config: Vec<_> = configured.iter().map(|s| s.to_string()).collect();
    let support = Support::new(3, true, None);
    let before = || {
        timed(
            || old::resolve_vision_languages(black_box(&config)),
            |(hints, detect)| hints == expected && *detect == auto,
        )
    };
    let after = || {
        timed(
            || {
                let languages = Languages::resolve(black_box(&config));
                black_box(languages.plan(|| black_box(&support)));
                languages
            },
            |languages| {
                languages.automatic() == auto && languages.plan(|| &support) == (expected, auto)
            },
        )
    };
    let (mut old, mut new) = (Vec::new(), Vec::new());
    for i in 0..WARMUP + SAMPLES {
        let (a, b) = if i % 2 == 0 {
            (before(), after())
        } else {
            let b = after();
            (before(), b)
        };
        if i >= WARMUP {
            old.push(a);
            new.push(b);
        }
    }
    println!("{label}  {} → {}", stats(old), stats(new));
}

fn sample(label: &str, text: &str, model: Option<(&str, f64)>, expected: Option<&str>) {
    let mut times = Vec::new();
    for i in 0..WARMUP + SAMPLES {
        let ns = timed(
            || {
                let mut called = false;
                let code = detect(black_box(text), |_| {
                    called = true;
                    black_box(model).map(|(id, score)| (id.to_owned(), score))
                });
                (code, called)
            },
            |out| *out == (expected, model.is_some()),
        );
        if i >= WARMUP {
            times.push(ns);
        }
    }
    println!("{label}  {}", stats(times));
}

fn main() {
    println!("p50/p95 ns · {SAMPLES} × {BATCH} · plan / 语言选择 / 語言選擇");
    plan("auto", &["auto"], &old::AUTO_VISION_LANGUAGES, true);
    plan("manual", &["ja-JP", "en-US"], &["ja-JP", "en-US"], false);
    println!("Simulated model / 模拟模型 / 模擬模型");
    sample("ja", "今日の天気は晴れです。", None, Some("ja-JP"));
    sample("ko", "지금 몇 시입니까?", None, Some("ko-KR"));
    sample(
        "fr",
        "Bonjour le monde !",
        Some(("fr", 0.91)),
        Some("fr-FR"),
    );
    sample("mixed", "你好 hi", None, None);
    sample(
        "8k",
        &"漢字".repeat(4000),
        Some(("zh-Hant", 0.90)),
        Some("zh-Hant"),
    );
}
