//! Small, bounded decoder for the public GitHub Releases response. No app data or I/O.
use semver::Version;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;

pub const LATEST_RELEASE: &str = "https://api.github.com/repos/lyinet/lumen-finder/releases/latest";
pub const RELEASES_PAGE: &str = "https://github.com/lyinet/lumen-finder/releases";
const MAX_BYTES: usize = 256 * 1024;

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CheckError {
    Network,
    Limited,
    Unavailable,
    Invalid,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Available,
    Current,
    Ahead,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct VersionCheck {
    current: &'static str,
    latest: String,
    status: Status,
}

// Ignore descriptions, URLs and assets. Only a stable version is displayed.
#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
}

#[derive(Debug)]
pub struct ReleaseBody(Vec<u8>);

impl ReleaseBody {
    pub fn new(status: u16, length: Option<u64>) -> Result<Self, CheckError> {
        match status {
            200 => {}
            403 | 429 => return Err(CheckError::Limited),
            404 => return Err(CheckError::Unavailable),
            _ => return Err(CheckError::Network),
        }
        if length.is_some_and(|n| n > MAX_BYTES as u64) {
            return Err(CheckError::Invalid);
        }
        Ok(Self(Vec::new()))
    }

    pub fn append(&mut self, bytes: &[u8]) -> Result<(), CheckError> {
        if bytes.len() > MAX_BYTES - self.0.len() {
            return Err(CheckError::Invalid);
        }
        self.0.extend_from_slice(bytes);
        Ok(())
    }

    pub fn compare(&self, current: &'static str) -> Result<VersionCheck, CheckError> {
        use CheckError::Invalid;
        let release: Release = serde_json::from_slice(&self.0).map_err(|_| Invalid)?;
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
            latest: tag.to_owned(),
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
        let mut body = ReleaseBody::new(200, None)?;
        for part in input.to_string().as_bytes().chunks(7) {
            body.append(part)?;
        }
        body.compare(current)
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
            "null",
            "<html>",
            "{",
        ] {
            let mut body = ReleaseBody::new(200, None).unwrap();
            body.append(text.as_bytes()).unwrap();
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
                ReleaseBody::new(status, Some(u64::MAX)).unwrap_err(),
                expected
            );
        }
    }

    #[test]
    fn caps_declared_and_streamed_size_even_if_header_is_wrong() {
        assert_eq!(
            ReleaseBody::new(200, Some(MAX_BYTES as u64 + 1)).unwrap_err(),
            CheckError::Invalid
        );
        for length in [None, Some(1), Some(MAX_BYTES as u64)] {
            let mut body = ReleaseBody::new(200, length).unwrap();
            body.append(&vec![b' '; MAX_BYTES - 1]).unwrap();
            body.append(b" ").unwrap();
            assert_eq!(body.append(b"x"), Err(CheckError::Invalid));
            assert_eq!(body.0.len(), MAX_BYTES);
        }
    }

    #[test]
    fn api_and_browser_target_the_same_project() {
        assert_eq!(
            RELEASES_PAGE,
            "https://github.com/lyinet/lumen-finder/releases"
        );
        assert_eq!(
            LATEST_RELEASE,
            format!(
                "https://api.github.com/repos/{}/latest",
                RELEASES_PAGE.strip_prefix("https://github.com/").unwrap()
            )
        );
    }
}
