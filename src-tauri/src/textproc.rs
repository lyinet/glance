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
        } else if prev_short && ends_sentence {
            out.push('\n');
        } else if prev_short && lines.len() > 1 && max_w < 0.9 && !ends_sentence && is_list_item(t) {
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
}
