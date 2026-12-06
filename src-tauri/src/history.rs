//! 最近的翻译记录（本机保存，最多 200 条）
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::PathBuf;

const CAP: usize = 200;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Record {
    pub source: String,
    pub result: String,
    pub mode: String,
    pub app: String,
    pub ts: u64,
}

pub struct History {
    items: VecDeque<Record>,
    path: PathBuf,
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/history.json")
}

impl History {
    pub fn load() -> Self {
        Self::load_at(path())
    }

    fn load_at(p: PathBuf) -> Self {
        // 损坏文件改名留档后从空历史重新开始
        let (items, _backup) = crate::storage::load_json_or_backup::<VecDeque<Record>>(&p);
        Self { items, path: p }
    }

    fn save(&self) {
        if let Ok(json) = serde_json::to_vec(&self.items) {
            let _ = crate::storage::atomic_write(&self.path, &json, true);
        }
    }

    pub fn push(&mut self, r: Record) {
        // 同一段原文重复翻译只保留最新一条
        self.items.retain(|x| !(x.source == r.source && x.mode == r.mode));
        self.items.push_front(r);
        self.items.truncate(CAP);
        self.save();
    }

    pub fn list(&self) -> Vec<Record> {
        self.items.iter().cloned().collect()
    }

    pub fn clear(&mut self) {
        self.items.clear();
        self.save();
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
        }
    }

    fn mem_history() -> History {
        // 指到一个不存在的路径：push 照常写文件，但互不影响
        History { items: VecDeque::new(), path: tmp() }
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
        for i in 0..(CAP as u64 + 5) {
            h.push(rec(&format!("s{i}"), "translate", i));
        }
        let items = h.list();
        assert_eq!(items.len(), CAP);
        // 最新的留下来，最旧的被挤出去
        assert_eq!(items[0].source, format!("s{}", CAP as u64 + 4));
        assert_eq!(items[CAP - 1].source, "s5");
        let _ = std::fs::remove_file(&h.path);
    }

    #[test]
    fn persistence_round_trip() {
        let p = tmp();
        {
            let mut h = History::load_at(p.clone());
            h.push(rec("alpha", "translate", 1));
            h.push(rec("beta", "dict", 2));
        }
        let h2 = History::load_at(p.clone());
        let items = h2.list();
        assert_eq!(items.len(), 2);
        assert_eq!(items[0].source, "beta");
        assert_eq!(items[0].result, "译:beta");
        assert_eq!(items[1].source, "alpha");
        let _ = std::fs::remove_file(&p);
    }

    #[test]
    fn corrupt_file_recovers_to_empty() {
        let p = tmp();
        std::fs::write(&p, b"[{broken").unwrap();
        let h = History::load_at(p.clone());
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
}
