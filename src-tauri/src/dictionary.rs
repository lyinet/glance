//! A local, target-specific TSV dictionary. No application state or network I/O.
use std::borrow::Borrow;
use std::collections::HashMap;
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::Read;
use std::ops::Range;
use std::path::Path;

const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ROWS: usize = 200_000;
const MAX_TERM: usize = 128;
const MAX_DEFINITION: usize = 8192;

#[derive(Debug, Copy, Clone, Eq, PartialEq)]
pub enum LoadError {
    Missing,
    Unreadable,
    TooLarge,
    Empty,
    Invalid(usize),
}

pub type Loaded = Result<Pack, LoadError>;

#[derive(Debug)]
pub struct Pack {
    entries: HashMap<Headword, Range<u32>>,
    targets: u8, // One bit per target_id present in this snapshot.
    // All display ranges fit in u32: the buffer is smaller than the 16 MiB TSV.
    definitions: String,
}

fn target_id(target: &str) -> Option<u8> {
    match target {
        "en" => Some(0),
        "zh-CN" => Some(1),
        "zh-TW" => Some(2),
        "ja" => Some(3),
        "ko" => Some(4),
        _ => None,
    }
}

// Keep short keys in the hash table. Lookup borrows bytes from either variant.
// On 64-bit builds the tag, length and 22 bytes still fit in 24 bytes.
// The first byte is the language ID, leaving 21 bytes for the normalized term.
const INLINE: usize = 22;

#[derive(Debug, Eq, PartialEq)]
enum Headword {
    Short { len: u8, bytes: [u8; INLINE] },
    Long(Box<[u8]>),
}

impl From<&[u8]> for Headword {
    fn from(key: &[u8]) -> Self {
        if key.len() > INLINE {
            return Self::Long(key.into());
        }
        let mut bytes = [0; INLINE];
        bytes[..key.len()].copy_from_slice(key);
        Self::Short {
            len: key.len() as u8,
            bytes,
        }
    }
}

impl Borrow<[u8]> for Headword {
    fn borrow(&self) -> &[u8] {
        match self {
            Self::Short { len, bytes } => &bytes[..*len as usize],
            Self::Long(bytes) => bytes,
        }
    }
}

impl Hash for Headword {
    fn hash<H: Hasher>(&self, state: &mut H) {
        // Hash by the same slice that lookup borrows.
        let bytes: &[u8] = self.borrow();
        bytes.hash(state);
    }
}

// Prefix the normalized term with a language ID so all targets share one index.
// Callers trim and bound the input. None of these substitutions expand UTF-8.
fn normalize<'a>(target: u8, term: &str, scratch: &'a mut [u8]) -> &'a [u8] {
    scratch[0] = target;
    let mut len = 1;
    // Decode only from the first non-ASCII byte, always a character boundary.
    for (i, b) in term.bytes().enumerate() {
        let folded = match b {
            b' ' | b'\t'..=b'\r' => b' ',
            0x80.. => return finish_unicode(&term[i..], scratch, len),
            _ => b.to_ascii_lowercase(),
        };
        if folded != b' ' || scratch[len - 1] != b' ' {
            scratch[len] = folded;
            len += 1;
        }
    }
    &scratch[..len]
}

// Whitespace can straddle the ASCII prefix and the Unicode suffix.
fn finish_unicode<'a>(term: &str, scratch: &'a mut [u8], mut len: usize) -> &'a [u8] {
    let mut space = scratch[len - 1] == b' ';
    for ch in term.chars() {
        let ch = if ch.is_whitespace() {
            if space {
                continue;
            }
            ' '
        } else if ch == '’' {
            '\''
        } else {
            ch.to_ascii_lowercase()
        };
        space = ch == ' ';
        if ch.is_ascii() {
            scratch[len] = ch as u8;
            len += 1;
        } else {
            len += ch.encode_utf8(&mut scratch[len..]).len();
        }
    }
    &scratch[..len]
}

// Printable ASCII at both ends rules out even Unicode whitespace there.
fn trimmed(s: &str) -> &str {
    let bytes = s.as_bytes();
    match (bytes.first(), bytes.last()) {
        (Some(b'!'..=b'~'), Some(b'!'..=b'~')) => s,
        _ => s.trim(),
    }
}

// Locate exactly two delimiters and check for controls in a single pass.
// UTF-8 encodes C1 controls as C2 80..9F. Tabs are ASCII boundaries.
fn fields(line: &str) -> Option<(&str, &str, &str)> {
    let mut tabs = [0; 2];
    let mut count = 0;
    for (i, b) in line.bytes().enumerate() {
        match b {
            b'\t' => {
                *tabs.get_mut(count)? = i;
                count += 1;
            }
            0..=31 | 127 => return None,
            0xc2 if matches!(line.as_bytes().get(i + 1), Some(0x80..=0x9f)) => return None,
            _ => {}
        }
    }
    if count != 2 {
        return None;
    }
    let [first, second] = tabs;
    Some((
        trimmed(&line[..first]),
        trimmed(&line[first + 1..second]),
        trimmed(&line[second + 1..]),
    ))
}

impl Pack {
    pub fn load(path: &Path) -> Loaded {
        // A named pipe must not stall a lookup. Bound reads even if the file grows.
        let meta = fs::symlink_metadata(path).map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => LoadError::Missing,
            _ => LoadError::Unreadable,
        })?;
        if !meta.is_file() {
            return Err(LoadError::Unreadable);
        }
        if meta.len() > MAX_BYTES {
            return Err(LoadError::TooLarge);
        }
        let mut bytes = Vec::with_capacity(meta.len() as usize + 1);
        File::open(path)
            .and_then(|f| f.take(MAX_BYTES + 1).read_to_end(&mut bytes))
            .map_err(|_| LoadError::Unreadable)?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(LoadError::TooLarge);
        }
        let text = std::str::from_utf8(&bytes).map_err(|_| LoadError::Unreadable)?;
        Self::parse(text)
    }

    fn parse(text: &str) -> Loaded {
        // A rough row-size hint avoids a counting pass. It never limits insertion.
        let mut entries = HashMap::with_capacity((text.len() / 32).min(MAX_ROWS));
        let mut targets = 0;
        let mut definitions = String::with_capacity(text.len());
        let mut scratch = [0; MAX_TERM + 1];
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        for (i, line) in text.lines().enumerate() {
            // Unpadded language codes cannot start a comment or blank line.
            if !matches!(line.as_bytes().first(), Some(b'a'..=b'z')) {
                let trimmed = line.trim_start();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
            }
            if entries.len() == MAX_ROWS {
                return Err(LoadError::TooLarge);
            }
            let invalid = LoadError::Invalid(i + 1);
            let (lang, term, definition) = fields(line).ok_or(invalid)?;
            let target = target_id(lang).ok_or(invalid)?;
            if term.is_empty()
                || term.len() > MAX_TERM
                || definition.is_empty()
                || definition.len() > MAX_DEFINITION
            {
                return Err(invalid);
            }
            targets |= 1 << target;
            // Match the headword + gloss layout consumed by Lexicon::add.
            let start = definitions.len();
            definitions.push_str(term);
            definitions.push('\n');
            definitions.push_str(definition);
            let key = Headword::from(normalize(target, term, &mut scratch));
            if entries
                .insert(key, start as u32..definitions.len() as u32)
                .is_some()
            {
                return Err(invalid);
            }
        }
        if entries.is_empty() {
            return Err(LoadError::Empty);
        }
        Ok(Self {
            entries,
            targets,
            definitions,
        })
    }

    pub fn count(&self) -> usize {
        self.entries.len()
    }

    pub fn lookup(&self, target: &str, term: &str) -> Option<&str> {
        let target = target_id(target)?;
        if self.targets & (1 << target) == 0 {
            return None;
        }
        let term = trimmed(term);
        if term.is_empty() || term.len() > MAX_TERM {
            return None;
        }
        // Size scratch by the input. A longer spelling can still normalize
        // to an inline key, and both variants borrow the same byte slice.
        let range = if term.len() < INLINE {
            self.entries.get(normalize(target, term, &mut [0; INLINE]))
        } else {
            self.entries
                .get(normalize(target, term, &mut [0; MAX_TERM + 1]))
        }?;
        self.definitions
            .get(range.start as usize..range.end as usize)
    }
}

/// Only Ok(None) permits the existing cache / provider path. Never feed a
/// local definition back into a provider cache, even after the pack changes.
pub fn resolve<'a>(
    loaded: &'a Loaded,
    target: &str,
    term: &str,
    offline_only: bool,
) -> Result<Option<&'a str>, &'static str> {
    match loaded {
        Ok(pack) => match pack.lookup(target, term) {
            None if offline_only => Err("dictionaryMiss"),
            hit => Ok(hit),
        },
        Err(LoadError::Missing) if offline_only => Err("dictionaryMissing"),
        Err(_) if offline_only => Err("dictionaryInvalid"),
        Err(_) => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_is_exact_and_terms_handle_ocr_spacing_and_case() {
        let pack = Pack::parse(concat!(
            "\u{feff}# dictionary\r\n\n",
            "zh-CN\tDon't  Panic\tv. 别慌\r\n",
            "zh-TW\tdon’t panic\t別慌\r\n",
            "en\t查词\t look up a word \n",
            "ja\tcat\t猫\nko\tcat\t고양이"
        ))
        .unwrap();
        assert_eq!(pack.count(), 5);
        assert_eq!(
            pack.lookup("zh-CN", " DON’T\u{a0}panic "),
            Some("Don't  Panic\nv. 别慌")
        );
        assert_eq!(
            pack.lookup("zh-TW", "don't  panic"),
            Some("don’t panic\n別慌")
        );
        assert_eq!(pack.lookup("en", "查词"), Some("查词\nlook up a word"));
        assert_eq!(pack.lookup("ja", "CAT"), Some("cat\n猫"));
        assert_eq!(pack.lookup("ko", "cat"), Some("cat\n고양이"));
        for (lang, term) in [
            ("en", "cat"),
            ("auto", "cat"),
            ("ja", "cats"),
            ("ja", ""),
            ("ja", "cat!"),
        ] {
            assert_eq!(pack.lookup(lang, term), None);
        }
    }

    #[test]
    fn normalized_keys_cross_inline_boundary_without_changing_display_or_target() {
        // The stored spelling and the query can need differently sized buffers.
        for len in [15, 16, INLINE - 1, INLINE, MAX_TERM - 2] {
            let tail = "a".repeat(len - "查 ".len());
            let term = format!("查\u{3000}{}", tail.to_ascii_uppercase());
            let query = format!("查 {tail}");
            let text = format!("zh-CN\t{term}\t简\nzh-TW\t{term}\t繁");
            let pack = Pack::parse(&text).unwrap();
            assert_eq!(pack.count(), 2);
            for key in pack.entries.keys() {
                assert_eq!(matches!(key, Headword::Short { .. }), len < INLINE);
            }
            for (target, gloss) in [("zh-CN", "简"), ("zh-TW", "繁")] {
                let expected = format!("{term}\n{gloss}");
                assert_eq!(pack.lookup(target, &query), Some(expected.as_str()));
                assert_eq!(pack.lookup(target, &term), Some(expected.as_str()));
            }
            assert_eq!(pack.lookup("en", &query), None);
            assert_eq!(pack.lookup("zh-CN", &format!("{query}\0")), None);
            let duplicate = format!("{text}\nzh-CN\t{query}\tx");
            assert_eq!(Pack::parse(&duplicate).unwrap_err(), LoadError::Invalid(3));
        }
    }

    #[test]
    fn each_target_subset_preserves_hits_and_strict_misses() {
        let langs = ["en", "zh-CN", "zh-TW", "ja", "ko"];
        for mask in 1..1 << langs.len() {
            let mut text = String::new();
            for (i, lang) in langs.iter().enumerate() {
                if mask & (1 << i) != 0 {
                    text.push_str(&format!("{lang}\tTerm\t{lang}\n"));
                }
            }
            let loaded = Pack::parse(&text);
            for (i, lang) in langs.iter().enumerate() {
                let display = format!("Term\n{lang}");
                let expected = (mask & (1 << i) != 0).then_some(display.as_str());
                assert_eq!(resolve(&loaded, lang, "TERM", false), Ok(expected));
                assert_eq!(
                    resolve(&loaded, lang, "TERM", true),
                    expected.map(Some).ok_or("dictionaryMiss")
                );
                assert_eq!(resolve(&loaded, lang, "miss", true), Err("dictionaryMiss"));
            }
        }
    }

    #[test]
    fn whitespace_runs_cross_the_ascii_prefix_without_changing_the_display() {
        let loaded = Pack::parse(" \u{3000}en\t  A  \u{2003}B’s\u{a0}\t  example \u{3000}");
        for space in [
            ' ', '\t', '\n', '\u{b}', '\u{c}', '\r', '\u{85}', '\u{3000}',
        ] {
            for gap in [format!("{space}\u{a0}"), format!("\u{a0}{space}")] {
                let query = format!("{space}a{gap}b'S{space}");
                assert_eq!(
                    resolve(&loaded, "en", &query, true),
                    Ok(Some("A  \u{2003}B’s\nexample"))
                );
            }
        }
    }

    #[test]
    fn delimiters_controls_and_unicode_whitespace_keep_tsv_semantics() {
        for code in 0..=0xffu8 {
            let ch = char::from(code);
            if ch.is_control() && ch != '\t' {
                assert!(fields(&format!("en\ta{ch}b\tx")).is_none(), "{code}");
            }
        }
        for malformed in ["", "en", "en\ta", "en\ta\tb\t", "en\ta\tb\tc"] {
            assert!(fields(malformed).is_none());
        }
        let text = "\u{feff}  # sample\r\n\u{3000}en\t A\u{a0}B \t\u{a1}sí!\u{3000}\r\n";
        let pack = Pack::parse(text).unwrap();
        assert_eq!(pack.lookup("en", "a\u{85}B"), Some("A\u{a0}B\n¡sí!"));
    }

    #[test]
    fn normalize_matches_reference_for_mixed_scripts_and_maximum_lengths() {
        let mut scratch = [0; MAX_TERM + 1];
        for unit in [
            "A",
            "Z ’",
            "’\u{a0}B",
            "Ä\u{3000}\t I",
            "日🦀文",
            "a\u{b}\r\nB",
        ] {
            for repeats in 1..=MAX_TERM / unit.len() {
                let input = unit.repeat(repeats);
                let expected = input
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .replace('’', "'")
                    .to_ascii_lowercase();
                let key = normalize(4, input.trim(), &mut scratch);
                assert_eq!(key[0], 4);
                assert_eq!(&key[1..], expected.as_bytes());
            }
        }
    }

    #[test]
    fn reject_the_whole_pack_and_report_physical_line_without_contents() {
        for line in [
            "zh-CN\t\tmissing",
            "zh-CN\tword\t  ",
            "en\tword",
            "en\tword\textra\tx",
            "auto\tword\tbad",
            "en\tword\tz\0",
            "en\tNew  York\tduplicate",
        ] {
            let text = format!("# test\r\n\r\nen\tnew york\tcity\r\n{line}");
            assert_eq!(Pack::parse(&text).unwrap_err(), LoadError::Invalid(4));
        }
        assert_eq!(
            Pack::parse("\u{feff} # comment\n\t\n").unwrap_err(),
            LoadError::Empty
        );
    }

    #[test]
    fn byte_limits_have_inclusive_boundaries() {
        let term = "a".repeat(MAX_TERM);
        let definition = "字".repeat(MAX_DEFINITION / 3);
        let row = format!("en\t{term}\t{definition}ab");
        let pack = Pack::parse(&row).unwrap();
        assert!(pack.lookup("en", &term).is_some());
        assert!(pack.lookup("en", &format!("{term}a")).is_none());
        assert_eq!(
            Pack::parse(&format!("{row}c")).unwrap_err(),
            LoadError::Invalid(1)
        );
        assert_eq!(
            Pack::parse(&format!("en\t{term}a\tx")).unwrap_err(),
            LoadError::Invalid(1)
        );
    }

    #[test]
    fn entry_limit_counts_entries_not_comments() {
        use std::fmt::Write;
        let mut text = String::from("# sample\n\n");
        for n in 0..MAX_ROWS {
            writeln!(text, "en\tword{n}\tvalue").unwrap();
        }
        assert_eq!(Pack::parse(&text).unwrap().count(), MAX_ROWS);
        text.push_str("en\textra\tvalue");
        assert_eq!(Pack::parse(&text).unwrap_err(), LoadError::TooLarge);
    }

    #[test]
    fn strict_misses_and_errors_never_signal_provider_fallback() {
        let loaded = Pack::parse("zh-CN\tsky\tn. 天空");
        for strict in [false, true] {
            assert_eq!(
                resolve(&loaded, "zh-CN", "sky", strict),
                Ok(Some("sky\nn. 天空"))
            );
        }
        assert_eq!(resolve(&loaded, "en", "sky", false), Ok(None));
        assert_eq!(resolve(&loaded, "en", "sky", true), Err("dictionaryMiss"));
        for reason in [
            LoadError::Missing,
            LoadError::Unreadable,
            LoadError::TooLarge,
            LoadError::Empty,
            LoadError::Invalid(10),
        ] {
            let expected = if reason == LoadError::Missing {
                "dictionaryMissing"
            } else {
                "dictionaryInvalid"
            };
            assert_eq!(resolve(&Err(reason), "en", "sky", true), Err(expected));
            assert_eq!(resolve(&Err(reason), "en", "sky", false), Ok(None));
        }
    }

    #[test]
    fn read_only_local_files_and_snapshot_replacement() {
        // Use a newly created test directory, never HOME or installed packs.
        let dir = std::env::current_dir()
            .unwrap()
            .join(format!("dictionary-test-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("synthetic.tsv");
        assert_eq!(Pack::load(&dir).unwrap_err(), LoadError::Unreadable);
        assert_eq!(Pack::load(&path).unwrap_err(), LoadError::Missing);
        fs::write(&path, [0xff]).unwrap();
        assert_eq!(Pack::load(&path).unwrap_err(), LoadError::Unreadable);
        File::create(&path).unwrap().set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(Pack::load(&path).unwrap_err(), LoadError::TooLarge);
        fs::write(&path, "en\tterm\tfirst").unwrap();
        let snapshot = Pack::load(&path).unwrap();
        fs::write(&path, "en\tterm\tsecond").unwrap();
        assert_eq!(
            Pack::load(&path).unwrap().lookup("en", "term"),
            Some("term\nsecond")
        );
        fs::remove_file(&path).unwrap();
        fs::remove_dir(dir).unwrap();
        assert_eq!(snapshot.lookup("en", "term"), Some("term\nfirst"));
    }
}
