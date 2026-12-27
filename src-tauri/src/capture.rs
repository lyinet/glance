use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;

use crate::hotkey_bench::{self, Sample};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 临时截图文件的 RAII 守卫：无论如何离开作用域——提前返回、错误分支、
/// 甚至 panic——Drop 时无条件删除文件，/tmp 里绝不攒下孤儿 PNG。
pub struct TempFileGuard {
    path: PathBuf,
}

impl TempFileGuard {
    /// 申请一个不冲突的临时 PNG 路径：PID + 原子计数，并发/连拍都不撞名
    pub fn new() -> Self {
        Self::at(Self::fresh_path())
    }

    /// 接管一个指定路径的清理责任（字幕镜按会话命名的帧文件走这里）
    pub fn at(path: PathBuf) -> Self {
        Self { path }
    }

    fn fresh_path() -> PathBuf {
        let n = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("glance-{}-{n}.png", std::process::id()))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Default for TempFileGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        // 文件可能从未被创建（取消/失败）或已被挪走：忽略错误，删不掉就算了
        let _ = std::fs::remove_file(&self.path);
    }
}

/// 框选截图的结局分类：用户 Esc 取消 ≠ 权限缺失 ≠ 真实失败，
/// 别再像旧版那样把取消误报成错误、把权限缺失静默成一张桌面壁纸。
pub enum CaptureOutcome {
    /// 拿到截图；临时文件由守卫托管，出作用域自动删
    Captured(TempFileGuard),
    /// 用户按 Esc 取消（screencapture 此时也是 0 退出，只是不落盘/空文件）
    Cancelled,
    /// 没有屏幕录制权限
    PermissionDenied,
    /// 其他失败（命令起不来、非零退出……）
    Failed(String),
}

/// screencapture/TCC 拒绝屏幕录制时吐出的典型字样（小写匹配）
fn permission_related(stderr: &str) -> bool {
    let s = stderr.to_ascii_lowercase();
    [
        "screen recording",
        "screen capture",
        "screenrecording",
        "not authorized",
        "permission",
        "could not create image",
    ]
    .iter()
    .any(|k| s.contains(k))
}

/// screencapture 结果分类（纯函数，可测）。
/// `file_len`：None = 产出文件不存在，Some(n) = 文件字节数。
/// - exit==0 且文件非空 → Captured
/// - exit==0 但文件缺失或 0 字节 → 用户取消
/// - exit!=0 且错误输出指向权限 → PermissionDenied
/// - 其余 → Failed（带诊断信息）
pub fn classify_screencapture_result(
    guard: TempFileGuard,
    exit_code: i32,
    file_len: Option<u64>,
    stderr: &str,
) -> CaptureOutcome {
    if exit_code == 0 {
        // 交互截图被 Esc 取消：进程正常退出但没产出有效文件
        return match file_len {
            Some(n) if n > 0 => CaptureOutcome::Captured(guard),
            _ => CaptureOutcome::Cancelled,
        };
    }
    if permission_related(stderr) {
        return CaptureOutcome::PermissionDenied;
    }
    let detail = stderr.trim();
    if detail.is_empty() {
        CaptureOutcome::Failed(format!("screencapture 退出码 {exit_code}"))
    } else {
        CaptureOutcome::Failed(format!("screencapture 退出码 {exit_code}：{detail}"))
    }
}

fn interactive_command(path: &Path) -> tokio::process::Command {
    let mut command = tokio::process::Command::new("/usr/sbin/screencapture");
    command
        // -i 交互框选  -x 无快门声  -o 窗口模式不带阴影
        .args(["-i", "-x", "-o"])
        .arg(path);
    command
}

/// Only for --hotkey. Keep the busy flag and PNG guard until Esc / process exit,
/// but stop the clock on the first new selector window, before any user action.
pub async fn measure_hotkey(pressed: Instant) -> Result<Sample, &'static str> {
    use std::process::Stdio;

    let guard = TempFileGuard::new();
    let mut command = interactive_command(guard.path());
    // Match Tokio Command::output's pipe setup while retaining the child PID.
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let scanning = Instant::now();
    let before = hotkey_bench::windows(None).ok_or("window_list")?;
    let launching = Instant::now();
    let mut child = command.spawn().map_err(|_| "spawn")?;
    let spawned = Instant::now();
    let sample = loop {
        if spawned.elapsed() >= hotkey_bench::TIMEOUT {
            break Err("timeout");
        }
        let Some(windows) = hotkey_bench::windows(child.id()) else {
            break Err("window_list");
        };
        let observed = Instant::now();
        match child.try_wait() {
            Ok(Some(_)) => break Err("early_exit"),
            Err(_) => break Err("wait"),
            Ok(None) => {}
        }
        if hotkey_bench::new_window(&before, &windows) {
            let age = crate::platform::seconds_since_left_down();
            if !hotkey_bench::untouched(age, pressed.elapsed()) {
                break Err("mouse_down");
            }
            break Sample::new(pressed, scanning, launching, spawned, observed);
        }
        tokio::time::sleep(hotkey_bench::POLL).await;
    };
    // No timeout on the user's interaction. Never leave a selector behind.
    // Esc after observation ends a valid trial regardless of its exit code.
    child.wait_with_output().await.map_err(|_| "wait")?;
    sample
}

/// 调用系统原生的框选截图（与 ⌘⇧4 同款交互：拖拽框选，空格切换窗口，Esc 取消）。
/// 返回 CaptureOutcome：成功拿到 RAII 临时文件 / 用户取消 / 权限缺失 / 真实失败。
pub async fn interactive() -> CaptureOutcome {
    let guard = TempFileGuard::new();
    let out = interactive_command(guard.path()).output().await;
    match out {
        Err(e) => CaptureOutcome::Failed(format!("无法执行 screencapture：{e}")),
        Ok(o) => {
            let file_len = std::fs::metadata(guard.path()).ok().map(|m| m.len());
            classify_screencapture_result(
                guard,
                o.status.code().unwrap_or(-1),
                file_len,
                &String::from_utf8_lossy(&o.stderr),
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---------- TempFileGuard ----------

    #[test]
    fn guard_removes_file_on_drop() {
        let path = {
            let g = TempFileGuard::new();
            std::fs::write(g.path(), b"png-bytes").unwrap();
            assert!(g.path().exists());
            g.path().to_path_buf()
        };
        assert!(!path.exists(), "守卫 drop 后临时文件必须被删除");
    }

    #[test]
    fn guard_removes_file_on_early_return() {
        // 模拟错误分支提前返回：闭包里写完文件直接交出路径，守卫随作用域清理
        let path = (|| {
            let g = TempFileGuard::new();
            std::fs::write(g.path(), b"x").unwrap();
            let p = g.path().to_path_buf();
            if p.exists() {
                return p;
            }
            drop(g);
            unreachable!()
        })();
        assert!(!path.exists(), "提前返回也必须删掉临时文件");
    }

    #[test]
    fn guard_drop_on_nonexistent_path_is_safe() {
        // 文件从未被创建：Drop 不 panic
        let g = TempFileGuard::new();
        let p = g.path().to_path_buf();
        drop(g);
        assert!(!p.exists());
        // 文件被外部先删掉：Drop 同样不 panic
        let g = TempFileGuard::new();
        std::fs::write(g.path(), b"x").unwrap();
        std::fs::remove_file(g.path()).unwrap();
        drop(g);
    }

    #[test]
    fn guard_paths_are_unique_across_sequential_calls() {
        let paths: Vec<PathBuf> = (0..8).map(|_| TempFileGuard::new().path().to_path_buf()).collect();
        let mut dedup = paths.clone();
        dedup.sort();
        dedup.dedup();
        assert_eq!(paths.len(), dedup.len(), "连续申请的临时路径必须互不冲突");
        for p in &paths {
            assert!(p.to_string_lossy().contains("glance-"), "{p:?}");
        }
    }

    #[test]
    fn guard_at_adopts_custom_path() {
        let custom = std::env::temp_dir().join(format!("glance-test-custom-{}.png", std::process::id()));
        std::fs::write(&custom, b"x").unwrap();
        {
            let g = TempFileGuard::at(custom.clone());
            assert_eq!(g.path(), custom.as_path());
        }
        assert!(!custom.exists());
    }

    // ---------- classify_screencapture_result ----------

    #[test]
    fn classify_exit0_with_file_is_captured() {
        let g = TempFileGuard::new();
        std::fs::write(g.path(), b"png").unwrap();
        match classify_screencapture_result(g, 0, Some(3), "") {
            CaptureOutcome::Captured(g) => assert!(g.path().exists()),
            _ => panic!("exit 0 + 非空文件应为 Captured"),
        }
    }

    #[test]
    fn classify_exit0_without_file_is_cancelled() {
        assert!(matches!(
            classify_screencapture_result(TempFileGuard::new(), 0, None, ""),
            CaptureOutcome::Cancelled
        ));
        assert!(matches!(
            classify_screencapture_result(TempFileGuard::new(), 0, Some(0), ""),
            CaptureOutcome::Cancelled
        ));
    }

    #[test]
    fn classify_nonzero_permission_message_is_denied() {
        for err in [
            "screencapture: could not create image from display",
            "error: Screen Recording permission required",
            "Capture failed: not authorized",
        ] {
            assert!(
                matches!(
                    classify_screencapture_result(TempFileGuard::new(), 1, None, err),
                    CaptureOutcome::PermissionDenied
                ),
                "{err}"
            );
        }
    }

    #[test]
    fn classify_other_nonzero_is_failed() {
        match classify_screencapture_result(TempFileGuard::new(), 2, None, "") {
            CaptureOutcome::Failed(m) => assert!(m.contains("2"), "{m}"),
            _ => panic!("普通非零退出应为 Failed"),
        }
        match classify_screencapture_result(TempFileGuard::new(), 1, None, "disk full") {
            CaptureOutcome::Failed(m) => assert!(m.contains("disk full"), "{m}"),
            _ => panic!("带错误输出的非零退出应为 Failed"),
        }
        // 权限字样只在非零退出时生效：exit 0 仍按取消/成功判
        assert!(matches!(
            classify_screencapture_result(TempFileGuard::new(), 0, None, "permission"),
            CaptureOutcome::Cancelled
        ));
    }
}
