//! A local, target-specific TSV dictionary. No application state or network I/O.
use std::borrow::Cow;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::ops::Range;
use std::path::Path;

const MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_ROWS: usize = 200_000;
const MAX_TERM: usize = 128;
const MAX_DEFINITION: usize = 8192;
const TARGETS: [&str; 5] = ["zh-CN", "zh-TW", "en", "ja", "ko"];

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
    entries: [HashMap<String, Range<usize>>; TARGETS.len()],
    // One contiguous buffer instead of a second heap allocation per headword.
    definitions: String,
    count: usize,
}

fn target_slot(target: &str) -> Option<usize> {
    TARGETS.iter().position(|&lang| lang == target)
}

// Input is already trimmed. Keep non-English scripts and punctuation intact.
// Canonical terms borrow the caller's bytes, including ordinary CJK text.
fn normalize(term: &str) -> Cow<'_, str> {
    let mut uppercase = false;
    let mut space = false;
    for c in term.chars() {
        if c == '’' || (c.is_whitespace() && (c != ' ' || space)) {
            let mut out = String::with_capacity(term.len());
            for word in term.split_whitespace() {
                if !out.is_empty() {
                    out.push(' ');
                }
                for ch in word.chars() {
                    out.push(if ch == '’' {
                        '\''
                    } else {
                        ch.to_ascii_lowercase()
                    });
                }
            }
            return Cow::Owned(out);
        }
        uppercase |= c.is_ascii_uppercase();
        space = c == ' ';
    }
    if uppercase {
        Cow::Owned(term.to_ascii_lowercase())
    } else {
        Cow::Borrowed(term)
    }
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
        let mut entries = std::array::from_fn(|_| HashMap::new());
        let mut definitions = String::with_capacity(text.len());
        let mut count = 0;
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        for (i, line) in text.lines().enumerate() {
            if line.trim().is_empty() || line.trim_start().starts_with('#') {
                continue;
            }
            if count == MAX_ROWS {
                return Err(LoadError::TooLarge);
            }
            let invalid = LoadError::Invalid(i + 1);
            let mut fields = line.split('\t').map(str::trim);
            let lang = fields.next().ok_or(invalid)?;
            let target = target_slot(lang).ok_or(invalid)?;
            let term = fields.next().ok_or(invalid)?;
            let definition = fields.next().ok_or(invalid)?;
            if fields.next().is_some()
                || term.is_empty()
                || term.len() > MAX_TERM
                || definition.is_empty()
                || definition.len() > MAX_DEFINITION
                || line.contains(|c: char| c.is_control() && c != '\t')
            {
                return Err(invalid);
            }
            // Match the headword + gloss layout consumed by Lexicon::add.
            let start = definitions.len();
            definitions.push_str(term);
            definitions.push('\n');
            definitions.push_str(definition);
            let key = normalize(term).into_owned();
            if entries[target]
                .insert(key, start..definitions.len())
                .is_some()
            {
                return Err(invalid);
            }
            count += 1;
        }
        if count == 0 {
            return Err(LoadError::Empty);
        }
        Ok(Self {
            entries,
            definitions,
            count,
        })
    }

    pub fn count(&self) -> usize {
        self.count
    }

    pub fn lookup(&self, target: &str, term: &str) -> Option<&str> {
        let map = &self.entries[target_slot(target)?];
        let term = term.trim();
        if term.is_empty() || term.len() > MAX_TERM {
            return None;
        }
        let range = map.get(normalize(term).as_ref())?;
        self.definitions.get(range.clone())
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
