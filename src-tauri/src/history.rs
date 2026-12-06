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

#[derive(Default)]
pub struct History {
    items: VecDeque<Record>,
}

fn path() -> PathBuf {
    let base = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    base.join("Library/Application Support/Glance/history.json")
}

impl History {
    pub fn load() -> Self {
        let items = std::fs::read_to_string(path())
            .ok()
            .and_then(|s| serde_json::from_str::<VecDeque<Record>>(&s).ok())
            .unwrap_or_default();
        Self { items }
    }

    fn save(&self) {
        let p = path();
        if let Some(d) = p.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        if let Ok(json) = serde_json::to_vec(&self.items) {
            let tmp = p.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(tmp, p);
            }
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
