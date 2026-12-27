use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 一套 OpenAI 兼容接口配置：多方案切换时存在 profiles 列表里。
/// api_key 走 macOS 钥匙串，绝不写进 config.json。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct ProviderProfile {
    /// 稳定标识："default" 是内置方案，其余由前端生成
    pub id: String,
    /// 显示名（如 OpenAI / DeepSeek / 本地 Ollama）
    pub name: String,
    pub base_url: String,
    pub model: String,
    pub temperature: f32,
    /// 只在内存里流转；序列化时被跳过，永远不会落到 config.json
    #[serde(skip_serializing, default)]
    pub api_key: String,
}

impl Default for ProviderProfile {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            base_url: "https://api.openai.com/v1".into(),
            model: "gpt-4o-mini".into(),
            temperature: 0.2,
            api_key: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    /// 落盘文件的数据模式版本：v0.8.5 起恒为 1。
    /// 旧文件缺省该字段（磁盘判为 v0），载入时自动升级。
    pub schema_version: u32,
    /// OpenAI 兼容接口地址，可填中转站，如 https://api.xxx.com/v1
    /// （顶层字段始终镜像当前激活方案，保证 v0.4-v0.6.0 旧文件可读）
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    /// 界面语言独立于译文目标和 OCR。旧配置沿用 Config::default 的英文。
    #[serde(deserialize_with = "deserialize_ui_lang")]
    pub ui_lang: String,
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
    /// 仅限制词典模式，未命中时也不访问翻译服务。
    pub offline_dictionary_only: bool,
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
    /// 多模型方案列表；空列表加载时自动用顶层字段造一个 "default" 方案
    pub profiles: Vec<ProviderProfile>,
    /// 当前激活方案的 id
    pub active_profile_id: String,
    /// 翻译风格：balanced 自然准确 / literal 精准直译 / casual 地道口语 / technical 学术技术 / concise 简洁字幕
    pub translation_style: String,
    /// 追加到翻译提示词末尾的补充指令（过滤控制字符、最多 500 字）
    pub custom_prompt: String,
    /// 字幕镜悬浮条字号（14–36）
    pub lens_font_size: u16,
    /// 字幕镜是否显示原文行
    pub lens_show_src: bool,
    /// 字幕镜悬浮条透明度（0.45–1.0）
    pub lens_opacity: f32,
    /// 显式允许非本机 http:// 接口（默认关：明文 HTTP 会暴露 API Key）
    pub allow_insecure_http: bool,
    /// 历史记录保留条数（50..=1000；固定的记录不占淘汰名额）
    #[serde(default = "default_history_limit")]
    pub history_limit: usize,
    /// 数据文件实际位置：load_at 记录、save 回写同一路径。
    /// 不序列化——config.json 与前端永远看不到这个字段。
    #[serde(skip)]
    pub file_path: PathBuf,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            base_url: "https://api.openai.com/v1".into(),
            api_key: String::new(),
            model: "gpt-4o-mini".into(),
            ui_lang: "en".into(),
            target_lang: "zh-CN".into(),
            ocr_languages: vec!["auto".into()],
            temperature: 0.2,
            hotkey_capture: "CommandOrControl+Shift+1".into(),
            hotkey_clipboard: "CommandOrControl+Shift+2".into(),
            dictionary_mode: true,
            offline_dictionary_only: false,
            auto_copy: false,
            hide_on_blur: true,
            extra_prompt: String::new(),
            hotkey_lens: "CommandOrControl+Shift+3".into(),
            auto_collect: true,
            lens_interval_ms: LENS_INTERVAL_DEFAULT,
            launch_at_login: false,
            profiles: Vec::new(),
            active_profile_id: "default".into(),
            translation_style: "balanced".into(),
            custom_prompt: String::new(),
            lens_font_size: LENS_FONT_SIZE_DEFAULT,
            lens_show_src: true,
            lens_opacity: LENS_OPACITY_DEFAULT,
            allow_insecure_http: false,
            history_limit: HISTORY_LIMIT_DEFAULT,
            schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
            file_path: PathBuf::new(),
        }
    }
}

/// 历史记录保留条数范围（与 history.rs 口径一致）
pub const HISTORY_LIMIT_MIN: usize = 50;
pub const HISTORY_LIMIT_MAX: usize = 1000;
pub const HISTORY_LIMIT_DEFAULT: usize = 200;

fn default_history_limit() -> usize {
    HISTORY_LIMIT_DEFAULT
}

/// 字幕镜偏好取值范围（前后端共用口径，加载/保存都收敛到这里）
pub const LENS_FONT_SIZE_MIN: u16 = 14;
pub const LENS_FONT_SIZE_MAX: u16 = 36;
pub const LENS_FONT_SIZE_DEFAULT: u16 = 22;
pub const LENS_INTERVAL_MIN: u64 = 300;
pub const LENS_INTERVAL_MAX: u64 = 3000;
pub const LENS_INTERVAL_DEFAULT: u64 = 800;
pub const LENS_OPACITY_MIN: f32 = 0.45;
pub const LENS_OPACITY_MAX: f32 = 1.0;
pub const LENS_OPACITY_DEFAULT: f32 = 0.90;

/// 字幕镜悬浮条偏好：命令 `lens_get_prefs`/`lens_save_prefs` 的载荷
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
pub struct LensPrefs {
    pub font_size: u16,
    pub show_src: bool,
    pub interval_ms: u64,
    pub opacity: f32,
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

/// 全部支持的翻译风格代码
pub fn supported_translation_styles() -> &'static [&'static str] {
    &["balanced", "literal", "casual", "technical", "concise"]
}

/// 规范化翻译风格：合法代码原样；兼容中文显示名；无法识别回退 "balanced"
pub fn normalize_translation_style(input: &str) -> &'static str {
    let t = input.trim();
    if let Some(&s) = supported_translation_styles().iter().find(|s| **s == t) {
        return s;
    }
    match t {
        "自然准确" => "balanced",
        "精准直译" | "直译" => "literal",
        "地道口语" | "口语" | "口语化" => "casual",
        "学术技术" | "学术" | "技术" => "technical",
        "简洁字幕" | "简洁" | "字幕" => "concise",
        _ => "balanced",
    }
}

/// 补充指令的长度上限（字符数）
pub const CUSTOM_PROMPT_MAX: usize = 500;

/// 清洗补充指令：剥掉控制字符（保留换行/制表），去首尾空白，按字符截到 500 以内。
/// 按 char 截断，多字节字符不会被切半。
pub fn sanitize_custom_prompt(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
        .collect::<String>()
        .trim()
        .chars()
        .take(CUSTOM_PROMPT_MAX)
        .collect()
}

/// base_url 是否指向本机端点（Ollama / LM Studio 等）：这类服务可以不填 API Key。
/// 识别 localhost、*.localhost、127.0.0.0/8 与 ::1。
pub fn is_local_endpoint(base_url: &str) -> bool {
    let b = base_url.trim();
    let after_scheme = b.split("://").nth(1).unwrap_or(b);
    let authority = after_scheme.split('/').next().unwrap_or("").trim();
    let host = if let Some(rest) = authority.strip_prefix('[') {
        // IPv6 字面量：[::1]:11434
        rest.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost") || host == "::1" {
        return true;
    }
    // 127.0.0.0/8 整段都是 loopback
    let octets: Vec<&str> = host.split('.').collect();
    octets.len() == 4
        && octets[0] == "127"
        && octets
            .iter()
            .all(|o| !o.is_empty() && o.bytes().all(|b| b.is_ascii_digit()) && o.parse::<u8>().is_ok())
}

/// 接口地址严格校验：拒绝空串、控制字符/空白注入、内嵌凭证与非 HTTP(S) 协议。
/// https:// 一律放行；http:// 只允许本机端点（localhost/127.x/::1），
/// 非本机 http:// 必须在设置里显式勾选「允许非本机 HTTP」。
/// 成功时返回去首尾空白后的 URL。
pub fn validate_endpoint_url(raw: &str, allow_insecure_http: bool) -> Result<String, String> {
    // 原始输入里出现任何控制字符（含 \r\n\t）都是注入嫌疑，先挡掉再做空白容错
    if raw.chars().any(|c| c.is_control()) {
        return Err("接口地址里不能包含控制字符或换行".to_string());
    }
    let url = raw.trim();
    if url.is_empty() {
        return Err("接口地址不能为空".to_string());
    }
    if url.chars().any(char::is_whitespace) {
        return Err("接口地址里不能包含空格".to_string());
    }
    let scheme_end = url
        .find("://")
        .ok_or_else(|| "接口地址需要以 http:// 或 https:// 开头的完整网址".to_string())?;
    let scheme = &url[..scheme_end];
    if !matches!(scheme.to_ascii_lowercase().as_str(), "http" | "https") {
        return Err("接口地址只支持 http:// 或 https://".to_string());
    }
    let authority = url[scheme_end + 3..]
        .split(['/', '?', '#'])
        .next()
        .unwrap_or("");
    let host = if let Some(rest) = authority.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if host.is_empty() {
        return Err("接口地址缺少主机名".to_string());
    }
    // user:pass@host：内嵌凭证既会进日志又可能被转发，一律拒绝
    if authority.contains('@') {
        return Err("接口地址里不能包含用户名或密码（user:pass@host）".to_string());
    }
    if scheme.eq_ignore_ascii_case("http") && !is_local_endpoint(url) && !allow_insecure_http {
        return Err(
            "明文 HTTP 会暴露 API Key，请改用 HTTPS 或在设置中显式开启「允许非本机 HTTP」".to_string(),
        );
    }
    // 最后过一次真正的 URL 解析器，拦住畸形端口、残缺 IPv6 等边角输入
    if reqwest::Url::parse(url).is_err() {
        return Err("接口地址不是合法的 URL".to_string());
    }
    Ok(url.to_string())
}

/// 方案在钥匙串里的账户名：内置 "default" 沿用旧版 "api_key" 账户，
/// 老用户升级后钥匙串条目原样生效；其它方案用 "profile:<id>"。
pub fn keychain_account(profile_id: &str) -> String {
    if profile_id == "default" {
        "api_key".to_string()
    } else {
        format!("profile:{profile_id}")
    }
}

/// 删除某个方案的钥匙串条目（删除方案时调用）
pub fn delete_profile_key(profile_id: &str) {
    keychain::delete(&keychain_account(profile_id));
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/config.json")
}

// A malformed preference must not invalidate the rest of an existing configuration.
fn deserialize_ui_lang<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    let value = serde_json::Value::deserialize(d)?;
    Ok(crate::ui_language::labels(value.as_str().unwrap_or_default()).code.into())
}

impl Config {
    pub fn load() -> Self {
        Self::load_at(&path())
    }

    /// 从指定路径载入配置：版本感知升级——
    /// v0 文件（无 schema_version）先留档 `<file>.v0.pre-migrate.bak` 再重写成 v1；
    /// 未来版本（schema_version > 1）warn + `<file>.future-v<ver>.bak` 快照后
    /// 尽力读取，绝不主动回写降级。
    fn load_at(p: &Path) -> Self {
        // 损坏的配置文件会被改名为 *.corrupt.<ts>.bak 留档，再回退到默认值
        let (mut c, disk_version) =
            crate::storage::load_versioned_json_or_backup(p, |raw| serde_json::from_slice::<Config>(raw));
        c.file_path = p.to_path_buf();
        c.normalize();
        let migrated = disk_version
            .is_some_and(|v| v < crate::storage::CURRENT_SCHEMA_VERSION);
        if migrated || !c.api_key.trim().is_empty() {
            // v0 → v1 迁移一次到位（重写为带 schema_version 的文件）；
            // 旧版本明文保存的 Key：save() 会把它写进钥匙串并把磁盘字段清空
            let _ = c.save();
        }
        // 每个方案各自从钥匙串取回 Key；取不到就保留内存值（非 macOS 兜底）
        for p in &mut c.profiles {
            if let Some(k) = keychain::get(&keychain_account(&p.id)) {
                p.api_key = k;
            }
        }
        c.sync_active_profile();
        c
    }

    /// 把语言/风格/补充指令字段收敛成规范值，修剪方案列表并兜底一个 "default" 方案
    pub fn normalize(&mut self) {
        // 内存里的模式版本永远是当前版本：v0 升级、未来版本尽力载入都收敛到这里
        self.schema_version = crate::storage::CURRENT_SCHEMA_VERSION;
        self.ui_lang = crate::ui_language::labels(&self.ui_lang).code.into();
        self.target_lang = normalize_target_lang(&self.target_lang).to_string();
        self.ocr_languages = normalize_ocr_languages(&self.ocr_languages);
        self.translation_style = normalize_translation_style(&self.translation_style).to_string();
        self.custom_prompt = sanitize_custom_prompt(&self.custom_prompt);
        self.clamp_lens_prefs();
        self.history_limit = self.history_limit.clamp(HISTORY_LIMIT_MIN, HISTORY_LIMIT_MAX);
        for (i, p) in self.profiles.iter_mut().enumerate() {
            p.id = p.id.trim().to_string();
            if p.name.trim().is_empty() {
                p.name = format!("Profile {}", i + 1);
            }
            p.base_url = p.base_url.trim().to_string();
            p.model = p.model.trim().to_string();
            p.temperature = p.temperature.clamp(0.0, 2.0);
        }
        // 空 id 或重复 id 的方案丢弃（保留第一个同 id）
        let mut seen = std::collections::HashSet::new();
        self.profiles.retain(|p| !p.id.is_empty() && seen.insert(p.id.clone()));
        self.bootstrap_profiles();
    }

    /// profiles 为空时用顶层字段造一个 "default" 方案（旧版 config.json 自动迁移）；
    /// active_profile_id 缺失/失效时收敛到第一个方案
    fn bootstrap_profiles(&mut self) {
        if self.profiles.is_empty() {
            self.profiles.push(ProviderProfile {
                id: "default".into(),
                name: "Default profile".into(),
                base_url: self.base_url.clone(),
                model: self.model.clone(),
                temperature: self.temperature,
                api_key: self.api_key.clone(),
            });
        }
        if self.active_profile_id.is_empty()
            || !self.profiles.iter().any(|p| p.id == self.active_profile_id)
        {
            self.active_profile_id = self.profiles[0].id.clone();
        }
    }

    /// 让顶层 base_url/model/temperature/api_key 始终镜像当前激活方案
    pub fn sync_active_profile(&mut self) {
        self.bootstrap_profiles();
        if !self.profiles.iter().any(|p| p.id == self.active_profile_id) {
            self.active_profile_id = self.profiles[0].id.clone();
        }
        let Some(p) = self.profiles.iter().find(|p| p.id == self.active_profile_id) else {
            return;
        };
        self.base_url = p.base_url.clone();
        self.model = p.model.clone();
        self.temperature = p.temperature;
        self.api_key = p.api_key.clone();
    }

    /// 把顶层字段回写进当前激活方案（设置表单编辑的就是激活方案）
    pub fn commit_active_profile(&mut self) {
        self.bootstrap_profiles();
        if !self.profiles.iter().any(|p| p.id == self.active_profile_id) {
            self.active_profile_id = self.profiles[0].id.clone();
        }
        let id = self.active_profile_id.clone();
        if let Some(p) = self.profiles.iter_mut().find(|p| p.id == id) {
            p.base_url = self.base_url.clone();
            p.model = self.model.clone();
            p.temperature = self.temperature;
            p.api_key = self.api_key.clone();
        }
    }

    /// 切换激活方案；id 不存在返回 false
    pub fn switch_active(&mut self, id: &str) -> bool {
        if !self.profiles.iter().any(|p| p.id == id) {
            return false;
        }
        self.active_profile_id = id.to_string();
        self.sync_active_profile();
        true
    }

    /// 字幕镜偏好收敛到合法范围（字号 14–36、间隔 300–3000ms、透明度 0.45–1.0）
    fn clamp_lens_prefs(&mut self) {
        self.lens_font_size = self.lens_font_size.clamp(LENS_FONT_SIZE_MIN, LENS_FONT_SIZE_MAX);
        self.lens_interval_ms = self.lens_interval_ms.clamp(LENS_INTERVAL_MIN, LENS_INTERVAL_MAX);
        self.lens_opacity = self.lens_opacity.clamp(LENS_OPACITY_MIN, LENS_OPACITY_MAX);
    }

    /// 字幕镜悬浮条偏好快照（lens_get_prefs 命令的返回）
    pub fn lens_prefs(&self) -> LensPrefs {
        LensPrefs {
            font_size: self.lens_font_size,
            show_src: self.lens_show_src,
            interval_ms: self.lens_interval_ms,
            opacity: self.lens_opacity,
        }
    }

    /// 合并字幕镜偏好：先收敛再写入，坏值永远不会落盘
    pub fn set_lens_prefs(&mut self, prefs: &LensPrefs) {
        self.lens_font_size = prefs.font_size;
        self.lens_show_src = prefs.show_src;
        self.lens_interval_ms = prefs.interval_ms;
        self.lens_opacity = prefs.opacity;
        self.clamp_lens_prefs();
    }

    /// 删除方案：拒绝删到最后一个；激活方案被删时切到剩下的第一个。
    /// 返回被删方案的 id，供调用方清理钥匙串。
    pub fn remove_profile(&mut self, id: &str) -> Result<String, String> {
        if self.profiles.len() <= 1 {
            return Err("至少要保留一个模型方案".into());
        }
        let Some(idx) = self.profiles.iter().position(|p| p.id == id) else {
            return Err("找不到这个模型方案".into());
        };
        let removed = self.profiles.remove(idx);
        if self.active_profile_id == removed.id {
            self.active_profile_id = self.profiles[0].id.clone();
        }
        self.sync_active_profile();
        Ok(removed.id)
    }

    pub fn save(&self) -> anyhow::Result<()> {
        self.save_inner(true)
    }

    /// Settings transfer and Lens only change preferences. Leave Keychain untouched.
    pub fn save_preferences(&self) -> anyhow::Result<()> {
        self.save_inner(false)
    }

    fn save_inner(&self, update_keys: bool) -> anyhow::Result<()> {
        let p = if self.file_path.as_os_str().is_empty() {
            path()
        } else {
            self.file_path.clone()
        };
        let mut on_disk = self.clone();
        on_disk.normalize();
        // 落盘文件里顶层字段镜像激活方案，旧版本读这份文件时行为一致
        on_disk.sync_active_profile();
        // 每个方案的 Key 各存各的钥匙串条目；文件里永远不落 Key
        if update_keys {
            for prof in &on_disk.profiles {
                keychain::set(&keychain_account(&prof.id), prof.api_key.trim());
                crate::logging::register_secret(&prof.api_key);
            }
        }
        on_disk.api_key.clear();
        // 文件只允许当前用户读写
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
    #[cfg(all(target_os = "macos", not(test)))]
    const SERVICE: &str = "app.glance.translator";

    /// 单测绝不碰真钥匙串：既防读到用户本机的真实 Key 污染断言，
    /// 也防迁移测试的写操作覆盖掉真 Key。
    #[cfg(test)]
    pub fn get(_account: &str) -> Option<String> {
        None
    }

    #[cfg(test)]
    pub fn set(_account: &str, _key: &str) -> bool {
        true
    }

    #[cfg(test)]
    pub fn delete(_account: &str) {}

    #[cfg(all(target_os = "macos", not(test)))]
    pub fn get(account: &str) -> Option<String> {
        security_framework::passwords::get_generic_password(SERVICE, account)
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
            .filter(|s| !s.is_empty())
    }

    /// 返回 true 表示钥匙串里已是最新值；空 Key 等价于删除条目
    #[cfg(all(target_os = "macos", not(test)))]
    pub fn set(account: &str, key: &str) -> bool {
        if key.is_empty() {
            delete(account);
            return true;
        }
        if get(account).as_deref() == Some(key) {
            return true;
        }
        security_framework::passwords::set_generic_password(SERVICE, account, key.as_bytes()).is_ok()
    }

    #[cfg(all(target_os = "macos", not(test)))]
    pub fn delete(account: &str) {
        let _ = security_framework::passwords::delete_generic_password(SERVICE, account);
    }

    #[cfg(all(not(target_os = "macos"), not(test)))]
    pub fn get(_account: &str) -> Option<String> {
        None
    }

    #[cfg(all(not(target_os = "macos"), not(test)))]
    pub fn set(_account: &str, _key: &str) -> bool {
        false
    }

    #[cfg(all(not(target_os = "macos"), not(test)))]
    pub fn delete(_account: &str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ui_language_defaults_and_round_trips_independently() {
        assert_eq!(Config::default().ui_lang, "en");
        let invalid: Config = serde_json::from_str(r#"{"ui_lang":null,"target_lang":"ko"}"#).unwrap();
        assert_eq!(invalid.ui_lang, "en");
        assert_eq!(invalid.target_lang, "ko");
        let old = r#"{"target_lang":"ja","ocr_languages":["en-US","de-DE"]}"#;
        let mut cfg: Config = serde_json::from_str(old).unwrap();
        cfg.normalize();
        assert_eq!(cfg.ui_lang, "en");
        for (input, expected) in [
            ("zh-CN", "zh-CN"), ("zh-TW", "zh-TW"), ("en", "en"),
            ("auto", "en"), ("", "en"), ("ja", "en"),
        ] {
            cfg.ui_lang = input.into();
            cfg.normalize();
            let json = serde_json::to_vec(&cfg).unwrap();
            let mut reloaded: Config = serde_json::from_slice(&json).unwrap();
            reloaded.normalize();
            assert_eq!(reloaded.ui_lang, expected);
            assert_eq!(reloaded.target_lang, "ja");
            assert_eq!(reloaded.ocr_languages, ["en-US", "de-DE"]);
        }
    }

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
    fn offline_dictionary_preference_is_independent_of_auto_mode_and_language() {
        let config = Config {
            dictionary_mode: false,
            offline_dictionary_only: true,
            ..Config::default()
        };
        let saved = serde_json::to_vec(&config).unwrap();
        let loaded: Config = serde_json::from_slice(&saved).unwrap();
        assert!(loaded.offline_dictionary_only);
        assert!(!loaded.dictionary_mode);
        assert_eq!(loaded.ui_lang, "en");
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
        assert!(!c.offline_dictionary_only);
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

    // ---------- 多方案 ----------

    fn profile(id: &str, base: &str, model: &str) -> ProviderProfile {
        ProviderProfile {
            id: id.into(),
            name: format!("方案-{id}"),
            base_url: base.into(),
            model: model.into(),
            temperature: 0.3,
            api_key: format!("key-{id}"),
        }
    }

    #[test]
    fn legacy_config_bootstraps_default_profile() {
        // v0.6.0 及更早的 config.json 没有 profiles：自动迁移出一个 "default" 方案
        let legacy = r#"{
            "base_url": "https://api.deepseek.com/v1",
            "model": "deepseek-chat",
            "temperature": 0.5
        }"#;
        let mut c: Config = serde_json::from_str(legacy).unwrap();
        assert!(c.profiles.is_empty());
        c.normalize();
        assert_eq!(c.profiles.len(), 1);
        let p = &c.profiles[0];
        assert_eq!(p.id, "default");
        assert_eq!(p.base_url, "https://api.deepseek.com/v1");
        assert_eq!(p.model, "deepseek-chat");
        assert_eq!(p.temperature, 0.5);
        assert_eq!(c.active_profile_id, "default");
        c.sync_active_profile();
        assert_eq!(c.base_url, "https://api.deepseek.com/v1");
    }

    #[test]
    fn switch_active_syncs_top_level() {
        let mut c = Config {
            profiles: vec![
                profile("default", "https://api.openai.com/v1", "gpt-4o-mini"),
                profile("p2", "https://api.deepseek.com/v1", "deepseek-chat"),
            ],
            active_profile_id: "default".into(),
            ..Config::default()
        };
        c.sync_active_profile();
        assert!(c.switch_active("p2"));
        assert_eq!(c.active_profile_id, "p2");
        assert_eq!(c.base_url, "https://api.deepseek.com/v1");
        assert_eq!(c.model, "deepseek-chat");
        assert_eq!(c.api_key, "key-p2");
        // 不存在的 id 切不动
        assert!(!c.switch_active("nope"));
        assert_eq!(c.active_profile_id, "p2");
    }

    #[test]
    fn commit_active_profile_writes_back() {
        // 设置表单改的是顶层字段，保存时回写进激活方案
        let mut c = Config {
            profiles: vec![
                profile("default", "https://api.openai.com/v1", "gpt-4o-mini"),
                profile("p2", "https://api.deepseek.com/v1", "deepseek-chat"),
            ],
            active_profile_id: "p2".into(),
            ..Config::default()
        };
        c.base_url = "http://localhost:11434/v1".into();
        c.model = "qwen2.5:7b".into();
        c.api_key = String::new();
        c.commit_active_profile();
        let p2 = c.profiles.iter().find(|p| p.id == "p2").unwrap();
        assert_eq!(p2.base_url, "http://localhost:11434/v1");
        assert_eq!(p2.model, "qwen2.5:7b");
        assert_eq!(p2.api_key, "");
        // 其它方案不受影响
        let d = c.profiles.iter().find(|p| p.id == "default").unwrap();
        assert_eq!(d.base_url, "https://api.openai.com/v1");
    }

    #[test]
    fn remove_profile_guards_last_one() {
        let mut c = Config {
            profiles: vec![profile("default", "https://a.com/v1", "m")],
            active_profile_id: "default".into(),
            ..Config::default()
        };
        let err = c.remove_profile("default").unwrap_err();
        assert!(err.contains("至少"), "{err}");
        assert_eq!(c.profiles.len(), 1);
    }

    #[test]
    fn remove_profile_switches_when_active_deleted() {
        let mut c = Config {
            profiles: vec![
                profile("default", "https://a.com/v1", "m1"),
                profile("p2", "https://b.com/v1", "m2"),
            ],
            active_profile_id: "default".into(),
            ..Config::default()
        };
        c.sync_active_profile();
        let removed = c.remove_profile("default").unwrap();
        assert_eq!(removed, "default");
        assert_eq!(c.profiles.len(), 1);
        assert_eq!(c.active_profile_id, "p2");
        assert_eq!(c.base_url, "https://b.com/v1");
        assert_eq!(c.api_key, "key-p2");
        // 再删就被拒了
        assert!(c.remove_profile("p2").is_err());
    }

    #[test]
    fn remove_profile_keeps_active_when_other_deleted() {
        let mut c = Config {
            profiles: vec![
                profile("default", "https://a.com/v1", "m1"),
                profile("p2", "https://b.com/v1", "m2"),
            ],
            active_profile_id: "p2".into(),
            ..Config::default()
        };
        c.sync_active_profile();
        c.remove_profile("default").unwrap();
        assert_eq!(c.active_profile_id, "p2");
        assert_eq!(c.model, "m2");
    }

    #[test]
    fn invalid_active_id_falls_back_to_first() {
        let mut c = Config {
            profiles: vec![
                profile("a", "https://a.com/v1", "m1"),
                profile("b", "https://b.com/v1", "m2"),
            ],
            active_profile_id: "ghost".into(),
            ..Config::default()
        };
        c.sync_active_profile();
        assert_eq!(c.active_profile_id, "a");
        assert_eq!(c.base_url, "https://a.com/v1");
    }

    #[test]
    fn keychain_account_naming() {
        // 内置方案沿用旧账户名，老用户的钥匙串不丢；其它方案独立条目
        assert_eq!(keychain_account("default"), "api_key");
        assert_eq!(keychain_account("p123"), "profile:p123");
        assert_eq!(keychain_account("ollama"), "profile:ollama");
    }

    #[test]
    fn profile_api_key_never_serialized() {
        let c = Config {
            api_key: "sk-topsecret123".into(),
            profiles: vec![profile("default", "https://a.com/v1", "m")],
            ..Config::default()
        };
        // ProviderProfile::api_key 有 skip_serializing：JSON 里出现的一定是顶层字段
        let v = serde_json::to_value(&c).unwrap();
        assert!(v["profiles"][0].get("api_key").is_none());
        assert_eq!(v["profiles"][0]["id"], "default");
    }

    #[test]
    fn normalize_dedupes_and_names_profiles() {
        let mut c = Config {
            profiles: vec![
                ProviderProfile { id: "a".into(), name: String::new(), ..profile("a", "https://a.com/v1", "m") },
                profile("a", "https://dup.com/v1", "m2"),
                ProviderProfile { id: "  ".into(), ..profile("x", "https://x.com/v1", "m") },
            ],
            active_profile_id: "a".into(),
            ..Config::default()
        };
        c.normalize();
        assert_eq!(c.profiles.len(), 1);
        assert_eq!(c.profiles[0].id, "a");
        assert!(!c.profiles[0].name.is_empty());
    }

    // ---------- 本地端点 ----------

    #[test]
    fn local_endpoints_detected() {
        for u in [
            "http://localhost:11434/v1",
            "http://localhost/v1",
            "http://127.0.0.1:8080/v1",
            "http://127.15.0.9/v1",
            "http://[::1]:11434/v1",
            "http://my.localhost:3000/v1",
            "localhost:11434/v1", // 漏写协议也认
        ] {
            assert!(is_local_endpoint(u), "{u}");
        }
        for u in [
            "https://api.openai.com/v1",
            "https://api.siliconflow.cn/v1",
            "https://127.evil.com/v1", // 四段含非数字，不算 loopback
            "",
        ] {
            assert!(!is_local_endpoint(u), "{u}");
        }
    }

    // ---------- 翻译风格与补充指令 ----------

    #[test]
    fn translation_styles_normalize() {
        for s in ["balanced", "literal", "casual", "technical", "concise"] {
            assert_eq!(normalize_translation_style(s), s);
        }
        assert_eq!(normalize_translation_style("自然准确"), "balanced");
        assert_eq!(normalize_translation_style("精准直译"), "literal");
        assert_eq!(normalize_translation_style("地道口语"), "casual");
        assert_eq!(normalize_translation_style("学术技术"), "technical");
        assert_eq!(normalize_translation_style("简洁字幕"), "concise");
        assert_eq!(normalize_translation_style(""), "balanced");
        assert_eq!(normalize_translation_style("花哨"), "balanced");
        assert_eq!(supported_translation_styles().len(), 5);
    }

    #[test]
    fn custom_prompt_sanitized_and_capped() {
        assert_eq!(sanitize_custom_prompt("  用武侠腔  "), "用武侠腔");
        // 控制字符剥掉，换行保留
        assert_eq!(sanitize_custom_prompt("a\u{0007}b\u{0001}c"), "abc");
        assert_eq!(sanitize_custom_prompt("a\nb\tc"), "a\nb\tc");
        // 500 字符上限：600 个汉字截到 500（按字符，不按字节）
        let long = "汉".repeat(600);
        let out = sanitize_custom_prompt(&long);
        assert_eq!(out.chars().count(), 500);
        // 多字节字符混合也不被切碎
        let mixed = format!("{}🙂", "a".repeat(499));
        assert_eq!(sanitize_custom_prompt(&mixed).chars().count(), 500);
        assert_eq!(sanitize_custom_prompt(""), "");
    }

    #[test]
    fn normalize_applies_style_and_prompt() {
        let mut c = Config {
            translation_style: "地道口语".into(),
            custom_prompt: format!("  {}  ", "x".repeat(600)),
            ..Config::default()
        };
        c.normalize();
        assert_eq!(c.translation_style, "casual");
        assert_eq!(c.custom_prompt.chars().count(), 500);
    }

    // ---------- 字幕镜偏好 ----------

    #[test]
    fn legacy_config_without_lens_prefs_gets_defaults() {
        // v0.6.1 及更早的 config.json 没有字幕镜偏好字段 → 自动补默认
        let c: Config = serde_json::from_str(r#"{"model": "gpt-4o-mini"}"#).unwrap();
        assert_eq!(c.lens_font_size, LENS_FONT_SIZE_DEFAULT);
        assert!(c.lens_show_src);
        assert_eq!(c.lens_interval_ms, LENS_INTERVAL_DEFAULT);
        assert_eq!(c.lens_opacity, LENS_OPACITY_DEFAULT);
    }

    #[test]
    fn lens_prefs_clamped_on_normalize() {
        let mut c = Config {
            lens_font_size: 99,
            lens_interval_ms: 10,
            lens_opacity: 0.05,
            ..Config::default()
        };
        c.normalize();
        assert_eq!(c.lens_font_size, LENS_FONT_SIZE_MAX);
        assert_eq!(c.lens_interval_ms, LENS_INTERVAL_MIN);
        assert_eq!(c.lens_opacity, LENS_OPACITY_MIN);
    }

    #[test]
    fn lens_prefs_roundtrip_and_clamp() {
        let mut c = Config::default();
        c.set_lens_prefs(&LensPrefs {
            font_size: 99,
            show_src: false,
            interval_ms: 99_999,
            opacity: 1.5,
        });
        let p = c.lens_prefs();
        assert_eq!(
            p,
            LensPrefs {
                font_size: LENS_FONT_SIZE_MAX,
                show_src: false,
                interval_ms: LENS_INTERVAL_MAX,
                opacity: LENS_OPACITY_MAX,
            }
        );
        // 合法值原样保留
        c.set_lens_prefs(&LensPrefs { font_size: 18, show_src: true, interval_ms: 500, opacity: 0.75 });
        assert_eq!(
            c.lens_prefs(),
            LensPrefs { font_size: 18, show_src: true, interval_ms: 500, opacity: 0.75 }
        );
    }

    #[test]
    fn lens_prefs_survive_json_roundtrip() {
        let c = Config {
            lens_font_size: 30,
            lens_show_src: false,
            lens_interval_ms: 1200,
            lens_opacity: 0.6,
            ..Config::default()
        };
        let v: Config = serde_json::from_str(&serde_json::to_string(&c).unwrap()).unwrap();
        assert_eq!(v.lens_font_size, 30);
        assert!(!v.lens_show_src);
        assert_eq!(v.lens_interval_ms, 1200);
        assert_eq!(v.lens_opacity, 0.6);
    }

    // ---------- v0.7.0：接口地址安全门 ----------

    #[test]
    fn legacy_config_defaults_allow_insecure_http_off() {
        // 旧 config.json 没有该字段 → 默认关（严格 HTTPS）
        let c: Config = serde_json::from_str(r#"{"model": "gpt-4o-mini"}"#).unwrap();
        assert!(!c.allow_insecure_http);
    }

    #[test]
    fn endpoint_validator_accepts_https_and_loopback_http() {
        // https 永远放行
        for u in [
            "https://api.openai.com/v1",
            "https://api.siliconflow.cn/v1",
            "https://localhost:8443/v1",
            "HTTPS://API.X.COM/V1",
            "  https://x.com/v1  ", // 首尾空白容忍
        ] {
            assert!(validate_endpoint_url(u, false).is_ok(), "{u}");
        }
        // 本机 http 永远放行（本地 Ollama / LM Studio 开箱即用）
        for u in [
            "http://localhost:11434/v1",
            "http://my.localhost:3000/v1",
            "http://127.0.0.1:8080",
            "http://127.15.9.3:1234",
            "http://[::1]:11434",
        ] {
            assert!(validate_endpoint_url(u, false).is_ok(), "{u}");
        }
    }

    #[test]
    fn endpoint_validator_rejects_remote_http_unless_opted_in() {
        let err = validate_endpoint_url("http://example.com/v1", false).unwrap_err();
        assert!(err.contains("HTTP"), "{err}");
        assert!(err.contains("允许非本机 HTTP"), "{err}");
        // 显式开启后放行
        assert_eq!(
            validate_endpoint_url("http://example.com/v1", true).unwrap(),
            "http://example.com/v1"
        );
        // 伪装成本机的域名不算 loopback
        assert!(validate_endpoint_url("http://127.evil.com/v1", false).is_err());
        assert!(validate_endpoint_url("http://localhost.evil.com/v1", false).is_err());
        assert!(validate_endpoint_url("http://127.999.0.1/v1", false).is_err());
    }

    #[test]
    fn endpoint_validator_rejects_non_http_schemes_and_injection() {
        for u in [
            "file:///etc/passwd",
            "ftp://x.com/pub",
            "javascript:alert(1)",
            "data:text/html,<h1>x</h1>",
            "ws://x.com",
            "api.openai.com",
            "https://",
            "",
            "   ",
        ] {
            assert!(validate_endpoint_url(u, false).is_err(), "{u:?}");
        }
    }

    #[test]
    fn endpoint_validator_rejects_credentials_and_control_chars() {
        // 内嵌凭证（https 也一样拒）
        for u in [
            "https://user:pass@api.example.com/v1",
            "http://user@localhost:11434",
        ] {
            assert!(validate_endpoint_url(u, false).is_err(), "{u}");
        }
        // 控制字符 / CRLF 注入 / 内部空白
        for u in [
            "https://x.com/v1\r\nHost: evil",
            "https://x.com/\tv1",
            "https://x.com/a b",
            "https://evil.com\r\n",
        ] {
            assert!(validate_endpoint_url(u, false).is_err(), "{u:?}");
        }
        // 畸形 URL（残缺 IPv6 / 非法端口）被解析器兜底拦下
        assert!(validate_endpoint_url("https://[::1", false).is_err());
        assert!(validate_endpoint_url("https://x.com:notaport/v1", false).is_err());
        assert!(validate_endpoint_url("https://x.com:99999/v1", false).is_err());
    }

    // ---------- v0.7.3：历史上限 ----------

    #[test]
    fn history_limit_defaults_and_clamps() {
        // 旧配置文件缺该字段 → 默认 200
        let c: Config = serde_json::from_str("{}").unwrap();
        assert_eq!(c.history_limit, HISTORY_LIMIT_DEFAULT);
        // normalize 收敛到 50..=1000
        let mut c = Config { history_limit: 1, ..Config::default() };
        c.normalize();
        assert_eq!(c.history_limit, HISTORY_LIMIT_MIN);
        let mut c = Config { history_limit: 99_999, ..Config::default() };
        c.normalize();
        assert_eq!(c.history_limit, HISTORY_LIMIT_MAX);
        let mut c = Config { history_limit: 500, ..Config::default() };
        c.normalize();
        assert_eq!(c.history_limit, 500);
    }

    // ---------- v0.8.5：schema_version 与 v0.4.1 无损迁移 ----------

    fn tmp_cfg(name: &str) -> PathBuf {
        // 独立目录：留档断言不能被共享 temp 目录里别的文件污染
        let dir = std::env::temp_dir().join(format!(
            "glance-cfg-test-{}-{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("config.json")
    }

    fn bak_names(dir: &Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.ends_with(".bak"))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// v0.4.1（git 69c9e4e）真实落盘格式：无 schema_version/profiles/target_lang 代码、
    /// target_lang 是中文显示名、api_key 明文躺在文件里。
    const V041_CONFIG: &str = r#"{
        "base_url": "https://api.deepseek.com/v1",
        "api_key": "sk-legacy-plaintext-041",
        "model": "deepseek-chat",
        "target_lang": "简体中文",
        "temperature": 0.3,
        "hotkey_capture": "CommandOrControl+Shift+9",
        "hotkey_clipboard": "CommandOrControl+Shift+8",
        "dictionary_mode": false,
        "auto_copy": true,
        "hide_on_blur": false,
        "extra_prompt": "游戏语境",
        "hotkey_lens": "CommandOrControl+Shift+7",
        "auto_collect": false,
        "lens_interval_ms": 700,
        "launch_at_login": true
    }"#;

    #[test]
    fn v041_config_migrates_to_v1_lossless() {
        let p = tmp_cfg("v041");
        std::fs::write(&p, V041_CONFIG).unwrap();
        let c = Config::load_at(&p);
        // 每个字段都活着进了内存
        assert_eq!(c.schema_version, crate::storage::CURRENT_SCHEMA_VERSION);
        assert_eq!(c.base_url, "https://api.deepseek.com/v1");
        assert_eq!(c.api_key, "sk-legacy-plaintext-041");
        assert_eq!(c.model, "deepseek-chat");
        assert_eq!(c.target_lang, "zh-CN"); // 显示名归一化成代码
        assert_eq!(c.temperature, 0.3);
        assert_eq!(c.hotkey_capture, "CommandOrControl+Shift+9");
        assert_eq!(c.hotkey_clipboard, "CommandOrControl+Shift+8");
        assert!(!c.dictionary_mode);
        assert!(c.auto_copy);
        assert!(!c.hide_on_blur);
        assert_eq!(c.extra_prompt, "游戏语境");
        assert_eq!(c.hotkey_lens, "CommandOrControl+Shift+7");
        assert!(!c.auto_collect);
        assert_eq!(c.lens_interval_ms, 700);
        assert!(c.launch_at_login);
        // 顶层字段迁移成 "default" 方案，明文 Key 随方案进内存（单测不碰真钥匙串）
        assert_eq!(c.profiles.len(), 1);
        assert_eq!(c.profiles[0].api_key, "sk-legacy-plaintext-041");
        // 迁移前留档：原件逐字节保留
        let bak = p.with_file_name(format!(
            "{}.v0.pre-migrate.bak",
            p.file_name().unwrap().to_string_lossy()
        ));
        assert_eq!(std::fs::read(&bak).unwrap(), V041_CONFIG.as_bytes());
        // 磁盘已重写成 v1：schema_version=1、明文 Key 不再落盘
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(disk["schema_version"], 1);
        assert_eq!(disk["api_key"], "");
        assert!(disk["profiles"][0].get("api_key").is_none());
        assert_eq!(disk["base_url"], "https://api.deepseek.com/v1");
        assert_eq!(disk["model"], "deepseek-chat");
        // 幂等：再载一次不再产生新的留档
        let c2 = Config::load_at(&p);
        assert_eq!(c2.model, "deepseek-chat");
        let names = bak_names(p.parent().unwrap());
        assert_eq!(names.iter().filter(|n| n.contains("pre-migrate")).count(), 1, "{names:?}");
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn v1_config_loads_without_any_backup() {
        let p = tmp_cfg("v1");
        std::fs::write(&p, br#"{"schema_version":1,"model":"gpt-4o","base_url":"https://x.com/v1"}"#)
            .unwrap();
        let c = Config::load_at(&p);
        assert_eq!(c.model, "gpt-4o");
        assert_eq!(c.schema_version, 1);
        assert!(bak_names(p.parent().unwrap()).is_empty());
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }

    #[test]
    fn future_schema_config_best_effort_no_rewrite() {
        let p = tmp_cfg("v99");
        let raw = br#"{"schema_version":99,"model":"future-model","brand_new_field":{"x":1}}"#;
        std::fs::write(&p, raw).unwrap();
        let c = Config::load_at(&p);
        // 认识的字段读到，未知字段不炸；内存版本收敛到当前
        assert_eq!(c.model, "future-model");
        assert_eq!(c.schema_version, crate::storage::CURRENT_SCHEMA_VERSION);
        // 不主动回写：磁盘仍保持 v99 原件 + 安全快照
        assert_eq!(std::fs::read(&p).unwrap(), raw);
        let snap = p.with_file_name(format!(
            "{}.future-v99.bak",
            p.file_name().unwrap().to_string_lossy()
        ));
        assert_eq!(std::fs::read(&snap).unwrap(), raw);
        let _ = std::fs::remove_dir_all(p.parent().unwrap());
    }
}
