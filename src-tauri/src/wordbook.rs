//! Standalone wordbook exchange. No history, preferences or daily review totals.
use super::{
    csv_needs_prefix, interval, normalize_tags, now, Entry, Lexicon, Sighting, DEFAULT_EASE,
    IMPORT_APP_MAX, IMPORT_DEF_MAX, IMPORT_GLOSS_MAX, IMPORT_NOTE_MAX, IMPORT_SENTENCE_MAX,
    IMPORT_WORD_MAX, INTERVALS, MAX_BACKUP_BYTES, MAX_IMPORT_ENTRIES, MAX_SIGHTINGS, MAX_TAGS,
    MAX_TAG_LEN,
};
use serde::de::{SeqAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::path::{Path, PathBuf};
use std::time::Instant;

#[path = "wordbook_backup.rs"]
pub mod backup;
#[path = "wordbook_imports.rs"]
pub mod imports;
#[path = "wordbook_merge.rs"]
pub mod merge;

const FORMAT: &str = "glance-wordbook";
const VERSION: u32 = 1;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Invalid,
    Limit,
    Expired,
    Save,
    Export,
    Empty,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Report {
    pub added: usize,
    pub skipped: usize,
}

#[derive(Debug, Serialize)]
pub struct Preview {
    pub id: Option<u64>,
    #[serde(flatten)]
    pub report: Report,
}

/// One slot for the wordbook window. Reserve it before decoding so a slow
/// preview cannot publish over a newer one. Never hold it while locking the book.
#[derive(Default)]
pub struct Pending {
    generation: u64,
    batch: Option<Batch>,
    table: Option<TableBatch>,
    merge: Option<merge::Plan>,
}

impl Pending {
    pub fn begin(&mut self) -> u64 {
        self.generation += 1;
        self.batch = None;
        self.table = None;
        self.merge = None;
        self.generation
    }

    pub fn finish(&mut self, id: u64, batch: Batch, report: Report) -> Result<Preview, Error> {
        if id != self.generation {
            return Err(Error::Expired);
        }
        let id = (report.added > 0).then_some(id);
        if id.is_some() {
            self.batch = Some(batch);
        }
        Ok(Preview { id, report })
    }

    /// Viewing another page must neither consume the ID nor re-parse the draft.
    pub fn paste_page(&self, id: u64, offset: usize) -> Result<Vec<Sample>, Error> {
        let batch = self
            .batch
            .as_ref()
            .filter(|b| id == self.generation && matches!(b.source, Source::Paste))
            .ok_or(Error::Expired)?;
        let entries = batch
            .entries
            .get(offset..)
            .filter(|s| !s.is_empty())
            .ok_or(Error::Invalid)?;
        Ok(paste_samples(entries))
    }

    /// Both confirmation and cancellation consume only the matching preview.
    pub fn take(&mut self, id: u64) -> Result<Batch, Error> {
        if id != self.generation {
            return Err(Error::Expired);
        }
        self.batch.take().ok_or(Error::Expired)
    }

    pub fn finish_table(&mut self, id: u64, batch: TableBatch) -> Result<FilePreview, Error> {
        if id != self.generation {
            return Err(Error::Expired);
        }
        let ready = batch.added > 0 || batch.merged > 0;
        let preview = FilePreview::Table {
            id: ready.then_some(id),
            added: batch.added,
            skipped: batch.valid - batch.added,
            table: TablePreview {
                format: batch.format,
                invalid: batch.invalid.len(),
                invalid_lines: batch.invalid.iter().copied().take(10).collect(),
                mergeable: batch.merged,
                samples: batch.samples.clone(),
            },
        };
        if ready {
            self.table = Some(batch);
        }
        Ok(preview)
    }

    pub fn take_import(&mut self, id: u64) -> Result<Import, Error> {
        if self.generation != id {
            return Err(Error::Expired);
        }
        match self.table.take() {
            Some(table) => Ok(Import::Table(table)),
            None => self.take(id).map(Import::Classic),
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum FilePreview {
    Classic(Preview),
    Table { id: Option<u64>, added: usize, skipped: usize, table: TablePreview },
}

#[derive(Debug, Serialize)]
pub struct TablePreview {
    format: &'static str,
    invalid: usize,
    invalid_lines: Vec<usize>,
    mergeable: usize,
    samples: Vec<FileSample>,
}

#[derive(Debug, Clone, Serialize)]
struct FileSample {
    line: usize,
    word: String,
    meaning: String,
    duplicate: bool,
    merge: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileReport {
    pub added: usize,
    pub skipped: usize,
    pub merged: usize,
    pub invalid: usize,
}

pub enum Import {
    Classic(Batch),
    Table(TableBatch),
}

impl Import {
    pub fn apply(self, book: &mut Lexicon, merge: bool) -> Result<FileReport, Error> {
        match self {
            Self::Table(table) => table.apply(book, merge),
            Self::Classic(batch) if !merge => {
                let invalid = batch.invalid;
                let report = batch.apply(book)?;
                Ok(FileReport { added: report.added, skipped: report.skipped, merged: 0, invalid })
            }
            Self::Classic(_) => Err(Error::Invalid),
        }
    }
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

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Source {
    Merge,
    Json,
    Csv,
    Tsv,
    Paste,
}

pub struct Batch {
    entries: Vec<Entry>,
    total: usize,
    invalid: usize,
    source: Source,
}

impl Batch {
    pub fn decode(content: &str) -> Result<Self, Error> {
        if content.len() > MAX_BACKUP_BYTES {
            return Err(Error::Limit);
        }
        let text = content.strip_prefix('\u{feff}').unwrap_or(content);
        let json = text.trim_start().starts_with('{');
        let mut entries = if json {
            let input: Input = serde_json::from_str(text).map_err(|_| Error::Invalid)?;
            if input.format != FORMAT || input.version != VERSION {
                return Err(Error::Invalid);
            }
            let mut entries = input.entries;
            if entries.len() > MAX_IMPORT_ENTRIES {
                return Err(Error::Limit);
            }
            for e in &mut entries {
                validate(e)?.normalize(&mut e.word)?;
                // Validation already bounded the count and scalar lengths.
                // Keep the owned tag strings from native exports when possible.
                if !e.tags.is_empty() && !tags_are_normalized(&e.tags) {
                    e.tags = normalize_tags(&e.tags);
                }
                e.migrate_schedule();
            }
            entries
        } else {
            parse_csv(text)?
        };
        let total = entries.len();
        // Strict order in either direction proves uniqueness only after
        // normalization. Keep the input order, including descending exports.
        if !entries.is_sorted_by(|a, b| a.word < b.word)
            && !entries.is_sorted_by(|a, b| a.word > b.word)
        {
            deduplicate(&mut entries);
        }
        Ok(Self {
            entries,
            total,
            invalid: 0,
            source: if json { Source::Json } else { Source::Csv },
        })
    }

    pub fn preview(&self, book: &Lexicon) -> Report {
        let added = if book.entries.is_empty() {
            self.entries.len()
        } else {
            self.entries
                .iter()
                .filter(|e| !book.entries.contains_key(&e.word))
                .count()
        };
        Report {
            added,
            skipped: self.total - added,
        }
    }

    fn exclude_existing(&mut self, book: &Lexicon) {
        if !book.entries.is_empty() {
            self.entries.retain(|e| !book.entries.contains_key(&e.word));
        }
    }

    pub fn apply(mut self, book: &mut Lexicon) -> Result<Report, Error> {
        // Re-check under the caller's lock. Local edits made since preview always win.
        self.exclude_existing(book);
        let added = self.entries.len();
        if added > 0 {
            // Only JSON carries timestamps. Start other review clocks on confirmation,
            // even if the preview has been open for a long time.
            if !matches!(self.source, Source::Json) {
                let ts = now();
                for entry in &mut self.entries {
                    entry.added = ts;
                    entry.last_seen = ts;
                    entry.due = ts + interval(0);
                    for sighting in &mut entry.sightings {
                        sighting.ts = ts;
                    }
                }
            }
            let counts = FileReport { added, skipped: self.total - added, merged: 0, invalid: self.invalid };
            book.save_import(self.source, counts, &self.entries, &[])?;
            book.index_import(&self.entries);
            // The exact number of new keys is known after the local check.
            book.entries.reserve(added);
            for entry in self.entries {
                book.entries.insert(entry.word.clone(), entry);
            }
            book.dirty = false;
            book.last_flushed = Some(Instant::now());
        }
        Ok(Report {
            added,
            skipped: self.total - added,
        })
    }
}

// Only called after validate. Fall back to whole-string lowercasing for
// case changes, including context-sensitive and expanding Unicode mappings.
fn tags_are_normalized(tags: &[String]) -> bool {
    tags.iter().enumerate().all(|(i, tag)| {
        !tag.is_empty()
            && tag.trim().len() == tag.len()
            && tag.chars().all(|c| {
                if c.is_ascii() {
                    !c.is_ascii_uppercase()
                } else {
                    is_uncased_cjk(c) || c.to_lowercase().eq([c])
                }
            })
            && !tags[..i].contains(tag)
    })
}

// Every row has passed validation, including any duplicates we discard here.
fn deduplicate(entries: &mut Vec<Entry>) {
    let mut seen = HashSet::with_capacity(entries.len());
    let mut duplicates = Vec::new();
    for (index, e) in entries.iter().enumerate() {
        if !seen.insert(e.word.as_str()) {
            duplicates.push(index);
        }
    }
    if !duplicates.is_empty() {
        let mut duplicates = duplicates.into_iter().peekable();
        let mut index = 0;
        entries.retain(|_| {
            let keep = duplicates.next_if_eq(&index).is_none();
            index += 1;
            keep
        });
    }
}

// These blocks need no case conversion, whitespace folding or control checks.
fn is_uncased_cjk(c: char) -> bool {
    matches!(
        c,
        '\u{3040}'..='\u{30ff}' // Hiragana and Katakana
        | '\u{3400}'..='\u{4dbf}' // CJK Extension A
        | '\u{4e00}'..='\u{9fff}' // CJK Unified Ideographs
        | '\u{ac00}'..='\u{d7a3}' // Hangul syllables
    )
}

struct WordShape {
    fold_spaces: bool,
    // Non-ASCII text outside these blocks may require whole-string casing.
    unicode_case: bool,
}

impl WordShape {
    fn normalize(self, word: &mut String) -> Result<(), Error> {
        if self.fold_spaces {
            // Match key() without collecting a Vec. Each gap needs at most one byte.
            let mut folded = String::with_capacity(word.len());
            for part in word.split_whitespace() {
                if !folded.is_empty() {
                    folded.push(' ');
                }
                folded.push_str(part);
            }
            *word = folded;
        }
        if self.unicode_case {
            // Keep whole-string context (e.g. final sigma) and check expansions.
            *word = word.to_lowercase();
            if !fits_length(word, IMPORT_WORD_MAX) {
                return Err(Error::Invalid);
            }
        } else {
            // Neither folding whitespace nor ASCII casing can increase the length.
            word.make_ascii_lowercase();
        }
        Ok(())
    }
}

// Classify case and spacing while checking for control characters.
fn word_shape(word: &str) -> Result<WordShape, Error> {
    let mut previous_space = true;
    let mut fold = false;
    let mut unicode_case = false;
    if word.is_ascii() {
        for b in word.bytes() {
            if b.is_ascii_control() {
                return Err(Error::Invalid);
            }
            let space = b == b' ';
            fold |= space && previous_space;
            previous_space = space;
        }
    } else {
        for c in word.chars() {
            if is_uncased_cjk(c) {
                previous_space = false;
                continue;
            }
            if c.is_control() {
                return Err(Error::Invalid);
            }
            let space = c.is_whitespace();
            unicode_case |= !space && !c.is_ascii();
            fold |= space && (previous_space || c != ' ');
            previous_space = space;
        }
    }
    if previous_space && word.trim().is_empty() {
        return Err(Error::Invalid);
    }
    Ok(WordShape {
        fold_spaces: fold || previous_space,
        unicode_case,
    })
}

fn fits_length(s: &str, max: usize) -> bool {
    s.len() <= max || (s.len() <= 4 * max && s.chars().count() <= max)
}

fn fits(s: &str, max: usize) -> bool {
    fits_length(s, max) && !s.contains('\0')
}

// The two-column reader supplies all other fields from known defaults
// and copies the gloss into the definition. Check that text only once.
fn validate_pair(word: &str, gloss: &str) -> Result<WordShape, Error> {
    let shape = word_shape(word)?;
    if !fits_length(word, IMPORT_WORD_MAX) || !fits(gloss, IMPORT_GLOSS_MAX.min(IMPORT_DEF_MAX)) {
        return Err(Error::Limit);
    }
    Ok(shape)
}

// Reject invalid fields as a unit. Never truncate a word into another word's key.
fn validate(e: &Entry) -> Result<WordShape, Error> {
    const LAST_SECOND: u64 = 253_402_300_799; // end of year 9999
    let shape = word_shape(&e.word)?;
    if e.stage as usize > INTERVALS.len()
        || !e.ease.is_finite()
        || !e.interval_days.is_finite()
        || [e.added, e.last_seen, e.due]
            .into_iter()
            .any(|ts| ts > LAST_SECOND)
        || [e.encounters, e.reviews, e.echoes, e.lapses, e.miss_streak]
            .into_iter()
            .any(|n| n > i32::MAX as u32)
        || e.sightings.iter().any(|s| s.ts > LAST_SECOND)
    {
        return Err(Error::Invalid);
    }
    // word_shape already rejected every control character, including NUL.
    if !fits_length(&e.word, IMPORT_WORD_MAX)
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
    Ok(shape)
}

// A small strict reader shared by CSV imports and mastered exports. Quoted cells may
// contain commas, doubled quotes and embedded line breaks. Reject ragged rows.
fn row(input: &mut &str, cells: &mut [String; 6], delimiter: u8) -> Result<usize, Error> {
    for (index, cell) in cells.iter_mut().enumerate() {
        cell.clear();
        if let Some(rest) = input.strip_prefix('"') {
            *input = rest;
            loop {
                let n = input.find('"').ok_or(Error::Invalid)?;
                let rest = &input[n + 1..];
                if let Some(next) = rest.strip_prefix('"') {
                    // Copy the literal quote together with its preceding text.
                    cell.push_str(&input[..=n]);
                    *input = next;
                } else {
                    cell.push_str(&input[..n]);
                    *input = rest;
                    break;
                }
            }
        } else {
            // All delimiters are ASCII, hence the split is on a UTF-8 boundary.
            let n = input
                .as_bytes()
                .iter()
                .position(|b| *b == delimiter || matches!(b, b'"' | b'\r' | b'\n'))
                .unwrap_or(input.len());
            cell.push_str(&input[..n]);
            *input = &input[n..];
        }
        // Only a delimiter may follow a closing quote. A quote in an
        // unquoted field also stops the scan above and fails here.
        match input.as_bytes().first() {
            Some(&b) if b == delimiter => {
                *input = &input[1..];
                continue;
            }
            Some(b'\r') => {
                *input = &input[1..];
                *input = input.strip_prefix('\n').unwrap_or(input);
            }
            Some(b'\n') => *input = &input[1..],
            None => {}
            _ => return Err(Error::Invalid),
        }
        return Ok(index + 1);
    }
    Err(Error::Invalid)
}

/// Check the UI snapshot without normalizing or re-encoding the bytes to be saved.
pub(super) fn valid_mastered_csv(csv: &str) -> bool {
    const HEADER: &str = "\u{feff}word,masteredAtUtc,meaning,note\r\n";
    let Some(mut input) = csv.strip_prefix(HEADER) else {
        return false;
    };
    if input.is_empty() {
        return false;
    }
    // A doubled quote followed by CRLF can occur inside a single multiline cell.
    let mut fields = [const { String::new() }; 6];
    while !input.is_empty() {
        let start = input;
        if !matches!(row(&mut input, &mut fields, b','), Ok(4)) || fields[0].trim().is_empty() {
            return false;
        }
        let record = &start[..start.len() - input.len()];
        if !record.starts_with('"') || !record.ends_with("\"\r\n") {
            return false;
        }
    }
    true
}

/// Check headerless rows produced by the mastered-word copy action without
/// normalizing or re-encoding the bytes to be saved.
pub(super) fn valid_mastered_csv_rows(csv: &str) -> bool {
    if csv.is_empty() || csv.starts_with('\u{feff}') {
        return false;
    }
    let mut input = csv;
    let mut fields = [const { String::new() }; 6];
    while !input.is_empty() {
        let start = input;
        if !matches!(row(&mut input, &mut fields, b','), Ok(4)) || fields[0].trim().is_empty() {
            return false;
        }
        let record = &start[..start.len() - input.len()];
        if !record.starts_with('"') || !record.ends_with("\"\r\n") {
            return false;
        }
    }
    true
}

fn csv_entry(word: String, gloss: String) -> Entry {
    Entry {
        word,
        gloss,
        encounters: 1,
        ease: DEFAULT_EASE,
        ..Entry::default()
    }
}

// Finish parsing first: malformed records and the row cap take
// precedence over field errors, even when an earlier row is invalid.
fn normalize_csv(entries: &mut [Entry], full: bool) -> Result<(), Error> {
    for e in entries {
        let shape = if full {
            validate(e)?
        } else {
            let shape = validate_pair(&e.word, &e.gloss)?;
            e.definition = e.gloss.clone();
            shape
        };
        shape.normalize(&mut e.word)?;
    }
    Ok(())
}

// Without quotes, a record can't span lines. Splitting CRLF twice only
// produces a blank row, which is ignored by both CSV readers.
fn parse_plain_pairs(input: &str) -> Result<Vec<Entry>, Error> {
    let mut entries = Vec::new();
    for line in input.split(['\r', '\n']) {
        if line.is_empty() {
            continue;
        }
        let (word, gloss) = line.split_once(',').ok_or(Error::Invalid)?;
        if gloss.contains(',') {
            return Err(Error::Invalid);
        }
        if entries.len() == MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        entries.push(csv_entry(word.to_owned(), gloss.to_owned()));
    }
    normalize_csv(&mut entries, false)?;
    Ok(entries)
}

fn decode_full_entry(fields: &mut [String; 6]) -> Result<Entry, Error> {
    for field in fields.iter_mut() {
        if field.strip_prefix('\'').is_some_and(csv_needs_prefix) {
            field.remove(0);
        }
    }
    let mut e = csv_entry(
        std::mem::take(&mut fields[0]),
        std::mem::take(&mut fields[1]),
    );
    e.encounters = fields[2].parse().map_err(|_| Error::Invalid)?;
    if !fields[3].is_empty() {
        e.sightings = vec![Sighting {
            sentence: std::mem::take(&mut fields[3]),
            app: std::mem::take(&mut fields[4]),
            ts: 0, // assigned on confirmation
        }];
    }
    e.definition = std::mem::take(&mut fields[5]);
    Ok(e)
}

fn full_entry(fields: &mut [String; 6]) -> Result<Entry, Error> {
    let mut e = decode_full_entry(fields)?;
    validate(&e)?.normalize(&mut e.word)?;
    Ok(e)
}

fn parse_csv(mut input: &str) -> Result<Vec<Entry>, Error> {
    // Reuse the row and numeric field buffers. Move owned text into each entry.
    let mut fields = [const { String::new() }; 6];
    let columns = row(&mut input, &mut fields, b',')?;
    let header = &fields[..columns];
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
    if !full && !input.contains('"') {
        return parse_plain_pairs(input);
    }
    let mut entries = Vec::new();
    while !input.is_empty() {
        let count = row(&mut input, &mut fields, b',')?;
        if count == 1 && fields[0].is_empty() {
            continue;
        }
        if count != columns {
            return Err(Error::Invalid);
        }
        if entries.len() == MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        let e = if full {
            decode_full_entry(&mut fields)?
        } else {
            csv_entry(std::mem::take(&mut fields[0]), std::mem::take(&mut fields[1]))
        };
        entries.push(e);
    }
    normalize_csv(&mut entries, full)?;
    Ok(entries)
}

/// Parse outside the lexicon lock. Keep physical starting lines even when a
/// quoted record contains newlines. Both valid and rejected records use budget.
pub struct ParsedTable {
    format: &'static str,
    rows: Vec<(usize, Entry)>,
    invalid: Vec<usize>,
}

impl ParsedTable {
    pub fn parse(content: &str) -> Result<Self, Error> {
        if content.len() > MAX_BACKUP_BYTES {
            return Err(Error::Limit);
        }
        let text = content.strip_prefix('\u{feff}').unwrap_or(content).replace("\r\n", "\n");
        let mut input = text.as_str();
        let delimiter = if input.lines().next().is_some_and(|h| h.contains('\t')) { b'\t' } else { b',' };
        let mut fields = [const { String::new() }; 6];
        let columns = row(&mut input, &mut fields, delimiter)?;
        let header = &fields[..columns];
        let full = header == ["word", "meaning", "encounters", "context", "app", "definition"];
        if !full && !paste_header(header) {
            return Err(Error::Invalid);
        }
        let mut result = Self {
            format: if delimiter == b'\t' { "TSV" } else { "CSV" },
            rows: Vec::new(),
            invalid: Vec::new(),
        };
        let mut line = 2;
        while !input.is_empty() {
            let start = input;
            let number = line;
            let count = row(&mut input, &mut fields, delimiter);
            if count.is_err() {
                // Recover at the next physical line for malformed quoting.
                input = start.split_once(['\r', '\n']).map_or("", |(_, tail)| tail);
            }
            let record = &start[..start.len() - input.len()];
            line += record.bytes().filter(|b| matches!(b, b'\r' | b'\n')).count();
            if record.trim().is_empty() && !record.contains('\t') {
                continue;
            }
            if result.rows.len() + result.invalid.len() >= MAX_IMPORT_ENTRIES {
                return Err(Error::Limit);
            }
            let entry = if count != Ok(columns) {
                None
            } else if full {
                full_entry(&mut fields).ok()
            } else {
                paste_entry(&fields[..columns]).ok()
            };
            match entry {
                Some(e) => result.rows.push((number, e)),
                None => result.invalid.push(number),
            }
        }
        Ok(result)
    }

    pub fn plan(self, book: &Lexicon) -> TableBatch {
        let mut batch = TableBatch {
            format: self.format, valid: self.rows.len(), invalid: self.invalid,
            samples: Vec::new(), additions: Vec::new(), meanings: HashMap::new(),
            added: 0, merged: 0,
        };
        for (line, e) in self.rows {
            let local = book.entries.get(&e.word);
            let duplicate = local.is_some() || batch.meanings.contains_key(&e.word);
            let meaning = e.meaning();
            let change = batch.meanings.entry(e.word.clone()).or_insert_with(|| {
                let original = local.map(|entry| entry.meaning().to_owned());
                let combined = original.clone().unwrap_or_else(|| meaning.to_owned());
                MeaningChange { original, combined, changed: false }
            });
            let merge = duplicate && change.append(meaning);
            batch.merged += usize::from(merge);
            if batch.samples.len() < 10 {
                batch.samples.push(FileSample {
                    line, word: e.word.clone(), meaning: meaning.to_owned(), duplicate, merge,
                });
            }
            if !duplicate {
                batch.additions.push(e);
            }
        }
        batch.added = batch.additions.len();
        batch
    }
}

struct MeaningChange {
    original: Option<String>,
    combined: String,
    changed: bool,
}

impl MeaningChange {
    fn append(&mut self, incoming: &str) -> bool {
        if incoming.is_empty() || self.combined == incoming || !fits(incoming, IMPORT_GLOSS_MAX)
            || !fits(&self.combined, IMPORT_GLOSS_MAX) {
            return false;
        }
        // A previously merged gloss may itself be imported again.
        let mut joined = self.combined.clone();
        for part in incoming.split(" · ").map(str::trim).filter(|part| !part.is_empty()) {
            if joined.split(" · ").any(|old| old.trim() == part) {
                continue;
            }
            if !joined.is_empty() {
                joined.push_str(" · ");
            }
            joined.push_str(part);
        }
        if joined == self.combined || !fits(&joined, IMPORT_GLOSS_MAX) {
            return false;
        }
        self.combined = joined;
        self.changed = true;
        true
    }
}

pub struct TableBatch {
    format: &'static str,
    valid: usize,
    invalid: Vec<usize>,
    samples: Vec<FileSample>,
    additions: Vec<Entry>,
    meanings: HashMap<String, MeaningChange>,
    added: usize,
    merged: usize,
}

impl TableBatch {
    fn apply(mut self, book: &mut Lexicon, merge: bool) -> Result<FileReport, Error> {
        let merged = if merge { self.merged } else { 0 };
        if self.added == 0 && merged == 0 {
            return Err(Error::Empty);
        }
        // Never turn a previewed addition into a merge with a newer local word.
        // Leave unrelated edits, notes, tags, history and due dates untouched.
        for (word, change) in &self.meanings {
            let current = book.entries.get(word);
            if change.original.is_none() && current.is_some()
                || merge && change.changed && current.map(Entry::meaning) != change.original.as_deref()
            {
                return Err(Error::Expired);
            }
        }
        let ts = now();
        for e in &mut self.additions {
            let change = &self.meanings[&e.word];
            if merge && change.changed {
                if e.definition == e.gloss {
                    e.definition.clone_from(&change.combined);
                }
                e.gloss.clone_from(&change.combined);
            }
            e.added = ts;
            e.last_seen = ts;
            e.due = ts + interval(0);
            for sighting in &mut e.sightings { sighting.ts = ts; }
        }
        let mut previous = Vec::new();
        if merge {
            for (word, change) in self.meanings {
                if change.original.is_some() && change.changed {
                    let local = book.entries.get_mut(&word).unwrap();
                    previous.push((word, std::mem::replace(&mut local.gloss, change.combined)));
                }
            }
        }
        let counts = FileReport {
            added: self.added, merged, skipped: self.valid - self.added - merged, invalid: self.invalid.len(),
        };
        let source = if self.format == "TSV" { Source::Tsv } else { Source::Csv };
        // One atomic snapshot for additions, changed meanings and the receipt.
        if let Err(error) = book.save_import(source, counts, &self.additions, &previous) {
            for (word, gloss) in previous {
                book.entries.get_mut(&word).unwrap().gloss = gloss;
            }
            return Err(error);
        }
        if !self.additions.is_empty() {
            book.index_import(&self.additions);
            for entry in self.additions {
                book.entries.insert(entry.word.clone(), entry);
            }
        } else {
            book.review_cache = super::ReviewCache::Cold;
        }
        book.dirty = false;
        book.last_flushed = Some(Instant::now());
        Ok(counts)
    }
}

// Pasted lists are line-oriented. A broken quote must not swallow the
// following records. File imports support quoted multiline records.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum PasteError {
    Columns,
    Quotes,
    Word,
    Meaning,
    Length,
}

#[derive(Debug, Serialize)]
struct PasteIssue {
    line: usize,
    reason: PasteError,
}

#[derive(Debug, Serialize)]
pub struct Sample {
    word: String,
    meaning: String,
    sentence: String,
}

#[derive(Debug, Serialize)]
pub struct PastePreview {
    #[serde(flatten)]
    pub preview: Preview,
    errors: Vec<PasteIssue>,
    samples: Vec<Sample>,
}

pub struct Paste {
    batch: Batch,
    errors: Vec<PasteIssue>,
}

fn paste_samples(entries: &[Entry]) -> Vec<Sample> {
    entries
        .iter()
        .take(5)
        .map(|e| Sample {
            word: e.word.clone(),
            meaning: e.gloss.clone(),
            sentence: e
                .sightings
                .first()
                .map(|s| s.sentence.clone())
                .unwrap_or_default(),
        })
        .collect()
}

fn paste_row(mut line: &str, fields: &mut [String; 6]) -> Result<usize, PasteError> {
    // Count separators outside quotes. A doubled quote switches twice, so the
    // next character stays in the same field. The strict reader checks syntax.
    let (mut tabs, mut commas) = (0, 0);
    for byte in line.split('"').step_by(2).flat_map(str::bytes) {
        match byte {
            b'\t' => tabs += 1,
            b',' => commas += 1,
            _ => {}
        }
    }
    let delimiter = match (tabs, commas) {
        (0, 0..=2) => b',',
        (1..=2, _) => b'\t',
        _ => return Err(PasteError::Columns),
    };
    row(&mut line, fields, delimiter).map_err(|_| PasteError::Quotes)
}

fn paste_header(fields: &[String]) -> bool {
    let names: Vec<_> = fields
        .iter()
        .map(|s| s.trim().to_ascii_lowercase())
        .collect();
    matches!(names.len(), 2 | 3)
        && matches!(names[0].as_str(), "word" | "词" | "詞" | "单词" | "單字")
        && matches!(names[1].as_str(), "meaning" | "gloss" | "释义" | "釋義")
        && (names.len() == 2
            || matches!(
                names[2].as_str(),
                "sentence" | "example" | "context" | "例句"
            ))
}

fn paste_entry(fields: &[String]) -> Result<Entry, PasteError> {
    if !(2..=3).contains(&fields.len()) {
        return Err(PasteError::Columns);
    }
    let word = fields[0].trim();
    let meaning = fields[1].trim();
    let sentence = fields.get(2).map_or("", |s| s.trim());
    if word.is_empty() || word.chars().any(char::is_control) {
        return Err(PasteError::Word);
    }
    if meaning.is_empty() {
        return Err(PasteError::Meaning);
    }
    let mut entry = csv_entry(word.to_owned(), meaning.to_owned());
    validate_pair(word, meaning)
        .and_then(|shape| shape.normalize(&mut entry.word))
        .map_err(|_| PasteError::Length)?;
    entry.definition = entry.gloss.clone();
    if !sentence.is_empty() {
        if !fits(sentence, IMPORT_SENTENCE_MAX) {
            return Err(PasteError::Length);
        }
        entry.sightings.push(Sighting {
            sentence: sentence.to_owned(),
            app: String::new(),
            ts: 0,
        });
    }
    Ok(entry)
}

impl Paste {
    pub fn parse(content: &str) -> Result<Self, Error> {
        if content.len() > MAX_BACKUP_BYTES {
            return Err(Error::Limit);
        }
        let text = content.strip_prefix('\u{feff}').unwrap_or(content);
        let text = text.replace("\r\n", "\n");
        let mut fields = [const { String::new() }; 6];
        let mut entries = Vec::new();
        let mut errors = Vec::new();
        let mut first = true;
        for (i, line) in text.split(['\r', '\n']).enumerate() {
            if line.trim().is_empty() && !line.contains('\t') {
                continue;
            }
            if entries.len() + errors.len() >= MAX_IMPORT_ENTRIES {
                return Err(Error::Limit);
            }
            // Decide per line so a malformed first row cannot set the format.
            let is_first = std::mem::take(&mut first);
            let parsed = match paste_row(line, &mut fields) {
                Ok(n) if is_first && paste_header(&fields[..n]) => continue,
                Ok(n) => paste_entry(&fields[..n]),
                Err(reason) => Err(reason),
            };
            match parsed {
                Ok(entry) => entries.push(entry),
                Err(reason) => errors.push(PasteIssue {
                    line: i + 1,
                    reason,
                }),
            }
        }
        let total = entries.len();
        deduplicate(&mut entries);
        Ok(Self {
            batch: Batch {
                entries,
                total,
                invalid: errors.len(),
                source: Source::Paste,
            },
            errors,
        })
    }

    // Freeze the approved set, even if an existing word is later deleted.
    // Batch::apply also rechecks for words added while the preview was open.
    pub fn exclude_existing(&mut self, book: &Lexicon) {
        self.batch.exclude_existing(book);
    }

    pub fn finish(self, pending: &mut Pending, id: u64) -> Result<PastePreview, Error> {
        let added = self.batch.entries.len();
        let report = Report {
            added,
            skipped: self.batch.total - added,
        };
        let samples = paste_samples(&self.batch.entries);
        let preview = pending.finish(id, self.batch, report)?;
        Ok(PastePreview {
            preview,
            errors: self.errors,
            samples,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::key;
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
    fn file_table_previews_both_formats_and_writes_only_after_confirmation() {
        for (delimiter, format) in [(',', "CSV"), ('\t', "TSV")] {
            for merge in [false, true] {
                let dir = tmp();
                let mut book = Lexicon::for_test(&dir);
                book.add("river", "stream", None, "").unwrap();
                book.update_entry("river", "stream", "keep", &["water".into()], true, true).unwrap();
                let path = dir.join("lexicon.json");
                let old = fs::read(&path).unwrap();
                let due = book.entries["river"].due;
                let text = "\u{feff}word|meaning|example\r\n River |waterway|a river\r\n\
                    lake|\"pond, \"\"blue\"\"\"|\"two\r\nlines\"\r\nLAKE|湖|\r\nlake|湖|\r\n\
                    |missing|\r\nbad||\r\nragged\r\n".replace('|', &delimiter.to_string());
                let mut pending = Pending::default();
                let id = pending.begin();
                let batch = ParsedTable::parse(&text).unwrap().plan(&book);
                let response = serde_json::to_value(pending.finish_table(id, batch).unwrap()).unwrap();
                assert_eq!(response["added"], 1);
                assert_eq!(response["skipped"], 3);
                let table = &response["table"];
                assert_eq!(table["format"], format);
                assert_eq!(table["invalid"], 3);
                assert_eq!(table["invalid_lines"], serde_json::json!([7, 8, 9]));
                assert_eq!(table["mergeable"], 2);
                assert_eq!(table["samples"][1]["meaning"], "pond, \"blue\"");
                assert_eq!(table["samples"][2]["line"], 5);
                assert_eq!(table["samples"][3]["merge"], false);
                assert_eq!(book.entries.len(), 1);
                assert_eq!(fs::read(&path).unwrap(), old);
                assert_eq!(pending.paste_page(id, 0).unwrap_err(), Error::Expired);
                let confirmed = pending.take_import(id).unwrap();
                assert!(matches!(pending.take_import(id), Err(Error::Expired)));
                let report = confirmed.apply(&mut book, merge).unwrap();
                assert_eq!(report, FileReport {
                    added: 1, merged: if merge { 2 } else { 0 },
                    skipped: if merge { 1 } else { 3 }, invalid: 3,
                });
                let loaded = Lexicon::for_test(&dir);
                let river = &loaded.entries["river"];
                assert_eq!(river.gloss, if merge { "stream · waterway" } else { "stream" });
                assert_eq!(river.note, "keep");
                assert_eq!(river.tags, ["water"]);
                assert!(river.archived && river.starred);
                assert_eq!(river.due, due);
                let lake = &loaded.entries["lake"];
                assert_eq!(lake.gloss, if merge { "pond, \"blue\" · 湖" } else { "pond, \"blue\"" });
                assert_eq!(lake.sightings[0].sentence, "two\nlines");
                assert_eq!(lake.due, lake.added + interval(0));
                fs::remove_dir_all(dir).unwrap();
            }
        }
    }

    #[test]
    fn file_table_empty_cancel_replace_and_merge_only_batches() {
        let mut book = Lexicon::default();
        book.add("alpha", "one", None, "").unwrap();
        let mut pending = Pending::default();
        for text in ["word,meaning", "word,meaning\n,blank\nbad", "word,meaning\nalpha,one"] {
            let id = pending.begin();
            let preview = pending.finish_table(id, ParsedTable::parse(text).unwrap().plan(&book)).unwrap();
            assert!(matches!(preview, FilePreview::Table { id: None, .. }));
            assert!(matches!(pending.take_import(id), Err(Error::Expired)));
        }
        let parse = || ParsedTable::parse("word\tmeaning\nALPHA\ttwo").unwrap().plan(&book);
        let expired = pending.begin();
        let id = pending.begin();
        assert!(matches!(pending.finish_table(expired, parse()), Err(Error::Expired)));
        pending.finish_table(id, parse()).unwrap();
        drop(pending.take_import(id).unwrap());
        // A single-line definition has no explicit gloss until a merge.
        assert!(book.entries["alpha"].gloss.is_empty());
        assert_eq!(book.entries["alpha"].meaning(), "one");
        let id = pending.begin();
        pending.finish_table(id, parse()).unwrap();
        let report = pending.take_import(id).unwrap().apply(&mut book, true).unwrap();
        assert_eq!((report.added, report.merged, report.skipped), (0, 1, 0));
        assert_eq!(book.entries["alpha"].gloss, "one · two");
        let batch = ParsedTable::parse("word,meaning\nalpha,two · one\nalpha,one · more").unwrap().plan(&book);
        assert_eq!(batch.merged, 1);
        batch.apply(&mut book, true).unwrap();
        assert_eq!(book.entries["alpha"].gloss, "one · two · more");
    }

    #[test]
    fn file_table_rechecks_changes_and_rolls_back_mixed_writes() {
        let dir = tmp();
        let mut book = Lexicon::for_test(&dir);
        book.add("alpha", "one", None, "").unwrap();
        let text = "word,meaning\nalpha,two\nnew word,other";
        let stale = ParsedTable::parse(text).unwrap().plan(&book);
        book.update_entry("alpha", "edited", "", &[], false, false).unwrap();
        assert_eq!(stale.apply(&mut book, true), Err(Error::Expired));
        let path = book.path.clone();
        let old = fs::read(&path).unwrap();
        book.path = path.join("impossible");
        let batch = ParsedTable::parse(text).unwrap().plan(&book);
        assert_eq!(batch.apply(&mut book, true), Err(Error::Save));
        assert_eq!(fs::read(path).unwrap(), old);
        assert_eq!(book.entries["alpha"].gloss, "edited");
        assert_eq!(book.entries.len(), 1);
        assert!(book.phrase_index.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn file_table_caps_samples_and_recovers_invalid_records_including_six_columns() {
        let book = Lexicon::default();
        let text = format!("word,meaning\nbad\"quote,xx\n{}{}", "a,one\n".repeat(12), "a,missing,extra\n".repeat(12));
        let batch = ParsedTable::parse(&text).unwrap().plan(&book);
        assert_eq!((batch.valid, batch.invalid.len(), batch.samples.len()), (12, 13, 10));
        let full = "word,meaning,encounters,context,app,definition\nx,y,no,,,\na,b,2,example,reader,full";
        let batch = ParsedTable::parse(full).unwrap().plan(&book);
        assert_eq!(batch.invalid, [2]);
        assert_eq!(batch.additions[0].definition, "full");
        assert_eq!(batch.additions[0].encounters, 2);
        assert!(matches!(ParsedTable::parse("wrong,headers\na,b"), Err(Error::Invalid)));
        let many = format!("word,meaning\n{}", "bad\n".repeat(MAX_IMPORT_ENTRIES + 1));
        assert!(matches!(ParsedTable::parse(&many), Err(Error::Limit)));
    }

    #[test]
    fn paste_reports_lines_previews_without_writing_and_saves_only_confirmed_new_words() {
        let mut book = Lexicon::default();
        book.add_manual("Local", "original", "", "").unwrap();
        let before = book.wordbook_json().unwrap();
        let mut pending = Pending::default();
        let id = pending.begin();
        let text = "\u{feff}\r\nWord,Meaning,Example\r\n\
            \"Take   OFF\",\"leave, depart\",\"We say \"\"take off\"\".\"\r\n\
            take off,ignored\nLOCAL,ignored\n\
            ,missing\nbad,\"unclosed\n\tdefinition\nshort\ncat,\n\
            cat\t猫\tWe cater for cats.\n\
            extra,a,b,c\nnew,新增\n";
        let mut paste = Paste::parse(text).unwrap();
        paste.exclude_existing(&book);
        let result = paste.finish(&mut pending, id).unwrap();
        assert_eq!(
            result.preview.report,
            Report {
                added: 3,
                skipped: 2
            }
        );
        assert_eq!(result.preview.id, Some(id));
        assert_eq!(result.samples[0].word, "take off");
        assert_eq!(result.samples[0].meaning, "leave, depart");
        assert_eq!(result.samples[0].sentence, "We say \"take off\".");
        let json = serde_json::to_value(&result).unwrap();
        assert_eq!(json["added"], 3);
        assert_eq!(
            json["errors"],
            serde_json::json!([
                {"line":6,"reason":"word"}, {"line":7,"reason":"quotes"},
                {"line":8,"reason":"word"}, {"line":9,"reason":"columns"},
                {"line":10,"reason":"meaning"}, {"line":12,"reason":"columns"}
            ])
        );
        assert_eq!(book.wordbook_json().unwrap(), before);
        book.add_manual("NEW", "local edit", "", "").unwrap();
        let report = pending.take(id).unwrap().apply(&mut book).unwrap();
        assert_eq!(
            report,
            Report {
                added: 2,
                skipped: 3
            }
        );
        assert!(matches!(pending.take(id), Err(Error::Expired)));
        assert_eq!(book.entries["new"].gloss, "local edit");
        assert_eq!(book.entries["local"].gloss, "original");
        assert_eq!(book.entries["take off"].definition, "leave, depart");
        let cat = &book.entries["cat"];
        assert_eq!(cat.sightings[0].ts, cat.added);
        assert!(cat.due > cat.added && cat.added > 0);
        assert_eq!(
            super::super::cloze_blank(&cat.sightings[0].sentence, &cat.word),
            "We cater for ______."
        );
    }

    #[test]
    fn paste_detects_only_unquoted_separators_and_recovers_by_physical_line() {
        let text = "word,meaning,example\r\n\
            pearl,\"white, \"\"round\"\"\tgem\",A pearl.\r\n\
            stone\t\"rock, pebble\"\t\"One\tstone.\"\r\n\
            bad,\"unterminated\r\n\
            a,b,c,d,e,f,g\r\n\
            pearl,\r\n\
            PEARL,later\r\n\
            shell,case";
        let paste = Paste::parse(text).unwrap();
        assert_eq!(paste.batch.total, 4);
        assert_eq!(paste.batch.entries.len(), 3);
        assert_eq!(paste.batch.entries[0].gloss, "white, \"round\"\tgem");
        assert_eq!(paste.batch.entries[1].sightings[0].sentence, "One\tstone.");
        assert_eq!(paste.batch.entries[2].word, "shell");
        assert_eq!(
            serde_json::to_value(paste.errors).unwrap(),
            serde_json::json!([
                {"line":4,"reason":"quotes"}, {"line":5,"reason":"columns"},
                {"line":6,"reason":"meaning"}
            ])
        );

        // Files remain all-or-nothing, including invalid duplicates.
        let invalid = "word,meaning\npearl,gem\nPEARL,bad,extra,field\nshell,case";
        assert!(matches!(Batch::decode(invalid), Err(Error::Invalid)));
        assert_eq!(Paste::parse(invalid).unwrap().batch.entries.len(), 2);
    }

    #[test]
    fn paste_enforces_limits_and_never_issues_an_empty_confirmation() {
        let mut pending = Pending::default();
        let text = format!(
            "詞\t釋義\t例句\n{}\tx\nx\t{}\nx\tx\t{}\n\nx,  ",
            "词".repeat(IMPORT_WORD_MAX + 1),
            "m".repeat(IMPORT_GLOSS_MAX + 1),
            "例".repeat(IMPORT_SENTENCE_MAX + 1)
        );
        let id = pending.begin();
        let p = Paste::parse(&text)
            .unwrap()
            .finish(&mut pending, id)
            .unwrap();
        assert_eq!(p.preview.id, None);
        assert_eq!(p.errors.len(), 4);
        assert!(p.errors[..3].iter().all(|e| e.reason == PasteError::Length));
        assert!(matches!(pending.take(id), Err(Error::Expired)));
        assert!(matches!(
            Paste::parse(&"bad\n".repeat(MAX_IMPORT_ENTRIES + 1)),
            Err(Error::Limit)
        ));
        assert!(matches!(
            Paste::parse(&"x".repeat(MAX_BACKUP_BYTES + 1)),
            Err(Error::Limit)
        ));
        for empty in ["", "word,meaning\n", "\n  \n"] {
            let id = pending.begin();
            let p = Paste::parse(empty)
                .unwrap()
                .finish(&mut pending, id)
                .unwrap();
            assert_eq!(p.preview.id, None);
            assert!(p.samples.is_empty() && p.errors.is_empty());
        }
    }

    #[test]
    fn paste_tsv_normalizes_keys_and_caps_samples_without_dropping_rows() {
        let mut pending = Pending::default();
        let id = pending.begin();
        let text = "词\t释义\r  Take\u{3000}Off \t 离开, 起飞 \rtake off\tlater\
            \rHELLO\t你好\tHello!\rA\t1\rB\t2\rC\t3\rD\t4";
        let result = Paste::parse(text)
            .unwrap()
            .finish(&mut pending, id)
            .unwrap();
        assert_eq!(
            result.preview.report,
            Report {
                added: 6,
                skipped: 1
            }
        );
        assert_eq!(result.samples.len(), 5);
        assert_eq!(result.samples[0].meaning, "离开, 起飞");
        assert_eq!(result.samples[1].sentence, "Hello!");
        assert!(result.samples[2].sentence.is_empty());
        assert!(result.errors.is_empty());
        assert_eq!(pending.take(id).unwrap().entries.len(), 6);
    }

    #[test]
    fn paste_pages_are_read_only_and_only_the_reviewed_set_reaches_disk_once() {
        let dir = tmp();
        let path = dir.join("synthetic.json");
        let mut book = Lexicon::load_at(path.clone());
        let mut pending = Pending::default();
        let text = "local,ignore\na,one\nb,two\nc,three\nd,four\ne,five\n\
                    ,bad\nF,six,Example.\nf,later\ng,seven";
        let cancelled = pending.begin();
        Paste::parse(text)
            .unwrap()
            .finish(&mut pending, cancelled)
            .unwrap();
        assert_eq!(pending.paste_page(cancelled, 5).unwrap().len(), 3);
        drop(pending.take(cancelled).unwrap());
        assert!(matches!(
            pending.paste_page(cancelled, 0),
            Err(Error::Expired)
        ));
        assert!(book.entries.is_empty());
        assert!(!path.exists());

        book.add_manual("local", "original", "", "").unwrap();
        book.save();
        let before = fs::read(&path).unwrap();
        let id = pending.begin();
        let mut paste = Paste::parse(text).unwrap();
        paste.exclude_existing(&book);
        let result = paste.finish(&mut pending, id).unwrap();
        assert_eq!(
            result.preview.report,
            Report {
                added: 7,
                skipped: 2
            }
        );
        assert_eq!(result.errors[0].line, 7);
        let page = pending.paste_page(id, 5).unwrap();
        assert_eq!(page.len(), 2);
        assert_eq!(
            (&*page[0].word, &*page[0].meaning, &*page[0].sentence),
            ("f", "six", "Example.")
        );
        assert_eq!(page[1].word, "g");
        assert_eq!(pending.paste_page(id, 0).unwrap().len(), 5);
        assert!(matches!(
            pending.paste_page(id, usize::MAX),
            Err(Error::Invalid)
        ));
        assert_eq!(fs::read(&path).unwrap(), before);

        // Local edits after preview can only shrink the approved additions.
        book.remove("local").unwrap();
        book.add_manual("G", "local edit", "", "").unwrap();
        let report = pending.take(id).unwrap().apply(&mut book).unwrap();
        assert_eq!(
            report,
            Report {
                added: 6,
                skipped: 3
            }
        );
        assert!(matches!(pending.take(id), Err(Error::Expired)));
        assert!(matches!(pending.paste_page(id, 0), Err(Error::Expired)));
        let saved = Lexicon::load_at(path);
        assert_eq!(saved.entries.len(), 7);
        assert!(!saved.entries.contains_key("local"));
        assert_eq!(saved.entries["g"].gloss, "local edit");
        assert_eq!(saved.entries["f"].gloss, "six");
        assert_eq!(saved.entries["f"].sightings[0].sentence, "Example.");
        assert!(saved.entries["f"].due > saved.entries["f"].added);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn paste_and_file_previews_replace_each_other_without_exposing_file_rows() {
        let mut pending = Pending::default();
        let mut book = Lexicon::default();
        let pasted = pending.begin();
        Paste::parse("old,first")
            .unwrap()
            .finish(&mut pending, pasted)
            .unwrap();
        let file = pending.begin();
        let batch = Batch::decode("word,meaning\nfile,second").unwrap();
        let report = batch.preview(&book);
        pending.finish(file, batch, report).unwrap();
        assert!(matches!(pending.paste_page(pasted, 0), Err(Error::Expired)));
        assert!(matches!(pending.paste_page(file, 0), Err(Error::Expired)));
        assert!(matches!(pending.take(pasted), Err(Error::Expired)));
        let latest = pending.begin();
        Paste::parse("final,third")
            .unwrap()
            .finish(&mut pending, latest)
            .unwrap();
        assert!(matches!(pending.take(file), Err(Error::Expired)));
        pending.take(latest).unwrap().apply(&mut book).unwrap();
        assert_eq!(book.entries.len(), 1);
        assert_eq!(book.entries["final"].gloss, "third");

        let duplicate = pending.begin();
        let mut paste = Paste::parse("FINAL,same\nfinal,again").unwrap();
        paste.exclude_existing(&book);
        let result = paste.finish(&mut pending, duplicate).unwrap();
        assert_eq!(result.preview.id, None);
        assert_eq!(
            result.preview.report,
            Report {
                added: 0,
                skipped: 2
            }
        );
        assert!(result.samples.is_empty());
        assert!(matches!(pending.take(duplicate), Err(Error::Expired)));
    }

    #[test]
    fn late_completion_and_cancel_cannot_displace_the_latest_preview() {
        let mut pending = Pending::default();
        let mut book = Lexicon::default();
        let first = pending.begin();
        let old = Batch::decode("word,meaning\nold,a").unwrap();
        let second = pending.begin();
        let new = Batch::decode("word,meaning\nnew,b\nNEW,c").unwrap();
        let report = new.preview(&book);
        let preview = pending.finish(second, new, report).unwrap();
        assert_eq!(
            serde_json::to_value(preview).unwrap(),
            serde_json::json!({"id": second, "added": 1, "skipped": 1})
        );
        let report = old.preview(&book);
        assert_eq!(
            pending.finish(first, old, report).unwrap_err(),
            Error::Expired
        );
        assert!(matches!(pending.take(first), Err(Error::Expired)));
        assert!(book.entries.is_empty());
        let batch = pending.take(second).unwrap();
        assert!(matches!(pending.take(second), Err(Error::Expired)));
        assert_eq!(batch.apply(&mut book).unwrap().added, 1);
        assert_eq!(book.entries["new"].gloss, "b");
        assert!(!book.entries.contains_key("old"));
    }

    #[test]
    fn cancellation_replacement_and_duplicate_only_leave_no_applicable_batch() {
        let mut pending = Pending::default();
        let mut book = Lexicon::default();
        let prepare = |pending: &mut Pending, book: &Lexicon| {
            let id = pending.begin();
            let batch = Batch::decode("word,meaning\nOne,1").unwrap();
            let report = batch.preview(book);
            pending.finish(id, batch, report).unwrap()
        };
        let id = prepare(&mut pending, &book).id.unwrap();
        drop(pending.take(id).unwrap());
        assert!(matches!(pending.take(id), Err(Error::Expired)));
        let id = prepare(&mut pending, &book).id.unwrap();
        book.add_manual("one", "local", "", "").unwrap();
        let preview = prepare(&mut pending, &book);
        assert_eq!(preview.id, None);
        assert_eq!(
            preview.report,
            Report {
                added: 0,
                skipped: 1
            }
        );
        assert!(matches!(pending.take(id), Err(Error::Expired)));
        assert!(pending.batch.is_none());
    }

    #[test]
    fn csv_clock_starts_on_confirmation_and_json_dates_are_preserved() {
        let mut book = Lexicon::default();
        let csv = "word,meaning,encounters,context,app,definition\nOne,1,3,One!,Demo,First";
        let batch = Batch::decode(csv).unwrap();
        assert_eq!(batch.entries[0].added, 0);
        assert_eq!(batch.entries[0].sightings[0].ts, 0);
        let before = now();
        batch.apply(&mut book).unwrap();
        let entry = &book.entries["one"];
        assert!((before..=now()).contains(&entry.added));
        assert_eq!(entry.last_seen, entry.added);
        assert_eq!(entry.due, entry.added + interval(0));
        assert_eq!(entry.sightings[0].ts, entry.added);
        let json = package(r#"{"word":"Two","added":11,"last_seen":22,"due":33,"stage":1}"#);
        Batch::decode(&json).unwrap().apply(&mut book).unwrap();
        let entry = &book.entries["two"];
        assert_eq!((entry.added, entry.last_seen, entry.due), (11, 22, 33));
        assert_eq!(entry.interval_days, INTERVALS[1] as f32);
    }

    #[test]
    fn normalized_duplicates_keep_order_and_invalid_duplicates_still_fail() {
        let csv = "word,meaning\nAB C,1\n ab  c ,2\nab\u{3000}C,3\nİ,4\ni\u{307},5\nLast,6\nLAST,7";
        let batch = Batch::decode(csv).unwrap();
        assert_eq!(batch.total, 7);
        let rows: Vec<_> = batch
            .entries
            .iter()
            .map(|e| (e.word.as_str(), e.gloss.as_str()))
            .collect();
        assert_eq!(rows, [("ab c", "1"), ("i\u{307}", "4"), ("last", "6")]);
        let bad = format!("{csv}\nlast,{}", "😀".repeat(IMPORT_GLOSS_MAX + 1));
        assert!(matches!(Batch::decode(&bad), Err(Error::Limit)));
        let max = format!("word,meaning\na,{}", "😀".repeat(IMPORT_GLOSS_MAX));
        assert!(Batch::decode(&max).is_ok());
        assert!(matches!(
            Batch::decode("word,meaning\nx,1\nX,bad\0"),
            Err(Error::Limit)
        ));
        let bad = package(r#"{"word":"a"},{"word":"A","stage":255}"#);
        assert!(matches!(Batch::decode(&bad), Err(Error::Invalid)));
        let expanded = format!("word,meaning\n{},x", "İ".repeat(IMPORT_WORD_MAX));
        assert!(matches!(Batch::decode(&expanded), Err(Error::Invalid)));
    }

    #[test]
    fn order_is_checked_after_normalization_and_must_be_strict() {
        for words in [
            ["a", "a", "b", "b"],
            ["A", "B", "a", "b"],
            [" A", " b", "a", "b "],
        ] {
            let rows = words
                .iter()
                .enumerate()
                .map(|(i, word)| {
                    serde_json::json!({"word": word, "gloss": i.to_string()}).to_string()
                })
                .collect::<Vec<_>>();
            let batch = Batch::decode(&package(&rows.join(","))).unwrap();
            assert_eq!(batch.total, 4);
            let mut book = Lexicon::default();
            let report = batch.apply(&mut book).unwrap();
            assert_eq!(
                report,
                Report {
                    added: 2,
                    skipped: 2
                }
            );
            assert_eq!(book.entries["a"].gloss, "0");
            let first_b = words.iter().position(|word| key(word) == "b").unwrap();
            assert_eq!(book.entries["b"].gloss, first_b.to_string());
        }
        let invalid = package(r#"{"word":"a"},{"word":"b"},{"word":"b","tags":["\u0000"]}"#);
        assert!(matches!(Batch::decode(&invalid), Err(Error::Limit)));
    }

    #[test]
    fn descending_keys_keep_input_order_and_first_normalized_occurrence() {
        let rows = "word,meaning\nZ,first\nY,second\nA,third";
        let descending = Batch::decode(rows).unwrap();
        let keys = |b: Batch| b.entries.into_iter().map(|e| e.word).collect::<Vec<_>>();
        assert_eq!(keys(descending), ["z", "y", "a"]);
        for tail in ["\na,ignored", "\n Y ,ignored", "\nz,ignored"] {
            let batch = Batch::decode(&format!("{rows}{tail}")).unwrap();
            assert_eq!(batch.total, 4);
            assert_eq!(batch.entries[0].gloss, "first");
            assert_eq!(batch.entries[1].gloss, "second");
            assert_eq!(batch.entries[2].gloss, "third");
            assert_eq!(keys(batch), ["z", "y", "a"]);
        }
    }

    #[test]
    fn uncased_cjk_ranges_match_unicode_properties() {
        for c in ('\0'..=char::MAX).filter(|&c| is_uncased_cjk(c)) {
            assert!(!c.is_control() && !c.is_whitespace(), "{c:?}");
            assert!(c.to_lowercase().eq([c]), "{c:?}");
        }
    }

    #[test]
    fn mixed_cjk_keys_and_tags_match_full_normalization() {
        for word in [
            "㐀字 ABC",
            "あア Test",
            "한글 TEST",
            "  字\u{3000} A\u{a0}B ",
        ] {
            assert!(!word_shape(word).unwrap().unicode_case);
            let csv = format!("word,meaning\n{word},first\n{},second", key(word));
            let batch = Batch::decode(&csv).unwrap();
            assert_eq!((batch.total, batch.entries.len()), (2, 1));
            assert_eq!(batch.entries[0].word, key(word));
            assert_eq!(batch.entries[0].gloss, "first");
        }
        for word in ["字 ΟΣ", "한글\u{3000}ΟΣΑ", " あ İ ", "Éカ", "Ａ中", "𠀀A"] {
            let tags = vec!["日本語".to_owned(), word.to_owned(), key(word)];
            let row = serde_json::json!({"word": word, "tags": tags});
            let batch = Batch::decode(&package(&row.to_string())).unwrap();
            assert_eq!(batch.entries[0].word, key(word));
            assert_eq!(batch.entries[0].tags, normalize_tags(&tags));
        }
    }

    #[test]
    fn mixed_cjk_keys_preserve_length_and_control_errors() {
        let limit = format!("字 {}", "İ".repeat((IMPORT_WORD_MAX - 2) / 2));
        let csv = format!("word,meaning\n {limit} ,ok");
        assert_eq!(
            Batch::decode(&csv).unwrap().entries[0].word.chars().count(),
            IMPORT_WORD_MAX
        );
        for bad in [format!("{limit}A"), "字\u{85}A".into(), "字\0".into()] {
            assert!(matches!(
                Batch::decode(&format!("{csv}\n{bad},bad")),
                Err(Error::Invalid)
            ));
        }
        let too_long = format!("{} ", "字".repeat(IMPORT_WORD_MAX));
        assert!(matches!(
            Batch::decode(&format!("{csv}\n{too_long},bad")),
            Err(Error::Limit)
        ));
    }

    #[test]
    fn validated_tags_match_full_normalization_including_unicode_expansion() {
        let cases = [
            vec!["travel", "日本語", "阅读", "café", "ος", "i\u{307}"],
            vec!["travel", "travel", "日本語", "travel"],
            vec!["", " ", " Travel\u{3000}", "travel", "TRAVEL"],
            vec!["ΟΣ", "ος", "İ", "i\u{307}", "ǅ", "ǆ"],
            vec!["\u{a0}中文", "中文", "abc def", "\t"],
        ];
        for tags in cases {
            let tags: Vec<_> = tags.into_iter().map(str::to_owned).collect();
            let expected = normalize_tags(&tags);
            assert_eq!(tags_are_normalized(&tags), tags == expected);
            let row = serde_json::json!({"word":"a", "tags": tags});
            let batch = Batch::decode(&package(&row.to_string())).unwrap();
            assert_eq!(batch.entries[0].tags, expected);
        }
        let tag = "İ".repeat(MAX_TAG_LEN);
        let row = serde_json::json!({"word":"a", "tags": [tag]});
        let batch = Batch::decode(&package(&row.to_string())).unwrap();
        assert_eq!(batch.entries[0].tags, normalize_tags(&[tag]));
        let row = serde_json::json!({"word":"a", "tags": ["字".repeat(MAX_TAG_LEN + 1)]});
        assert!(matches!(
            Batch::decode(&package(&row.to_string())),
            Err(Error::Limit)
        ));
    }

    #[test]
    fn ascii_controls_are_rejected_in_both_word_paths() {
        for prefix in ["A", "字"] {
            for byte in 0..=127u8 {
                let word = format!("{prefix}{}B", char::from(byte));
                let row = serde_json::json!({"word": word});
                let result = Batch::decode(&package(&row.to_string()));
                if byte.is_ascii_control() {
                    assert!(matches!(result, Err(Error::Invalid)));
                } else {
                    assert_eq!(result.unwrap().entries[0].word, key(&word));
                }
            }
        }
    }

    #[test]
    fn import_matches_key_for_spacing_controls_and_unicode_case() {
        let parts = [
            "", " ", "  ", "\t", "\u{7f}", "\u{85}", "\u{a0}", "\u{2003}", "\u{2028}", "\u{3000}",
            "\u{feff}", "A", "İ", "ΟΣ", "Σ", "字",
        ];
        for left in parts {
            for middle in parts {
                for right in parts {
                    let word = format!("{left}{middle}{right}");
                    let json = package(&serde_json::json!({ "word": word }).to_string());
                    let decoded = Batch::decode(&json);
                    if word.trim().is_empty() || word.chars().any(char::is_control) {
                        assert!(matches!(decoded, Err(Error::Invalid)), "{word:?}");
                    } else {
                        assert_eq!(decoded.unwrap().entries[0].word, key(&word), "{word:?}");
                    }
                }
            }
        }
        let limit = "İ".repeat(IMPORT_WORD_MAX / 2);
        let csv = format!("word,meaning\n{limit},ok");
        assert_eq!(Batch::decode(&csv).unwrap().entries[0].word, key(&limit));
        let over = format!("{csv}\n{limit}A,too long");
        assert!(matches!(Batch::decode(&over), Err(Error::Invalid)));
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
    fn imported_phrase_buckets_match_rebuild_after_local_edits() {
        let mut book = Lexicon::default();
        let seed = "word,meaning\ntake off,old\nstay put,old\ntake two,old";
        Batch::decode(seed).unwrap().apply(&mut book).unwrap();
        assert_eq!(book.phrase_index["take"], ["take off", "take two"]);
        let batch = Batch::decode(concat!(
            "word,meaning\nTake off again,long\ntake one,one\n",
            "New phrase,first\n TAKE  ONE ,duplicate\ntake two,readded\n",
            "New phrase here,second\nTake off,skipped\nlook up,skipped\n单词,word"
        ))
        .unwrap();
        assert_eq!(batch.preview(&book).added, 6);
        book.remove("take two").unwrap();
        book.add_manual("Look up", "local", "", "").unwrap();
        let revision = book.word_revision;
        assert_eq!(
            batch.apply(&mut book).unwrap(),
            Report {
                added: 6,
                skipped: 3
            }
        );
        assert_eq!(book.word_revision, revision + 1);
        assert_eq!(book.entries["look up"].gloss, "local");
        assert_eq!(book.entries["take one"].gloss, "one");
        assert_eq!(book.entries["take two"].gloss, "readded");
        assert_eq!(
            book.phrase_index["take"],
            ["take off again", "take off", "take one", "take two"]
        );
        assert_eq!(book.phrase_index["new"], ["new phrase here", "new phrase"]);
        let incremental = book.phrase_index.clone();
        book.rebuild_index();
        assert_eq!(book.phrase_index, incremental);
    }

    #[test]
    fn interleaved_phrase_runs_match_rebuild_across_bucket_sizes() {
        for size in [0, 1, 30, 31, 32, 33, 1_024] {
            let mut book = Lexicon::default();
            let mut seed = String::from("word,meaning\nstay put,local\n");
            for n in 0..size {
                seed.push_str(&format!("go item{n},local\n"));
            }
            Batch::decode(&seed).unwrap().apply(&mut book).unwrap();
            for csv in [
                "go x,1\ngo z,2\ngood day,3\ngo,4\ngo a,5\n行 人,6\n行動 方案,7",
                "go much longer than before,1\nalone,2\ngo zz,3\ngo aa,4\ngo 中,5",
                "go y,1\ngood evening,2\ngo still longer than before,3\ngo b,4\n行 走,5",
            ] {
                let input = format!("word,meaning\n{csv}");
                Batch::decode(&input).unwrap().apply(&mut book).unwrap();
                let actual = std::mem::take(&mut book.phrase_index);
                book.rebuild_index();
                assert_eq!(actual, book.phrase_index, "seed size {size}");
            }
            assert_eq!(book.phrase_index["go"][0], "go still longer than before");
            assert_eq!(book.phrase_index["good"], ["good evening", "good day"]);
            assert_eq!(book.phrase_index["行"], ["行 人", "行 走"]);
            assert_eq!(book.phrase_index["stay"], ["stay put"]);
        }
    }

    #[test]
    fn merging_each_split_of_a_phrase_bucket_matches_full_sort() {
        // Every subset is a possible sorted prefix. Supply the rest in
        // reverse order, including same-length ties and multibyte keys.
        let mut expected = [
            "go a",
            "go é",
            "go 中",
            "go aaa",
            "go z",
            "go 字",
            "go zz",
            "go home",
            "go home now",
            "go home soon",
        ]
        .map(String::from);
        Lexicon::sort_phrases(&mut expected);
        for mask in 0..1 << expected.len() {
            let mut bucket = Vec::new();
            let mut added = Vec::new();
            for (i, word) in expected.iter().enumerate() {
                if mask & (1 << i) == 0 {
                    bucket.push(word.clone());
                } else {
                    added.push(word.clone());
                }
            }
            let old = bucket.len();
            bucket.extend(added.into_iter().rev());
            Lexicon::merge_import(&mut bucket, old);
            assert_eq!(bucket, expected, "split {mask}");
        }
    }

    #[test]
    fn phrase_merge_handles_block_edges_and_overlapping_moves() {
        // Leave an old prefix and a new suffix in place. Vary both the
        // distance between insertions and the number of vacant slots.
        for stride in [1, 2, 7, 8, 9, 15, 16, 17, 65] {
            for count in [2, 7, 8, 9, 16, 33] {
                let old = 3 + stride * count;
                let mut bucket: Vec<_> = (0..old).map(|n| format!("行 {:05}", n * 2)).collect();
                bucket.push("行 尾".to_owned());
                for n in (0..count).rev() {
                    bucket.push(format!("行 {:05}", 5 + n * stride * 2));
                }
                let mut expected = bucket.clone();
                Lexicon::sort_phrases(&mut expected);
                Lexicon::merge_import(&mut bucket, old);
                assert_eq!(bucket, expected, "stride {stride}, count {count}");
            }
        }
    }

    #[test]
    fn sparse_phrase_merge_moves_uneven_runs_across_the_last_eight_slots() {
        let existing: Vec<_> = (0..10_000).map(|n| format!("行 {:05}", n * 2)).collect();
        // Include adjacent insertions, gaps on both sides of the block size,
        // and an untouched tail. A shorter phrase stays after the old bucket.
        let keys = [1, 3, 17, 33, 51, 9_001, 18_001, 19_001, 19_981];
        for count in 2..=keys.len() {
            let mut bucket = existing.clone();
            bucket.push("行 尾".to_owned());
            bucket.extend(keys[..count].iter().rev().map(|n| format!("行 {n:05}")));
            let mut expected = bucket.clone();
            Lexicon::sort_phrases(&mut expected);
            Lexicon::merge_import(&mut bucket, existing.len());
            assert_eq!(bucket, expected, "count {count}");
        }
    }

    #[test]
    fn large_buckets_merge_repeated_runs_across_words_and_other_phrases() {
        let mut book = Lexicon::default();
        let mut seed = String::from("word,meaning\n");
        let mut incoming = String::from("word,meaning\n");
        for n in 0..128 {
            seed.push_str(&format!("go item{n:03},local\n行 人{n:03},local\n"));
            incoming.push_str(&format!(
                "go item{n:03}x,long\nterm{n},single\ngo x{n},short\n行 字{n:03},new\n"
            ));
        }
        Batch::decode(&seed).unwrap().apply(&mut book).unwrap();
        incoming.push_str("go item000,skip\n GO  X0 ,skip\ngood day,other\n行動 方案,other");
        let batch = Batch::decode(&incoming).unwrap();
        let revision = book.word_revision;
        let report = batch.apply(&mut book).unwrap();
        assert_eq!((report.added, report.skipped), (514, 2));
        assert_eq!(book.word_revision, revision + 1);
        assert_eq!(book.entries["go item000"].gloss, "local");
        assert_eq!(book.entries["go x0"].gloss, "short");
        assert_eq!(book.phrase_index["go"].len(), 384);
        assert_eq!(book.phrase_index["行"].len(), 256);
        let actual = std::mem::take(&mut book.phrase_index);
        book.rebuild_index();
        assert_eq!(actual, book.phrase_index);
    }

    #[test]
    fn single_word_import_invalidates_caches_only_on_addition() {
        use super::super::{ReviewCache, ReviewRows};
        let mut book = Lexicon::default();
        book.add_manual("stay put", "local", "", "").unwrap();
        let json = package(r#"{"word":"one","due":1},{"word":"two","due":2}"#);
        let before = book.focus_snapshot(None);
        book.review_cache = ReviewRows::build(&book.entries, &[], usize::MAX).unwrap();
        assert!(matches!(book.review_cache, ReviewCache::Ready(_)));
        Batch::decode(&json).unwrap().apply(&mut book).unwrap();
        assert!(matches!(book.review_cache, ReviewCache::Cold));
        assert!(book.due_cache.is_none());
        let after = book.focus_snapshot(Some(before.revision));
        assert_eq!(after.due, before.due + 2);
        assert_eq!(after.words.unwrap().len(), 3);
        assert_eq!(book.phrase_index.len(), 1);

        book.review_cache = ReviewRows::build(&book.entries, &[], usize::MAX).unwrap();
        let report = Batch::decode(&json).unwrap().apply(&mut book).unwrap();
        assert_eq!(report.added, 0);
        assert!(matches!(book.review_cache, ReviewCache::Ready(_)));
        assert!(book.due_cache.is_some());
        assert!(book.focus_snapshot(Some(after.revision)).words.is_none());
    }

    #[test]
    fn plain_pairs_match_quoted_pairs_for_record_and_unicode_boundaries() {
        for end in ["", "\n", "\r", "\r\n"] {
            let prefix = "\u{feff}word,meaning\r\n\r\n";
            let plain = format!("{prefix} Z  字 ,終\rİ,\n\nA,=literal\r\nz 字,last{end}");
            let quoted = format!("{prefix}\" Z  字 \",終\rİ,\n\nA,=literal\r\nz 字,last{end}");
            let first = Batch::decode(&plain).unwrap();
            let second = Batch::decode(&quoted).unwrap();
            assert_eq!(first.total, 4);
            assert_eq!(first.entries.len(), 3);
            assert_eq!(first.entries[0].definition, "終");
            assert_eq!(first.entries[1].word, "i\u{307}");
            assert_eq!(first.entries[2].definition, "=literal");
            assert_eq!(
                serde_json::to_vec(&first.entries).unwrap(),
                serde_json::to_vec(&second.entries).unwrap()
            );
        }
    }

    #[test]
    fn pair_field_limits_and_csv_errors_keep_their_precedence() {
        let max = "字".repeat(IMPORT_GLOSS_MAX);
        for first in ["same", "\"same\""] {
            let valid = format!("word,meaning\n{first},{max}\n");
            assert!(Batch::decode(&valid).is_ok());
            for bad in [format!("{max}字"), "bad\0text".to_owned()] {
                let duplicate = format!("{valid}SAME,{bad}\n");
                assert!(matches!(Batch::decode(&duplicate), Err(Error::Limit)));
                for malformed in ["one", "a,b,c", "a,b\""] {
                    let input = format!("{duplicate}{malformed}");
                    assert!(matches!(Batch::decode(&input), Err(Error::Invalid)));
                }
            }
            let rows = format!(
                "word,meaning\n{first},a\n{}",
                "a,b\n".repeat(MAX_IMPORT_ENTRIES - 1)
            );
            assert!(Batch::decode(&rows).is_ok());
            assert!(matches!(
                Batch::decode(&(rows.clone() + "x,y")),
                Err(Error::Limit)
            ));
            assert!(matches!(
                Batch::decode(&(rows + "x,y,z")),
                Err(Error::Invalid)
            ));
        }
    }

    #[test]
    fn csv_delimiters_after_quoted_and_unquoted_fields() {
        for sep in ["\r", "\n", "\r\n"] {
            let csv = format!(
                "word,meaning{sep}\"一\",\"a\"\"b{sep}c\"{sep}二,2{sep}三,{sep}\"四\",\"\""
            );
            let batch = Batch::decode(&csv).unwrap();
            assert_eq!(batch.total, 4);
            assert_eq!(batch.entries[0].gloss, format!("a\"b{sep}c"));
            assert_eq!(batch.entries[1].gloss, "2");
            assert!(batch.entries[2].gloss.is_empty());
            assert!(batch.entries[3].gloss.is_empty());
            for tail in ["字", " ", "\"", ","] {
                assert!(matches!(
                    Batch::decode(&format!("{csv}{tail}")),
                    Err(Error::Invalid)
                ));
            }
        }
    }

    #[test]
    fn csv_escaped_quotes_preserve_adjacent_unicode_and_record_boundaries() {
        for value in ["\"", "\"\"\"", "\"雪\"\"🦀\"", "a\"\"b,\r\n\"c\"", "尾\""] {
            let escaped = value.replace('"', "\"\"");
            let csv =
                format!("word,meaning\r\nfirst,\"{escaped}\"\r\nsecond,plain\nthird,\"{escaped}\"");
            let batch = Batch::decode(&csv).unwrap();
            assert_eq!(batch.entries.len(), 3);
            assert_eq!(batch.entries[0].gloss, value);
            assert_eq!(batch.entries[1].gloss, "plain");
            assert_eq!(batch.entries[2].definition, value);
            for tail in ["\"", "x", ",extra"] {
                assert!(matches!(
                    Batch::decode(&format!("{csv}{tail}")),
                    Err(Error::Invalid)
                ));
            }
        }
    }

    #[test]
    fn csv_limits_count_decoded_quotes_even_in_duplicate_rows() {
        let quotes = "\"\"".repeat(IMPORT_DEF_MAX);
        let csv = format!("word,meaning,encounters,context,app,definition\nw,g,1,,,\"{quotes}\"");
        let batch = Batch::decode(&csv).unwrap();
        assert_eq!(batch.entries[0].definition, "\"".repeat(IMPORT_DEF_MAX));
        let duplicate = format!("{csv}\nW,h,1,,,\"{quotes}\"\"\"");
        assert!(matches!(Batch::decode(&duplicate), Err(Error::Limit)));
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
    fn reused_csv_fields_do_not_leak_across_blank_or_shorter_rows() {
        let csv = concat!(
            "word,meaning,encounters,context,app,definition\r\n",
            "Long phrase,\"line\n,second\",123,Example,Demo,\"A\"\"B\"\r",
            "\r\n",
            "x,,0,,,\n",
            "雪,雪,2,雪が降る,,冰"
        );
        let batch = Batch::decode(csv).unwrap();
        assert_eq!(batch.total, 3);
        let short = &batch.entries[1];
        assert_eq!((short.word.as_str(), short.encounters), ("x", 0));
        assert!(
            short.gloss.is_empty() && short.definition.is_empty() && short.sightings.is_empty()
        );
        let last = &batch.entries[2];
        assert_eq!(last.sightings[0].sentence, "雪が降る");
        assert!(last.sightings[0].app.is_empty());
        assert_eq!(last.definition, "冰");
        for tail in ["\nx", "\nx,y,1,too,few", "\nx,y,2,,,,", "\nx,y,,,,"] {
            assert!(matches!(
                Batch::decode(&format!("{csv}{tail}")),
                Err(Error::Invalid)
            ));
        }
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
