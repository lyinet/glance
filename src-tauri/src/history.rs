//! 最近的翻译记录（本机保存，默认最多 200 条，可在 50..=1000 间调）
use crate::cache::TagIndex;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::Arc;

/// 历史上限可调范围（与 config.rs 口径一致；默认 200 在 config.rs 里）
pub const LIMIT_MIN: usize = 50;
pub const LIMIT_MAX: usize = 1000;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Record {
    /// 稳定 id：固定/删除靠它定位（两条记录时间戳相同也互不混淆）。
    /// 旧版文件没有该字段，载入时单调补发。
    pub id: u64,
    /// 固定记录：清空与容量截断时永远保留，列表里排在最前
    pub pinned: bool,
    pub source: String,
    pub result: String,
    pub mode: String,
    /// Only locally completed requests can be replayed. Older files have no tag.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_tag: Option<u64>,
    pub app: String,
    pub ts: u64,
}

pub struct History {
    // Snapshots may outlive the history lock. Share immutable rows until a pin changes.
    items: VecDeque<Arc<Record>>,
    // Logical VecDeque offsets only. Never persisted or sent over IPC.
    by_tag: TagIndex,
    path: PathBuf,
    limit: usize,
    /// 下一个待发的 id（只增不减，重启后也不与存量冲突）
    next_id: u64,
    // Process-local. Every mutation, including a same-size restore, invalidates old views.
    revision: u64,
}

#[derive(Serialize)]
pub struct Snapshot {
    revision: u64,
    limit: usize,
    entries: Vec<Row>,
}

struct Row {
    record: Arc<Record>,
}

// Format directly into the response after the history lock is released.
struct DecimalId(u64);

impl Serialize for DecimalId {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(&self.0)
    }
}

// The IPC projection deliberately omits the cache tag and uses a decimal string ID.
impl Serialize for Row {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let r = &self.record;
        let mut row = serializer.serialize_struct("Row", 7)?;
        row.serialize_field("id", &DecimalId(r.id))?;
        row.serialize_field("pinned", &r.pinned)?;
        row.serialize_field("source", &r.source)?;
        row.serialize_field("result", &r.result)?;
        row.serialize_field("mode", &r.mode)?;
        row.serialize_field("app", &r.app)?;
        row.serialize_field("ts", &r.ts)?;
        row.end()
    }
}

#[derive(Deserialize)]
pub struct Selection {
    pub revision: u64,
    pub ids: Vec<String>,
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Pin,
    Unpin,
    Delete,
}

#[derive(Serialize)]
pub struct BatchResult {
    pub changed: usize,
    pub removed: usize,
    pub snapshot: Snapshot,
}

/// history.json 的两种落盘形态：
/// - v1 信封：`{"schema_version":1,"items":[Record, ...]}`（v0.8.5 起；
///   无版本信封按 v0 处理）
/// - v0 裸数组：`[Record, ...]`（v0.4.1–v0.8.0，磁盘判为 schema_version=0）
#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct HistoryData {
    /// 顶层 schema_version 由 storage::detect_schema_version 单独判定，
    /// 这里不需要字段（serde 自动忽略未知键）
    items: VecDeque<Arc<Record>>,
}

/// 按形态分发：裸数组走旧版解析，带 items/schema_version 的对象走信封，
/// 其它形态报解析错误走 corrupt 留档（绝不当空历史悄悄吞掉）。
fn parse_history_bytes(raw: &[u8]) -> Result<VecDeque<Arc<Record>>, serde_json::Error> {
    let v = serde_json::from_slice::<serde_json::Value>(raw)?;
    match &v {
        serde_json::Value::Array(_) => serde_json::from_value(v),
        serde_json::Value::Object(m)
            if m.contains_key("items") || m.contains_key("schema_version") =>
        {
            serde_json::from_value::<HistoryData>(v).map(|d| d.items)
        }
        _ => Err(serde::de::Error::custom(
            "history.json 既不是记录数组也不是信封对象",
        )),
    }
}

/// The queue and a pending batch share the same v1 disk schema.
#[derive(Serialize)]
struct HistoryEnvelope<'a> {
    schema_version: u32,
    items: &'a VecDeque<Arc<Record>>,
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/history.json")
}

#[cfg(test)]
impl History {
    /// 测试专用：数据写到指定目录的 history.json（与生产路径隔离，真实走盘）
    pub(crate) fn for_test(dir: &std::path::Path, limit: usize) -> Self {
        Self::load_at(dir.join("history.json"), limit)
    }
}

impl History {
    pub fn load_with_limit(limit: usize) -> Self {
        Self::load_at(path(), limit)
    }

    fn load_at(p: PathBuf, limit: usize) -> Self {
        // 损坏文件改名留档后从空历史重新开始；
        // v0 裸数组自动升级并立刻重写成 v1 信封
        let (mut items, disk_version) =
            crate::storage::load_versioned_json_or_backup(&p, parse_history_bytes);
        // 旧版记录没有 id：从现存最大值起单调补发，保证固定/删除能唯一定位
        let mut next_id = items
            .iter()
            .map(|r| r.id)
            .max()
            .unwrap_or(0)
            .saturating_add(1);
        let mut upgraded = disk_version.is_some_and(|v| v < crate::storage::CURRENT_SCHEMA_VERSION);
        for r in &mut items {
            if r.id == 0 {
                Arc::make_mut(r).id = next_id;
                next_id = next_id.saturating_add(1);
                upgraded = true;
            }
        }
        let mut h = Self {
            items,
            path: p,
            limit: limit.clamp(LIMIT_MIN, LIMIT_MAX),
            next_id,
            revision: 0,
            by_tag: TagIndex::default(),
        };
        // 补发过 id 或完成 v0→v1 迁移就顺手落盘；未来版本文件绝不主动回写
        if upgraded && disk_version.is_none_or(|v| v <= crate::storage::CURRENT_SCHEMA_VERSION) {
            h.save();
        } else {
            h.index_translations();
        }
        h
    }

    /// 调整容量上限（设置里改了 history_limit）：收敛范围，立刻按新规回收
    pub fn set_limit(&mut self, limit: usize) {
        self.limit = limit.clamp(LIMIT_MIN, LIMIT_MAX);
        Self::trim(&mut self.items, self.limit, 0);
        self.save();
    }

    fn write_items(&self) -> std::io::Result<()> {
        let data = HistoryEnvelope {
            schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
            items: &self.items,
        };
        let json = serde_json::to_vec(&data)?;
        crate::storage::atomic_write(&self.path, &json, true)
    }

    // Subtract the threshold in all eight bytes. A high bit newly set by
    // subtraction signals a smaller byte. Borrow can flag a neighbour only
    // after a match. XOR turns equality into a zero-byte test.
    #[inline]
    fn batch_needs_escape(bytes: &[u8]) -> bool {
        const HIGH_BITS: u64 = u64::from_ne_bytes([0x80; 8]);
        let below = |word: u64, limit| word.wrapping_sub(u64::from_ne_bytes([limit; 8])) & !word;
        let check = |chunk: &[u8; 8]| {
            let word = u64::from_ne_bytes(*chunk);
            let control = below(word, b' ');
            let quote = below(word ^ u64::from_ne_bytes([b'"'; 8]), 1);
            let slash = below(word ^ u64::from_ne_bytes([b'\\'; 8]), 1);
            (control | quote | slash) & HIGH_BITS != 0
        };
        // Overlap the last word for a partial tail. Exclude the final byte
        // from the prefix so an aligned last word is checked only once.
        let Some(last) = bytes.last_chunk::<8>() else {
            return bytes.iter().any(|&b| b < b' ' || matches!(b, b'"' | b'\\'));
        };
        bytes[..bytes.len() - 1]
            .as_chunks::<8>()
            .0
            .iter()
            .any(check)
            || check(last)
    }

    // Copy short, escape-free UTF-8 verbatim. Leave escaping and long scans to Serde.
    #[inline(always)]
    fn write_batch_text(json: &mut Vec<u8>, text: &str) -> serde_json::Result<()> {
        if text.len() > 64 || Self::batch_needs_escape(text.as_bytes()) {
            return serde_json::to_writer(json, text);
        }
        json.push(b'"');
        json.extend_from_slice(text.as_bytes());
        json.push(b'"');
        Ok(())
    }

    // Keep offsets, not pointers, since growing the JSON buffer can move it.
    // Each slot belongs to one field for the duration of this write.
    #[inline(always)]
    fn write_repeated_field<'a>(
        json: &mut Vec<u8>,
        last: &mut Option<(&'a str, std::ops::Range<usize>)>,
        key: &[u8],
        text: &'a str,
    ) -> serde_json::Result<()> {
        if let Some((prior, span)) = last {
            if *prior == text {
                json.extend_from_within(span.clone());
                return Ok(());
            }
        }
        let start = json.len();
        json.extend_from_slice(key);
        Self::write_batch_text(json, text)?;
        *last = Some((text, start..json.len()));
        Ok(())
    }

    // Write the fixed v1 keys directly. Destructure all fields so a schema
    // change also requires reviewing this projection.
    fn write_batch(&self, pins: &[Option<bool>], removed: usize) -> std::io::Result<()> {
        use serde_json::to_writer;
        // Allow room for a full-width tag alongside the v1 keys and short text.
        let mut json = Vec::with_capacity(160 * (pins.len() - removed));
        // Pass literal arrays by value so their lengths stay known with opt-level = "s".
        json.extend(*br#"{"schema_version":"#);
        to_writer(&mut json, &crate::storage::CURRENT_SCHEMA_VERSION)?;
        json.extend(*br#","items":["#);
        let mut first = true;
        let mut last_mode = None;
        let mut last_app = None;
        for (row, &pin) in self.items.iter().zip(pins) {
            let Some(pinned) = pin else { continue };
            let Record {
                id,
                pinned: _,
                source,
                result,
                mode,
                cache_tag,
                app,
                ts,
            } = row.as_ref();
            if !first {
                json.push(b',');
            }
            first = false;
            json.extend(*br#"{"id":"#);
            to_writer(&mut json, id)?;
            if pinned {
                json.extend(*br#","pinned":true,"source":"#);
            } else {
                json.extend(*br#","pinned":false,"source":"#);
            }
            Self::write_batch_text(&mut json, source)?;
            json.extend(*br#","result":"#);
            Self::write_batch_text(&mut json, result)?;
            Self::write_repeated_field(&mut json, &mut last_mode, br#","mode":"#, mode)?;
            if let Some(tag) = cache_tag {
                json.extend(*br#","cache_tag":"#);
                to_writer(&mut json, tag)?;
            }
            Self::write_repeated_field(&mut json, &mut last_app, br#","app":"#, app)?;
            json.extend(*br#","ts":"#);
            to_writer(&mut json, ts)?;
            json.push(b'}');
        }
        json.extend(*b"]}");
        crate::storage::atomic_write(&self.path, &json, true)
    }

    fn index_translations(&mut self) {
        if !self.items.iter().any(|row| row.cache_tag.is_some()) {
            self.by_tag.reset(0);
            return;
        }
        self.by_tag.reset(self.items.len());
        // Prepend older rows first so a blank or unrelated newer row can
        // never hide the newest eligible translation in the same bucket.
        for (pos, row) in self.items.iter().enumerate().rev() {
            if let Some(tag) = row.cache_tag {
                self.by_tag.insert(tag, pos);
            }
        }
    }

    fn records_changed(&mut self, reindex: bool) {
        self.revision = self.revision.wrapping_add(1);
        if reindex {
            self.index_translations();
        }
    }

    fn save(&mut self) {
        self.records_changed(true);
        let _ = self.write_items();
    }

    /// 给一条记录分配新 id（带 id 进来的——如备份恢复——就尊重原值）
    fn assign_id(&mut self, r: &mut Record) {
        if r.id == 0 {
            r.id = self.next_id;
        }
        self.next_id = self.next_id.max(r.id).saturating_add(1);
    }

    /// Retain the newest unpinned rows that fit. A fresh push can always keep
    /// its first row, even if pins already fill the limit.
    fn trim(items: &mut VecDeque<Arc<Record>>, limit: usize, skip: usize) {
        if items.len() <= limit {
            return;
        }
        let pinned = items.iter().skip(skip).filter(|r| r.pinned).count();
        let mut slots = limit.saturating_sub(pinned + skip);
        let mut position = 0;
        items.retain(|row| {
            position += 1;
            if position <= skip || row.pinned {
                return true;
            }
            if slots == 0 {
                return false;
            }
            slots -= 1;
            true
        });
    }

    pub fn push(&mut self, mut r: Record) {
        // 固定项（含没有标记的旧记录）保留原 id 和译文；同原文同模式的未固定项只留最新一条。
        self.items
            .retain(|x| x.pinned || x.source != r.source || x.mode != r.mode);
        self.assign_id(&mut r);
        self.items.push_front(Arc::new(r));
        // 新条目不算可淘汰名额：全固定时再推一条允许暂时超限
        Self::trim(&mut self.items, self.limit, 1);
        self.save();
    }

    /// Search the already loaded records, without sorting, writing or re-pinning.
    pub fn cached(&self, source: &str, mode: &str, tag: u64) -> Option<String> {
        self.by_tag.candidates(tag).find_map(|pos| {
            let row = &self.items[pos];
            (row.cache_tag == Some(tag)
                && row.source == source
                && row.mode == mode
                && !row.result.trim().is_empty())
            .then(|| row.result.clone())
        })
    }

    // Stable pinned-first order without sorting or copying cache metadata.
    fn ordered_with_positions(&self) -> impl Iterator<Item = (usize, &Arc<Record>)> {
        let rows = self.items.iter().enumerate();
        rows.clone()
            .filter(|(_, r)| r.pinned)
            .chain(rows.filter(|(_, r)| !r.pinned))
    }

    fn ordered(&self) -> impl Iterator<Item = &Arc<Record>> {
        self.ordered_with_positions().map(|(_, row)| row)
    }

    pub fn list(&self) -> Vec<Record> {
        self.ordered()
            .map(|r| Record {
                cache_tag: None,
                ..r.as_ref().clone()
            })
            .collect()
    }

    pub fn snapshot(&self) -> Snapshot {
        let mut entries = Vec::with_capacity(self.items.len());
        entries.extend(self.ordered().map(|r| Row {
            record: Arc::clone(r),
        }));
        Snapshot {
            revision: self.revision,
            limit: self.limit,
            entries,
        }
    }

    // Validate both identity and order under the same lock as the operation.
    // Empty means zero rows, never "all". Ambiguous duplicate IDs fail closed.
    // Return queue membership and the number of pinned matches.
    fn selected(&self, selection: &Selection) -> Result<(Vec<bool>, usize), &'static str> {
        if selection.revision != self.revision || selection.ids.len() > self.items.len() {
            return Err("historyStale");
        }
        // Keep the first selection for each low-six-bit bucket inline. Only
        // collisions need a map. Zero is never a valid selection ID.
        let bucket = |id: u64| id as usize & 63;
        let mut direct = [(0u64, 0usize); 64];
        let mut overflow = HashMap::new();
        for (rank, raw) in selection.ids.iter().enumerate() {
            // parse::<u64> accepts a plus and leading zeros. Snapshot IDs never do.
            if !matches!(raw.as_bytes().first(), Some(b'1'..=b'9')) {
                return Err("historyStale");
            }
            let id = raw.parse::<u64>().map_err(|_| "historyStale")?;
            let slot = &mut direct[bucket(id)];
            if slot.0 == 0 {
                *slot = (id, rank);
                continue;
            }
            // Strided IDs can all hit one slot, even with fewer than 64 selections.
            // Reserve once on the first collision. Sparse, distinct IDs allocate no map.
            if overflow.is_empty() {
                overflow.reserve(selection.ids.len() - 1);
            }
            if slot.0 == id || overflow.insert(id, rank).is_some() {
                return Err("historyStale");
            }
        }
        // Check display order, but keep membership by queue position for edits and CSV.
        let mut selected = vec![false; self.items.len()];
        let mut matched = 0;
        let mut pinned = 0;
        for (pos, row) in self.ordered_with_positions() {
            let (id, rank) = direct[bucket(row.id)];
            if id == 0 {
                continue;
            }
            let rank = if row.id == id {
                Some(rank)
            } else {
                overflow.get(&row.id).copied()
            };
            if let Some(rank) = rank {
                if rank != matched {
                    return Err("historyStale");
                }
                selected[pos] = true;
                matched += 1;
                pinned += usize::from(row.pinned);
            }
        }
        if matched != selection.ids.len() {
            return Err("historyStale");
        }
        Ok((selected, pinned))
    }

    pub fn batch(
        &mut self,
        selection: &Selection,
        action: Action,
    ) -> Result<BatchResult, &'static str> {
        let (selected, pinned) = self.selected(selection)?;
        let count = selection.ids.len();
        let (target, changed) = match action {
            Action::Pin => (Some(true), count - pinned),
            Action::Unpin => (Some(false), pinned),
            Action::Delete => (None, count),
        };
        // Only skip the edit plan after validating the entire selection.
        if changed == 0 {
            return Ok(BatchResult {
                changed,
                removed: 0,
                snapshot: self.snapshot(),
            });
        }
        let mut pins = Vec::with_capacity(self.items.len());
        for (row, &chosen) in self.items.iter().zip(&selected) {
            pins.push(if chosen { target } else { Some(row.pinned) });
        }
        let mut removed = if action == Action::Delete { changed } else { 0 };
        if action == Action::Unpin && pins.len() > self.limit {
            // Evict oldest unpinned rows first, including already unpinned
            // selections. Never skip an unselected victim to force a batch through.
            let excess = pins.len() - self.limit;
            for (&chosen, pin) in selected.iter().zip(&mut pins).rev() {
                if *pin != Some(false) {
                    continue;
                }
                if !chosen {
                    return Err("historyCapacity");
                }
                *pin = None;
                removed += 1;
                if removed == excess {
                    break;
                }
            }
        }
        self.write_batch(&pins, removed)
            .map_err(|_| "historySaveFailed")?;
        let mut pos = 0;
        self.items.retain_mut(|row| {
            let pin = pins[pos];
            pos += 1;
            if let Some(pinned) = pin {
                if row.pinned != pinned {
                    Arc::make_mut(row).pinned = pinned;
                }
            }
            pin.is_some()
        });
        // A pin only changes display order. Cache offsets follow the queue.
        self.records_changed(removed > 0);
        Ok(BatchResult {
            changed,
            removed,
            snapshot: self.snapshot(),
        })
    }

    /// Use the exact visible subset. The WebView is the only search implementation.
    pub fn export_csv(
        &self,
        path: &std::path::Path,
        selection: &Selection,
    ) -> Result<PathBuf, &'static str> {
        let (selected, _) = self.selected(selection)?;
        let records = self
            .ordered_with_positions()
            .filter_map(|(pos, row)| selected[pos].then_some(row));
        let mut out = String::from("\u{feff}id,source,result,mode,app,timestamp,pinned\n");
        for r in records {
            out.push_str(&format!(
                "{},{},{},{},{},{},{}\n",
                r.id,
                csv_cell(&r.source),
                csv_cell(&r.result),
                csv_cell(&r.mode),
                csv_cell(&r.app),
                r.ts,
                r.pinned
            ));
        }
        crate::storage::atomic_write_unique(path, out.as_bytes(), false)
            .map_err(|_| "historyExportFailed")
    }

    /// 数据文件路径（导入备份前给现有数据留档用）
    pub fn file_path(&self) -> PathBuf {
        self.path.clone()
    }

    /// 备份恢复：merge=true 按 (source, mode, ts) 去重并入，false 整体替换。
    /// 合并后按时间倒序、固定记录永不淘汰地收到容量上限，返回新增条数。
    pub fn import_records(&mut self, items: Vec<Record>, merge: bool) -> usize {
        if !merge {
            self.items.clear();
        }
        let mut seen: std::collections::HashSet<(String, String, u64)> = self
            .items
            .iter()
            .map(|r| (r.source.clone(), r.mode.clone(), r.ts))
            .collect();
        // 恢复进来的记录若 id 缺失或与存量撞车，统一补发新 id
        let mut used_ids: std::collections::HashSet<u64> =
            self.items.iter().map(|r| r.id).collect();
        let mut added = 0usize;
        for mut r in items {
            r.cache_tag = None;
            if seen.insert((r.source.clone(), r.mode.clone(), r.ts)) {
                if r.id == 0 || !used_ids.insert(r.id) {
                    r.id = 0; // 交给 assign_id 补发
                }
                self.assign_id(&mut r);
                used_ids.insert(r.id);
                self.items.push_back(Arc::new(r));
                added += 1;
            }
        }
        self.items
            .make_contiguous()
            .sort_by_key(|r| std::cmp::Reverse(r.ts));
        Self::trim(&mut self.items, self.limit, 0);
        self.save();
        added
    }
}

/// RFC 4180 单元格引用，同时阻止 Excel / Numbers 将文本当成公式执行。
fn csv_cell(s: &str) -> String {
    let mut body = s.replace('"', "\"\"");
    if matches!(
        body.chars().next(),
        Some('=' | '+' | '-' | '@' | '\t' | '\r')
    ) {
        body.insert(0, '\'');
    }
    format!("\"{body}\"")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        std::env::temp_dir().join(format!(
            "glance-history-test-{}-{}.json",
            std::process::id(),
            N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        ))
    }

    fn rec(source: &str, mode: &str, ts: u64) -> Record {
        Record {
            source: source.into(),
            result: format!("译:{source}"),
            mode: mode.into(),
            app: "Safari".into(),
            ts,
            ..Default::default()
        }
    }

    fn mem_history() -> History {
        // 指到一个不存在的路径：push 照常写文件，但互不影响
        History {
            items: VecDeque::new(),
            path: tmp(),
            limit: 200,
            next_id: 1,
            revision: 0,
            by_tag: TagIndex::default(),
        }
    }

    // Exercise the single-row and clear paths through the same public batch API.
    impl History {
        fn selection(&self, ids: &[u64]) -> Selection {
            Selection {
                revision: self.revision,
                ids: ids.iter().map(u64::to_string).collect(),
            }
        }

        fn toggle_pin(&mut self, id: u64) -> Option<bool> {
            let pin = !self.items.iter().find(|r| r.id == id)?.pinned;
            self.batch(
                &self.selection(&[id]),
                if pin { Action::Pin } else { Action::Unpin },
            )
            .unwrap();
            Some(pin)
        }

        fn delete(&mut self, id: u64) -> bool {
            self.batch(&self.selection(&[id]), Action::Delete).is_ok()
        }

        fn clear(&mut self, keep_pinned: bool) -> usize {
            let ids: Vec<_> = self
                .ordered()
                .filter(|r| !keep_pinned || !r.pinned)
                .map(|r| r.id)
                .collect();
            self.batch(&self.selection(&ids), Action::Delete)
                .unwrap()
                .removed
        }
    }

    #[test]
    fn batch_is_idempotent_ordered_and_durable() {
        let mut h = mem_history();
        for i in 1..=4 {
            let mut r = rec(&i.to_string(), "dict", i);
            r.cache_tag = Some(i);
            r.pinned = i == 1;
            h.push(r);
        }
        let revision = h.revision;
        let report = h.batch(&h.selection(&[1, 3, 2]), Action::Pin).unwrap();
        assert_eq!(
            (report.changed, report.removed, report.snapshot.revision),
            (2, 0, revision + 1)
        );
        let ids = |h: &History| h.ordered().map(|r| r.id).collect::<Vec<_>>();
        assert_eq!(ids(&h), [3, 2, 1, 4]);
        let mut h = History::load_at(h.path.clone(), 200);
        assert_eq!(ids(&h), [3, 2, 1, 4]);
        assert!(h.cached("3", "dict", 3).is_some());
        let report = h.batch(&h.selection(&[3, 1, 4]), Action::Unpin).unwrap();
        assert_eq!(report.changed, 2);
        assert_eq!(ids(&h), [2, 4, 3, 1]);
        let report = h.batch(&h.selection(&[2, 3]), Action::Delete).unwrap();
        assert_eq!((report.changed, report.removed), (2, 2));
        let reloaded = History::load_at(h.path.clone(), 200);
        assert_eq!(ids(&reloaded), [4, 1]);
        assert!(reloaded.cached("3", "dict", 3).is_none());
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn batch_snapshots_share_records_and_keep_their_original_wire_values() {
        let mut h = mem_history();
        let mut first = rec("first", "dict", 1);
        first.cache_tag = Some(71);
        h.push(first);
        h.push(rec("second", "translate", 2));

        let initial = h.snapshot();
        let original = serde_json::to_vec(&initial).unwrap();
        assert!(Arc::ptr_eq(&initial.entries[0].record, &h.items[0]));
        assert!(Arc::ptr_eq(&initial.entries[1].record, &h.items[1]));
        let pinned = h.batch(&h.selection(&[1]), Action::Pin).unwrap();
        let after_pin = serde_json::to_vec(&pinned).unwrap();
        assert!(Arc::ptr_eq(&pinned.snapshot.entries[0].record, &h.items[1]));
        assert!(Arc::ptr_eq(
            &pinned.snapshot.entries[1].record,
            &initial.entries[0].record
        ));
        assert!(!Arc::ptr_eq(
            &pinned.snapshot.entries[0].record,
            &initial.entries[1].record
        ));
        assert_eq!(h.cached("first", "dict", 71).as_deref(), Some("译:first"));

        let unchanged = h.batch(&h.selection(&[1]), Action::Pin).unwrap();
        assert_eq!(unchanged.changed, 0);
        assert!(Arc::ptr_eq(
            &unchanged.snapshot.entries[0].record,
            &h.items[1]
        ));
        h.batch(&h.selection(&[1]), Action::Unpin).unwrap();
        h.batch(&h.selection(&[2, 1]), Action::Delete).unwrap();
        assert!(h.items.is_empty());
        assert_eq!(h.cached("first", "dict", 71), None);
        assert_eq!(serde_json::to_vec(&initial).unwrap(), original);
        assert_eq!(serde_json::to_vec(&pinned).unwrap(), after_pin);
        assert_eq!(
            serde_json::to_value(&pinned.snapshot.entries[0]).unwrap(),
            serde_json::json!({
                "id": "1", "pinned": true, "source": "first", "result": "译:first",
                "mode": "dict", "app": "Safari", "ts": 1
            })
        );
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn batch_keeps_surviving_text_buffers_and_physical_order_across_wraparound() {
        let mut h = mem_history();
        h.items.reserve(6);
        // Fill the deque, then rotate it so a batch crosses the allocation boundary.
        let n = h.items.capacity() as u64;
        for id in 1..=n {
            h.items.push_back(Arc::new(Record {
                id,
                pinned: id % 2 == 0,
                cache_tag: Some(71),
                ..rec(&format!("row-{id}"), "dict", id)
            }));
        }
        h.items.rotate_left(1);
        assert!(!h.items.as_slices().1.is_empty());
        h.save();
        let buffers: Vec<_> = h
            .items
            .iter()
            .map(|r| (r.id, r.source.as_ptr(), r.result.as_ptr()))
            .collect();
        for (action, ids, changed, removed) in [
            (Action::Pin, &[2, 3, 1][..], 2, 0),
            (Action::Unpin, &[3, 4, 5][..], 2, 0),
            (Action::Delete, &[2, 1, 4][..], 3, 3),
        ] {
            let revision = h.revision;
            let report = h.batch(&h.selection(ids), action).unwrap();
            assert_eq!((report.changed, report.removed), (changed, removed));
            assert_eq!(report.snapshot.revision, revision + 1);
            for row in &h.items {
                assert!(buffers.contains(&(row.id, row.source.as_ptr(), row.result.as_ptr())));
                assert_eq!(
                    h.cached(&row.source, "dict", 71).as_ref(),
                    Some(&row.result)
                );
            }
            let reloaded = History::load_at(h.path.clone(), h.limit);
            assert_eq!(
                serde_json::to_vec(&h.items).unwrap(),
                serde_json::to_vec(&reloaded.items).unwrap()
            );
        }
        assert_eq!(
            h.items.iter().map(|r| r.id).collect::<Vec<_>>(),
            (3..=n).filter(|&id| id != 4).collect::<Vec<_>>()
        );
        assert_eq!(h.cached("row-4", "dict", 71), None);
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn unpin_over_limit_can_remove_a_selected_already_unpinned_row() {
        let mut h = mem_history();
        h.limit = 2;
        for id in 1..=4 {
            h.items.push_back(Arc::new(Record {
                id,
                pinned: id != 4,
                cache_tag: Some(71),
                ..rec(&id.to_string(), "dict", id)
            }));
        }
        h.save();
        let selection = h.selection(&[1, 3, 4]);
        let original = h.path.clone();
        let before = std::fs::read(&original).unwrap();
        h.path = original.join("blocked");
        assert_eq!(
            h.batch(&selection, Action::Unpin).err(),
            Some("historySaveFailed")
        );
        assert_eq!(h.revision, selection.revision);
        assert_eq!(h.items.len(), 4);
        assert!(h.items[0].pinned && h.items[2].pinned);
        assert_eq!(h.cached("4", "dict", 71).as_deref(), Some("译:4"));
        assert_eq!(std::fs::read(&original).unwrap(), before);

        h.path = original;
        let report = h.batch(&selection, Action::Unpin).unwrap();
        assert_eq!((report.changed, report.removed), (2, 2));
        assert_eq!(report.snapshot.revision, selection.revision + 1);
        assert_eq!(h.cached("4", "dict", 71), None);
        let rows = serde_json::to_value(&report.snapshot.entries).unwrap();
        assert_eq!(rows[0]["id"], "2");
        assert_eq!(rows[1]["id"], "1");
        let reloaded = History::load_at(h.path.clone(), h.limit);
        assert_eq!(reloaded.items.len(), 2);
        assert!(!reloaded.items[0].pinned && reloaded.items[1].pinned);
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn unpin_cannot_evict_an_unselected_entry() {
        let mut h = mem_history();
        h.limit = 2;
        h.push(rec("old", "dict", 1));
        h.push(rec("new", "dict", 2));
        h.batch(&h.selection(&[2, 1]), Action::Pin).unwrap();
        h.push(rec("latest", "dict", 3));
        h.batch(&h.selection(&[3]), Action::Pin).unwrap();
        h.push(rec("visible", "dict", 4));
        let before = std::fs::read(&h.path).unwrap();
        let selection = h.selection(&[3]);
        assert_eq!(
            h.batch(&selection, Action::Unpin).err(),
            Some("historyCapacity")
        );
        assert_eq!(selection.revision, h.revision);
        assert_eq!(std::fs::read(&h.path).unwrap(), before);
        assert_eq!(h.list().len(), 4);
        let report = h.batch(&h.selection(&[3, 1]), Action::Unpin).unwrap();
        assert_eq!((report.changed, report.removed), (2, 2));
        assert_eq!(h.list().iter().map(|r| r.id).collect::<Vec<_>>(), [2, 4]);
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn stale_unknown_repeated_or_reordered_ids_never_write() {
        let mut h = mem_history();
        h.push(rec("one", "dict", 1));
        h.push(rec("two", "dict", 2));
        let before = std::fs::read(&h.path).unwrap();
        let csv = tmp();
        for invalid in ["+2", "02", " 2", "2 ", "", "18446744073709551616"] {
            let selection = Selection {
                revision: h.revision,
                ids: vec![invalid.into()],
            };
            assert_eq!(h.batch(&selection, Action::Pin).err(), Some("historyStale"));
            assert_eq!(h.export_csv(&csv, &selection).err(), Some("historyStale"));
        }
        for ids in [&[1, 2], &[2, 2], &[2, 9], &[2, 0]] {
            let selection = h.selection(ids);
            assert_eq!(
                h.batch(&selection, Action::Delete).err(),
                Some("historyStale")
            );
            assert_eq!(h.export_csv(&csv, &selection).err(), Some("historyStale"));
        }
        assert_eq!(std::fs::read(&h.path).unwrap(), before);
        let old = h.selection(&[2]);
        let mut replacement = h.list();
        replacement[0].result = "replacement".into();
        h.import_records(replacement, false);
        assert_eq!(h.batch(&old, Action::Pin).err(), Some("historyStale"));
        assert_eq!(h.export_csv(&csv, &old).err(), Some("historyStale"));
        assert!(!csv.exists());
        assert!(h.items.iter().all(|r| !r.pinned));
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn failed_commit_preserves_revision_records_and_local_cache() {
        let mut h = mem_history();
        let mut r = rec("protected", "dict", 7);
        r.cache_tag = Some(123);
        h.push(r);
        let original = h.path.clone();
        let before = std::fs::read(&original).unwrap();
        h.path = original.join("blocked");
        let selection = h.selection(&[1]);
        for action in [Action::Pin, Action::Delete] {
            assert_eq!(h.batch(&selection, action).err(), Some("historySaveFailed"));
            assert_eq!(h.revision, selection.revision);
            assert!(!h.items[0].pinned);
            assert!(h.cached("protected", "dict", 123).is_some());
        }
        for (selection, action) in [
            (selection, Action::Unpin),
            (h.selection(&[]), Action::Delete),
        ] {
            assert_eq!(h.batch(&selection, action).unwrap().changed, 0);
            assert_eq!(selection.revision, h.revision);
        }
        assert_eq!(std::fs::read(&original).unwrap(), before);
        let _ = std::fs::remove_file(original);
    }

    #[test]
    fn unchanged_batches_validate_all_ids_and_keep_the_full_snapshot() {
        let mut h = mem_history();
        for id in 1..=6 {
            h.items.push_back(Arc::new(Record {
                id,
                pinned: id % 2 == 0,
                ..Record::default()
            }));
        }
        let before = serde_json::to_vec(&h.snapshot()).unwrap();
        for (action, ids) in [
            (Action::Pin, &[2, 6][..]),
            (Action::Unpin, &[1, 5][..]),
            (Action::Delete, &[][..]),
        ] {
            let selection = h.selection(ids);
            let (members, pinned) = h.selected(&selection).unwrap();
            assert_eq!(pinned, if action == Action::Pin { 2 } else { 0 });
            assert_eq!(members.iter().filter(|&&v| v).count(), ids.len());
            let report = h.batch(&selection, action).unwrap();
            assert_eq!((report.changed, report.removed), (0, 0));
            assert_eq!(serde_json::to_vec(&report.snapshot).unwrap(), before);
        }
        for ids in [[2, 8], [6, 2], [2, 2]] {
            assert_eq!(
                h.batch(&h.selection(&ids), Action::Pin).err(),
                Some("historyStale")
            );
        }
        assert!(!h.path.exists());
    }

    #[test]
    fn batch_escape_check_matches_scalar_for_every_byte_and_position() {
        for len in 0..=64 {
            // Include high bytes and values just above a match to exercise borrows.
            let mut bytes = [0x80, 0xff, b' ', b'#', b']', 0x7f, b'!', b'~'].repeat(8);
            bytes.truncate(len);
            for i in 0..len {
                let original = bytes[i];
                for value in 0..=u8::MAX {
                    bytes[i] = value;
                    assert_eq!(
                        History::batch_needs_escape(&bytes),
                        value < 32 || matches!(value, b'"' | b'\\'),
                        "length {len}, position {i}, byte {value}"
                    );
                }
                bytes[i] = original;
            }
        }
    }

    #[test]
    fn batch_text_matches_serde_at_short_string_and_escape_boundaries() {
        let check = |text: &str| {
            let mut json = vec![b'['];
            History::write_batch_text(&mut json, text).unwrap();
            json.push(b']');
            assert_eq!(json, serde_json::to_vec(&[text]).unwrap());
        };
        check("");
        for ch in (0..=127).map(char::from).chain(['中', '🌏', '\u{2028}']) {
            for width in [4, 63, 64, 65] {
                let pad = "x".repeat(width - ch.len_utf8());
                check(&format!("{ch}{pad}"));
                check(&format!("{pad}{ch}"));
            }
        }
    }

    #[test]
    fn batch_reuses_only_matching_fields_across_edits_and_buffer_growth() {
        let mut h = mem_history();
        let long_app = "🌏\"\\\n".repeat(80);
        let fields = [
            ("dict", "A", Some(0)),
            ("dict", "A", Some(u64::MAX)),
            ("dict", "B", None),
            ("translate", "B", Some(1)),
            ("\t", long_app.as_str(), None),
            ("\t", long_app.as_str(), Some(2)),
            ("", "", None),
            ("", "", Some(3)),
        ];
        for (i, (mode, app, cache_tag)) in fields.into_iter().enumerate() {
            h.items.push_back(Arc::new(Record {
                id: i as u64 + 1,
                source: if i == 5 {
                    "中".repeat(4096)
                } else {
                    i.to_string()
                },
                result: format!("result {i}"),
                mode: mode.into(),
                app: app.into(),
                cache_tag,
                ts: u64::MAX - i as u64,
                ..Record::default()
            }));
        }
        for (action, ids) in [
            (Action::Pin, &[2, 6][..]),
            (Action::Unpin, &[2, 6][..]),
            (Action::Delete, &[1, 3, 4][..]),
        ] {
            h.batch(&h.selection(ids), action).unwrap();
            let expected = serde_json::to_vec(&HistoryEnvelope {
                schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
                items: &h.items,
            })
            .unwrap();
            assert!(std::fs::read(&h.path).unwrap() == expected);
        }
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn batch_disk_bytes_match_regular_save_for_escaped_text_and_empty_history() {
        let mut h = mem_history();
        for id in [1, 2, u64::MAX] {
            h.items.push_back(Arc::new(Record {
                id,
                pinned: id == 2,
                source: "\0\n\r\t\"\\中🌏".repeat(64),
                result: (0..=31).map(char::from).collect(),
                mode: "dict\"}".into(),
                cache_tag: (id != 1).then_some(id),
                app: "a\\b".into(),
                ts: id,
            }));
        }
        for (action, ids) in [
            (Action::Pin, &[u64::MAX][..]),
            (Action::Unpin, &[2][..]),
            (Action::Delete, &[u64::MAX, 1][..]),
            (Action::Delete, &[2][..]),
        ] {
            let report = h.batch(&h.selection(ids), action).unwrap();
            assert_eq!(report.changed, ids.len());
            let expected = serde_json::to_vec(&HistoryEnvelope {
                schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
                items: &h.items,
            })
            .unwrap();
            assert!(std::fs::read(&h.path).unwrap() == expected);
        }
        assert!(h.items.is_empty());
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn selection_checks_full_ids_and_display_order_even_when_low_bits_match() {
        let mut h = mem_history();
        for id in [1, 65, 129, 193, 257] {
            h.items.push_back(Arc::new(Record {
                id,
                pinned: id == 65 || id == 193,
                ..Default::default()
            }));
        }
        assert_eq!(
            h.selected(&h.selection(&[193, 1, 257])).unwrap().0,
            [true, false, false, true, true]
        );
        for ids in [[1, 65], [65, 65], [65, 321]] {
            assert_eq!(h.selected(&h.selection(&ids)), Err("historyStale"));
        }
        h.items.push_back(Arc::clone(&h.items[1]));
        assert_eq!(h.selected(&h.selection(&[65])), Err("historyStale"));
        assert!(!h.path.exists());
    }

    #[test]
    fn dense_selection_checks_every_bucket_and_colliding_rank() {
        let mut h = mem_history();
        for id in 1..=192 {
            h.items.push_back(Arc::new(Record {
                id,
                pinned: id % 3 == 0,
                ..Default::default()
            }));
        }
        let all: Vec<_> = (1..=192)
            .filter(|id| id % 3 == 0)
            .chain((1..=192).filter(|id| id % 3 != 0))
            .collect();
        assert_eq!(
            h.selected(&h.selection(&all)).unwrap(),
            (vec![true; 192], 64)
        );

        // All three IDs address bucket zero. ID 192 is pinned and displayed first.
        let csv = tmp();
        for ids in [[192, 64, 64], [192, 128, 64], [192, 64, 256]] {
            let selection = h.selection(&ids);
            assert_eq!(h.export_csv(&csv, &selection).err(), Some("historyStale"));
            assert_eq!(
                h.batch(&selection, Action::Delete).err(),
                Some("historyStale")
            );
        }
        assert!(!csv.exists() && !h.path.exists());
        let selection = h.selection(&[192, 64, 128]);
        h.export_csv(&csv, &selection).unwrap();
        let text = std::fs::read_to_string(&csv).unwrap();
        let ids: Vec<_> = text
            .lines()
            .skip(1)
            .map(|r| r.split_once(',').unwrap().0)
            .collect();
        assert_eq!(ids, ["192", "64", "128"]);
        let _ = std::fs::remove_file(csv);

        // A second occurrence in the queue must fail even after all ranks matched.
        h.items.push_back(Arc::clone(&h.items[127]));
        assert_eq!(h.selected(&selection), Err("historyStale"));
        assert!(!h.path.exists());
    }

    #[test]
    fn batch_and_csv_match_sparse_display_order_with_max_id() {
        let mut h = mem_history();
        for (id, pinned) in [
            (8, false),
            (3, true),
            (u64::MAX, false),
            (4, true),
            (2, false),
        ] {
            h.items.push_back(Arc::new(Record {
                id,
                pinned,
                cache_tag: Some(id),
                ..rec(&id.to_string(), "dict", id)
            }));
        }
        let initial = h.snapshot();
        let bytes = serde_json::to_vec(&initial).unwrap();
        let v: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(v["entries"][3]["id"], "18446744073709551615");
        assert_eq!(v["entries"][3].as_object().unwrap().len(), 7);
        let csv = tmp();
        let reversed = h.selection(&[8, 4, u64::MAX]);
        assert_eq!(h.export_csv(&csv, &reversed).err(), Some("historyStale"));
        assert_eq!(
            h.batch(&reversed, Action::Delete).err(),
            Some("historyStale")
        );
        assert!(!csv.exists() && !h.path.exists());

        let chosen = h.selection(&[4, 8, u64::MAX]);
        h.export_csv(&csv, &chosen).unwrap();
        let text = std::fs::read_to_string(&csv).unwrap();
        let ids: Vec<_> = text
            .lines()
            .skip(1)
            .map(|line| line.split_once(',').unwrap().0)
            .collect();
        assert_eq!(ids, ["4", "8", "18446744073709551615"]);
        let report = h.batch(&chosen, Action::Pin).unwrap();
        assert_eq!((report.changed, report.removed), (2, 0));
        assert_eq!(
            h.ordered().map(|r| r.id).collect::<Vec<_>>(),
            [8, 3, u64::MAX, 4, 2]
        );
        assert_eq!(serde_json::to_vec(&initial).unwrap(), bytes);
        let _ = std::fs::remove_file(csv);
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn batch_rejects_ambiguous_ids_and_preserves_large_ids_on_the_wire() {
        let mut h = mem_history();
        let mut r = rec("large", "dict", 1);
        r.id = 9007199254740993;
        h.push(r);
        let v = serde_json::to_value(h.snapshot()).unwrap();
        assert_eq!(v["entries"][0]["id"], "9007199254740993");
        let selection: Selection = serde_json::from_value(serde_json::json!({
            "revision": v["revision"], "ids": [v["entries"][0]["id"]]
        }))
        .unwrap();
        assert_eq!(h.batch(&selection, Action::Pin).unwrap().changed, 1);
        let selection = h.selection(&[9007199254740993]);
        h.items.push_back(h.items[0].clone());
        assert_eq!(
            h.batch(&selection, Action::Delete).err(),
            Some("historyStale")
        );
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn cached_history_survives_restart_and_respects_pins_and_deletion() {
        let mut h = mem_history();
        let mut r = rec("hello", "translate", 1);
        r.cache_tag = Some(u64::MAX);
        r.pinned = true;
        h.push(r);
        let mut h = History::load_at(h.path, 200);
        let original = h.list();
        assert_eq!(original[0].cache_tag, None);
        assert_eq!(
            h.cached("hello", "translate", u64::MAX).as_deref(),
            Some("译:hello")
        );
        assert_eq!(h.cached("Hello", "translate", u64::MAX), None);
        assert_eq!(h.cached("hello", "dict", u64::MAX), None);
        assert_eq!(h.cached("hello", "translate", 0), None);
        assert_eq!(h.clear(true), 0);
        assert!(h.delete(original[0].id));
        assert_eq!(h.cached("hello", "translate", u64::MAX), None);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn legacy_blank_and_imported_records_are_never_replayed() {
        let mut h = mem_history();
        let mut r = rec("x", "dict", 1);
        h.push(r.clone());
        assert_eq!(h.cached("x", "dict", 0), None);
        r.cache_tag = Some(0);
        h.import_records(vec![r.clone()], false);
        assert_eq!(h.cached("x", "dict", 0), None);
        r.result = " \n".into();
        h.push(r);
        assert_eq!(h.cached("x", "dict", 0), None);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn indexed_replay_keeps_newest_eligible_match_across_edits() {
        let mut h = mem_history();
        let push = |h: &mut History, source, mode, result: &str| {
            let mut row = rec(source, mode, 1);
            row.pinned = true;
            row.cache_tag = Some(7);
            row.result = result.into();
            h.push(row);
            h.items[0].id
        };
        push(&mut h, "a", "dict", "old");
        let newest = push(&mut h, "a", "dict", "new");
        push(&mut h, "a", "dict", "  ");
        push(&mut h, "a", "translate", "other mode");
        push(&mut h, "b", "dict", "other source");
        assert_eq!(h.cached("a", "dict", 7).as_deref(), Some("new"));
        assert_eq!(h.cached("a", "translate", 7).as_deref(), Some("other mode"));
        assert_eq!(h.cached("b", "dict", 7).as_deref(), Some("other source"));
        assert!(h.delete(newest));
        assert_eq!(h.cached("a", "dict", 7).as_deref(), Some("old"));
        let same_size = h.items.iter().map(|r| r.as_ref().clone()).collect();
        h.import_records(same_size, false);
        assert_eq!(h.by_tag.candidates(7).next(), None);
        assert_eq!(h.cached("a", "dict", 7), None);
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn replay_rechecks_tags_when_buckets_split_and_merge() {
        let mut h = mem_history();
        let row = |tag, result: &str| {
            Arc::new(Record {
                cache_tag: tag,
                result: result.into(),
                ..rec("same", "translate", 1)
            })
        };
        // At four rows the tags 1 and 5 collide. At five they split.
        h.items.extend([
            row(Some(5), "other"),
            row(None, "untagged"),
            row(Some(1), "new"),
            row(Some(1), "old"),
        ]);
        let check = |h: &mut History| {
            h.index_translations();
            assert_eq!(h.cached("same", "translate", 1).as_deref(), Some("new"));
            assert_eq!(h.cached("same", "translate", 5).as_deref(), Some("other"));
            assert_eq!(h.cached("same", "translate", 9), None);
        };
        check(&mut h);
        h.items.push_front(row(Some(1), "  "));
        check(&mut h);
        h.items.pop_back();
        check(&mut h);
        Arc::make_mut(&mut h.items[1]).cache_tag = None;
        h.index_translations();
        assert_eq!(h.cached("same", "translate", 5), None);
        assert_eq!(h.cached("same", "translate", 1).as_deref(), Some("new"));
    }

    #[test]
    fn replay_index_matches_scan_after_trim_and_wraparound() {
        let mut h = mem_history();
        for n in 0..=LIMIT_MIN {
            let mut row = rec(&n.to_string(), "translate", n as u64);
            row.cache_tag = Some(n as u64);
            h.items.push_front(Arc::new(row));
        }
        h.set_limit(LIMIT_MIN);
        assert_eq!(h.cached("0", "translate", 0), None);
        for n in 1..=LIMIT_MIN {
            assert_eq!(
                h.cached(&n.to_string(), "translate", n as u64),
                Some(format!("译:{n}"))
            );
        }
        let _ = std::fs::remove_file(h.path);
    }

    #[test]
    fn switching_target_preserves_the_pinned_translation_and_its_id() {
        let mut h = mem_history();
        let cfg = crate::config::Config::default();
        let tag =
            |lang: &str| crate::translation_request::Mode::Translate.cache_tag(&cfg, lang, "你好");
        let translated = |lang: &str, text: &str, ts| Record {
            cache_tag: Some(tag(lang)),
            result: text.to_owned(),
            ..rec("你好", "translate", ts)
        };
        h.push(translated("en", "Hello", 1));
        let id = h.list()[0].id;
        assert_eq!(h.toggle_pin(id), Some(true));
        h.push(translated("ja", "こんにちは", 2));
        let items = h.list();
        assert_eq!(items.len(), 2);
        assert!(items[0].pinned);
        assert_eq!(items[0].id, id);
        assert_eq!(items[0].result, "Hello");
        assert_ne!(items[1].id, id);
        assert_eq!(
            h.cached("你好", "translate", tag("ja")).as_deref(),
            Some("こんにちは")
        );

        // Only the latest unpinned variant is kept alongside the pin.
        h.push(translated("ko", "안녕하세요", 3));
        let mut h = History::load_at(h.path, 200);
        assert_eq!(h.list().len(), 2);
        assert_eq!(h.cached("你好", "translate", tag("ja")), None);
        assert_eq!(
            h.cached("你好", "translate", tag("ko")).as_deref(),
            Some("안녕하세요")
        );
        assert_eq!(h.clear(true), 1);
        assert_eq!(
            h.cached("你好", "translate", tag("en")).as_deref(),
            Some("Hello")
        );
        assert!(h.delete(id));
        assert!(h.list().is_empty());
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn pinned_legacy_record_survives_but_cannot_supply_a_cache_hit() {
        let mut h = mem_history();
        let mut legacy = rec("hello", "translate", 1);
        legacy.pinned = true;
        h.push(legacy);
        let id = h.list()[0].id;
        h.push(Record {
            cache_tag: Some(7),
            ..rec("hello", "translate", 2)
        });
        assert_eq!(h.list().len(), 2);
        assert_eq!(h.clear(true), 1);
        assert_eq!(h.list()[0].id, id);
        assert_eq!(h.cached("hello", "translate", 7), None);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn push_dedupes_same_source_and_mode() {
        let mut h = mem_history();
        h.push(rec("hello", "translate", 1));
        h.push(rec("world", "translate", 2));
        h.push(rec("hello", "translate", 3));
        let items = h.list();
        assert_eq!(items.len(), 2);
        // 最新的 hello 顶到最前，旧的被去掉了
        assert_eq!(items[0].source, "hello");
        assert_eq!(items[0].ts, 3);
        assert_eq!(items[1].source, "world");
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn different_mode_not_deduped() {
        let mut h = mem_history();
        h.push(rec("hello", "translate", 1));
        h.push(rec("hello", "dict", 2));
        assert_eq!(h.list().len(), 2);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn newest_first_ordering() {
        let mut h = mem_history();
        for i in 0..5 {
            h.push(rec(&format!("s{i}"), "translate", i));
        }
        let items = h.list();
        assert_eq!(items[0].source, "s4");
        assert_eq!(items[4].source, "s0");
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn truncates_at_cap() {
        let mut h = mem_history();
        for i in 0..205u64 {
            h.push(rec(&format!("s{i}"), "translate", i));
        }
        let items = h.list();
        assert_eq!(items.len(), 200);
        // 最新的留下来，最旧的被挤出去
        assert_eq!(items[0].source, "s204");
        assert_eq!(items[199].source, "s5");
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn persistence_round_trip() {
        let p = tmp();
        {
            let mut h = History::load_at(p.clone(), 200);
            h.push(rec("alpha", "translate", 1));
            h.push(rec("beta", "dict", 2));
        }
        let h2 = History::load_at(p.clone(), 200);
        let items = h2.list();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].source, "beta");
        assert_eq!(items[0].result, "译:beta");
        assert_eq!(items[1].source, "alpha");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn import_records_merge_dedupes_and_replace_overwrites() {
        let mut h = mem_history();
        h.push(rec("hello", "translate", 1));
        h.push(rec("world", "translate", 2));
        // 合并：完全相同的记录去重，新的进来并按 ts 倒序
        let added = h.import_records(
            vec![rec("hello", "translate", 1), rec("new", "dict", 9)],
            true,
        );
        assert_eq!(added, 1);
        let items = h.list();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].source, "new");
        assert_eq!(items[0].ts, 9);
        // 替换：整体覆盖
        let added = h.import_records(vec![rec("only", "dict", 5)], false);
        assert_eq!(added, 1);
        assert_eq!(h.list().len(), 1);
        assert_eq!(h.list()[0].source, "only");
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn corrupt_file_recovers_to_empty() {
        let p = tmp();
        std::fs::write(&p, b"[{broken").unwrap();
        let h = History::load_at(p.clone(), 200);
        assert!(h.list().is_empty());
        // 坏文件被改名留档，同名路径已空出来
        assert!(!p.exists());
        let dir = p.parent().unwrap();
        let baks: Vec<_> = std::fs::read_dir(dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".corrupt."))
            .collect();
        assert!(!baks.is_empty());
        for b in baks {
            let _ = std::fs::remove_file(b.path());
        }
    }

    // ---------- v0.7.3：历史 v2（id / 固定 / 容量上限） ----------

    #[test]
    fn push_assigns_monotonic_unique_ids() {
        let mut h = mem_history();
        h.push(rec("a", "translate", 1));
        h.push(rec("b", "translate", 2));
        h.push(rec("c", "translate", 3));
        let ids: Vec<u64> = h.list().iter().map(|r| r.id).collect();
        assert_eq!(ids.len(), 3);
        // 全部非零且唯一；后推入的 id 更大
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), 3);
        assert!(ids.iter().all(|&i| i > 0));
        let newest = h.list()[0].id;
        let oldest = h.list()[2].id;
        assert!(newest > oldest);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn legacy_file_without_id_gets_unique_monotonic_ids() {
        let p = tmp();
        // 手写一份旧版 history.json：没有 id / pinned 字段，且两条记录 ts 相同
        let legacy = r#"[
            {"source":"one","result":"译一","mode":"translate","app":"Safari","ts":100},
            {"source":"two","result":"译二","mode":"dict","app":"Books","ts":100},
            {"source":"three","result":"译三","mode":"translate","app":"Safari","ts":50}
        ]"#;
        std::fs::write(&p, legacy).unwrap();
        let h = History::load_at(p.clone(), 200);
        let items = h.list();
        assert_eq!(items.len(), 3);
        let ids: Vec<u64> = items.iter().map(|r| r.id).collect();
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), 3, "id 必须全部唯一：{ids:?}");
        assert!(ids.iter().all(|&i| i > 0));
        assert!(items.iter().all(|r| !r.pinned));
        // 升级已落盘：重载后 id 不变
        let h2 = History::load_at(p.clone(), 200);
        let ids2: Vec<u64> = h2.list().iter().map(|r| r.id).collect();
        assert_eq!(ids, ids2);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn toggle_pin_flips_and_survives_reload() {
        let p = tmp();
        let mut h = History::load_at(p.clone(), 200);
        h.push(rec("keep me", "translate", 1));
        h.push(rec("drop me", "translate", 2));
        let id = h.list().iter().find(|r| r.source == "keep me").unwrap().id;
        assert_eq!(h.toggle_pin(id), Some(true));
        assert!(h.list().iter().find(|r| r.id == id).unwrap().pinned);
        assert_eq!(h.toggle_pin(id), Some(false));
        assert!(!h.list().iter().find(|r| r.id == id).unwrap().pinned);
        assert_eq!(h.toggle_pin(999), None);
        // 固定状态落盘：重载后还在
        h.toggle_pin(id);
        let h2 = History::load_at(p.clone(), 200);
        assert!(h2.list().iter().find(|r| r.id == id).unwrap().pinned);
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn delete_removes_by_id() {
        let mut h = mem_history();
        h.push(rec("a", "translate", 1));
        h.push(rec("b", "translate", 2));
        let id = h.list()[1].id;
        assert!(h.delete(id));
        assert_eq!(h.list().len(), 1);
        assert_eq!(h.list()[0].source, "b");
        assert!(!h.delete(id)); // 再删一次：不存在
        assert!(!h.delete(12345));
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn clear_keep_pinned_flag() {
        let mut h = mem_history();
        h.push(rec("a", "translate", 1));
        h.push(rec("b", "translate", 2));
        h.push(rec("c", "translate", 3));
        let pin_id = h.list()[0].id;
        h.toggle_pin(pin_id);
        // keep_pinned=true：固定的留下，返回删掉的条数
        let removed = h.clear(true);
        assert_eq!(removed, 2);
        let rest = h.list();
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].id, pin_id);
        assert!(rest[0].pinned);
        // keep_pinned=false：连固定的一起清空
        let removed = h.clear(false);
        assert_eq!(removed, 1);
        assert!(h.list().is_empty());
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn push_never_evicts_pinned_while_unpinned_exist() {
        let mut h = mem_history();
        h.limit = 5; // 白盒：绕过 set_limit 的 50 下限
                     // 先放 3 条并固定最早的 a
        for (s, ts) in [("a", 1u64), ("b", 2), ("c", 3)] {
            h.push(rec(s, "translate", ts));
        }
        let pin_id = h.list().iter().find(|r| r.source == "a").unwrap().id;
        h.toggle_pin(pin_id);
        // 再塞 5 条：未固定的 b/c 先被挤出去，a 留着
        for i in 4..9 {
            h.push(rec(&format!("s{i}"), "translate", i));
        }
        let items = h.list();
        assert_eq!(items.len(), 5);
        assert!(items.iter().any(|r| r.source == "a" && r.pinned));
        assert!(!items.iter().any(|r| r.source == "b" || r.source == "c"));
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn pinned_items_can_exceed_limit_but_unpinned_evicted_first() {
        let mut h = mem_history();
        h.limit = 3; // 白盒：绕过 set_limit 的 50 下限
        for i in 0..3 {
            h.push(rec(&format!("p{i}"), "translate", i));
        }
        for r in h.list() {
            h.toggle_pin(r.id);
        }
        // 全部固定：再推新条目可以超限，但固定的一条都不能少
        h.push(rec("new", "translate", 9));
        let items = h.list();
        assert_eq!(items.len(), 4);
        assert!(items.iter().filter(|r| r.pinned).count() == 3);
        // 取消一条固定 → 立刻回收回上限
        let unpin = items.iter().find(|r| r.source == "p0").unwrap().id;
        h.toggle_pin(unpin);
        let items = h.list();
        assert_eq!(items.len(), 3);
        assert!(!items.iter().any(|r| r.source == "p0"));
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn set_limit_clamps_and_evicts() {
        let mut h = mem_history();
        h.set_limit(1); // 收敛到下限 50
        for i in 0..60 {
            h.push(rec(&format!("s{i}"), "translate", i));
        }
        assert_eq!(h.list().len(), LIMIT_MIN);
        h.set_limit(10_000); // 收敛到上限 1000
        assert_eq!(h.limit, LIMIT_MAX);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn list_floats_pinned_to_top() {
        let mut h = mem_history();
        h.push(rec("old", "translate", 1));
        h.push(rec("new", "translate", 2));
        let old_id = h.list().iter().find(|r| r.source == "old").unwrap().id;
        h.toggle_pin(old_id);
        let items = h.list();
        assert_eq!(items[0].source, "old"); // 固定项浮到最前
        assert!(items[0].pinned);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn snapshot_and_export_keep_pinned_order_without_cache_metadata() {
        let mut h = mem_history();
        let mut word = rec("Hello World", "translate", 1);
        word.result = "你好世界".into();
        word.app = "Safari".into();
        word.cache_tag = Some(7);
        h.push(word);
        let mut lookup = rec("Take off", "dict", 2);
        lookup.result = "起飞".into();
        lookup.app = "Books".into();
        lookup.pinned = true;
        h.push(lookup);

        let snapshot = serde_json::to_value(h.snapshot()).unwrap();
        assert_eq!(snapshot["entries"][0]["source"], "Take off");
        assert_eq!(snapshot["entries"][1]["result"], "你好世界");
        assert!(!snapshot.to_string().contains("cache_tag"));
        assert!(h.list().iter().all(|r| r.cache_tag.is_none()));
        let path = tmp();
        h.export_csv(&path, &h.selection(&[2, 1])).unwrap();
        let csv = std::fs::read_to_string(&path).unwrap();
        assert!(csv.find("Take off").unwrap() < csv.find("Hello World").unwrap());
        assert!(!csv.contains("cache_tag"));
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn export_csv_same_second_keeps_both_filters() {
        let dir = tmp_dir("csv-same-second");
        let mut h = mem_history();
        h.push(rec("word", "dict", 1));
        h.push(rec("sentence", "translate", 2));
        let path = dir.join("Glance-history-20261228-120000.csv");
        assert_eq!(h.export_csv(&path, &h.selection(&[1])).unwrap(), path);
        let first = std::fs::read_to_string(&path).unwrap();
        let second_path = h.export_csv(&path, &h.selection(&[2])).unwrap();

        assert_eq!(std::fs::read_to_string(&path).unwrap(), first);
        assert_eq!(
            second_path,
            dir.join("Glance-history-20261228-120000-2.csv")
        );
        let second = std::fs::read_to_string(second_path).unwrap();
        assert!(first.contains("word") && !first.contains("sentence"));
        assert!(second.contains("sentence") && !second.contains("word"));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 2);
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn export_csv_skips_existing_files_and_suffixes() {
        let dir = tmp_dir("csv-existing");
        let path = dir.join("history.csv");
        std::fs::write(&path, b"original").unwrap();
        std::fs::write(dir.join("history-2.csv"), b"prior").unwrap();
        let mut h = mem_history();
        h.items.push_back(Arc::new(rec("hidden", "dict", 1)));
        let actual = h.export_csv(&path, &h.selection(&[])).unwrap();

        assert_eq!(std::fs::read(&path).unwrap(), b"original");
        assert_eq!(std::fs::read(dir.join("history-2.csv")).unwrap(), b"prior");
        assert_eq!(actual, dir.join("history-3.csv"));
        let csv = std::fs::read_to_string(actual).unwrap();
        assert_eq!(csv, "\u{feff}id,source,result,mode,app,timestamp,pinned\n");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 3);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn export_csv_quotes_text_and_only_writes_search_matches() {
        let mut h = mem_history();
        let mut r = rec("=SUM(A1)", "translate", 42);
        r.result = "line, \"quoted\"\nnext".into();
        r.app = "Numbers".into();
        h.push(r);
        h.push(rec("other", "dict", 43));
        let path = tmp();
        assert_eq!(h.export_csv(&path, &h.selection(&[1])).unwrap(), path);
        let csv = std::fs::read_to_string(&path).unwrap();
        assert!(csv.starts_with("\u{feff}id,source,result,mode,app,timestamp,pinned\n"));
        assert!(csv.contains("\"'=SUM(A1)\""));
        assert!(csv.contains("\"line, \"\"quoted\"\"\nnext\""));
        assert!(!csv.contains("other"));
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn import_records_reissues_conflicting_ids() {
        let mut h = mem_history();
        h.push(rec("hello", "translate", 1));
        let existing_id = h.list()[0].id;
        // 恢复备份：一条撞 id、一条没 id，都补发新 id
        let mut clash = rec("world", "translate", 2);
        clash.id = existing_id;
        let added = h.import_records(vec![clash, rec("new", "dict", 9)], true);
        assert_eq!(added, 2);
        let ids: Vec<u64> = h.list().iter().map(|r| r.id).collect();
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), 3, "导入后 id 必须唯一：{ids:?}");
        let _ = std::fs::remove_file(&h.path);
    }

    // ---------- v0.8.5：schema_version 信封与 v0.4.1 无损迁移 ----------

    fn tmp_dir(name: &str) -> PathBuf {
        // 独立目录：留档断言不被共享 temp 目录里的其它文件污染
        let dir =
            std::env::temp_dir().join(format!("glance-history-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn bak_names(dir: &std::path::Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .filter(|n| n.ends_with(".bak"))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// v0.4.1（git 69c9e4e）真实落盘格式：serde_json::to_vec(&VecDeque<Record>)
    /// 写出的裸数组，没有 id / pinned / schema_version。
    const V041_HISTORY: &str = concat!(
        r#"[{"source":"hello","result":"你好","mode":"translate","app":"Safari","ts":1700000003},"#,
        r#"{"source":"leverage","result":"leverage\nv. 利用","mode":"dict","app":"Books","ts":1700000002},"#,
        r#"{"source":"world","result":"世界","mode":"translate","app":"Safari","ts":1700000001}]"#
    );

    #[test]
    fn v041_history_array_migrates_to_v1_envelope() {
        let dir = tmp_dir("v041");
        let p = dir.join("history.json");
        std::fs::write(&p, V041_HISTORY).unwrap();
        let h = History::load_at(p.clone(), 200);
        let items = h.list();
        // 零数据丢失：每条 source/result/mode/app/ts 原样保留
        assert_eq!(items.len(), 3);
        assert_eq!(items[0].source, "hello");
        assert_eq!(items[0].result, "你好");
        assert_eq!(items[0].app, "Safari");
        assert_eq!(items[0].ts, 1700000003);
        assert_eq!(items[1].mode, "dict");
        assert_eq!(items[2].source, "world");
        // 补发 id 全部唯一且非零
        let ids: Vec<u64> = items.iter().map(|r| r.id).collect();
        let mut sorted = ids.clone();
        sorted.sort_unstable();
        sorted.dedup();
        assert_eq!(sorted.len(), 3);
        assert!(ids.iter().all(|&i| i > 0));
        // 迁移前留档逐字节保留原件
        let bak = p.with_file_name("history.json.v0.pre-migrate.bak");
        assert_eq!(std::fs::read(&bak).unwrap(), V041_HISTORY.as_bytes());
        // 磁盘已重写成 v1 信封
        let disk: serde_json::Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(disk["schema_version"], 1);
        assert_eq!(disk["items"].as_array().unwrap().len(), 3);
        assert_eq!(disk["items"][0]["source"], "hello");
        // 幂等：重载 v1 信封不再产生留档，id 稳定
        let h2 = History::load_at(p.clone(), 200);
        assert_eq!(h2.list().iter().map(|r| r.id).collect::<Vec<_>>(), ids);
        let names = bak_names(&dir);
        assert_eq!(names.len(), 1, "{names:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn v1_history_envelope_loads_without_backup() {
        let dir = tmp_dir("v1env");
        let p = dir.join("history.json");
        std::fs::write(
            &p,
            r#"{"schema_version":1,"items":[{"id":7,"pinned":true,"source":"a","result":"b","mode":"dict","app":"X","ts":5}]}"#,
        )
        .unwrap();
        let h = History::load_at(p.clone(), 200);
        let items = h.list();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, 7);
        assert!(items[0].pinned);
        assert!(bak_names(&dir).is_empty(), "v1 文件不应产生留档");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn future_schema_history_snapshots_and_never_rewrites() {
        let dir = tmp_dir("v99");
        let p = dir.join("history.json");
        let raw = r#"{"schema_version":99,"items":[{"id":3,"source":"x","result":"y","mode":"translate","app":"A","ts":9}],"future_blob":{"z":1}}"#;
        std::fs::write(&p, raw).unwrap();
        let h = History::load_at(p.clone(), 200);
        // 尽力载入：认识的 items 保留
        let items = h.list();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].source, "x");
        assert_eq!(items[0].id, 3);
        // 原件绝不被回写降级 + .future-v99.bak 快照
        assert_eq!(std::fs::read(&p).unwrap(), raw.as_bytes());
        assert_eq!(
            std::fs::read(dir.join("history.json.future-v99.bak")).unwrap(),
            raw.as_bytes()
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn history_v0_envelope_missing_version_is_migrated() {
        let dir = tmp_dir("v0env");
        let p = dir.join("history.json");
        // 假想的无版本信封（手写/其它工具产物）：同样按 v0 升级
        std::fs::write(
            &p,
            r#"{"items":[{"id":4,"source":"s","result":"r","mode":"dict","app":"a","ts":1}]}"#,
        )
        .unwrap();
        let h = History::load_at(p.clone(), 200);
        assert_eq!(h.list().len(), 1);
        assert!(dir.join("history.json.v0.pre-migrate.bak").exists());
        let disk: serde_json::Value = serde_json::from_slice(&std::fs::read(&p).unwrap()).unwrap();
        assert_eq!(disk["schema_version"], 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
