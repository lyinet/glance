//! 翻译结果缓存：真·LRU，同样的文字不再花第二次 token。
//! `order` 队首是最久未用的条目，命中/写入都会把键挪到队尾。

use std::collections::{HashMap, VecDeque};

pub struct Cache {
    cap: usize,
    map: HashMap<String, String>,
    /// 队首 = 最久未用，队尾 = 最近使用
    order: VecDeque<String>,
}

impl Cache {
    pub fn new(cap: usize) -> Self {
        Self { cap, map: HashMap::new(), order: VecDeque::new() }
    }

    /// 命中后把该键提升为最近使用（否则就是 FIFO 而非 LRU）
    pub fn get(&mut self, k: &str) -> Option<String> {
        let v = self.map.get(k)?.clone();
        self.touch(k);
        Some(v)
    }

    pub fn put(&mut self, k: String, v: String) {
        if self.cap == 0 {
            return;
        }
        if self.map.insert(k.clone(), v).is_some() {
            // 已存在的键：更新值并提升为新近使用，不重复入队
            self.touch(&k);
            return;
        }
        while self.order.len() >= self.cap {
            match self.order.pop_front() {
                Some(old) => {
                    self.map.remove(&old);
                }
                None => break,
            }
        }
        self.order.push_back(k);
    }

    pub fn len(&self) -> usize {
        self.map.len()
    }

    /// 把键挪到队尾（最近使用）
    fn touch(&mut self, k: &str) {
        if let Some(pos) = self.order.iter().position(|x| x == k) {
            self.order.remove(pos);
        }
        self.order.push_back(k.to_string());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evicts_oldest_when_full() {
        let mut c = Cache::new(2);
        c.put("a".into(), "1".into());
        c.put("b".into(), "2".into());
        c.put("c".into(), "3".into());
        assert_eq!(c.get("a"), None);
        assert_eq!(c.get("b").as_deref(), Some("2"));
        assert_eq!(c.get("c").as_deref(), Some("3"));
    }

    #[test]
    fn get_promotes_to_mru() {
        // 真正的 LRU：访问最旧的键能保护它不被淘汰
        let mut c = Cache::new(2);
        c.put("a".into(), "1".into());
        c.put("b".into(), "2".into());
        assert_eq!(c.get("a").as_deref(), Some("1")); // a 现在比 b 新
        c.put("c".into(), "3".into()); // 淘汰的应该是 b 而不是 a
        assert_eq!(c.get("a").as_deref(), Some("1"));
        assert_eq!(c.get("b"), None);
        assert_eq!(c.get("c").as_deref(), Some("3"));
    }

    #[test]
    fn put_existing_updates_value_and_recency() {
        let mut c = Cache::new(2);
        c.put("a".into(), "1".into());
        c.put("b".into(), "2".into());
        c.put("a".into(), "9".into()); // 更新值 + 提升 recency
        assert_eq!(c.len(), 2);
        c.put("c".into(), "3".into()); // 淘汰 b
        assert_eq!(c.get("a").as_deref(), Some("9"));
        assert_eq!(c.get("b"), None);
    }

    #[test]
    fn cap_zero_is_safe() {
        let mut c = Cache::new(0);
        c.put("a".into(), "1".into());
        assert_eq!(c.len(), 0);
        assert_eq!(c.get("a"), None);
        c.put("a".into(), "2".into());
        assert_eq!(c.get("a"), None);
    }

    #[test]
    fn cap_one_works() {
        let mut c = Cache::new(1);
        c.put("a".into(), "1".into());
        c.put("b".into(), "2".into());
        assert_eq!(c.get("a"), None);
        assert_eq!(c.get("b").as_deref(), Some("2"));
    }

    #[test]
    fn miss_returns_none() {
        let mut c = Cache::new(4);
        assert_eq!(c.get("nope"), None);
    }
}
