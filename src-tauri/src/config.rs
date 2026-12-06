use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    /// OpenAI 兼容接口地址，可填中转站，如 https://api.xxx.com/v1
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub target_lang: String,
    pub temperature: f32,
    /// 截图翻译快捷键
    pub hotkey_capture: String,
    /// 翻译剪贴板快捷键
    pub hotkey_clipboard: String,
    /// 短词自动切换为词典模式
    pub dictionary_mode: bool,
    /// 翻译完成后自动复制译文
    pub auto_copy: bool,
    /// 失焦自动隐藏（未钉住时）
    pub hide_on_blur: bool,
    /// 追加到系统提示词的自定义要求（领域、语气等）
    pub extra_prompt: String,
    /// 字幕镜开关快捷键
    pub hotkey_lens: String,
    /// 查过的词自动收进遇见本
    pub auto_collect: bool,
    /// 字幕镜采样间隔（毫秒）
    pub lens_interval_ms: u64,
    /// 登录时自动启动
    pub launch_at_login: bool,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            base_url: "https://api.openai.com/v1".into(),
            api_key: String::new(),
            model: "gpt-4o-mini".into(),
            target_lang: "简体中文".into(),
            temperature: 0.2,
            hotkey_capture: "CommandOrControl+Shift+1".into(),
            hotkey_clipboard: "CommandOrControl+Shift+2".into(),
            dictionary_mode: true,
            auto_copy: false,
            hide_on_blur: true,
            extra_prompt: String::new(),
            hotkey_lens: "CommandOrControl+Shift+3".into(),
            auto_collect: true,
            lens_interval_ms: 700,
            launch_at_login: false,
        }
    }
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/config.json")
}

impl Config {
    pub fn load() -> Self {
        let mut c: Config = std::fs::read_to_string(path())
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        if !c.api_key.is_empty() {
            // 旧版本明文保存的 Key：迁移进钥匙串
            let _ = c.save();
        } else if let Some(k) = keychain::get() {
            c.api_key = k;
        }
        c
    }

    pub fn save(&self) -> anyhow::Result<()> {
        let p = path();
        if let Some(dir) = p.parent() {
            std::fs::create_dir_all(dir)?;
        }
        // API Key 存进 macOS 钥匙串；钥匙串不可用时才退回写文件
        let mut on_disk = self.clone();
        if keychain::set(self.api_key.trim()) {
            on_disk.api_key.clear();
        }
        std::fs::write(&p, serde_json::to_vec_pretty(&on_disk)?)?;
        // 只允许当前用户读写（文件里有 API Key）
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }

    /// 兼容各种中转站写法：
    /// https://x.com            -> https://x.com/v1/chat/completions
    /// https://x.com/v1         -> https://x.com/v1/chat/completions
    /// https://x.com/v1/chat/completions -> 原样
    pub fn endpoint(&self) -> String {
        let b = self.base_url.trim().trim_end_matches('/');
        if b.ends_with("/chat/completions") {
            return b.to_string();
        }
        let after_scheme = b.split("://").nth(1).unwrap_or(b);
        if after_scheme.contains('/') {
            format!("{b}/chat/completions")
        } else {
            format!("{b}/v1/chat/completions")
        }
    }
}

mod keychain {
    const SERVICE: &str = "app.glance.translator";
    const ACCOUNT: &str = "api_key";

    #[cfg(target_os = "macos")]
    pub fn get() -> Option<String> {
        security_framework::passwords::get_generic_password(SERVICE, ACCOUNT)
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
            .filter(|s| !s.is_empty())
    }

    /// 返回 true 表示钥匙串里已是最新值
    #[cfg(target_os = "macos")]
    pub fn set(key: &str) -> bool {
        if key.is_empty() {
            let _ = security_framework::passwords::delete_generic_password(SERVICE, ACCOUNT);
            return true;
        }
        if get().as_deref() == Some(key) {
            return true;
        }
        security_framework::passwords::set_generic_password(SERVICE, ACCOUNT, key.as_bytes()).is_ok()
    }

    #[cfg(not(target_os = "macos"))]
    pub fn get() -> Option<String> {
        None
    }

    #[cfg(not(target_os = "macos"))]
    pub fn set(_key: &str) -> bool {
        false
    }
}
