// Loaded by bench-translation.sh --clipboard. Each side runs its own text
// processing, mode selection, translation cache, history index and promotion.
use super::*;

macro_rules! clipboard_input {
    () => {
        #[allow(dead_code)]
        mod textproc;

        impl AppState {
            pub(crate) fn clipboard_hit(
                &self,
                cfg: &Arc<Config>,
                target: &str,
                raw: String,
            ) -> Hit {
                let text = textproc::trim_clipboard(raw);
                if text.is_empty() {
                    return None;
                }
                let mode = auto_mode(cfg, &text);
                if mode != "translate" || textproc::check_input_len(&text).is_err() {
                    return None;
                }
                // Account for the character count used by the info log, without logging text.
                std::hint::black_box(text.chars().count());
                let lang = textproc::resolve_target_lang(&text, target);
                self.cached_translation(cfg, &Mode::Translate, lang, &text, mode)
                    .1
            }
        }
    };
}

const BATCH: usize = 32;

fn state(items: VecDeque<Record>) -> AppState {
    let mut rows = History {
        items,
        ..History::default()
    };
    rows.index_translations();
    AppState {
        history: Store(std::sync::Mutex::new(rows)),
        cache: Store(std::sync::Mutex::new(TranslationCache::new(CACHE_CAP))),
    }
}

#[test]
fn clipboard_checks_mode_and_target_before_promoting_the_trimmed_source() {
    let cfg = Arc::new(Config {
        dictionary_mode: true,
        ..Config::default()
    });
    let source = "take  off";
    let record = Record {
        cache_tag: Some(Mode::Translate.cache_tag(&cfg, "zh-CN", source)),
        source: source.into(),
        mode: "translate".into(),
        result: response(0),
    };
    let app = state(VecDeque::from([record]));
    let padded = "\u{3000}take  off\r\n";
    // With dictionary mode enabled, a term must not use a translation record.
    assert_eq!(app.clipboard_hit(&cfg, "auto", padded.into()), None);
    let cfg = Arc::new(Config::default());
    assert_eq!(app.clipboard_hit(&cfg, "en", padded.into()), None);
    assert_eq!(app.clipboard_hit(&cfg, "auto", "take off".into()), None);
    assert_eq!(app.clipboard_hit(&cfg, "auto", "\t\u{3000}".into()), None);
    assert_eq!(app.cache.lock().len(), 0);
    for (text, history) in [(padded, true), (source, false)] {
        assert_eq!(
            app.clipboard_hit(&cfg, "auto", text.into()),
            Some((response(0), history))
        );
    }
    assert_eq!(app.clipboard_hit(&cfg, "en", source.into()), None);
    let rows = app.history.lock();
    assert_eq!(rows.items.len(), 1);
    assert_eq!(rows.items[0].source, source);
    assert_eq!(rows.items[0].result, response(0));
}

#[test]
fn clipboard_promotes_only_the_resolved_target_for_the_same_source() {
    let cfg = Arc::new(Config::default());
    for (source, expected) in [
        ("中英混排的示例（ABC）。", "en"),
        ("中英混排的示例（ABC）。é", "zh-CN"),
        ("中英混排的示例（ABC）。の", "zh-CN"),
        ("合成文本合成文ABC", "en"),
        ("合成文。合成文ABC", "zh-CN"),
        ("合成文本合成文한", "zh-CN"),
        ("甲，乙。丙、丁，戊。己、庚ABC", "en"),
        ("天地，天地。天地、天ABC", "en"),
        ("天地，天地。天地ＡBC", "zh-CN"),
        ("甲，乙。丙、丁，戊。己、庚の", "zh-CN"),
        ("中英混排的示例！＠、。ABC", "en"),
        ("中英混排的示例！Ａ、。ABC", "zh-CN"),
        ("中英混排的示例　々ABC", "zh-CN"),
    ] {
        let items = ["en", "zh-CN"]
            .into_iter()
            .map(|lang| Record {
                cache_tag: Some(Mode::Translate.cache_tag(&cfg, lang, source)),
                source: source.into(),
                mode: "translate".into(),
                result: lang.into(),
            })
            .collect();
        let app = state(items);
        let other = if expected == "en" { "zh-CN" } else { "en" };
        for (target, result, history) in [
            ("auto", expected, true),
            (expected, expected, false),
            (other, other, true),
            ("auto", expected, false),
        ] {
            assert_eq!(
                app.clipboard_hit(&cfg, target, format!("　{source}\n")),
                Some((result.to_string(), history))
            );
        }
    }
}

fn batch(inputs: &[String], history: bool, lookup: &impl Fn(String) -> Hit) -> f64 {
    // The OS already hands start_clipboard an owned string. Prepare it and
    // choose the cache tier before starting the timer.
    let mut copies = inputs.to_vec();
    let mut matches = 0;
    let start = Instant::now();
    for raw in copies.drain(..) {
        matches +=
            usize::from(matches!(black_box(lookup(black_box(raw))), Some((_, h)) if h == history));
    }
    let elapsed = start.elapsed();
    assert_eq!(matches, inputs.len());
    elapsed.as_secs_f64() * 1e9 / inputs.len() as f64
}

fn measure(name: &str, body: &str, edge: &str, target: &str, expected: &str, history: bool) {
    let cfg = Arc::new(Config {
        dictionary_mode: true,
        model: "example-model".into(),
        ..Config::default()
    });
    let raw: Vec<_> = (0..BATCH)
        .map(|i| format!("{edge}{i:04}{body}{edge}"))
        .collect();
    let items: VecDeque<_> = raw
        .iter()
        .enumerate()
        .map(|(i, text)| {
            let source = text.trim().to_owned();
            Record {
                cache_tag: Some(Mode::Translate.cache_tag(&cfg, expected, &source)),
                source,
                mode: "translate".into(),
                result: response(i),
            }
        })
        .collect();
    let a = baseline::AppState::new(items.clone());
    let b = state(items);
    let old = |text| a.clipboard_hit(&cfg, target, text);
    let new = |text| b.clipboard_hit(&cfg, target, text);
    // Check every value on its first read and again after promotion.
    for h in [true, false] {
        for (i, text) in raw.iter().enumerate() {
            let hit = Some((response(i), h));
            assert_eq!(old(text.clone()), hit);
            assert_eq!(new(text.clone()), hit);
        }
    }
    let mut left = Vec::new();
    let mut right = Vec::new();
    for r in 0..ROUNDS {
        let mut x = Vec::new();
        let mut y = Vec::new();
        for n in 0..WARMUP + SAMPLES {
            if history {
                a.reset();
                b.invalidate_translations();
            }
            let (first, second) = if (r + n) % 2 == 0 {
                (batch(&raw, history, &old), batch(&raw, history, &new))
            } else {
                let second = batch(&raw, history, &new);
                (batch(&raw, history, &old), second)
            };
            if n >= WARMUP {
                x.push(first);
                y.push(second);
            }
        }
        left.push(percentiles(x));
        right.push(percentiles(y));
    }
    let (p, q) = summarize(&left);
    let (s, t) = summarize(&right);
    let (f, g) = decreases(&left, &right);
    // Count both directions explicitly so ties are never counted as regressions.
    let (h, i) = decreases(&right, &left);
    println!("{name:20} {p:9.2} {q:9.2} {s:9.2} {t:9.2}  {f}/{g}  {h}/{i}");
}

pub(super) fn run() {
    println!("Clipboard translation / 剪贴板翻译 / 剪貼簿翻譯 · {ROUNDS} × ({WARMUP} + {SAMPLES}) × {BATCH}");
    println!("history / 历史 / 歷史 · memory / 内存 / 記憶體 · auto / 自动 / 自動 · padded / 两端空白 / 兩端空白");
    println!("short / 短句 / 短句 · ascii / 英文 / 英文 · han / 汉字 / 漢字 · 4 KiB");
    println!("Batch means / 批均值 / 批次平均 (ns/op) · A p50 p95 · B p50 p95 · B < A · B > A (rounds / 轮数 / 輪數)");
    let ascii = "sample ".repeat(584) + "end.";
    let han = "合成文本".repeat(341);
    // Exactly 70% Han among letters. Punctuation and the row id don't vote.
    let mixed = "中英混排的示例（ABC）。".repeat(124);
    let kana = "日本語の".repeat(341);
    for body in [&ascii, &han, &mixed, &kana] {
        assert_eq!(4 + body.len(), 4096);
    }
    let pad = "\u{3000}\t\r\n";
    measure(
        "history/short",
        " a short example.",
        "",
        "zh-CN",
        "zh-CN",
        true,
    );
    measure("history/ascii", &ascii, "", "zh-CN", "zh-CN", true);
    measure("history/padded", &ascii, pad, "zh-CN", "zh-CN", true);
    measure("history/han", &han, "", "zh-CN", "zh-CN", true);
    measure("history/auto-ascii", &ascii, "", "auto", "zh-CN", true);
    measure("history/auto-han", &han, pad, "auto", "en", true);
    measure("history/auto-mixed", &mixed, "", "auto", "en", true);
    measure("history/auto-kana", &kana, "", "auto", "zh-CN", true);
    measure("memory/ascii", &ascii, "", "zh-CN", "zh-CN", false);
    measure("memory/han", &han, "", "zh-CN", "zh-CN", false);
    measure("memory/auto-han", &han, pad, "auto", "en", false);

    // Keep the five interruption controls from the previous round.
    println!("Auto history / 自动目标历史 / 自動目標歷史 · prose / 短文 / 短文 · pairs / 双字 / 雙字 · single / 单字 / 單字 · e4 / 一二三， · alternating / 汉英交替 / 漢英交替");
    for (name, body, expected) in [
        ("history/prose", "春天到了，河边开满花。".repeat(124), "en"),
        ("history/pairs", "天地，".repeat(454) + "天地", "en"),
        ("history/single", "甲，乙。".repeat(341), "en"),
        ("history/e4", "一二三，".repeat(341), "en"),
        ("history/alternating", "汉A".repeat(1023), "zh-CN"),
    ] {
        assert_eq!(4 + body.len(), 4096);
        measure(name, &body, "", "auto", expected, true);
    }
}
