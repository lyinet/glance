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
/// target_lang 是已解析的目标语言代码（zh-CN/zh-TW/en/ja/ko），不含 "auto"。
pub async fn stream(
    client: &reqwest::Client,
    cfg: &Config,
    text: &str,
    mode: Mode,
    target_lang: &str,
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
            { "role": "system", "content": system_prompt(cfg, &mode, target_lang) },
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
        check_error(&v)?;
        if let Some(s) = full_text(&v) {
            on_delta(s);
        }
        return Ok(());
    }

    let mut parser = SseParser::new();
    let mut s = resp.bytes_stream();
    while let Some(chunk) = s.next().await {
        if parser.feed(&chunk?, &mut on_delta)? == Flow::Stop {
            return Ok(());
        }
    }
    // 流结束了但缓冲区还有没换行的残余：把最后一条事件也解析掉
    parser.finish(&mut on_delta)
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
            anyhow::bail!("接口错误: {msg}");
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

/// SSE 解析状态机：跨块累积字节，按行切出 data: 事件提取增量文本。
/// 只在换行处切分，所以多字节 UTF-8 字符被网络拆半也不会碎。
struct SseParser {
    buf: Vec<u8>,
}

impl SseParser {
    fn new() -> Self {
        Self { buf: Vec::new() }
    }

    /// 喂入一个数据块，解析其中所有完整的行
    fn feed(
        &mut self,
        chunk: &[u8],
        on_delta: &mut impl FnMut(&str) -> bool,
    ) -> anyhow::Result<Flow> {
        self.buf.extend_from_slice(chunk);
        while let Some(pos) = self.buf.iter().position(|&b| b == b'\n') {
            let line: Vec<u8> = self.buf.drain(..=pos).collect();
            if self.line(&line, on_delta)? == Flow::Stop {
                return Ok(Flow::Stop);
            }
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
        let line = String::from_utf8_lossy(raw);
        let line = line.trim();
        let Some(data) = line.strip_prefix("data:") else {
            return Ok(Flow::Next);
        };
        let data = data.trim();
        if data == "[DONE]" {
            return Ok(Flow::Stop);
        }
        let Ok(v) = serde_json::from_str::<serde_json::Value>(data) else {
            return Ok(Flow::Next);
        };
        check_error(&v)?;
        if let Some(delta) = v["choices"][0]["delta"]["content"].as_str() {
            if !delta.is_empty() && !on_delta(delta) {
                return Ok(Flow::Stop);
            }
        }
        Ok(Flow::Next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 喂入若干数据块再冲刷，返回收集到的增量文本（或错误）
    fn run(chunks: &[&[u8]]) -> Result<String, String> {
        let mut out = String::new();
        let mut p = SseParser::new();
        let res = (|| {
            for c in chunks {
                if p.feed(c, &mut |d| {
                    out.push_str(d);
                    true
                })? == Flow::Stop
                {
                    return Ok(());
                }
            }
            p.finish(&mut |d| {
                out.push_str(d);
                true
            })
        })();
        res.map(|()| out).map_err(|e| e.to_string())
    }

    fn delta(text: &str) -> String {
        json!({"choices": [{"delta": {"content": text}}]}).to_string()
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
