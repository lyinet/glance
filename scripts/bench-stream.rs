// ./scripts/bench-translation.sh --stream [REV | --self | --reverse [REV]]
// Replay in-memory bytes through both versions of translate.rs, without Tauri or HTTP.
use std::time::{Duration, Instant};

// Only the error path needs these stand-ins. Never print provider text.
macro_rules! fail {
    ($($arg:tt)*) => { return Err(format!($($arg)*)) };
}
mod anyhow {
    pub(crate) use fail as bail;
    pub type Result<T> = std::result::Result<T, String>;
}
mod logging {
    pub fn redact_secrets(_: &str) -> &'static str {
        "[redacted]"
    }
}

struct Case {
    name: &'static str,
    bytes: Vec<u8>,
    chunk_size: usize,
    expected: String,
}

const PRELUDE: &str = concat!(
    ": heartbeat\r\n\r\n",
    "data: {\"choices\":[{\"delta\":{\"role\":\"assistant\"}}]}\r\n\r\n",
    "data: {\"choices\":[{\"delta\":{\"content\":\" \"}}]}\n\n",
);

fn fixture(name: &'static str, chunk_size: usize, prelude: &str, first: &str, tail: usize) -> Case {
    let rest = "data: {\"choices\":[{\"delta\":{\"content\":\"文\"}}]}\n\n".repeat(tail);
    let mut bytes = format!("{prelude}data: {first}\n\n{rest}data: [DONE]").into_bytes();
    if chunk_size != 1 {
        bytes.extend_from_slice(b"\n\n");
    }
    Case {
        name,
        bytes,
        chunk_size,
        expected: format!(
            "{}译{}",
            if prelude.is_empty() { "" } else { " " },
            "文".repeat(tail)
        ),
    }
}

macro_rules! parser {
    ($version:ident) => {
        mod $version {
            use super::{anyhow, Case, Duration, Instant};
            include!(concat!(stringify!($version), ".rs"));

            pub fn sample(case: &Case) -> Duration {
                let mut output = String::with_capacity(case.expected.len());
                let mut first = None;
                let start = Instant::now();
                let mut parser = SseParser::new();
                let mut emit = |text: &str| {
                    if first.is_none() && !text.trim().is_empty() {
                        first = Some(start.elapsed());
                        assert_eq!(text, "译");
                    }
                    output.push_str(text);
                    true
                };
                let mut flow = Flow::Next;
                for chunk in case.bytes.chunks(case.chunk_size) {
                    flow = parser.feed(std::hint::black_box(chunk), &mut emit).unwrap();
                    if flow == Flow::Stop {
                        break;
                    }
                }
                assert!(first.is_some(), "first text must arrive before EOF");
                if flow == Flow::Next {
                    parser
                        .finish(&mut |_| panic!("unexpected text at EOF"))
                        .unwrap();
                }
                assert_eq!(parser.end(), StreamEnd::Complete);
                assert_eq!(output, case.expected);
                first.unwrap()
            }
        }
    };
}
parser!(before);
parser!(after);

fn stats(samples: &mut [Duration]) -> String {
    samples.sort_unstable();
    let at = |p: usize| samples[(samples.len() * p).div_ceil(100) - 1].as_nanos();
    format!("{}/{}", at(50), at(95))
}

fn main() {
    const SAMPLES: usize = 501;
    let short = r#"{"choices":[{"delta":{"content":"译"}}]}"#;
    let escaped = r#"{"choices":[{"delta":{"content":"\u8bd1"}}]}"#;
    let with_metadata = |delta: &str| {
        [
            r#"{"id":"sample","object":"chat.completion.chunk","created":1700000000,"#,
            r#""model":"demo","choices":[{"index":0,"delta":"#,
            delta,
            r#","logprobs":null,"finish_reason":null}],"usage":null}"#,
        ]
        .concat()
    };
    let metadata = with_metadata(r#"{"content":"译"}"#);
    let with_role = with_metadata(r#"{"role":"assistant","content":"译"}"#);
    let combined = r#"{"choices":[{"delta":{"role":"assistant","content":"译"}}]}"#;
    let reordered = concat!(
        r#"{"model":"demo","choices":[{"index":0,"delta":{"role":"assistant","#,
        r#""content":"\u8bd1"},"finish_reason":null}],"created":1700000000,"#,
        r#""system_fingerprint":"demo","usage":null}"#,
    );
    // Valid, less common metadata must still reach the full decoder.
    let nested = concat!(
        r#"{"id":"sample,part","choices":[{"delta":{"content":"译"}}],"#,
        r#""usage":{"count":1},"extra":[true,null]}"#,
    );
    let spaced = r#"{ "choices": [ { "delta": { "content": "译" } } ] }"#;
    let colon_spaces = r#"{"choices": [{"delta": {"content": "译"}}]}"#;
    let spaced_escape = r#"{ "choices" : [ { "delta" : { "content" : "\u8bd1" } } ] }"#;
    let spaced_intro = concat!(
        "data: {\"choices\": [{\"delta\": {\"role\": \"assistant\"}}]}\r\n\r\n",
        "data: {\"choices\": [{\"delta\": {\"content\": \" \"}}]}\n\n",
    );
    let spaced_combined = r#"{"choices": [{"delta": {"role": "assistant", "content": "译"}}]}"#;
    let spaced_metadata = |delta: &str| {
        [
            r#"{"id": "sample", "object": "chat.completion.chunk", "created": 1700000000, "#,
            r#""model": "demo", "choices": [{"index": 0, "delta": "#,
            delta,
            r#", "logprobs": null, "finish_reason": null}], "usage": null}"#,
        ]
        .concat()
    };
    let spaced_meta = spaced_metadata(r#"{"content": "译"}"#);
    let spaced_both = spaced_metadata(r#"{"role": "assistant", "content": "译"}"#);
    let spaced_escaped = spaced_metadata(r#"{"content": "\u8bd1"}"#);
    let spaced_repeated = format!(
        "data: {}\r\n\r\ndata: {}\r\n\r\n",
        spaced_metadata(r#"{"role": "assistant"}"#),
        spaced_metadata(r#"{"content": " "}"#)
    );
    let padded = serde_json::json!({
        "choices": [{"delta": {"content": "译"}}], "meta": "x".repeat(4096)
    })
    .to_string();
    // Exercise metadata on every frame, including the role and space before text.
    let repeated = format!(
        "data: {}\r\n\r\ndata: {}\r\n\r\n",
        with_metadata(r#"{"role":"assistant"}"#),
        with_metadata(r#"{"content":" "}"#)
    );
    println!(
        "{} | sse_first_nonblank_ns | n={SAMPLES} | p50/p95",
        std::env::args().nth(1).unwrap()
    );
    for case in [
        fixture("short", 512, PRELUDE, short, 1),
        fixture("metadata", 512, PRELUDE, &metadata, 1),
        fixture("escaped", 512, PRELUDE, escaped, 1),
        fixture("byte split", 1, PRELUDE, short, 1),
        fixture("4 KiB / 16 B", 16, PRELUDE, &padded, 1),
        fixture("burst", 65536, PRELUDE, short, 512),
        fixture("direct", 512, "", short, 1),
        fixture("all metadata", 1024, &repeated, &metadata, 1),
        fixture("4 KiB whole", 8192, PRELUDE, &padded, 1),
        fixture("direct meta", 512, "", &metadata, 1),
        fixture("split meta", 32, "", &with_role, 1),
        fixture("role + text", 512, "", combined, 1),
        fixture("spaced JSON", 512, "", spaced, 1),
        fixture("colon spaces", 512, "", colon_spaces, 1),
        fixture("spaced escape", 512, "", spaced_escape, 1),
        fixture("spaced / 16 B", 16, "", spaced, 1),
        fixture("spaced intro", 512, spaced_intro, colon_spaces, 1),
        fixture("spaced both", 512, "", spaced_combined, 1),
        fixture("spaced meta", 512, "", &spaced_meta, 1),
        fixture("meta escape", 512, "", &spaced_escaped, 1),
        fixture("meta / 32 B", 32, "", &spaced_both, 1),
        fixture("spaced all", 1024, &spaced_repeated, &spaced_meta, 1),
        fixture("reordered meta", 512, "", reordered, 1),
        fixture("nested meta", 512, "", nested, 1),
        fixture("4 KiB / 2 B", 2, PRELUDE, &padded, 1),
        fixture("4 KiB / 3 B", 3, PRELUDE, &padded, 1),
        fixture("4 KiB / 4 B", 4, PRELUDE, &padded, 1),
        fixture("4 KiB / 5 B", 5, PRELUDE, &padded, 1),
        fixture("4 KiB / 6 B", 6, PRELUDE, &padded, 1),
        fixture("4 KiB / 7 B", 7, PRELUDE, &padded, 1),
        fixture("short / 4 B", 4, PRELUDE, short, 1),
        fixture("4 KiB / 8 B", 8, PRELUDE, &padded, 1),
        fixture("4 KiB / 13 B", 13, PRELUDE, &padded, 1),
        fixture("4 KiB / 32 B", 32, PRELUDE, &padded, 1),
        fixture("4 KiB / 64 B", 64, PRELUDE, &padded, 1),
    ] {
        let mut old = Vec::with_capacity(SAMPLES);
        let mut new = Vec::with_capacity(SAMPLES);
        for i in 0..SAMPLES + 32 {
            let (a, b);
            if i % 2 == 0 {
                a = before::sample(&case);
                b = after::sample(&case);
            } else {
                b = after::sample(&case);
                a = before::sample(&case);
            }
            if i >= 32 {
                old.push(a);
                new.push(b);
            }
        }
        println!(
            "{:14} {:>15} -> {}",
            case.name,
            stats(&mut old),
            stats(&mut new)
        );
    }
}
