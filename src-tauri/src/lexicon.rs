//! 遇见本：你查过的每个词都会住进这里。
//! 之后它每一次出现在你的屏幕上（网页、视频字幕、PDF、游戏……），Glance 都会认出来，
//! 记下「第几次遇见」和遇见时的那句话——你的屏幕就是你的课本。
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::time::{Duration, Instant};

const MAX_SIGHTINGS: usize = 6;
/// 每条词条最多 10 个标签、每个标签最多 24 字符
const MAX_TAGS: usize = 10;
const MAX_TAG_LEN: usize = 24;
/// scan 命中的落盘节流：距上次写盘不足这个间隔就只记脏标记，
/// 留给后台检查/隐藏窗口/退出时兜底，免得字幕镜每秒刷盘
const FLUSH_INTERVAL: Duration = Duration::from_secs(15);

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
    /// 你的笔记/助记（v0.6.3+，旧文件缺省为空）
    pub note: String,
    /// 标签：小写、去重、≤10 个、每个 ≤24 字符
    pub tags: Vec<String>,
    /// 星标收藏
    pub starred: bool,
    /// 已归档（掌握/搁置）：退出回响队列，屏幕上仍会被认出
    pub archived: bool,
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
    /// 有未落盘的变更（scan 命中走节流写盘，退出/隐藏时必须兜底）
    dirty: bool,
    /// 上次真正写盘的时刻；None 表示启动后还没写过
    last_flushed: Option<Instant>,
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
        Self { entries, path: p, persist: true, dirty: false, last_flushed: None }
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

    fn mark_dirty(&mut self) {
        self.dirty = true;
    }

    /// 距上次写盘 ≥ FLUSH_INTERVAL 才真正落盘；没到就只留脏标记。
    /// 返回是否真的写了盘（后台周期检查和 scan 节流都走这里）。
    pub fn flush_if_due(&mut self) -> bool {
        if !self.dirty {
            return false;
        }
        if self.last_flushed.is_some_and(|t| t.elapsed() < FLUSH_INTERVAL) {
            return false;
        }
        self.save();
        self.dirty = false;
        self.last_flushed = Some(Instant::now());
        true
    }

    /// 有脏数据就立刻写盘并清标记：用户编辑、隐藏窗口、字幕镜停止、
    /// 托盘退出与应用退出时调用，保证任何一次遇见都不会因节流丢掉。
    pub fn flush_now(&mut self) {
        if self.dirty {
            self.save();
            self.dirty = false;
        }
        self.last_flushed = Some(Instant::now());
    }

    /// 数据文件路径（导入备份前给现有数据留档用）
    pub fn file_path(&self) -> PathBuf {
        self.path.clone()
    }

    pub fn list(&self) -> Vec<Entry> {
        let mut v: Vec<Entry> = self.entries.values().cloned().collect();
        v.sort_by_key(|e| std::cmp::Reverse(e.last_seen));
        v
    }

    pub fn remove(&mut self, word: &str) {
        if self.entries.remove(&key(word)).is_some() {
            self.mark_dirty();
            self.flush_now();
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
        self.mark_dirty();
        self.flush_now();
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
        // 高频路径：只记脏标记，到节流间隔才真正写盘
        self.mark_dirty();
        self.flush_if_due();
        hits
    }

    /// 到期待回响的词（最早到期的在前）；已归档的词不参与回响
    pub fn due(&self, limit: usize) -> Vec<Entry> {
        let t = now();
        let mut v: Vec<Entry> = self.entries.values().filter(|e| !e.archived && !e.mastered() && e.due <= t).cloned().collect();
        v.sort_by_key(|e| e.due);
        v.truncate(limit);
        v
    }

    pub fn due_count(&self) -> usize {
        let t = now();
        self.entries.values().filter(|e| !e.archived && !e.mastered() && e.due <= t).count()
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
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    pub fn words(&self) -> Vec<String> {
        self.entries.keys().cloned().collect()
    }

    /// 用户编辑：释义/笔记/标签/星标/归档一次写全。词条不存在返回 None。
    pub fn update_entry(
        &mut self,
        word: &str,
        gloss: &str,
        note: &str,
        tags: &[String],
        starred: bool,
        archived: bool,
    ) -> Option<Entry> {
        let e = self.entries.get_mut(&key(word))?;
        e.gloss = gloss.trim().to_string();
        e.note = note.trim().to_string();
        e.tags = normalize_tags(tags);
        e.starred = starred;
        e.archived = archived;
        let out = e.clone();
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    /// 一键星标/取消星标，返回更新后的词条
    pub fn toggle_star(&mut self, word: &str) -> Option<Entry> {
        let e = self.entries.get_mut(&key(word))?;
        e.starred = !e.starred;
        let out = e.clone();
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    /// 一键归档/取消归档（归档即退出回响队列），返回更新后的词条
    pub fn toggle_archive(&mut self, word: &str) -> Option<Entry> {
        let e = self.entries.get_mut(&key(word))?;
        e.archived = !e.archived;
        let out = e.clone();
        self.mark_dirty();
        self.flush_now();
        Some(out)
    }

    /// 备份恢复：merge=true 并入（计数取大、遇见记录并集去重），false 整体替换。
    /// 返回 (新增词条数, 合并/覆盖的既有词条数)。
    pub fn import_entries(&mut self, list: Vec<Entry>, merge: bool) -> (usize, usize) {
        if !merge {
            self.entries.clear();
        }
        let (mut added, mut updated) = (0usize, 0usize);
        for mut e in list {
            let k = key(&e.word);
            if k.is_empty() {
                continue;
            }
            e.word = k.clone();
            e.tags = normalize_tags(&e.tags);
            e.note = e.note.trim().to_string();
            match self.entries.entry(k) {
                std::collections::hash_map::Entry::Vacant(v) => {
                    v.insert(e);
                    added += 1;
                }
                std::collections::hash_map::Entry::Occupied(mut o) => {
                    if merge {
                        merge_entry(o.get_mut(), e);
                    } else {
                        o.insert(e);
                    }
                    updated += 1;
                }
            }
        }
        self.mark_dirty();
        self.flush_now();
        (added, updated)
    }

    /// 导出 Anki 可直接导入的 TSV：正面 = 单词 + 挖空句，背面 = 释义 + 笔记 + #标签。
    /// 单元格内 Tab/回车清洗为空格、换行转 <br>，= + - @ 开头的字段前缀 ' 防公式注入。
    pub fn export_tsv(&self, path: &std::path::Path) -> std::io::Result<()> {
        let mut out = String::new();
        for e in self.list() {
            let mut front = e.word.clone();
            if let Some(s) = e.sightings.last() {
                front.push('\n');
                front.push_str(&cloze_blank(&s.sentence, &e.word));
            }
            let mut back = e.gloss.clone();
            if !e.note.is_empty() {
                back.push('\n');
                back.push_str(&e.note);
            }
            if !e.tags.is_empty() {
                back.push('\n');
                back.push_str(&e.tags.iter().map(|t| format!("#{t}")).collect::<Vec<_>>().join(" "));
            }
            out.push_str(&tsv_cell(&front));
            out.push('\t');
            out.push_str(&tsv_cell(&back));
            out.push('\n');
        }
        crate::storage::atomic_write(path, out.as_bytes(), false)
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

/// 标签规范化：trim、小写、去重（保序）、每个 ≤24 字符、每词 ≤10 条。
/// 与前端 helpers.js 的 parseTagsInput 口径一致。
pub fn normalize_tags(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t: String = t.trim().to_lowercase().chars().take(MAX_TAG_LEN).collect();
        if !t.is_empty() && !out.contains(&t) {
            out.push(t);
        }
        if out.len() >= MAX_TAGS {
            break;
        }
    }
    out
}

/// 并集合并一条词条：计数/进度取大，遇见记录按 (时间, 句子) 并集去重，
/// 标签并集、星标/归档取或，文本字段取较新的一侧，本地空字段用导入值补齐。
fn merge_entry(local: &mut Entry, inc: Entry) {
    let inc_newer = inc.last_seen > local.last_seen;
    if inc.added != 0 && (local.added == 0 || inc.added < local.added) {
        local.added = inc.added;
    }
    local.last_seen = local.last_seen.max(inc.last_seen);
    local.encounters = local.encounters.max(inc.encounters);
    local.reviews = local.reviews.max(inc.reviews);
    local.echoes = local.echoes.max(inc.echoes);
    local.stage = local.stage.max(inc.stage);
    local.due = local.due.max(inc.due);
    if (inc_newer && !inc.definition.is_empty()) || local.definition.is_empty() {
        local.definition = inc.definition;
    }
    if (inc_newer && !inc.gloss.is_empty()) || local.gloss.is_empty() {
        local.gloss = inc.gloss;
    }
    if local.note.is_empty() {
        local.note = inc.note;
    }
    let mut tags = local.tags.clone();
    tags.extend(inc.tags);
    local.tags = normalize_tags(&tags);
    local.starred |= inc.starred;
    local.archived |= inc.archived;
    let mut seen: HashSet<(u64, String)> =
        local.sightings.iter().map(|s| (s.ts, s.sentence.clone())).collect();
    for s in inc.sightings {
        if seen.insert((s.ts, s.sentence.clone())) {
            local.sightings.push(s);
        }
    }
    local.sightings.sort_by_key(|s| s.ts);
    if local.sightings.len() > MAX_SIGHTINGS {
        let drop = local.sightings.len() - MAX_SIGHTINGS;
        local.sightings.drain(..drop);
    }
}

/// 把句子里第一次出现的词挖空成 ______（ASCII 不区分大小写，找不到就原样返回）
fn cloze_blank(sentence: &str, word: &str) -> String {
    for i in 0..=sentence.len() {
        if let Some(seg) = sentence.get(i..i + word.len()) {
            if seg.eq_ignore_ascii_case(word) {
                return format!("{}______{}", &sentence[..i], &sentence[i + word.len()..]);
            }
        }
    }
    sentence.to_string()
}

/// TSV 单元格清洗：Tab/回车变空格、换行变 <br>（Anki 识别的换行标记），
/// 以 = + - @ 开头的单元格前缀 ' 防公式注入（与 CSV 口径一致）。
fn tsv_cell(s: &str) -> String {
    let mut body = s.replace(['\t', '\r'], " ").replace('\n', "<br>");
    if matches!(body.chars().next(), Some('=' | '+' | '-' | '@')) {
        body.insert(0, '\'');
    }
    body
}

/// 备份文件名时间戳：YYYYMMDD-HHMMSS（UTC，不引入 chrono 依赖）
pub fn timestamp_utc(ts: u64) -> String {
    // Howard Hinnant 的 civil-from-days 算法
    let days = (ts / DAY) as i64;
    let secs = ts % DAY;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let mut y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    if m <= 2 {
        y += 1;
    }
    format!("{y:04}{m:02}{d:02}-{:02}{:02}{:02}", secs / 3600, (secs % 3600) / 60, secs % 60)
}

/// 全量备份：遇见本 + 历史 + 脱敏设置（settings_safe 绝不携带任何密钥）
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct BackupBundle {
    pub app: String,
    pub version: String,
    pub exported_at: u64,
    pub lexicon: Vec<Entry>,
    pub history: Vec<crate::history::Record>,
    pub settings_safe: serde_json::Value,
}

/// 恢复备份的结果汇报
#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub lexicon_added: usize,
    pub lexicon_updated: usize,
    pub history_added: usize,
}

/// 解析备份文件：坏 JSON / 非 Glance 备份都干净报错，不碰任何现有数据
pub fn parse_backup(json: &str) -> Result<BackupBundle, String> {
    let b: BackupBundle =
        serde_json::from_str(json).map_err(|e| format!("备份文件不是有效的 JSON：{e}"))?;
    if !b.app.is_empty() && b.app != "Glance" {
        return Err("这不是 Glance 的备份文件".to_string());
    }
    Ok(b)
}

/// 递归剥离设置里的所有密钥字段：api_key / *key / *secret / *token / *password
/// 一律删除；hotkey_* 这类名字只含 "key" 子串、不以 key 结尾的字段不受影响。
/// 备份文件永不允许携带密钥。
pub fn strip_secrets(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Object(m) => {
            let doomed: Vec<String> = m
                .keys()
                .filter(|k| {
                    let n = k.to_lowercase().replace(['_', '-', ' '], "");
                    n == "key"
                        || n.ends_with("key")
                        || n.contains("apikey")
                        || n.contains("secret")
                        || n.contains("token")
                        || n.contains("password")
                })
                .cloned()
                .collect();
            for k in doomed {
                m.remove(&k);
            }
            for val in m.values_mut() {
                strip_secrets(val);
            }
        }
        serde_json::Value::Array(a) => {
            for val in a.iter_mut() {
                strip_secrets(val);
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lex() -> Lexicon {
        Lexicon { persist: false, ..Default::default() }
    }

    /// 落盘版遇见本：path 指到临时文件，persist=true，可观察真实写盘
    fn persisted_lex(name: &str) -> (Lexicon, PathBuf) {
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let p = std::env::temp_dir().join(format!(
            "glance-lex-test-{}-{}-{name}.json",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ));
        let _ = std::fs::remove_file(&p);
        (Lexicon { path: p.clone(), persist: true, ..Default::default() }, p)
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

    // ---------- v0.6.3：词条 v2 / 节流写盘 / 备份恢复 / TSV ----------

    #[test]
    fn legacy_entry_without_v2_fields_deserializes() {
        // v0.4–v0.6.2 的 lexicon.json 没有 note/tags/starred/archived
        let json = r#"[{
            "word":"leverage","gloss":"利用","definition":"leverage\nv. 利用",
            "encounters":3,"added":100,"last_seen":200,
            "sightings":[{"sentence":"s","app":"Safari","ts":150}],
            "stage":2,"due":300,"reviews":1,"echoes":0
        }]"#;
        let list: Vec<Entry> = serde_json::from_str(json).unwrap();
        let e = &list[0];
        assert_eq!(e.word, "leverage");
        assert_eq!(e.note, "");
        assert!(e.tags.is_empty());
        assert!(!e.starred);
        assert!(!e.archived);
        assert_eq!(e.stage, 2);
    }

    #[test]
    fn normalize_tags_rules() {
        let tags = normalize_tags(&[" Rust ".into(), "rust".into(), "编程".into(), "".into(), "   ".into()]);
        assert_eq!(tags, vec!["rust", "编程"]);
        // 单个标签最多 24 字符
        let n = normalize_tags(&["t".repeat(40)]);
        assert_eq!(n[0].chars().count(), MAX_TAG_LEN);
        // 每词最多 10 个
        let many: Vec<String> = (0..15).map(|i| format!("tag{i}")).collect();
        assert_eq!(normalize_tags(&many).len(), MAX_TAGS);
        // 空输入 → 空
        assert!(normalize_tags(&[]).is_empty());
    }

    #[test]
    fn update_and_toggles() {
        let mut l = lex();
        l.add("leverage", "leverage\nv. 利用", None, "Safari").unwrap();
        let e = l
            .update_entry("Leverage", "杠杆", "记法笔记", &["Finance".into(), " biz ".into()], true, false)
            .unwrap();
        assert_eq!(e.gloss, "杠杆");
        assert_eq!(e.note, "记法笔记");
        assert_eq!(e.tags, vec!["finance", "biz"]);
        assert!(e.starred && !e.archived);
        // 词不存在 → None，不造新词
        assert!(l.update_entry("ghost", "", "", &[], false, false).is_none());
        assert!(!l.entries.contains_key("ghost"));
        let e = l.toggle_star("leverage").unwrap();
        assert!(!e.starred);
        let e = l.toggle_archive("leverage").unwrap();
        assert!(e.archived);
        let e = l.toggle_archive("leverage").unwrap();
        assert!(!e.archived);
        assert!(l.toggle_star("ghost").is_none());
    }

    #[test]
    fn archived_excluded_from_due_but_still_scanned() {
        let mut l = lex();
        l.add("leverage", "leverage\nv. 利用", None, "Safari").unwrap();
        l.entries.get_mut("leverage").unwrap().due = now() - 10;
        assert_eq!(l.due_count(), 1);
        assert_eq!(l.due(10).len(), 1);
        l.toggle_archive("leverage");
        assert_eq!(l.due_count(), 0);
        assert!(l.due(10).is_empty());
        // 归档的词仍然会在屏幕上被认出
        assert_eq!(l.scan("leverage it", "X").len(), 1);
        // 取消归档后回到回响队列
        l.toggle_archive("leverage");
        assert_eq!(l.due_count(), 1);
    }

    #[test]
    fn scan_dirty_throttle_writes_only_after_interval() {
        let (mut l, p) = persisted_lex("throttle");
        l.add("alpha", "alpha\nn. 甲", None, "Safari").unwrap();
        assert!(!l.dirty); // add 立即落盘
        let before = std::fs::read(&p).unwrap();
        // scan 命中只标脏；距上次写盘 <15s，flush_if_due 不写
        assert_eq!(l.scan("alpha beta", "X").len(), 1);
        assert!(l.dirty);
        assert!(!l.flush_if_due());
        assert!(l.dirty);
        assert_eq!(std::fs::read(&p).unwrap(), before, "间隔内磁盘应保持不变");
        // 越过间隔 → 真正落盘，计数进文件
        l.last_flushed = Some(Instant::now() - Duration::from_secs(20));
        assert!(l.flush_if_due());
        assert!(!l.dirty);
        assert_ne!(std::fs::read(&p).unwrap(), before);
        // flush_now：有脏数据总是写、写完清标记
        l.scan("alpha once more", "X");
        assert!(l.dirty);
        l.flush_now();
        assert!(!l.dirty);
        // 干净状态下 flush_now/flush_if_due 都是无操作
        assert!(!l.flush_if_due());
        l.flush_now();
        assert!(!l.dirty);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn persistence_round_trip_v2_fields() {
        let (mut l, p) = persisted_lex("rt");
        l.add("delta", "delta\nn. 三角洲", None, "Safari").unwrap();
        l.update_entry("delta", "三角洲", "助记", &["geo".into()], true, true).unwrap();
        let l2 = Lexicon::load_at(p.clone());
        let e = &l2.entries["delta"];
        assert_eq!(e.note, "助记");
        assert_eq!(e.tags, vec!["geo"]);
        assert!(e.starred && e.archived);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn tsv_cell_escapes_and_neutralizes() {
        assert_eq!(tsv_cell("a\tb"), "a b");
        assert_eq!(tsv_cell("a\rb"), "a b");
        assert_eq!(tsv_cell("line1\nline2"), "line1<br>line2");
        assert_eq!(tsv_cell("=1+2"), "'=1+2");
        assert_eq!(tsv_cell("+1"), "'+1");
        assert_eq!(tsv_cell("-1"), "'-1");
        assert_eq!(tsv_cell("@x"), "'@x");
        assert_eq!(tsv_cell(" plain"), " plain");
        assert_eq!(tsv_cell("a=b"), "a=b");
    }

    #[test]
    fn tsv_export_front_back_layout() {
        let (mut l, p) = persisted_lex("tsv");
        l.add("alpha", "alpha\nn. 甲", Some("I saw Alpha here.\nNext."), "Safari").unwrap();
        l.update_entry("alpha", "甲", "note\ttab", &["t1".into(), "t2".into()], false, false).unwrap();
        l.export_tsv(&p).unwrap();
        let out = std::fs::read_to_string(&p).unwrap();
        let _ = std::fs::remove_file(&p);
        assert_eq!(out.lines().count(), 1);
        let cells: Vec<&str> = out.lines().next().unwrap().split('\t').collect();
        assert_eq!(cells.len(), 2, "TSV 行必须恰好两个单元格");
        assert!(cells[0].starts_with("alpha<br>"), "{}", cells[0]);
        assert!(cells[0].contains("______"), "{}", cells[0]);
        assert!(cells[1].contains("甲"));
        assert!(cells[1].contains("note tab"));
        assert!(cells[1].contains("#t1 #t2"));
    }

    #[test]
    fn cloze_blank_matches_ascii_case_insensitively() {
        assert_eq!(cloze_blank("I saw Alpha here.", "alpha"), "I saw ______ here.");
        assert_eq!(cloze_blank("no match", "zebra"), "no match");
        // 中文句子里的英文词也能挖
        assert_eq!(cloze_blank("这个 leverage 很好", "leverage"), "这个 ______ 很好");
    }

    #[test]
    fn timestamp_utc_is_stable() {
        assert_eq!(timestamp_utc(0), "19700101-000000");
        assert_eq!(timestamp_utc(1_700_000_000), "20231114-221320");
        // 跨年/月末边界
        assert_eq!(timestamp_utc(951_782_400), "20000229-000000");
    }

    #[test]
    fn strip_secrets_removes_keys_but_keeps_hotkeys() {
        let mut v = serde_json::json!({
            "api_key": "sk-live",
            "hotkey_capture": "CommandOrControl+Shift+1",
            "hotkey_clipboard": "CommandOrControl+Shift+2",
            "hotkey_lens": "CommandOrControl+Shift+3",
            "model": "gpt-4o-mini",
            "profiles": [{"id": "default", "api_key": "sk-a", "model": "m"}, {"apiKey": "sk-b"}],
            "nested": {"token": "t", "password": "p", "other_secret": "s"}
        });
        strip_secrets(&mut v);
        assert!(v.get("api_key").is_none());
        assert!(v["profiles"][0].get("api_key").is_none());
        assert!(v["profiles"][1].get("apiKey").is_none());
        assert!(v["nested"].get("token").is_none());
        assert!(v["nested"].get("password").is_none());
        assert!(v["nested"].get("other_secret").is_none());
        // 快捷键与普通字段原样保留
        assert_eq!(v["hotkey_capture"], "CommandOrControl+Shift+1");
        assert_eq!(v["hotkey_lens"], "CommandOrControl+Shift+3");
        assert_eq!(v["model"], "gpt-4o-mini");
        // 序列化后的备份里搜不到任何 sk- 字样
        let s = serde_json::to_string(&v).unwrap();
        assert!(!s.contains("sk-"), "{s}");
    }

    #[test]
    fn backup_bundle_round_trip_and_parse() {
        let mut l = lex();
        l.add("alpha", "alpha\nn. 甲", None, "Safari").unwrap();
        let bundle = BackupBundle {
            app: "Glance".into(),
            version: "0.6.3".into(),
            exported_at: now(),
            lexicon: l.list(),
            history: vec![],
            settings_safe: serde_json::json!({"model": "m"}),
        };
        let json = serde_json::to_string(&bundle).unwrap();
        let back = parse_backup(&json).unwrap();
        assert_eq!(back.lexicon.len(), 1);
        assert_eq!(back.lexicon[0].word, "alpha");
        assert_eq!(back.settings_safe["model"], "m");
        // 坏 JSON / 非 Glance 备份干净拒绝
        assert!(parse_backup("{ not json").is_err());
        assert!(parse_backup("{\"app\":\"OtherApp\"}").is_err());
        // 空 bundle（旧版只导出词条数组的包外形式）不在这里处理；{} 合法
        assert!(parse_backup("{}").is_ok());
    }

    #[test]
    fn import_merge_unions_and_replace_overwrites() {
        let (mut l, p) = persisted_lex("import");
        l.add("alpha", "alpha\nn. 甲", Some("old sight."), "Safari").unwrap();
        l.entries.get_mut("alpha").unwrap().encounters = 2;
        // 导入同一条：更多遇见 + 新句子 + 标签 + 星标
        let mut inc = l.entries["alpha"].clone();
        inc.encounters = 9;
        inc.last_seen += 100;
        inc.sightings.push(Sighting { sentence: "new sight.".into(), app: "X".into(), ts: 999 });
        inc.tags = vec!["T1".into()];
        inc.starred = true;
        let (added, updated) = l.import_entries(vec![inc], true);
        assert_eq!((added, updated), (0, 1));
        let e = &l.entries["alpha"];
        assert_eq!(e.encounters, 9);
        assert_eq!(e.sightings.len(), 2, "并集去重后的遇见记录");
        assert!(e.starred);
        assert_eq!(e.tags, vec!["t1"], "导入时标签也要归一化");
        // 新词条直接进来
        let mut fresh = entry("Beta", "b", "d");
        fresh.note = " 带空白 ".into();
        let (added, updated) = l.import_entries(vec![fresh], true);
        assert_eq!((added, updated), (1, 0));
        assert_eq!(l.entries["beta"].note, "带空白");
        // replace：整体覆盖
        let (added, updated) = l.import_entries(vec![entry("gamma", "g", "d")], false);
        assert_eq!((added, updated), (1, 0));
        assert_eq!(l.entries.len(), 1);
        assert!(l.entries.contains_key("gamma"));
        let _ = std::fs::remove_file(&p);
    }
}
