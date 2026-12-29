//! Small, bounded decoder for the public GitHub Releases response. No app data or I/O.
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, cmp::Ordering, ops::Range, sync::Arc};

pub const LATEST_RELEASE: &str = "https://api.github.com/repos/lyinet/glance/releases/latest";
pub const RELEASES_PAGE: &str = "https://github.com/lyinet/glance/releases";
const MAX_BYTES: usize = 256 * 1024;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckError {
    Network,
    Limited,
    Unavailable,
    Invalid,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Available,
    Current,
    Ahead,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct VersionCheck {
    current: &'static str,
    latest: Arc<str>,
    status: Status,
}

// Ignore descriptions, URLs and assets. Only a stable version is displayed.
#[derive(Deserialize)]
struct Release<'a> {
    #[serde(borrow)]
    tag_name: Cow<'a, str>,
    draft: bool,
    prerelease: bool,
}

#[derive(Default)]
pub struct ReleaseCache(Option<(String, VersionCheck)>);

pub enum ReleaseResponse {
    Unchanged(VersionCheck),
    Download(ReleaseDownload),
}

pub fn allows_storage(control: &str) -> bool {
    !control
        .split(',')
        .any(|directive| directive.trim().eq_ignore_ascii_case("no-store"))
}

fn opaque_tag(tag: &str) -> &str {
    tag.strip_prefix("W/").unwrap_or(tag)
}

fn valid_tag(tag: &str) -> bool {
    tag.len() <= 256
        && opaque_tag(tag)
            .strip_prefix('"')
            .and_then(|value| value.strip_suffix('"'))
            .is_some_and(|value| {
                value
                    .bytes()
                    .all(|byte| byte.is_ascii_graphic() && byte != b'"')
            })
}

impl ReleaseCache {
    pub fn validator(&self) -> Option<&str> {
        self.0.as_ref().map(|(tag, _)| tag.as_str())
    }

    pub fn begin(
        &mut self,
        status: u16,
        length: Option<u64>,
        etag: Option<&str>,
        store: bool,
    ) -> Result<ReleaseResponse, CheckError> {
        if status == 304 {
            let (saved, result) = self.0.as_ref().ok_or(CheckError::Invalid)?;
            if etag.is_some_and(|tag| opaque_tag(tag) != opaque_tag(saved)) {
                self.0 = None;
                return Err(CheckError::Invalid);
            }
            let result = result.clone();
            if !store {
                self.0 = None;
            }
            return Ok(ReleaseResponse::Unchanged(result));
        }
        self.0 = None;
        let mut download = ReleaseDownload::new(status, length)?;
        download.etag = etag
            .filter(|tag| store && valid_tag(tag))
            .map(str::to_owned);
        Ok(ReleaseResponse::Download(download))
    }

    pub fn finish(
        &mut self,
        mut body: ReleaseBody<'_>,
        current: &'static str,
    ) -> Result<VersionCheck, CheckError> {
        // Only shorten a complete response, after the stream size checks.
        body.compact_notes();
        let result = body.compare(current)?;
        self.0 = body.download.etag.map(|tag| (tag, result.clone()));
        Ok(result)
    }
}

#[derive(Debug)]
pub struct ReleaseDownload {
    length_hint: usize,
    etag: Option<String>,
}

impl ReleaseDownload {
    fn new(status: u16, length: Option<u64>) -> Result<Self, CheckError> {
        match status {
            200 => {}
            403 | 429 => return Err(CheckError::Limited),
            404 => return Err(CheckError::Unavailable),
            _ => return Err(CheckError::Network),
        }
        if length.is_some_and(|n| n > MAX_BYTES as u64) {
            return Err(CheckError::Invalid);
        }
        Ok(Self {
            length_hint: length.unwrap_or_default() as usize,
            etag: None,
        })
    }

    // A complete first chunk can be parsed in place, but only after reaching EOF.
    pub fn start(self, first: &[u8]) -> Result<ReleaseBody<'_>, CheckError> {
        if first.len() > MAX_BYTES {
            return Err(CheckError::Invalid);
        }
        Ok(ReleaseBody {
            download: self,
            bytes: Cow::Borrowed(first),
        })
    }
}

#[derive(Debug)]
pub struct ReleaseBody<'a> {
    download: ReleaseDownload,
    bytes: Cow<'a, [u8]>,
}

// Compare unsigned bytes so UTF-8 continuation bytes never look like controls.
// Only pass complete blocks to the vector loads. Check the final 0–63 bytes directly.
fn has_raw_control(bytes: &[u8]) -> bool {
    let (blocks, tail) = bytes.as_chunks::<64>();
    blocks.iter().any(block_has_control) || tail.iter().any(|&b| b < 0x20)
}

#[cfg(all(target_arch = "x86_64", target_feature = "sse2"))]
fn block_has_control(block: &[u8; 64]) -> bool {
    use std::arch::x86_64::*;

    // SAFETY: SSE2 is enabled and four unaligned 16-byte loads fit in the array.
    unsafe {
        let p = block.as_ptr().cast();
        let lo = _mm_min_epu8(_mm_loadu_si128(p), _mm_loadu_si128(p.add(1)));
        let hi = _mm_min_epu8(_mm_loadu_si128(p.add(2)), _mm_loadu_si128(p.add(3)));
        // Saturating subtraction gives zero exactly for minima below 0x20.
        let excess = _mm_subs_epu8(_mm_min_epu8(lo, hi), _mm_set1_epi8(0x1f));
        _mm_movemask_epi8(_mm_cmpeq_epi8(excess, _mm_setzero_si128())) != 0
    }
}

#[cfg(all(target_arch = "aarch64", target_feature = "neon"))]
fn block_has_control(block: &[u8; 64]) -> bool {
    use std::arch::aarch64::*;

    // SAFETY: NEON is enabled and these byte loads cover exactly the 64-byte array.
    unsafe {
        let p = block.as_ptr();
        let lo = vminq_u8(vld1q_u8(p), vld1q_u8(p.add(16)));
        let hi = vminq_u8(vld1q_u8(p.add(32)), vld1q_u8(p.add(48)));
        vminvq_u8(vminq_u8(lo, hi)) < 0x20
    }
}

#[cfg(not(any(
    all(target_arch = "x86_64", target_feature = "sse2"),
    all(target_arch = "aarch64", target_feature = "neon")
)))]
fn block_has_control(block: &[u8; 64]) -> bool {
    block.iter().any(|&b| b < 0x20)
}

// Consume each simple escape as a pair, including escaped quotes and
// backslashes. Leave Unicode escapes and invalid syntax to serde_json.
fn notes_len(notes: &[u8]) -> Option<usize> {
    // One lookup per escape, even when many pairs occur back to back.
    const SIMPLE: [bool; 256] = {
        let mut valid = [false; 256];
        let mut i = 0;
        while i < valid.len() {
            valid[i] = matches!(
                i as u8,
                b'"' | b'\\' | b'/' | b'b' | b'f' | b'n' | b'r' | b't'
            );
            i += 1;
        }
        valid
    };
    const SHORT: usize = 8;
    let mut rest = notes;
    let mut short_gap = false;
    loop {
        rest = match rest {
            [b'"', ..] => return Some(notes.len() - rest.len()),
            // Handle CRLF as a pair. Longer runs can check four more codes at
            // a time without returning to the gap search between pairs.
            [b'\\', first, b'\\', second, tail @ ..] => {
                if !(SIMPLE[*first as usize] && SIMPLE[*second as usize]) {
                    return None;
                }
                rest = tail;
                while let [b'\\', a, b'\\', b, b'\\', c, b'\\', d, next @ ..] = rest {
                    if !(SIMPLE[*a as usize]
                        & SIMPLE[*b as usize]
                        & SIMPLE[*c as usize]
                        & SIMPLE[*d as usize])
                    {
                        return None;
                    }
                    rest = next;
                }
                rest
            }
            [b'\\', code, tail @ ..] if SIMPLE[*code as usize] => tail,
            [b'\\', ..] => return None,
            [_, b'"' | b'\\', ..] => &rest[1..],
            _ => {
                // Short lines often repeat. Probe just the next few bytes
                // in that case, keeping the bulk search for longer text.
                let search = || memchr::memchr2(b'"', b'\\', rest);
                let gap = if short_gap {
                    rest[..rest.len().min(SHORT)]
                        .iter()
                        .position(|b| matches!(b, b'"' | b'\\'))
                        .or_else(search)?
                } else {
                    search()?
                };
                short_gap = gap < SHORT;
                &rest[gap..]
            }
        };
    }
}

// Keep the key, both quotes and everything outside a long, ignored notes
// string for serde_json. A literal "body" followed by a colon can only be a
// member name in valid JSON. Never start at an escaped quote inside a string.
fn notes_range(input: &[u8]) -> Option<Range<usize>> {
    if input.len() < 4096 {
        return None;
    }
    // Bound searches through unrelated metadata and leave at most a
    // quarter of the response to copy when the first chunk is borrowed.
    let key = br#""body""#;
    let prefix = &input[..(input.len() / 4).min(8192)];
    let pos = memchr::memmem::find(prefix, key)?;
    if pos > 0 && input[pos - 1] == b'\\' {
        return None;
    }
    let notes = input[pos + key.len()..]
        .trim_ascii_start()
        .strip_prefix(b":")?
        .trim_ascii_start()
        .strip_prefix(b"\"")?;
    let end = notes_len(notes)?;
    if end * 4 < input.len() * 3 || has_raw_control(&notes[..end]) {
        return None;
    }
    let start = input.len() - notes.len();
    Some(start..start + end)
}

impl ReleaseBody<'_> {
    pub fn append(&mut self, bytes: &[u8]) -> Result<(), CheckError> {
        if bytes.len() > MAX_BYTES - self.bytes.len() {
            return Err(CheckError::Invalid);
        }
        match &mut self.bytes {
            Cow::Owned(buffer) => buffer.extend_from_slice(bytes),
            Cow::Borrowed(_) if bytes.is_empty() => {}
            Cow::Borrowed(first) => {
                let capacity = self.download.length_hint.max(first.len() + bytes.len());
                let mut buffer = Vec::with_capacity(capacity);
                buffer.extend_from_slice(first);
                buffer.extend_from_slice(bytes);
                self.bytes = Cow::Owned(buffer);
            }
        }
        Ok(())
    }

    fn compact_notes(&mut self) {
        let Some(range) = notes_range(&self.bytes) else {
            return;
        };
        match &mut self.bytes {
            Cow::Borrowed(first) => {
                self.bytes = Cow::Owned([&first[..range.start], &first[range.end..]].concat());
            }
            Cow::Owned(buffer) => {
                buffer.drain(range);
            }
        }
    }

    fn compare(&self, current: &'static str) -> Result<VersionCheck, CheckError> {
        use CheckError::Invalid;
        if self.bytes.iter().find(|byte| !byte.is_ascii_whitespace()) != Some(&b'{') {
            return Err(Invalid);
        }
        let release: Release = serde_json::from_slice(&self.bytes).map_err(|_| Invalid)?;
        if release.draft || release.prerelease || release.tag_name.len() > 96 {
            return Err(Invalid);
        }
        let tag = release
            .tag_name
            .strip_prefix(['v', 'V'])
            .unwrap_or(&release.tag_name);
        let latest = Version::parse(tag).map_err(|_| Invalid)?;
        if !latest.pre.is_empty() {
            return Err(Invalid);
        }
        let installed = Version::parse(current).map_err(|_| Invalid)?;
        let status = match installed.cmp_precedence(&latest) {
            Ordering::Less => Status::Available,
            Ordering::Equal => Status::Current,
            Ordering::Greater => Status::Ahead,
        };
        Ok(VersionCheck {
            current,
            latest: Arc::from(tag),
            status,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn check(current: &'static str, tag: &str) -> Result<VersionCheck, CheckError> {
        let input = json!({
            "tag_name": tag, "draft": false, "prerelease": false,
            "body": "ignored", "html_url": "https://example.invalid", "assets": [{}]
        });
        let bytes = serde_json::to_vec(&input).unwrap();
        let mut parts = bytes.chunks(7);
        let mut body = ReleaseDownload::new(200, None)?.start(parts.next().unwrap())?;
        for part in parts {
            body.append(part)?;
        }
        body.compare(current)
    }

    fn download(
        cache: &mut ReleaseCache,
        etag: Option<&str>,
        store: bool,
        tag: &str,
    ) -> Result<VersionCheck, CheckError> {
        let ReleaseResponse::Download(download) = cache.begin(200, None, etag, store)? else {
            panic!("expected a response body");
        };
        let data = json!({"tag_name": tag, "draft": false, "prerelease": false});
        let bytes = serde_json::to_vec(&data).unwrap();
        cache.finish(download.start(&bytes)?, "0.99.0")
    }

    #[test]
    fn only_reuses_a_confirmed_release_for_the_requested_validator() {
        let mut cache = ReleaseCache::default();
        assert!(matches!(
            cache.begin(304, None, None, true),
            Err(CheckError::Invalid)
        ));
        for (tag, version) in [(r#"W/"first""#, "v0.99.1"), (r#""next""#, "v0.99.0")] {
            let expected = download(&mut cache, Some(tag), true, version).unwrap();
            for returned in [Some(tag), Some(opaque_tag(tag)), None] {
                assert_eq!(cache.validator(), Some(tag));
                let reply = cache.begin(304, Some(u64::MAX), returned, true).unwrap();
                let ReleaseResponse::Unchanged(value) = reply else {
                    panic!("expected a revalidated result");
                };
                assert_eq!(value, expected);
                assert!(Arc::ptr_eq(&value.latest, &expected.latest));
            }
        }
        assert!(matches!(
            cache.begin(304, None, Some(r#""other""#), true),
            Err(CheckError::Invalid)
        ));
        assert_eq!(cache.validator(), None);
    }

    #[test]
    fn invalid_or_missing_validators_do_not_prevent_a_fresh_check() {
        let mut cache = ReleaseCache::default();
        let long = format!("\"{}\"", "a".repeat(255));
        for tag in [
            None,
            Some(""),
            Some("*"),
            Some("bare"),
            Some("\"a\",\"b\""),
            Some("W/\"a\nb\""),
            Some(long.as_str()),
        ] {
            download(&mut cache, Some("\"old\""), true, "v0.99.0").unwrap();
            let fresh = download(&mut cache, tag, true, "v0.99.1").unwrap();
            assert_eq!(fresh.status, Status::Available);
            assert_eq!(cache.validator(), None);
        }
    }

    #[test]
    fn no_store_prevents_retention_after_download_or_revalidation() {
        let mut cache = ReleaseCache::default();
        let tag = Some("\"release\"");
        assert!(!allows_storage("public, No-Store , max-age=0"));
        assert!(allows_storage("private, no-cache"));
        download(&mut cache, tag, false, "v0.99.1").unwrap();
        assert_eq!(cache.validator(), None);
        let expected = download(&mut cache, tag, true, "v0.99.1").unwrap();
        let reply = cache.begin(304, None, tag, false).unwrap();
        assert!(matches!(reply, ReleaseResponse::Unchanged(value) if value == expected));
        assert_eq!(cache.validator(), None);
    }

    #[test]
    fn failed_or_partial_refreshes_never_return_the_previous_success() {
        let mut cache = ReleaseCache::default();
        let tag = Some("\"release\"");
        for status in [403, 404, 429, 503, 200] {
            download(&mut cache, tag, true, "v0.99.0").unwrap();
            assert!(cache.begin(status, Some(u64::MAX), tag, true).is_err());
            assert_eq!(cache.validator(), None);
        }
        download(&mut cache, tag, true, "v0.99.0").unwrap();
        assert!(download(&mut cache, tag, true, "v0.99.1-rc.1").is_err());
        assert_eq!(cache.validator(), None);
        download(&mut cache, tag, true, "v0.99.0").unwrap();
        let ReleaseResponse::Download(download) = cache.begin(200, Some(1), tag, true).unwrap()
        else {
            panic!("expected a response body");
        };
        let mut body = download.start(b"{").unwrap();
        assert!(body.append(&vec![0; MAX_BYTES]).is_err());
        assert!(cache.begin(304, None, tag, true).is_err());
    }

    #[test]
    fn compare_numeric_components_and_ignore_build_metadata() {
        for (current, tag, expected) in [
            ("0.9.9", "v0.10.0", Status::Available),
            ("0.99.0", "0.99.1", Status::Available),
            ("0.99.0-rc.2", "V0.99.0", Status::Available),
            ("0.99.0", "v0.99.0", Status::Current),
            ("0.99.0+mac.1", "v0.99.0+mac.2", Status::Current),
            ("0.99.0", "v0.98.99", Status::Ahead),
            ("0.100.0", "0.99.9", Status::Ahead),
        ] {
            assert_eq!(check(current, tag).unwrap().status, expected);
        }
    }

    #[test]
    fn sends_only_validated_versions_and_known_codes() {
        let result = check("0.9.0", "v0.10.2").unwrap();
        assert_eq!(
            serde_json::to_value(result).unwrap(),
            json!({"current":"0.9.0","latest":"0.10.2","status":"available"})
        );
        assert_eq!(serde_json::to_value(Status::Current).unwrap(), "current");
        assert_eq!(serde_json::to_value(Status::Ahead).unwrap(), "ahead");
        for (code, name) in [
            (CheckError::Limited, "limited"),
            (CheckError::Network, "network"),
            (CheckError::Invalid, "invalid"),
            (CheckError::Unavailable, "unavailable"),
        ] {
            assert_eq!(serde_json::to_value(code).unwrap(), name);
        }
    }

    #[test]
    fn rejects_malformed_versions_and_preview_tags() {
        for tag in [
            "",
            "v",
            "0.90",
            "vv0.99.1",
            "0.99.01",
            "v0.99.1-rc.1",
            "0.99.1\n",
            "0.99.1/extra",
            "0.99.1<script>",
            "18446744073709551616.0.0",
        ] {
            assert_eq!(check("0.99.0", tag), Err(CheckError::Invalid));
        }
        assert_eq!(
            check("0.99.0", &format!("0.99.1+{}", "a".repeat(96))),
            Err(CheckError::Invalid)
        );
        assert_eq!(check("unknown", "v0.99.1"), Err(CheckError::Invalid));
    }

    #[test]
    fn rejects_drafts_previews_missing_fields_and_invalid_bodies() {
        for text in [
            r#"{"tag_name":"v0.99.2","draft":true,"prerelease":false}"#,
            r#"{"tag_name":"v0.99.2","draft":false,"prerelease":true}"#,
            r#"{"tag_name":"v0.99.2"}"#,
            r#"{"tag_name":false,"draft":false,"prerelease":false}"#,
            "[]",
            r#"["v0.99.2",false,false]"#,
            "null",
            "<html>",
            "{",
        ] {
            let body = ReleaseDownload::new(200, None)
                .unwrap()
                .start(text.as_bytes())
                .unwrap();
            assert_eq!(body.compare("0.99.0"), Err(CheckError::Invalid));
        }
    }

    #[test]
    fn status_errors_take_priority_over_response_body() {
        for (status, expected) in [
            (403, CheckError::Limited),
            (429, CheckError::Limited),
            (404, CheckError::Unavailable),
            (302, CheckError::Network),
            (204, CheckError::Network),
            (503, CheckError::Network),
        ] {
            assert_eq!(
                ReleaseDownload::new(status, Some(u64::MAX)).unwrap_err(),
                expected
            );
        }
    }

    #[test]
    fn caps_declared_and_streamed_size_even_if_header_is_wrong() {
        assert_eq!(
            ReleaseDownload::new(200, Some(MAX_BYTES as u64 + 1)).unwrap_err(),
            CheckError::Invalid
        );
        let bytes = vec![b' '; MAX_BYTES + 1];
        for length in [None, Some(1), Some(MAX_BYTES as u64)] {
            let download = || ReleaseDownload::new(200, length).unwrap();
            assert_eq!(download().start(&bytes).unwrap_err(), CheckError::Invalid);
            let mut full = download().start(&bytes[..MAX_BYTES]).unwrap();
            assert!(matches!(full.bytes, Cow::Borrowed(_)));
            assert_eq!(full.append(b"x"), Err(CheckError::Invalid));
            let mut body = download().start(&bytes[..MAX_BYTES - 1]).unwrap();
            body.append(b" ").unwrap();
            assert_eq!(body.append(b"x"), Err(CheckError::Invalid));
            assert_eq!(body.bytes.len(), MAX_BYTES);
        }
    }

    #[test]
    fn borrows_the_first_chunk_until_more_data_arrives() {
        let first = br#"{"draft":false,"prerelease":false,"tag_name":"v0.99.2"}"#;
        let mut body = ReleaseDownload::new(200, Some(4096))
            .unwrap()
            .start(first)
            .unwrap();
        body.append(b"").unwrap();
        assert!(matches!(body.bytes, Cow::Borrowed(bytes) if bytes.as_ptr() == first.as_ptr()));
        let expected = body.compare("0.99.0").unwrap();
        assert_eq!(expected.status, Status::Available);
        body.append(b" ").unwrap();
        assert!(matches!(&body.bytes, Cow::Owned(buf) if buf.capacity() >= 4096));
        assert_eq!(body.compare("0.99.0").unwrap(), expected);
    }

    #[test]
    fn trailing_data_invalidates_even_a_complete_first_chunk_and_matching_length() {
        let first = br#"{"draft":false,"prerelease":false,"tag_name":"v0.99.2"}"#;
        let mut cache = ReleaseCache::default();
        let tag = Some(r#""update""#);
        download(&mut cache, tag, true, "v0.99.0").unwrap();
        let ReleaseResponse::Download(download) = cache
            .begin(200, Some(first.len() as u64), tag, true)
            .unwrap()
        else {
            panic!("expected a response body");
        };
        let mut body = download.start(first).unwrap();
        body.append(b"{}").unwrap();
        assert_eq!(cache.finish(body, "0.99.0"), Err(CheckError::Invalid));
        assert_eq!(cache.validator(), None);
    }

    #[test]
    fn escaped_tags_and_utf8_are_independent_of_chunk_boundaries() {
        let data =
            r#"{"body":"更新","draft":false,"prerelease":false,"tag_name":"\u00760.99.\u0032"}"#
                .as_bytes();
        for cut in 0..=data.len() {
            let mut body = ReleaseDownload::new(200, None)
                .unwrap()
                .start(&data[..cut])
                .unwrap();
            body.append(&data[cut..]).unwrap();
            let result = body.compare("0.99.0").unwrap();
            assert_eq!(&*result.latest, "0.99.2");
            assert_eq!(result.status, Status::Available);
        }
    }

    #[test]
    fn control_scan_matches_the_byte_rule_for_every_byte_and_tail() {
        let mut bytes = [0xff; 2 * 64 + 63];
        for pos in 0..bytes.len() {
            for byte in 0..=u8::MAX {
                bytes[pos] = byte;
                assert_eq!(has_raw_control(&bytes), byte < 32);
            }
        }
        for len in 0..=bytes.len() {
            bytes.fill(b' ');
            assert!(!has_raw_control(&bytes[..len]));
            if len != 0 {
                bytes[len - 1] = 0x1f;
                assert!(has_raw_control(&bytes[..len]));
            }
        }
    }

    #[test]
    fn control_scan_checks_both_sides_of_block_boundaries_before_compaction() {
        let prefix = br#"{"body":""#;
        let suffix = br#"","draft":false,"prerelease":false,"tag_name":"v0.99.2"}"#;
        let len = 4097;
        let mut input = [prefix.as_slice(), &vec![b' '; len], suffix].concat();
        let range = prefix.len()..prefix.len() + len;
        for offset in [0, 63, 64, 65, 4095, 4096] {
            let index = range.start + offset;
            for byte in 0..=0x1f {
                input[index] = byte;
                assert_eq!(notes_range(&input), None, "{offset} {byte}");
            }
            input[index] = b' ';
            assert_eq!(notes_range(&input), Some(range.clone()));
        }
    }

    #[test]
    fn compact_only_notes_and_reuse_the_chunk_buffer() {
        let prefix = r#"{"draft":false,"body" : ""#;
        let suffix = r#"","tag_name":"\u00760.99.2","prerelease":false}"#;
        let notes =
            "更新說明 · 更新说明 · Release notes ".repeat(150) + r#"\n\r\t\b\f\/\\\"draft\":true"#;
        let input = format!("{prefix}{notes}{suffix}");
        let bytes = input.as_bytes();
        for cut in [
            bytes.len(),
            0,
            prefix.len() + 1,
            bytes.len() - suffix.len() - 1,
        ] {
            let mut body = ReleaseDownload::new(200, None)
                .unwrap()
                .start(&bytes[..cut])
                .unwrap();
            body.append(&bytes[cut..]).unwrap();
            let expected = body.compare("0.99.0").unwrap();
            let original = body.bytes.as_ptr();
            body.compact_notes();
            assert_eq!(body.bytes.as_ref(), format!("{prefix}{suffix}").as_bytes());
            assert_eq!(body.bytes.as_ptr() == original, cut < bytes.len());
            assert_eq!(body.compare("0.99.0").unwrap(), expected);
        }
    }

    #[test]
    fn small_or_ambiguous_notes_use_the_original_decoder() {
        for (size, skip) in [(4095, false), (4096, true)] {
            let input = format!(r#"{{"body":"{}"}}"#, "x".repeat(size - 11));
            assert_eq!(input.len(), size);
            assert_eq!(notes_range(input.as_bytes()).is_some(), skip);
        }
        for (size, skip) in [(3071, false), (3072, true)] {
            let input = format!(r#"{{"body":"{}"}}"#, "x".repeat(size));
            let padded = format!("{input:4096}");
            assert_eq!(notes_range(padded.as_bytes()).is_some(), skip);
        }
        let long = "x".repeat(5000);
        for input in [
            format!(r#"{{"body":"short","assets":["{long}"]}}"#),
            format!(r#"{{"body":"{long}\u66f4"}}"#),
            format!(r#"{{"body":"{long}\r\u66f4"}}"#),
            format!(r#"{{"body":"{long}\r\n\u0x00"}}"#),
            format!(r#"{{"body":{{"text":"{long}"}}}}"#),
            format!(r#"{{"name":"\"body":"{long}"}}"#),
            format!(r#"{{"body":"{long}\"#),
            format!(r#"{{"body":"{long}\q"}}"#),
            format!("{{\"body\":\"{long}\n\"}}"),
        ] {
            assert!(notes_range(input.as_bytes()).is_none());
        }
    }

    #[test]
    fn adjacent_escapes_end_only_at_an_unescaped_quote() {
        let escapes = [
            br#"\""#, br"\\", br"\/", br"\b", br"\f", br"\n", br"\r", br"\t",
        ];
        for first in escapes {
            for second in escapes {
                let mut notes = [first.as_slice(), second.as_slice()].concat().repeat(1024);
                assert_eq!(notes_len(&notes), None);
                let end = notes.len();
                notes.extend_from_slice(br#"","draft":true}"#);
                assert_eq!(notes_len(&notes), Some(end));
            }
        }
        let valid = |code| escapes.iter().any(|pair| pair[1] == code);
        for first in 0..=u8::MAX {
            let single = [b'\\', first, b'"'];
            assert_eq!(notes_len(&single), valid(first).then_some(2), "{first}");
            for second in 0..=u8::MAX {
                let notes = [b'\\', first, b'\\', second, b'"'];
                let expected = (valid(first) && valid(second)).then_some(4);
                assert_eq!(notes_len(&notes), expected, "{first} {second}");
            }
        }
        assert_eq!(notes_len(br"\r\n\"), None);
    }

    #[test]
    fn escape_runs_handle_odd_tails_and_fall_back_at_invalid_pairs() {
        // After the initial pair, every position of the next four escapes
        // must reject bad codes, even when the other three are valid.
        let mut run = *br#"\r\n\t\t\t\t""#;
        for index in [5, 7, 9, 11] {
            for code in 0..=u8::MAX {
                run[index] = code;
                let valid = br#""\/bfnrt"#.contains(&code);
                assert_eq!(notes_len(&run), valid.then_some(12), "{index} {code}");
            }
            run[index] = b't';
        }
        for pairs in [1, 2, 15, 16, 17, 1024] {
            let run = br"\r\n".repeat(pairs);
            for extra in [b"".as_slice(), br#"\""#, br"\\"] {
                let prefix = [run.as_slice(), extra].concat();
                let valid = [prefix.as_slice(), br#"text","draft":true}"#].concat();
                assert_eq!(notes_len(&valid), Some(prefix.len() + 4));
                for bad in [br"\".as_slice(), br#"\q""#, br#"\u0061""#, br#"\t\z""#] {
                    assert_eq!(notes_len(&[prefix.as_slice(), bad].concat()), None);
                }
            }
        }
    }

    #[test]
    fn short_and_long_gaps_keep_the_same_string_boundary() {
        for gap in 0..=24 {
            let text = format!(
                "abc\n{}\t{}\r\n\\\"終",
                "x".repeat(gap),
                "y".repeat(24 - gap)
            );
            let encoded = serde_json::to_vec(&text).unwrap();
            let notes = &encoded[1..];
            let end = notes.len() - 1;
            assert_eq!(notes_len(notes), Some(end));
            for cut in 0..=end {
                assert_eq!(notes_len(&notes[..cut]), None);
            }
        }
    }

    #[test]
    fn dense_notes_can_be_compacted_across_chunk_boundaries() {
        let prefix = r#"{"body":""#;
        let notes = r#"更新 · Release · 更新\r\n\"draft\":true\\\t"#.repeat(160);
        let suffix = r#"","draft":false,"tag_name":"v0.99.2","prerelease":false}"#;
        let input = format!("{prefix}{notes}{suffix}");
        let bytes = input.as_bytes();
        let slash = input.find('\\').unwrap();
        // Split at every byte of the CRLF pair and the escaped quote after it.
        for cut in (slash..=slash + 6).chain([bytes.len()]) {
            let mut body = ReleaseDownload::new(200, None)
                .unwrap()
                .start(&bytes[..cut])
                .unwrap();
            body.append(&bytes[cut..]).unwrap();
            let expected = body.compare("0.99.0").unwrap();
            body.compact_notes();
            assert_eq!(body.bytes.len(), prefix.len() + suffix.len());
            assert_eq!(body.compare("0.99.0").unwrap(), expected);
        }
    }

    #[test]
    fn full_validation_and_revalidation_still_apply_after_long_notes() {
        let tag = Some(r#""notes""#);
        let mut cache = ReleaseCache::default();
        let mut finish = |input: &[u8]| {
            let ReleaseResponse::Download(d) = cache.begin(200, Some(1), tag, true).unwrap() else {
                panic!("expected a response body")
            };
            let mut body = d.start(&input[..1]).unwrap();
            body.append(&input[1..])?;
            let expected = body.compare("0.99.0");
            let result = cache.finish(body, "0.99.0");
            assert_eq!(result, expected);
            assert_eq!(cache.validator(), if result.is_ok() { tag } else { None });
            assert_eq!(cache.begin(304, None, tag, true).is_ok(), result.is_ok());
            result
        };
        let prefix = r#"{"tag_name":"v0.99.2","body":""#;
        let suffix = r#"","draft":false,"prerelease":false}"#;
        let notes = "x".repeat(MAX_BYTES - prefix.len() - suffix.len());
        let full = format!("{prefix}{notes}{suffix}");
        assert_eq!(finish(full.as_bytes()).unwrap().status, Status::Available);
        assert_eq!(
            finish(format!("{full} ").as_bytes()),
            Err(CheckError::Invalid)
        );
        let dense = r#"\r\n\\\""#.repeat(625);
        for notes in [&notes[..5000], &dense] {
            for tail in ["", r#"\u66f4"#, r#"\r\u66f4"#] {
                let valid = format!("{prefix}{notes}{tail}{suffix}");
                assert_eq!(finish(valid.as_bytes()).unwrap().status, Status::Available);
            }
            for bad in [
                format!("{prefix}{notes}{suffix}{{}}"),
                format!(r#"{prefix}{notes}","tag_name":"v0.99.3{suffix}"#),
                format!(r#"{prefix}{notes}","draft":true,"prerelease":false}}"#),
                format!(r#"{prefix}{notes}","draft":false,"prerelease":true}}"#),
                format!(r#"{prefix}{notes}\z{suffix}"#),
                format!(r#"{prefix}{notes}\r\z{suffix}"#),
                format!(r#"{prefix}{notes}\r\u0x00{suffix}"#),
                format!(r#"{prefix}{notes}\u0x00{suffix}"#),
                format!("{prefix}{notes}\0{suffix}"),
            ] {
                assert_eq!(finish(bad.as_bytes()), Err(CheckError::Invalid));
            }
        }
    }

    #[test]
    fn api_and_browser_target_the_same_project() {
        assert_eq!(RELEASES_PAGE, "https://github.com/lyinet/glance/releases");
        assert_eq!(
            LATEST_RELEASE,
            format!(
                "https://api.github.com/repos/{}/latest",
                RELEASES_PAGE.strip_prefix("https://github.com/").unwrap()
            )
        );
    }
}
