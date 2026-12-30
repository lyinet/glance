//! rustc-only microbenchmark. Keep the output alive and validate after timing.
#[cfg_attr(not(compare), allow(dead_code))]
mod language;
#[cfg(not(text_only))]
mod old;
use language::detect;
#[cfg(not(text_only))]
use language::{Languages, Support};
use std::{hint::black_box, time::Instant};

const BATCH: usize = 128;
const WARMUP: usize = 10;
const SAMPLES: usize = 101;

fn timed<T>(mut run: impl FnMut() -> T, check: impl Fn(&T) -> bool) -> f64 {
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
    // Preserve the exact 1/128 ns batch means until the multi-round summary.
    if cfg!(multi_round) {
        format!("{:.7}/{:.7}", times[50], times[95])
    } else {
        format!("{:.2}/{:.2}", times[50], times[95])
    }
}

#[cfg(not(text_only))]
fn plan(label: &str, configured: &[&str], expected: &[&str], auto: bool) {
    let config: Vec<_> = configured.iter().map(|s| s.to_string()).collect();
    let support = Support::new(3, true, None);
    #[cfg(compare)]
    let old_support = old::Support::new(3, true, None);
    #[cfg(compare)]
    let before = || {
        timed(
            || {
                let languages = old::Languages::resolve(black_box(&config));
                black_box(languages.plan(|| black_box(&old_support)));
                languages
            },
            |languages| {
                languages.automatic() == auto && languages.plan(|| &old_support) == (expected, auto)
            },
        )
    };
    #[cfg(not(compare))]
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
    pair(label, before, after);
}

#[cfg(not(text_only))]
fn pair(label: &str, mut before: impl FnMut() -> f64, mut after: impl FnMut() -> f64) {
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

// Unlike plan(), include the release of each request. Rotate through every
// ordered combination, including duplicates, without timing input construction.
#[cfg(compare)]
fn pair_cycle() {
    let tags = language::AUTO_VISION_LANGUAGES;
    let mut configs = Vec::new();
    for a in tags {
        for b in tags {
            let config = [a.to_owned(), b.to_owned()];
            let both = [a, b];
            let expected = if a == b { &both[..1] } else { &both[..] };
            let before = old::Languages::resolve(&config);
            let after = Languages::resolve(&config);
            assert_eq!(before.plan(|| unreachable!()), (expected, false));
            assert_eq!(after.plan(|| unreachable!()), (expected, false));
            configs.push(config);
        }
    }
    let batch: Vec<_> = configs.iter().cycle().take(BATCH).collect();
    macro_rules! measure {
        ($resolve:path) => {{
            let start = Instant::now();
            for &config in &batch {
                let request = $resolve(black_box(config.as_slice()));
                black_box(request.plan(|| unreachable!()));
            }
            start.elapsed().as_nanos() as f64 / BATCH as f64
        }};
    }
    pair(
        "Pairs incl. drop / 双选含释放 / 雙選含釋放",
        || measure!(old::Languages::resolve),
        || measure!(Languages::resolve),
    );
}

// Steady-state subtitle frames. Both sides include the exact configuration
// checks before and after OCR, request setup and release of the worker snapshot.
#[cfg(compare)]
fn frame(label: &str, configured: &[&str], switched_to: Option<&[&str]>) {
    let strings = |tags: &[&str]| tags.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let config = strings(configured);
    let switched = switched_to.map(strings);
    let current = switched.as_ref().unwrap_or(&config);
    let keep = switched.is_none();
    assert_eq!(&config == current, keep);
    let support = Support::new(3, true, None);
    let old_support = old::Support::new(3, true, None);
    let mut old_frames = old::FrameLanguages::default();
    old_frames.refresh(&config);
    let mut frames = language::FrameLanguages::default();
    frames.refresh(&config);
    assert_eq!(
        frames.snapshot().plan(|| &support),
        old_frames.snapshot().plan(|| &old_support)
    );
    pair(
        label,
        || {
            timed(
                || {
                    let changed = old_frames.refresh(black_box(&config));
                    let request = old_frames.snapshot();
                    black_box(request.plan(|| black_box(&old_support)));
                    (changed, old_frames.matches(black_box(current)))
                },
                |out| *out == (false, keep),
            )
        },
        || {
            timed(
                || {
                    let changed = frames.refresh(black_box(&config));
                    let request = frames.snapshot();
                    black_box(request.plan(|| black_box(&support)));
                    (changed, frames.matches(black_box(current)))
                },
                |out| *out == (false, keep),
            )
        },
    );
}

fn sample(label: &str, text: &str, model: Option<(&str, f64)>, expected: Option<&str>) {
    let prefix: String = text.chars().take(512).collect();
    macro_rules! measure {
        ($detect:path) => {
            timed(
                || {
                    let mut sample = None;
                    let code = $detect(black_box(text), |s| {
                        sample = Some((s.as_ptr(), s.len()));
                        black_box(model).map(|(id, score)| (id.to_owned(), score))
                    });
                    (code, sample)
                },
                |out| *out == (expected, model.map(|_| (text.as_ptr(), prefix.len()))),
            )
        };
    }
    #[cfg(compare)]
    pair(label, || measure!(old::detect), || measure!(detect));
    #[cfg(not(compare))]
    {
        let mut times = Vec::new();
        for i in 0..WARMUP + SAMPLES {
            let ns = measure!(detect);
            if i >= WARMUP {
                times.push(ns);
            }
        }
        println!("{label}  {}", stats(times));
    }
}

#[cfg(not(text_only))]
fn plans() {
    println!("p50/p95 ns · {SAMPLES} × {BATCH} · plan / 语言选择 / 語言選擇");
    plan("auto", &["auto"], &old::AUTO_VISION_LANGUAGES, true);
    plan("manual", &["ja-JP", "en-US"], &["ja-JP", "en-US"], false);
    #[cfg(compare)]
    {
        plan("en-US", &["en-US"], &["en-US"], false);
        plan("ja-JP", &["ja-JP"], &["ja-JP"], false);
        plan("es-ES", &["es-ES"], &["es-ES"], false);
        plan("Padded / 带空格 / 含空格", &[" ja-JP "], &["ja-JP"], false);
        plan(
            "zh-Hant+zh-Hans",
            &["zh-Hant", "zh-Hans"],
            &["zh-Hant", "zh-Hans"],
            false,
        );
        plan("ja+ja", &["ja-JP", "ja-JP"], &["ja-JP"], false);
        plan(
            "ja+unknown / 日文与未知项 / 日文與未知項",
            &["ja-JP", "xx"],
            &["ja-JP"],
            false,
        );
        let triple = ["ja-JP", "en-US", "ko-KR"];
        plan("ja+en+ko", &triple, &triple, false);
        plan(
            "8",
            &language::AUTO_VISION_LANGUAGES,
            &old::AUTO_VISION_LANGUAGES,
            false,
        );
        plan(
            "Legacy / 旧配置 / 舊設定",
            &[" xx ", " ko-KR ", "ko-KR", "ja-JP"],
            &["ko-KR", "ja-JP"],
            false,
        );
        plan(
            "Late auto / 末尾自动 / 末尾自動",
            &["zh-Hant", "en-US", "ja-JP", " Auto "],
            &old::AUTO_VISION_LANGUAGES,
            true,
        );
        pair_cycle();
        println!("Subtitle frames / 字幕帧 / 字幕幀");
        frame("auto", &["auto"], None);
        frame("ja", &["ja-JP"], None);
        frame("ja+en", &["ja-JP", "en-US"], None);
        frame("ja+en+ko", &triple, None);
        frame("8", &language::AUTO_VISION_LANGUAGES, None);
        frame("zh-Hant+zh-Hans", &["zh-Hant", "zh-Hans"], None);
        frame(
            "Legacy / 旧配置 / 舊設定",
            &["en-US", "  ja-JP  ", "ko-KR"],
            None,
        );
        frame(
            "Switch / 切换语言 / 切換語言",
            &["en-US", "zh-Hans"],
            Some(&["en-US", "zh-Hant"]),
        );
        frame(
            "Same hints / 提示不变 / 提示不變",
            &["en-US", "old-code1", "ja-JP"],
            Some(&["en-US", "old-Xode1", "ja-JP"]),
        );
    }
}

fn main() {
    #[cfg(not(text_only))]
    if !cfg!(multi_round) {
        plans();
    }
    #[cfg(any(text_only, multi_round))]
    println!("p50/p95 ns · {SAMPLES} × {BATCH}");
    println!("Simulated model / 模拟模型 / 模擬模型");
    sample("ja", "今日の天気は晴れです。", None, Some("ja-JP"));
    sample("ko", "지금 몇 시입니까?", None, Some("ko-KR"));
    sample(
        "fr",
        "Bonjour le monde !",
        Some(("fr", 0.91)),
        Some("fr-FR"),
    );
    #[cfg(any(compare, text_only))]
    {
        sample(
            "ASCII-8k",
            &"Text".repeat(2000),
            Some(("en", 0.95)),
            Some("en-US"),
        );
        sample("0–9", &"0123456789".repeat(80), None, None);
        sample(
            "ASCII-late",
            &format!("{}A bCd!", "123.45 ".repeat(72)),
            Some(("en", 0.82)),
            Some("en-US"),
        );
        sample(
            "zh",
            "這是一段中文文字。",
            Some(("zh-Hant", 0.94)),
            Some("zh-Hant"),
        );
        sample("es", "¡Buenos días!", Some(("es", 0.88)), Some("es-ES"));
        sample(
            "zh+ASCII",
            &"本月共收到二十份新的申請，已完成 12 份。\n".repeat(30),
            Some(("zh-Hant", 0.90)),
            Some("zh-Hant"),
        );
        sample(
            "ja-long",
            &"今日は雨です。明日は晴れるでしょう。".repeat(32),
            None,
            Some("ja-JP"),
        );
        sample(
            "ko-long",
            &"지금 몇 시입니까? ".repeat(50),
            None,
            Some("ko-KR"),
        );
        sample(
            "ja+ASCII",
            &"第3話「カメラの使い方」12:30 公開です。\n".repeat(24),
            None,
            Some("ja-JP"),
        );
        sample(
            "zh+quotes",
            &"【公告】《第二章》已更新，請查看「說明」。".repeat(26),
            Some(("zh-Hant", 0.94)),
            Some("zh-Hant"),
        );
        // A conflicting script at character 512 vetoes the direct Japanese result.
        sample(
            "ja+ko@512",
            &format!("{}한あ", "あ".repeat(511)),
            Some(("ja", 0.69)),
            None,
        );
        sample(
            "UTF-8",
            &"Un café près du marché 🌐. ".repeat(24),
            Some(("fr", 0.91)),
            Some("fr-FR"),
        );
        sample(
            "de+ASCII",
            &"Öffnungszeiten für Gäste: täglich von 8 bis 18 Uhr.\n".repeat(12),
            Some(("de", 0.89)),
            Some("de-DE"),
        );
        sample(
            "es-long",
            &"¿Dónde está la estación? A dos kilómetros de aquí. ".repeat(12),
            Some(("es", 0.87)),
            Some("es-ES"),
        );
        sample("zh+fr", &"中文說明 café\n".repeat(60), None, None);
        // The fourth letter is a ligature at the sample boundary.
        sample(
            "fr@512",
            &format!("abc{}œ漢", "×÷".repeat(254)),
            Some(("fr", 0.90)),
            Some("fr-FR"),
        );
    }
    #[cfg(multi_round)]
    {
        // Punctuation consumes slots too. The conflicting syllable is out of range.
        sample(
            "ja+ko@513",
            &format!("{}한", "「カナ」".repeat(128)),
            None,
            Some("ja-JP"),
        );
        sample(
            "ASCII+ja",
            &"1. 「ひらがな」とカタカナの説明です。\n".repeat(30),
            None,
            Some("ja-JP"),
        );
        // U+3007 is alphabetic, bringing Japanese evidence below 70%.
        sample("ja+U3007", "かな漢字漢字漢〇abc", None, None);
        sample(
            "zh+UTF-8@512",
            &format!("{}🌐한", "漢".repeat(511)),
            Some(("zh-Hant", 0.92)),
            Some("zh-Hant"),
        );
    }
    #[cfg(any(ten, eleven, twelve))]
    {
        sample(
            "zh+codes",
            &"第12页 功能已启用，状态 OK。\n".repeat(32),
            Some(("zh-Hans", 0.90)),
            Some("zh-Hans"),
        );
        // The final accent dilutes the Han share from 7/10 to 7/11.
        sample(
            "zh+fr@512",
            &format!("漢字漢字漢字漢abc{}é漢", "，".repeat(501)),
            None,
            None,
        );
        sample(
            "zh+emoji",
            &"修复完成🌐，请查看第 3 条。\n".repeat(36),
            Some(("zh-Hans", 0.92)),
            Some("zh-Hans"),
        );
        sample(
            "es+digits",
            &"N.º 42: 18 °C mañana, 22 °C el miércoles.\n".repeat(14),
            Some(("es", 0.87)),
            Some("es-ES"),
        );
    }
    #[cfg(any(eleven, twelve))]
    {
        sample("ja+digits", "第12話「再会です」", None, Some("ja-JP"));
        sample("ja+latin", "字幕ですABC", None, None);
        // Hangul blocks a direct Japanese result. A weak model must still run.
        sample("ja+ko-short", "字幕です한", Some(("ja", 0.69)), None);
        sample(
            "zh+id",
            "訂單編號 A12",
            Some(("zh-Hant", 0.94)),
            Some("zh-Hant"),
        );
    }
    #[cfg(twelve)]
    {
        // Same mixed prefix. Move Hangul across the 512-scalar sample boundary.
        let head = "1かな".repeat(170);
        sample(
            "ASCII+ja+ko@512",
            &format!("{head}カ한ナ"),
            Some(("ja", 0.69)),
            None,
        );
        sample(
            "ASCII+ja+ko@513",
            &format!("{head}カナ한"),
            None,
            Some("ja-JP"),
        );
    }
    sample("mixed", "你好 hi", None, None);
    sample(
        "8k",
        &"漢字".repeat(4000),
        Some(("zh-Hant", 0.90)),
        Some("zh-Hant"),
    );
}
