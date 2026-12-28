//! v0.9.0：真实 localhost TCP 上的端到端集成测试 + 压力/边界套件。
//! Mock OpenAI 兼容服务器只用 `tokio::net::TcpListener` 手写 HTTP/1.1——
//! 零额外测试框架。覆盖：SSE 分片流式（跨 TCP 帧的多字节字符）、EOF 尾冲刷、
//! 非流式 JSON 兜底、429/503 自动重试、401 鉴权失败（不重试且不泄 Key）、
//! 中途取消立即退出、跨 origin 重定向拦截（Authorization 绝不抵达跳转目标）、
//! `probe_connection` 端到端测连。

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::cache::Cache;
use crate::config::Config;
use crate::history::{History, Record};
use crate::lexicon::{self, Lexicon, ReviewGrade};
use crate::{storage, textproc, translate};

// ---------------- 零依赖 mock OpenAI HTTP/1.1 服务器 ----------------

/// 一次被 mock 服务器记下的 HTTP 请求
#[derive(Debug, Clone)]
struct RecordedRequest {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl RecordedRequest {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }
}

/// 一个连接要演的戏：先回状态行 + 头，再逐 TCP 帧写体（帧边界可故意劈开多字节字符），
/// 最后按 tail_hold 挂起或直接关闭
struct Scene {
    status: u16,
    headers: Vec<(&'static str, String)>,
    frames: Vec<Vec<u8>>,
    /// 每帧之间的停顿（模拟慢推流 / 网络分片）
    frame_gap: Duration,
    /// 写完所有帧后保持连接打开的时长（测中途取消用）
    tail_hold: Duration,
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        302 => "Found",
        401 => "Unauthorized",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        503 => "Service Unavailable",
        _ => "Status",
    }
}

/// 200 SSE 响应：Connection: close，body 按帧写、EOF 收尾——贴近真实推流
fn sse_scene(frames: Vec<Vec<u8>>) -> Scene {
    Scene {
        status: 200,
        headers: vec![
            ("Content-Type", "text/event-stream; charset=utf-8".into()),
            ("Connection", "close".into()),
        ],
        frames,
        frame_gap: Duration::ZERO,
        tail_hold: Duration::ZERO,
    }
}

/// 一次性 JSON 响应（非流式兜底 / 错误页）
fn json_scene(status: u16, body: String) -> Scene {
    Scene {
        status,
        headers: vec![
            ("Content-Type", "application/json".into()),
            ("Content-Length", body.len().to_string()),
            ("Connection", "close".into()),
        ],
        frames: vec![body.into_bytes()],
        frame_gap: Duration::ZERO,
        tail_hold: Duration::ZERO,
    }
}

/// 302 跳转到另一个 origin（不同端口 = 不同 origin）
fn redirect_scene(location: String) -> Scene {
    Scene {
        status: 302,
        headers: vec![
            ("Location", location),
            ("Content-Length", "0".into()),
            ("Connection", "close".into()),
        ],
        frames: vec![],
        frame_gap: Duration::ZERO,
        tail_hold: Duration::ZERO,
    }
}

struct MockServer {
    addr: SocketAddr,
    requests: Arc<Mutex<Vec<RecordedRequest>>>,
    task: tokio::task::JoinHandle<()>,
}

impl MockServer {
    /// scenes 按连接到达顺序消费；越界用最后一个（重试会开新连接，每响应都带
    /// Connection: close，保证「第 i 次请求 ↔ scenes[i]」一一对应）
    async fn start(scenes: Vec<Scene>) -> Self {
        assert!(!scenes.is_empty());
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("mock bind");
        let addr = listener.local_addr().unwrap();
        let requests: Arc<Mutex<Vec<RecordedRequest>>> = Arc::new(Mutex::new(Vec::new()));
        let reqs = requests.clone();
        let task = tokio::spawn(async move {
            let mut n = 0usize;
            while let Ok((sock, _)) = listener.accept().await {
                let scene = scenes.get(n).unwrap_or_else(|| scenes.last().unwrap());
                n += 1;
                // 顺序伺候：同一时刻只服务一个连接，帧次序稳定可断言
                serve(sock, scene, &reqs).await;
            }
        });
        Self { addr, requests, task }
    }

    fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}/v1", self.addr.port())
    }

    fn recorded(&self) -> Vec<RecordedRequest> {
        self.requests.lock().clone()
    }
}

impl Drop for MockServer {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn serve(mut sock: TcpStream, scene: &Scene, reqs: &Arc<Mutex<Vec<RecordedRequest>>>) {
    let Some(req) = read_request(&mut sock).await else {
        return;
    };
    reqs.lock().push(req);
    let mut head = format!("HTTP/1.1 {} {}\r\n", scene.status, reason(scene.status));
    for (k, v) in &scene.headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    if sock.write_all(head.as_bytes()).await.is_err() {
        return;
    }
    for f in &scene.frames {
        if !scene.frame_gap.is_zero() {
            tokio::time::sleep(scene.frame_gap).await;
        }
        if sock.write_all(f).await.is_err() {
            return; // 客户端已断开
        }
    }
    if !scene.tail_hold.is_zero() {
        tokio::time::sleep(scene.tail_hold).await;
    }
}

fn find_subslice(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

/// 读一个完整 HTTP/1.1 请求：头读到 \r\n\r\n，再按 Content-Length 读 body
async fn read_request(sock: &mut TcpStream) -> Option<RecordedRequest> {
    let mut buf = Vec::new();
    let mut tmp = [0u8; 8192];
    let head_end = loop {
        if let Some(p) = find_subslice(&buf, b"\r\n\r\n") {
            break p;
        }
        match sock.read(&mut tmp).await {
            Ok(0) | Err(_) => return None,
            Ok(n) => {
                buf.extend_from_slice(&tmp[..n]);
                if buf.len() > 4 * 1024 * 1024 {
                    return None;
                }
            }
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();
    let headers: Vec<(String, String)> = lines
        .filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_string(), v.trim().to_string())))
        .collect();
    let content_length = headers
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, v)| v.parse::<usize>().ok())
        .unwrap_or(0);
    let mut body = buf.split_off(head_end + 4);
    while body.len() < content_length {
        match sock.read(&mut tmp).await {
            Ok(0) | Err(_) => break,
            Ok(n) => body.extend_from_slice(&tmp[..n]),
        }
    }
    body.truncate(content_length);
    Some(RecordedRequest { method, path, headers, body })
}

// ---------------- E2E 公共小工具 ----------------

const TEST_KEY: &str = "sk-e2e-test-key-0123456789abcdef";

fn cfg_for(server: &MockServer) -> Config {
    Config {
        base_url: server.base_url(),
        api_key: TEST_KEY.into(),
        model: "mock-model".into(),
        ..Config::default()
    }
}

fn delta_line(text: &str) -> String {
    format!("data: {}\n\n", json!({"error": null, "choices": [{"delta": {"content": text}}]}))
}

async fn run_stream(cfg: &Config) -> (Result<translate::StreamEnd, String>, Vec<String>) {
    let mut deltas = Vec::new();
    let res = translate::stream(
        cfg,
        "hello",
        translate::Mode::Translate,
        "zh-CN",
        Duration::from_secs(10),
        || false,
        |d| {
            deltas.push(d.to_string());
            true
        },
    )
    .await;
    (res.map_err(|e| format!("{e:#}")), deltas)
}

// ---------------- 真实 TCP 端到端 ----------------

#[tokio::test]
async fn e2e_sse_chunked_streaming_utf8_split_and_auth() {
    // 「你」是 E4 BD A0 三字节：故意把 payload 切在字符中间的两个 TCP 帧里
    let payload = format!(
        "{}{}data: [DONE]\ndata: {{\"ignored\": true}}\n",
        delta_line("你好"),
        delta_line("，世界")
    );
    let bytes = payload.into_bytes();
    let cut = bytes.iter().position(|b| *b == 0xBD).unwrap();
    let frames = vec![bytes[..cut].to_vec(), bytes[cut..].to_vec()];
    let server = MockServer::start(vec![Scene {
        frame_gap: Duration::from_millis(10),
        ..sse_scene(frames)
    }])
    .await;

    let (res, deltas) = run_stream(&cfg_for(&server)).await;
    assert_eq!(res.unwrap(), translate::StreamEnd::Complete);
    // 逐块 + 拼装结果双重校验：[DONE] 之后的垃圾帧绝不该混入
    assert_eq!(deltas, vec!["你好".to_string(), "，世界".to_string()]);
    assert_eq!(deltas.join(""), "你好，世界");

    let reqs = server.recorded();
    assert_eq!(reqs.len(), 1, "成功路径应恰好一次请求");
    let req = &reqs[0];
    assert_eq!(req.method, "POST");
    assert_eq!(req.path, "/v1/chat/completions");
    assert_eq!(req.header("authorization"), Some(format!("Bearer {TEST_KEY}").as_str()));
    assert!(req.header("content-type").unwrap().contains("application/json"));
    // 服务端视角验证真实请求载荷：stream=true + 正确的模型名
    let body: serde_json::Value = serde_json::from_slice(&req.body).unwrap();
    assert_eq!(body["stream"], json!(true));
    assert_eq!(body["model"], "mock-model");
    assert_eq!(body["messages"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn e2e_eof_tail_flush_without_done_or_trailing_newline() {
    // 服务端直接断连：没有 [DONE]，最后一条 data 行连换行都没有——EOF 也要收齐
    let payload = format!(
        "{}data: {}",
        delta_line("前半"),
        json!({"choices": [{"delta": {"content": "尾声"}}]})
    );
    let server = MockServer::start(vec![sse_scene(vec![payload.into_bytes()])]).await;
    let (res, deltas) = run_stream(&cfg_for(&server)).await;
    assert_eq!(res.unwrap(), translate::StreamEnd::Unconfirmed);
    assert_eq!(deltas, vec!["前半".to_string(), "尾声".to_string()]);
}

#[tokio::test]
async fn e2e_non_streaming_json_fallback() {
    // 中转站忽略 stream 参数直接回整段 JSON：应走干净提取路径
    let body = json!({
        "choices": [{"message": {"role": "assistant", "content": "整段译文"}}],
        "usage": {"total_tokens": 9}
    })
    .to_string();
    let server = MockServer::start(vec![json_scene(200, body)]).await;
    let (res, deltas) = run_stream(&cfg_for(&server)).await;
    assert_eq!(res.unwrap(), translate::StreamEnd::Complete);
    assert_eq!(deltas, vec!["整段译文".to_string()]);
}

#[tokio::test]
async fn e2e_transient_429_retry_recovers_without_duplicates() {
    let mut rate_limited = json_scene(
        429,
        json!({"error": {"message": "slow down", "type": "rate_limit"}}).to_string(),
    );
    rate_limited.headers.push(("Retry-After", "0".into()));
    let ok = sse_scene(vec![format!("{}data: [DONE]\n", delta_line("重试成功")).into_bytes()]);
    let server = MockServer::start(vec![rate_limited, ok]).await;

    let (res, deltas) = run_stream(&cfg_for(&server)).await;
    res.unwrap();
    // 自动重试后拿到的内容：既不丢也不重复
    assert_eq!(deltas, vec!["重试成功".to_string()]);
    let reqs = server.recorded();
    assert_eq!(reqs.len(), 2, "429 → 200 应恰好两次请求");
    assert!(reqs.iter().all(|r| r.header("authorization") == Some(format!("Bearer {TEST_KEY}").as_str())));
}

#[tokio::test]
async fn e2e_503_then_200_also_recovers() {
    let ok = sse_scene(vec![format!("{}data: [DONE]\n", delta_line("恢复")).into_bytes()]);
    let server = MockServer::start(vec![json_scene(503, "{}".into()), ok]).await;
    let (res, deltas) = run_stream(&cfg_for(&server)).await;
    res.unwrap();
    assert_eq!(deltas, vec!["恢复".to_string()]);
    assert_eq!(server.recorded().len(), 2);
}

#[tokio::test]
async fn e2e_401_no_retry_and_key_never_leaks() {
    // 服务端在错误体里回显了 Key：错误提示必须经过脱敏管道
    let body = format!("{{\"error\":{{\"message\":\"invalid api key {TEST_KEY} provided\"}}}}");
    let server = MockServer::start(vec![json_scene(401, body)]).await;
    let (res, _deltas) = run_stream(&cfg_for(&server)).await;
    let msg = res.unwrap_err();
    assert!(msg.contains("API Key"), "{msg}");
    assert!(msg.contains("401"), "{msg}");
    assert!(!msg.contains(TEST_KEY), "错误提示泄露了 API Key：{msg}");
    assert!(msg.contains("[REDACTED]"), "{msg}");
    assert_eq!(server.recorded().len(), 1, "401 不可重试——应只发一次请求");
}

#[tokio::test]
async fn e2e_midstream_cancellation_aborts_promptly() {
    // 服务端推完第一块就静默挂起 60s：取消谓词翻转后客户端必须立刻退出，
    // 不等 EOF、不等 120s 静默超时（v0.9.0 前旧代码会在 s.next() 里干等）
    let scene = Scene {
        tail_hold: Duration::from_secs(60),
        ..sse_scene(vec![delta_line("第一块").into_bytes()])
    };
    let server = MockServer::start(vec![scene]).await;
    let cfg = cfg_for(&server);
    let cancelled = Arc::new(AtomicBool::new(false));
    let watcher = cancelled.clone();
    let flip = cancelled.clone();
    let deltas = Arc::new(Mutex::new(Vec::<String>::new()));
    let deltas_in_cb = deltas.clone();
    let started = Instant::now();
    let res = translate::stream(
        &cfg,
        "hello",
        translate::Mode::Translate,
        "zh-CN",
        Duration::from_secs(10),
        move || watcher.load(Ordering::SeqCst),
        move |d| {
            deltas_in_cb.lock().push(d.to_string());
            // 收到第一块后立即取消——on_delta 仍返回 true（不借道中止），
            // 专门检验 canceled 谓词在流静默期间也能把请求掐掉
            flip.store(true, Ordering::SeqCst);
            true
        },
    )
    .await;
    let elapsed = started.elapsed();
    let msg = res.unwrap_err().to_string();
    assert!(msg.contains("已取消"), "{msg}");
    assert!(elapsed < Duration::from_secs(10), "取消后未及时退出：{elapsed:?}");
    assert_eq!(*deltas.lock(), vec!["第一块".to_string()]);
}

#[tokio::test]
async fn e2e_response_size_caps_fail_cleanly() {
    // 流式：合法断行的小事件累计超过 2 MiB → 总量闸门拦截（单行闸门不抢戏）
    let mut big = Vec::new();
    while big.len() <= 2 * 1024 * 1024 {
        big.extend_from_slice(format!("data: {{}}\n{}\n", "x".repeat(1024)).as_bytes());
    }
    let server = MockServer::start(vec![sse_scene(vec![big])]).await;
    let (res, _deltas) = run_stream(&cfg_for(&server)).await;
    let msg = res.unwrap_err();
    assert!(msg.contains("2 MiB") && msg.contains("上限"), "{msg}");

    // 非流式 JSON：3MiB 响应体同样被总量闸门截停
    let body = json!({"choices": [{"message": {"content": "x".repeat(3 * 1024 * 1024)}}]}).to_string();
    let server = MockServer::start(vec![json_scene(200, body)]).await;
    let (res, _deltas) = run_stream(&cfg_for(&server)).await;
    let msg = res.unwrap_err();
    assert!(msg.contains("上限"), "{msg}");
}

#[tokio::test]
async fn e2e_sse_line_over_limit_fails_cleanly() {
    // 300KiB 不换行数据流过来：单行闸门报错，请求干净结束
    let big = vec![b'y'; 300 * 1024];
    let server = MockServer::start(vec![sse_scene(vec![big])]).await;
    let (res, _deltas) = run_stream(&cfg_for(&server)).await;
    let msg = res.unwrap_err();
    assert!(msg.contains("单行") && msg.contains("256"), "{msg}");
}

#[tokio::test]
async fn e2e_cross_origin_redirect_blocked_before_key_leaks() {
    // B 站假装「跳转目标」：不同端口 = 不同 origin，必须被 safe_redirect_policy 拦下
    let server_b = MockServer::start(vec![json_scene(200, "{\"ok\":true}".into())]).await;
    let server_a = MockServer::start(vec![redirect_scene(format!("{}/steal", server_b.base_url()))]).await;

    let (res, _deltas) = run_stream(&cfg_for(&server_a)).await;
    let msg = res.unwrap_err();
    assert!(
        msg.contains("重定向") || msg.to_lowercase().contains("redirect"),
        "应报重定向拦截：{msg}"
    );
    // A 确实收到了带鉴权头的请求（最多 3 次：原始 + 2 次重试）
    let a_reqs = server_a.recorded();
    assert!(!a_reqs.is_empty());
    assert!(a_reqs.iter().all(|r| r.header("authorization").is_some()));
    // B 一个请求都没收到：Authorization 永远没有跨 origin 送出去
    assert!(server_b.recorded().is_empty(), "重定向目标不该收到任何请求");
}

#[tokio::test]
async fn e2e_probe_connection_success_and_failures() {
    // 200 SSE：测连成功，带耗时与首个增量
    let ok = MockServer::start(vec![sse_scene(
        vec![format!("{}data: [DONE]\n", delta_line("连上了")).into_bytes()],
    )])
    .await;
    let msg = crate::probe_connection(&cfg_for(&ok)).await.unwrap();
    assert!(msg.starts_with("Connected · "), "{msg}");
    assert!(msg.contains("连上了"), "{msg}");

    // 401：给出可行动的 Key 提示，且绝不泄露密钥
    let bad = MockServer::start(vec![json_scene(
        401,
        format!("{{\"error\":{{\"message\":\"bad key {TEST_KEY}\"}}}}"),
    )])
    .await;
    let err = crate::probe_connection(&cfg_for(&bad)).await.unwrap_err();
    assert!(err.contains("API Key"), "{err}");
    assert!(!err.contains(TEST_KEY), "测连错误泄露了 API Key：{err}");

    // 500：自动重试两次后仍失败 → 可行动的服务端错误提示
    let down = MockServer::start(vec![json_scene(
        500,
        "{\"error\":{\"message\":\"upstream exploded\"}}".into(),
    )])
    .await;
    let err = crate::probe_connection(&cfg_for(&down)).await.unwrap_err();
    assert!(err.contains("服务端错误"), "{err}");
    assert!(err.contains("upstream exploded"), "{err}");
    assert_eq!(down.recorded().len(), 3, "500 应重试两次共 3 次请求");
}

// ---------------- 全管线生命周期：Lexicon + Echo + History + Cache + 备份恢复 ----------------

fn fresh_dir(name: &str) -> PathBuf {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "glance-e2e-{}-{}-{name}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn pipeline_lexicon_echo_history_cache_backup_round_trip() {
    let dir = fresh_dir("lifecycle");
    let mut lex = Lexicon::for_test(&dir);
    let mut hist = History::for_test(&dir, 500);
    let mut cache = Cache::new(64);
    let now = lexicon::now();

    // —— 种子词条：词典收词 + 多词短语 + 手动收词 ——
    lex.add(
        "resilient",
        "resilient /rɪˈzɪliənt/\nadj. 有韧性的",
        Some("The system must be resilient."),
        "Safari",
    )
    .unwrap();
    lex.add(
        "take off",
        "take off\nphr. 起飞；走红",
        Some("Watch it take off tonight."),
        "YouTube",
    )
    .unwrap();
    lex.add_manual("serendipity", "意外之喜", "Pure serendipity!", "Books").unwrap();
    assert_eq!(lex.test_entry("resilient").unwrap().encounters, 1);

    // 缓存命中 + 历史流水
    let tag = translate::Mode::Translate.cache_tag(&Config::default(), "zh-CN", "hello");
    cache.put(tag, "hello".into(), "你好".into());
    assert_eq!(cache.get(tag, "hello").as_deref(), Some("你好"));
    for i in 0..3u64 {
        hist.push(Record {
            source: format!("src-{i}"),
            result: format!("译-{i}"),
            mode: "translate".into(),
            app: "Safari".into(),
            ts: now + i,
            ..Default::default()
        });
    }
    assert_eq!(hist.list().len(), 3);

    // —— 混合文字扫描：中英日 + emoji + 阿拉伯语 + 零宽连接符 ——
    let text = "Resilient systems 韧性架构 🚀🦀 日本語の段落 take off tonight مرحبا \u{200D} tail";
    let hits = lex.scan(text, "WeChat");
    let mut words: Vec<&str> = hits.iter().map(|h| h.word.as_str()).collect();
    words.sort_unstable();
    assert_eq!(words, vec!["resilient", "take off"]);
    for w in ["resilient", "take off"] {
        let e = lex.test_entry(w).unwrap();
        assert_eq!(e.encounters, 2);
        assert!(e.sightings.iter().any(|s| s.app == "WeChat"), "{w} 应记下 WeChat 遇见");
    }

    // —— 快到期的词被真实遇见 → 自动回响复习 ——
    lex.test_reschedule("resilient", now - 3 * 86_400, now - 60);
    let hits = lex.scan("resilient design again", "Safari");
    assert_eq!(hits.len(), 1);
    assert!(hits[0].echoed, "临近到期的遇见应记为一次自然复习");
    let e = lex.test_entry("resilient").unwrap();
    assert_eq!(e.echoes, 1);
    assert!(e.stage > 0);

    // —— 四档回响评分全过一遍 ——
    assert!(lex.review_grade("resilient", ReviewGrade::Good).is_some());
    assert!(lex.review_grade("take off", ReviewGrade::Again).is_some());
    assert!(lex.review_grade("serendipity", ReviewGrade::Hard).is_some());
    assert!(lex.review_grade("serendipity", ReviewGrade::Easy).is_some());
    let stats = lex.echo_stats();
    assert_eq!(stats.today_reviewed, 4);
    assert_eq!(stats.total_active, 3);
    assert_eq!(lex.test_entry("serendipity").unwrap().reviews, 2);
    assert_eq!(lex.test_entry("take off").unwrap().lapses, 1);

    // —— 遇见周报 ——
    let report = lex.weekly_stats();
    assert_eq!(report.week_words, 3);
    assert_eq!(report.fresh, 3);
    assert_eq!(report.encounters, 9); // resilient 1+3, take off 1+2, serendipity 1+1
    assert_eq!(report.reunions, 6);
    assert_eq!(report.reviews_week, 4);
    assert_eq!(report.top_words[0].word, "resilient");
    assert_eq!(report.top_words[0].encounters, 4);
    assert_eq!(report.top_apps[0].app, "Safari");
    assert_eq!(report.top_apps[0].count, 2);

    // —— CSV / TSV 导出 ——
    let csv_path = dir.join("lexicon.csv");
    lex.export_csv(&csv_path).unwrap();
    let csv_text = std::fs::read_to_string(&csv_path).unwrap();
    assert!(csv_text.starts_with('\u{feff}'), "CSV 需要 BOM 才能被 Excel 正确识别");
    for w in ["resilient", "take off", "serendipity"] {
        assert!(csv_text.contains(w), "CSV 少了 {w}");
    }
    let tsv_path = dir.join("lexicon.tsv");
    lex.export_tsv(&tsv_path).unwrap();
    let tsv_text = std::fs::read_to_string(&tsv_path).unwrap();
    assert_eq!(tsv_text.lines().count(), 3);
    for line in tsv_text.lines() {
        assert_eq!(line.split('\t').count(), 2, "TSV 行必须恰好两个单元格：{line}");
    }

    // —— BackupBundle → JSON → parse → 全新状态恢复 → 字段级 100% 保真 ——
    let bundle = lexicon::BackupBundle {
        app: "Glance".into(),
        version: env!("CARGO_PKG_VERSION").into(),
        exported_at: now,
        schema_version: storage::CURRENT_SCHEMA_VERSION,
        lexicon: lex.list(),
        history: hist.list(),
        settings_safe: json!({"model": "mock-model"}),
    };
    let json_text = serde_json::to_string_pretty(&bundle).unwrap();
    let parsed = lexicon::parse_backup(&json_text).unwrap();
    assert_eq!(parsed.lexicon.len(), 3);
    assert_eq!(parsed.history.len(), 3);
    assert_eq!(parsed.schema_version, storage::CURRENT_SCHEMA_VERSION);

    let dir2 = fresh_dir("restore");
    let mut lex2 = Lexicon::for_test(&dir2);
    assert_eq!(lex2.import_entries(parsed.lexicon, false), (3, 0));
    let mut hist2 = History::for_test(&dir2, 500);
    assert_eq!(hist2.import_records(parsed.history, false), 3);

    // 词条逐字段比对（list 顺序无关：按 word 排齐）
    let mut a = lex.list();
    let mut b = lex2.list();
    a.sort_by(|x, y| x.word.cmp(&y.word));
    b.sort_by(|x, y| x.word.cmp(&y.word));
    assert_eq!(
        serde_json::to_value(&a).unwrap(),
        serde_json::to_value(&b).unwrap(),
        "备份恢复后的词条必须 100% 保真"
    );
    // 历史逐字段比对（按 id 排齐）
    let mut ha = hist.list();
    let mut hb = hist2.list();
    ha.sort_by_key(|x| x.id);
    hb.sort_by_key(|x| x.id);
    assert_eq!(
        serde_json::to_value(&ha).unwrap(),
        serde_json::to_value(&hb).unwrap(),
        "备份恢复后的历史必须 100% 保真"
    );
    // 恢复的遇见本继续可用：短语索引重建后扫描照常命中
    assert_eq!(lex2.scan("resilient and take off", "X").len(), 2);

    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&dir2);
}

// ---------------- 边界与压力 ----------------

#[test]
fn textproc_boundary_inputs_never_panic_and_stay_fast() {
    // 空 / 纯空白 / 全角空白
    for s in ["", "   ", "\n\t\r  ", "　　"] {
        assert_eq!(textproc::join_lines(s, s), s.trim().to_string());
        assert!(!textproc::looks_like_term(s));
        let _ = textproc::same_line(s, s);
        let _ = textproc::detect_dominant_script(s);
    }
    assert_eq!(textproc::merge(&[]), "");

    // 100KB 密集段落
    let big = "The quick brown fox jumps over the lazy dog. ".repeat(2_200);
    assert!(big.len() > 90_000);
    let t = Instant::now();
    let joined = textproc::join_lines(&big, &big);
    assert!(joined.len() >= big.len());
    assert_eq!(textproc::detect_dominant_script(&big), textproc::ScriptKind::Latin);
    assert!(!textproc::looks_like_term(&big));
    assert!(textproc::same_line(&big, &big)); // 相同串 O(1) 早退
    let a100k = "a".repeat(100_000);
    let b100k = format!("{}b", "a".repeat(99_999));
    assert!(textproc::same_line(&a100k, &b100k)); // 300 字截断内只差一个字符
    assert!(t.elapsed() < Duration::from_secs(2), "100KB 输入过慢：{:?}", t.elapsed());

    // CJK + emoji + RTL + 零宽连接符 + 组合符 + bidi 控制符 + 数学字母
    let exotic = "你好世界 مرحبا بالعالم こんにちは 👨‍👩‍👧‍👦🏳️‍🌈 \u{200D}\u{FE0F}\u{0301} नेपाली \u{202E}reverse\u{202C} 𝓱𝓮𝓵𝓵𝓸";
    let t = Instant::now();
    let _ = textproc::detect_dominant_script(exotic);
    let _ = textproc::join_lines(exotic, exotic);
    let _ = textproc::same_line(exotic, exotic);
    assert!(!textproc::looks_like_term(exotic));
    assert!(t.elapsed() < Duration::from_secs(2));

    // 病态重复标点 / 超长无空白 / 纯撇号
    let patho = "!!!...???，。！？～～".repeat(6_000);
    let _ = textproc::detect_dominant_script(&patho);
    let _ = textproc::join_lines(&patho, &patho);
    assert!(!textproc::looks_like_term(&patho));
    assert!(!textproc::looks_like_term(&"'".repeat(10_000)));
    let nospace = "x".repeat(100_000);
    assert!(!textproc::looks_like_term(&nospace)); // 超 40 字符上限

    // merge 大量碎片行与病态坐标：不 panic、产出非空
    let lines: Vec<textproc::Line> = (0..5_000)
        .map(|i| textproc::Line {
            text: format!("line {i} tail"),
            x: 0.05,
            y: 1.0 - i as f64 * 0.01,
            w: 0.8,
            h: 0.02,
        })
        .collect();
    let t = Instant::now();
    let merged = textproc::merge(&lines);
    assert!(!merged.is_empty());
    assert!(t.elapsed() < Duration::from_secs(3), "merge 5000 行过慢：{:?}", t.elapsed());
    let nan_lines = vec![
        textproc::Line { text: "x".into(), x: f64::NAN, y: f64::NAN, w: f64::NAN, h: f64::NAN },
        textproc::Line { text: "y".into(), x: f64::INFINITY, y: f64::NEG_INFINITY, w: -1.0, h: 0.0 },
    ];
    let _ = textproc::merge(&nan_lines);
}

#[test]
fn shared_state_concurrent_stress_no_deadlock_and_consistent() {
    let dir = fresh_dir("stress");
    // 与 AppState 相同形态：parking_lot::Mutex 包着的共享状态
    let lex = Arc::new(Mutex::new(Lexicon::for_test(&dir)));
    let cache = Arc::new(Mutex::new(Cache::new(256)));
    let hist = Arc::new(Mutex::new(History::for_test(&dir, 500)));
    {
        let mut l = lex.lock();
        l.add("resilient", "resilient\nadj. 有韧性的", None, "T").unwrap();
        l.add("take off", "take off\nphr. 起飞", None, "T").unwrap();
    }

    const THREADS: usize = 8;
    const ITERS: usize = 120;
    let mut joins = Vec::new();
    for t in 0..THREADS {
        let lex = Arc::clone(&lex);
        let cache = Arc::clone(&cache);
        let hist = Arc::clone(&hist);
        joins.push(std::thread::spawn(move || {
            for i in 0..ITERS {
                match (t + i) % 4 {
                    0 => {
                        let hits = lex.lock().scan("resilient take off everywhere", "StressApp");
                        assert_eq!(hits.len(), 2, "scan 应稳定命中两个词");
                    }
                    1 => cache.lock().put(t as u64, format!("k{t}-{}", i % 50), format!("v{i}")),
                    2 => hist.lock().push(Record {
                        source: format!("thread{t}-item{i}"),
                        result: "译".into(),
                        mode: "translate".into(),
                        app: "Stress".into(),
                        ts: lexicon::now(),
                        ..Default::default()
                    }),
                    _ => {
                        let _ = cache.lock().get(t as u64, &format!("k{t}-{}", i % 50));
                    }
                }
            }
        }));
    }
    for j in joins {
        j.join().expect("工作线程 panic 或死锁");
    }

    // 一致性：每个线程恰好 30 次 scan，每次都给两个词 +1 遇见
    let l = lex.lock();
    let expected = 1 + (THREADS * ITERS / 4) as u32;
    assert_eq!(l.test_entry("resilient").unwrap().encounters, expected);
    assert_eq!(l.test_entry("take off").unwrap().encounters, expected);
    drop(l);
    let c = cache.lock();
    assert!(c.len() <= 256);
    drop(c);
    let h = hist.lock();
    assert_eq!(h.list().len(), THREADS * ITERS / 4, "240 条唯一 source 的历史应全保留");
    drop(h);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn atomic_write_concurrent_writers_leave_valid_json() {
    let dir = fresh_dir("atomic");
    let target = dir.join("shared.json");
    let payloads: Vec<Arc<Vec<u8>>> = (0..8usize)
        .map(|t| {
            Arc::new(
                serde_json::to_vec(&json!({"writer": t, "pad": "x".repeat(4_096 + t * 257)}))
                    .unwrap(),
            )
        })
        .collect();
    let mut joins = Vec::new();
    for p in &payloads {
        let path = target.clone();
        let payload = Arc::clone(p);
        joins.push(std::thread::spawn(move || {
            for _ in 0..150 {
                storage::atomic_write(&path, &payload, true).unwrap();
            }
        }));
    }
    for j in joins {
        j.join().expect("写线程 panic");
    }
    let final_bytes = std::fs::read(&target).unwrap();
    // 终态必须是某一位写者的完整载荷——绝不可能是两个写者混出来的半成品
    assert!(
        payloads.iter().any(|p| **p == final_bytes),
        "并发写后文件不是任何一份完整载荷"
    );
    let v: serde_json::Value = serde_json::from_slice(&final_bytes).unwrap();
    let w = v["writer"].as_u64().unwrap() as usize;
    assert_eq!(final_bytes, *payloads[w]);
    // 没有遗留 .tmp 半成品
    let strays: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().contains(".tmp."))
        .collect();
    assert!(strays.is_empty(), "遗留临时文件：{strays:?}");
    let _ = std::fs::remove_dir_all(&dir);
}
