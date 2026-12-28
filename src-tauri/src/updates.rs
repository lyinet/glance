//! Small, bounded decoder for the public GitHub Releases response. No app data or I/O.
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{borrow::Cow, cmp::Ordering, sync::Arc};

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
        body: ReleaseBody<'_>,
        current: &'static str,
    ) -> Result<VersionCheck, CheckError> {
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
