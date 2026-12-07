//! 静态审计测试：非测试（生产）代码里禁止出现裸 `.unwrap()` / `.expect(...)`。
//!
//! release 构建是 `panic = "abort"`，生产路径上任何 panic 都是整进程崩溃，
//! 所以这项约束不是风格而是可用性红线。编译期的主防线是 crate 根的
//! `#![cfg_attr(not(test), warn(clippy::unwrap_used, clippy::expect_used))]`
//! 与 `verify.sh` 的 `-D warnings`；本测试是纯文本扫描的兜底，
//! 防止 lint 被局部 allow 悄悄绕过。
//!
//! 判定规则：剥离字符串/字符字面量与注释后的代码里出现 `.unwrap()` 或
//! `.expect(` 即违规；`#[cfg(test)]` 标注的条目整体豁免（含 mod/impl/fn），
//! e2e_tests.rs 整文件豁免。唯一白名单是 main.rs 里 Tauri Builder 的
//! `.expect("error while building Glance")`（入口构建失败只能退出）。

use std::fs;
use std::path::Path;

/// 词法掩码：把字符串/字符字面量与注释内容替换成空格，
/// 行列号不变——后面的花括号计数与 panic 调用扫描都只看真代码。
fn mask(src: &str) -> String {
    #[derive(PartialEq)]
    enum St {
        Code,
        Str,
        Char,
        Line,
        Block,
        Raw(usize), // 前置 # 个数
    }
    let b: Vec<char> = src.chars().collect();
    let mut out = vec![' '; b.len()];
    let mut st = St::Code;
    let mut i = 0;
    while i < b.len() {
        let keep = |out: &mut Vec<char>, j: usize| {
            if j < out.len() && b[j] == '\n' {
                out[j] = '\n';
            }
        };
        match st {
            St::Code => {
                out[i] = b[i];
                // 行注释 / 块注释
                if b[i] == '/' && b.get(i + 1) == Some(&'/') {
                    st = St::Line;
                } else if b[i] == '/' && b.get(i + 1) == Some(&'*') {
                    out[i + 1] = ' ';
                    i += 1;
                    st = St::Block;
                } else if b[i] == '"' {
                    st = St::Str;
                } else if b[i] == '\'' {
                    // 字符字面量 vs 生命周期：'<c>'、'\n' 形是字面量；
                    // 'a、'static 这类后面跟字母/下划线的按生命周期处理
                    let next = b.get(i + 1).copied();
                    let after = b.get(i + 2).copied();
                    let is_char = match (next, after) {
                        (Some('\\'), Some(_)) => true,
                        (Some(c), Some('\'')) => c != '\\' || true,
                        _ => false,
                    };
                    if is_char {
                        st = St::Char;
                    }
                } else if b[i] == 'r' || b[i] == 'b' {
                    // 原生串 / 字节串：r".."、r#".."#、br#".."#
                    let mut j = i;
                    if b[j] == 'b' {
                        j += 1;
                        if b.get(j) == Some(&'"') {
                            st = St::Str;
                            out[j] = ' ';
                            i = j;
                            i += 1;
                            continue;
                        }
                    }
                    if b.get(j) == Some(&'r') {
                        j += 1;
                        let mut hashes = 0;
                        while b.get(j) == Some(&'#') {
                            hashes += 1;
                            j += 1;
                        }
                        if b.get(j) == Some(&'"') {
                            for slot in out.iter_mut().take(j + 1).skip(i + 1) {
                                *slot = ' ';
                            }
                            st = St::Raw(hashes);
                            i = j;
                            i += 1;
                            continue;
                        }
                    }
                }
                i += 1;
            }
            St::Str => {
                keep(&mut out, i);
                if b[i] == '\\' {
                    keep(&mut out, i + 1);
                    i += 1;
                } else if b[i] == '"' {
                    st = St::Code;
                }
                i += 1;
            }
            St::Char => {
                keep(&mut out, i);
                if b[i] == '\\' {
                    keep(&mut out, i + 1);
                    i += 1;
                } else if b[i] == '\'' {
                    st = St::Code;
                }
                i += 1;
            }
            St::Line => {
                keep(&mut out, i);
                if b[i] == '\n' {
                    st = St::Code;
                }
                i += 1;
            }
            St::Block => {
                keep(&mut out, i);
                if b[i] == '*' && b.get(i + 1) == Some(&'/') {
                    i += 1;
                    st = St::Code;
                }
                i += 1;
            }
            St::Raw(h) => {
                keep(&mut out, i);
                if b[i] == '"' {
                    let mut j = 0;
                    while j < h && b.get(i + 1 + j) == Some(&'#') {
                        j += 1;
                    }
                    if j == h {
                        for k in i + 1..=i + h {
                            keep(&mut out, k);
                        }
                        i += h;
                        st = St::Code;
                    }
                }
                i += 1;
            }
        }
    }
    out.into_iter().collect()
}

/// `#[cfg(test)]` 属性行：摘掉所有 not(...) 分组后还剩 test 标识
/// 才是测试专用条目——`#[cfg(all(target_os = "macos", not(test)))]`
/// 是生产代码，不能豁免。
fn is_test_attr(line: &str) -> bool {
    let t = line.trim_start();
    if !t.starts_with("#[cfg(") {
        return false;
    }
    let mut s = t[6..].to_string();
    while let Some(pos) = s.find("not(") {
        let start = pos + 4;
        let mut depth = 1usize;
        let mut end = None;
        for (off, c) in s[start..].char_indices() {
            match c {
                '(' => depth += 1,
                ')' => {
                    depth -= 1;
                    if depth == 0 {
                        end = Some(start + off);
                        break;
                    }
                }
                _ => {}
            }
        }
        match end {
            Some(e) => s.replace_range(pos..=e, ""),
            None => break,
        }
    }
    s.split(|c: char| !c.is_alphanumeric() && c != '_')
        .any(|w| w == "test")
}

/// 生产代码行：跳过 `#[cfg(test)]` 标注的整个条目（花括号配对，
/// 在掩码后的代码上数，字符串里的括号不参与）。
fn production_lines<'a>(src: &'a str, masked: &'a str) -> Vec<(usize, &'a str)> {
    let mut out = Vec::new();
    let mut depth = 0i64;
    let mut test_floor: Option<i64> = None;
    let mut pending_test = false;
    for (n, (line, raw)) in masked.lines().zip(src.lines()).enumerate() {
        let trimmed = line.trim();
        if test_floor.is_none() && is_test_attr(trimmed) {
            pending_test = true;
            continue; // 属性行本身不是条目体
        }
        let opens = line.chars().filter(|&c| c == '{').count() as i64;
        let closes = line.chars().filter(|&c| c == '}').count() as i64;
        if let Some(floor) = test_floor {
            depth += opens - closes;
            if depth <= floor {
                test_floor = None;
            }
            continue;
        }
        if pending_test {
            if opens > closes {
                pending_test = false;
                test_floor = Some(depth);
            } else if trimmed.ends_with(';') || trimmed.ends_with('}') {
                // 单行条目（`mod e2e_tests;`、属性下的 use/const 等）
                pending_test = false;
            }
            // 跨行签名/其它属性行：继续等条目体，先不算生产代码
            depth += opens - closes;
            continue;
        }
        out.push((n + 1, raw));
        depth += opens - closes;
    }
    out
}

#[test]
fn no_panicky_calls_in_production_code() {
    let src_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut violations = Vec::new();
    for entry in fs::read_dir(&src_dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().and_then(|e| e.to_str()) != Some("rs") {
            continue;
        }
        // e2e_tests.rs 与本文件都挂在 #[cfg(test)] 下，整文件是测试代码
        if matches!(
            path.file_name().and_then(|n| n.to_str()),
            Some("e2e_tests.rs") | Some("panic_audit.rs")
        ) {
            continue;
        }
        let src = fs::read_to_string(&path).unwrap();
        let masked = mask(&src);
        for (n, line) in production_lines(&src, &masked) {
            let masked_line = masked.lines().nth(n - 1).unwrap_or("");
            for pat in [".unwrap()", ".expect("] {
                if masked_line.contains(pat) {
                    // 唯一白名单：Tauri Builder 入口（构建失败只能退出）
                    if !(path.ends_with("main.rs") && line.contains("error while building Glance"))
                    {
                        violations.push(format!("{}:{n}: {pat} -> {}", path.display(), line.trim()));
                    }
                }
            }
        }
    }
    assert!(violations.is_empty(), "生产代码禁止裸 unwrap/expect:\n{}", violations.join("\n"));
}
