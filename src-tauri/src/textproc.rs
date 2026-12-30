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

/// 中日文断行相接时不补空格。首尾都是常用汉字或假名时只比较 UTF-8 前缀。
/// 有效 str 中，倒数第三字节若是 E3..E9，必定是末字符的起点。
/// 其他字符仍按完整码点处理，包括扩展 A、兼容表意和片假名扩展。
fn joins_without_space(prev: &str, next: &str) -> bool {
    if let (&[.., a, b, _], &[c, d, ..]) = (prev.as_bytes(), next.as_bytes()) {
        // U+4E00..U+9FFF 和 U+3040..U+30FF 都填满了对应前缀的范围。
        let common = |x, y| matches!(u16::from_be_bytes([x, y]), 0xe4b8..=0xe9bf | 0xe381..=0xe383);
        if common(a, b) && common(c, d) {
            return true;
        }
    }
    prev.chars().next_back().is_some_and(is_cjk_char)
        && next.chars().next().is_some_and(is_cjk_char)
}

/// 续行的两侧已去掉边界空白，避免反复修剪整个输出。
/// - 行尾连字符 + 下一行小写开头 → 去连字符拼回单词
/// - 中日文断行首尾相接 → 不塞空格
/// - 其余（拉丁、谚文等）→ 中间补一个空格
fn append_wrapped(p: &mut String, n: &str) {
    // 只移除 ASCII 连字符。先查末字节，命中后再按 Unicode 判断下一行的首字母。
    if let (Some(&last), Some(&first)) = (p.as_bytes().last(), n.as_bytes().first()) {
        if last == b'-' && n.chars().next().is_some_and(char::is_lowercase) {
            p.pop();
        } else if last.is_ascii() || first.is_ascii() || !joins_without_space(p, n) {
            p.push(' ');
        }
    }
    p.push_str(n);
}

/// 单独测试未修剪的行边界；实际 OCR 在合行时统一修剪。
#[cfg(test)]
pub fn join_lines(prev: impl Into<String>, next: &str) -> String {
    let mut p = prev.into();
    p.truncate(p.trim_end().len());
    append_wrapped(&mut p, next.trim_start());
    p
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
pub fn detect_dominant_script(mut text: &str) -> ScriptKind {
    let (mut han, mut latin) = (0u32, 0u32);
    let mut hangul = false;
    while let Some(&lead) = text.as_bytes().first() {
        if lead.is_ascii() {
            latin += u32::from(lead.is_ascii_alphabetic());
            text = &text[1..];
            continue;
        }
        // 有效 UTF-8 中，E4 B8..BF 和 E5..E9 开头的字符恰好是 U+4E00..U+9FFF。
        if matches!(text.as_bytes(), [0xe5..=0xe9, ..] | [0xe4, 0xb8..=0xbf, ..]) {
            // 首字已确认。后两字若都以 E5..E9 开头，三字一起计入，否则只消费首字。
            if let [_, _, _, 0xe5..=0xe9, _, _, 0xe5..=0xe9, _, _, ..] = text.as_bytes() {
                han += 3;
                text = &text[9..];
            } else {
                han += 1;
                text = &text[3..];
            }
            continue;
        }
        // U+3000..U+3002 和 U+FF01..U+FF20 不投票。只跳过当前字符，保留全角字母（从 Ａ 开始）。
        if let [0xe3, 0x80, 0x80..=0x82, ..] | [0xef, 0xbc, 0x81..=0xa0, ..] = text.as_bytes() {
            text = &text[3..];
            continue;
        }
        let mut chars = text.chars();
        let c = chars.next().unwrap(); // 循环入口已确认非空
        text = chars.as_str();
        match c {
            '\u{3400}'..='\u{4DBF}' | '\u{F900}'..='\u{FAFF}' => han += 1,
            // 假名优先级最高，遇到谚文仍需继续找假名。
            '\u{3040}'..='\u{30FF}' | '\u{31F0}'..='\u{31FF}' => return ScriptKind::Japanese,
            '\u{AC00}'..='\u{D7AF}' | '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}' => hangul = true,
            '\u{2000}'..='\u{206F}' => {}
            c if c.is_alphabetic() => latin += 1,
            _ => {}
        }
    }
    if hangul {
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
    // ASCII 不含汉字，数字、标点和空串也走相同的自动目标。
    if source_text.is_ascii() {
        return "zh-CN";
    }
    match detect_dominant_script(source_text) {
        ScriptKind::Chinese => "en",
        _ => "zh-CN",
    }
}

// Unicode 空白最大为 U+3000。用两个字节区分假名起始 U+3040 (E3 81 80)
// 与全角空格 U+3000 (E3 80 80)，同为 E3 80 前缀的标点仍交给标准库。
#[inline]
fn has_clean_edges(text: &str) -> bool {
    let bytes = text.as_bytes();
    if matches!(bytes, [b'!'..=b'~', .., b'!'..=b'~']) {
        return true;
    }
    let &[.., lead, second, _] = bytes else {
        return false;
    };
    // 有效 UTF-8 中，若倒数第三字节为 E3..EF，它必是末字符的起点。
    u16::from_be_bytes([bytes[0], bytes[1]]) >= 0xe381
        && (0xe381..=0xefff).contains(&u16::from_be_bytes([lead, second]))
}

// 先保留边界干净的行。剥掉 ASCII 空白后再检查两端，避免遗漏混合的 Unicode 空白。
#[inline]
fn trimmed_observation(text: &str) -> &str {
    if has_clean_edges(text) {
        return text;
    }
    let rest = text.trim_ascii();
    if rest.is_empty() || has_clean_edges(rest) {
        rest
    } else {
        rest.trim()
    }
}

/// 消费 Vision 结果。单行选区直接复用识别字符串，包含全空白行。
pub fn merge_recognized(lines: Vec<Line>) -> String {
    merge_owned(lines, merge)
}

/// 字幕段落直接写一个换行。行已修剪，剩余的双换行只可能来自行内。
pub fn merge_subtitle(lines: Vec<Line>) -> String {
    let text = merge_owned(lines, |lines| merge_with_break(lines, "\n"));
    collapse_subtitle_breaks(text)
}

// 两个入口都直接取出单行。把 Unicode 修剪留在独立函数里，避免在两处展开。
#[inline(always)]
fn merge_owned(mut lines: Vec<Line>, merge_many: impl FnOnce(&[Line]) -> String) -> String {
    if lines.len() > 1 {
        return merge_many(&lines);
    }
    let Some(Line { mut text, .. }) = lines.pop() else {
        return String::new();
    };
    if !has_clean_edges(&text) {
        trim_single(&mut text);
    }
    text
}

#[inline(never)]
fn trim_single(text: &mut String) {
    text.truncate(text.trim_end().len());
    let start = text.len() - text.trim_start().len();
    if start != 0 {
        text.replace_range(..start, "");
    }
}

/// 复用剪贴板已分配的字符串。大量空白包围短句时，避免整个缓冲区随请求驻留。
pub fn trim_clipboard(mut text: String) -> String {
    if !has_clean_edges(&text) {
        trim_single(&mut text);
    }
    if text.capacity() > 4 * MAX_INPUT_CHARS && text.len() < text.capacity() / 2 {
        text.shrink_to_fit();
    }
    text
}

#[inline(always)]
fn read_word(bytes: &[u8]) -> u64 {
    u64::from_le_bytes(bytes[..8].try_into().unwrap())
}

#[inline(always)]
fn lf_diff(bytes: &[u8]) -> u64 {
    read_word(bytes) ^ u64::from_le_bytes([b'\n'; 8])
}

const BYTE_HIGH_BITS: u64 = u64::from_le_bytes([0x80; 8]);

// 仅用各字节的最高位，可合并多个字再用 BYTE_HIGH_BITS 过滤。
// 低于阈值（1 或 11）的字节必命中，借位可能多标后续字节，只取小端首个命中。
#[inline(always)]
fn byte_lt_bits(word: u64, limit: u8) -> u64 {
    word.wrapping_sub(u64::from_le_bytes([limit; 8])) & !word
}

// 先精确检查近处的 32 个起点。长段中相邻两字节按位或大于 LF 即可排除，
// 包括 CRLF。控制字符可能误命中，从首个可疑块起只做精确搜索。
#[inline(always)]
fn find_break_pair(bytes: &[u8]) -> Option<usize> {
    if bytes.len() < 65 {
        return find_pair_exact(bytes);
    }
    if let Some(i) = find_pair_exact(&bytes[..33]) {
        return Some(i);
    }
    let mut tail = &bytes[32..];
    while let Some(chunk) = tail.first_chunk::<33>() {
        let possible = |part: &[u8]| {
            let either = read_word(part) | read_word(&part[1..]);
            byte_lt_bits(either, b'\n' + 1)
        };
        let any = possible(chunk)
            | possible(&chunk[8..])
            | possible(&chunk[16..])
            | possible(&chunk[24..]);
        if any & BYTE_HIGH_BITS != 0 {
            break;
        }
        // 保留末字节，覆盖跨块的一对 LF。
        tail = &tail[32..];
    }
    find_pair_exact(tail).map(|i| bytes.len() - tail.len() + i)
}

// 每个 17 字节窗口分两组检查 16 个起点，末字节仍参与下一轮。
// 短尾直接检查字节对。只在 LF 处切分字符串，不要求块边界对齐 UTF-8。
#[inline(always)]
fn find_pair_exact(mut bytes: &[u8]) -> Option<usize> {
    // 两次读取相差一个字节，对应同一组 8 个起点及各自的下一字节。
    let find_in_eight = |bytes: &[u8]| {
        let hits = byte_lt_bits(lf_diff(bytes) | lf_diff(&bytes[1..]), 1) & BYTE_HIGH_BITS;
        (hits != 0).then(|| hits.trailing_zeros() as usize / 8)
    };

    let len = bytes.len();
    while let Some(chunk) = bytes.first_chunk::<17>() {
        if let Some(i) = find_in_eight(chunk) {
            return Some(len - bytes.len() + i);
        }
        if let Some(i) = find_in_eight(&chunk[8..]) {
            return Some(len - bytes.len() + 8 + i);
        }
        bytes = &bytes[16..];
    }
    // 第二字节不是 LF 就能排除两个起点。否则保留尚未配对的 LF。
    while let [first, second, rest @ ..] = bytes {
        if *second != b'\n' {
            bytes = rest;
        } else if *first == b'\n' {
            return Some(len - bytes.len());
        } else {
            bytes = &bytes[1..];
        }
    }
    None
}

// 长间隔预读按 32 字节跳过无 LF 的整块，按 8 字节定位首个命中，
// 只对不足 8 字节的尾部逐字节查找。块边界无需对齐 UTF-8。
#[inline(never)]
fn find_sparse_lf(mut bytes: &[u8]) -> Option<usize> {
    let len = bytes.len();
    while let Some(chunk) = bytes.first_chunk::<32>() {
        let bits = |part| byte_lt_bits(lf_diff(part), 1);
        let any = bits(chunk) | bits(&chunk[8..]) | bits(&chunk[16..]) | bits(&chunk[24..]);
        if any & BYTE_HIGH_BITS != 0 {
            break;
        }
        bytes = &bytes[32..];
    }
    while let Some(chunk) = bytes.first_chunk::<8>() {
        let hits = byte_lt_bits(lf_diff(chunk), 1) & BYTE_HIGH_BITS;
        if hits != 0 {
            return Some(len - bytes.len() + hits.trailing_zeros() as usize / 8);
        }
        bytes = &bytes[8..];
    }
    bytes
        .iter()
        .position(|&b| b == b'\n')
        .map(|i| len - bytes.len() + i)
}

const SPARSE_GAP_BYTES: usize = 128;
const MAX_EXTRA_MOVE_BYTES: usize = 512;
// 从首个可能配对的字节算起，剩余 46 字节即使全是 LF，
// 后续各对的后缀总长也只有 44 + 42 + ... + 0 = 506 字节。
const SHORT_SUFFIX_BYTES: usize = 46;

// 常见的零或单个 LF 直接返回，不进入双换行的扫描与复制逻辑。
#[inline(always)]
fn collapse_subtitle_breaks(text: String) -> String {
    let mut breaks = text.match_indices('\n');
    let Some((mut start, _)) = breaks.next() else {
        return text;
    };
    let Some((last, _)) = breaks.next_back() else {
        return text;
    };
    // 首个 LF 已配对时无需再找。稀疏换行用标准库跳过长间隔，
    // 范围始终包含最后一个 LF，即使它已由 next_back 取出。
    while last - start >= SPARSE_GAP_BYTES && text.as_bytes()[start + 1] != b'\n' {
        let Some((next, _)) = breaks.next() else {
            return text;
        };
        if next - start <= SPARSE_GAP_BYTES {
            break;
        }
        start = next;
    }
    collapse_pairs_in_range(text, start, last + 1)
}

#[inline(always)]
fn remove_breaks(mut text: String, start: usize, end: usize) -> String {
    if end == start + 1 {
        text.remove(start);
    } else {
        text.drain(start..end);
    }
    text
}

// 从已确认的一对 LF 起，按 16 字节跳过长段，返回段尾需删除的 n / 2 个 LF 的范围。
#[inline(always)]
fn break_run_removal(bytes: &[u8], first: usize) -> (usize, usize) {
    let mut after = first + 2;
    if bytes.get(after) == Some(&b'\n') {
        after += 1;
        if bytes.len() - first >= 16 {
            // 尾块向前重叠的部分都是已确认的 LF，起点不会早于 first。
            // 每块只做一次异或，遇到不同字节时直接用同一结果定位段尾。
            while after < bytes.len() {
                let start = after.min(bytes.len() - 16);
                let word = u128::from_le_bytes(bytes[start..start + 16].try_into().unwrap());
                let diff = word ^ u128::from_le_bytes([b'\n'; 16]);
                if diff != 0 {
                    after = start + diff.trailing_zeros() as usize / 8;
                    break;
                }
                after = start + 16;
            }
        } else {
            while bytes.get(after) == Some(&b'\n') {
                after += 1;
            }
        }
    }
    (after - (after - first) / 2, after)
}

#[inline(never)]
fn collapse_pairs_in_range(mut text: String, start: usize, end: usize) -> String {
    let bytes = &text.as_bytes()[..end];
    // start 是已知的 LF。若下一字节不是 LF，两个起点都可跳过。
    let first = if bytes[start + 1] == b'\n' {
        start
    } else if let Some(offset) = find_break_pair(&bytes[start + 2..]) {
        start + offset + 2
    } else {
        return text;
    };

    let (remove_from, after) = break_run_removal(bytes, first);
    if end - after < 3 {
        return remove_breaks(text, remove_from, after);
    }

    // 首段之后首字节必非 LF。长间隔先跳到下一个 LF，最后一个 LF
    // 自己不能起一对。跳过的正文只需随首段删除搬移一次。
    let left = if end - after >= SPARSE_GAP_BYTES {
        let Some(skip) = find_sparse_lf(&bytes[after..end - 1]) else {
            return remove_breaks(text, remove_from, after);
        };
        after + skip
    } else {
        after + 1
    };
    // 末个 LF 后的正文参与搬移，不增加配对数。从 left 起把 k 对排在
    // 最左边，后缀总长为 (suffix - 2) + (suffix - 4) + ... = k(suffix - 1 - k)。
    let suffix = text.len() - left;
    let max_pairs = (end - left) / 2;
    if suffix <= SHORT_SUFFIX_BYTES
        || max_pairs.saturating_mul(suffix - 1 - max_pairs) <= MAX_EXTRA_MOVE_BYTES
    {
        // 每段连续 LF 从哪端配对都保留相同个数。只在 LF 处修改 UTF-8 字符串。
        let mut right = end;
        while let &[.., prev, last] = &text.as_bytes()[left..right] {
            // 倒数第二个字节不是 LF 时，两个起点都不可能配对。
            right -= match (prev, last) {
                (b'\n', b'\n') => {
                    text.remove(right - 1);
                    2
                }
                (b'\n', _) => 1,
                _ => 2,
            };
        }
        return remove_breaks(text, remove_from, after);
    }

    collapse_long_suffix(text, remove_from, after, left, end)
}

#[inline(never)]
fn collapse_long_suffix(
    mut text: String,
    remove_from: usize,
    after: usize,
    mut cursor: usize,
    end: usize,
) -> String {
    let bytes = text.as_bytes();
    // 首段之外最多再记三对。每次跳过整对，只记录要删除的第二个 LF。
    let mut removals = [0; 3];
    let mut count = 0;
    let mut extra: usize = 0;
    let mut next = loop {
        // 首次 cursor 可能在多字节字符内部，仅按字节查找。
        let Some(offset) = find_break_pair(&bytes[cursor..end]) else {
            break None;
        };
        cursor += offset + 2;
        if count == removals.len() {
            break Some(cursor - 2);
        }
        removals[count] = cursor - 1;
        count += 1;
        // 首段之后各对的后缀总长度是重复搬移量的上界。
        extra = extra.saturating_add(text.len() - cursor);
        if end - cursor < 2 {
            break None;
        }
        // 后续长间隔也跳过无 LF 的正文，不会遗漏最后一对。
        if end - cursor >= SPARSE_GAP_BYTES {
            let Some(skip) = find_sparse_lf(&bytes[cursor..end - 1]) else {
                break None;
            };
            cursor += skip;
        }
    };
    if next.is_none() && extra <= MAX_EXTRA_MOVE_BYTES {
        for &i in removals[..count].iter().rev() {
            text.remove(i);
        }
        return remove_breaks(text, remove_from, after);
    }

    // 超出预算或位置表已满且仍有配对时只分配一次，从预读位置继续。
    let mut out = String::with_capacity(text.len() - (after - remove_from) - count);
    out.push_str(&text[..remove_from]);
    let mut copy_from = after;
    for &i in &removals[..count] {
        out.push_str(&text[copy_from..i]);
        copy_from = i + 1;
    }
    // 预读末尾可能在连续 LF 段内部。已处理的部分恰有偶数个 LF，
    // 从下一对起对剩余整段取半，与非重叠替换一致。
    while let Some(first) = next {
        let (start, stop) = break_run_removal(&bytes[..end], first);
        out.push_str(&text[copy_from..start]);
        copy_from = stop;
        next = find_break_pair(&bytes[copy_from..end]).map(|offset| copy_from + offset);
    }
    out.push_str(&text[copy_from..]);
    out
}

/// 把 OCR 的碎行拼回自然段：
/// - 行距明显变大 → 新段落
/// - 行尾连字符 + 下一行小写开头 → 拼回单词
/// - 中日文断行 → 直接相接；拉丁/谚文断行 → 空格
/// - 短行（标题、列表、字幕）保留换行
pub fn merge(lines: &[Line]) -> String {
    merge_with_break(lines, "\n\n")
}

fn merge_with_break(lines: &[Line], paragraph: &str) -> String {
    let (med_h, max_w, capacity) = match lines {
        [] => return String::new(),
        [only] => return only.text.trim().to_owned(),
        // 两行只有一个分隔位置，上中位数就是较大的行高。分段规则仍与多行共用。
        [a, b] => (
            a.h.max(b.h),
            1e-6_f64.max(a.w).max(b.w),
            a.text.len() + b.text.len() + paragraph.len(),
        ),
        [first, ..] => {
            let first_h = first.h;
            let mut same_height = true;
            let mut max_w = 1e-6_f64;
            let mut capacity = 0;
            for line in lines {
                // 位模式相同即可跳过中位数计算。正负零混用时回退，行高下限不变。
                same_height &= line.h.to_bits() == first_h.to_bits();
                // max_w 从正数开始，直接比较会忽略 NaN，保留原来的宽度下限。
                if line.w > max_w {
                    max_w = line.w;
                }
                capacity += line.text.len() + 2; // 最长分隔符为两个换行
            }
            // 等高行无需临时数组。偶数行仍取上中位数。
            let med_h = if same_height {
                first_h
            } else {
                let mut heights: Vec<_> = lines.iter().map(|l| l.h).collect();
                let (_, median, _) =
                    heights.select_nth_unstable_by(lines.len() / 2, f64::total_cmp);
                *median
            };
            (med_h, max_w, capacity)
        }
    };
    let paragraph_gap = med_h.max(1e-6) * 0.9;

    let mut out = String::with_capacity(capacity);
    let mut previous_text = "";
    for (i, line) in lines.iter().enumerate() {
        let t = trimmed_observation(&line.text);
        // 空行也要更新，标点和位置判断都使用紧邻的上一条观察。
        let prev_text = std::mem::replace(&mut previous_text, t);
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
        let para_break =
            new_column || gap > paragraph_gap || (line.x - prev.x).abs() > max_w * 0.25;

        if para_break {
            out.push_str(paragraph);
            out.push_str(t);
        } else if prev.w < max_w * 0.6
            && (has_break_punctuation(prev_text) || (max_w < 0.9 && is_list_item(t)))
        {
            out.push('\n');
            out.push_str(t);
        } else {
            append_wrapped(&mut out, t);
        }
    }
    out
}

fn has_break_punctuation(t: &str) -> bool {
    matches!(
        t.chars().next_back(),
        Some('.' | '!' | '?' | ':' | '"' | '”')
    )
}

fn is_list_item(t: &str) -> bool {
    match t.chars().next() {
        Some('•' | '-' | '*' | '·') => true,
        Some('0'..='9') => {
            // 只有数字开头才检查编号，限 1–3 位 ASCII 数字加 '.' 或 ')'。
            let digits = t.bytes().take(3).take_while(u8::is_ascii_digit).count();
            matches!(t.as_bytes().get(digits), Some(b'.' | b')'))
        }
        _ => false,
    }
}

/// 送进翻译的原文长度上限：误把整段剪贴板/巨型 OCR 块塞给 LLM
/// 只会烧钱、超时、得到一篇没人看的报告——超限让用户自己分段
pub const MAX_INPUT_CHARS: usize = 50_000;

/// 校验原文长度在送进翻译的边界内；超限返回面向用户的中文提示
pub fn check_input_len(text: &str) -> Result<(), String> {
    // UTF-8 字节数是字符数上界。只有上界超限才需要精确计数。
    if text.len() > MAX_INPUT_CHARS && text.chars().count() > MAX_INPUT_CHARS {
        Err("文本超过 50,000 字上限，请分段翻译".into())
    } else {
        Ok(())
    }
}

/// 短词/短语 → 词典模式
pub fn looks_like_term(text: &str) -> bool {
    let t = text.trim();
    t.len() <= 40
        && (1..=3).contains(&t.split_whitespace().count())
        && t.chars().all(|c| c.is_ascii_alphabetic() || c == ' ' || c == '-' || c == '\'')
}

/// 字幕比较用：只保留字母数字，小写
pub fn normalize(text: &str) -> String {
    text.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// 保留完整编辑距离作为阈值判定的测试对照。
#[cfg(test)]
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
    // 保持原有的前 300 个 Unicode 字符上限。ASCII 字节可直接逐个比较。
    const CAP: usize = 300;
    let ab = &a.as_bytes()[..a.len().min(CAP)];
    let bb = &b.as_bytes()[..b.len().min(CAP)];
    let ascii = ab.is_ascii() && bb.is_ascii();
    let capped_len = |s: &str| {
        if s.len() <= CAP {
            s.chars().count()
        } else {
            s.chars().take(CAP).count()
        }
    };
    let (na, nb) = if ascii {
        (ab.len(), bb.len())
    } else {
        (capped_len(a), capped_len(b))
    };
    // 先用完整字符数计算 12% 的阈值，长度差超限时无需分配。
    let limit = na.max(nb) * 12 / 100;
    if na.abs_diff(nb) > limit {
        return false;
    }
    if ascii {
        return similar(ab, bb, limit);
    }
    let mut av = Vec::with_capacity(na);
    let mut bv = Vec::with_capacity(nb);
    av.extend(a.chars().take(na));
    bv.extend(b.chars().take(nb));
    similar(&av, &bv, limit)
}

fn similar<T: Eq>(a: &[T], b: &[T], limit: usize) -> bool {
    // 裁掉不影响编辑距离的公共首尾，常见的单字抖动无需进入动态规划。
    let prefix = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let (a, b) = (&a[prefix..], &b[prefix..]);
    let suffix = a
        .iter()
        .rev()
        .zip(b.iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let (a, b) = (&a[..a.len() - suffix], &b[..b.len() - suffix]);
    if a.len().max(b.len()) <= limit {
        return true;
    }
    if limit == 0 {
        return false;
    }

    // 距离不超过 limit 的路径一定在主对角线两侧 limit 格内。
    let (long, short) = if a.len() >= b.len() { (a, b) } else { (b, a) };
    let mut row: Vec<_> = (0..=short.len()).collect();
    for i in 1..=long.len() {
        let first = i.saturating_sub(limit).max(1);
        let last = (i + limit).min(short.len());
        let mut diag = row[first - 1];
        row[first - 1] = if first == 1 { i } else { limit + 1 };
        let mut best = limit + 1;
        for j in first..=last {
            let above = row[j];
            let cost = usize::from(long[i - 1] != short[j - 1]);
            row[j] = (above.min(row[j - 1]) + 1).min(diag + cost);
            best = best.min(row[j]);
            diag = above;
        }
        if best > limit {
            return false;
        }
    }
    row[short.len()] <= limit
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clipboard_reuses_the_owned_text_and_trims_only_the_edges() {
        for edge in ["", " ", "\r\n", "\u{a0}", "\u{2003}", "\u{3000}", "\u{feff}"] {
            for body in ["", "a", "take  off", "汉字", "𠀀字", "e\u{301}\n\t🦀", "A\0B"] {
                let raw = format!("{edge}{body}{edge}");
                let expected = raw.trim().to_owned();
                let ptr = raw.as_ptr();
                let text = trim_clipboard(raw);
                assert_eq!(text, expected);
                assert_eq!(text.as_ptr(), ptr);
            }
        }
        let padded = format!("{}word\n", " ".repeat(5 * MAX_INPUT_CHARS));
        let small = trim_clipboard(padded);
        assert_eq!(small, "word");
        assert!(small.capacity() <= 4 * MAX_INPUT_CHARS);
    }

    #[test]
    fn clipboard_preserves_term_and_language_boundaries() {
        let long = "a".repeat(40);
        assert!(looks_like_term(&format!("\u{3000}{long}\t")));
        assert!(!looks_like_term(&format!("{long}a")));
        assert!(looks_like_term(" one two three "));
        assert!(!looks_like_term("one two three four"));
        assert!(!looks_like_term("one\ttwo"));
        for s in ["", "42!", &long, "hello 汉字", "甲乙丙丁戊己庚abc", "漢字かな", "한국어"] {
            let expected = if detect_dominant_script(s) == ScriptKind::Chinese { "en" } else { "zh-CN" };
            assert_eq!(resolve_target_lang(s, "auto"), expected);
            assert_eq!(resolve_target_lang(s, "en"), "en");
        }
        let limit = "x".repeat(MAX_INPUT_CHARS);
        assert!(check_input_len(&limit).is_ok());
        assert!(check_input_len(&format!("{limit}x")).is_err());
        assert!(check_input_len(&format!("{}🦀", &limit[1..])).is_ok());
    }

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
    fn recognized_hyphens_only_join_before_unicode_lowercase() {
        for (first, next, expected) in [
            ("  ré-\u{3000}", "\técrire", "réécrire"),
            ("co-", "e\u{301}dition", "coe\u{301}dition"),
            ("pre-", "École", "pre- École"),
            ("a-", "\u{301}b", "a- \u{301}b"),
            ("a-", "中文", "a- 中文"),
            ("a－", "bc", "a－ bc"),
            ("a‐", "bc", "a‐ bc"),
            ("a−", "bc", "a− bc"),
            ("🙂", "abc", "🙂 abc"),
        ] {
            let lines = vec![l(first, 0.90, 0.8), l(next, 0.84, 0.8)];
            assert_eq!(merge_recognized(lines.clone()), expected);
            assert_eq!(merge_subtitle(lines), expected);
        }
    }

    #[test]
    fn merge_preserves_boundaries_and_reuses_the_buffer() {
        assert_eq!(merge(&[l("  繁體中文  ", 0.8, 0.6)]), "繁體中文");
        let mut out = String::with_capacity(128);
        out.push_str("  pre-  ");
        let allocation = out.as_ptr();
        for next in ["  view", "简体", "中文", "日本語", "  ", "Done. "] {
            out = join_lines(out, next);
        }
        assert_eq!(out, "  preview 简体中文日本語 Done. ");
        assert_eq!(out.as_ptr(), allocation);
        let lines: Vec<_> = (0..400)
            .map(|i| l("  wrapped line  ", 0.9 - i as f64 * 0.06, 1.0))
            .collect();
        assert_eq!(merge(&lines), vec!["wrapped line"; 400].join(" "));
    }

    #[test]
    fn subtitle_threshold_matches_full_unicode_distance() {
        fn check(a: &str, b: &str) {
            let av: Vec<_> = a.chars().take(300).collect();
            let bv: Vec<_> = b.chars().take(300).collect();
            let expected = edit_distance(&av, &bv) * 100 <= av.len().max(bv.len()) * 12;
            assert_eq!(same_line(a, b), expected, "lengths {} / {}", av.len(), bv.len());
            assert_eq!(same_line(b, a), expected);
        }
        for n in [0usize, 1, 8, 9, 16, 17, 25, 50, 299, 300, 301] {
            for changes in [n * 12 / 100, n * 12 / 100 + 1] {
                let prefix = "a".repeat(n.saturating_sub(changes));
                check(&"a".repeat(n), &format!("{prefix}{}", "b".repeat(changes)));
                check(&"a".repeat(n), &prefix);
            }
        }
        check(&format!("{}語", "a".repeat(300)), &"a".repeat(300));
        check(&"界".repeat(301), &format!("{}字", "界".repeat(300)));
        // 固定种子覆盖相同首尾、中间插删、替换及超出带宽的不同句。
        let mut seed = 17u32;
        let mut next = |n: usize| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 8) as usize % n
        };
        for alphabet in ["abcd", "ab語简體🦀"] {
            let alphabet: Vec<_> = alphabet.chars().collect();
            for _ in 0..320 {
                let a: Vec<_> = (0..next(86)).map(|_| alphabet[next(alphabet.len())]).collect();
                let mut b = a.clone();
                for _ in 0..next(18) {
                    let i = next(b.len() + 1);
                    let c = alphabet[next(alphabet.len())];
                    match next(3) {
                        0 if i < b.len() => {
                            b.remove(i);
                        }
                        1 if i < b.len() => b[i] = c,
                        _ => b.insert(i, c),
                    }
                }
                check(&a.iter().collect::<String>(), &b.iter().collect::<String>());
            }
        }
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
    fn recognized_single_line_reuses_storage_and_trims_unicode() {
        assert!(merge_recognized(vec![]).is_empty());
        for raw in [
            "",
            " \t\u{3000}",
            "word",
            "\u{3000}簡體 / 简体\u{a0}",
            "한글 \n",
            "  🙂",
        ] {
            let line = l(raw, 0.9, 0.8);
            let allocation = line.text.as_ptr();
            let text = merge_recognized(vec![line]);
            assert_eq!(text, raw.trim());
            assert_eq!(text.as_ptr(), allocation);
        }
    }

    #[test]
    fn subtitle_reuses_single_observation_after_trimming() {
        assert!(merge_subtitle(vec![]).is_empty());
        for raw in [
            "\u{3000}\t ",
            "Single subtitle",
            "  \u{a0}字幕\nsecond line\u{3000}",
            "\r\n繁體\r\n中文\t",
            "\u{2003}🙂\n\nend  ",
        ] {
            let line = l(raw, 0.9, 0.8);
            let allocation = line.text.as_ptr();
            let text = merge_subtitle(vec![line]);
            assert_eq!(text, raw.trim().replace("\n\n", "\n"));
            assert_eq!(text.as_ptr(), allocation);
        }
    }

    #[test]
    fn two_observations_share_width_and_upper_median_rules() {
        let mut lines = vec![l("  inter- ", 0.875, 0.25), l("\tnational", 0.71875, 0.75)];
        lines[0].h = 0.125;
        lines[1].h = 0.0625;
        lines[0].x = 0.0;
        lines[1].x = 0.1875;
        // 水平偏移刚好是最大宽度的四分之一，行距在两种高度的阈值之间。
        assert_eq!(merge_recognized(lines.clone()), "international");
        assert_eq!(merge_subtitle(lines.clone()), "international");
        for (x, y) in [(0.2, 0.71875), (0.1875, 0.6875)] {
            lines[1].x = x;
            lines[1].y = y;
            assert_eq!(merge_recognized(lines.clone()), "inter-\n\nnational");
            assert_eq!(merge_subtitle(lines.clone()), "inter-\nnational");
        }
    }

    #[test]
    fn observation_edges_match_unicode_trim_with_or_without_ascii_padding() {
        let edges = [
            "", " ", "\t", "\r\n", "\u{000b}", "\u{000c}", "\u{0085}", "\u{00a0}", "\u{1680}",
            "\u{2000}", "\u{2007}", "\u{200b}", "\u{2028}", "\u{2029}", "\u{202f}", "\u{205f}",
            "\u{3000}", "\u{feff}", "\0",
        ];
        for left in edges {
            for right in edges {
                for body in ["", "a", "a b", "繁體", "中\n\n字", "🙂", "é", "e\u{301}"] {
                    let raw = format!("{left}{body}{right}");
                    let padded = format!(" \t{raw}\r\n");
                    for text in [&raw, &padded] {
                        assert_eq!(trimmed_observation(text), text.trim(), "{text:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn two_observations_trim_before_joining_or_skipping() {
        for (first, second, expected) in [
            ("\u{3000}\t", "  繁體 \n", "繁體"),
            ("  中文\n\n末 ", "\u{a0}", "中文\n\n末"),
            ("", " \r\n", ""),
            ("簡體", "繁體", "簡體繁體"),
            ("한글", "단어", "한글 단어"),
            ("  pr-\t", " écis ", "précis"),
            (" x- ", " É ", "x- É"),
            (" 🙂 ", " \0ok ", "🙂 \0ok"),
            ("a\n\nb", "c\n\n\nd", "a\n\nb c\n\n\nd"),
        ] {
            let lines = vec![l(first, 0.9, 0.8), l(second, 0.85, 0.8)];
            assert_eq!(merge(&lines), expected);
            assert_eq!(merge_recognized(lines.clone()), expected);
            assert_eq!(merge_subtitle(lines), expected.replace("\n\n", "\n"));
        }
    }

    #[test]
    fn two_observations_keep_list_and_column_precedence() {
        let mut lines = vec![l(" Intro ", 0.9, 0.25), l(" 12) item ", 0.85, 0.8)];
        assert_eq!(merge_recognized(lines.clone()), "Intro\n12) item");
        lines[1].x = 0.7;
        assert_eq!(merge_recognized(lines.clone()), "Intro\n\n12) item");
        assert_eq!(merge_subtitle(lines), "Intro\n12) item");
    }

    #[test]
    fn multi_line_width_ignores_nan_at_the_indent_boundary() {
        let mut lines = vec![
            l("A", 0.90, 0.75),
            l("B", 0.84, f64::NAN),
            l("C", 0.78, 0.125),
        ];
        lines[0].x = 0.0;
        lines[1].x = 0.1875;
        lines[2].x = 0.375;
        assert_eq!(merge_recognized(lines.clone()), "A B C");
        lines[2].x = 0.38;
        assert_eq!(merge_recognized(lines.clone()), "A B\n\nC");
        assert_eq!(merge_subtitle(lines.clone()), "A B\nC");

        // 没有正行宽时仍以 1e-6 为下限，只有第二处偏移超过四分之一。
        lines[0].w = -0.0;
        lines[2].w = -1.0;
        lines[1].x = 0.25e-6;
        lines[2].x = 0.55e-6;
        assert_eq!(merge_recognized(lines), "A B\n\nC");
    }

    #[test]
    fn multi_line_heights_keep_the_gap_floor_and_nan_behavior() {
        let mut lines = vec![l("A", 2e-6, 0.8), l("B", 1.5e-6, 0.8), l("C", 0.0, 0.8)];
        for line in &mut lines {
            line.h = 0.0;
        }
        assert_eq!(merge_recognized(lines.clone()), "A B\n\nC");
        lines[1].h = -0.0;
        assert_eq!(merge_recognized(lines.clone()), "A B\n\nC");
        assert_eq!(merge_subtitle(lines.clone()), "A B\nC");
        for line in &mut lines {
            line.h = f64::NAN;
        }
        assert_eq!(merge_recognized(lines), "A B C");
    }

    #[test]
    fn wrapped_edges_match_scalar_classification() {
        let mut bytes = [0; 4];
        for c in '\0'..=char::MAX {
            let edge = c.encode_utf8(&mut bytes);
            let expected = is_cjk_char(c);
            assert_eq!(joins_without_space("文", edge), expected, "{c:?}");
            assert_eq!(joins_without_space(edge, "の"), expected, "{c:?}");
        }
    }

    #[test]
    fn kana_edges_distinguish_ideographic_space() {
        for body in [
            "\u{3040}",
            "の文章",
            "漢字かな",
            "カタカナ",
            "🙂の",
            "の\u{ffff}",
        ] {
            assert!(has_clean_edges(body));
            for raw in [
                format!("\u{3000}{body}"),
                format!("{body}\u{3000}"),
                format!(" \u{3000}{body}\u{3000}\t"),
            ] {
                assert!(!has_clean_edges(&raw));
                assert_eq!(trimmed_observation(&raw), body);
                assert_eq!(merge_recognized(vec![l(&raw, 0.9, 0.8)]), body);
                assert_eq!(trim_clipboard(raw), body);
            }
        }
        let lines = vec![
            l(" 日本語\u{3000}", 0.9, 0.8),
            l("の文章\n\nかな", 0.85, 0.8),
        ];
        assert_eq!(merge_recognized(lines.clone()), "日本語の文章\n\nかな");
        assert_eq!(merge_subtitle(lines), "日本語の文章\nかな");
    }

    #[test]
    fn visible_edges_never_bypass_unicode_whitespace() {
        for text in ["文", "繁體中文", "🙂字幕", "한글", "\u{4000}\u{ffff}"] {
            assert!(has_clean_edges(text));
            assert_eq!(merge_recognized(vec![l(text, 0.9, 0.8)]), text);
        }
        for ch in ('\0'..=char::MAX).filter(|c| c.is_whitespace()) {
            for raw in [format!("{ch}文"), format!("文{ch}"), format!("{ch}a{ch}")] {
                assert!(!has_clean_edges(&raw));
                assert_eq!(merge_recognized(vec![l(&raw, 0.9, 0.8)]), raw.trim());
            }
        }
    }

    #[test]
    fn recognized_preserves_upper_median_and_reading_order() {
        // Heights 0.02, 0.02, 0.10, 0.12 give a 0.09 gap threshold.
        let mut lines = vec![
            l("  inter- ", 0.95, 0.8),
            l(" national  ", 0.79, 0.8),
            l("中", 0.64, 0.8),
            l("文", 0.59, 0.8),
        ];
        for (line, height) in lines.iter_mut().zip([0.02, 0.10, 0.12, 0.02]) {
            line.h = height;
        }
        assert_eq!(merge_recognized(lines[..2].to_vec()), "international");
        assert_eq!(merge_recognized(lines.clone()), "international 中文");
        lines[2].y = 0.48;
        lines[3].y = 0.45;
        assert_eq!(merge_recognized(lines.clone()), "international\n\n中文");
        assert_eq!(merge_subtitle(lines), "international\n中文");
    }

    #[test]
    fn recognized_preserves_columns_lists_and_blank_line_geometry() {
        let mut lines = vec![
            l(" Title. ", 0.90, 0.30),
            l("1. first", 0.84, 0.30),
            l(" • next ", 0.78, 0.80),
            l("  ", 0.50, 0.80),
            l("한국어", 0.44, 0.80),
            l("단어", 0.38, 0.80),
            l("column", 0.85, 0.80),
            l("indent", 0.79, 0.80),
        ];
        lines[7].x += 0.3;
        assert_eq!(
            merge_recognized(lines),
            "Title.\n1. first\n• next 한국어 단어\n\ncolumn\n\nindent"
        );
    }

    #[test]
    fn list_markers_require_a_bullet_or_one_to_three_ascii_digits() {
        for marker in ["•", "-", "*", "·", "0.", "07)", "999.", "001)"] {
            assert!(is_list_item(marker));
            assert!(is_list_item(&format!("{marker} 文本")));
        }
        for other in [
            "", ".", ")", "12", "1234.", "0000)", "1a.", "３.", "٣)", "1。", "x1.", "🙂",
        ] {
            assert!(!is_list_item(other), "{other}");
        }
        let mut lines = vec![l("Short", 0.9, 0.3), l("123) item", 0.84, 0.8)];
        assert_eq!(merge_recognized(lines.clone()), "Short\n123) item");
        lines[1].text = format!("1234) {}", "word ".repeat(1024));
        let expected = format!("Short {}", lines[1].text.trim());
        assert_eq!(merge_recognized(lines), expected);
    }

    #[test]
    fn short_line_breaks_use_the_trimmed_boundary_characters() {
        for (suffix, separator) in [
            (".", "\n"),
            ("!", "\n"),
            ("?", "\n"),
            (":", "\n"),
            ("\"", "\n"),
            ("”", "\n"),
            ("。", " "),
            ("：", " "),
            ("’", " "),
            (".\u{301}", " "),
            ("", " "),
        ] {
            let title = format!("Title{suffix}");
            let expected = format!("{title}{separator}next");
            let lines = vec![
                l(&format!("{title}\u{a0}"), 0.90, 0.3),
                l("next", 0.84, 0.8),
            ];
            assert_eq!(merge_recognized(lines.clone()), expected);
            assert_eq!(merge_subtitle(lines), expected);
        }
    }

    #[test]
    fn short_line_punctuation_follows_the_immediate_observation() {
        let mut lines = vec![l(" Title.”\u{3000}", 0.9, 0.3), l("next", 0.84, 0.8)];
        assert_eq!(merge_recognized(lines.clone()), "Title.”\nnext");
        lines[1].y = 0.78;
        lines.insert(1, l("\t\u{a0}", 0.84, 0.3));
        assert_eq!(merge_recognized(lines.clone()), "Title.” next");
        assert_eq!(merge_subtitle(lines), "Title.” next");
    }

    #[test]
    fn sparse_lf_search_matches_byte_positions() {
        // 0x0b 与 LF 异或为 1。逐个覆盖多块、短尾和命中后连续借位。
        for len in 0..=132 {
            let mut bytes = vec![0x0b; len];
            assert_eq!(find_sparse_lf(&bytes), None);
            for i in (0..len).rev() {
                bytes[i] = b'\n';
                assert_eq!(find_sparse_lf(&bytes), Some(i));
                bytes[i] = 0x0b;
            }
        }
        for byte in u8::MIN..=u8::MAX {
            let mut bytes = [byte; 129];
            bytes[63] = b'\n';
            bytes[95] = b'\n';
            assert_eq!(
                find_sparse_lf(&bytes),
                bytes.iter().position(|&b| b == b'\n')
            );
        }
    }

    #[test]
    fn subtitle_pair_search_matches_byte_windows() {
        // 枚举块内 LF 的全部位置组合。0x0b 与 LF 异或为 1，覆盖借位情形。
        for mask in 0..(1 << 17) {
            let mut bytes = [0x0b; 17];
            for (i, byte) in bytes.iter_mut().enumerate() {
                if mask & (1 << i) != 0 {
                    *byte = b'\n';
                }
            }
            assert_eq!(
                find_break_pair(&bytes),
                bytes.windows(2).position(|pair| pair == b"\n\n")
            );
        }
        for i in 0..=62 {
            let mut bytes = [0x8a; 64];
            bytes[i] = b'\n';
            assert_eq!(find_break_pair(&bytes), None);
            bytes[i + 1] = b'\n';
            assert_eq!(find_break_pair(&bytes), Some(i));
        }
    }

    #[test]
    fn subtitle_pair_filter_keeps_every_start_and_short_tail() {
        // 首个精确窗口、各个 32 字节块和不足一块的尾部都保留跨界起点。
        for len in 1..=162 {
            let mut bytes = vec![0x0b; len];
            assert_eq!(find_break_pair(&bytes), None);
            for i in 0..len - 1 {
                bytes[i..i + 2].fill(b'\n');
                assert_eq!(find_break_pair(&bytes), Some(i), "len={len}, i={i}");
                bytes[i..i + 2].fill(0x0b);
            }
        }
    }

    #[test]
    fn subtitle_pair_filter_confirms_control_bytes_before_a_later_pair() {
        // 穷举块末两字节。即使按位或不大于 LF，也必须精确核对，并保留后面的真命中。
        let mut bytes = [b'x'; 131];
        bytes[128..130].fill(b'\n');
        for word in u16::MIN..=u16::MAX {
            let pair = word.to_le_bytes();
            bytes[63..65].copy_from_slice(&pair);
            let expected = if pair == *b"\n\n" { 63 } else { 128 };
            assert_eq!(find_break_pair(&bytes), Some(expected), "{pair:?}");
        }
    }

    #[test]
    fn subtitle_checks_for_a_fifth_pair_after_mixed_line_endings() {
        for len in [1, 6, 7, 12, 13, 19, 26, 256] {
            let body = "字\r\n".repeat(len);
            for ending in [
                "尾",
                "\n尾",
                "\0\n\u{8}尾",
                "\t\t🙂\n\n\n尾",
                "\n\n文\n\n末",
            ] {
                let raw = format!("甲\n\n乙\n\n三\n\n四\n\n{body}{ending}");
                let expected = raw.replace("\n\n", "\n");
                assert_eq!(collapse_subtitle_breaks(raw), expected);
            }
        }
    }

    #[test]
    fn subtitle_pairs_across_sparse_gaps_blocks_and_utf8() {
        for gap in [0, 1, 13, 14, 15, 16, 29, 30, 126, 127, 128, 129, 512] {
            for run in 1..=6 {
                let middle = "x".repeat(gap);
                let breaks = "\n".repeat(run);
                for raw in [
                    format!("字\n{middle}{breaks}🙂"),
                    format!("a\n{middle}\n{middle}{breaks}かな\r\n\n尾"),
                    format!("é{breaks}{middle}\n{middle}\n한글"),
                    format!("文\n中{middle}{breaks}\u{b}字\n\n\n末"),
                ] {
                    let expected = raw.replace("\n\n", "\n");
                    assert_eq!(merge_subtitle(vec![l(&raw, 0.9, 0.8)]), expected);
                }
            }
        }
    }

    #[test]
    fn subtitle_breaks_match_non_overlapping_replacement() {
        // Exhaust all runs and separations in 10 positions with multibyte neighbors.
        for mask in 0..1024 {
            let raw: String = (0..10)
                .map(|i| if mask & (1 << i) == 0 { '文' } else { '\n' })
                .collect();
            let expected = raw.replace("\n\n", "\n");
            assert_eq!(collapse_subtitle_breaks(raw), expected);
        }
        for raw in ["🙂\n字幕", "日\n\n한글", "a\n\n\nb", "a\r\n\nb"] {
            let text = raw.to_owned();
            let allocation = text.as_ptr();
            let result = collapse_subtitle_breaks(text);
            assert_eq!(result, raw.replace("\n\n", "\n"));
            assert_eq!(result.as_ptr(), allocation);
        }
    }

    #[test]
    fn subtitle_reuses_storage_for_two_pairs_with_a_short_suffix() {
        for raw in [
            "a\n\n\n\nb",
            "第一行\n\n第二行\n\n\nend",
            "A\r\n\nB\n\nC\nD",
            "🙂\n\n甲\n乙\n\nかな",
        ] {
            let line = l(raw, 0.9, 0.8);
            let allocation = line.text.as_ptr();
            let result = merge_subtitle(vec![line]);
            assert_eq!(result, raw.replace("\n\n", "\n"));
            assert_eq!(result.as_ptr(), allocation);
        }
    }

    #[test]
    fn subtitle_keeps_the_next_lf_after_a_long_gap() {
        // 最后一对也计入待查区间，125/126/127 字节正文分别对应 127/128/129。
        for len in [125, 126, 127, 128, 129, 1024, 4096] {
            let middle = "字".repeat(len / 3) + &"x".repeat(len % 3);
            for ending in ["\n尾", "\n\n尾", "\n间\n\n尾", "\n\n\n\n尾", "\r\n\n尾"] {
                let raw = format!("🙂\n引\n\n{middle}{ending}");
                let allocation = raw.as_ptr();
                let pairs = raw.matches("\n\n").count();
                let expected = raw.replace("\n\n", "\n");
                let result = collapse_subtitle_breaks(raw);
                assert_eq!(result, expected, "gap={len}, ending={ending:?}");
                // 长间隔不计入第二对之后的后缀长度。
                if pairs <= 2 {
                    assert_eq!(result.as_ptr(), allocation);
                }
            }
        }
    }

    #[test]
    fn subtitle_excludes_the_first_gap_from_the_move_bound() {
        // 间隔加上 8 个 LF 正好达到 128 字节时即可跳过长间隔。
        // 后四对的后缀总长为 12 + 4 * tail，不含首段之后的正文。
        for len in [120, 121, 127, 128, 1024, 4096] {
            let gap = "文".repeat(len / 3) + &"x".repeat(len % 3);
            for (tail, reuse) in [(3, true), (125, true), (126, false)] {
                let raw = format!("甲\n\n\n{gap}{}{}尾", "\n".repeat(8), "y".repeat(tail - 3));
                let allocation = raw.as_ptr();
                let expected = raw.replace("\n\n", "\n");
                let result = collapse_subtitle_breaks(raw);
                assert_eq!(result, expected);
                assert_eq!(result.as_ptr() == allocation, reuse, "{len}, {tail}");
            }
        }
    }

    #[test]
    fn subtitle_keeps_isolated_lfs_before_the_last_pairs() {
        for gap in ["字".to_owned(), "🙂".repeat(256)] {
            for rest in ["\n", "\n\n", "\n\n\n", "\n孤\n\n", "\n\n\r\n\n\n"] {
                for tail in [1, 512, 513] {
                    let raw = format!("A\n\n{gap}{rest}{}", "y".repeat(tail));
                    let expected = raw.replace("\n\n", "\n");
                    let result = collapse_subtitle_breaks(raw);
                    assert_eq!(result, expected, "{rest:?}, {tail}");
                }
            }
        }
    }

    #[test]
    fn subtitle_preserves_later_pairs_across_the_move_limit() {
        for len in [511, 512, 513, 4096] {
            for ending in ["文", "\n\n文", "\n\n\n\n文"] {
                let suffix = "x".repeat(len - ending.len()) + ending;
                let raw = format!("🙂\n\n二\n\n{suffix}");
                let expected = raw.replace("\n\n", "\n");
                let allocation = raw.as_ptr();
                let result = collapse_subtitle_breaks(raw);
                assert_eq!(result, expected);
                if len <= 512 && ending == "文" {
                    assert_eq!(result.as_ptr(), allocation);
                }
            }
        }
    }

    #[test]
    fn subtitle_three_pairs_share_the_move_budget() {
        // 第二对之后有 gap + 2 + tail 字节，第三对之后还有 tail 字节。
        for (gap, tail) in [(1, 254), (2, 254), (3, 254), (508, 1), (509, 1)] {
            let raw = format!("甲\n\n乙\n\n{}\n\n{}", "x".repeat(gap), "y".repeat(tail));
            let allocation = raw.as_ptr();
            let expected = raw.replace("\n\n", "\n");
            let result = collapse_subtitle_breaks(raw);
            assert_eq!(result, expected);
            assert_eq!(result.as_ptr() == allocation, gap + 2 + 2 * tail <= 512);
        }
        for raw in [
            "甲\n\n\n\n\n\n乙",
            "🙂\n\n二\n\n三\r\n\n文\n末",
            "a\n\nb\n\nc\n\n\nd",
        ] {
            let line = l(raw, 0.9, 0.8);
            let allocation = line.text.as_ptr();
            let result = merge_subtitle(vec![line]);
            assert_eq!(result, raw.replace("\n\n", "\n"));
            assert_eq!(result.as_ptr(), allocation);
        }
    }

    #[test]
    fn subtitle_four_pairs_share_the_move_budget() {
        // 后三段后缀共 (gap + 5 + tail) + (3 + tail) + tail 字节。
        for (gap, tail) in [(2, 167), (3, 167), (4, 167), (500, 1), (501, 1), (502, 1)] {
            let raw = format!(
                "甲\n\n乙\n\n{}\n\nz\n\n{}",
                "x".repeat(gap),
                "y".repeat(tail)
            );
            let allocation = raw.as_ptr();
            let expected = raw.replace("\n\n", "\n");
            let result = collapse_subtitle_breaks(raw);
            assert_eq!(result, expected);
            assert_eq!(result.as_ptr() == allocation, gap + 8 + 3 * tail <= 512);
        }
    }

    #[test]
    fn subtitle_short_suffix_reuses_storage_across_many_pairs() {
        // 首段之后的 47 字节包括最后一个 LF 之后的正文。前缀不计入。
        for prefix in ["🙂\n引".to_owned(), "字".repeat(1024)] {
            for middle in [
                "a\n\n".repeat(4),
                "\r".to_owned() + &"\n".repeat(46),
                "字".to_owned() + &"\n".repeat(21) + "\r" + &"\n".repeat(21),
                "🙂\n\n\n\n\n孤\n\r\n\n文\n\n\n末\n".to_owned(),
            ] {
                for len in [47, 48, 49] {
                    let tail = "x".repeat(len - middle.len());
                    let raw = format!("{prefix}\n\n{middle}{tail}");
                    let allocation = raw.as_ptr();
                    let expected = raw.replace("\n\n", "\n");
                    let result = collapse_subtitle_breaks(raw);
                    assert_eq!(result, expected, "len={len}");
                    if len == SHORT_SUFFIX_BYTES {
                        assert_eq!(result.as_ptr(), allocation);
                    }
                }
            }
        }
    }

    #[test]
    fn subtitle_uses_the_last_lf_to_bound_repeated_moves() {
        // 同为 48 字节，18 对和 19 对的搬移量上界分别为 504 和 513 字节。
        // 4 对紧接在首字节之后时，125 字节正文恰好用完 512 字节预算。
        for (middle, tail, reuse) in [
            ("x\n\n".repeat(4), 36, true),
            (format!("\r{}", "\n".repeat(36)), 11, true),
            (format!("\r{}", "\n".repeat(38)), 9, false),
            (format!("x{}", "\n".repeat(8)), 125, true),
            (format!("x{}", "\n".repeat(8)), 126, false),
        ] {
            let raw = format!("🙂\n\n{middle}{}尾", "y".repeat(tail - "尾".len()));
            let allocation = raw.as_ptr();
            let expected = raw.replace("\n\n", "\n");
            let result = collapse_subtitle_breaks(raw);
            assert_eq!(result, expected);
            assert_eq!(result.as_ptr() == allocation, reuse, "{middle:?}, {tail}");
        }
    }

    #[test]
    fn subtitle_collapses_one_run_without_allocating() {
        for len in [
            4, 5, 6, 7, 10, 11, 47, 48, 127, 128, 129, 255, 256, 257, 4097,
        ] {
            let raw = format!("始\n🙂\r{}{}", "\n".repeat(len), "終".repeat(512));
            let allocation = raw.as_ptr();
            let expected = raw.replace("\n\n", "\n");
            let result = collapse_subtitle_breaks(raw);
            assert_eq!(result, expected, "len={len}");
            assert_eq!(result.as_ptr(), allocation);
        }
    }

    #[test]
    fn subtitle_leading_run_keeps_later_pairs_across_the_move_limit() {
        for run in [3, 4, 18, 19, 20, 35, 256, 257] {
            for tail in [511, 512, 513] {
                for rest in ["", "\n\n末", "\n\n二\n\n三\n\n四\n\n五"] {
                    let raw = format!(
                        "頭\n🙂{}{}\n\n{}{rest}",
                        "\n".repeat(run),
                        "字".repeat(64),
                        "x".repeat(tail)
                    );
                    let allocation = raw.as_ptr();
                    let expected = raw.replace("\n\n", "\n");
                    let result = collapse_subtitle_breaks(raw);
                    assert_eq!(result, expected, "run={run}, tail={tail}");
                    if rest.is_empty() && tail <= MAX_EXTRA_MOVE_BYTES {
                        assert_eq!(result.as_ptr(), allocation);
                    }
                }
            }
        }
    }

    #[test]
    fn subtitle_fallback_keeps_run_parity_across_lookahead() {
        // 第四个额外配对可能正好落在长段的开头或段内，后面还有其他段。
        for prefix in 0..=3 {
            for n in [7, 8, 9, 15, 16, 17, 22, 23, 24, 255, 256, 257] {
                let raw = format!(
                    "A\n\n{}字{}\r{}🙂\n\n尾",
                    "乙\n\n".repeat(prefix),
                    "\n".repeat(n),
                    "\n".repeat(63)
                );
                let expected = raw.replace("\n\n", "\n");
                assert_eq!(collapse_subtitle_breaks(raw), expected, "{prefix}, {n}");
            }
        }
    }

    #[test]
    fn subtitle_run_end_matches_every_partial_block() {
        for first in 0..16 {
            for n in 2..=98 {
                let end = first + n;
                let mut bytes = vec![b'\n'; end + 17];
                // 重叠的尾块不能读到段前的正文。
                bytes[..first].fill(b'x');
                for byte in [0, 0x0b, 0x8a, 0xf0] {
                    bytes[end] = byte;
                    // 尾长为零时整个切片在 LF 处结束，否则首个不同字节即段尾。
                    for tail in 0..=17 {
                        let slice = &bytes[..end + tail];
                        assert_eq!(
                            break_run_removal(slice, first),
                            (end - n / 2, end),
                            "{first}, {n}, {byte}, {tail}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn subtitle_copy_keeps_pairs_across_the_exact_window() {
        // 第五对进入复制路径。窗口末端可位于 UTF-8 字符内，也可恰好隔开两个 LF。
        for len in 29..=67 {
            let gap = "🙂".repeat(len / 4) + &"x".repeat(len % 4);
            for rest in ["\n尾", "\n\n尾", "\r\n\n文", "\n\n\n字\n\n末"] {
                let raw = format!("{}{gap}{rest}", "甲\n\n".repeat(5));
                let expected = raw.replace("\n\n", "\n");
                assert_eq!(collapse_subtitle_breaks(raw), expected, "{len}, {rest:?}");
            }
        }
    }

    #[test]
    fn subtitle_keeps_fifth_and_later_pairs_across_gaps() {
        for len in [0, 7, 8, 9, 14, 15, 16, 125, 126, 127, 128, 129, 4096] {
            let gap = "字".repeat(len / 3) + &"x".repeat(len % 3);
            for rest in [
                "\n尾",
                "\n\n尾",
                "\n孤\n\n尾",
                "\r\n\n文\n\n末",
                "\n\n\n\n\n尾",
            ] {
                let raw = format!("🙂\n\n二\n\n三\n\n四\n\n{gap}{rest}");
                let expected = raw.replace("\n\n", "\n");
                assert_eq!(collapse_subtitle_breaks(raw), expected, "{len}, {rest:?}");
            }
        }
        for run in [7, 8, 9, 10, 15, 16, 17, 128, 255, 256, 257] {
            let raw = format!("簡{}繁", "\n".repeat(run));
            let expected = raw.replace("\n\n", "\n");
            assert_eq!(collapse_subtitle_breaks(raw), expected, "run={run}");
        }
    }

    #[test]
    fn subtitle_keeps_later_pairs_after_the_second_gap() {
        for len in [0, 124, 125, 126, 127, 128, 129, 512, 4096] {
            let gap = "文".repeat(len / 3) + &"x".repeat(len % 3);
            for rest in [
                "\n尾",
                "\n\n尾",
                "\n孤\n\n尾",
                "\n\n中\n\n尾",
                "\n\n\n\n\n\n尾",
            ] {
                let raw = format!("🙂\n\n二\n\n{gap}{rest}");
                let expected = raw.replace("\n\n", "\n");
                assert_eq!(collapse_subtitle_breaks(raw), expected, "{len}, {rest:?}");
            }
        }
    }

    #[test]
    fn subtitle_collapses_pairs_even_inside_an_observation() {
        for raw in [
            "a\nb",
            "a\n\nb",
            "a\n\n\nb",
            "a\n\n\n\nb",
            " \n\n ",
            "x\r\n\ny",
        ] {
            let lines = vec![l(raw, 0.9, 0.7)];
            let expected = merge(&lines).replace("\n\n", "\n");
            assert_eq!(merge_subtitle(lines), expected);
        }
        let line = l("未换行的字幕", 0.9, 0.7);
        let allocation = line.text.as_ptr();
        let text = merge_subtitle(vec![line]);
        assert_eq!(text.as_ptr(), allocation);

        let lines = vec![l("a\n\nb", 0.9, 0.8), l("c\n\n\nd", 0.5, 0.8)];
        assert_eq!(merge_subtitle(lines), "a\nb\nc\n\nd");
    }

    #[test]
    fn recognized_handles_invalid_heights_and_many_fragments() {
        let mut lines: Vec<_> = (0..5000)
            .map(|i| l("word", 0.9 - i as f64 * 0.06, 0.8))
            .collect();
        lines[0].h = f64::NAN;
        lines[1].h = f64::INFINITY;
        lines[2].h = -0.0;
        assert_eq!(merge_recognized(lines).split_whitespace().count(), 5000);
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
    fn script_utf8_boundaries_and_mixed_thresholds() {
        use ScriptKind::*;
        for (text, kind) in [
            ("\u{4dff}", Latin),
            ("\u{4e00}\u{4fff}\u{5000}\u{9fff}", Chinese),
            ("\u{a000}", Latin),
            ("\u{3400}\u{4dbf}\u{f900}\u{faff}", Chinese),
            ("中英混排的示例（ABC）。🦀", Chinese), // 7/10
            ("中英混排的示例（ABC）。é", Mixed),
            ("中英混 ABCdéΩЖ", Latin), // 3/10
            ("中英混 ABCdéΩ", Mixed),
            ("가中あ", Japanese),
            ("中\u{31ff}한", Japanese),
            ("汉字한", Korean),
        ] {
            assert_eq!(detect_dominant_script(text), kind, "{text:?}");
            let expected = if kind == Chinese { "en" } else { "zh-CN" };
            assert_eq!(resolve_target_lang(text, "auto"), expected, "{text:?}");
            assert_eq!(resolve_target_lang(text, "ja"), "ja");
        }
    }

    #[test]
    fn script_counts_han_runs_without_skipping_interruptions() {
        use ScriptKind::*;
        // 六个汉字加 ABC，只有插入的字符也算汉字才恰好达到 70%。
        for pos in 0..=6 {
            for (c, expected) in [
                ('\u{4dff}', Mixed), ('\u{4e00}', Chinese), ('\u{4fff}', Chinese),
                ('\u{5000}', Chinese), ('\u{9fff}', Chinese), ('\u{a000}', Mixed),
                ('a', Mixed), ('é', Mixed), ('。', Mixed), ('🦀', Mixed),
                ('한', Korean), ('あ', Japanese),
            ] {
                let mut text = String::from("汉汉汉汉汉汉ABC");
                text.insert(pos * '汉'.len_utf8(), c);
                assert_eq!(detect_dominant_script(&text), expected, "{text:?}");
            }
        }
        assert_eq!(detect_dominant_script("한合成文本合成文本の"), Japanese);
    }

    #[test]
    fn script_skips_only_non_letters_in_punctuation_ranges() {
        let mut text = String::from("中英混排的示例ABC");
        for c in ('\u{2000}'..='\u{206F}').chain('\u{3000}'..='\u{3002}').chain('\u{FF01}'..='\u{FF20}') {
            assert!(!c.is_alphabetic(), "{c:?}");
            text.push(c);
        }
        assert_eq!(detect_dominant_script(&text), ScriptKind::Chinese);
        text.push('Ａ'); // U+FF21
        assert_eq!(detect_dominant_script(&text), ScriptKind::Mixed);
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
