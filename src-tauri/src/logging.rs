//! 结构化滚动文件日志 + 密钥脱敏 + 诊断环形缓冲。
//! 自带一个轻量的 `log::Log` 实现，不引第三方日志框架：
//! - 日志写到 `~/Library/Application Support/Glance/logs/glance.log`（目录 0700、文件 0600）
//! - 单文件超过 2 MB 时滚动为 `glance.log.1` ~ `.3`，最多保留 3 个旧文件
//! - 每一行先过 `redact_secrets` 脱敏再落盘；debug 构建同时镜像到 stderr
//! - 最近 50 行留在内存环形缓冲里，设置页「诊断与日志」可以直接看/复制

use log::{Level, Metadata, Record};
use parking_lot::Mutex;
use std::collections::VecDeque;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

const FILE_NAME: &str = "glance.log";
const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_ROTATED: u32 = 3;
const RING_CAP: usize = 50;
const REDACTED: &str = "[REDACTED]";

/// 设置页诊断面板要看的运行指标与最近日志
#[derive(Clone, Default)]
pub struct Diag {
    /// 最近日志行（已脱敏、已格式化），最新在尾部
    pub lines: VecDeque<String>,
    pub last_error: Option<String>,
    pub last_ocr_ms: Option<u64>,
    pub last_translate_ms: Option<u64>,
    pub total_translations: u64,
    /// 损坏 JSON 被改名留档的备份路径（最近最多 20 条）
    pub corrupt_backups: Vec<String>,
}

impl Diag {
    const fn new() -> Self {
        Self {
            lines: VecDeque::new(),
            last_error: None,
            last_ocr_ms: None,
            last_translate_ms: None,
            total_translations: 0,
            corrupt_backups: Vec::new(),
        }
    }

    fn push_line(&mut self, line: String) {
        self.lines.push_back(line);
        while self.lines.len() > RING_CAP {
            self.lines.pop_front();
        }
    }

    fn record_ocr(&mut self, ms: u64) {
        self.last_ocr_ms = Some(ms);
    }

    fn record_translation(&mut self, ms: u64) {
        self.last_translate_ms = Some(ms);
        self.total_translations += 1;
    }

    fn record_corrupt_backup(&mut self, name: String) {
        self.corrupt_backups.push(name);
        while self.corrupt_backups.len() > 20 {
            self.corrupt_backups.remove(0);
        }
    }
}

static DIAG: Mutex<Diag> = Mutex::new(Diag::new());

/// 显式注册的密钥原文（比如用户配的 api_key），逐字替换以防漏网
static SECRETS: Mutex<Vec<String>> = Mutex::new(Vec::new());

// ---------------- 对外 API ----------------

/// `~/Library/Application Support/Glance/logs`
pub fn log_dir() -> PathBuf {
    let base = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/logs")
}

pub fn log_path() -> PathBuf {
    log_dir().join(FILE_NAME)
}

/// 确保日志目录存在（Unix 下权限 0700）
pub fn ensure_log_dir() -> io::Result<PathBuf> {
    let dir = log_dir();
    create_dir_private(&dir)?;
    Ok(dir)
}

/// 初始化全局文件日志器；返回日志目录（失败时退回 stderr，不阻塞启动）
pub fn init() -> PathBuf {
    let dir = log_dir();
    match FileLogger::open(&dir, MAX_BYTES, MAX_ROTATED) {
        Ok(logger) => {
            // log 启用了 default-features=false 时 set_boxed_logger 不可用，泄漏成 'static 引用最省事
            let _ = log::set_logger(Box::leak(Box::new(logger)));
            log::set_max_level(if cfg!(debug_assertions) {
                log::LevelFilter::Debug
            } else {
                log::LevelFilter::Info
            });
        }
        Err(e) => eprintln!("[glance] 日志初始化失败 {dir:?}: {e}"),
    }
    dir
}

/// 诊断快照（环形缓冲里的行都是脱敏后的成品）
pub fn snapshot() -> Diag {
    DIAG.lock().clone()
}

pub fn record_ocr_ms(ms: u64) {
    DIAG.lock().record_ocr(ms);
}

/// 记一次完成的翻译（含缓存命中，命中时 ms 为 0）
pub fn record_translate_ms(ms: u64) {
    DIAG.lock().record_translation(ms);
}

pub fn record_corrupt_backup(path: &Path) {
    DIAG.lock().record_corrupt_backup(path.display().to_string());
}

/// 注册一条需要逐字脱敏的密钥（空串/太短忽略）
pub fn register_secret(secret: &str) {
    let s = secret.trim();
    if s.len() < 4 {
        return;
    }
    let mut v = SECRETS.lock();
    if !v.iter().any(|x| x == s) {
        v.push(s.to_string());
    }
}

// ---------------- 文件日志器 ----------------

struct Inner {
    file: File,
    /// 当前 glance.log 已写字节数（近似，用于触发滚动）
    size: u64,
    dir: PathBuf,
    path: PathBuf,
    max_bytes: u64,
    max_rotated: u32,
}

struct FileLogger {
    inner: Mutex<Inner>,
}

impl FileLogger {
    fn open(dir: &Path, max_bytes: u64, max_rotated: u32) -> io::Result<Self> {
        create_dir_private(dir)?;
        let path = dir.join(FILE_NAME);
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        set_private(&path);
        let size = file.metadata()?.len();
        Ok(Self {
            inner: Mutex::new(Inner { file, size, dir: dir.to_path_buf(), path, max_bytes, max_rotated }),
        })
    }

    fn rotated(dir: &Path, n: u32) -> PathBuf {
        dir.join(format!("{FILE_NAME}.{n}"))
    }

    /// glance.log → .1，.1 → .2 ……超过 max_rotated 的最旧文件丢弃
    fn rotate(inner: &mut Inner) -> io::Result<()> {
        inner.file.flush()?;
        let _ = fs::remove_file(Self::rotated(&inner.dir, inner.max_rotated));
        for i in (1..inner.max_rotated).rev() {
            let _ = fs::rename(Self::rotated(&inner.dir, i), Self::rotated(&inner.dir, i + 1));
        }
        let _ = fs::rename(&inner.path, Self::rotated(&inner.dir, 1));
        inner.file = OpenOptions::new().create(true).append(true).open(&inner.path)?;
        set_private(&inner.path);
        inner.size = 0;
        Ok(())
    }

    fn write_line(&self, line: &str) -> io::Result<()> {
        let mut inner = self.inner.lock();
        if inner.size > 0 && inner.size + line.len() as u64 + 1 > inner.max_bytes {
            Self::rotate(&mut inner)?;
        }
        inner.file.write_all(line.as_bytes())?;
        inner.file.write_all(b"\n")?;
        inner.size += line.len() as u64 + 1;
        Ok(())
    }
}

fn create_dir_private(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn set_private(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
}

impl log::Log for FileLogger {
    fn enabled(&self, metadata: &Metadata) -> bool {
        metadata.level() <= log::max_level()
    }

    fn log(&self, record: &Record) {
        if !self.enabled(record.metadata()) {
            return;
        }
        let msg = redact_secrets(&format!("{}", record.args()));
        let line = format!("{} {:<5} {} {}", iso_now(), record.level(), record.target(), msg);
        {
            let mut d = DIAG.lock();
            if record.level() == Level::Error {
                d.last_error = Some(msg.clone());
            }
            d.push_line(line.clone());
        }
        let _ = self.write_line(&line);
        #[cfg(debug_assertions)]
        eprintln!("{line}");
    }

    fn flush(&self) {
        let _ = self.inner.lock().file.flush();
    }
}

fn unix_ts() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn iso_now() -> String {
    utc_iso(unix_ts())
}

/// Unix 秒 → `YYYY-MM-DDTHH:MM:SSZ`（UTC），不依赖 chrono
fn utc_iso(sec: u64) -> String {
    let days = sec / 86400;
    let rem = sec % 86400;
    let (hh, mm, ss) = (rem / 3600, rem % 3600 / 60, rem % 60);
    // civil-from-days（Howard Hinnant 算法）
    let z = days as i64 + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    format!("{year:04}-{m:02}-{d:02}T{hh:02}:{mm:02}:{ss:02}Z")
}

// ---------------- 密钥脱敏 ----------------

/// 对一行日志做脱敏：Bearer / Authorization 头（大小写不敏感）/ sk- 密钥 /
/// api_key、x-api-key、token、secret、password 字段值 / 已注册密钥
pub fn redact_secrets(input: &str) -> String {
    let mut s = redact_authorization(input);
    s = redact_bearer(&s);
    for key in ["api_key", "apikey", "x-api-key", "x_api_key", "token", "secret", "password"] {
        s = redact_kv(&s, key);
    }
    s = redact_sk(&s);
    for secret in SECRETS.lock().iter() {
        if s.contains(secret.as_str()) {
            s = s.replace(secret.as_str(), REDACTED);
        }
    }
    s
}

/// ASCII 大小写不敏感地找子串，返回字节下标
fn find_ascii_ci(hay: &str, needle: &str, from: usize) -> Option<usize> {
    let (h, n) = (hay.as_bytes(), needle.as_bytes());
    if n.is_empty() || from + n.len() > h.len() {
        return None;
    }
    (from..=h.len() - n.len()).find(|&i| h[i..i + n.len()].eq_ignore_ascii_case(n))
}

fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~' | b'+' | b'/' | b'=')
}

/// `Authorization: <整行值>` → `Authorization: [REDACTED]`
fn redact_authorization(input: &str) -> String {
    const KEY: &str = "authorization";
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(i) = find_ascii_ci(rest, KEY, 0) {
        let after = i + KEY.len();
        // 「authorization」与分隔符（: 或 =）之间只允许空白，否则不是 header/字段
        let tail = &rest[after..];
        let Some(colon) = tail.find([':', '=']) else {
            out.push_str(&rest[..after]);
            rest = &rest[after..];
            continue;
        };
        if !tail[..colon].trim().is_empty() {
            out.push_str(&rest[..after]);
            rest = &rest[after..];
            continue;
        }
        // 冒号后跳过空格，值到行尾为止
        let mut vs = after + colon + 1;
        while vs < rest.len() && rest.as_bytes()[vs] == b' ' {
            vs += 1;
        }
        let ve = rest[vs..].find('\n').map(|e| vs + e).unwrap_or(rest.len());
        out.push_str(&rest[..vs]);
        out.push_str(REDACTED);
        rest = &rest[ve..];
    }
    out.push_str(rest);
    out
}

/// `Bearer <token>` → `Bearer [REDACTED]`（token 至少 8 个字符才认为真是密钥）
fn redact_bearer(input: &str) -> String {
    const KEY: &str = "bearer";
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(i) = find_ascii_ci(rest, KEY, 0) {
        let word_end = i + KEY.len();
        let prev_ok = i == 0 || !rest.as_bytes()[i - 1].is_ascii_alphabetic();
        let tail = &rest[word_end..];
        let gap = tail.len() - tail.trim_start_matches(' ').len();
        let tok_len = tail[gap..]
            .bytes()
            .take_while(|&b| is_token_char(b))
            .count();
        if !prev_ok || gap == 0 || tok_len < 8 {
            out.push_str(&rest[..word_end]);
            rest = &rest[word_end..];
            continue;
        }
        out.push_str(&rest[..word_end + gap]);
        out.push_str(REDACTED);
        rest = &rest[word_end + gap + tok_len..];
    }
    out.push_str(rest);
    out
}

/// `key=...`、`"key": "..."`、`key: ...` → 值替换为 [REDACTED]
/// 用于 api_key / apikey / x-api-key / token / secret / password 等字段名。
fn redact_kv(input: &str, key: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(i) = find_ascii_ci(rest, key, 0) {
        let after = i + key.len();
        let tail = &rest[after..];
        let b = tail.as_bytes();
        let mut j = 0;
        // 允许 `"api_key"` 结尾的引号
        if j < b.len() && (b[j] == b'"' || b[j] == b'\'') {
            j += 1;
        }
        while j < b.len() && b[j] == b' ' {
            j += 1;
        }
        if j >= b.len() || (b[j] != b'=' && b[j] != b':') {
            out.push_str(&rest[..after]);
            rest = &rest[after..];
            continue;
        }
        j += 1;
        while j < b.len() && b[j] == b' ' {
            j += 1;
        }
        out.push_str(&rest[..after + j]);
        if j < b.len() && (b[j] == b'"' || b[j] == b'\'') {
            // 带引号的值：替换引号内部，保留引号
            let q = b[j];
            out.push_str(&tail[j..j + 1]);
            let vend = tail[j + 1..].find(q as char).map(|e| j + 1 + e).unwrap_or(tail.len());
            out.push_str(REDACTED);
            rest = &rest[after + vend..];
        } else {
            let vend = tail[j..]
                .find(|c: char| c.is_whitespace() || matches!(c, '&' | ',' | ';'))
                .map(|e| j + e)
                .unwrap_or(tail.len());
            out.push_str(REDACTED);
            rest = &rest[after + vend..];
        }
    }
    out.push_str(rest);
    out
}

/// `sk-<alnum/-/_ 至少 8 位>` → `[REDACTED]`
fn redact_sk(input: &str) -> String {
    const KEY: &str = "sk-";
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(i) = find_ascii_ci(rest, KEY, 0) {
        // 前一个字符是字母数字时说明是某个词的中段（如 risk-、task-），不算密钥
        let prev_ok = i == 0 || !rest.as_bytes()[i - 1].is_ascii_alphanumeric();
        let tail = &rest[i + KEY.len()..];
        let tok_len = tail
            .bytes()
            .take_while(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_')
            .count();
        if !prev_ok || tok_len < 8 {
            out.push_str(&rest[..i + KEY.len()]);
            rest = &rest[i + KEY.len()..];
            continue;
        }
        out.push_str(&rest[..i]);
        out.push_str(REDACTED);
        rest = &rest[i + KEY.len() + tok_len..];
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---------- 脱敏 ----------

    #[test]
    fn redacts_bearer_tokens() {
        assert_eq!(
            redact_secrets("Authorization: Bearer sk-abc123xyz"),
            "Authorization: [REDACTED]"
        );
        assert_eq!(
            redact_secrets("header Bearer abcdef1234567890 tail"),
            "header Bearer [REDACTED] tail"
        );
        // 太短不算 token
        assert_eq!(redact_secrets("Bearer is a word"), "Bearer is a word");
    }

    #[test]
    fn redacts_sk_keys() {
        assert_eq!(redact_secrets("key sk-proj-AbC123_xYz-09"), "key [REDACTED]");
        assert_eq!(redact_secrets("sk-abc123def456"), "[REDACTED]");
        // 词中段的 sk- 不误伤
        assert_eq!(redact_secrets("risk-assessment123"), "risk-assessment123");
        // 太短的 sk- 保留
        assert_eq!(redact_secrets("sk-1x"), "sk-1x");
    }

    #[test]
    fn redacts_api_key_fields() {
        assert_eq!(redact_secrets("api_key=xyz789"), "api_key=[REDACTED]");
        assert_eq!(
            redact_secrets(r#"{"api_key":"secret123","model":"m"}"#),
            r#"{"api_key":"[REDACTED]","model":"m"}"#
        );
        assert_eq!(
            redact_secrets(r#"{"api_key": "secret123"}"#),
            r#"{"api_key": "[REDACTED]"}"#
        );
        assert_eq!(
            redact_secrets("https://x.com/v1?api_key=abc999&p=1"),
            "https://x.com/v1?api_key=[REDACTED]&p=1"
        );
    }

    #[test]
    fn keeps_normal_text_intact() {
        for s in [
            "翻译完成 mode=translate 耗时 320 ms",
            "已把损坏文件备份到 /Users/x/Library/config.json.corrupt.1.bak",
            "https://api.openai.com/v1/chat/completions",
            "第 3 次遇见 serendipity",
            "risky business, task-master",
        ] {
            assert_eq!(redact_secrets(s), s, "{s}");
        }
    }

    #[test]
    fn redacts_new_secret_field_shapes() {
        // x-api-key 头（任意大小写）
        assert_eq!(redact_secrets("x-api-key: abc123def456"), "x-api-key: [REDACTED]");
        assert_eq!(
            redact_secrets(r#"{"X-Api-Key": "abc123def456"}"#),
            r#"{"X-Api-Key": "[REDACTED]"}"#
        );
        // token= / secret= 查询参数与 JSON 字段
        assert_eq!(
            redact_secrets("https://x.com?token=abc123def456&p=1"),
            "https://x.com?token=[REDACTED]&p=1"
        );
        assert_eq!(
            redact_secrets(r#"{"secret": "abc123def456"}"#),
            r#"{"secret": "[REDACTED]"}"#
        );
        assert_eq!(
            redact_secrets("secret=abc123def456 token=abc123def456"),
            "secret=[REDACTED] token=[REDACTED]"
        );
        // 误伤保护： secretary/tokenizer 这类单词不是字段
        assert_eq!(redact_secrets("secretary said hi"), "secretary said hi");
    }

    #[test]
    fn redacts_authorization_any_case_and_separators() {
        for s in [
            "AUTHORIZATION: Bearer abc123def456",
            "authorization: Bearer abc123def456",
            "Authorization=Bearer abc123def456",
        ] {
            let out = redact_secrets(s);
            assert!(out.contains("[REDACTED]"), "{s} → {out}");
            assert!(!out.contains("abc123def456"), "{s} → {out}");
        }
    }

    #[test]
    fn redacts_registered_secrets() {
        register_secret("my-literal-secret-value");
        assert_eq!(
            redact_secrets("token=my-literal-secret-value ok"),
            "token=[REDACTED] ok"
        );
        // 短串不注册
        register_secret("abc");
        assert_eq!(redact_secrets("abc"), "abc");
    }

    // ---------- 滚动 ----------

    fn tmpdir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("glance-log-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn rotation_caps_at_max_files() {
        let dir = tmpdir("rotate");
        let logger = FileLogger::open(&dir, 1024, 3).unwrap();
        // 每行 120 字节，写 60 行 → 多次滚动
        let line = "x".repeat(120);
        for _ in 0..60 {
            logger.write_line(&line).unwrap();
        }
        assert!(dir.join("glance.log").exists());
        for i in 1..=3 {
            assert!(FileLogger::rotated(&dir, i).exists(), ".{i} 应存在");
        }
        assert!(!FileLogger::rotated(&dir, 4).exists(), ".4 不应存在");
        // 当前文件不超过阈值
        assert!(fs::metadata(dir.join("glance.log")).unwrap().len() <= 1024);
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn log_files_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tmpdir("perms");
        let logger = FileLogger::open(&dir, 64, 2).unwrap();
        // 第二次写入时已有内容且超限 → 触发滚动，glance.log 变成 .1
        logger.write_line(&"y".repeat(200)).unwrap();
        logger.write_line(&"y".repeat(200)).unwrap();
        assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
        for p in [dir.join("glance.log"), FileLogger::rotated(&dir, 1)] {
            assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600, "{p:?}");
        }
        let _ = fs::remove_dir_all(&dir);
    }

    // ---------- 诊断 ----------

    #[test]
    fn ring_buffer_caps_at_50() {
        let mut d = Diag::default();
        for i in 0..60 {
            d.push_line(format!("line {i}"));
        }
        assert_eq!(d.lines.len(), 50);
        assert_eq!(d.lines.front().unwrap(), "line 10");
        assert_eq!(d.lines.back().unwrap(), "line 59");
    }

    #[test]
    fn diag_tracks_metrics() {
        let mut d = Diag::default();
        d.record_ocr(120);
        d.record_ocr(80);
        d.record_translation(300);
        d.record_translation(0);
        d.record_corrupt_backup("/tmp/x.bak".into());
        assert_eq!(d.last_ocr_ms, Some(80));
        assert_eq!(d.last_translate_ms, Some(0));
        assert_eq!(d.total_translations, 2);
        assert_eq!(d.corrupt_backups, vec!["/tmp/x.bak".to_string()]);
    }

    #[test]
    fn utc_iso_format() {
        assert_eq!(utc_iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(utc_iso(1_700_000_000), "2023-11-14T22:13:20Z");
    }
}
