use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// 调用系统原生的框选截图（与 ⌘⇧4 同款交互：拖拽框选，空格切换窗口，Esc 取消）。
/// 返回 None 表示用户取消。
pub async fn interactive() -> anyhow::Result<Option<PathBuf>> {
    let ts = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis();
    let path = std::env::temp_dir().join(format!("glance-{ts}.png"));
    let status = tokio::process::Command::new("/usr/sbin/screencapture")
        // -i 交互框选  -x 无快门声  -o 窗口模式不带阴影
        .args(["-i", "-x", "-o"])
        .arg(&path)
        .status()
        .await?;
    if !status.success() || !path.exists() {
        return Ok(None);
    }
    Ok(Some(path))
}
