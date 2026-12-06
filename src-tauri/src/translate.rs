use crate::config::Config;
use futures_util::StreamExt;
use serde_json::json;

pub enum Mode {
    Translate,
    /// 词典；带上语境句时给出「此处」的意思
    Dictionary { context: Option<String> },
    /// 字幕镜：附带前几句字幕做上下文
    Subtitle { previous: Vec<String> },
    /// 讲讲：俚语、梗、文化背景、言外之意
    Explain,
}

fn system_prompt(cfg: &Config, mode: &Mode) -> String {
    let lang = &cfg.target_lang;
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
            "You are a concise English-{lang} learner's dictionary. Reply in {lang} using exactly this format:\n\
             Line 1: the headword in base form, two spaces, /IPA/\n\
             If a context sentence is provided, line 2: 【语境】 the precise meaning in THAT sentence (short).\n\
             Then one line per common part of speech: abbreviation. meaning1；meaning2\n\
             Then an empty line, then 1-2 short natural English example sentences, each followed on the next line by its {lang} translation.\n\
             Optionally one last line starting with 💡 for a memorable tip (root, collocation or common confusion), only if genuinely useful.\n\
             No markdown, no extra commentary. If the input is not an English term, just translate it."
        ),
        Mode::Subtitle { .. } => format!(
            "You translate live video subtitles into {lang}. Output ONLY the {lang} translation of the CURRENT line: \
             natural, spoken, concise, like professional fansubs. The text comes from OCR of a video frame: \
             ignore stray characters, player UI, timestamps and watermarks. Use previous lines only to resolve \
             pronouns, names and tone. If the current line contains no meaningful English, output nothing."
        ),
        Mode::Explain => format!(
            "You are a witty, friendly English tutor for {lang} speakers. The user just saw this English on their screen \
             and wants to truly get it. Explain in {lang}, concisely (under 220 {lang} characters if possible), as short lines each starting with '· ':\n\
             · 一句话说清它到底在说什么\n\
             · the tricky words, idioms, slang, memes, puns, cultural or pop-culture references (only those present)\n\
             · tone and subtext (sarcasm, politeness, humor) if any\n\
             · one phrase worth stealing for your own English, with a tiny example\n\
             No markdown headings, no bold, no preamble."
        ),
    };
    if !cfg.extra_prompt.trim().is_empty() {
        p.push_str("\nAdditional requirements: ");
        p.push_str(cfg.extra_prompt.trim());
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

/// 流式翻译。on_delta 返回 false 时中止（例如用户已发起新的请求）。
pub async fn stream(
    client: &reqwest::Client,
    cfg: &Config,
    text: &str,
    mode: Mode,
    mut on_delta: impl FnMut(&str) -> bool,
) -> anyhow::Result<()> {
    if cfg.api_key.trim().is_empty() {
        anyhow::bail!("还没有设置 API Key，点右上角 ⚙ 打开设置");
    }
    let temperature = match mode {
        Mode::Explain => cfg.temperature.max(0.5),
        _ => cfg.temperature,
    };
    let body = json!({
        "model": cfg.model,
        "stream": true,
        "temperature": temperature,
        "messages": [
            { "role": "system", "content": system_prompt(cfg, &mode) },
            { "role": "user", "content": user_content(text, &mode) }
        ]
    });
    let resp = client
        .post(cfg.endpoint())
        .bearer_auth(cfg.api_key.trim())
        .json(&body)
        .send()
        .await?;
    let status = resp.status();
    if !status.is_success() {
        let msg = resp.text().await.unwrap_or_default();
        anyhow::bail!("接口返回 {status}: {}", msg.chars().take(300).collect::<String>());
    }

    let is_sse = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.contains("event-stream"))
        .unwrap_or(true);

    // 有些中转站忽略 stream 参数，直接返回整段 JSON，这里兼容一下
    if !is_sse {
        let v: serde_json::Value = resp.json().await?;
        if let Some(s) = v["choices"][0]["message"]["content"].as_str() {
            on_delta(s);
        }
        return Ok(());
    }

    let mut buf: Vec<u8> = Vec::new();
    let mut s = resp.bytes_stream();
    while let Some(chunk) = s.next().await {
        buf.extend_from_slice(&chunk?);
        while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = buf.drain(..=pos).collect();
            let line = String::from_utf8_lossy(&line);
            let line = line.trim();
            let Some(data) = line.strip_prefix("data:") else { continue };
            let data = data.trim();
            if data == "[DONE]" {
                return Ok(());
            }
            let Ok(v) = serde_json::from_str::<serde_json::Value>(data) else { continue };
            if let Some(err) = v.get("error") {
                anyhow::bail!("接口错误: {err}");
            }
            if let Some(delta) = v["choices"][0]["delta"]["content"].as_str() {
                if !delta.is_empty() && !on_delta(delta) {
                    return Ok(());
                }
            }
        }
    }
    Ok(())
}
