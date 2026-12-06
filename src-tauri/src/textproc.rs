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

/// 把 OCR 的碎行拼回自然段：
/// - 行距明显变大 → 新段落
/// - 行尾连字符 + 下一行小写开头 → 拼回单词
/// - 普通换行 → 空格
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
        } else if prev_text.ends_with('-')
            && t.chars().next().map(|c| c.is_lowercase()).unwrap_or(false)
        {
            out.pop();
        } else if prev_short
            && (ends_sentence || (lines.len() > 1 && max_w < 0.9 && is_list_item(t)))
        {
            out.push('\n');
        } else {
            out.push(' ');
        }
        out.push_str(t);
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

/// 两行字幕是否「其实是同一句」（OCR 抖动、半透明背景变化导致的小差异）
pub fn same_line(a: &str, b: &str) -> bool {
    if a == b {
        return true;
    }
    if a.is_empty() || b.is_empty() {
        return false;
    }
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().take(300).collect(), b.chars().take(300).collect());
    let longest = a.len().max(b.len());
    if a.len().abs_diff(b.len()) * 5 > longest {
        return false;
    }
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = vec![0; b.len() + 1];
    for i in 1..=a.len() {
        cur[0] = i;
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()] * 100 <= longest * 12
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
}
