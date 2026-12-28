//! 本机文件的原子写入与 JSON 损坏留档。
//! 先落到同目录的隐藏临时文件、fsync，再 rename 原位替换或通过硬链接另存——
//! 中途断电/崩溃最多留下一个临时文件，目标文件永远是完整的。
//! 读取或解析失败时把坏文件改名留档（`*.corrupt.<时间戳>.bak`），
//! 而不是下次保存时悄悄覆盖掉用户数据。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 原子写入整个文件：临时文件 → fsync → rename 覆盖。
/// `mode_0600` 为 true 时（Unix）权限收敛为仅当前用户可读写，否则 0644。
pub fn atomic_write(path: &Path, bytes: &[u8], mode_0600: bool) -> io::Result<()> {
    atomic_write_slices(path, &mut [io::IoSlice::new(bytes)], mode_0600)
}

/// Publish all parts as one file, with the same sync and rename as a flat buffer.
/// Partial writes can advance the supplied descriptors, never their backing data.
pub(crate) fn atomic_write_slices(
    path: &Path,
    parts: &mut [io::IoSlice<'_>],
    mode_0600: bool,
) -> io::Result<()> {
    let tmp = write_synced_temp(path, parts, mode_0600)?;
    let result = fs::rename(&tmp, path);
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}

/// 导出时保留已有文件。只写一次临时文件，重名时依次尝试 name-2.ext、name-3.ext。
pub fn atomic_write_unique(path: &Path, bytes: &[u8], mode_0600: bool) -> io::Result<PathBuf> {
    let tmp = write_synced_temp(path, &mut [io::IoSlice::new(bytes)], mode_0600)?;
    let mut candidate = path.to_owned();
    let mut number = 1_u64;
    let result = loop {
        // 同目录硬链接将完整文件一次性发布，目标已存在时绝不替换（包括符号链接）。
        match fs::hard_link(&tmp, &candidate) {
            Ok(()) => break Ok(candidate),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                number += 1;
                let mut name = path.file_stem().unwrap_or_default().to_owned();
                name.push(format!("-{number}"));
                if let Some(ext) = path.extension() {
                    name.push(".");
                    name.push(ext);
                }
                candidate.set_file_name(name);
            }
            Err(e) => break Err(e),
        }
    };
    let _ = fs::remove_file(tmp);
    result
}

fn write_all_slices(
    writer: &mut impl io::Write,
    mut parts: &mut [io::IoSlice<'_>],
) -> io::Result<()> {
    while let Some(first) = parts.first() {
        if parts.len() == 1 {
            return writer.write_all(first);
        }
        if first.is_empty() {
            parts = &mut parts[1..];
            continue;
        }
        match writer.write_vectored(parts) {
            Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
            Ok(n) => io::IoSlice::advance_slices(&mut parts, n),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

fn write_synced_temp(
    path: &Path,
    parts: &mut [io::IoSlice<'_>],
    mode_0600: bool,
) -> io::Result<PathBuf> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        let fresh = !dir.exists();
        fs::create_dir_all(dir)?;
        // 敏感数据的父目录（如 ~/Library/Application Support/Glance）：
        // 新建时立刻收敛为 0700，其他本机用户从一开始就读不到
        #[cfg(unix)]
        if fresh && mode_0600 {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
        }
    }
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    let mode = {
        use std::os::unix::fs::OpenOptionsExt;
        let mode = if mode_0600 { 0o600 } else { 0o644 };
        options.mode(mode);
        mode
    };
    #[cfg(not(unix))]
    let _ = mode_0600;
    // 旧进程可能留下同名文件，只清理本次独占创建的临时文件。
    let (tmp, mut file) = loop {
        let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let tmp = path.with_file_name(format!(
            ".{}.tmp.{}.{}",
            name.to_string_lossy(),
            std::process::id(),
            n
        ));
        match options.open(&tmp) {
            Ok(file) => break (tmp, file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };
    let result = (|| {
        write_all_slices(&mut file, parts)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(mode))?;
        }
        file.sync_all()
    })();
    if let Err(e) = result {
        drop(file);
        let _ = fs::remove_file(tmp);
        return Err(e);
    }
    Ok(tmp)
}

/// 数据文件的磁盘模式版本：v0.8.5 起 config.json / lexicon.json / history.json
/// 落盘时都带顶层 `schema_version`。没有这个字段（或文件是裸数组/裸映射）的
/// 历史文件一律视为 v0。
pub const CURRENT_SCHEMA_VERSION: u32 = 1;

/// 从 JSON 原文里读出顶层 `schema_version`：
/// - 是对象且带了合法数字版本 → 该版本
/// - 非对象（裸数组等）或缺字段 → 0
/// - 根本不是 JSON → None（走 corrupt 留档，不做版本判断）
pub fn detect_schema_version(raw: &[u8]) -> Option<u32> {
    let v = serde_json::from_slice::<serde_json::Value>(raw).ok()?;
    Some(
        v.get("schema_version")
            .and_then(|s| s.as_u64())
            .map(|n| n.min(u32::MAX as u64) as u32)
            .unwrap_or(0),
    )
}

/// 把 `path` 原样复制到 `bak`；留档已存在就不覆盖（保住最初那份快照）。
/// 源文件不存在返回 None；复制失败记 error 也返回 None。
fn snapshot_copy(path: &Path, bak: PathBuf) -> Option<PathBuf> {
    if !path.exists() {
        return None;
    }
    if bak.exists() {
        return Some(bak);
    }
    match fs::copy(path, &bak) {
        Ok(_) => {
            log::info!("数据留档：{} → {}", path.display(), bak.display());
            Some(bak)
        }
        Err(e) => {
            log::error!("数据留档 {} 失败：{e}", path.display());
            None
        }
    }
}

/// 升级前留档：把 `path` 复制成 `<file>.v<from_version>.pre-migrate.bak`。
/// 迁移把旧格式重写成新格式之前调用，保证用户手里始终有迁移前的原件。
pub fn backup_before_migration(path: &Path, from_version: u32) -> Option<PathBuf> {
    let name = path.file_name()?.to_string_lossy();
    let bak = path.with_file_name(format!("{name}.v{from_version}.pre-migrate.bak"));
    snapshot_copy(path, bak)
}

/// 未来版本安全快照：文件的 schema_version 高于当前支持版本时，
/// 复制一份 `<file>.future-v<ver>.bak` 再尽力载入——即便将来用户保存，
/// 原件也还躺在快照里，不会因为降级写入而彻底消失。
pub fn backup_future_version(path: &Path, version: u32) -> Option<PathBuf> {
    let name = path.file_name()?.to_string_lossy();
    let bak = path.with_file_name(format!("{name}.future-v{version}.bak"));
    snapshot_copy(path, bak)
}

/// 带版本感知的 JSON 载入。`parse` 由各数据模块按自己的落盘形态提供
/// （裸数组 / 裸映射 / 信封对象都可能存在）。
/// 返回 `(解析结果, 磁盘 schema_version)`；文件不存在或内容根本不是 JSON
/// 时版本为 `None`。
///
/// - 磁盘版本 < `CURRENT_SCHEMA_VERSION`：解析成功后先把原件复制成
///   `<file>.v<ver>.pre-migrate.bak`（已存在则不重复），调用方随后可把
///   内存里的升级结果重写回磁盘。
/// - 磁盘版本 > `CURRENT_SCHEMA_VERSION`：`log::warn!` +
///   `<file>.future-v<ver>.bak` 快照，然后尽力解析——不主动回写，
///   未知字段只有用户显式保存时才会被丢弃。
/// - 读/解析失败沿用 corrupt 留档语义。
pub fn load_versioned_json_or_backup<T, F>(path: &Path, parse: F) -> (T, Option<u32>)
where
    T: Default,
    F: FnOnce(&[u8]) -> Result<T, serde_json::Error>,
{
    let raw = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return (T::default(), None),
        Err(e) => {
            log::warn!("无法读取 {}：{e}", path.display());
            backup_corrupt(path);
            return (T::default(), None);
        }
    };
    let disk_version = detect_schema_version(&raw);
    match parse(&raw) {
        Ok(v) => {
            match disk_version {
                Some(ver) if ver < CURRENT_SCHEMA_VERSION => {
                    backup_before_migration(path, ver);
                }
                Some(ver) if ver > CURRENT_SCHEMA_VERSION => {
                    log::warn!(
                        "{} 的 schema_version={ver} 高于当前支持的 {CURRENT_SCHEMA_VERSION}（可能来自更新版本的 Glance）：尽力载入，不主动回写",
                        path.display()
                    );
                    backup_future_version(path, ver);
                }
                _ => {}
            }
            (v, disk_version)
        }
        Err(e) => {
            log::warn!("{} 解析失败：{e}", path.display());
            backup_corrupt(path);
            (T::default(), disk_version)
        }
    }
}

fn backup_corrupt(path: &Path) -> Option<PathBuf> {
    let name = path.file_name()?.to_string_lossy();
    let bak = path.with_file_name(format!("{name}.corrupt.{}.bak", unix_ts()));
    match fs::rename(path, &bak) {
        Ok(()) => {
            log::warn!("已把损坏文件备份到 {}", bak.display());
            crate::logging::record_corrupt_backup(&bak);
            Some(bak)
        }
        Err(e) => {
            log::error!("备份损坏文件 {} 失败：{e}", path.display());
            None
        }
    }
}

fn unix_ts() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Debug, Deserialize, Default, PartialEq)]
    #[serde(default)]
    struct Cfg {
        n: u32,
        s: String,
    }

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "glance-storage-test-{}-{name}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        dir.join("data.json")
    }

    fn stray_tmps(dir: &Path) -> Vec<PathBuf> {
        fs::read_dir(dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.path())
                    .filter(|p| {
                        p.file_name()
                            .map(|n| n.to_string_lossy().contains(".tmp."))
                            .unwrap_or(false)
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    #[test]
    fn sliced_writes_resume_across_boundaries_and_report_failures() {
        use io::{ErrorKind, IoSlice, Write};

        #[derive(Default)]
        struct ShortWriter {
            bytes: Vec<u8>,
            calls: usize,
            fail: Option<ErrorKind>,
        }
        impl Write for ShortWriter {
            fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
                self.bytes.extend_from_slice(buf);
                Ok(buf.len())
            }
            fn write_vectored(&mut self, parts: &[IoSlice<'_>]) -> io::Result<usize> {
                self.calls += 1;
                match (self.calls, self.fail) {
                    (1, _) => Err(ErrorKind::Interrupted.into()),
                    (3, Some(ErrorKind::WriteZero)) => Ok(0),
                    (3, Some(e)) => Err(e.into()),
                    _ => {
                        let data: Vec<_> = parts
                            .iter()
                            .flat_map(|p| p.iter().copied())
                            .take(3)
                            .collect();
                        self.write(&data)
                    }
                }
            }
            fn flush(&mut self) -> io::Result<()> {
                Ok(())
            }
        }

        for fail in [
            None,
            Some(ErrorKind::WriteZero),
            Some(ErrorKind::PermissionDenied),
        ] {
            let mut writer = ShortWriter {
                fail,
                ..Default::default()
            };
            let mut parts = [
                IoSlice::new(b""),
                IoSlice::new(b"ab"),
                IoSlice::new(b""),
                IoSlice::new(b"cdef"),
                IoSlice::new(b"ghij"),
            ];
            let result = write_all_slices(&mut writer, &mut parts);
            if let Some(kind) = fail {
                assert_eq!(result.unwrap_err().kind(), kind);
                assert_eq!(writer.bytes, b"abc");
            } else {
                result.unwrap();
                assert_eq!(writer.bytes, b"abcdefghij");
            }
        }
    }

    #[test]
    fn atomic_write_creates_file_and_parents() {
        let p = tmp("create").join("nested").join("cfg.json");
        atomic_write(&p, br#"{"n":1}"#, false).unwrap();
        assert_eq!(fs::read(&p).unwrap(), br#"{"n":1}"#);
        let _ = fs::remove_dir_all(p.parent().unwrap().parent().unwrap());
    }

    #[test]
    fn atomic_write_overwrites_without_leftover_tmp() {
        let p = tmp("overwrite");
        atomic_write(&p, b"first", false).unwrap();
        atomic_write(&p, b"second", false).unwrap();
        atomic_write(&p, b"third", true).unwrap();
        assert_eq!(fs::read(&p).unwrap(), b"third");
        assert!(stray_tmps(p.parent().unwrap()).is_empty());
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_unique_skips_dangling_symlinks() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let path = tmp("unique");
        let dir = path.parent().unwrap();
        fs::create_dir_all(dir).unwrap();
        let missing = dir.join("missing");
        symlink(&missing, &path).unwrap();

        let saved = atomic_write_unique(&path, b"new", true).unwrap();
        assert_eq!(saved, dir.join("data-2.json"));
        assert_eq!(fs::read_link(&path).unwrap(), missing);
        assert!(!missing.exists());
        assert_eq!(fs::read(&saved).unwrap(), b"new");
        assert_eq!(
            fs::metadata(saved).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert!(stray_tmps(dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_unix_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let p = tmp("perm");
        atomic_write(&p, b"x", true).unwrap();
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        atomic_write(&p, b"x", false).unwrap();
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o644);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn atomic_write_sensitive_creates_private_parent_dir() {
        use std::os::unix::fs::PermissionsExt;
        let base = std::env::temp_dir().join(format!(
            "glance-storage-test-{}-privdir",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        // mode_0600 写入新建父目录 → 0700
        let p = base.join("app").join("secret.json");
        atomic_write(&p, b"{}", true).unwrap();
        let dir = p.parent().unwrap();
        assert_eq!(fs::metadata(dir).unwrap().permissions().mode() & 0o777, 0o700);
        // 已存在的目录第二次写入不改动权限（仍是首次设下的 0700）
        atomic_write(&dir.join("more.json"), b"{}", true).unwrap();
        assert_eq!(fs::metadata(dir).unwrap().permissions().mode() & 0o777, 0o700);
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_file_returns_default_no_backup() {
        let p = tmp("missing");
        let (cfg, ver) =
            load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg, Cfg::default());
        assert_eq!(ver, None);
        assert!(!p.exists());
    }

    #[test]
    fn valid_json_loads() {
        let p = tmp("valid");
        atomic_write(&p, br#"{"n":42,"s":"hi"}"#, false).unwrap();
        let (cfg, ver) =
            load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg, Cfg { n: 42, s: "hi".into() });
        assert_eq!(ver, Some(0));
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn corrupt_json_is_backed_up_and_defaulted() {
        let p = tmp("corrupt");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, b"{ not json !!!").unwrap();
        let (cfg, ver) =
            load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg, Cfg::default());
        assert_eq!(ver, None);
        // 原名让位，留档为 <file>.corrupt.<ts>.bak
        assert!(!p.exists());
        let dir = p.parent().unwrap();
        let baks: Vec<PathBuf> = fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.file_name().unwrap().to_string_lossy().contains(".corrupt."))
            .collect();
        assert_eq!(baks.len(), 1);
        assert_eq!(fs::read(&baks[0]).unwrap(), b"{ not json !!!");
        let fname = baks[0].file_name().unwrap().to_string_lossy();
        assert!(fname.starts_with("data.json.corrupt.") && fname.ends_with(".bak"), "{fname}");
        // 备份之后重新写入，不再覆盖留档
        atomic_write(&p, br#"{"n":7}"#, false).unwrap();
        let (cfg2, _) =
            load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg2.n, 7);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn empty_or_truncated_json_backed_up() {
        let p = tmp("empty");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, b"").unwrap();
        let (cfg, ver) =
            load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg, Cfg::default());
        assert_eq!(ver, None);
        let dir = p.parent().unwrap();
        assert!(fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().contains(".corrupt.")));
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    // ---------- v0.8.5：显式 schema_version 与无损迁移引擎 ----------

    fn baks(dir: &Path) -> Vec<String> {
        fs::read_dir(dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.ends_with(".bak"))
                    .collect()
            })
            .unwrap_or_default()
    }

    #[test]
    fn detect_schema_version_covers_all_shapes() {
        // 裸数组 / 裸映射 / 无版本信封 → v0
        assert_eq!(detect_schema_version(b"[]"), Some(0));
        assert_eq!(detect_schema_version(br#"[{"a":1}]"#), Some(0));
        assert_eq!(detect_schema_version(br#"{"word":{}}"#), Some(0));
        assert_eq!(detect_schema_version(br#"{"entries":[]}"#), Some(0));
        // 显式版本
        assert_eq!(detect_schema_version(br#"{"schema_version":1}"#), Some(1));
        assert_eq!(detect_schema_version(br#"{"schema_version":99,"items":[]}"#), Some(99));
        // 不是 JSON → None（交给 corrupt 留档判断）
        assert_eq!(detect_schema_version(b"{ nope"), None);
        assert_eq!(detect_schema_version(b""), None);
    }

    #[test]
    fn backup_before_migration_copies_verbatim_and_never_overwrites() {
        let p = tmp("premig");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, b"original-bytes-v0").unwrap();
        let bak = backup_before_migration(&p, 0).expect("应返回留档路径");
        assert_eq!(bak.file_name().unwrap(), "data.json.v0.pre-migrate.bak");
        assert_eq!(fs::read(&bak).unwrap(), b"original-bytes-v0");
        // 原件改动后再调一次：留档绝不覆盖，保住最初的迁移前快照
        fs::write(&p, b"mutated").unwrap();
        let again = backup_before_migration(&p, 0).unwrap();
        assert_eq!(again, bak);
        assert_eq!(fs::read(&bak).unwrap(), b"original-bytes-v0");
        // 源文件不存在 → None
        assert_eq!(backup_before_migration(&tmp("nope"), 0), None);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn backup_future_version_names_snapshot() {
        let p = tmp("futsnap");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, br#"{"schema_version":99}"#).unwrap();
        let bak = backup_future_version(&p, 99).unwrap();
        assert_eq!(bak.file_name().unwrap(), "data.json.future-v99.bak");
        assert_eq!(fs::read(&bak).unwrap(), br#"{"schema_version":99}"#);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn versioned_load_v0_creates_pre_migrate_bak() {
        let p = tmp("v0");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, br#"{"n":1,"s":"legacy"}"#).unwrap();
        let (cfg, ver) = load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg, Cfg { n: 1, s: "legacy".into() });
        assert_eq!(ver, Some(0));
        let bak = p.with_file_name("data.json.v0.pre-migrate.bak");
        assert_eq!(fs::read(&bak).unwrap(), br#"{"n":1,"s":"legacy"}"#);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn versioned_load_current_version_creates_no_backup() {
        let p = tmp("v1");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, br#"{"schema_version":1,"n":7,"s":"hi"}"#).unwrap();
        let (cfg, ver) = load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg.n, 7);
        assert_eq!(ver, Some(1));
        assert!(baks(p.parent().unwrap()).is_empty(), "v1 文件不应产生任何留档");
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn versioned_load_future_version_snapshots_and_loads_best_effort() {
        let p = tmp("v99");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        let raw = br#"{"schema_version":99,"n":5,"future_field":{"nested":true}}"#;
        fs::write(&p, raw).unwrap();
        let (cfg, ver) = load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        // 尽力解析：认识的字段保留，未知字段不炸
        assert_eq!(cfg, Cfg { n: 5, s: String::new() });
        assert_eq!(ver, Some(99));
        // 原件不动 + .future-v99.bak 快照
        assert_eq!(fs::read(&p).unwrap(), raw);
        assert_eq!(fs::read(p.with_file_name("data.json.future-v99.bak")).unwrap(), raw);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn versioned_load_missing_file_returns_none_version() {
        let p = tmp("missing2");
        let (cfg, ver) = load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg, Cfg::default());
        assert_eq!(ver, None);
    }

    #[test]
    fn versioned_load_corrupt_uses_corrupt_bak_not_pre_migrate() {
        let p = tmp("corrupt2");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, b"not json at all").unwrap();
        let (cfg, ver) = load_versioned_json_or_backup(&p, |raw| serde_json::from_slice::<Cfg>(raw));
        assert_eq!(cfg, Cfg::default());
        assert_eq!(ver, None);
        let names = baks(p.parent().unwrap());
        assert!(names.iter().any(|n| n.contains(".corrupt.")), "{names:?}");
        assert!(!names.iter().any(|n| n.contains("pre-migrate")), "{names:?}");
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }
}
