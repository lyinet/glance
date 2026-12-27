//! Keep the OCR request independent of the interface and translation languages.
pub const AUTO_VISION_LANGUAGES: [&str; 8] = [
    "en-US", "zh-Hans", "zh-Hant", "ja-JP", "ko-KR", "fr-FR", "de-DE", "es-ES",
];

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Languages {
    #[default]
    Auto,
    Manual(Vec<&'static str>),
}

impl Languages {
    // Snapshot the setting before handing the request to the blocking worker.
    pub fn resolve(configured: &[String]) -> Self {
        let mut codes = Vec::new();
        for item in configured {
            let code = item.trim();
            if code.eq_ignore_ascii_case("auto") {
                return Self::Auto;
            }
            if let Some(&known) = AUTO_VISION_LANGUAGES.iter().find(|&&s| s == code) {
                if !codes.contains(&known) {
                    codes.push(known);
                }
            }
        }
        if codes.is_empty() {
            Self::Auto
        } else {
            Self::Manual(codes)
        }
    }

    pub fn automatic(&self) -> bool {
        matches!(self, Self::Auto)
    }

    pub fn plan<'a>(&'a self, support: impl FnOnce() -> &'a Support) -> (&'a [&'static str], bool) {
        match self {
            Self::Auto => {
                let support = support();
                (&support.hints, support.detect)
            }
            Self::Manual(codes) => (codes, false),
        }
    }
}

/// The process uses one Vision request type, revision and recognition level.
/// Only the automatic setting should ever consult this list.
#[derive(Debug)]
pub struct Support {
    hints: Vec<&'static str>,
    detect: bool,
}

impl Support {
    pub fn new(revision: usize, has_selector: bool, supported: Option<&[String]>) -> Self {
        let hints = AUTO_VISION_LANGUAGES
            .into_iter()
            .filter(|&code| match supported {
                Some(list) => list.iter().any(|s| s.eq_ignore_ascii_case(code)),
                // Older Vision cannot enumerate languages on a configured request.
                None if revision < 2 => code == "en-US",
                None if revision == 2 => !matches!(code, "ja-JP" | "ko-KR"),
                None => true,
            })
            .collect();
        Self {
            hints,
            detect: revision >= 3 && has_selector,
        }
    }
}

/// Limit work on a large capture. Never infer English from digits, an empty
/// string or just the fact that a string contains Latin letters.
pub fn detect(
    text: &str,
    model: impl FnOnce(&str) -> Option<(String, f64)>,
) -> Option<&'static str> {
    let mut han = 0;
    let mut kana = 0;
    let mut hangul = 0;
    let mut other = 0;
    let mut end = 0;
    for (i, c) in text.char_indices().take(512) {
        end = i + c.len_utf8();
        match c {
            '\u{3400}'..='\u{4dbf}' | '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' => han += 1,
            '\u{3041}'..='\u{3096}'
            | '\u{30a1}'..='\u{30fa}'
            | '\u{31f0}'..='\u{31ff}'
            | '\u{ff66}'..='\u{ff9d}' => kana += 1,
            '\u{ac00}'..='\u{d7a3}' | '\u{1100}'..='\u{11ff}' | '\u{3131}'..='\u{318e}' => {
                hangul += 1
            }
            _ if c.is_alphabetic() => other += 1,
            _ => {}
        }
    }
    let total = han + kana + hangul + other;
    if total < 2 {
        return None;
    }
    // A stray kana or Hangul glyph must not override a mixed paragraph.
    if kana >= 2 && kana * 10 >= total && (kana + han) * 10 >= total * 7 && hangul == 0 {
        return Some("ja-JP");
    }
    if hangul >= 2 && hangul * 10 >= total * 7 && kana == 0 {
        return Some("ko-KR");
    }
    if (total < 4 && other == total) || (other.max(han + kana).max(hangul) * 10 < total * 7) {
        return None;
    }
    let (code, score) = model(&text[..end])?;
    if !(0.70..=1.0).contains(&score) {
        return None;
    }
    match code.as_str() {
        "en" => Some("en-US"),
        "fr" => Some("fr-FR"),
        "de" => Some("de-DE"),
        "es" => Some("es-ES"),
        "zh-Hans" => Some("zh-Hans"),
        "zh-Hant" => Some("zh-Hant"),
        "ja" => Some("ja-JP"),
        "ko" => Some("ko-KR"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn auto_is_the_default_and_overrides_manual_hints() {
        for input in [&[][..], &[" "], &["xx"], &["ja-JP", " AUTO "]] {
            assert_eq!(Languages::resolve(&strings(input)), Languages::Auto);
        }
        let support = Support::new(3, true, None);
        assert_eq!(
            Languages::Auto.plan(|| &support),
            (&AUTO_VISION_LANGUAGES[..], true)
        );
    }

    #[test]
    fn explicit_hints_override_detection_and_keep_order() {
        let l = Languages::resolve(&strings(&[" ja-JP ", "en-US", "ja-JP", "", "xx"]));
        assert!(!l.automatic());
        let support = Support::new(3, true, Some(&strings(&["de-DE"])));
        assert!(!l.plan(|| panic!("manual request queried Vision")).1);
        assert_eq!(l.plan(|| &support), (&["ja-JP", "en-US"][..], false));
        assert_eq!(
            Languages::resolve(&strings(&["zh-Hant"])).plan(|| &support),
            (&["zh-Hant"][..], false)
        );
    }

    #[test]
    fn auto_uses_supported_subset_in_stable_priority_order() {
        let listed = strings(&["de-DE", "it-IT", "ko-KR", "en-us", "de-DE"]);
        let support = Support::new(3, true, Some(&listed));
        assert_eq!(
            Languages::Auto.plan(|| &support),
            (&["en-US", "ko-KR", "de-DE"][..], true)
        );
        // No intersection: leave Vision's built-in languages alone.
        assert!(Support::new(4, true, Some(&[])).hints.is_empty());
    }

    #[test]
    fn fallback_requires_both_the_selector_and_revision_three() {
        assert_eq!(Support::new(1, false, None).hints, ["en-US"]);
        let old = Support::new(2, true, None);
        assert!(!old.detect);
        assert_eq!(
            old.hints,
            ["en-US", "zh-Hans", "zh-Hant", "fr-FR", "de-DE", "es-ES"]
        );
        assert!(!Support::new(3, false, None).detect);
        assert!(Support::new(4, true, None).detect);
    }

    #[test]
    fn clear_scripts_and_insufficient_evidence_skip_model() {
        for (s, expected) in [
            ("", None),
            ("123!? 💡", None),
            ("OK", None),
            ("字", None),
            ("你好 hi", None),
            ("한국 かな", None),
            ("今日の天気です", Some("ja-JP")),
            ("ﾃｽﾄ", Some("ja-JP")),
            ("안녕하세요!", Some("ko-KR")),
        ] {
            assert_eq!(
                detect(s, |_| panic!("unexpected model call")),
                expected,
                "{s}"
            );
        }
    }

    #[test]
    fn local_model_must_be_confident_and_supported() {
        for (s, id, expected) in [
            ("Bonjour le monde", "fr", "fr-FR"),
            ("Guten Morgen", "de", "de-DE"),
            ("Buenos días", "es", "es-ES"),
            ("Hello world", "en", "en-US"),
            ("简体中文", "zh-Hans", "zh-Hans"),
            ("繁體中文", "zh-Hant", "zh-Hant"),
            ("東京駅", "ja", "ja-JP"),
        ] {
            let model = |_: &str| Some((id.to_owned(), 0.9));
            assert_eq!(detect(s, model), Some(expected), "{s}");
        }
        for (code, score) in [("it", 0.99), ("de", 0.69), ("en", f64::NAN)] {
            assert_eq!(detect("sample", |_| Some((code.to_owned(), score))), None);
        }
        assert_eq!(detect("sample", |_| None), None);
    }

    #[test]
    fn weak_script_signals_defer_to_model() {
        for (text, result) in [
            ("Bonjour le monde の", "fr"),
            (
                "这是简体中文的截图，只有最后两个字符是日语假名かな",
                "zh-Hans",
            ),
        ] {
            let mut called = false;
            let detected = detect(text, |sample| {
                called = true;
                assert_eq!(sample, text);
                Some((result.into(), 0.7))
            });
            assert!(called);
            assert_eq!(
                detected,
                Some(if result == "fr" { "fr-FR" } else { "zh-Hans" })
            );
        }
    }

    #[test]
    fn sample_is_bounded_on_character_boundaries() {
        let text = format!("{}tail", "中🌐".repeat(300));
        detect(&text, |s| {
            assert_eq!(s, "中🌐".repeat(256));
            None
        });
    }
}
