//! Standalone wordbook exchange. No history, preferences or daily review totals.
use super::{
    csv_needs_prefix, interval, key, normalize_tags, now, Entry, Lexicon, Sighting, DEFAULT_EASE,
    IMPORT_APP_MAX, IMPORT_DEF_MAX, IMPORT_GLOSS_MAX, IMPORT_NOTE_MAX, IMPORT_SENTENCE_MAX,
    IMPORT_WORD_MAX, INTERVALS, MAX_BACKUP_BYTES, MAX_IMPORT_ENTRIES, MAX_SIGHTINGS, MAX_TAGS,
    MAX_TAG_LEN,
};
use serde::de::{SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::HashSet;
use std::fmt;
use std::path::{Path, PathBuf};
use std::time::Instant;

const FORMAT: &str = "glance-wordbook";
const VERSION: u32 = 1;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Invalid,
    Limit,
    Save,
    Export,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Report {
    pub added: usize,
    pub skipped: usize,
}

#[derive(Serialize)]
struct Output<'a> {
    format: &'static str,
    version: u32,
    entries: Vec<&'a Entry>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    format: String,
    version: u32,
    #[serde(deserialize_with = "read_entries")]
    entries: Vec<Entry>,
}

// Enforce the row count during decoding. A small JSON file can contain millions of {}.
fn read_entries<'de, D: Deserializer<'de>>(de: D) -> Result<Vec<Entry>, D::Error> {
    struct Entries;
    impl<'de> Visitor<'de> for Entries {
        type Value = Vec<Entry>;
        fn expecting(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
            out.write_str("wordbook entries")
        }
        fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Self::Value, A::Error> {
            let mut rows = Vec::new();
            while let Some(entry) = seq.next_element()? {
                rows.push(entry);
                if rows.len() > MAX_IMPORT_ENTRIES {
                    // Drain remaining values without allocating more entries. The
                    // caller returns the same localized limit error as for CSV.
                    while seq.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                    break;
                }
            }
            Ok(rows)
        }
    }
    de.deserialize_seq(Entries)
}

impl Lexicon {
    pub fn wordbook_json(&self) -> Result<Vec<u8>, Error> {
        if self.entries.len() > MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        let mut entries: Vec<_> = self.entries.values().collect();
        for e in &entries {
            validate(e)?;
        }
        entries.sort_unstable_by(|a, b| a.word.cmp(&b.word));
        let bytes = serde_json::to_vec(&Output {
            format: FORMAT,
            version: VERSION,
            entries,
        })
        .map_err(|_| Error::Export)?;
        if bytes.len() > MAX_BACKUP_BYTES {
            return Err(Error::Limit);
        }
        Ok(bytes)
    }

    pub fn export_json(&self, path: &Path) -> Result<PathBuf, Error> {
        crate::storage::atomic_write_unique(path, &self.wordbook_json()?, true)
            .map_err(|_| Error::Export)
    }
}

pub struct Batch {
    entries: Vec<Entry>,
    total: usize,
}

impl Batch {
    pub fn decode(content: &str) -> Result<Self, Error> {
        if content.len() > MAX_BACKUP_BYTES {
            return Err(Error::Limit);
        }
        let text = content.strip_prefix('\u{feff}').unwrap_or(content);
        let mut entries = if text.trim_start().starts_with('{') {
            let input: Input = serde_json::from_str(text).map_err(|_| Error::Invalid)?;
            if input.format != FORMAT || input.version != VERSION {
                return Err(Error::Invalid);
            }
            input.entries
        } else {
            parse_csv(text)?
        };
        let total = entries.len();
        if total > MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        let mut seen = HashSet::with_capacity(total);
        for e in &mut entries {
            validate(e)?;
            e.word = key(&e.word);
            if e.word.is_empty() || e.word.chars().count() > IMPORT_WORD_MAX {
                return Err(Error::Invalid);
            }
            e.tags = normalize_tags(&e.tags);
            e.migrate_schedule();
        }
        entries.retain(|e| seen.insert(e.word.clone()));
        Ok(Self { entries, total })
    }

    pub fn preview(&self, book: &Lexicon) -> Report {
        let added = self
            .entries
            .iter()
            .filter(|e| !book.entries.contains_key(&e.word))
            .count();
        Report {
            added,
            skipped: self.total - added,
        }
    }

    pub fn apply(mut self, book: &mut Lexicon) -> Result<Report, Error> {
        // Re-check under the caller's lock. Local edits made since preview always win.
        self.entries.retain(|e| !book.entries.contains_key(&e.word));
        let added = self.entries.len();
        if added > 0 {
            book.save_with(&self.entries).map_err(|_| Error::Save)?;
            book.entries
                .extend(self.entries.into_iter().map(|e| (e.word.clone(), e)));
            book.rebuild_index();
            book.dirty = false;
            book.last_flushed = Some(Instant::now());
        }
        Ok(Report {
            added,
            skipped: self.total - added,
        })
    }
}

// Reject invalid fields as a unit. Never truncate a word into another word's key.
fn validate(e: &Entry) -> Result<(), Error> {
    const LAST_SECOND: u64 = 253_402_300_799; // end of year 9999
    if e.word.trim().is_empty()
        || e.word.chars().any(char::is_control)
        || e.stage as usize > INTERVALS.len()
        || !e.ease.is_finite()
        || !e.interval_days.is_finite()
        || [e.added, e.last_seen, e.due]
            .into_iter()
            .any(|ts| ts > LAST_SECOND)
        || [e.encounters, e.reviews, e.echoes, e.lapses]
            .into_iter()
            .any(|n| n > i32::MAX as u32)
        || e.sightings.iter().any(|s| s.ts > LAST_SECOND)
    {
        return Err(Error::Invalid);
    }
    fn fits(s: &str, max: usize) -> bool {
        s.chars().take(max + 1).count() <= max && !s.contains('\0')
    }
    if !fits(&e.word, IMPORT_WORD_MAX)
        || !fits(&e.gloss, IMPORT_GLOSS_MAX)
        || !fits(&e.note, IMPORT_NOTE_MAX)
        || !fits(&e.definition, IMPORT_DEF_MAX)
        || e.tags.len() > MAX_TAGS || e.tags.iter().any(|tag| !fits(tag, MAX_TAG_LEN))
        || e.sightings.len() > MAX_SIGHTINGS
        // Native truncate() may append an ellipsis after the sentence limit.
        || e.sightings.iter().any(|s| !fits(&s.sentence, IMPORT_SENTENCE_MAX + 1) || !fits(&s.app, IMPORT_APP_MAX))
    {
        return Err(Error::Limit);
    }
    Ok(())
}

// A small strict reader for the two supported CSV schemas. Quoted cells may
// contain commas, doubled quotes and embedded line breaks. Reject ragged rows.
fn row(input: &mut &str) -> Result<Vec<String>, Error> {
    let mut cells = Vec::with_capacity(6);
    loop {
        if cells.len() == 6 {
            return Err(Error::Invalid);
        }
        let mut cell = String::new();
        if let Some(rest) = input.strip_prefix('"') {
            *input = rest;
            loop {
                let (part, rest) = input.split_once('"').ok_or(Error::Invalid)?;
                cell.push_str(part);
                if let Some(next) = rest.strip_prefix('"') {
                    cell.push('"');
                    *input = next;
                } else {
                    *input = rest;
                    break;
                }
            }
        } else {
            let n = input.find([',', '"', '\r', '\n']).unwrap_or(input.len());
            cell.push_str(&input[..n]);
            *input = &input[n..];
        }
        cells.push(cell);
        if let Some(rest) = input.strip_prefix(',') {
            *input = rest;
        } else if input.is_empty() {
            return Ok(cells);
        } else {
            *input = input
                .strip_prefix("\r\n")
                .or_else(|| input.strip_prefix(['\r', '\n']))
                .ok_or(Error::Invalid)?;
            return Ok(cells);
        }
    }
}

fn parse_csv(mut input: &str) -> Result<Vec<Entry>, Error> {
    let header = row(&mut input)?;
    let full = header
        == [
            "word",
            "meaning",
            "encounters",
            "context",
            "app",
            "definition",
        ];
    if !full && header != ["word", "meaning"] {
        return Err(Error::Invalid);
    }
    let ts = now();
    let mut entries = Vec::new();
    while !input.is_empty() {
        let mut fields = row(&mut input)?;
        if fields.len() == 1 && fields[0].is_empty() {
            continue;
        }
        if fields.len() != header.len() {
            return Err(Error::Invalid);
        }
        if entries.len() == MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        if full {
            for field in &mut fields {
                if field.strip_prefix('\'').is_some_and(csv_needs_prefix) {
                    field.remove(0);
                }
            }
        }
        let mut e = Entry {
            word: std::mem::take(&mut fields[0]),
            gloss: std::mem::take(&mut fields[1]),
            encounters: 1,
            added: ts,
            last_seen: ts,
            due: ts + interval(0),
            ease: DEFAULT_EASE,
            ..Entry::default()
        };
        if full {
            e.encounters = fields[2].parse().map_err(|_| Error::Invalid)?;
            if !fields[3].is_empty() {
                e.sightings.push(Sighting {
                    sentence: std::mem::take(&mut fields[3]),
                    app: std::mem::take(&mut fields[4]),
                    ts,
                });
            }
            e.definition = std::mem::take(&mut fields[5]);
        } else {
            e.definition = e.gloss.clone();
        }
        entries.push(e);
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn tmp() -> PathBuf {
        static N: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!(
            "glance-wordbook-{}-{}",
            std::process::id(),
            N.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        dir
    }

    fn package(entries: &str) -> String {
        format!(r#"{{"format":"glance-wordbook","version":1,"entries":[{entries}]}}"#)
    }

    #[test]
    fn standalone_json_round_trip_preserves_progress_but_not_review_totals() {
        let dir = tmp();
        let mut src = Lexicon::default();
        src.add_manual("Take off", "起飞", "Let's take off!", "Notebook")
            .unwrap();
        src.update_entry(
            "take off",
            "飛行",
            "note\n一",
            &["Travel".into()],
            true,
            false,
        )
        .unwrap();
        src.review("take off", true).unwrap();
        src.toggle_archive("take off").unwrap();
        src.add_manual("alpha", "first", "", "").unwrap();
        let encoded = src.wordbook_json().unwrap();
        let obj: serde_json::Value = serde_json::from_slice(&encoded).unwrap();
        assert_eq!(obj.as_object().unwrap().len(), 3);
        assert_eq!(obj["entries"][0]["word"], "alpha");
        let batch = Batch::decode(std::str::from_utf8(&encoded).unwrap()).unwrap();
        let path = dir.join("lexicon.json");
        let mut dst = Lexicon::load_at(path.clone());
        dst.daily_goal = 42;
        dst.best_streak = 18;
        dst.daily_counts.insert("2026-01-01".into(), 11);
        assert_eq!(
            batch.preview(&dst),
            Report {
                added: 2,
                skipped: 0
            }
        );
        assert!(!path.exists());
        assert_eq!(batch.apply(&mut dst).unwrap().added, 2);
        assert_eq!(encoded, dst.wordbook_json().unwrap());
        let mut after = Lexicon::load_at(path);
        assert_eq!(encoded, after.wordbook_json().unwrap());
        assert_eq!((after.daily_goal, after.best_streak), (42, 18));
        assert_eq!(after.daily_counts["2026-01-01"], 11);
        assert_eq!(after.scan("Planes take off.", "Test").len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn first_row_and_local_wins_even_if_book_changes_after_preview() {
        let csv = "\u{feff}word,meaning\r\n  Take   Off  ,A\r\ntake off,B\r\nhello,你好\r\n\r\n";
        let mut book = Lexicon::default();
        let batch = Batch::decode(csv).unwrap();
        assert_eq!(
            batch.preview(&book),
            Report {
                added: 2,
                skipped: 1
            }
        );
        assert!(book.entries.is_empty());
        book.add_manual("HELLO", "local", "", "").unwrap();
        assert_eq!(
            batch.apply(&mut book).unwrap(),
            Report {
                added: 1,
                skipped: 2
            }
        );
        assert_eq!(book.entries["take off"].gloss, "A");
        assert_eq!(book.entries["hello"].gloss, "local");
        assert_eq!(book.entries["hello"].encounters, 1);
        let before = book.wordbook_json().unwrap();
        book.dirty = true;
        assert_eq!(
            Batch::decode(csv).unwrap().apply(&mut book).unwrap(),
            Report {
                added: 0,
                skipped: 3
            }
        );
        assert!(book.dirty);
        assert_eq!(before, book.wordbook_json().unwrap());
    }

    #[test]
    fn csv_quoting_and_formula_prefixes_round_trip() {
        let dir = tmp();
        let mut book = Lexicon::default();
        book.add_manual(
            "Example",
            "一起, \"go\"\nnow",
            "Use \"example\", here.",
            "A,B",
        )
        .unwrap();
        book.add_manual("=one", "'+two", "@three", "-four").unwrap();
        book.entries.get_mut("example").unwrap().encounters = 7;
        let file = book.export_csv(&dir.join("sample.csv")).unwrap();
        let text = fs::read_to_string(file).unwrap();
        assert!(text.contains("\"'=one\""));
        let mut dest = Lexicon::default();
        Batch::decode(&text).unwrap().apply(&mut dest).unwrap();
        for (word, e) in &book.entries {
            let other = &dest.entries[word];
            assert_eq!(other.gloss, e.gloss);
            assert_eq!(other.definition, e.definition);
            assert_eq!(other.encounters, e.encounters);
            assert_eq!(other.sightings[0].sentence, e.sightings[0].sentence);
            assert_eq!(other.sightings[0].app, e.sightings[0].app);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn malformed_files_do_not_yield_a_partial_batch_or_echo_file_contents() {
        for input in [
            "",
            "word,meaning\nok,first\n,empty",
            "word,meaning\nok,first\nx",
            "word,meaning\nx,y,z",
            "word,meaning\nx,\"unclosed",
            "word,meaning\nx,\"ok\"extra",
            "word,meaning\nx,un\"quoted",
            "word,meaning,encounters,context,app,definition\nx,y,none,,,",
            "word,meaning,encounters,context,app,definition\nx,y,1,,,,",
            "front\tback",
            "[]",
            r#"{"app":"Glance","lexicon":[],"history":[]}"#,
            r#"{"format":"glance-wordbook","version":2,"entries":[]}"#,
            r#"{"format":"glance-wordbook","version":1,"entries":[],"history":[]}"#,
            &package(r#"{"word":"ok"},{"word":" "}"#),
            &package(r#"{"word":"x","stage":255}"#),
            &package(r#"{"word":"x","reviews":4294967295}"#),
            &package(r#"{"word":"x","added":18446744073709551615}"#),
            &package(r#"{"word":"x","word":"y"}"#),
        ] {
            assert!(matches!(Batch::decode(input), Err(Error::Invalid)));
        }
    }

    #[test]
    fn byte_row_and_field_limits_are_enforced_before_mutation() {
        assert!(matches!(
            Batch::decode(&"a".repeat(MAX_BACKUP_BYTES + 1)),
            Err(Error::Limit)
        ));
        let mut csv = format!("word,meaning\n{}", "x,y\n".repeat(MAX_IMPORT_ENTRIES));
        assert_eq!(Batch::decode(&csv).unwrap().total, MAX_IMPORT_ENTRIES);
        csv.push_str("x,y");
        assert!(matches!(Batch::decode(&csv), Err(Error::Limit)));
        let huge = package(&("{},".repeat(MAX_IMPORT_ENTRIES) + "{}"));
        assert!(matches!(Batch::decode(&huge), Err(Error::Limit)));
        let too_long = format!("word,meaning\n{},meaning", "字".repeat(IMPORT_WORD_MAX + 1));
        assert!(matches!(Batch::decode(&too_long), Err(Error::Limit)));
        let too_many =
            package(r#"{"word":"x","tags":["1","2","3","4","5","6","7","8","9","10","11"]}"#);
        assert!(matches!(Batch::decode(&too_many), Err(Error::Limit)));
    }

    #[test]
    fn write_failure_keeps_memory_index_and_pending_changes() {
        let dir = tmp();
        let path = dir.join("file");
        fs::write(&path, "intact").unwrap();
        let mut book = Lexicon::default();
        book.add_manual("old word", "kept", "", "").unwrap();
        book.dirty = true;
        book.persist = true;
        book.path = path.join("cannot-create.json");
        let index = book.phrase_index.clone();
        let before = book.wordbook_json().unwrap();
        let revision = book.focus_snapshot(None).revision;
        let result = Batch::decode("word,meaning\nnew word,another")
            .unwrap()
            .apply(&mut book);
        assert_eq!(result, Err(Error::Save));
        assert_eq!(book.wordbook_json().unwrap(), before);
        assert_eq!(book.phrase_index, index);
        assert!(book.focus_snapshot(Some(revision)).words.is_none());
        assert!(book.dirty);
        assert_eq!(fs::read_to_string(path).unwrap(), "intact");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn all_exports_are_private_and_preserve_existing_files() {
        let dir = tmp();
        let mut book = Lexicon::default();
        book.add_manual("Tea", "茶", "", "").unwrap();
        for ext in ["json", "csv", "tsv"] {
            let requested = dir.join(format!("book.{ext}"));
            fs::write(&requested, "previous").unwrap();
            let path = match ext {
                "json" => book.export_json(&requested).unwrap(),
                "csv" => book.export_csv(&requested).unwrap(),
                _ => book.export_tsv(&requested).unwrap(),
            };
            assert_eq!(path, dir.join(format!("book-2.{ext}")));
            assert_eq!(fs::read_to_string(requested).unwrap(), "previous");
            assert!(fs::read_to_string(&path).unwrap().contains("茶"));
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(
                    fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                    0o600
                );
            }
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
