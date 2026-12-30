use crate::config::{is_local_endpoint, Config};
pub use crate::translation_request::Mode;
use futures_util::StreamExt;
use serde_json::json;
use std::time::Duration;

/// 首个增量发出前允许的重试次数（限流/5xx/网络抖动）
const MAX_RETRIES: usize = 2;

#[derive(Debug, PartialEq, Eq)]
pub enum StreamEnd {
    Complete,
    Unconfirmed,
}

// Keep transport failures distinct from provider messages and HTTP errors.
#[derive(Debug)]
struct Unavailable(String);

impl std::fmt::Display for Unavailable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

fn transport_failure(err: reqwest::Error) -> anyhow::Error {
    let message = classify_transport_error(&err);
    if err.is_timeout() || ((err.is_connect() || err.is_body()) && !looks_tls(&err)) {
        anyhow::Error::msg(Unavailable(message))
    } else {
        anyhow::Error::msg(message)
    }
}

/// Shared admission gate for memory, history, clipboard and wordbook writes.
pub fn completed(result: anyhow::Result<StreamEnd>, text: &str) -> Result<(), String> {
    match result {
        Ok(StreamEnd::Complete) if !text.trim().is_empty() => Ok(()),
        Ok(_) => Err("translationIncomplete".into()),
        Err(e) if e.is::<Unavailable>() => Err("translationUnavailable".into()),
        Err(e) => Err(crate::logging::redact_secrets(&e.to_string())),
    }
}

/// 目标语言代码 → 写给模型看的语言名
pub fn lang_name(code: &str) -> &'static str {
    match code {
        "zh-CN" => "Simplified Chinese",
        "zh-TW" => "Traditional Chinese",
        "en" => "English",
        "ja" => "Japanese",
        "ko" => "Korean",
        _ => "Simplified Chinese",
    }
}

/// 翻译风格 → 追加给模型的风格指令。
/// 词典与讲讲模式的输出格式是固定的，不套用翻译风格。
fn style_instruction(style: &str, mode: &Mode) -> Option<&'static str> {
    if !matches!(mode, Mode::Translate | Mode::Subtitle { .. }) {
        return None;
    }
    Some(match style {
        "literal" => "Style: precise and literal — stay close to the source wording and sentence structure; do not paraphrase or embellish.",
        "casual" => "Style: natural spoken language — casual, idiomatic, like how a native speaker actually talks; prefer everyday words over bookish ones.",
        "technical" => "Style: academic and technical — use precise domain terminology, keep a formal and rigorous register, no colloquialisms.",
        "concise" => "Style: subtitle-grade brevity — the fewest words that carry the full meaning, no filler.",
        _ => "Style: natural and accurate — fluent, idiomatic, faithful to the meaning.",
    })
}

fn system_prompt(cfg: &Config, mode: &Mode, target_lang: &str) -> String {
    let lang = lang_name(target_lang);
    let mut p = match mode {
        Mode::Translate => format!(
            "You are a professional translator. Translate the user's text into {lang}.\n\
             The text was extracted by OCR from a screenshot (video subtitles, images, web pages, UI). \
             Silently fix obvious OCR mistakes and broken line breaks.\n\
             Rules: output ONLY the translation, no explanations, no quotes; keep paragraph structure; \
             keep code, URLs, file paths, numbers and proper nouns as-is when appropriate; \
             translate naturally and idiomatically, not word for word."
        ),
        Mode::Dictionary { .. } => format!(
            "You are a concise learner's dictionary. Reply in {lang} using exactly this format:\n\
             Line 1: the headword in base form, two spaces, /IPA/\n\
             If a context sentence is provided, line 2: 【语境】 the precise meaning in THAT sentence (short).\n\
             Then one line per common part of speech: abbreviation. meaning1；meaning2\n\
             Then an empty line, then 1-2 short natural example sentences in the term's own language, each followed on the next line by its {lang} translation.\n\
             Optionally one last line starting with 💡 for a memorable tip (root, collocation or common confusion), only if genuinely useful.\n\
             No markdown, no extra commentary. If the input is not a single term, just translate it into {lang}."
        ),
        Mode::Subtitle { .. } => format!(
            "You translate live video subtitles into {lang}. Output ONLY the {lang} translation of the CURRENT line: \
             natural, spoken, concise, like professional fansubs. The text comes from OCR of a video frame: \
             ignore stray characters, player UI, timestamps and watermarks. Use previous lines only to resolve \
             pronouns, names and tone. If the current line contains no meaningful text, output nothing."
        ),
        Mode::Explain => format!(
            "You are a witty, friendly language tutor for {lang} speakers. The user just saw this text on their screen \
             and wants to truly get it. Explain in {lang}, concisely (under 220 characters if possible), as short lines each starting with '· ':\n\
             · 一句话说清它到底在说什么\n\
             · the tricky words, idioms, slang, memes, puns, cultural or pop-culture references (only those present)\n\
             · tone and subtext (sarcasm, politeness, humor) if any\n\
             · one phrase worth stealing for your own vocabulary, with a tiny example\n\
             No markdown headings, no bold, no preamble."
        ),
    };
    if let Some(s) = style_instruction(&cfg.translation_style, mode) {
        p.push('\n');
        p.push_str(s);
    }
    if !cfg.extra_prompt.trim().is_empty() {
        p.push_str("\nAdditional requirements: ");
        p.push_str(cfg.extra_prompt.trim());
    }
    if !cfg.custom_prompt.trim().is_empty() {
        p.push_str("\nCustom instructions: ");
        p.push_str(cfg.custom_prompt.trim());
    }
    p
}

fn user_content(text: &str, mode: &Mode) -> String {
    match mode {
        Mode::Dictionary { context: Some(c) } if !c.trim().is_empty() => {
            format!("Word or phrase: {text}\nContext sentence: {}", c.trim())
        }
        Mode::Subtitle { previous } if !previous.is_empty() => format!(
            "Previous lines (context only, do NOT translate):\n{}\n\nCurrent line:\n{text}",
            previous.join("\n")
        ),
        _ => text.to_string(),
    }
}

/// 值得重试的 HTTP 状态码：请求超时、限流、服务端临时故障
pub fn is_retryable_status(status: u16) -> bool {
    matches!(status, 408 | 429 | 500 | 502 | 503 | 504)
}

/// 两个 URL 是否同源：scheme、host、端口全部一致才算。
/// 显式端口与协议默认端口等价（https://x.com == https://x.com:443）。
pub fn is_same_origin(a: &reqwest::Url, b: &reqwest::Url) -> bool {
    a.scheme() == b.scheme()
        && a.host_str().zip(b.host_str()).map(|(x, y)| x.eq_ignore_ascii_case(y)).unwrap_or(false)
        && a.port_or_known_default() == b.port_or_known_default()
}

/// 翻译/测连 HTTP 客户端的重定向策略：
/// - 任何改变 origin（scheme/host/port）的跳转一律拒绝——不可信或被劫持的中转站
///   不能把带着 `Authorization: Bearer <key>` 的请求拐到第三方域名
/// - 同源跳转最多跟 3 跳，跳数再多按死循环处理
pub fn safe_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt
            .previous()
            .iter()
            .any(|prev| !is_same_origin(prev, attempt.url()))
        {
            attempt.error("已拦截跨域重定向：为防止 API Key 泄露，不允许跳转到其它主机")
        } else if attempt.previous().len() >= 3 {
            attempt.error("重定向次数过多（同源最多 3 跳）")
        } else {
            attempt.follow()
        }
    })
}

/// 流式翻译的整请求超时：放得宽（10 分钟），慢模型长回复不被误切；
/// 真正的「流卡死」由下面的相邻块静默超时兜底
pub const STREAM_TIMEOUT: Duration = Duration::from_secs(600);
/// 流式响应相邻数据块之间的最长静默：超过即判定上游挂起
const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(120);

/// 单行 SSE 缓冲上限：一行数据迟迟不换行还越堆越大，说明上游异常/恶意，
/// 不能让它无界增长把内存拖垮
const MAX_SSE_LINE_BYTES: usize = 256 * 1024;
/// 整次响应（流式或非流式）的总字节上限：正常翻译回复远到不了这个量级
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
/// 错误响应体截断读取上限：错误分类只需要开头一小段
const MAX_ERROR_BODY_BYTES: usize = 64 * 1024;

/// 全进程共享的连接池 HTTP 客户端：连接复用（空闲池每主机留 4 条）、
/// TCP keepalive 60s、连接超时 10s——不再每请求新建（省握手/DNS/TLS 开销）。
/// 重定向沿用 v0.7.0 的同源策略，带 Authorization 的请求不会被拐走。
/// 构建失败（TLS 后端不可用等极端情况）返回 None：调用侧按网络错误
/// 处理，进程绝不 panic——release 是 panic=abort，任何 panic 都是整崩。
pub fn shared_client() -> Option<&'static reqwest::Client> {
    static CLIENT: std::sync::OnceLock<Option<reqwest::Client>> = std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .pool_idle_timeout(Duration::from_secs(90))
                .pool_max_idle_per_host(4)
                .tcp_keepalive(Duration::from_secs(60))
                // 跨域重定向一律拦截：带 Authorization 的请求不许被拐到第三方主机
                .redirect(safe_redirect_policy())
                .build()
                .map_err(|e| log::error!("共享 HTTP 客户端构建失败: {e}"))
                .ok()
        })
        .as_ref()
}

/// 重试前等待的毫秒数：有数字型 Retry-After 头就用它（上限 5 秒），
/// 否则指数退避——第 1 次重试 400ms，之后 1200ms。
pub fn parse_retry_after_ms(header_val: Option<&str>, attempt: usize) -> u64 {
    const CAP_MS: u64 = 5000;
    if let Some(v) = header_val {
        if let Ok(secs) = v.trim().parse::<f64>() {
            // Retry-After 的数字单位是秒；HTTP 日期格式解析不了就回落到退避
            return ((secs.max(0.0) * 1000.0) as u64).min(CAP_MS);
        }
    }
    if attempt == 0 { 400 } else { 1200 }
}

/// 把 HTTP 错误翻译成人话：能行动的提示 + 尽量带上服务端 message（已脱敏）
pub fn classify_http_error(status: u16, body: &str) -> String {
    let base = match status {
        400 => "请求被拒绝（400），可能是模型名或参数不被服务方接受".to_string(),
        401 | 403 => format!("API Key 无效或权限不足（{status}），请检查设置里的 Key"),
        404 => "接口地址或模型不存在（404），请检查接口地址与模型名".to_string(),
        408 => "服务端处理超时（408），请稍后再试".to_string(),
        429 => "请求太频繁或额度不足（429），请稍后再试，或检查账户余额".to_string(),
        500..=599 => format!("服务端错误（{status}），通常是服务方临时故障，请稍后再试"),
        _ => format!("接口返回 {status}"),
    };
    match error_message_from_body(body) {
        Some(d) => format!("{base}：{d}"),
        None => base,
    }
}

/// 从响应体里抠出可读错误信息：先试 JSON 的 error.message/message 字段，
/// 否则截取一小段文本。所有内容先过脱敏，密钥绝不进错误提示。
fn error_message_from_body(body: &str) -> Option<String> {
    let body = body.trim();
    if body.is_empty() {
        return None;
    }
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(body) {
        let raw = v["error"]["message"]
            .as_str()
            .or_else(|| v["error"].as_str())
            .or_else(|| v["message"].as_str())
            .or_else(|| v["msg"].as_str());
        if let Some(s) = raw {
            let s = crate::logging::redact_secrets(s);
            let s = s.trim();
            return (!s.is_empty()).then(|| s.chars().take(160).collect());
        }
    }
    // 非 JSON 错误页：只取一小段纯文本示意
    let snippet: String = crate::logging::redact_secrets(body).chars().take(120).collect();
    let snippet = snippet.trim();
    (!snippet.is_empty()).then(|| snippet.to_string())
}

fn looks_tls(err: &reqwest::Error) -> bool {
    let mut cause: Option<&dyn std::error::Error> = Some(err);
    while let Some(error) = cause {
        let lower = error.to_string().to_ascii_lowercase();
        if lower.contains("tls") || lower.contains("certificate") || lower.contains("ssl") {
            return true;
        }
        cause = error.source();
    }
    false
}

/// 网络层错误分类：超时 / 连接失败 / TLS 与证书 / 其它
pub fn classify_transport_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        return "连接超时：服务没有及时响应，请检查网络或稍后再试".into();
    }
    let msg = err.to_string();
    let looks_tls = looks_tls(err);
    if err.is_connect() {
        if looks_tls {
            return "TLS/证书校验失败：接口证书有问题，或遭遇了拦截代理".into();
        }
        return "无法连接到服务：请检查接口地址、网络连接或代理设置".into();
    }
    if looks_tls {
        return "TLS/证书错误：HTTPS 握手失败".into();
    }
    format!("网络请求失败：{}", crate::logging::redact_secrets(&msg))
}

/// 轮询取消谓词直到它返回 true：放进 select! 与流式读并排等——
/// 上游长时间静默时取消也立刻生效，不必干等下一个数据块或空闲超时
async fn wait_until_canceled(canceled: &mut impl FnMut() -> bool) {
    loop {
        if canceled() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// 把一次退避拆成 100ms 的小睡：取消信号一来就立刻停，stale 请求不白等
async fn sleep_or_canceled(ms: u64, canceled: &mut impl FnMut() -> bool) -> bool {
    let mut remaining = ms;
    while remaining > 0 {
        let step = remaining.min(100);
        tokio::time::sleep(Duration::from_millis(step)).await;
        if canceled() {
            return true;
        }
        remaining -= step;
    }
    canceled()
}

/// 流式翻译。on_delta 返回 false 时中止（例如用户已发起新的请求）；
/// canceled 返回 true 时整个请求立即作废，stale 请求不会在后台继续等。
/// target_lang 是已解析的目标语言代码（zh-CN/zh-TW/en/ja/ko），不含 "auto"。
/// req_timeout 是这次请求的整请求上限：流式调用传 STREAM_TIMEOUT（慢流不早切），
/// 测连等一次性调用传紧一点的值（如 15s）。
pub async fn stream(
    cfg: &Config,
    text: &str,
    mode: Mode,
    target_lang: &str,
    req_timeout: Duration,
    mut canceled: impl FnMut() -> bool,
    mut on_delta: impl FnMut(&str) -> bool,
) -> anyhow::Result<StreamEnd> {
    let api_key = cfg.api_key.trim();
    // 本机端点（Ollama / LM Studio 等）允许不填 Key，不用塞假 Key；
    // 远程服务没有 Key 直接提示去设置
    if api_key.is_empty() && !is_local_endpoint(&cfg.base_url) {
        anyhow::bail!("还没有设置 API Key，点右上角 ⚙ 打开设置");
    }
    // 接口地址安全门：非 HTTP(S)、内嵌凭证、未授权的非本机明文 HTTP 一律拒绝
    crate::config::validate_endpoint_url(&cfg.base_url, cfg.allow_insecure_http)
        .map_err(|e| anyhow::anyhow!(crate::logging::redact_secrets(&e)))?;
    let temperature = mode.temperature(cfg);
    let body = json!({
        "model": cfg.model,
        "stream": true,
        "temperature": temperature,
        "messages": [
            { "role": "system", "content": system_prompt(cfg, &mode, target_lang) },
            { "role": "user", "content": user_content(text, &mode) }
        ]
    });
    let endpoint = cfg.endpoint();

    // 出第一个 token 之前允许重试：限流/5xx/网络抖动最多再试两次
    let mut attempt = 0usize;
    let resp = loop {
        if canceled() {
            anyhow::bail!("已取消");
        }
        let Some(client) = shared_client() else {
            anyhow::bail!("HTTP 客户端初始化失败，无法发起请求");
        };
        let mut req = client.post(&endpoint).json(&body).timeout(req_timeout);
        if !api_key.is_empty() {
            req = req.bearer_auth(api_key);
        }
        match req.send().await {
            Ok(r) => {
                let status = r.status();
                if status.is_success() {
                    break r;
                }
                let retry_after = r
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .map(str::to_string);
                let code = status.as_u16();
                let body_text = read_error_body(r).await;
                if attempt < MAX_RETRIES && is_retryable_status(code) {
                    let wait = parse_retry_after_ms(retry_after.as_deref(), attempt);
                    log::warn!("接口返回 {code}，{wait}ms 后重试（{}/{MAX_RETRIES}）", attempt + 1);
                    if sleep_or_canceled(wait, &mut canceled).await {
                        anyhow::bail!("已取消");
                    }
                    attempt += 1;
                    continue;
                }
                anyhow::bail!(classify_http_error(code, &body_text));
            }
            Err(e) => {
                if attempt < MAX_RETRIES {
                    let wait = parse_retry_after_ms(None, attempt);
                    log::warn!(
                        "请求失败（{}），{wait}ms 后重试（{}/{MAX_RETRIES}）",
                        classify_transport_error(&e),
                        attempt + 1
                    );
                    if sleep_or_canceled(wait, &mut canceled).await {
                        anyhow::bail!("已取消");
                    }
                    attempt += 1;
                    continue;
                }
                return Err(transport_failure(e));
            }
        }
    };

    let is_sse = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.contains("event-stream"))
        .unwrap_or(true);

    // 有些中转站忽略 stream 参数，直接返回整段 JSON，这里兼容一下
    if !is_sse {
        let body = read_body_capped(resp, MAX_RESPONSE_BYTES).await?;
        let v: serde_json::Value = serde_json::from_slice(&body)?;
        check_error(&v)?;
        if let Some(s) = full_text(&v) {
            on_delta(s);
        }
        return Ok(match v["choices"][0]["finish_reason"].as_str() {
            None | Some("stop") => StreamEnd::Complete,
            _ => StreamEnd::Unconfirmed,
        });
    }

    let mut parser = SseParser::new();
    let mut s = resp.bytes_stream();
    let mut total_bytes = 0usize;
    // 相邻数据块静默超时：流还在吐 token 就不算死；整请求另有 req_timeout 封顶。
    // 与静默等待并排盯取消谓词：上游挂机时被抢占的 stale 请求 ~50ms 内作废，
    // 不再干等下一个 delta 或 120s 空闲超时（v0.9.0 修复中途取消挂起）
    loop {
        let next = tokio::select! {
            item = tokio::time::timeout(STREAM_IDLE_TIMEOUT, s.next()) => {
                item.map_err(|_| anyhow::Error::msg(Unavailable(format!(
                    "流式响应静默超时（{STREAM_IDLE_TIMEOUT:?} 无新数据）"
                ))))?
            }
            () = wait_until_canceled(&mut canceled) => anyhow::bail!("已取消"),
        };
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(transport_failure)?;
        total_bytes += chunk.len();
        if total_bytes > MAX_RESPONSE_BYTES {
            anyhow::bail!("接口响应超过 {} MiB 上限：上游返回数据异常，已停止读取", MAX_RESPONSE_BYTES / 1024 / 1024);
        }
        if parser.feed(&chunk, &mut on_delta)? == Flow::Stop {
            return Ok(parser.end());
        }
    }
    // 流结束了但缓冲区还有没换行的残余：把最后一条事件也解析掉
    parser.finish(&mut on_delta)?;
    Ok(parser.end())
}

/// 限量读取响应体：超过 cap 就报错停读，异常大的响应绝不进内存
async fn read_body_capped(resp: reqwest::Response, cap: usize) -> anyhow::Result<Vec<u8>> {
    let mut s = resp.bytes_stream();
    let mut body = Vec::new();
    while let Some(chunk) = s.next().await {
        body.extend_from_slice(&chunk.map_err(transport_failure)?);
        if body.len() > cap {
            anyhow::bail!("接口响应超过 {} MiB 上限：上游返回数据异常，已停止读取", cap / 1024 / 1024);
        }
    }
    Ok(body)
}

/// 错误响应体只取开头一小段做分类：超大错误页读到上限就截断返回
async fn read_error_body(resp: reqwest::Response) -> String {
    let mut s = resp.bytes_stream();
    let mut body = Vec::new();
    while let Some(chunk) = s.next().await {
        let Ok(c) = chunk else { break };
        body.extend_from_slice(&c);
        if body.len() > MAX_ERROR_BODY_BYTES {
            body.truncate(MAX_ERROR_BODY_BYTES);
            break;
        }
    }
    String::from_utf8_lossy(&body).into_owned()
}

/// 非 SSE 响应：整段 JSON 里的文本
fn full_text(v: &serde_json::Value) -> Option<&str> {
    v["choices"][0]["message"]["content"].as_str()
}

/// OpenAI 兼容接口的错误字段：null 不算错，字符串/对象都要抛出信息
fn check_error(v: &serde_json::Value) -> anyhow::Result<()> {
    if let Some(err) = v.get("error") {
        if !err.is_null() {
            let msg = err
                .get("message")
                .and_then(|m| m.as_str())
                .or_else(|| err.as_str())
                .map(str::to_string)
                .unwrap_or_else(|| err.to_string());
            anyhow::bail!("接口错误: {}", crate::logging::redact_secrets(&msg));
        }
    }
    Ok(())
}

/// 一行 SSE 的处理结果：继续读 / 停止（[DONE] 或上层叫停）
#[derive(Debug, PartialEq, Eq)]
enum Flow {
    Next,
    Stop,
}

// Fully validate discarded metadata, but don't copy it through every nested
// frame. IgnoredAny alone would skip invalid escapes and out-of-range numbers.
#[derive(Default)]
struct Checked<T>(std::marker::PhantomData<T>);

impl<'de, T: serde::Deserialize<'de>> serde::Deserialize<'de> for Checked<T> {
    fn deserialize<D: serde::Deserializer<'de>>(de: D) -> Result<Self, D::Error> {
        T::deserialize(de).map(|_| Self(std::marker::PhantomData))
    }
}

// The common case is a single choice. Flatten keeps these JSON objects map-only
// (a derived struct can otherwise accept arrays) and validates extra fields
// before discarding them. Other shapes fall back to the full Value decoder.
#[derive(serde::Deserialize)]
struct SseFrame<'a> {
    #[serde(borrow)]
    choices: [SseChoice<'a>; 1],
    // Only absent/null errors can take this path, even after a valid delta.
    #[serde(default, rename = "error")]
    _error: (),
    // Decode common metadata directly so flatten only buffers extensions.
    #[serde(default, borrow, rename = "id")]
    _id: Checked<Option<SseText<'a>>>,
    #[serde(default, borrow, rename = "object")]
    _object: Checked<Option<SseText<'a>>>,
    #[serde(default, borrow, rename = "model")]
    _model: Checked<Option<SseText<'a>>>,
    #[serde(default, rename = "created")]
    _created: Checked<Option<u64>>,
    #[serde(default, rename = "usage")]
    _usage: Checked<serde_json::Value>,
    #[serde(flatten)]
    _extra: serde::de::IgnoredAny,
}

#[derive(serde::Deserialize)]
struct SseChoice<'a> {
    #[serde(borrow)]
    delta: Option<SseDelta<'a>>,
    #[serde(default)]
    finish_reason: serde_json::Value,
    #[serde(default, rename = "index")]
    _index: Checked<Option<u64>>,
    #[serde(default, rename = "logprobs")]
    _logprobs: Checked<serde_json::Value>,
    #[serde(flatten)]
    _extra: serde::de::IgnoredAny,
}

#[derive(serde::Deserialize)]
struct SseDelta<'a> {
    #[serde(borrow)]
    content: Option<SseText<'a>>,
    #[serde(default, borrow, rename = "role")]
    _role: Checked<Option<SseText<'a>>>,
    #[serde(flatten)]
    _extra: serde::de::IgnoredAny,
}

// Borrow unescaped text and metadata from the line. JSON escapes need owned storage.
#[derive(serde::Deserialize)]
struct SseText<'a>(#[serde(borrow)] std::borrow::Cow<'a, str>);

enum CompactDelta<'a> {
    Role,
    Content(SseText<'a>),
}

// UTF-8 was checked on the reassembled line. A short, plain JSON string
// needs both quotes and no control, quote or escape bytes in between.
// Let serde_json handle escapes and scan long strings without a second pass.
fn compact_string(encoded: &str) -> Option<SseText<'_>> {
    let [b'"', bytes @ .., b'"'] = encoded.as_bytes() else {
        return None;
    };
    if bytes.len() > 64 {
        return serde_json::from_str(encoded).ok();
    }
    for &byte in bytes {
        match byte {
            b'\\' => return serde_json::from_str(encoded).ok(),
            b'"' | 0..=0x1f => return None,
            _ => {}
        }
    }
    // Both delimiters are ASCII, so these are UTF-8 boundaries.
    let text = &encoded[1..encoded.len() - 1];
    Some(SseText(std::borrow::Cow::Borrowed(text)))
}

// Only consume a space immediately after a structural comma or colon.
#[inline]
fn after_separator<const SPACED: bool>(s: &str) -> Option<&str> {
    if SPACED {
        s.strip_prefix(" ")
    } else {
        Some(s)
    }
}

// Only discard complete scalar fields. Restrict names to plain ASCII so an
// escaped "error" or "choices" cannot bypass the full decoder.
fn compact_metadata<const SPACED: bool>(pair: &str) -> Option<()> {
    let (key, value) = pair.split_once(':')?;
    let [b'"', name @ .., b'"'] = key.as_bytes() else {
        return None;
    };
    if matches!(name, b"error" | b"choices")
        || !name.iter().all(|b| b.is_ascii_lowercase() || *b == b'_')
    {
        return None;
    }
    let value = after_separator::<SPACED>(value)?;
    match value.as_bytes() {
        b"null" | b"0" => {}
        // Up to 19 decimal digits always fit u64. Reject leading zeroes.
        [b'1'..=b'9', digits @ ..]
            if digits.len() < 19 && digits.iter().all(u8::is_ascii_digit) => {}
        [b'"', ..] => {
            compact_string(value)?;
        }
        _ => return None,
    }
    Some(())
}

// Peel scalar metadata from either side of one unfinished choice. A comma
// inside a string cannot end a valid pair. Fall back on any mismatch.
// Specialize the two separator styles so compact frames do not pay for
// whitespace checks at each field. Only strip spaces at known separators.
fn compact_fields<const SPACED: bool>(frame: &str) -> Option<&str> {
    let (choices, index, delta, logprobs, finish) = if SPACED {
        (
            r#""choices": [{"#,
            r#""index": 0, "#,
            r#""delta": {"#,
            r#", "logprobs": null"#,
            r#", "finish_reason": null"#,
        )
    } else {
        (
            r#""choices":[{"#,
            r#""index":0,"#,
            r#""delta":{"#,
            r#","logprobs":null"#,
            r#","finish_reason":null"#,
        )
    };
    let mut fields = frame.strip_prefix('{')?.strip_suffix('}')?;
    let mut rest = loop {
        if let Some(rest) = fields.strip_prefix(choices) {
            break rest;
        }
        let (pair, next) = fields.split_once(',')?;
        compact_metadata::<SPACED>(pair)?;
        fields = after_separator::<SPACED>(next)?;
    };
    let choice = loop {
        if let Some(choice) = rest.strip_suffix("}]") {
            break choice;
        }
        let comma = memchr::memrchr(b',', rest.as_bytes())?;
        let pair = after_separator::<SPACED>(&rest[comma + 1..])?;
        compact_metadata::<SPACED>(pair)?;
        rest = &rest[..comma];
    };
    let choice = choice.strip_prefix(index).unwrap_or(choice);
    let choice = choice.strip_suffix(finish).unwrap_or(choice);
    let choice = choice.strip_suffix(logprobs).unwrap_or(choice);
    choice.strip_prefix(delta)?.strip_suffix('}')
}

#[inline]
fn compact_delta(data: &str) -> Option<CompactDelta<'_>> {
    let Some(field) = data
        .strip_prefix(r#"{"choices":[{"delta":{"#)
        .and_then(|s| s.strip_suffix("}}]}"))
        .or_else(|| match data.as_bytes() {
            [b'{', b'"', ..] => compact_fields::<false>(data),
            _ => None,
        })
    else {
        return spaced_delta(data);
    };
    delta_value::<false>(field)
}

#[inline]
fn delta_value<const SPACED: bool>(field: &str) -> Option<CompactDelta<'_>> {
    let (content, role, second) = if SPACED {
        (r#""content": "#, r#""role": "#, r#", "content": "#)
    } else {
        (r#""content":"#, r#""role":"#, r#","content":"#)
    };
    if let Some(encoded) = field.strip_prefix(content) {
        return compact_string(encoded).map(CompactDelta::Content);
    }
    let role = field.strip_prefix(role)?;
    if let Some(tail) = role.strip_prefix(r#""assistant""#) {
        if tail.is_empty() {
            return Some(CompactDelta::Role);
        }
        let content = tail.strip_prefix(second)?;
        return compact_string(content).map(CompactDelta::Content);
    }
    compact_string(role)?;
    Some(CompactDelta::Role)
}

fn spaced_delta(data: &str) -> Option<CompactDelta<'_>> {
    // Try the common single-space style before the more flexible single-field
    // parser. Mixed whitespace can still use that parser if the value misses.
    if let [b'{', b'"', ..] = data.as_bytes() {
        let field = data
            .strip_prefix(r#"{"choices": [{"delta": {"#)
            .and_then(|s| s.strip_suffix("}}]}"))
            .or_else(|| {
                // Supported field names cannot contain a colon. Skip a
                // second metadata scan if the first separator is compact.
                let (_, value) = data.split_once(':')?;
                value.strip_prefix(" ")?;
                compact_fields::<true>(data)
            });
        if let Some(delta) = field.and_then(delta_value::<true>) {
            return Some(delta);
        }
    }

    // Strip only JSON whitespace between tokens. The original quoted value
    // still has to pass compact_string in full.
    let space = |c| matches!(c, ' ' | '\t' | '\r' | '\n');
    let byte_space = |&b: &u8| space(char::from(b));
    let mut field = data;
    for token in ["{", r#""choices""#, ":", "[", "{", r#""delta""#, ":", "{"] {
        field = field.strip_prefix(token)?;
        while field.as_bytes().first().is_some_and(byte_space) {
            field = &field[1..];
        }
    }
    for token in ['}', ']', '}', '}'] {
        field = field.strip_suffix(token)?;
        while field.as_bytes().last().is_some_and(byte_space) {
            field = &field[..field.len() - 1];
        }
    }
    let (key, text) = field.split_once(':')?;
    let text = text.trim_start_matches(space);
    match key.trim_end_matches(space) {
        r#""content""# => compact_string(text).map(CompactDelta::Content),
        r#""role""# => compact_string(text).map(|_| CompactDelta::Role),
        _ => None,
    }
}

// Scan 8–32 bytes in a few word loads. feed handles shorter fragments inline.
#[inline]
fn find_lf(chunk: &[u8]) -> Option<usize> {
    if !(8..=32).contains(&chunk.len()) {
        return memchr::memchr(b'\n', chunk);
    }
    let last = chunk.len() - 8;
    let mut offset = 0;
    loop {
        // XOR turns LF into zero. A borrow can mark bytes *after* a zero,
        // so use only the first high bit in little-endian byte order.
        let word = u64::from_le_bytes(*chunk[offset..].first_chunk()?);
        let x = word ^ u64::from_le_bytes([b'\n'; 8]);
        let hits = x.wrapping_sub(0x0101_0101_0101_0101) & !x & 0x8080_8080_8080_8080;
        if hits != 0 {
            return Some(offset + hits.trailing_zeros() as usize / 8);
        }
        if offset == last {
            return None;
        }
        // Overlap the last word instead of reading beyond the slice.
        offset = (offset + 8).min(last);
    }
}

/// SSE 解析状态机：跨块累积字节，按行切出 data: 事件提取增量文本。
/// 只在换行处切分，所以多字节 UTF-8 字符被网络拆半也不会碎。
#[derive(Default)]
struct SseParser {
    buf: Vec<u8>,
    terminal: bool,
    damaged: bool,
}

impl SseParser {
    fn new() -> Self {
        Self::default()
    }

    fn end(&self) -> StreamEnd {
        if self.terminal && !self.damaged {
            StreamEnd::Complete
        } else {
            StreamEnd::Unconfirmed
        }
    }

    /// 喂入一个数据块，解析其中所有完整的行
    #[inline]
    fn feed(
        &mut self,
        mut chunk: &[u8],
        on_delta: &mut impl FnMut(&str) -> bool,
    ) -> anyhow::Result<Flow> {
        // Only scan new bytes. Exclude LF so completing a split line never
        // needs to grow the buffer for the delimiter alone.
        while !chunk.is_empty() {
            let end = match chunk {
                [b'\n', ..] => Some(0),
                [byte] => {
                    self.reserve_fragment(1);
                    self.buf.push(*byte);
                    return self.check_fragment();
                }
                // The first byte wasn't LF. At most six bytes remain to check.
                [_, tail @ ..] if chunk.len() < 8 => {
                    tail.iter().position(|&b| b == b'\n').map(|i| i + 1)
                }
                _ => find_lf(chunk),
            };
            let Some(end) = end else {
                self.reserve_fragment(chunk.len());
                self.buf.extend_from_slice(chunk);
                return self.check_fragment();
            };
            let (part, rest) = chunk.split_at(end);
            // A blank SSE separator immediately after this LF cannot belong
            // to the buffered line, even when the current chunk starts at LF.
            chunk = match &rest[1..] {
                [b'\n', more @ ..] | [b'\r', b'\n', more @ ..] => more,
                more => more,
            };
            let flow = if self.buf.is_empty() {
                if part.is_empty() {
                    continue;
                }
                self.line(part, on_delta)?
            } else {
                let mut line = std::mem::take(&mut self.buf);
                line.extend_from_slice(part);
                let flow = self.line(&line, on_delta)?;
                line.clear();
                self.buf = line;
                flow
            };
            if flow == Flow::Stop {
                return Ok(Flow::Stop);
            }
        }
        Ok(Flow::Next)
    }

    // Allocate only for a split line. Leave room for a small delta even
    // when the first fragment is a single byte.
    #[inline]
    fn reserve_fragment(&mut self, len: usize) {
        if self.buf.capacity() == 0 {
            self.buf.reserve(len.max(128));
        }
    }

    #[inline]
    fn check_fragment(&self) -> anyhow::Result<Flow> {
        // 迟迟不换行的残余行有上限：一行超过 256 KiB 说明上游异常/恶意
        if self.buf.len() > MAX_SSE_LINE_BYTES {
            anyhow::bail!(
                "SSE 单行数据超过 {} KiB 上限：上游响应异常，已停止读取",
                MAX_SSE_LINE_BYTES / 1024
            );
        }
        Ok(Flow::Next)
    }

    /// 流关闭后冲刷残余缓冲（服务端省略了最后一个换行时，末尾事件才不会丢）
    fn finish(&mut self, on_delta: &mut impl FnMut(&str) -> bool) -> anyhow::Result<()> {
        if self.buf.is_empty() {
            return Ok(());
        }
        let line = std::mem::take(&mut self.buf);
        let _ = self.line(&line, on_delta)?;
        Ok(())
    }

    /// 处理一行 SSE：空行、event:/注释、data: JSON、data: [DONE]
    fn line(
        &mut self,
        raw: &[u8],
        on_delta: &mut impl FnMut(&str) -> bool,
    ) -> anyhow::Result<Flow> {
        let raw = raw.strip_suffix(b"\r").unwrap_or(raw);
        if raw.is_empty() || (raw[0] == b':' && raw[1..].is_ascii()) {
            return Ok(Flow::Next);
        }
        // Validate only after reassembling the line. Lossy decoding could turn
        // corrupt content into valid JSON and let a later [DONE] cache it.
        let Ok(line) = std::str::from_utf8(raw) else {
            self.damaged = true;
            return Ok(Flow::Next);
        };
        // Skip Unicode trimming for the common case. Keep support for
        // indented lines, optional spacing and whitespace around [DONE].
        let data = match line.strip_prefix("data: ") {
            Some(json) if matches!(json.as_bytes(), [b'{', .., b'}']) => json,
            _ => {
                let Some(value) = line.trim_start().strip_prefix("data:") else {
                    return Ok(Flow::Next);
                };
                value.trim()
            }
        };
        if data == "[DONE]" {
            self.terminal = true;
            return Ok(Flow::Stop);
        }
        if data.is_empty() {
            return Ok(Flow::Next);
        }
        match compact_delta(data) {
            Some(CompactDelta::Role) => return Ok(Flow::Next),
            Some(CompactDelta::Content(text)) => return Ok(self.emit_content(&text.0, on_delta)),
            None => {}
        }
        if let Ok(frame) = serde_json::from_str::<SseFrame>(data) {
            let [choice] = frame.choices;
            let text = choice.delta.and_then(|d| d.content).map(|s| s.0);
            return Ok(self.emit(&choice.finish_reason, text.as_deref(), on_delta));
        }
        self.other_frame(data, on_delta)
    }

    #[cold]
    fn other_frame(
        &mut self,
        data: &str,
        on_delta: &mut impl FnMut(&str) -> bool,
    ) -> anyhow::Result<Flow> {
        use serde_json::Value;

        // Preserve provider errors, usage frames, duplicate keys and multi-choice
        // responses. Every path must validate the entire line before emitting text.
        let Ok(v) = serde_json::from_str::<Value>(data) else {
            self.damaged = true;
            return Ok(Flow::Next);
        };
        check_error(&v)?;
        let choices = match v.get("choices") {
            Some(Value::Array(choices)) => choices,
            None if v.get("usage").is_some() => return Ok(Flow::Next),
            _ => {
                self.damaged = true;
                return Ok(Flow::Next);
            }
        };
        let Some(choice) = choices.first() else {
            return Ok(Flow::Next); // Usage-only frame.
        };
        let delta = &choice["delta"];
        if !choice.is_object() || !(delta.is_null() || delta.is_object()) {
            self.damaged = true;
            return Ok(Flow::Next);
        }
        let content = &delta["content"];
        if !content.is_null() && !content.is_string() {
            self.damaged = true;
        }
        Ok(self.emit(&choice["finish_reason"], content.as_str(), on_delta))
    }

    #[inline]
    fn emit(
        &mut self,
        finish_reason: &serde_json::Value,
        text: Option<&str>,
        on_delta: &mut impl FnMut(&str) -> bool,
    ) -> Flow {
        use serde_json::Value;
        match finish_reason {
            Value::Null => {}
            Value::String(reason) if reason == "stop" => self.terminal = true,
            _ => self.damaged = true,
        }
        if let Some(text) = text {
            if !text.is_empty() && !on_delta(text) {
                self.damaged = true;
                return Flow::Stop;
            }
        }
        Flow::Next
    }

    #[inline]
    fn emit_content(&mut self, text: &str, on_delta: &mut impl FnMut(&str) -> bool) -> Flow {
        if !text.is_empty() && !on_delta(text) {
            self.damaged = true;
            return Flow::Stop;
        }
        Flow::Next
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn parse(chunks: &[&[u8]]) -> Result<(String, StreamEnd), String> {
        let mut out = String::new();
        let mut p = SseParser::new();
        let mut emit = |d: &str| {
            out.push_str(d);
            true
        };
        for c in chunks {
            if p.feed(c, &mut emit).map_err(|e| e.to_string())? == Flow::Stop {
                return Ok((out, p.end()));
            }
        }
        p.finish(&mut emit).map_err(|e| e.to_string())?;
        Ok((out, p.end()))
    }

    fn run(chunks: &[&[u8]]) -> Result<String, String> {
        parse(chunks).map(|(text, _)| text)
    }

    fn delta(text: &str) -> String {
        json!({"choices": [{"delta": {"content": text}}]}).to_string()
    }

    #[test]
    fn only_complete_nonblank_responses_are_reusable() {
        assert!(completed(Ok(StreamEnd::Complete), "ok").is_ok());
        for s in ["", "  \n\t"] {
            assert_eq!(completed(Ok(StreamEnd::Complete), s).unwrap_err(), "translationIncomplete");
        }
        assert!(completed(Ok(StreamEnd::Unconfirmed), "partial").is_err());
        let offline = anyhow::Error::msg(Unavailable("connection failed".into()));
        assert_eq!(completed(Err(offline), "partial").unwrap_err(), "translationUnavailable");
        let http = anyhow::anyhow!("HTTP 403");
        assert_eq!(completed(Err(http), "partial").unwrap_err(), "HTTP 403");
    }

    #[test]
    fn sse_cache_admission_requires_an_undamaged_terminal_event() {
        for (tail, reusable) in [
            ("", false),
            ("data: [DONE]", true),
            ("data: [DONE]\n", true),
            ("data: {\"choices\":[{\"finish_reason\":\"stop\"}]}\n", true),
            (
                "data: {\"choices\":[{\"finish_reason\":\"length\"}]}\ndata: [DONE]\n",
                false,
            ),
            ("data: {broken\ndata: [DONE]\n", false),
            ("data: [DON", false),
        ] {
            let stream = format!("data: {}\n{tail}", delta("answer"));
            let (text, end) = parse(&[stream.as_bytes()]).unwrap();
            assert_eq!(completed(Ok(end), &text).is_ok(), reusable, "{tail}");
        }
    }

    fn assert_damaged_frame(data: &[u8]) {
        let prefix = format!("data: {}\n", delta("partial"));
        let stop = b"data: {\"choices\":[{\"finish_reason\":\"stop\"}]}\n";
        let event = [b"data: ".as_slice(), data].concat();
        for stream in [
            [prefix.as_bytes(), &event, b"\ndata: [DONE]"].concat(),
            [prefix.as_bytes(), &event, b"\n", stop].concat(),
            // The stream can also end with a damaged, unterminated line after stop.
            [prefix.as_bytes(), stop, &event].concat(),
        ] {
            let chunks = stream.chunks(1).collect::<Vec<_>>();
            let (text, end) = parse(&chunks).unwrap();
            assert_eq!(end, StreamEnd::Unconfirmed);
            assert_eq!(
                completed(Ok(end), &text).unwrap_err(),
                "translationIncomplete"
            );
            assert_eq!(text, "partial");
        }
    }

    #[test]
    fn sse_invalid_utf8_cannot_be_repaired_by_a_terminal_frame() {
        assert_damaged_frame(b"{\"choices\":[{\"delta\":{\"content\":\"\xff\"}}]}");
    }

    #[test]
    fn sse_ascii_comments_are_ignored_but_invalid_comment_bytes_are_damaged() {
        assert_eq!(
            parse(&[b": heartbeat\n\ndata: [DONE]\n"])
                .unwrap(),
            (String::new(), StreamEnd::Complete)
        );
        assert_eq!(
            parse(&[b": \xff\ndata: [DONE]\n"]).unwrap(),
            (String::new(), StreamEnd::Unconfirmed)
        );
    }

    #[test]
    fn sse_borrows_plain_text_and_decodes_escapes() {
        let plain = r#"{"choices":[{"index":0,"delta":{"content":"译🌿"}}],"error":null}"#;
        let escaped = r#"{"choices":[{"delta":{"content":"\u8bd1\n\""},"finish_reason":"stop"}]}"#;
        let [choice] = serde_json::from_str::<SseFrame>(plain).unwrap().choices;
        let text = choice.delta.unwrap().content.unwrap().0;
        assert!(matches!(text, std::borrow::Cow::Borrowed("译🌿")));
        let stream = format!("data: {plain}\r\n\ndata: {escaped}");
        let chunks = stream.as_bytes().chunks(1).collect::<Vec<_>>();
        assert_eq!(
            parse(&chunks).unwrap(),
            ("译🌿译\n\"".into(), StreamEnd::Complete)
        );
    }

    #[test]
    fn sse_content_only_preserves_json_delimiters_and_escapes_across_splits() {
        let text = "  \"}}]}\t\\\n🌿";
        let simple = delta("译");
        assert!(matches!(
            compact_delta(&simple),
            Some(CompactDelta::Content(SseText(std::borrow::Cow::Borrowed(
                "译"
            ))))
        ));
        let stream = concat!(
            r#"data: {"choices":[{"delta":{"content":"  \"}}]}\t\\\n\ud83c\udf3f"}}]}"#,
            "\r\n\r\ndata: [DONE]",
        );
        for split in 0..=stream.len() {
            let (a, b) = stream.as_bytes().split_at(split);
            assert_eq!(
                parse(&[a, b"", b]).unwrap(),
                (text.to_owned(), StreamEnd::Complete)
            );
        }
    }

    #[test]
    fn sse_content_envelope_requires_a_single_valid_string() {
        for data in [
            r#"{"choices":[{"delta":{"content":"bad" "tail"}}]}"#,
            r#"{"choices":[{"delta":{"content":"bad\q"}}]}"#,
            r#"{"choices":[{"delta":{"content":"bad\ud800"}}]}"#,
            r#"{"choices":[{"delta":{"content":"bad"}}]} {"choices":[{"delta":{"content":"x"}}]}"#,
            r#"{"choices":[{"delta":{"content":"bad","role":"\ud800"}}]}"#,
            r#"{"choices":[{"delta":{"content":"bad"},"index":1e9999}]}"#,
            r#"{"choices":[{"delta":{"content":"bad"}}],"usage":{"n":1e9999}}"#,
        ] {
            assert_damaged_frame(data.as_bytes());
        }
        // Both ends look like a content-only frame. The error must win.
        let event = br#"data: {"choices":[{"delta":{"content":"old"}}],"error":"busy","choices":[{"delta":{"content":"new"}}]}"#;
        let mut parser = SseParser::new();
        parser.feed(event, &mut |_| panic!("early delta")).unwrap();
        let err = parser
            .finish(&mut |_| panic!("unexpected delta"))
            .unwrap_err();
        assert!(err.to_string().contains("busy"));
    }

    #[test]
    fn spaced_delta_preserves_text_and_waits_for_the_entire_line() {
        let frame = "{\t\"choices\" : [\r{ \"delta\": { \"content\" : \" 译🌿 : } ] } \" } } ] }";
        assert!(matches!(
            compact_delta(frame),
            Some(CompactDelta::Content(SseText(std::borrow::Cow::Borrowed(
                " 译🌿 : } ] } "
            ))))
        ));
        let line = format!("data: {frame}\r");
        for split in 0..=line.len() {
            let mut parser = SseParser::new();
            let (a, b) = line.as_bytes().split_at(split);
            for part in [a, b] {
                parser.feed(part, &mut |_| panic!("early text")).unwrap();
            }
            let flow = parser
                .feed(b"\n\ndata: [DONE]\n", &mut |text| {
                    assert_eq!(text, " 译🌿 : } ] } ");
                    false
                })
                .unwrap();
            assert_eq!(flow, Flow::Stop);
            assert_eq!(parser.end(), StreamEnd::Unconfirmed);
        }
    }

    #[test]
    fn spaced_role_and_content_validate_escapes_and_keep_whitespace() {
        let role = r#"{"choices": [{"delta": {"role": "assist\u0061nt"}}]}"#;
        assert!(matches!(compact_delta(role), Some(CompactDelta::Role)));
        let body = r#"{ "choices": [ { "delta": { "content": "\t\u8bd1\n\"\\ " } } ] }"#;
        let stream = format!("data: {role}\r\n\r\ndata: {body}\n\ndata: [DONE]");
        assert_eq!(
            parse(&stream.as_bytes().chunks(1).collect::<Vec<_>>()).unwrap(),
            ("\t译\n\"\\ ".into(), StreamEnd::Complete)
        );
        let long = " 🌿 ".repeat(64);
        let event = format!(r#"data: {{"choices": [{{"delta": {{"content": "{long}"}}}}]}}"#);
        assert_eq!(run(&[event.as_bytes()]).unwrap(), long);
    }

    #[test]
    fn spaced_delta_rejects_non_json_whitespace_and_broken_strings() {
        let frame = r#"{ "choices" : [ { "delta" : { "content" : "text" } } ] }"#;
        for (i, _) in frame.match_indices(' ') {
            for invalid in ["\x0b", "\x0c", "\u{a0}", "\u{3000}"] {
                let mut bad = frame.to_owned();
                bad.replace_range(i..i + 1, invalid);
                assert!(compact_delta(&bad).is_none());
                assert_damaged_frame(bad.as_bytes());
            }
        }
        for bad in [
            r#"{ "choices": [{"delta": {"content": "bad\q"}}]}"#,
            r#"{ "choices": [{"delta": {"role": "\ud800"}}]}"#,
            r#"{ "choices": [{"delta": {"content": "a" "b"}}]}"#,
            r#"{ "choices": [{"delta": {"content": "a"},}]}"#,
            r#"{ "choices": [{"delta": {"content": "a"}}] } junk"#,
        ] {
            assert!(compact_delta(bad).is_none());
            assert_damaged_frame(bad.as_bytes());
        }
    }

    #[test]
    fn spaced_delta_defers_other_fields_and_late_errors_to_the_decoder() {
        for (frame, text) in [
            (r#"{ "choices": [{"delta": {"con tent": "bad"}}]}"#, ""),
            (
                r#"{ "choices": [{"delta": {"content": "a", "content": "b"}}]}"#,
                "b",
            ),
            (
                r#"{ "choices": [{"delta": {"role": "assistant", "content": "c"}}]}"#,
                "c",
            ),
            (
                r#"{ "choices": [{"delta": {"content": "d"}}, {"delta": {"content": "e"}}]}"#,
                "d",
            ),
        ] {
            assert!(compact_delta(frame).is_none());
            let stream = format!("data: {frame}\ndata: [DONE]\n");
            assert_eq!(
                parse(&[stream.as_bytes()]).unwrap(),
                (text.into(), StreamEnd::Complete)
            );
        }
        let bad = br#"data: { "choices": [{"delta": {"content": "a"}}], "error": "busy", "choices": [{"delta": {"content": "b"}}]}"#;
        let mut parser = SseParser::new();
        parser.feed(bad, &mut |_| panic!("early text")).unwrap();
        let err = parser
            .finish(&mut |_| panic!("unexpected text"))
            .unwrap_err();
        assert!(err.to_string().contains("busy"));
    }

    fn check_combined_metadata(frame: &str) {
        assert!(matches!(
            compact_delta(frame),
            Some(CompactDelta::Content(SseText(std::borrow::Cow::Borrowed(
                "译🌿"
            ))))
        ));
        let line = format!("data: {frame}\r");
        for split in 0..=line.len() {
            let mut parser = SseParser::new();
            let (a, b) = line.as_bytes().split_at(split);
            for part in [a, b] {
                parser.feed(part, &mut |_| panic!("early text")).unwrap();
            }
            let mut seen = String::new();
            let flow = parser
                .feed(b"\n\ndata: [DONE]\n", &mut |text| {
                    seen.push_str(text);
                    false
                })
                .unwrap();
            assert_eq!(flow, Flow::Stop);
            assert_eq!(seen, "译🌿");
            assert_eq!(parser.end(), StreamEnd::Unconfirmed);
        }
    }

    #[test]
    fn compact_metadata_borrows_combined_text_and_waits_for_the_whole_line() {
        check_combined_metadata(concat!(
            r#"{"model":"m\u0031","created":9999999999999999999,"id":"a","#,
            r#""choices":[{"index":0,"delta":{"role":"assistant","content":"译🌿"},"#,
            r#""logprobs":null,"finish_reason":null}],"system_fingerprint":"demo","usage":null}"#,
        ));
        check_combined_metadata(concat!(
            r#"{"model": "m\u0031", "created": 9999999999999999999, "id": "a", "#,
            r#""choices": [{"index": 0, "delta": {"role": "assistant", "content": "译🌿"}, "#,
            r#""logprobs": null, "finish_reason": null}], "system_fingerprint": "demo", "usage": null}"#,
        ));
    }

    #[test]
    fn spaced_metadata_keeps_text_separators_and_decodes_escapes() {
        let role = r#"{"id": "a", "choices": [{"delta": {"role": "assistant"}}]}"#;
        let space = r#"{"choices": [{"delta": {"content": " "}}], "usage": null}"#;
        let text =
            r#"{"choices": [{"delta": {"role": "assistant", "content": "  : , \u8bd1 \" "}}]}"#;
        assert!(matches!(compact_delta(role), Some(CompactDelta::Role)));
        for frame in [space, text] {
            assert!(matches!(
                compact_delta(frame),
                Some(CompactDelta::Content(_))
            ));
        }
        let input = format!("data: {role}\r\n\r\ndata: {space}\n\ndata: {text}\ndata: [DONE]");
        assert_eq!(
            parse(&input.as_bytes().chunks(1).collect::<Vec<_>>()).unwrap(),
            ("   : , 译 \" ".into(), StreamEnd::Complete)
        );
    }

    #[test]
    fn spaced_delta_keeps_mixed_whitespace_on_the_single_field_path() {
        let frame = r#"{"choices": [{"delta": {"content" :  " : 译 "}}]}"#;
        assert!(matches!(
            compact_delta(frame),
            Some(CompactDelta::Content(SseText(std::borrow::Cow::Borrowed(
                " : 译 "
            ))))
        ));
    }

    #[test]
    fn spaced_metadata_validates_both_sides_and_every_separator() {
        let frame = concat!(
            r#"{"id": "a", "choices": [{"index": 0, "delta": {"role": "assistant", "#,
            r#""content": "bad"}, "logprobs": null, "finish_reason": null}], "usage": null}"#,
        );
        for (i, _) in frame.match_indices(' ') {
            for invalid in ["\x0b", "\u{a0}"] {
                let mut bad = frame.to_owned();
                bad.replace_range(i..i + 1, invalid);
                assert!(compact_delta(&bad).is_none());
                assert_damaged_frame(bad.as_bytes());
            }
        }
        for bad in [
            frame.replace(r#""a""#, r#""\ud800""#),
            frame.replace(r#""bad""#, r#""bad\q""#),
            frame.replace(r#""usage": null"#, r#""usage": 01"#),
            frame.replace(", ", ",, "),
        ] {
            assert!(compact_delta(&bad).is_none());
            assert_damaged_frame(bad.as_bytes());
        }
    }

    #[test]
    fn spaced_metadata_defers_late_errors_duplicates_and_stop() {
        let choice = r#""choices": [{"delta": {"content": "old"}}]"#;
        let error = format!(r#"{{{choice}, "\u0065rror": "busy"}}"#);
        assert!(compact_delta(&error).is_none());
        let err = SseParser::new()
            .feed(format!("data: {error}\n").as_bytes(), &mut |_| {
                panic!("early text")
            })
            .unwrap_err();
        assert!(err.to_string().contains("busy"));
        let duplicate = format!(r#"{{{choice}, "choices": [{{"delta": {{"content": "new"}}}}]}}"#);
        let stop = r#"{"choices": [{"delta": {"content": "!"}, "finish_reason": "stop"}]}"#;
        for frame in [&duplicate[..], stop] {
            assert!(compact_delta(frame).is_none());
        }
        let stream = format!("data: {duplicate}\ndata: {stop}");
        assert_eq!(
            parse(&[stream.as_bytes()]).unwrap(),
            ("new!".into(), StreamEnd::Complete)
        );
    }

    #[test]
    fn compact_metadata_rejects_invalid_fields_on_either_side() {
        let choice = r#""choices":[{"delta":{"role":"assistant","content":"bad"}}]"#;
        for pair in [
            r#""created":01"#,
            r#""created":1e9999"#,
            r#""created":0x1"#,
            r#""id":"\ud800""#,
            r#""id":"bad\q""#,
            r#""model":"a" "b""#,
            r#""usage":null,"#,
            r#""na\qme":null"#,
            "\"model\":\"bad\ttext\"",
        ] {
            for frame in [
                format!("{{{pair},{choice}}}"),
                format!("{{{choice},{pair}}}"),
            ] {
                assert!(compact_delta(&frame).is_none());
                assert_damaged_frame(frame.as_bytes());
            }
        }
    }

    #[test]
    fn compact_metadata_never_swallows_errors_or_duplicate_choices() {
        let choice = r#""choices":[{"index":0,"delta":{"content":"old"},"finish_reason":null}]"#;
        for key in ["error", r#"\u0065rror"#] {
            let error = format!(r#""{key}":"busy""#);
            for frame in [
                format!("{{{error},{choice}}}"),
                format!("{{{choice},{error}}}"),
            ] {
                assert!(compact_delta(&frame).is_none());
                let line = format!("data: {frame}\n");
                let err = SseParser::new()
                    .feed(line.as_bytes(), &mut |_| panic!("premature text"))
                    .unwrap_err();
                assert!(err.to_string().contains("busy"));
            }
        }
        for key in ["choices", r#"\u0063hoices"#] {
            let frame = format!(r#"{{{choice},"{key}":[{{"delta":{{"content":"new"}}}}]}}"#);
            assert!(compact_delta(&frame).is_none());
            assert_eq!(run(&[format!("data: {frame}").as_bytes()]).unwrap(), "new");
        }
    }

    #[test]
    fn compact_metadata_preserves_decoding_and_terminal_fallbacks() {
        let stream = concat!(
            r#"data: {"created":0,"choices":[{"index":0,"delta":{"role":"assistant"}}]}"#,
            "\n",
            r#"data: {"id":"a,b","choices":[{"delta":{"content":" "}}]}"#,
            "\n",
            r#"data: {"choices":[{"delta":{"role":"assistant","content":"\u8bd1"}}],"n":1}"#,
            "\n",
            r#"data: {"choices":[{"delta":{"content":"文"},"finish_reason":"stop"}],"x":"a,b"}"#,
        );
        for size in [1, 16, 32, stream.len()] {
            let chunks = stream.as_bytes().chunks(size).collect::<Vec<_>>();
            assert_eq!(
                parse(&chunks).unwrap(),
                (" 译文".into(), StreamEnd::Complete)
            );
        }
    }

    #[test]
    fn sse_metadata_extensions_and_nonstandard_scalar_types_still_emit() {
        let stream = concat!(
            r#"data: {"id":"a","object":"chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"A"},"logprobs":{"items":[]}}],"usage":{"n":1}}"#,
            "\r\n",
            r#"data: {"id":4,"created":"now","model":{},"choices":[{"index":"zero","delta":{"role":false,"content":"B"}}]}"#,
            "\n",
            r#"data: {"choices":[{"delta":{"content":"C","other":"extra"}}]}"#,
            "\ndata: [DONE]\n",
        );
        for size in [1, 2, 15, 16, 17, 64, stream.len()] {
            let chunks = stream.as_bytes().chunks(size).collect::<Vec<_>>();
            assert_eq!(parse(&chunks).unwrap(), ("ABC".into(), StreamEnd::Complete));
        }
    }

    #[test]
    fn sse_cancel_on_content_only_delta_stops_before_later_frames() {
        let stream = format!(
            "data: {}\r\n\ndata: {}\ndata: [DONE]\n",
            delta("译"),
            delta("late")
        );
        let mut parser = SseParser::new();
        let mut output = String::new();
        let flow = parser
            .feed(stream.as_bytes(), &mut |part| {
                output.push_str(part);
                false
            })
            .unwrap();
        assert_eq!(flow, Flow::Stop);
        assert_eq!(output, "译");
        assert_eq!(parser.end(), StreamEnd::Unconfirmed);
    }

    #[test]
    fn sse_rejects_positional_arrays_and_invalid_metadata_before_emitting() {
        for frame in [
            r#"[[{"delta":{"content":"bad"}}]]"#,
            r#"{"choices":[[{"content":"bad"}]]}"#,
            r#"{"choices":[{"delta":["bad"]}]}"#,
            r#"{"choices":[{"delta":{"content":"bad"}}],"extra":"\ud800"}"#,
            r#"{"choices":[{"delta":{"content":"bad","extra":1e9999}}]}"#,
            r#"{"choices":[{"delta":{"content":"bad"}}]} {}"#,
        ] {
            assert_damaged_frame(frame.as_bytes());
        }
    }

    #[test]
    fn compact_strings_match_json_at_the_scan_boundary() {
        for len in [0, 1, 63, 64, 65, 4096] {
            for tail in ["", "译🌿", "\\", "\"", "\t", "\0", "}}]}"] {
                let text = "x".repeat(len) + tail;
                let encoded = serde_json::to_string(&text).unwrap();
                assert_eq!(compact_string(&encoded).unwrap().0, text);
            }
        }
        for byte in (0..=0x1f).chain(*b"\"\\") {
            for len in [0, 62, 63, 64] {
                let encoded = format!("\"{}{}!\"", "x".repeat(len), char::from(byte));
                assert!(compact_string(&encoded).is_none());
            }
        }
    }

    #[test]
    fn compact_role_validates_the_entire_frame() {
        let role = r#"{"choices":[{"delta":{"role":"ass\u0069stant"}}]}"#;
        assert!(matches!(compact_delta(role), Some(CompactDelta::Role)));
        for bad in [
            r#"{"choices":[{"delta":{"role":"bad\q"}}]}"#,
            r#"{"choices":[{"delta":{"role":"bad\ud800"}}]}"#,
            r#"{"choices":[{"delta":{"role":"bad" "extra"}}]}"#,
            r#"{"choices":[{"delta":{"role":"ok","content":"bad\udfff"}}]}"#,
            r#"{"choices":[{"delta":{"content":"bad"},"logprobs":{"v":1e9999}}]}"#,
            r#"{"id":"\ud800","choices":[{"delta":{"content":"bad"}}]}"#,
        ] {
            assert!(compact_delta(bad).is_none());
            assert_damaged_frame(bad.as_bytes());
        }
        let error = r#"data: {"choices":[{"delta":{"role":"ok"}}],"error":"busy","choices":[{"delta":{"role":"ok"}}]}"#;
        assert!(run(&[error.as_bytes()]).unwrap_err().contains("busy"));
    }

    #[test]
    fn mixed_deltas_preserve_spacing_and_stop_at_the_first_visible_callback() {
        let stream = concat!(
                "\n\r\n  data:\t{\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\r\n",
                "data:{\"choices\":[{\"delta\":{\"content\":\" \"}}]}\n",
                "\u{3000}data: {\"choices\":[{\"delta\":{\"role\":\"assistant\",\"content\":\"译\"}}]}\u{a0}\r\n",
                "data: {\"choices\":[{\"delta\":{\"content\":\"late\"}}]}\n",
                "data: [DONE]\r\n",
            );
        for split in 0..=stream.len() {
            let mut parser = SseParser::new();
            let mut seen = Vec::new();
            let (a, b) = stream.as_bytes().split_at(split);
            let mut flow = Flow::Next;
            for chunk in [a, b] {
                flow = parser
                    .feed(chunk, &mut |text| {
                        seen.push(text.to_owned());
                        text.trim().is_empty()
                    })
                    .unwrap();
                if flow == Flow::Stop {
                    break;
                }
            }
            assert_eq!(flow, Flow::Stop);
            assert_eq!(seen, [" ", "译"]);
            assert_eq!(parser.end(), StreamEnd::Unconfirmed);
        }
    }

    #[test]
    fn sse_lf_scan_matches_memchr_across_word_and_fragment_boundaries() {
        // Every repeated byte, including 0x0b after LF (borrow propagation),
        // every first match, and a later match in the overlapping final word.
        let mut storage = [0; 40];
        for len in 0..=33 {
            for fill in 0..=u8::MAX {
                let start = usize::from(fill) % 8;
                let bytes = &mut storage[start..start + len];
                bytes.fill(fill);
                assert_eq!(find_lf(bytes), memchr::memchr(b'\n', bytes));
                for pos in 0..len {
                    bytes[pos] = b'\n';
                    assert_eq!(find_lf(bytes), memchr::memchr(b'\n', bytes));
                    bytes[len - 1] = b'\n';
                    assert_eq!(find_lf(bytes), memchr::memchr(b'\n', bytes));
                    bytes[len - 1] = fill;
                    bytes[pos] = fill;
                }
            }
        }
    }

    #[test]
    fn sse_short_fragments_emit_at_first_lf_and_keep_the_unfinished_tail() {
        let line = format!("data: {}", delta("译")).into_bytes();
        for width in 2..=7 {
            for lf in 0..width {
                let mut parser = SseParser::new();
                let (prefix, end) = line.split_at(line.len() - lf);
                parser.feed(prefix, &mut |_| panic!("early delta")).unwrap();
                let mut chunk = end.to_vec();
                chunk.extend_from_slice(&b"\n:\n:abc"[..width - lf]);
                let mut out = String::new();
                let flow = parser
                    .feed(&chunk, &mut |text| {
                        out.push_str(text);
                        true
                    })
                    .unwrap();
                assert_eq!(flow, Flow::Next);
                assert_eq!(out, "译");
                assert_eq!(parser.buf, chunk.rsplit(|&b| b == b'\n').next().unwrap());
            }
        }
    }

    #[test]
    fn sse_mixed_blank_separators_preserve_split_lines_and_damage() {
        let stream = format!(
            ":\r\n\ndata: {}\n\r\ndata: {}\r\n\r\n\ndata: [DONE]\n\ndata: {}\n",
            delta("译🌿"),
            delta("文"),
            delta("late")
        );
        for width in 1..=65 {
            let chunks: Vec<_> = stream.as_bytes().chunks(width).collect();
            assert_eq!(
                parse(&chunks).unwrap(),
                ("译🌿文".into(), StreamEnd::Complete),
                "width {width}"
            );
        }
        // A CR without a following LF must not hide a damaged next line.
        assert_eq!(
            parse(&[b": ready\n\r", b"\xff\n\r\ndata: [DONE]\n"]).unwrap(),
            (String::new(), StreamEnd::Unconfirmed)
        );
    }

    #[test]
    fn a_delimiter_alone_does_not_grow_a_full_fragment_buffer() {
        let mut parser = SseParser::new();
        parser.feed(b":", &mut |_| true).unwrap();
        let capacity = parser.buf.capacity();
        parser
            .feed(&vec![b'x'; capacity - 1], &mut |_| true)
            .unwrap();
        parser.feed(b"\n\n", &mut |_| true).unwrap();
        assert!(parser.buf.is_empty());
        assert_eq!(parser.buf.capacity(), capacity);
    }

    #[test]
    fn sse_late_error_preempts_valid_content() {
        let stream =
            b"data: {\"choices\":[{\"delta\":{\"content\":\"bad\"}}],\"error\":\"busy\"}\n";
        let err = SseParser::new()
            .feed(stream, &mut |_| panic!("emitted before checking error"))
            .unwrap_err();
        assert!(err.to_string().contains("busy"));
    }

    #[test]
    fn sse_fallback_keeps_last_duplicate_and_first_choice() {
        let stream = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"old\",\"content\":\"new\"}}]}\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"!\"}},{\"delta\":{\"content\":\"no\"}}]}\n",
            "data: {\"choices\":[],\"usage\":{}}\ndata: [DONE]",
        );
        assert_eq!(
            parse(&[stream.as_bytes()]).unwrap(),
            ("new!".into(), StreamEnd::Complete)
        );
    }

    #[test]
    fn sse_rejects_malformed_content_after_valid_text() {
        for frame in [
            r#"{"choices":[{"delta":{"content":[]}}]}"#,
            r#"{"choices":[{"delta":{"content":{}}}]}"#,
            r#"{"choices":[{"delta":{"content":42}}]}"#,
            r#"{"choices":[{"delta":{"content":false}}]}"#,
        ] {
            assert_damaged_frame(frame.as_bytes());
        }
    }

    #[test]
    fn sse_rejects_invalid_choice_delta_and_finish_reason_types() {
        for frame in [
            r#"{"choices":{}}"#,
            r#"{"choices":[null]}"#,
            r#"{"choices":[{"delta":[]}]}"#,
            r#"{"choices":[{"finish_reason":false}]}"#,
        ] {
            assert_damaged_frame(frame.as_bytes());
        }
    }

    #[test]
    fn sse_role_null_content_and_usage_allow_complete_text() {
        let stream = concat!(
            "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\n",
            "data: {\"choices\":[{\"delta\":{\"content\":null},\"finish_reason\":null}]}\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"中\u{fffd}\"}}]}\n",
            "data: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n",
            "data: {\"choices\":[],\"usage\":{}}\n",
            "data: {\"usage\":{}}\n",
            "data: [DONE]\n",
        );
        let chunks = stream.as_bytes().chunks(1).collect::<Vec<_>>();
        let (text, end) = parse(&chunks).unwrap();
        assert_eq!(text, "中\u{fffd}");
        assert_eq!(completed(Ok(end), &text), Ok(()));
    }

    #[test]
    fn standard_deltas_and_done() {
        let stream = format!(
            "data: {}\n\ndata: {}\ndata: [DONE]\ndata: {{\"never\": \"reached\"}}\n",
            delta("你好"),
            delta("，世界")
        );
        assert_eq!(run(&[stream.as_bytes()]).unwrap(), "你好，世界");
    }

    #[test]
    fn ignores_non_data_lines() {
        let stream = format!(
            ": comment\nevent: ping\ndata: {}\ndata: [DONE]\n",
            delta("ok")
        );
        assert_eq!(run(&[stream.as_bytes()]).unwrap(), "ok");
    }

    #[test]
    fn error_null_is_not_an_error() {
        // 有些中转站会带上 "error": null，不该误判为报错
        let v = json!({"error": null, "choices": [{"delta": {"content": "hi"}}]});
        let stream = format!("data: {v}\ndata: [DONE]\n");
        assert_eq!(run(&[stream.as_bytes()]).unwrap(), "hi");
    }

    #[test]
    fn error_object_fails_with_message() {
        let v = json!({"error": {"message": "quota exceeded", "type": "rate_limit"}});
        let stream = format!("data: {v}\n");
        let err = run(&[stream.as_bytes()]).unwrap_err();
        assert!(err.contains("quota exceeded"), "{err}");
    }

    #[test]
    fn error_string_fails_with_message() {
        let v = json!({"error": "bad upstream"});
        let stream = format!("data: {v}\n");
        let err = run(&[stream.as_bytes()]).unwrap_err();
        assert!(err.contains("bad upstream"), "{err}");
    }

    #[test]
    fn split_utf8_and_split_json() {
        // 「中」是 3 字节，把 JSON 行和多字节字符都拆到不同块里
        let line = format!("data: {}\ndata: [DONE]\n", delta("中文字"));
        let bytes = line.as_bytes();
        let mid = bytes.iter().position(|b| *b == 0xE4).unwrap() + 1; // 劈开「中」
        let nl = bytes.iter().position(|b| *b == b'\n').unwrap();
        assert_eq!(
            run(&[&bytes[..3], &bytes[3..mid], &bytes[mid..nl], &bytes[nl..]]).unwrap(),
            "中文字"
        );
    }

    #[test]
    fn sse_first_delta_is_emitted_at_newline_for_every_byte_split() {
        let first = format!(": ready\r\n\r\ndata: {}\r", delta("译"));
        let tail = format!("{}\ndata: [DONE]\ndata: {}\n", delta("文"), delta("late"));
        for split in 0..=first.len() {
            let mut parser = SseParser::new();
            let (a, b) = first.as_bytes().split_at(split);
            for chunk in [a, b] {
                parser.feed(chunk, &mut |_| panic!("early delta")).unwrap();
            }
            let mut out = String::new();
            parser
                .feed(b"\n\ndata: ", &mut |text| {
                    out.push_str(text);
                    true
                })
                .unwrap();
            assert_eq!(out, "译");
            let flow = parser
                .feed(tail.as_bytes(), &mut |text| {
                    out.push_str(text);
                    true
                })
                .unwrap();
            assert_eq!(flow, Flow::Stop);
            assert_eq!(parser.end(), StreamEnd::Complete);
            assert_eq!(out, "译文");
        }
    }

    #[test]
    fn trailing_line_without_newline_is_flushed() {
        // 服务端省略末尾换行：EOF 时残余缓冲也要解析
        let stream = format!("data: {}\n\ndata: {}", delta("a"), delta("b"));
        assert_eq!(run(&[stream.as_bytes()]).unwrap(), "ab");
    }

    #[test]
    fn on_delta_false_stops_stream() {
        let mut p = SseParser::new();
        let mut seen = String::new();
        let mut cb = |d: &str| {
            seen.push_str(d);
            false // 上层要求中止（用户发了新请求）
        };
        let stream = format!("data: {}\ndata: {}\n", delta("x"), delta("y"));
        assert_eq!(p.feed(stream.as_bytes(), &mut cb).unwrap(), Flow::Stop);
        assert_eq!(seen, "x");
    }

    #[test]
    fn prompts_use_resolved_target_language() {
        let cfg = Config::default();
        for (code, name) in [
            ("zh-CN", "Simplified Chinese"),
            ("zh-TW", "Traditional Chinese"),
            ("en", "English"),
            ("ja", "Japanese"),
            ("ko", "Korean"),
        ] {
            for mode in [
                Mode::Translate,
                Mode::Dictionary { context: None },
                Mode::Subtitle { previous: vec![] },
                Mode::Explain,
            ] {
                let p = system_prompt(&cfg, &mode, code);
                assert!(p.contains(name), "mode 提示词应包含 {name}: {p}");
            }
        }
    }

    #[test]
    fn prompt_does_not_leak_wrong_language() {
        let cfg = Config::default();
        let p = system_prompt(&cfg, &Mode::Translate, "en");
        assert!(p.contains("English"));
        assert!(!p.contains("Chinese"));
    }

    #[test]
    fn extra_prompt_appended() {
        let cfg = Config { extra_prompt: " 计算机领域 ".into(), ..Config::default() };
        let p = system_prompt(&cfg, &Mode::Translate, "zh-CN");
        assert!(p.contains("计算机领域"));
    }

    // ---------- v0.7.1：共享连接池客户端 ----------

    #[test]
    fn shared_client_is_a_singleton() {
        // 每次取到的必须是同一个 client（同一连接池）
        let a = shared_client().expect("client");
        let b = shared_client().expect("client");
        assert!(std::ptr::eq(a, b));
    }

    // ---------- 重试与错误分类 ----------

    #[test]
    fn retryable_status_set() {
        for s in [408, 429, 500, 502, 503, 504] {
            assert!(is_retryable_status(s), "{s}");
        }
        for s in [200, 400, 401, 403, 404, 422] {
            assert!(!is_retryable_status(s), "{s}");
        }
    }

    #[test]
    fn retry_after_parsed_and_capped() {
        // 数字型 Retry-After 单位是秒
        assert_eq!(parse_retry_after_ms(Some("2"), 0), 2000);
        assert_eq!(parse_retry_after_ms(Some("0.5"), 0), 500);
        assert_eq!(parse_retry_after_ms(Some(" 1 "), 1), 1000);
        // 超过 5 秒被截断
        assert_eq!(parse_retry_after_ms(Some("30"), 0), 5000);
        // 非法值（HTTP 日期等）回落到退避
        assert_eq!(parse_retry_after_ms(Some("tomorrow"), 0), 400);
        // 没有头时的指数退避：400ms 然后 1200ms
        assert_eq!(parse_retry_after_ms(None, 0), 400);
        assert_eq!(parse_retry_after_ms(None, 1), 1200);
        assert_eq!(parse_retry_after_ms(None, 9), 1200);
    }

    #[test]
    fn http_errors_are_actionable() {
        assert!(classify_http_error(401, "").contains("API Key"));
        assert!(classify_http_error(403, "").contains("权限"));
        assert!(classify_http_error(404, "").contains("接口地址"));
        assert!(classify_http_error(429, "").contains("频繁"));
        assert!(classify_http_error(503, "").contains("服务端"));
        // 服务端的 message 被带上
        let e = classify_http_error(400, r#"{"error":{"message":"model not found"}}"#);
        assert!(e.contains("model not found"), "{e}");
        let e = classify_http_error(500, r#"{"message":"upstream boom"}"#);
        assert!(e.contains("upstream boom"), "{e}");
        // 非 JSON 体也有一小段示意
        let e = classify_http_error(502, "Bad Gateway nginx");
        assert!(e.contains("502"));
    }

    #[test]
    fn http_error_never_leaks_secrets() {
        // 服务方回显了带 Key 的错误信息：提示里绝不能出现原文
        let body = r#"{"error":{"message":"invalid key sk-abc123xyz789"}}"#;
        let e = classify_http_error(401, body);
        assert!(!e.contains("sk-abc123xyz789"), "{e}");
        assert!(e.contains("[REDACTED]"), "{e}");
    }

    // ---------- 翻译风格与补充指令 ----------

    #[test]
    fn style_instruction_applies_to_translate_and_subtitle() {
        for style in ["literal", "casual", "technical", "concise", "balanced"] {
            let cfg = Config { translation_style: style.into(), ..Config::default() };
            let p = system_prompt(&cfg, &Mode::Translate, "zh-CN");
            assert!(p.contains("Style:"), "{style}: {p}");
            let p = system_prompt(&cfg, &Mode::Subtitle { previous: vec![] }, "zh-CN");
            assert!(p.contains("Style:"), "{style}: {p}");
        }
    }

    #[test]
    fn style_instruction_skips_fixed_format_modes() {
        // 词典/讲讲输出格式固定，不套翻译风格
        let cfg = Config { translation_style: "literal".into(), ..Config::default() };
        assert!(!system_prompt(&cfg, &Mode::Dictionary { context: None }, "zh-CN").contains("Style:"));
        assert!(!system_prompt(&cfg, &Mode::Explain, "zh-CN").contains("Style:"));
    }

    #[test]
    fn different_styles_produce_different_prompts() {
        let prompts: Vec<String> = ["balanced", "literal", "casual", "technical", "concise"]
            .iter()
            .map(|s| {
                system_prompt(
                    &Config { translation_style: s.to_string(), ..Config::default() },
                    &Mode::Translate,
                    "en",
                )
            })
            .collect();
        for (i, a) in prompts.iter().enumerate() {
            for b in prompts.iter().skip(i + 1) {
                assert_ne!(a, b);
            }
        }
    }

    #[test]
    fn custom_prompt_appended() {
        let cfg = Config { custom_prompt: " 用武侠腔 ".into(), ..Config::default() };
        let p = system_prompt(&cfg, &Mode::Translate, "zh-CN");
        assert!(p.contains("Custom instructions: 用武侠腔"), "{p}");
        // 字幕镜模式同样带上
        let p = system_prompt(&cfg, &Mode::Subtitle { previous: vec![] }, "zh-CN");
        assert!(p.contains("用武侠腔"), "{p}");
        // 空白补充指令不追加
        let cfg2 = Config { custom_prompt: "   ".into(), ..Config::default() };
        assert!(!system_prompt(&cfg2, &Mode::Translate, "zh-CN").contains("Custom instructions"));
    }

    // ---------- v0.7.0：重定向跨域拦截 ----------

    #[test]
    fn same_origin_rules() {
        let u = |s: &str| reqwest::Url::parse(s).unwrap();
        // 完全同源（含默认端口等价、路径不同）放行
        assert!(is_same_origin(&u("https://a.com/v1"), &u("https://a.com/v2")));
        assert!(is_same_origin(&u("https://a.com"), &u("https://a.com:443/x")));
        assert!(is_same_origin(&u("http://localhost:11434/v1"), &u("http://localhost:11434/v2")));
        assert!(is_same_origin(&u("https://A.com/v1"), &u("https://a.com/v2")));
        // scheme 降级（https → http）拦截
        assert!(!is_same_origin(&u("https://a.com/v1"), &u("http://a.com/v1")));
        // 换主机 / 子域 / 端口全拦
        assert!(!is_same_origin(&u("https://a.com/v1"), &u("https://b.com/v1")));
        assert!(!is_same_origin(&u("https://a.com/v1"), &u("https://sub.a.com/v1")));
        assert!(!is_same_origin(&u("https://a.com:8443/v1"), &u("https://a.com:9443/v1")));
        assert!(!is_same_origin(&u("http://a.com/v1"), &u("http://a.com:8080/v1")));
    }

    // ---------- v0.7.0：对抗性 SSE fuzz ----------

    #[test]
    fn sse_fuzz_never_panics() {
        // 确定性伪随机字节流：随机二进制 / 半截 UTF-8 都不能炸
        let mut rng = 0x9E3779B97F4A7C15u64;
        let mut next = move || {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng
        };
        for _ in 0..300 {
            let len = (next() % 512) as usize;
            let chunk: Vec<u8> = (0..len).map(|_| (next() % 256) as u8).collect();
            let mut p = SseParser::new();
            let _ = p.feed(&chunk, &mut |_| true);
            let _ = p.finish(&mut |_| true);
        }
        // 超大垃圾行 / 空行洪水 / 深嵌套 JSON / 异常 error 形态：不 panic、不挂起
        let huge_garbage = format!("data: {}\n", "x".repeat(2_000_000)).into_bytes();
        let empty_flood = vec![b'\n'; 200_000];
        let deep_json = format!("data: {}\n", "[".repeat(10_000)).into_bytes();
        let cases: Vec<Vec<u8>> = vec![
            huge_garbage,
            empty_flood,
            deep_json,
            b"data: {\"error\": 123}\ndata: [DONE]\n".to_vec(),
            b"data: {\"error\": null, \"choices\": []}\n".to_vec(),
            b"data: {\"error\": false}\n".to_vec(),
            b"data: \x00\x01\x02\xfe\xff\n".to_vec(),
            b"data: [DONE".to_vec(),            // 没换行没收尾
            b"data: \"unclosed\n".to_vec(),     // 非法 JSON
            format!("data: {{\"choices\":[{{\"delta\":{{\"content\":\"{}\"}}}}]}}\n", "漢".repeat(50_000)).into_bytes(),
        ];
        for c in cases {
            let mut p = SseParser::new();
            let mut out = String::new();
            let _ = p.feed(&c, &mut |d| {
                out.push_str(d);
                true
            });
            let _ = p.finish(&mut |d| {
                out.push_str(d);
                true
            });
        }
    }

    // ---------- v0.99.0：SSE 行缓冲与响应体上限 ----------

    #[test]
    fn sse_unterminated_line_over_limit_fails() {
        // 单块超限：一行数据迟迟不换行还超过 256 KiB → 明确报错
        let mut p = SseParser::new();
        let chunk = vec![b'x'; MAX_SSE_LINE_BYTES + 1];
        let err = p.feed(&chunk, &mut |_| true).unwrap_err().to_string();
        assert!(err.contains("256"), "{err}");
        // 多块累计超限同样被拒
        let mut p = SseParser::new();
        let half = vec![b'y'; MAX_SSE_LINE_BYTES / 2 + 1];
        assert!(p.feed(&half, &mut |_| true).is_ok());
        let err = p.feed(&half, &mut |_| true).unwrap_err().to_string();
        assert!(err.contains("256"), "{err}");

        // Cross the limit by one byte using each short scan and the first full word.
        for width in 1..=8 {
            let mut p = SseParser::new();
            let (prefix, tail) = chunk.split_at(chunk.len() - width);
            p.feed(prefix, &mut |_| true).unwrap();
            let err = p.feed(tail, &mut |_| true).unwrap_err().to_string();
            assert!(err.contains("256"), "width {width}: {err}");
        }
    }

    #[test]
    fn sse_line_at_limit_still_buffered() {
        // 恰好贴线仍放行；等到换行就正常解析
        let mut p = SseParser::new();
        let chunk = vec![b'x'; MAX_SSE_LINE_BYTES];
        assert_eq!(p.feed(&chunk, &mut |_| true).unwrap(), Flow::Next);
        // 换行后这行被解析掉，缓冲归零，后续照常工作
        assert_eq!(p.feed(b"\n", &mut |_| true).unwrap(), Flow::Next);
    }

    #[test]
    fn sse_terminated_line_any_length_parses() {
        // 闸门只针对「不换行的残余缓冲」：带换行的行照常解析
        let mut p = SseParser::new();
        let line = format!("data: {}\n", delta("完"));
        let mut out = String::new();
        assert_eq!(
            p.feed(line.as_bytes(), &mut |d| {
                out.push_str(d);
                true
            })
            .unwrap(),
            Flow::Next
        );
        assert_eq!(out, "完");
    }

    #[test]
    fn sse_error_weird_shapes_bail_or_pass() {
        // error: 数字 → 报错（带脱敏后的文本）
        let err = run(&[b"data: {\"error\": 123}\n"]).unwrap_err();
        assert!(err.contains("123"), "{err}");
        // error: null → 不算错
        assert!(run(&[b"data: {\"error\": null}\n"]).is_ok());
        // error: 数组/布尔 → 走 to_string 兜底也不 panic
        let _ = run(&[b"data: {\"error\": [1,2,3]}\n"]);
        let _ = run(&[b"data: {\"error\": true}\n"]);
    }

    #[test]
    fn non_sse_json_fallback() {
        let v = json!({"choices": [{"message": {"content": "整段回复"}}]});
        assert_eq!(full_text(&v), Some("整段回复"));
        assert!(check_error(&v).is_ok());

        let err = json!({"error": {"message": "key 无效"}});
        assert!(check_error(&err)
            .unwrap_err()
            .to_string()
            .contains("key 无效"));
        assert_eq!(full_text(&err), None);
    }
}
