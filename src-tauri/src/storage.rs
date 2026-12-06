//! 本机 JSON 文件的读写底线：原子写入 + 损坏留档。
//! 写入先落到同目录的隐藏临时文件、fsync，再 rename 原位替换——
//! 中途断电/崩溃最多留下一个临时文件，目标文件永远是完整的。
//! 读取或解析失败时把坏文件改名留档（`*.corrupt.<时间戳>.bak`），
//! 而不是下次保存时悄悄覆盖掉用户数据。

use serde::de::DeserializeOwned;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 原子写入整个文件：临时文件 → fsync → rename 覆盖。
/// `mode_0600` 为 true 时（Unix）权限收敛为仅当前用户可读写，否则 0644。
pub fn atomic_write(path: &Path, bytes: &[u8], mode_0600: bool) -> io::Result<()> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        fs::create_dir_all(dir)?;
    }
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
    let n = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_file_name(format!(
        ".{}.tmp.{}.{}",
        name.to_string_lossy(),
        std::process::id(),
        n
    ));

    let result = write_then_rename(&tmp, path, bytes, mode_0600);
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

fn write_then_rename(tmp: &Path, path: &Path, bytes: &[u8], mode_0600: bool) -> io::Result<()> {
    {
        use std::io::Write;
        let mut f = fs::File::create(tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = if mode_0600 { 0o600 } else { 0o644 };
        fs::set_permissions(tmp, fs::Permissions::from_mode(mode))?;
    }
    #[cfg(not(unix))]
    let _ = mode_0600;
    fs::rename(tmp, path)
}

/// 读 JSON 文件并反序列化；文件不存在 → `(T::default(), None)`。
/// 读不出来或解析失败 → 尽力把坏文件改名为 `<file>.corrupt.<unix_ts>.bak`，
/// 返回 `(T::default(), Some(备份路径))`；备份失败则 `None`。
pub fn load_json_or_backup<T: DeserializeOwned + Default>(path: &Path) -> (T, Option<PathBuf>) {
    let raw = match fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return (T::default(), None),
        Err(e) => {
            log::warn!("无法读取 {}：{e}", path.display());
            return (T::default(), backup_corrupt(path));
        }
    };
    match serde_json::from_slice::<T>(&raw) {
        Ok(v) => (v, None),
        Err(e) => {
            log::warn!("{} 解析失败：{e}", path.display());
            (T::default(), backup_corrupt(path))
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
    fn atomic_write_unix_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let p = tmp("perm");
        atomic_write(&p, b"x", true).unwrap();
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
        atomic_write(&p, b"x", false).unwrap();
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o644);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn missing_file_returns_default_no_backup() {
        let p = tmp("missing");
        let (cfg, bak) = load_json_or_backup::<Cfg>(&p);
        assert_eq!(cfg, Cfg::default());
        assert_eq!(bak, None);
        assert!(!p.exists());
    }

    #[test]
    fn valid_json_loads() {
        let p = tmp("valid");
        atomic_write(&p, br#"{"n":42,"s":"hi"}"#, false).unwrap();
        let (cfg, bak) = load_json_or_backup::<Cfg>(&p);
        assert_eq!(cfg, Cfg { n: 42, s: "hi".into() });
        assert_eq!(bak, None);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn corrupt_json_is_backed_up_and_defaulted() {
        let p = tmp("corrupt");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, b"{ not json !!!").unwrap();
        let (cfg, bak) = load_json_or_backup::<Cfg>(&p);
        assert_eq!(cfg, Cfg::default());
        let bak = bak.expect("坏文件应被备份");
        // 原名让位，留档为 <file>.corrupt.<ts>.bak
        assert!(!p.exists());
        assert_eq!(fs::read(&bak).unwrap(), b"{ not json !!!");
        let fname = bak.file_name().unwrap().to_string_lossy();
        assert!(fname.starts_with("data.json.corrupt.") && fname.ends_with(".bak"), "{fname}");
        // 备份之后重新写入，不再覆盖留档
        atomic_write(&p, br#"{"n":7}"#, false).unwrap();
        let (cfg2, _) = load_json_or_backup::<Cfg>(&p);
        assert_eq!(cfg2.n, 7);
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn empty_or_truncated_json_backed_up() {
        let p = tmp("empty");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, b"").unwrap();
        let (cfg, bak) = load_json_or_backup::<Cfg>(&p);
        assert_eq!(cfg, Cfg::default());
        assert!(bak.is_some());
        let _ = fs::remove_dir_all(p.parent().unwrap());
    }
}
