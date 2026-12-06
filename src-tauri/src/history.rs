//! 最近的翻译记录（本机保存，默认最多 200 条，可在 50..=1000 间调）
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::PathBuf;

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
    pub app: String,
    pub ts: u64,
}

pub struct History {
    items: VecDeque<Record>,
    path: PathBuf,
    limit: usize,
    /// 下一个待发的 id（只增不减，重启后也不与存量冲突）
    next_id: u64,
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/history.json")
}

impl History {
    pub fn load_with_limit(limit: usize) -> Self {
        Self::load_at(path(), limit)
    }

    fn load_at(p: PathBuf, limit: usize) -> Self {
        // 损坏文件改名留档后从空历史重新开始
        let (mut items, _backup) = crate::storage::load_json_or_backup::<VecDeque<Record>>(&p);
        // 旧版记录没有 id：从现存最大值起单调补发，保证固定/删除能唯一定位
        let mut next_id = items.iter().map(|r| r.id).max().unwrap_or(0) + 1;
        let mut upgraded = false;
        for r in &mut items {
            if r.id == 0 {
                r.id = next_id;
                next_id += 1;
                upgraded = true;
            }
        }
        let h = Self {
            items,
            path: p,
            limit: limit.clamp(LIMIT_MIN, LIMIT_MAX),
            next_id,
        };
        // 补发过 id 就顺手落盘，免得下次启动再补一遍
        if upgraded {
            h.save();
        }
        h
    }

    /// 调整容量上限（设置里改了 history_limit）：收敛范围，立刻按新规回收
    pub fn set_limit(&mut self, limit: usize) {
        self.limit = limit.clamp(LIMIT_MIN, LIMIT_MAX);
        self.evict_over_limit(0);
        self.save();
    }

    fn save(&self) {
        if let Ok(json) = serde_json::to_vec(&self.items) {
            let _ = crate::storage::atomic_write(&self.path, &json, true);
        }
    }

    /// 给一条记录分配新 id（带 id 进来的——如备份恢复——就尊重原值）
    fn assign_id(&mut self, r: &mut Record) {
        if r.id == 0 {
            r.id = self.next_id;
        }
        self.next_id = self.next_id.max(r.id) + 1;
    }

    /// 超出上限时从最旧开始逐条移除未固定的记录；全是固定记录时允许超限。
    /// skip 以内的头部条目不参与淘汰（刚推入的新记录不能把自己挤掉）。
    fn evict_over_limit(&mut self, skip: usize) {
        while self.items.len() > self.limit {
            match self.items.iter().rposition(|r| !r.pinned).filter(|&i| i >= skip) {
                Some(i) => {
                    self.items.remove(i);
                }
                None => break,
            }
        }
    }

    pub fn push(&mut self, mut r: Record) {
        // 同一段原文重复翻译只保留最新一条
        self.items.retain(|x| !(x.source == r.source && x.mode == r.mode));
        self.assign_id(&mut r);
        self.items.push_front(r);
        // 新条目不算可淘汰名额：全固定时再推一条允许暂时超限
        self.evict_over_limit(1);
        self.save();
    }

    /// 固定/取消固定一条记录，返回新的固定状态；id 不存在返回 None
    pub fn toggle_pin(&mut self, id: u64) -> Option<bool> {
        let r = self.items.iter_mut().find(|r| r.id == id)?;
        r.pinned = !r.pinned;
        let pinned = r.pinned;
        // 取消固定后可能立刻超限
        self.evict_over_limit(0);
        self.save();
        Some(pinned)
    }

    /// 按 id 删除一条记录，返回是否真的删掉了
    pub fn delete(&mut self, id: u64) -> bool {
        if let Some(i) = self.items.iter().position(|r| r.id == id) {
            self.items.remove(i);
            self.save();
            true
        } else {
            false
        }
    }

    pub fn list(&self) -> Vec<Record> {
        let mut v: Vec<Record> = self.items.iter().cloned().collect();
        // 固定的浮到最前（稳定排序：固定组内仍按时间倒序）
        v.sort_by_key(|r| !r.pinned);
        v
    }

    /// 清空历史；keep_pinned=true 时固定记录保留。返回删除条数。
    pub fn clear(&mut self, keep_pinned: bool) -> usize {
        let before = self.items.len();
        self.items.retain(|r| keep_pinned && r.pinned);
        let removed = before - self.items.len();
        self.save();
        removed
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
            if seen.insert((r.source.clone(), r.mode.clone(), r.ts)) {
                if r.id == 0 || !used_ids.insert(r.id) {
                    r.id = 0; // 交给 assign_id 补发
                }
                self.assign_id(&mut r);
                used_ids.insert(r.id);
                self.items.push_back(r);
                added += 1;
            }
        }
        self.items.make_contiguous().sort_by_key(|r| std::cmp::Reverse(r.ts));
        self.evict_over_limit(0);
        self.save();
        added
    }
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
        }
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
        let added = h.import_records(vec![rec("hello", "translate", 1), rec("new", "dict", 9)], true);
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
}
