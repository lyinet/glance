/// OCR 识别出的一行
#[derive(Debug, Clone)]
pub struct Line {
    pub text: String,
    /// Vision 归一化坐标，原点在左下
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// 汉字 / 平假名 / 片假名（谚文不算：韩文词之间本来就有空格）
fn is_cjk_char(c: char) -> bool {
    matches!(c,
        '\u{4E00}'..='\u{9FFF}'      // CJK 统一表意
        | '\u{3400}'..='\u{4DBF}'    // 扩展 A
        | '\u{F900}'..='\u{FAFF}'    // 兼容表意
        | '\u{3040}'..='\u{309F}'    // 平假名
        | '\u{30A0}'..='\u{30FF}'    // 片假名
        | '\u{31F0}'..='\u{31FF}'    // 片假名扩展
    )
}

/// 前一行结尾、下一行开头都是中/日文字符时，断行直接相接不补空格
fn joins_without_space(prev: &str, next: &str) -> bool {
    prev.trim_end().chars().last().map(is_cjk_char).unwrap_or(false)
        && next.trim_start().chars().next().map(is_cjk_char).unwrap_or(false)
}

/// 把相邻的两行文字接回一行：
/// - 行尾连字符 + 下一行小写开头 → 去连字符拼回单词
/// - 中日文断行首尾相接 → 不塞空格
/// - 其余（拉丁、谚文等）→ 中间补一个空格
pub fn join_lines(prev: &str, next: &str) -> String {
    let p = prev.trim_end();
    let n = next.trim_start();
    if p.is_empty() {
        return n.to_string();
    }
    if n.is_empty() {
        return p.to_string();
    }
    if p.ends_with('-') && n.chars().next().map(|c| c.is_lowercase()).unwrap_or(false) {
        let mut s = p.strip_suffix('-').unwrap_or(p).to_string();
        s.push_str(n);
        return s;
    }
    if joins_without_space(p, n) {
        format!("{p}{n}")
    } else {
        format!("{p} {n}")
    }
}

/// 一段文字里占主导的文字体系
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScriptKind {
    Chinese,
    Japanese,
    Korean,
    Latin,
    Mixed,
}

/// 识别一段文字的主要文字体系：
/// 假名/谚文是日文、韩文独有，出现即归入；汉字与拉丁字母混排时占比 ≥70% 才算主导
pub fn detect_dominant_script(text: &str) -> ScriptKind {
    let (mut han, mut kana, mut hangul, mut latin) = (0u32, 0u32, 0u32, 0u32);
    for c in text.chars() {
        match c {
            '\u{4E00}'..='\u{9FFF}' | '\u{3400}'..='\u{4DBF}' | '\u{F900}'..='\u{FAFF}' => han += 1,
            '\u{3040}'..='\u{30FF}' | '\u{31F0}'..='\u{31FF}' => kana += 1,
            '\u{AC00}'..='\u{D7AF}' | '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}' => hangul += 1,
            c if c.is_alphabetic() => latin += 1,
            _ => {}
        }
    }
    if kana > 0 {
        return ScriptKind::Japanese;
    }
    if hangul > 0 {
        return ScriptKind::Korean;
    }
    match (han > 0, latin > 0) {
        (true, false) => ScriptKind::Chinese,
        (false, _) => ScriptKind::Latin, // 全拉丁、纯数字、空串都按拉丁处理
        (true, true) => {
            let total = han + latin;
            if han * 10 >= total * 7 {
                ScriptKind::Chinese
            } else if latin * 10 >= total * 7 {
                ScriptKind::Latin
            } else {
                ScriptKind::Mixed
            }
        }
    }
}

/// 目标语言落到具体代码：
/// "auto"（中英自动互译）→ 中文原文译成 "en"，其余原文译成 "zh-CN"；
/// 显式语言返回规范化后的代码（兼容旧版显示名）
pub fn resolve_target_lang(source_text: &str, configured_target: &str) -> &'static str {
    let target = crate::config::normalize_target_lang(configured_target);
    if target != "auto" {
        return target;
    }
    match detect_dominant_script(source_text) {
        ScriptKind::Chinese => "en",
        _ => "zh-CN",
    }
}

/// 把 OCR 的碎行拼回自然段：
/// - 行距明显变大 → 新段落
/// - 行尾连字符 + 下一行小写开头 → 拼回单词
/// - 中日文断行 → 直接相接；拉丁/谚文断行 → 空格
/// - 短行（标题、列表、字幕）保留换行
pub fn merge(lines: &[Line]) -> String {
    if lines.is_empty() {
        return String::new();
    }
    let mut heights: Vec<f64> = lines.iter().map(|l| l.h).collect();
    heights.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let med_h = heights[heights.len() / 2].max(1e-6);
    let max_w = lines.iter().map(|l| l.w).fold(0.0, f64::max).max(1e-6);

    let mut out = String::new();
    for (i, line) in lines.iter().enumerate() {
        let t = line.text.trim();
        if t.is_empty() {
            continue;
        }
        if i == 0 || out.is_empty() {
            out.push_str(t);
            continue;
        }
        let prev = &lines[i - 1];
        // 上一行底部到这一行顶部的距离（左下原点）
        let gap = prev.y - (line.y + line.h);
        let new_column = line.y > prev.y + prev.h; // 往上跳了，多半是另一栏
        let para_break = new_column || gap > med_h * 0.9 || (line.x - prev.x).abs() > max_w * 0.25;
        let prev_short = prev.w < max_w * 0.6;
        let prev_text = prev.text.trim_end();
        let ends_sentence = prev_text.ends_with(['.', '!', '?', ':', '"', '”']);

        if para_break {
            out.push_str("\n\n");
            out.push_str(t);
        } else if prev_short
            && (ends_sentence || (lines.len() > 1 && max_w < 0.9 && is_list_item(t)))
        {
            out.push('\n');
            out.push_str(t);
        } else {
            // 续行拼接：连字符修复、中日文不加空格、其余补空格
            out = join_lines(&out, t);
        }
    }
    out
}

fn is_list_item(t: &str) -> bool {
    let t = t.trim_start();
    t.starts_with(['•', '-', '*', '·'])
        || t.split_once(['.', ')'])
            .map(|(n, _)| !n.is_empty() && n.len() <= 3 && n.chars().all(|c| c.is_ascii_digit()))
            .unwrap_or(false)
}

/// 送进翻译的原文长度上限：误把整段剪贴板/巨型 OCR 块塞给 LLM
/// 只会烧钱、超时、得到一篇没人看的报告——超限让用户自己分段
pub const MAX_INPUT_CHARS: usize = 50_000;

/// 校验原文长度在送进翻译的边界内；超限返回面向用户的中文提示
pub fn check_input_len(text: &str) -> Result<(), String> {
    if text.chars().count() > MAX_INPUT_CHARS {
        Err("文本超过 50,000 字上限，请分段翻译".into())
    } else {
        Ok(())
    }
}

/// 短词/短语 → 词典模式
pub fn looks_like_term(text: &str) -> bool {
    let t = text.trim();
    let words = t.split_whitespace().count();
    (1..=3).contains(&words)
        && t.len() <= 40
        && t.chars().all(|c| c.is_ascii_alphabetic() || c == ' ' || c == '-' || c == '\'')
}

/// 字幕比较用：只保留字母数字，小写
pub fn normalize(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// Levenshtein 编辑距离：单行滚动数组，列方向走短边——O(min(m,n)) 空间
fn edit_distance(a: &[char], b: &[char]) -> usize {
    let (long, short) = if a.len() >= b.len() { (a, b) } else { (b, a) };
    let mut prev: Vec<usize> = (0..=short.len()).collect();
    let mut cur = vec![0; short.len() + 1];
    for i in 1..=long.len() {
        cur[0] = i;
        for j in 1..=short.len() {
            let cost = usize::from(long[i - 1] != short[j - 1]);
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[short.len()]
}

/// 两行字幕是否「其实是同一句」（OCR 抖动、半透明背景变化导致的小差异）
pub fn same_line(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    if a.is_empty() || b.is_empty() {
        return false;
    }
    // 零分配早退：长度差已超阈值（>1/5）时相似度必然不达标，DP 根本不进
    let (na, nb) = (a.chars().take(300).count(), b.chars().take(300).count());
    let longest = na.max(nb);
    if na.abs_diff(nb) * 5 > longest {
        return false;
    }
    let (av, bv): (Vec<char>, Vec<char>) =
        (a.chars().take(300).collect(), b.chars().take(300).collect());
    edit_distance(&av, &bv) * 100 <= longest * 12
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn subtitle_dedupe() {
        let a = normalize("I can't believe you did that.");
        assert!(same_line(&a, &normalize("I can't beIieve you did that")));
        assert!(!same_line(&a, &normalize("Where are we going tonight?")));
    }
    fn l(text: &str, y: f64, w: f64) -> Line {
        Line { text: text.into(), x: 0.05, y, w, h: 0.05 }
    }
    #[test]
    fn joins_wrapped_lines_and_hyphens() {
        let lines = vec![
            l("The quick brown fox jumps over the ex-", 0.9, 0.9),
            l("tremely lazy dog.", 0.84, 0.4),
            l("New paragraph here.", 0.6, 0.5),
        ];
        assert_eq!(
            merge(&lines),
            "The quick brown fox jumps over the extremely lazy dog.\n\nNew paragraph here."
        );
    }
    #[test]
    fn term_detection() {
        assert!(looks_like_term("serendipity"));
        assert!(looks_like_term("take off"));
        assert!(!looks_like_term("This is a full sentence here."));
    }

    #[test]
    fn term_detection_edges() {
        assert!(looks_like_term("don't"));            // 撇号合法
        assert!(!looks_like_term("word123"));         // 数字不是词
        assert!(!looks_like_term(""));                // 空串
        assert!(!looks_like_term("one two three four")); // 四个词太长
    }

    #[test]
    fn normalize_strips_punct_and_case() {
        assert_eq!(normalize("Hello, World!"), "helloworld");
        assert_eq!(normalize("  it's-fine  "), "itsfine");
        assert_eq!(normalize(""), "");
    }

    #[test]
    fn same_line_edges() {
        assert!(same_line("", ""));
        assert!(!same_line("abc", ""));               // 一空一非空
        assert!(!same_line("abc", "abcdefghijklmnopqrstuvwxyz")); // 长度差太大
        assert!(same_line("helloworld", "helloxorld")); // 一个 OCR 误字仍算同行
    }

    // ---------- v0.7.1：编辑距离与 same_line 快路径 ----------

    fn chars(s: &str) -> Vec<char> {
        s.chars().collect()
    }

    #[test]
    fn edit_distance_exact_values() {
        // 经典样例
        assert_eq!(edit_distance(&chars("kitten"), &chars("sitting")), 3);
        assert_eq!(edit_distance(&chars("flaw"), &chars("lawn")), 2);
        assert_eq!(edit_distance(&chars("gumbo"), &chars("gambol")), 2);
        // 空串 = 全长
        assert_eq!(edit_distance(&chars(""), &chars("abc")), 3);
        assert_eq!(edit_distance(&chars("abc"), &chars("")), 3);
        // 相同串距离 0（含 Unicode/CJK/emoji）
        assert_eq!(edit_distance(&chars("你好世界"), &chars("你好世界")), 0);
        assert_eq!(edit_distance(&chars("🦀crab"), &chars("🦀crab")), 0);
        // CJK/Unicode 按字符计距
        assert_eq!(edit_distance(&chars("你好世界"), &chars("你好视界")), 1);
        assert_eq!(edit_distance(&chars("かんじ"), &chars("かん字")), 1);
        // 对称性（内部按短边建列，结果不该变）
        assert_eq!(edit_distance(&chars("sitting"), &chars("kitten")), 3);
    }

    #[test]
    fn edit_distance_matches_naive_matrix() {
        // 教科书二维 DP 参考实现，与滚动数组逐一对拍
        fn reference(a: &[char], b: &[char]) -> usize {
            let mut dp = vec![vec![0usize; b.len() + 1]; a.len() + 1];
            for (i, row) in dp.iter_mut().enumerate() {
                row[0] = i;
            }
            for (j, v) in dp[0].iter_mut().enumerate() {
                *v = j;
            }
            for i in 1..=a.len() {
                for j in 1..=b.len() {
                    let cost = usize::from(a[i - 1] != b[j - 1]);
                    dp[i][j] = (dp[i - 1][j] + 1)
                        .min(dp[i][j - 1] + 1)
                        .min(dp[i - 1][j - 1] + cost);
                }
            }
            dp[a.len()][b.len()]
        }
        // 确定性伪随机短串对拍（拉丁/CJK/emoji 混合字母表）
        let mut rng = 0x9E3779B97F4A7C15u64;
        let mut next = move || {
            rng ^= rng << 13;
            rng ^= rng >> 7;
            rng ^= rng << 17;
            rng
        };
        let alphabet: Vec<char> = "ab好世🦀".chars().collect();
        for _ in 0..500 {
            let la = (next() % 9) as usize;
            let lb = (next() % 9) as usize;
            let a: Vec<char> =
                (0..la).map(|_| alphabet[next() as usize % alphabet.len()]).collect();
            let b: Vec<char> =
                (0..lb).map(|_| alphabet[next() as usize % alphabet.len()]).collect();
            assert_eq!(edit_distance(&a, &b), reference(&a, &b), "{a:?} vs {b:?}");
        }
    }

    #[test]
    fn same_line_early_exit_and_unicode() {
        // 完全相同 → 立即 true（Unicode 也一样）
        assert!(same_line("你好，世界！", "你好，世界！"));
        assert!(same_line("🦀🦀🦀", "🦀🦀🦀"));
        // 长度差 >20% → 早退 false（不靠 DP）
        assert!(!same_line("hi", "hi there how are you doing today really"));
        assert!(!same_line("短", "这一句明显比前一个字长太多太多"));
        // 界内仍走 DP：一个误字仍算同行（含 CJK，差异 ≤12%）
        assert!(same_line("helloworld", "helloworle"));
        assert!(same_line("今天天气真不错出去走走", "今天天真不错出去走走"));
        // 300 字截断上限内差异小 → 同行
        let a350 = "a".repeat(350);
        let b350 = format!("{}b", "a".repeat(349));
        assert!(same_line(&a350, &b350));
    }

    #[test]
    fn merge_skips_blank_and_empty_input() {
        assert_eq!(merge(&[]), "");
        let lines = vec![l("   ", 0.9, 0.9), l("hello", 0.84, 0.5)];
        assert_eq!(merge(&lines), "hello");
    }

    #[test]
    fn merge_keeps_list_items_on_own_lines() {
        let lines = vec![
            l("• First item", 0.9, 0.4),
            l("• Second item", 0.84, 0.7),
        ];
        assert_eq!(merge(&lines), "• First item\n• Second item");
    }

    #[test]
    fn join_lines_latin_gets_space() {
        assert_eq!(join_lines("the quick brown", "fox jumps"), "the quick brown fox jumps");
        assert_eq!(join_lines("한국어 단어를", "이어서"), "한국어 단어를 이어서"); // 谚文词间保留空格
    }

    #[test]
    fn join_lines_cjk_joins_without_space() {
        assert_eq!(join_lines("今天天气很", "好想去公园"), "今天天气很好想去公园");
        assert_eq!(join_lines("これはペンで", "すか"), "これはペンですか");       // 假名
        assert_eq!(join_lines("今日はいい天気", "ですね"), "今日はいい天気ですね"); // 汉字接假名
        // 一头是拉丁一头是 CJK：不是中日文内部断行，仍补空格
        assert_eq!(join_lines("价格是", "100 yuan"), "价格是 100 yuan");
        assert_eq!(join_lines("hello", "世界"), "hello 世界");
    }

    #[test]
    fn join_lines_hyphen_and_empty() {
        assert_eq!(join_lines("ex-", "tremely"), "extremely");
        assert_eq!(join_lines("", "next"), "next");
        assert_eq!(join_lines("prev", "  "), "prev");
    }

    #[test]
    fn merge_cjk_lines_join_without_space() {
        let lines = vec![
            l("这是一段被屏幕换行截", 0.9, 0.9),
            l("断的中文句子。", 0.84, 0.9),
        ];
        assert_eq!(merge(&lines), "这是一段被屏幕换行截断的中文句子。");
    }

    #[test]
    fn detect_script() {
        assert_eq!(detect_dominant_script("你好，世界"), ScriptKind::Chinese);
        assert_eq!(detect_dominant_script("これはテストです"), ScriptKind::Japanese);
        assert_eq!(detect_dominant_script("日本語の文章"), ScriptKind::Japanese); // 汉字+假名 → 日文
        assert_eq!(detect_dominant_script("안녕하세요 세계"), ScriptKind::Korean);
        assert_eq!(detect_dominant_script("Hello, world!"), ScriptKind::Latin);
        assert_eq!(detect_dominant_script("Voilà, merci"), ScriptKind::Latin);   // 法语带重音符算拉丁
        assert_eq!(detect_dominant_script("你好 ab"), ScriptKind::Mixed);        // 2+2 均分 → 混合
        assert_eq!(detect_dominant_script("这是一句很长的话 x"), ScriptKind::Chinese); // 汉字 ≥70% → 中文
        assert_eq!(detect_dominant_script(""), ScriptKind::Latin);               // 空串 → 拉丁
        assert_eq!(detect_dominant_script("12345"), ScriptKind::Latin);
    }

    #[test]
    fn resolve_target_auto_zh_to_en() {
        assert_eq!(resolve_target_lang("你好，世界", "auto"), "en");
        assert_eq!(resolve_target_lang("简体中文长句", "中英自动互译"), "en");
    }

    #[test]
    fn resolve_target_auto_others_to_zh() {
        assert_eq!(resolve_target_lang("Hello world", "auto"), "zh-CN");
        assert_eq!(resolve_target_lang("こんにちは世界", "auto"), "zh-CN");
        assert_eq!(resolve_target_lang("안녕하세요", "auto"), "zh-CN");
        assert_eq!(resolve_target_lang("Bonjour le monde", "auto"), "zh-CN");
    }

    // ---------- v0.99.0：输入长度闸门 ----------

    #[test]
    fn input_len_boundary() {
        // 恰好在边界上放行；超 1 个字就拒绝
        assert!(check_input_len(&"字".repeat(MAX_INPUT_CHARS)).is_ok());
        let e = check_input_len(&"字".repeat(MAX_INPUT_CHARS + 1)).unwrap_err();
        assert!(e.contains("50,000"), "{e}");
        assert!(e.contains("分段"), "{e}");
        // 空串、短句照常
        assert!(check_input_len("").is_ok());
        assert!(check_input_len("hello world").is_ok());
        // 上限按字符数算，不按字节：50,000 个四字节 emoji 也算合法 50,000 字
        assert!(check_input_len(&"🦀".repeat(MAX_INPUT_CHARS)).is_ok());
        assert!(check_input_len(&"🦀".repeat(MAX_INPUT_CHARS + 1)).is_err());
    }

    #[test]
    fn resolve_target_explicit_passthrough() {
        assert_eq!(resolve_target_lang("你好", "ja"), "ja");
        assert_eq!(resolve_target_lang("hello", "ko"), "ko");
        assert_eq!(resolve_target_lang("你好", "zh-TW"), "zh-TW");
        // 显式语言不受原文影响
        assert_eq!(resolve_target_lang("你好", "en"), "en");
    }
}
