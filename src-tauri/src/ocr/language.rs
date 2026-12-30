//! Keep the OCR request independent of the interface and translation languages.
use std::sync::Arc;

pub const AUTO_VISION_LANGUAGES: [&str; 8] = [
    "en-US", "zh-Hans", "zh-Hant", "ja-JP", "ko-KR", "fr-FR", "de-DE", "es-ES",
];

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub enum Languages {
    #[default]
    Auto,
    Single(&'static str),
    Pair([&'static str; 2]),
    Manual(Arc<[&'static str]>),
}

// Keep the full comparison at a fixed width even in size-optimized builds.
// All supported tags are either "en-US" sized or "zh-Hans" sized.
#[inline]
fn language_index(code: &str) -> Option<usize> {
    let find = |tag: &[u8]| {
        AUTO_VISION_LANGUAGES
            .iter()
            .position(|s| s.as_bytes() == tag)
    };
    let bytes = code.as_bytes();
    match bytes.len() {
        5 => find(&bytes[..5]),
        7 => find(&bytes[..7]),
        _ => None,
    }
}

enum Hint {
    Auto,
    Unknown,
    Known(usize),
}

// Keep canonical lookups in the pair and list paths even with opt-level=s.
#[inline(always)]
fn hint(item: &str) -> Hint {
    if let Some(i) = language_index(item) {
        return Hint::Known(i);
    }
    legacy_hint(item)
}

// Only called after an exact match failed. An unknown value is ignored,
// whereas an explicit auto setting overrides every other hint.
fn legacy_hint(item: &str) -> Hint {
    let code = item.trim();
    if code.eq_ignore_ascii_case("auto") {
        return Hint::Auto;
    }
    if code.len() == item.len() {
        return Hint::Unknown;
    }
    language_index(code).map_or(Hint::Unknown, Hint::Known)
}

impl Languages {
    // Snapshot the setting before handing the request to the blocking worker.
    pub fn resolve(configured: &[String]) -> Self {
        if let [code] = configured {
            if code == "auto" {
                return Self::Auto;
            }
            // A single unknown value also falls back to automatic detection.
            let index = language_index(code).or_else(|| language_index(code.trim()));
            return index.map_or(Self::Auto, |i| Self::Single(AUTO_VISION_LANGUAGES[i]));
        }
        if let [a, b] = configured {
            // A pair fits in the snapshot without a heap allocation or atomic clone.
            use Hint::{Auto, Known, Unknown};
            return match (hint(a), hint(b)) {
                (Auto, _) | (_, Auto) | (Unknown, Unknown) => Self::Auto,
                (Known(i), Known(j)) if i != j => {
                    Self::Pair([AUTO_VISION_LANGUAGES[i], AUTO_VISION_LANGUAGES[j]])
                }
                (Known(i), _) | (_, Known(i)) => Self::Single(AUTO_VISION_LANGUAGES[i]),
            };
        }
        // Only the first occurrence of each supported code can occupy a slot.
        let mut codes = [""; AUTO_VISION_LANGUAGES.len()];
        let mut len = 0;
        let mut seen = [false; AUTO_VISION_LANGUAGES.len()];
        for item in configured {
            let index = match hint(item) {
                Hint::Auto => return Self::Auto,
                Hint::Unknown => continue,
                Hint::Known(index) => index,
            };
            if !seen[index] {
                seen[index] = true;
                codes[len] = AUTO_VISION_LANGUAGES[index];
                len += 1;
            }
        }
        match &codes[..len] {
            [] => Self::Auto,
            &[only] => Self::Single(only),
            &[a, b] => Self::Pair([a, b]),
            list => Self::Manual(Arc::from(list)),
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
            Self::Single(code) => (std::slice::from_ref(code), false),
            Self::Pair(codes) => (codes, false),
            Self::Manual(codes) => (codes, false),
        }
    }
}

/// One subtitle session. Keep the exact setting for invalidation and share
/// the resolved order with workers even if preferences change mid-frame.
#[derive(Default)]
pub struct FrameLanguages {
    configured: Vec<String>,
    resolved: Languages,
}

impl FrameLanguages {
    #[inline]
    pub fn matches(&self, configured: &[String]) -> bool {
        if self.configured.len() != configured.len() {
            return false;
        }
        for (i, (saved, current)) in self.configured.iter().zip(configured).enumerate() {
            let (a, b) = (saved.as_bytes(), current.as_bytes());
            let len = a.len();
            if len != b.len() {
                return false;
            }
            // Two four-byte comparisons cover every byte of "auto" and the
            // Vision tags. Compare the remaining list normally for other sizes.
            if !(4..=8).contains(&len) {
                return self.configured[i..] == configured[i..];
            }
            if a[..4] != b[..4] || a[len - 4..] != b[len - 4..] {
                return false;
            }
        }
        true
    }

    pub fn refresh(&mut self, configured: &[String]) -> bool {
        if self.matches(configured) {
            return false;
        }
        configured.clone_into(&mut self.configured);
        self.resolved = Languages::resolve(configured);
        true
    }

    pub fn snapshot(&self) -> Languages {
        self.resolved.clone()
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

const SAMPLE_LIMIT: usize = 512;

fn has_four_ascii_letters(prefix: &[u8]) -> bool {
    let mut letters = 0;
    let (words, tail) = prefix.as_chunks::<8>();
    for word in words {
        // All ASCII letters have bit 6 set. Skip digits, spaces and most
        // punctuation in bulk. Bytes like '@' still need the exact test.
        if u64::from_ne_bytes(*word) & 0x4040_4040_4040_4040 == 0 {
            continue;
        }
        for byte in word {
            letters += usize::from(byte.is_ascii_alphabetic());
            if letters == 4 {
                return true;
            }
        }
    }
    tail.iter()
        .filter(|c| c.is_ascii_alphabetic())
        .nth(3 - letters)
        .is_some()
}

// On a UTF-8 boundary, U+4E00..9FFF runs from E4 B8 80 through E9 BF BF.
#[inline]
fn common_han(first: u8, second: u8) -> bool {
    (0xe4b8..=0xe9bf).contains(&u16::from_be_bytes([first, second]))
}

// Last two bytes of U+3041..3096 and U+30A1..30FA after a leading E3.
#[inline]
fn common_kana(code: u16) -> bool {
    matches!(code, 0x8181..=0x8296 | 0x82a1..=0x83ba)
}

/// Number of consumed scalars (three bytes each), Han and kana counts.
/// Inline the first scan even for size-optimized builds with short labels.
#[inline(always)]
fn cjk_prefix(text: &str) -> (usize, i32, i32) {
    let mut han = 0;
    let mut kana = 0;
    // In a valid str, E3..E9 always starts a three-byte scalar. Consume
    // only the common Han/kana prefix, stopping BEFORE the first other scalar.
    // For E3 the last two bytes sort in code point order, even across rows.
    // Bound this scan once. The byte cap may split a later four-byte scalar,
    // so only the number of complete matches can locate the suffix in text.
    let mut remaining = &text.as_bytes()[..text.len().min(3 * SAMPLE_LIMIT)];
    let mut count = 0;
    while let [first, second, third, tail @ ..] = remaining {
        match first {
            0xe3 => match u16::from_be_bytes([*second, *third]) {
                code if common_kana(code) => kana += 1,
                // U+3001, U+3002 and U+3008..301F still occupy sample slots.
                0x8081 | 0x8082 | 0x8088..=0x809f => {}
                _ => break,
            },
            _ if common_han(*first, *second) => han += 1,
            _ => break,
        }
        remaining = tail;
        count += 1;
    }
    (count, han, kana)
}

/// Continue on a UTF-8 boundary after the CJK run. Return the remaining
/// bytes and total counts of scalars, Han, kana and other letters.
/// Leave unknown scalars and tails shorter than three bytes to chars().
#[inline(never)]
fn mixed_prefix(
    mut bytes: &[u8],
    mut count: usize,
    mut han: i32,
    mut kana: i32,
) -> (&[u8], usize, i32, i32, i32) {
    let mut other = 0;

    while let [first, second, third, tail @ ..] = bytes {
        if count == SAMPLE_LIMIT {
            break;
        }
        if *first < 128 {
            other += i32::from(first.is_ascii_alphabetic());
            bytes = &bytes[1..];
        } else if common_han(*first, *second) {
            han += 1;
            bytes = tail;
        } else if matches!(first, 0xc2 | 0xc3) {
            // Latin-1. U+0080..00BF contains only three letters (ª, µ, º).
            // U+00C0..00FF contains only two non-letters (×, ÷).
            other += i32::from(if *first == 0xc2 {
                matches!(*second, 0xaa | 0xb5 | 0xba)
            } else {
                !matches!(*second, 0x97 | 0xb7)
            });
            bytes = &bytes[2..];
        } else if *first == 0xe3 && common_kana(u16::from_be_bytes([*second, *third])) {
            kana += 1;
            bytes = tail;
        } else if matches!(
            (*first, *second, *third),
            (0xe3, 0x80, 0x81 | 0x82 | 0x88..=0x9f) | (0xef, 0xbc, 0x81 | 0x8c | 0x9f)
        ) {
            // The same CJK punctuation as above, plus ！ ， and ？.
            bytes = tail;
        } else {
            break;
        }
        count += 1;
    }
    (bytes, count, han, kana, other)
}

/// Limit work on a large capture. Never infer English from digits, an empty
/// string or just the fact that a string contains Latin letters.
pub fn detect(
    text: &str,
    model: impl FnOnce(&str) -> Option<(String, f64)>,
) -> Option<&'static str> {
    let prefix = &text.as_bytes()[..text.len().min(SAMPLE_LIMIT)];
    if prefix.is_ascii() {
        // Four letters suffice for the model gate on an all-ASCII sample.
        if !has_four_ascii_letters(prefix) {
            return None;
        }
        return candidate(model(&text[..prefix.len()]));
    }
    let (count, han, kana) = cjk_prefix(text);
    let bytes = &text.as_bytes()[count * 3..];
    // For short labels the extra scan costs more than decoding the suffix.
    let (bytes, count, mut han, mut kana, mut other) = if bytes.len() >= 32 {
        mixed_prefix(bytes, count, han, kana)
    } else {
        (bytes, count, han, kana, 0)
    };
    let mut hangul = 0;
    // Each step consumed a complete scalar. Use the untouched suffix to
    // locate both the fallback and the end of the borrowed model sample.
    let mut chars = text[text.len() - bytes.len()..].chars();
    for _ in count..SAMPLE_LIMIT {
        let Some(c) = chars.next() else { break };
        if ('\u{4e00}'..='\u{9fff}').contains(&c) {
            han += 1;
            continue;
        }
        if ('\u{ac00}'..='\u{d7a3}').contains(&c) {
            hangul += 1;
            continue;
        }
        if ('\u{3001}'..='\u{30fa}').contains(&c) {
            match c {
                '\u{3041}'..='\u{3096}' | '\u{30a1}'..='\u{30fa}' => kana += 1,
                '、' | '。' | '\u{3008}'..='\u{301f}' => {}
                // U+3007 is alphabetic, outside both the Han and kana ranges.
                '〇' => other += 1,
                _ => other += i32::from(c.is_alphabetic()),
            }
            continue;
        }
        if c.is_ascii() {
            other += i32::from(c.is_ascii_alphabetic());
            continue;
        }
        match c {
            '\u{3400}'..='\u{4dbf}' | '\u{f900}'..='\u{faff}' => han += 1,
            '\u{31f0}'..='\u{31ff}' | '\u{ff66}'..='\u{ff9d}' => kana += 1,
            '\u{1100}'..='\u{11ff}' | '\u{3131}'..='\u{318e}' => hangul += 1,
            // Skip CJK punctuation and the only two non-letters in the Latin
            // range below. Match × and ÷ before counting U+00C0 through U+024F.
            '，' | '！' | '？' | '×' | '÷' => {}
            '\u{00c0}'..='\u{024f}' => other += 1,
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
    candidate(model(&text[..text.len() - chars.as_str().len()]))
}

fn candidate(result: Option<(String, f64)>) -> Option<&'static str> {
    let (code, score) = result?;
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
    fn every_vision_tag_resolves_exactly_and_as_a_legacy_single() {
        for (index, tag) in AUTO_VISION_LANGUAGES.into_iter().enumerate() {
            assert_eq!(language_index(tag), Some(index));
            for input in [tag.to_owned(), format!("\u{3000}{tag}\t")] {
                assert_eq!(Languages::resolve(&[input]), Languages::Single(tag));
            }
            for i in 0..tag.len() {
                let mut invalid = tag.to_owned();
                invalid.replace_range(i..=i, "_");
                assert_eq!(language_index(&invalid), None);
                assert!(Languages::resolve(&[invalid]).automatic());
            }
        }
    }

    #[test]
    fn manual_codes_require_full_case_sensitive_matches() {
        let mut input = strings(&[
            "en-US!", "ja-jp", "zh-Han", "zh-Hansx", "日本a", "éabc", " en-US ", "zh-Hant",
            "zh-Hans", "zh-Hant ", "en-US",
        ]);
        let request = Languages::resolve(&input);
        let (tags, detect) = request.plan(|| panic!("unexpected support query"));
        assert_eq!(tags, ["en-US", "zh-Hant", "zh-Hans"]);
        assert!(!detect);
        input.push("\u{3000}aUtO\n".into());
        assert!(Languages::resolve(&input).automatic());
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
    fn ordered_pairs_are_inline_even_after_normalization() {
        for a in AUTO_VISION_LANGUAGES {
            for b in AUTO_VISION_LANGUAGES {
                let request = Languages::resolve(&strings(&[a, b]));
                let legacy = strings(&["unknown", &format!(" {a}\t"), a, b, b]);
                assert_eq!(Languages::resolve(&legacy), request);
                let (hints, detect) = request.plan(|| panic!("manual pair queried Vision"));
                assert!(!detect);
                if a == b {
                    assert_eq!(request, Languages::Single(a));
                    assert_eq!(hints, [a]);
                } else {
                    assert_eq!(request, Languages::Pair([a, b]));
                    assert_eq!(hints, [a, b]);
                }
            }
        }
    }

    #[test]
    fn two_settings_still_honor_auto_and_filter_unknown_codes() {
        assert!(Languages::resolve(&strings(&["unknown", " ja-jp "])).automatic());
        for other in ["auto", " AuTo\n", "\u{3000}AUTO"] {
            for pair in [[other, "ja-JP"], ["ja-JP", other]] {
                assert!(Languages::resolve(&strings(&pair)).automatic());
            }
        }
        for other in ["", "en-us", "en-USx", "日本語"] {
            for pair in [[other, "ja-JP"], ["ja-JP", other]] {
                assert_eq!(
                    Languages::resolve(&strings(&pair)),
                    Languages::Single("ja-JP")
                );
            }
        }
        let padded = strings(&[" zh-Hant", "zh-Hans\u{3000}"]);
        assert_eq!(
            Languages::resolve(&padded),
            Languages::Pair(["zh-Hant", "zh-Hans"])
        );
    }

    #[test]
    fn full_manual_list_still_honors_late_auto() {
        let mut config = strings(&AUTO_VISION_LANGUAGES);
        config.reverse();
        config.extend(strings(&["unknown", "en-US", " es-ES "]));
        let manual = Languages::resolve(&config);
        let (codes, detect) = manual.plan(|| panic!("manual request queried Vision"));
        assert!(!detect);
        assert!(codes
            .iter()
            .copied()
            .eq(AUTO_VISION_LANGUAGES.into_iter().rev()));
        config.push(" Auto ".into());
        assert!(Languages::resolve(&config).automatic());
    }

    #[test]
    fn frame_snapshots_survive_switches_and_reordering() {
        let mut frames = FrameLanguages::default();
        let auto = strings(&["auto"]);
        let first = strings(&["ja-JP", "en-US"]);
        let reversed = strings(&["en-US", "ja-JP"]);
        assert!(frames.refresh(&auto));
        assert!(frames.snapshot().automatic());
        assert!(frames.refresh(&first));
        let pending = frames.snapshot();
        assert!(!frames.refresh(&first));
        assert!(frames.matches(&first));
        assert!(!frames.matches(&reversed));
        assert!(frames.refresh(&reversed));
        assert!(!frames.matches(&first));
        let support = Support::new(3, true, None);
        assert_eq!(pending.plan(|| &support), (&["ja-JP", "en-US"][..], false));
        assert_eq!(
            frames.snapshot().plan(|| &support),
            (&["en-US", "ja-JP"][..], false)
        );
        assert!(frames.refresh(&strings(&["ko-KR"])));
        assert_eq!(frames.snapshot().plan(|| &support), (&["ko-KR"][..], false));
        assert!(frames.refresh(&[]));
        assert!(!frames.refresh(&[]));
        assert!(frames.snapshot().automatic());
    }

    #[test]
    fn frame_invalidation_uses_exact_configuration() {
        let mut frames = FrameLanguages::default();
        assert!(frames.refresh(&strings(&["en-US"])));
        let before = frames.snapshot();
        assert!(frames.refresh(&strings(&["en-US", "en-US"])));
        assert_eq!(frames.snapshot(), before);
    }

    #[test]
    fn frame_matches_every_byte_and_checks_the_entire_list() {
        let mut frames = FrameLanguages::default();
        for len in 0..=16 {
            let saved = vec!["ja-JP".to_owned(), "x".repeat(len), "zh-Hans".to_owned()];
            assert!(frames.refresh(&saved));
            assert!(frames.matches(&saved));
            assert!(!frames.matches(&saved[..2]));
            for i in 0..len {
                let mut changed = saved.clone();
                changed[1].replace_range(i..=i, "y");
                assert!(!frames.matches(&changed));
            }
            let mut changed = saved.clone();
            changed[1].push('x');
            assert!(!frames.matches(&changed));
            changed[1].pop();
            changed[2] = "zh-Hant".into();
            assert!(!frames.matches(&changed));
        }
    }

    #[test]
    fn equivalent_hints_still_invalidate_a_pending_frame() {
        let mut frames = FrameLanguages::default();
        let first = strings(&["en-US", "日本", "  ja-JP  "]);
        let second = strings(&["en-US", "日文", "  ja-JP  "]);
        let third = strings(&["en-US", "日文", "\t ja-JP  "]);
        assert!(frames.refresh(&first));
        let pending = frames.snapshot();
        assert_eq!(pending, Languages::Pair(["en-US", "ja-JP"]));
        for next in [&second, &third] {
            assert!(!frames.matches(next));
            assert!(frames.refresh(next));
            assert_eq!(frames.snapshot(), pending);
            assert!(!frames.refresh(next));
        }
        assert!(!frames.matches(&first));
    }

    #[test]
    fn switching_between_inline_and_shared_snapshots_preserves_pending_requests() {
        let mut frames = FrameLanguages::default();
        let pair = strings(&["fr-FR", "en-US"]);
        let triple = strings(&["fr-FR", "en-US", "es-ES"]);
        assert!(frames.refresh(&pair));
        let pending_pair = frames.snapshot();
        assert!(frames.refresh(&triple));
        let pending_triple = frames.snapshot();
        assert!(!frames.refresh(&triple));
        assert!(matches!(
            (&pending_triple, frames.snapshot()),
            (Languages::Manual(first), Languages::Manual(next)) if Arc::ptr_eq(first, &next)
        ));
        assert!(frames.refresh(&strings(&["fr-FR", "en-US", "fr-FR"])));
        assert!(!frames.matches(&pair));
        assert_eq!(frames.snapshot(), pending_pair);
        assert!(frames.refresh(&pair));
        assert!(frames.refresh(&strings(&["auto"])));
        assert!(frames.snapshot().automatic());
        assert_eq!(pending_pair, Languages::Pair(["fr-FR", "en-US"]));
        let (tags, detect) = pending_triple.plan(|| panic!("manual request queried Vision"));
        assert_eq!(tags, ["fr-FR", "en-US", "es-ES"]);
        assert!(!detect);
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

    #[test]
    fn latin_letters_match_unicode_at_the_model_gate() {
        for c in '\u{00bf}'..='\u{0250}' {
            let text = format!("aBc{c}");
            let detected = detect(&text, |sample| {
                assert_eq!(sample, text);
                Some(("de".into(), 0.70))
            });
            assert_eq!(detected, c.is_alphabetic().then_some("de-DE"), "{c:?}");
        }
    }

    #[test]
    fn latin_evidence_can_change_a_script_threshold() {
        for (prefix, direct) in [("かな漢字漢字漢", "ja-JP"), ("한국어한국어한", "ko-KR")]
        {
            for mark in ['×', '÷', 'À', 'œ', '\u{024f}'] {
                let text = format!("{prefix}aéß{mark}");
                let expected = (!mark.is_alphabetic()).then_some(direct);
                assert_eq!(
                    detect(&text, |_| panic!("unexpected model call")),
                    expected,
                    "{text}"
                );
            }
        }
    }

    #[test]
    fn fourth_latin_letter_must_be_inside_the_sample() {
        let prefix = format!("abc{}", "×÷".repeat(254));
        for last in ['×', '÷', 'œ', '\u{024f}'] {
            let text = format!("{prefix}{last}é漢");
            let detected = detect(&text, |sample| {
                assert_eq!(sample.as_ptr(), text.as_ptr());
                assert_eq!(sample, format!("{prefix}{last}"));
                Some(("fr".into(), 0.9))
            });
            assert_eq!(detected, last.is_alphabetic().then_some("fr-FR"));
        }
    }

    #[test]
    fn cjk_brackets_and_quotes_do_not_change_script_evidence() {
        for mark in '\u{3008}'..='\u{301f}' {
            assert!(!mark.is_alphabetic());
            let text = format!("{mark}カヺ{mark}");
            assert_eq!(
                detect(&text, |_| panic!("unexpected model call")),
                Some("ja-JP")
            );
        }
        // The ideographic zero immediately before the range is alphabetic.
        assert_eq!(detect("カナ〇", |_| panic!("unexpected model call")), None);
        assert_eq!(
            detect("【한글】", |_| panic!("unexpected model call")),
            Some("ko-KR")
        );
    }

    #[test]
    fn katakana_boundaries_and_quotes_preserve_script_counts() {
        for (text, expected) in [
            ("「ァヺ」", Some("ja-JP")),
            ("「ㇰカ」", Some("ja-JP")),
            ("「カﾃ」", Some("ja-JP")),
            ("゠カ・", None),
            ("カナー", None), // The long vowel mark counts as another alphabetic character.
            ("カナ한", None),
        ] {
            assert_eq!(
                detect(text, |_| panic!("unexpected model call")),
                expected,
                "{text}"
            );
        }
    }

    #[test]
    fn three_byte_prefix_agrees_with_the_scalar_path() {
        // Spaces skip the CJK run and reach the mixed scan. A globe forces the scalar fallback.
        // Neither adds evidence, and these probes are below the sample limit.
        // Probe the entire E3..E9 range, including gaps and the adjacent blocks.
        let classify = |text: &str| {
            detect(text, |sample| {
                assert_eq!(sample, text);
                Some(("fr".into(), 0.9))
            })
        };
        let spaces = " ".repeat(32);
        for c in '\u{2fff}'..='\u{a000}' {
            for tail in ["あ", "字", "abc"] {
                let text = format!("{c}{tail}");
                let scalar = classify(&format!("🌐{text}"));
                assert_eq!(classify(&text), scalar, "{c:?} {tail}");
                assert_eq!(classify(&format!("{spaces}{text}")), scalar, "{c:?} {tail}");
            }
        }
    }

    #[test]
    fn mixed_prefix_counts_ascii_and_latin1_at_scalar_boundaries() {
        for c in '\0'..='\u{ff}' {
            let text = format!("{c}漢🌐");
            assert_eq!(
                mixed_prefix(text.as_bytes(), 3, 2, 1),
                ("🌐".as_bytes(), 5, 3, 1, i32::from(c.is_alphabetic())),
                "{c:?}"
            );
        }
        for tail in ["a", "ab", "é", "œabc", "〇。", "한", "ー", "🌐"] {
            let text = format!("A詞，12é。！？「あカ」{tail}");
            assert_eq!(
                mixed_prefix(text.as_bytes(), 0, 0, 0),
                (tail.as_bytes(), 13, 1, 2, 2),
                "{tail}"
            );
        }
    }

    #[test]
    fn mixed_prefix_shares_the_budget_with_both_other_scans() {
        let head = "漢字漢字漢字漢";
        let start = format!("{head}abc{}", "，".repeat(501));
        for (last, expected) in [
            ("×", Some("zh-Hans")),
            ("é", None),
            ("〇", None),
            ("🌐", Some("zh-Hans")),
        ] {
            let prefix = format!("{start}{last}");
            let text = format!("{prefix}é漢");
            let (remaining, count, han, kana, other) =
                mixed_prefix(&text.as_bytes()[head.len()..], 7, 7, 0);
            let fast = matches!(last, "×" | "é");
            assert_eq!(
                remaining,
                if fast {
                    "é漢".as_bytes()
                } else {
                    &text.as_bytes()[start.len()..]
                }
            );
            assert_eq!(
                (count, han, kana, other),
                (511 + usize::from(fast), 7, 0, 3 + i32::from(last == "é"))
            );
            let mut called = false;
            let result = detect(&text, |sample| {
                called = true;
                assert_eq!(sample.as_ptr(), text.as_ptr());
                assert_eq!(sample, prefix);
                Some(("zh-Hans".into(), 0.70))
            });
            assert_eq!((result, called), (expected, expected.is_some()));
        }
    }

    #[test]
    fn mixed_scan_cutoff_preserves_short_labels_and_model_calls() {
        for width in 30..=34 {
            for (last, expected) in [("é", Some("fr-FR")), ("÷", None)] {
                let text = format!("abc{}{last}", " ".repeat(width - 5));
                assert_eq!(text.len(), width);
                let mut called = false;
                let found = detect(&text, |sample| {
                    called = true;
                    assert_eq!(sample, text);
                    Some(("fr".into(), 0.90))
                });
                assert_eq!((found, called), (expected, expected.is_some()));
            }
        }
    }

    #[test]
    fn mixed_kana_uses_the_last_sample_slot_before_hangul() {
        let head = format!("{}カ", "1かな".repeat(170));
        for (end, expected, calls_model) in [("한ナ", None, true), ("ナ한", Some("ja-JP"), false)]
        {
            let text = format!("{head}{end}");
            let mut called = false;
            let result = detect(&text, |sample| {
                called = true;
                assert_eq!(sample.as_ptr(), text.as_ptr());
                assert_eq!(sample, format!("{head}한"));
                Some(("ja".into(), 0.69))
            });
            assert_eq!((result, called), (expected, calls_model));
        }
    }

    #[test]
    fn kana_before_and_after_ascii_share_the_same_evidence() {
        // One initial kana, one digit and eight Han. Only a second kana in
        // slot 512 should skip the model. The trailing kana is out of range.
        let head = format!("あ1漢字漢字漢字漢字{}", "，".repeat(501));
        for last in [
            'ぁ', 'ゖ', 'ァ', 'ヺ', 'ㇰ', 'ﾃ', '゠', '・', 'ー', '〇', '🌐',
        ] {
            let prefix = format!("{head}{last}");
            let text = format!("{prefix}カ");
            let kana = matches!(last, 'ぁ' | 'ゖ' | 'ァ' | 'ヺ' | 'ㇰ' | 'ﾃ');
            let result = detect(&text, |sample| {
                assert!(!kana);
                assert_eq!(sample.as_ptr(), text.as_ptr());
                assert_eq!(sample, prefix);
                Some(("zh-Hant".into(), 0.70))
            });
            assert_eq!(
                result,
                Some(if kana { "ja-JP" } else { "zh-Hant" }),
                "{last}"
            );
        }
    }

    #[test]
    fn mixed_width_fallback_preserves_every_prefix_length() {
        for n in 0..SAMPLE_LIMIT {
            let han = "漢".repeat(n);
            let rest = "字".repeat(SAMPLE_LIMIT - n - 1);
            for mark in ["A", "œ", "〇", "한", "🌐"] {
                let prefix = format!("{han}{mark}{rest}");
                let text = format!("{prefix}あい");
                let found = detect(&text, |sample| {
                    assert_eq!(sample.as_ptr(), text.as_ptr());
                    assert_eq!(sample, prefix);
                    Some(("zh-Hant".into(), 0.70))
                });
                assert_eq!(found, Some("zh-Hant"));
            }
        }
    }

    #[test]
    fn punctuation_in_the_fast_prefix_uses_the_same_budget() {
        let prefix = format!("「あ」{}", "。".repeat(SAMPLE_LIMIT - 4));
        assert_eq!(
            cjk_prefix(&format!("{prefix}한あ")),
            (SAMPLE_LIMIT - 1, 0, 1)
        );
        assert_eq!(cjk_prefix(&format!("{prefix}漢あ")), (SAMPLE_LIMIT, 1, 1));
        for (last, expected) in [("、", None), ("ヺ", Some("ja-JP"))] {
            let text = format!("{prefix}{last}あ");
            assert_eq!(detect(&text, |_| panic!("unexpected model call")), expected);
        }
    }

    #[test]
    fn byte_cap_may_split_a_four_byte_scalar_but_not_the_model_sample() {
        for n in [SAMPLE_LIMIT - 1, SAMPLE_LIMIT, SAMPLE_LIMIT + 1] {
            let text = format!("{}🌐漢", "漢".repeat(n));
            let count = n.min(SAMPLE_LIMIT);
            assert_eq!(cjk_prefix(&text), (count, count as i32, 0));
            let expected: String = text.chars().take(SAMPLE_LIMIT).collect();
            assert_eq!(
                detect(&text, |sample| {
                    assert_eq!(sample.as_ptr(), text.as_ptr());
                    assert_eq!(sample, expected);
                    Some(("zh-Hant".into(), 0.70))
                }),
                Some("zh-Hant")
            );
        }
    }

    #[test]
    fn ideographic_zero_counts_as_another_letter_inside_the_sample() {
        // Seven Japanese letters out of ten are just enough for a direct result.
        let start = "かな漢字漢字漢abc";
        // With seven CJK letters at the front and a three-byte zero at the
        // end, n = 35 and 36 leave 31 and 32 bytes for the suffix scan.
        for n in [10, 35, 36, SAMPLE_LIMIT - 1, SAMPLE_LIMIT] {
            let text = format!("{start}{}〇", " ".repeat(n - start.chars().count()));
            assert_eq!(
                detect(&text, |_| panic!("unexpected model call")),
                (n == SAMPLE_LIMIT).then_some("ja-JP")
            );
        }
        // As the fourth letter it must also open the model gate.
        for text in ["〇abc", "abc〇"] {
            assert_eq!(
                detect(text, |sample| {
                    assert_eq!(sample, text);
                    Some(("en".into(), 0.70))
                }),
                Some("en-US")
            );
        }
    }

    #[test]
    fn last_scalar_can_veto_direct_detection_and_must_reach_the_model() {
        let prefix = "カ".repeat(SAMPLE_LIMIT - 1);
        for (last, expected) in [("한", Some("ko-KR")), ("カ", Some("ja-JP"))] {
            let sample = format!("{prefix}{last}");
            let text = format!("{sample}한");
            let result = detect(&text, |s| {
                assert_eq!(s, sample);
                Some(("ko".into(), 0.70))
            });
            assert_eq!(result, expected);
        }
    }

    #[test]
    fn model_prefix_ends_after_the_last_complete_scalar() {
        let prefix = format!("é{}", "a".repeat(SAMPLE_LIMIT - 2));
        for last in ["x", "é", "漢", "🌐"] {
            let sample = format!("{prefix}{last}");
            for tail in ["", "短", "🌐extra"] {
                let text = format!("{sample}{tail}");
                assert_eq!(
                    detect(&text, |s| {
                        assert_eq!(s.as_ptr(), text.as_ptr());
                        assert_eq!(s, sample);
                        Some(("fr".into(), 0.90))
                    }),
                    Some("fr-FR")
                );
            }
        }
    }

    #[test]
    fn ascii_gate_checks_every_byte_in_full_words_and_tails() {
        for byte in 0u8..=127 {
            for position in 8..24 {
                // Three letters in the first word. Only a fourth can open the gate.
                let mut input = *b"a1B.2z-3 456.789 012.345";
                input[position] = byte;
                for len in [position + 1, input.len()] {
                    assert_eq!(
                        has_four_ascii_letters(&input[..len]),
                        byte.is_ascii_alphabetic(),
                        "byte {byte}, position {position}, length {len}"
                    );
                }
            }
        }
    }

    #[test]
    fn sparse_letters_cross_words_without_counting_punctuation() {
        let prefix = format!("{}A@___[Z]{}b", "0.0 ".repeat(60), "12345678".repeat(32));
        assert_eq!(detect(&prefix, |_| panic!("only three letters")), None);
        let sample = format!("{prefix}......d");
        assert_eq!(sample.len(), SAMPLE_LIMIT);
        assert_eq!(
            detect(&format!("{sample}かな"), |s| {
                assert_eq!(s, sample);
                Some(("de".to_owned(), 0.70))
            }),
            Some("de-DE")
        );
    }

    #[test]
    fn common_and_extended_scripts_share_counts_until_the_sample_limit() {
        for (pair, extra, expected) in [
            ("ぁヿ", "한", None),
            ("ゖﾃ", "한", Some("ja-JP")),
            ("ぁㇰ", "한", Some("ja-JP")),
            ("가ㄱ", "あ", Some("ko-KR")),
            ("힣ᄀ", "あ", Some("ko-KR")),
        ] {
            let text = format!("{}{pair}{extra}", "🌐".repeat(SAMPLE_LIMIT - 2));
            assert_eq!(detect(&text, |_| panic!("unexpected model call")), expected);
        }
    }

    #[test]
    fn ascii_evidence_and_model_input_stop_at_the_same_boundary() {
        let prefix = format!("A1b!C{}", "0".repeat(506));
        let short = format!("{prefix}9dかな");
        assert_eq!(detect(&short, |_| panic!("only three letters")), None);
        for last in ["Z", "é", "𐐀"] {
            let sample = format!("{prefix}{last}");
            assert_eq!(sample.chars().count(), 512);
            let text = format!("{sample}かな");
            assert_eq!(
                detect(&text, |s| {
                    assert_eq!(s, sample);
                    Some(("en".into(), 0.70))
                }),
                Some("en-US")
            );
        }
    }

    #[test]
    fn script_thresholds_still_count_all_letters_in_the_sample() {
        for (text, expected) in [
            ("あい漢字漢字漢abc", Some("ja-JP")),
            ("あい漢字漢字abcd", None),
            ("한국어한국어한abc", Some("ko-KR")),
            ("한국어한국어abcd", None),
        ] {
            assert_eq!(detect(text, |_| panic!("unexpected model call")), expected);
        }
    }
}
