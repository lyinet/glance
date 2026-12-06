use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    /// OpenAI 兼容接口地址，可填中转站，如 https://api.xxx.com/v1
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    /// 目标语言代码：zh-CN / zh-TW / en / ja / ko / auto（中英自动互译）
    pub target_lang: String,
    /// OCR 识别语言：["auto"] 或多语言代码（en-US / ja-JP / ko-KR / zh-Hans / zh-Hant / fr-FR / de-DE / es-ES）
    pub ocr_languages: Vec<String>,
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
            target_lang: "zh-CN".into(),
            ocr_languages: vec!["auto".into()],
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

/// 全部支持的 OCR 语言选项（含自动检测）
pub fn supported_ocr_languages() -> &'static [&'static str] {
    &["auto", "en-US", "ja-JP", "ko-KR", "zh-Hans", "zh-Hant", "fr-FR", "de-DE", "es-ES"]
}

/// 全部支持的目标语言代码（"auto" = 中英自动互译）
pub fn supported_target_languages() -> &'static [&'static str] {
    &["zh-CN", "zh-TW", "en", "ja", "ko", "auto"]
}

/// 规范化 OCR 语言表：去掉空项/未知代码、去重；含 "auto" 或结果为空时收敛为 ["auto"]
pub fn normalize_ocr_languages(input: &[String]) -> Vec<String> {
    let supported = &supported_ocr_languages()[1..]; // [0] 是 "auto"
    let mut out: Vec<String> = Vec::new();
    for l in input {
        let t = l.trim();
        if t.is_empty() {
            continue;
        }
        if t.eq_ignore_ascii_case("auto") {
            return vec!["auto".into()];
        }
        if supported.contains(&t) && !out.iter().any(|x| x == t) {
            out.push(t.to_string());
        }
    }
    if out.is_empty() { vec!["auto".into()] } else { out }
}

/// 规范化目标语言：合法代码原样返回；兼容旧版配置文件里的显示名
/// （简体中文/English/日本語 等）；无法识别时回退 "zh-CN"
pub fn normalize_target_lang(input: &str) -> &'static str {
    let t = input.trim();
    if let Some(&code) = supported_target_languages().iter().find(|c| **c == t) {
        return code;
    }
    match t.to_lowercase().as_str() {
        "zh" | "cn" | "zh-hans" => "zh-CN",
        "zh-hant" | "zh-hk" | "zh-mo" => "zh-TW",
        "en-us" | "en-gb" | "english" => "en",
        "ja-jp" | "japanese" => "ja",
        "ko-kr" | "korean" => "ko",
        _ => match t {
            "繁體中文" | "繁体中文" | "正體中文" => "zh-TW",
            "英语" | "英文" => "en",
            "日本語" | "日语" | "日文" => "ja",
            "한국어" | "韩语" | "韩文" => "ko",
            "中英自动互译" | "中英互译" | "自动互译" => "auto",
            // 简体中文及其它无法识别的值都回退到默认目标语言
            _ => "zh-CN",
        },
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
        // 损坏的配置文件会被改名为 *.corrupt.<ts>.bak 留档，再回退到默认值
        let (mut c, _backup) = crate::storage::load_json_or_backup::<Config>(&path());
        c.normalize();
        if !c.api_key.is_empty() {
            // 旧版本明文保存的 Key：迁移进钥匙串
            let _ = c.save();
        } else if let Some(k) = keychain::get() {
            c.api_key = k;
        }
        c
    }

    /// 把语言相关字段收敛成规范代码（旧版显示名 → 语言代码）
    pub fn normalize(&mut self) {
        self.target_lang = normalize_target_lang(&self.target_lang).to_string();
        self.ocr_languages = normalize_ocr_languages(&self.ocr_languages);
    }

    pub fn save(&self) -> anyhow::Result<()> {
        let p = path();
        // API Key 存进 macOS 钥匙串；钥匙串不可用时才退回写文件
        let mut on_disk = self.clone();
        on_disk.normalize();
        if keychain::set(self.api_key.trim()) {
            on_disk.api_key.clear();
        }
        // 文件里可能有明文 Key：只允许当前用户读写
        crate::storage::atomic_write(&p, &serde_json::to_vec_pretty(&on_disk)?, true)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn ep(base: &str) -> String {
        Config {
            base_url: base.into(),
            ..Config::default()
        }
        .endpoint()
    }

    #[test]
    fn endpoint_bare_host_gets_v1() {
        assert_eq!(ep("https://api.openai.com"), "https://api.openai.com/v1/chat/completions");
    }

    #[test]
    fn endpoint_trailing_slashes() {
        assert_eq!(ep("https://api.openai.com/"), "https://api.openai.com/v1/chat/completions");
        assert_eq!(ep("https://api.openai.com///"), "https://api.openai.com/v1/chat/completions");
        assert_eq!(ep("https://x.com/v1/"), "https://x.com/v1/chat/completions");
    }

    #[test]
    fn endpoint_v1_prefix() {
        assert_eq!(ep("https://x.com/v1"), "https://x.com/v1/chat/completions");
    }

    #[test]
    fn endpoint_full_path_unchanged() {
        assert_eq!(
            ep("https://x.com/v1/chat/completions"),
            "https://x.com/v1/chat/completions"
        );
        // 自定义前缀结尾的完整路径也原样保留
        assert_eq!(
            ep("https://x.com/api/2/chat/completions"),
            "https://x.com/api/2/chat/completions"
        );
    }

    #[test]
    fn endpoint_custom_path_appends() {
        assert_eq!(ep("https://x.com/api/2"), "https://x.com/api/2/chat/completions");
        // 中转站非 v1 的前缀不硬塞 /v1
        assert_eq!(ep("https://x.com/openai"), "https://x.com/openai/chat/completions");
    }

    #[test]
    fn endpoint_whitespace_trimmed() {
        assert_eq!(ep("  https://x.com/v1  "), "https://x.com/v1/chat/completions");
        assert_eq!(
            ep("\thttps://x.com/v1/chat/completions\n"),
            "https://x.com/v1/chat/completions"
        );
    }

    #[test]
    fn legacy_config_without_language_fields_gets_defaults() {
        // v0.4/v0.5 的 config.json 没有 ocr_languages / target_lang 代码
        let legacy = r#"{
            "base_url": "https://api.example.com/v1",
            "model": "gpt-4o-mini",
            "temperature": 0.2,
            "hotkey_capture": "CommandOrControl+Shift+1",
            "dictionary_mode": true
        }"#;
        let mut c: Config = serde_json::from_str(legacy).unwrap();
        assert_eq!(c.target_lang, "zh-CN");
        assert_eq!(c.ocr_languages, vec!["auto".to_string()]);
        assert_eq!(c.model, "gpt-4o-mini");
        c.normalize();
        assert_eq!(c.target_lang, "zh-CN");
    }

    #[test]
    fn legacy_display_name_target_lang_normalizes_to_code() {
        // 旧版把「简体中文」原样写进 config.json，加载后要变成代码
        let legacy = r#"{"target_lang": "简体中文"}"#;
        let mut c: Config = serde_json::from_str(legacy).unwrap();
        c.normalize();
        assert_eq!(c.target_lang, "zh-CN");
    }

    #[test]
    fn normalize_target_lang_codes_and_aliases() {
        assert_eq!(normalize_target_lang("zh-CN"), "zh-CN");
        assert_eq!(normalize_target_lang("zh-TW"), "zh-TW");
        assert_eq!(normalize_target_lang("en"), "en");
        assert_eq!(normalize_target_lang("ja"), "ja");
        assert_eq!(normalize_target_lang("ko"), "ko");
        assert_eq!(normalize_target_lang("auto"), "auto");
        // 旧版显示名
        assert_eq!(normalize_target_lang("简体中文"), "zh-CN");
        assert_eq!(normalize_target_lang("繁體中文"), "zh-TW");
        assert_eq!(normalize_target_lang("English"), "en");
        assert_eq!(normalize_target_lang("日本語"), "ja");
        assert_eq!(normalize_target_lang("한국어"), "ko");
        assert_eq!(normalize_target_lang("中英自动互译"), "auto");
        // 未知值/空值回退默认
        assert_eq!(normalize_target_lang(""), "zh-CN");
        assert_eq!(normalize_target_lang("klingon"), "zh-CN");
    }

    #[test]
    fn normalize_ocr_languages_filters_and_dedupes() {
        assert_eq!(
            normalize_ocr_languages(&["ja-JP".into(), "en-US".into(), "ja-JP".into()]),
            vec!["ja-JP", "en-US"]
        );
        // 未知代码被丢弃
        assert_eq!(
            normalize_ocr_languages(&["xx-XX".into(), "fr-FR".into()]),
            vec!["fr-FR"]
        );
        // auto 出现即收敛；空表/全非法也收敛为 auto
        assert_eq!(
            normalize_ocr_languages(&["en-US".into(), "auto".into()]),
            vec!["auto"]
        );
        assert_eq!(normalize_ocr_languages(&[]), vec!["auto"]);
        assert_eq!(normalize_ocr_languages(&["  ".into(), "xx".into()]), vec!["auto"]);
    }

    #[test]
    fn supported_language_lists_are_complete() {
        assert_eq!(supported_ocr_languages().len(), 9);
        assert!(supported_ocr_languages().contains(&"auto"));
        assert!(supported_target_languages().contains(&"auto"));
        assert_eq!(supported_target_languages().len(), 6);
    }
}
