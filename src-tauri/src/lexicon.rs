//! 遇见本：你查过的每个词都会住进这里。
//! 之后它每一次出现在你的屏幕上（网页、视频字幕、PDF、游戏……），Glance 都会认出来，
//! 记下「第几次遇见」和遇见时的那句话——你的屏幕就是你的课本。
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

const MAX_SIGHTINGS: usize = 6;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Sighting {
    pub sentence: String,
    pub app: String,
    pub ts: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Entry {
    pub word: String,
    /// 一句话释义（列表里展示）
    pub gloss: String,
    /// 模型给出的完整词典内容
    pub definition: String,
    /// 在屏幕上遇见的次数（含第一次查询）
    pub encounters: u32,
    pub added: u64,
    pub last_seen: u64,
    pub sightings: Vec<Sighting>,
    /// 回响（间隔复习）阶段，0..=INTERVALS.len()
    pub stage: u8,
    /// 下次该回响的时间（秒）
    pub due: u64,
    /// 主动复习次数
    pub reviews: u32,
    /// 被真实遇见「顺便复习」的次数
    pub echoes: u32,
}

/// 回响间隔（天）：1, 2, 4, 7, 15, 30, 60, 120
const INTERVALS: [u64; 8] = [1, 2, 4, 7, 15, 30, 60, 120];
const DAY: u64 = 86_400;

fn interval(stage: u8) -> u64 {
    INTERVALS[(stage as usize).min(INTERVALS.len() - 1)] * DAY
}

impl Entry {
    pub fn mastered(&self) -> bool {
        self.stage as usize >= INTERVALS.len()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Hit {
    pub word: String,
    pub gloss: String,
    pub encounters: u32,
    /// 这次遇见恰好赶在快忘的时候：算作一次自然复习
    pub echoed: bool,
}

#[derive(Default)]
pub struct Lexicon {
    entries: HashMap<String, Entry>,
    path: PathBuf,
    persist: bool,
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/lexicon.json")
}

pub fn key(word: &str) -> String {
    word.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// 简易词形还原：jumps/jumped/jumping → jump，studies → study，running → run
fn candidates(t: &str) -> Vec<String> {
    let mut v = vec![t.to_string()];
    let strip = |s: &str| t.strip_suffix(s).filter(|r| r.len() >= 3).map(str::to_string);
    for s in ["s", "es", "ed", "d", "ing", "ly", "er", "est", "'s"] {
        if let Some(r) = strip(s) {
            v.push(r);
        }
    }
    for s in ["ies", "ied", "ier", "iest", "ily"] {
        if let Some(r) = strip(s) {
            v.push(format!("{r}y"));
        }
    }
    for s in ["ing", "ed", "er", "est"] {
        if let Some(r) = strip(s) {
            v.push(format!("{r}e"));
            let b = r.as_bytes();
            if b.len() >= 2 && b[b.len() - 1] == b[b.len() - 2] {
                v.push(r[..r.len() - 1].to_string());
            }
        }
    }
    v
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !(c.is_ascii_alphabetic() || c == '\''))
        .map(|w| w.trim_matches('\''))
        .filter(|w| w.len() >= 2)
}

fn sentence_with(text: &str, surface: &str) -> String {
    let needle = surface.to_lowercase();
    let s = text
        .split_inclusive(['.', '!', '?', '\n'])
        .find(|s| s.to_lowercase().contains(&needle))
        .unwrap_or(text)
        .trim();
    truncate(s, 220)
}

fn truncate(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(n).collect::<String>())
    }
}

/// 从词典输出里提炼一句话释义：优先「语境」行，否则第一条词性释义
pub fn extract_gloss(def: &str) -> String {
    for line in def.lines().map(str::trim).filter(|l| !l.is_empty()).skip(1) {
        let l = line
            .trim_start_matches(['【', '['])
            .trim_start_matches("语境")
            .trim_start_matches(['】', ']', '：', ':', ' ']);
        if l.is_empty() {
            continue;
        }
        if let Some(idx) = l.find(". ") {
            if idx <= 6 && l[..idx].chars().all(|c| c.is_ascii_alphabetic() || c == '/') {
                return truncate(l[idx + 2..].trim(), 30);
            }
        }
        return truncate(l, 30);
    }
    String::new()
}

impl Lexicon {
    pub fn load() -> Self {
        Self::load_at(path())
    }

    fn load_at(p: PathBuf) -> Self {
        // 损坏文件改名留档后从空遇见本重新开始
        let (list, _backup) = crate::storage::load_json_or_backup::<Vec<Entry>>(&p);
        let entries = list.into_iter().map(|e| (key(&e.word), e)).collect();
        Self { entries, path: p, persist: true }
    }

    fn save(&self) {
        if !self.persist {
            return;
        }
        let list: Vec<&Entry> = self.entries.values().collect();
        if let Ok(json) = serde_json::to_vec(&list) {
            let _ = crate::storage::atomic_write(&self.path, &json, true);
        }
    }

    pub fn list(&self) -> Vec<Entry> {
        let mut v: Vec<Entry> = self.entries.values().cloned().collect();
        v.sort_by_key(|e| std::cmp::Reverse(e.last_seen));
        v
    }

    pub fn remove(&mut self, word: &str) {
        if self.entries.remove(&key(word)).is_some() {
            self.save();
        }
    }

    /// 查词后收进遇见本。返回 (词, 遇见次数, 是否新词)
    pub fn add(&mut self, word: &str, definition: &str, context: Option<&str>, app: &str) -> Option<(String, u32, bool)> {
        let k = key(word);
        if k.is_empty() || !crate::textproc::looks_like_term(&k) || definition.trim().is_empty() {
            return None;
        }
        let t = now();
        let gloss = extract_gloss(definition);
        let is_new = !self.entries.contains_key(&k);
        let e = self.entries.entry(k.clone()).or_insert_with(|| Entry {
            word: k.clone(),
            encounters: 1,
            added: t,
            due: t + interval(0),
            ..Default::default()
        });
        e.definition = definition.trim().to_string();
        if !gloss.is_empty() {
            e.gloss = gloss;
        }
        e.last_seen = t;
        if let Some(c) = context.map(str::trim).filter(|c| !c.is_empty() && key(c) != k) {
            push_sighting(e, truncate(c, 220), app, t);
        }
        let out = (e.word.clone(), e.encounters, is_new);
        self.save();
        Some(out)
    }

    /// 在一段屏幕文字里找「老朋友」，每个词每次扫描最多 +1
    pub fn scan(&mut self, text: &str, app: &str) -> Vec<Hit> {
        if self.entries.is_empty() {
            return vec![];
        }
        let mut found: HashMap<String, String> = HashMap::new(); // key -> 原文中的写法
        for w in words(text) {
            let lw = w.to_lowercase();
            for c in candidates(&lw) {
                if self.entries.contains_key(&c) {
                    found.entry(c).or_insert_with(|| w.to_string());
                    break;
                }
            }
        }
        // 短语（如 take off）
        let norm = format!(" {} ", key(&text.replace(|c: char| !c.is_ascii_alphabetic() && c != '\'', " ")));
        let phrases: HashSet<&String> = self.entries.keys().filter(|k| k.contains(' ')).collect();
        for p in phrases {
            if norm.contains(&format!(" {p} ")) {
                found.entry(p.clone()).or_insert_with(|| p.clone());
            }
        }
        if found.is_empty() {
            return vec![];
        }
        let t = now();
        let mut hits = vec![];
        for (k, surface) in found {
            if let Some(e) = self.entries.get_mut(&k) {
                e.encounters += 1;
                e.last_seen = t;
                // 「真实遇见 = 自动复习」：快到期（或已过期）时在屏幕上又碰到它，等于复习了一次
                let echoed = !e.mastered() && t >= e.added + 3600 && e.due <= t + DAY / 2;
                if echoed {
                    e.stage += 1;
                    e.echoes += 1;
                    e.due = t + interval(e.stage);
                }
                let s = sentence_with(text, &surface);
                if key(&s) != k {
                    push_sighting(e, s, app, t);
                }
                hits.push(Hit { word: e.word.clone(), gloss: e.gloss.clone(), encounters: e.encounters, echoed });
            }
        }
        hits.sort_by_key(|h| std::cmp::Reverse(h.encounters));
        self.save();
        hits
    }

    /// 到期待回响的词（最早到期的在前）
    pub fn due(&self, limit: usize) -> Vec<Entry> {
        let t = now();
        let mut v: Vec<Entry> = self.entries.values().filter(|e| !e.mastered() && e.due <= t).cloned().collect();
        v.sort_by_key(|e| e.due);
        v.truncate(limit);
        v
    }

    pub fn due_count(&self) -> usize {
        let t = now();
        self.entries.values().filter(|e| !e.mastered() && e.due <= t).count()
    }

    /// 回响打分：记得 → 升一级；忘了 → 退回第 0 级，10 分钟后再来
    pub fn review(&mut self, word: &str, remembered: bool) -> Option<Entry> {
        let t = now();
        let e = self.entries.get_mut(&key(word))?;
        e.reviews += 1;
        if remembered {
            e.stage = (e.stage + 1).min(INTERVALS.len() as u8);
            e.due = t + interval(e.stage);
        } else {
            e.stage = 0;
            e.due = t + 600;
        }
        let out = e.clone();
        self.save();
        Some(out)
    }

    pub fn words(&self) -> Vec<String> {
        self.entries.keys().cloned().collect()
    }

    /// 导出 CSV（UTF-8 BOM，RFC 4180 引用 + 公式注入防护，Excel / Anki 可直接导入）
    pub fn export_csv(&self, path: &std::path::Path) -> std::io::Result<()> {
        let mut out = String::from("\u{feff}word,meaning,encounters,context,app,definition\n");
        for e in self.list() {
            let (ctx, app) = e
                .sightings
                .last()
                .map(|s| (s.sentence.as_str(), s.app.as_str()))
                .unwrap_or(("", ""));
            out.push_str(&format!(
                "{},{},{},{},{},{}\n",
                csv_cell(&e.word),
                csv_cell(&e.gloss),
                e.encounters,
                csv_cell(ctx),
                csv_cell(app),
                csv_cell(&e.definition)
            ));
        }
        crate::storage::atomic_write(path, out.as_bytes(), false)
    }
}

/// RFC 4180：字段一律加引号，内部 `"` 变 `""`，逗号/换行留在引号里原样输出；
/// 公式注入防护：以 `=`、`+`、`-`、`@`、`\t`、`\r` 开头的字段在引号内前缀 `'`，
/// 表格软件打开时不会被当成公式执行。
fn csv_cell(s: &str) -> String {
    let mut body = s.replace('"', "\"\"");
    if matches!(body.chars().next(), Some('=' | '+' | '-' | '@' | '\t' | '\r')) {
        body.insert(0, '\'');
    }
    format!("\"{body}\"")
}

fn push_sighting(e: &mut Entry, sentence: String, app: &str, ts: u64) {
    if e.sightings.last().map(|s| s.sentence == sentence).unwrap_or(false) {
        return;
    }
    e.sightings.push(Sighting { sentence, app: app.to_string(), ts });
    if e.sightings.len() > MAX_SIGHTINGS {
        let drop = e.sightings.len() - MAX_SIGHTINGS;
        e.sightings.drain(..drop);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lex() -> Lexicon {
        Lexicon { entries: HashMap::new(), path: PathBuf::new(), persist: false }
    }
    #[test]
    fn add_then_meet_again() {
        let mut l = lex();
        l.add("ubiquitous", "ubiquitous /juːˈbɪkwɪtəs/\nadj. 无处不在的", None, "Safari").unwrap();
        l.add("study", "study\nv. 学习", None, "Safari").unwrap();
        l.add("take off", "take off\nphr. 起飞", None, "Safari").unwrap();
        let hits = l.scan("Phones are Ubiquitous now. She studies hard. Planes take off.", "YouTube");
        let mut w: Vec<_> = hits.iter().map(|h| h.word.as_str()).collect();
        w.sort();
        assert_eq!(w, vec!["study", "take off", "ubiquitous"]);
        assert!(hits.iter().all(|h| h.encounters == 2));
        let e = &l.entries["ubiquitous"];
        assert_eq!(e.sightings.last().unwrap().sentence, "Phones are Ubiquitous now.");
        assert_eq!(e.gloss, "无处不在的");
    }
    #[test]
    fn gloss_prefers_context_line() {
        assert_eq!(extract_gloss("run /rʌn/\n【语境】经营（公司）\nv. 跑"), "经营（公司）");
    }
    #[test]
    fn echo_and_review() {
        let mut l = lex();
        l.add("leverage", "leverage\nv. 利用", None, "Safari").unwrap();
        // 刚加的词：不算自然复习
        assert!(!l.scan("We leverage AI.", "X")[0].echoed);
        let e = l.entries.get_mut("leverage").unwrap();
        e.added -= 2 * DAY;
        e.due = now() - 10;
        assert_eq!(l.due_count(), 1);
        let h = l.scan("They leveraged it.", "YouTube");
        assert!(h[0].echoed);
        assert_eq!(l.due_count(), 0);
        assert_eq!(l.entries["leverage"].stage, 1);
        let r = l.review("leverage", false).unwrap();
        assert_eq!(r.stage, 0);
        let r = l.review("leverage", true).unwrap();
        assert_eq!(r.stage, 1);
        assert!(r.due >= now() + 2 * DAY - 5);
    }
    #[test]
    fn lemmas() {
        assert!(candidates("running").contains(&"run".to_string()));
        assert!(candidates("hoped").contains(&"hope".to_string()));
    }

    fn tmp_csv(name: &str) -> PathBuf {
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "glance-csv-test-{}-{}-{name}.csv",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ))
    }

    fn entry(word: &str, gloss: &str, definition: &str) -> Entry {
        Entry {
            word: word.into(),
            gloss: gloss.into(),
            definition: definition.into(),
            encounters: 3,
            sightings: vec![Sighting { sentence: "see it, here".into(), app: "Safari".into(), ts: 1 }],
            ..Default::default()
        }
    }

    #[test]
    fn csv_has_bom_and_rfc4180_quoting() {
        let mut l = lex();
        l.entries.insert("a".into(), entry("comma", "a, b \"quoted\"", "line1\nline2"));
        let p = tmp_csv("rfc");
        l.export_csv(&p).unwrap();
        let out = std::fs::read_to_string(&p).unwrap();
        let _ = std::fs::remove_file(&p);
        // Excel 打开中文需要 BOM
        assert!(out.starts_with('\u{feff}'), "missing BOM");
        assert!(out.starts_with("\u{feff}word,meaning,encounters,context,app,definition\n"));
        // 内部引号翻倍；逗号、换行留在引号字段里
        assert!(out.contains("\"a, b \"\"quoted\"\"\""), "{out}");
        assert!(out.contains("\"line1\nline2\""), "{out}");
        assert!(out.contains("\"see it, here\""), "{out}");
        assert!(out.contains("\"Safari\""), "{out}");
    }

    #[test]
    fn csv_neutralizes_formula_injection() {
        let mut l = lex();
        for (i, w) in ["=CMD|' /C calc'!A0", "+1+2", "-2+3", "@SUM(A1:A2)", "\t=1", "\r=2"].iter().enumerate() {
            l.entries.insert(i.to_string(), entry(w, "gloss", "def"));
        }
        let p = tmp_csv("inject");
        l.export_csv(&p).unwrap();
        let out = std::fs::read_to_string(&p).unwrap();
        let _ = std::fs::remove_file(&p);
        for cell in ["'=CMD", "'+1", "'-2", "'@SUM", "'\t=1", "'\r=2"] {
            assert!(out.contains(&format!("\"{cell}")), "missing neutralized cell {cell:?} in {out}");
        }
        // 行首字段不能以公式字符开头（引号内紧跟的是 '）
        for line in out.lines().skip(1) {
            assert!(!line.starts_with("\"=") && !line.starts_with("\"+") && !line.starts_with("\"-") && !line.starts_with("\"@"), "{line}");
        }
    }

    #[test]
    fn csv_mid_field_formula_chars_untouched() {
        // 只有字段首字符才触发注入防护，中间的 = 不加前缀
        assert_eq!(csv_cell("a=b"), "\"a=b\"");
        assert_eq!(csv_cell(""), "\"\"");
        assert_eq!(csv_cell("plain"), "\"plain\"");
        assert_eq!(csv_cell("=1"), "\"'=1\"");
        assert_eq!(csv_cell("  =1"), "\"  =1\""); // 前导空格后才是 =，原样（Excel 也不认）
    }
}
