//! A local, target-specific TSV dictionary. No application state or network I/O.
use std::borrow::Borrow;
use std::collections::HashSet;
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::Read;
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
    entries: HashSet<Entry>,
    targets: u8, // One bit per target_id present in this snapshot.
    definitions: String,
}

#[inline]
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

// The display buffer is shorter than the TSV (language and a tab removed
// per row). Every start fits in 24 bits, even for a full 16 MiB snapshot.
const _: () = assert!(MAX_BYTES <= 1 << 24);
const _: () = assert!(MAX_TERM < u8::MAX as usize);
const _: () = assert!(MAX_TERM + 1 + MAX_DEFINITION <= u16::MAX as usize);

#[derive(Debug)]
struct Span {
    start: [u8; 3],
    key_len: u8,
    display_len: [u8; 2],
}

// On 64-bit targets the tag, 25 key bytes and six bytes of metadata fit in
// 32 bytes. The key includes the language ID. Queries borrow either variant.
const INLINE: usize = 25;

#[derive(Debug)]
#[repr(u8)]
enum Entry {
    Short { span: Span, bytes: [u8; INLINE] },
    Long { span: Span, bytes: Box<[u8]> },
}

impl Entry {
    fn new(key: &[u8], start: usize, end: usize) -> Self {
        debug_assert!(start < end && end <= MAX_BYTES as usize);
        let [a, b, c, _] = (start as u32).to_le_bytes();
        let span = Span {
            start: [a, b, c],
            key_len: key.len() as u8,
            display_len: ((end - start) as u16).to_le_bytes(),
        };
        if key.len() > INLINE {
            return Self::Long {
                bytes: key.into(),
                span,
            };
        }
        let mut bytes = [0; INLINE];
        bytes[..key.len()].copy_from_slice(key);
        Self::Short { bytes, span }
    }

    #[inline(always)]
    fn display<'a>(&self, text: &'a str) -> Option<&'a str> {
        let (Self::Short { span, .. } | Self::Long { span, .. }) = self;
        let [a, b, c] = span.start;
        let start = u32::from_le_bytes([a, b, c, 0]) as usize;
        let len = u16::from_le_bytes(span.display_len) as usize;
        text.get(start..start + len)
    }

    #[inline(always)]
    fn key(&self) -> &[u8] {
        match self {
            Self::Short { bytes, span } => &bytes[..span.key_len as usize],
            Self::Long { bytes, .. } => bytes,
        }
    }
}

// Equality and hashing must both ignore display spelling and glosses.
impl Eq for Entry {}

impl PartialEq for Entry {
    fn eq(&self, other: &Self) -> bool {
        self.key() == other.key()
    }
}

impl Borrow<[u8]> for Entry {
    #[inline(always)]
    fn borrow(&self) -> &[u8] {
        self.key()
    }
}

impl Hash for Entry {
    fn hash<H: Hasher>(&self, state: &mut H) {
        self.key().hash(state);
    }
}

// Fold ASCII and copy unchanged UTF-8 bytes directly. Non-ASCII whitespace
// and U+2019 can only start with C2 or E1..E3. Mark those leading bytes
// with a value that cannot occur in UTF-8.
const UNICODE_CANDIDATE: u8 = 0xff;
const FOLD: [u8; 256] = {
    let mut table = [0; 256];
    let mut i = 0;
    while i < table.len() {
        table[i] = match i as u8 {
            b'\t'..=b'\r' => b' ',
            0xc2 | 0xe1..=0xe3 => UNICODE_CANDIDATE,
            b => b.to_ascii_lowercase(),
        };
        i += 1;
    }
    table
};

// The caller has already consumed the leading byte of a valid UTF-8
// character. Consume the rest only for White_Space or U+2019. Otherwise
// emit the lead unchanged and let the byte loop copy its continuation.
#[inline]
fn unicode_fold(lead: u8, rest: &[u8]) -> (u8, &[u8]) {
    match (lead, rest) {
        (0xc2, [0x85 | 0xa0, tail @ ..]) => (b' ', tail), // U+0085, U+00A0
        (0xe2, [0x80, 0x99, tail @ ..]) => (b'\'', tail), // U+2019
        // U+1680, U+2000..U+200A, U+2028, U+2029, U+202F, U+205F, U+3000.
        (0xe1, [0x9a, 0x80, tail @ ..])
        | (0xe2, [0x80, 0x80..=0x8a | 0xa8 | 0xa9 | 0xaf, tail @ ..])
        | (0xe2, [0x81, 0x9f, tail @ ..])
        | (0xe3, [0x80, 0x80, tail @ ..]) => (b' ', tail),
        _ => (lead, rest),
    }
}

// Callers trim and bound the input. The language byte and folded term
// fit in the supplied buffer because none of the substitutions expand UTF-8.
#[inline(always)]
fn normalize<'a>(target: u8, term: &str, scratch: &'a mut [u8]) -> &'a [u8] {
    scratch[0] = target;
    // Until a Unicode candidate or repeated space, each input byte yields
    // exactly one key byte. Bound the output once for that common case.
    let mut i = 0;
    let mut last = target;
    for (byte, out) in term.bytes().zip(&mut scratch[1..=term.len()]) {
        let folded = FOLD[byte as usize];
        if folded == UNICODE_CANDIDATE || (folded == b' ' && last == b' ') {
            break;
        }
        *out = folded;
        last = folded;
        i += 1;
    }

    // Resume at the first exceptional byte, keeping the folded prefix.
    let mut len = i + 1;
    let mut remaining = &term.as_bytes()[i..];
    while let Some((&lead, rest)) = remaining.split_first() {
        let folded = FOLD[lead as usize];
        let (folded, tail) = if folded == UNICODE_CANDIDATE {
            unicode_fold(lead, rest)
        } else {
            (folded, rest)
        };
        remaining = tail;
        // The initial language ID (0..=4) cannot be a space.
        if folded != b' ' || scratch[len - 1] != b' ' {
            scratch[len] = folded;
            len += 1;
        }
    }
    &scratch[..len]
}

// Printable ASCII at both ends rules out even Unicode whitespace there.
#[inline(always)]
fn trimmed(s: &str) -> &str {
    let bytes = s.as_bytes();
    match (bytes.first(), bytes.last()) {
        (Some(b'!'..=b'~'), Some(b'!'..=b'~')) => s,
        _ => s.trim(),
    }
}

// Only controls, field separators and the C1 prefix need a closer look.
const TSV_SPECIAL: [bool; 256] = {
    let mut table = [false; 256];
    let mut i = 0;
    while i < 32 {
        table[i] = true;
        i += 1;
    }
    table[127] = true;
    table[0xc2] = true;
    table
};

// Skip whole blocks only when no byte needs the TSV_SPECIAL checks below.
// Subtracting a repeated limit sets the high bit of a byte below that
// limit. Mask out bytes that already had a high bit. A borrow can flag a
// neighbor too, so use only the block-wide result, never individual bits.
#[inline]
fn plain_prefix_len(bytes: &[u8]) -> usize {
    const ONES: u64 = u64::from_ne_bytes([1; 8]);
    let below = |word: u64, limit| word.wrapping_sub(ONES * limit) & !word;
    let mut i = 0;
    while let Some(chunk) = bytes[i..].first_chunk::<8>() {
        let word = u64::from_ne_bytes(*chunk);
        // XOR turns DEL and the UTF-8 lead byte for C1 into zero bytes.
        let flags =
            below(word, 32) | below(word ^ (ONES * 0x7f), 1) | below(word ^ (ONES * 0xc2), 1);
        if flags & (ONES * 0x80) != 0 {
            break;
        }
        i += 8;
    }
    i
}

// Read one data row. Find its end and both tabs during the control scan.
// LF and CRLF terminate a row, but a lone CR (even at EOF) is invalid.
// All slice boundaries are ASCII delimiters or the end of the input.
fn fields<'a>(remaining: &mut &'a str) -> Option<(&'a str, &'a str, &'a str)> {
    let line = std::mem::take(remaining);
    let mut end = line.len();
    let mut tabs = [0; 2];
    let mut count = 0;
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if !TSV_SPECIAL[b as usize] {
            i += 1;
            continue;
        }
        match b {
            b'\t' => {
                *tabs.get_mut(count)? = i;
                count += 1;
            }
            b'\n' => {
                end = i;
                *remaining = &line[i + 1..];
                break;
            }
            b'\r' if bytes.get(i + 1) == Some(&b'\n') => {
                end = i;
                *remaining = &line[i + 2..];
                break;
            }
            // UTF-8 encodes C1 controls as C2 80..9F.
            0xc2 if !matches!(bytes.get(i + 1), Some(0x80..=0x9f)) => {}
            _ => return None,
        }
        // After a tab or a valid C2 prefix, scan the next run as bytes.
        // A block can end inside UTF-8. Only slice the str at delimiters.
        i += 1;
        i += plain_prefix_len(&bytes[i..]);
    }
    if count != 2 {
        return None;
    }
    let [first, second] = tabs;
    Some((
        trimmed(&line[..first]),
        trimmed(&line[first + 1..second]),
        trimmed(&line[second + 1..end]),
    ))
}

// Sample at most 4 KiB across the pack so a long header or a run of
// unusually short rows doesn't determine the whole allocation. A window
// can cut a code point: only count LF bytes, never slice the str here.
fn row_hint(text: &str) -> usize {
    const WINDOW: usize = 256;
    const WINDOWS: usize = 16;
    let stride = text.len().div_ceil(WINDOWS).max(WINDOW);
    let mut lines = 0;
    let mut sampled = 0;
    for (i, block) in text.as_bytes().chunks(stride).enumerate() {
        let len = block.len().min(WINDOW);
        // Offset successive windows so fixed-width records do not always
        // meet the same window boundary when the stride spans whole rows.
        let center = (block.len() - len) / 2;
        let start = center.saturating_sub(i * WINDOW / WINDOWS);
        lines += block[start..start + len]
            .iter()
            .filter(|&&b| b == b'\n')
            .count();
        sampled += len;
    }
    if sampled == text.len() {
        return lines + usize::from(!text.is_empty() && !text.ends_with('\n'));
    }
    // Bound the effects of blank lines and sparse samples. This is only
    // a reservation hint; the actual number of entries enforces MAX_ROWS.
    let bytes_per_line = (sampled / lines.max(1)).clamp(8, 512);
    (text.len() / bytes_per_line).min(MAX_ROWS)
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
        let mut entries = HashSet::with_capacity(row_hint(text));
        let mut targets = 0;
        let mut definitions = String::with_capacity(text.len());
        let mut scratch = [0; MAX_TERM + 1];
        let mut remaining = text.strip_prefix('\u{feff}').unwrap_or(text);
        let mut line_no = 0;
        while !remaining.is_empty() {
            line_no += 1;
            // Skip comments and blank lines before checking controls or
            // the row limit. Unpadded language codes need no pre-scan.
            if !matches!(remaining.as_bytes().first(), Some(b'a'..=b'z')) {
                let (line, rest) = remaining.split_once('\n').unwrap_or((remaining, ""));
                let trimmed = line.trim_start();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    remaining = rest;
                    continue;
                }
            }
            if entries.len() == MAX_ROWS {
                return Err(LoadError::TooLarge);
            }
            let invalid = LoadError::Invalid(line_no);
            let (lang, term, definition) = fields(&mut remaining).ok_or(invalid)?;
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
            let key = normalize(target, term, &mut scratch);
            if !entries.insert(Entry::new(key, start, definitions.len())) {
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

    // Let the resolver reject absent languages without a separate call.
    #[inline(always)]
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
        let (mut short, mut long);
        let key = if term.len() < INLINE {
            short = [0; INLINE];
            normalize(target, term, &mut short)
        } else {
            long = [0; MAX_TERM + 1];
            normalize(target, term, &mut long)
        };
        let entry = self.entries.get(key)?;
        entry.display(&self.definitions)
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
        for len in [15, 16, 21, 22, 23, INLINE - 1, INLINE, MAX_TERM - 2] {
            let tail = "a".repeat(len - "查 ".len());
            let term = format!("查\u{3000}{}", tail.to_ascii_uppercase());
            let query = format!("查 {tail}");
            let text = format!("zh-CN\t{term}\t简\nzh-TW\t{term}\t繁");
            let pack = Pack::parse(&text).unwrap();
            assert_eq!(pack.count(), 2);
            for key in &pack.entries {
                assert_eq!(matches!(key, Entry::Short { .. }), len < INLINE);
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
    fn repeated_gaps_switch_scratch_sizes_without_changing_the_key() {
        let term = format!("A {}", "b".repeat(INLINE - 3));
        assert_eq!(term.len(), INLINE - 1);
        let text = format!("en\t{term}\tone\nja\t{term}\ttwo");
        let loaded = Pack::parse(&text);
        let english = format!("{term}\none");
        let japanese = format!("{term}\ntwo");
        for size in (term.len()..=MAX_TERM).chain([term.len()]) {
            let query = format!(
                "a{}{}",
                "\t".repeat(size - term.len() + 1),
                "B".repeat(INLINE - 3)
            );
            assert_eq!(query.len(), size);
            assert_eq!(
                resolve(&loaded, "en", &query, true),
                Ok(Some(english.as_str()))
            );
            assert_eq!(
                resolve(&loaded, "ja", &query, false),
                Ok(Some(japanese.as_str()))
            );
            let miss = query.replace('B', "C");
            assert_eq!(resolve(&loaded, "en", &miss, false), Ok(None));
            assert_eq!(resolve(&loaded, "en", &miss, true), Err("dictionaryMiss"));
        }
        let oversized = format!("A{}{}", " ".repeat(MAX_TERM - term.len() + 2), &term[2..]);
        assert_eq!(oversized.len(), MAX_TERM + 1);
        assert_eq!(resolve(&loaded, "en", &oversized, false), Ok(None));
        assert_eq!(
            resolve(&loaded, "en", &oversized, true),
            Err("dictionaryMiss")
        );
    }

    #[test]
    fn compact_entries_preserve_late_offsets_and_maximum_display_lengths() {
        #[cfg(target_pointer_width = "64")]
        assert_eq!(std::mem::size_of::<Entry>(), 32);

        use std::fmt::Write;
        let term = "W".repeat(MAX_TERM);
        let gloss = "g".repeat(MAX_DEFINITION);
        let tail = format!("ko\t{term}\t{gloss}\nzh-TW\t查詞\t末行");
        let mut text = String::with_capacity(MAX_BYTES as usize);
        for n in 0..2044 {
            writeln!(text, "en\t{n}\t{gloss}").unwrap();
        }
        // Fill to exactly 16 MiB without shifting the display offsets.
        let padding = MAX_BYTES as usize - text.len() - tail.len() - 2;
        text.push('#');
        text.push_str(&"x".repeat(padding));
        text.push('\n');
        text.push_str(&tail);
        assert_eq!(text.len(), MAX_BYTES as usize);
        let pack = Pack::parse(&text).unwrap();
        let expected = format!("{term}\n{gloss}");
        assert_eq!(
            pack.lookup("ko", &term.to_ascii_lowercase()),
            Some(expected.as_str())
        );
        assert_eq!(pack.lookup("zh-TW", "查詞"), Some("查詞\n末行"));
        assert_eq!(pack.count(), 2046);
    }

    #[test]
    fn a_sparse_header_does_not_hide_normalized_duplicates() {
        use std::fmt::Write;
        let mut text = format!("#{}\n", "x".repeat(4096));
        for n in 0..5000 {
            writeln!(text, "en\t{n}\tx").unwrap();
        }
        let word = "A".repeat(INLINE);
        writeln!(text, "en\t{word}\tfirst").unwrap();
        let pack = Pack::parse(&text).unwrap();
        assert_eq!(pack.lookup("en", "4999"), Some("4999\nx"));
        writeln!(text, "en\t{}\tsecond", word.to_ascii_lowercase()).unwrap();
        assert_eq!(Pack::parse(&text).unwrap_err(), LoadError::Invalid(5003));
    }

    #[test]
    fn underestimated_capacity_preserves_entries_and_duplicate_line_numbers() {
        use std::fmt::Write;
        // Each sampling window falls inside a comment between groups of rows.
        let mut text = String::new();
        let comment = "x".repeat(4096);
        for group in 0..16 {
            for n in 0..100 {
                writeln!(text, "en\tKey{group:02}{n:02}\tx").unwrap();
            }
            writeln!(text, "#{comment}").unwrap();
        }
        let initial = HashSet::<Entry>::with_capacity(row_hint(&text)).capacity();
        let pack = Pack::parse(&text).unwrap();
        assert!(initial < pack.count());
        assert_eq!(pack.count(), 1600);
        assert_eq!(pack.lookup("en", "key0000"), Some("Key0000\nx"));
        assert_eq!(pack.lookup("en", "key1599"), Some("Key1599\nx"));
        text.push_str("en\tKEY0000\tduplicate");
        assert_eq!(Pack::parse(&text).unwrap_err(), LoadError::Invalid(1617));
    }

    #[test]
    fn row_estimate_samples_past_both_sparse_and_dense_headers() {
        assert_eq!(row_hint(""), 0);
        assert_eq!(row_hint("a\nb"), 2);
        assert_eq!(row_hint("a\nb\n"), 2);
        // Windows may start or end inside a multibyte character.
        for header in [format!("#{}\n", "x".repeat(8192)), "\n".repeat(4096)] {
            let body = "zh-CN\tword\t多語言詞條解釋測試文字與符號。🌊\n".repeat(20_000);
            let hint = row_hint(&(header + &body));
            assert!((18_000..=23_000).contains(&hint), "{hint}");
        }
        assert_eq!(row_hint(&"\n".repeat(2_000_000)), MAX_ROWS);
    }

    #[test]
    fn row_estimate_avoids_repeated_boundaries_on_fixed_width_rows() {
        // 20,000 / 16 is an integer. Identically centred 256-byte windows
        // could all see either one or three lines instead of about two.
        for width in [96, 100, 120, 128, 136, 144] {
            let row = format!("{}\n", "a".repeat(width - 1));
            let hint = row_hint(&row.repeat(20_000));
            assert!(
                (18_000..=22_000).contains(&hint),
                "width={width}, hint={hint}"
            );
        }
    }

    #[test]
    fn block_scan_matches_the_scalar_table_in_every_lane() {
        for lane in 0..8 {
            for byte in 0..=u8::MAX {
                // Spaces and '~' also exercise borrows between adjacent bytes.
                let mut bytes = *b"ordinary ~ ~ ~ ~trailing!";
                bytes[8 + lane] = byte;
                let expected = if TSV_SPECIAL[byte as usize] { 8 } else { 24 };
                assert_eq!(plain_prefix_len(&bytes), expected, "{lane} {byte}");
            }
        }
    }

    #[test]
    fn block_scan_preserves_utf8_and_rejects_late_controls_on_their_row() {
        for n in 8..16 {
            let pad = "a".repeat(n);
            let term = format!("{pad}字🦀");
            let gloss = format!("{pad}¡{pad}釋義");
            let prefix = format!("# header\nen\tword\tfirst\r\nja\t{term}\t{gloss}");
            let text = format!("{prefix}\r\nko\tlast\t끝");
            let pack = Pack::parse(&text).unwrap();
            assert_eq!(
                pack.lookup("ja", &term),
                Some(format!("{term}\n{gloss}").as_str())
            );
            assert_eq!(pack.lookup("ko", "last"), Some("last\n끝"));
            for bad in ["\0", "\t", "\r", "\x7f", "\u{80}", "\u{9f}"] {
                let text = format!("{prefix}{pad}{bad}suffix\nko\tlast\t끝");
                assert_eq!(Pack::parse(&text).unwrap_err(), LoadError::Invalid(3));
            }
        }
    }

    #[test]
    fn one_pass_rows_preserve_line_numbers_crlf_and_comment_exceptions() {
        let prefix = "\u{feff}  # note\t\t\t\0\r\n\u{3000}\n en \tA\t first \r\n\t\n";
        let valid = "zh-TW\t術語\t釋義";
        for suffix in ["", "\n", "\r\n", "\n\n\t\r\n# tail\0"] {
            let pack = Pack::parse(&format!("{prefix}{valid}{suffix}")).unwrap();
            assert_eq!(pack.count(), 2);
            assert_eq!(pack.lookup("en", "a"), Some("A\nfirst"));
            assert_eq!(pack.lookup("zh-TW", "術語"), Some("術語\n釋義"));
        }
        for bad in [
            "en\ta",
            "en\tA\tx",
            "ja\tB\t",
            "ja\tB\tC\r",
            "ja\tB\tC\r\r\n",
            "ja\tB\rC\tx",
            "ja\tB\tC\tD",
            "ja\tB\tC\u{85}",
        ] {
            let text = format!("{prefix}{bad}");
            assert_eq!(
                Pack::parse(&text).unwrap_err(),
                LoadError::Invalid(5),
                "{bad:?}"
            );
        }
        // A missing delimiter must not be borrowed from the next row.
        let text = format!("{prefix}ko\tB\r\n{valid}");
        assert_eq!(Pack::parse(&text).unwrap_err(), LoadError::Invalid(5));
    }

    #[test]
    fn unicode_candidates_can_repeat_before_later_substitutions() {
        let term = "¡가のᚠ—カ\u{3000}\u{2002}  A’s\u{a0}Ｂ’Z";
        let pack = Pack::parse(&format!("ja\t{term}\t見出し")).unwrap();
        let expected = format!("{term}\n見出し");
        assert_eq!(
            pack.lookup("ja", "¡가のᚠ—カ a's Ｂ'z"),
            Some(expected.as_str())
        );
        let duplicate = format!("ja\t{term}\tx\nja\t¡가のᚠ—カ a's Ｂ'z\ty");
        assert_eq!(Pack::parse(&duplicate).unwrap_err(), LoadError::Invalid(2));
    }

    #[test]
    fn folding_resumes_at_every_prefix_length_in_an_exact_size_buffer() {
        let mut scratch = [0; MAX_TERM + 1];
        for (suffix, expected) in [
            ("Z", "z"),
            ("X \t Y", "x y"),
            ("\u{a0} \u{3000}Y", " y"),
            ("’S", "'s"),
            ("。A", "。a"),
            ("猫🦀  Y", "猫🦀 y"),
        ] {
            for n in 0..=MAX_TERM - suffix.len() {
                let input = format!("{}{suffix}", "A".repeat(n));
                let term = input.trim();
                let key = normalize(3, term, &mut scratch[..=term.len()]);
                let want = format!("{}{expected}", "a".repeat(n));
                assert_eq!(key[0], 3);
                assert_eq!(&key[1..], want.trim().as_bytes(), "{input:?}");
            }
        }
    }

    #[test]
    fn byte_loop_covers_all_unicode_substitutions_and_preserves_neighbors() {
        let mut scratch = [0; MAX_TERM + 1];
        for ch in char::MIN..=char::MAX {
            if !ch.is_whitespace() && ch != '’' {
                continue;
            }
            let input = format!("猫🦀A{ch}ＢZ");
            let key = normalize(1, &input, &mut scratch);
            let expected = if ch == '’' {
                "猫🦀a'Ｂz"
            } else {
                "猫🦀a Ｂz"
            };
            assert_eq!(&key[1..], expected.as_bytes(), "{ch:?}");
        }
    }

    #[test]
    fn unicode_fold_matches_std_and_consumes_only_matching_bytes() {
        let mut buf = [0; 5];
        for ch in char::MIN..=char::MAX {
            let len = ch.encode_utf8(&mut buf).len();
            if FOLD[buf[0] as usize] != UNICODE_CANDIDATE {
                continue;
            }
            buf[len] = b'Z';
            let rest = &buf[1..=len];
            let expected = match ch {
                '’' => (b'\'', &buf[len..=len]),
                c if c.is_whitespace() => (b' ', &buf[len..=len]),
                _ => (buf[0], rest),
            };
            assert_eq!(unicode_fold(buf[0], rest), expected, "{ch:?}");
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
    fn whitespace_runs_cross_ascii_and_unicode_without_changing_the_display() {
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
                let text = format!("en\ta{ch}b\tx");
                assert_eq!(
                    Pack::parse(&text).unwrap_err(),
                    LoadError::Invalid(1),
                    "{code}"
                );
            }
        }
        assert_eq!(Pack::parse("").unwrap_err(), LoadError::Empty);
        for malformed in ["en", "en\ta", "en\ta\tb\t", "en\ta\tb\tc"] {
            assert_eq!(Pack::parse(malformed).unwrap_err(), LoadError::Invalid(1));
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
        text.push_str("\t\r\n # ignored\0\n");
        assert_eq!(Pack::parse(&text).unwrap().count(), MAX_ROWS);
        // The row limit precedes validation of a non-comment data row.
        let end = text.len();
        for row in ["en\textra\tvalue", "bad"] {
            text.truncate(end);
            text.push_str(row);
            assert_eq!(Pack::parse(&text).unwrap_err(), LoadError::TooLarge);
        }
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
