//! 翻译结果缓存。同一条译文被反复读取时，直接检查最近使用的槽位。

use std::collections::{hash_map::Entry, HashMap};

pub struct Cache {
    cap: usize,
    index: HashMap<String, usize>,
    // 槽位只追加或原地复用，扩容不会改变下标。非空时按使用顺序连成双向环。
    slots: Vec<Slot>,
    newest: usize,
}

struct Slot {
    key: String,
    value: String,
    prev: usize,
    next: usize,
}

impl Cache {
    pub fn new(cap: usize) -> Self {
        Self {
            cap,
            index: HashMap::new(),
            slots: Vec::new(),
            newest: 0,
        }
    }

    pub fn get(&mut self, k: &str) -> Option<String> {
        let last = self.slots.get(self.newest)?;
        if last.key == k {
            return Some(last.value.clone());
        }
        let i = *self.index.get(k)?;
        self.touch(i);
        Some(self.slots[i].value.clone())
    }

    pub fn put(&mut self, k: String, v: String) {
        if self.cap == 0 {
            return;
        }
        let vacant = match self.index.entry(k) {
            Entry::Occupied(entry) => {
                let i = *entry.get();
                self.slots[i].value = v;
                self.touch(i);
                return;
            }
            Entry::Vacant(entry) => entry,
        };

        let key = vacant.key().clone();
        let i = self.slots.len();
        if i == self.cap {
            // 最新项的下一项就是最旧项，覆盖它再移动游标，环的顺序无需调整。
            let oldest = self.slots[self.newest].next;
            vacant.insert(oldest);
            let slot = &mut self.slots[oldest];
            self.index.remove(&slot.key);
            slot.key = key;
            slot.value = v;
            self.newest = oldest;
        } else {
            // 首个槽位自成一环，后续新项插在最新项与最旧项之间。
            let next = self.slots.get(self.newest).map_or(0, |s| s.next);
            vacant.insert(i);
            self.slots.push(Slot {
                key,
                value: v,
                prev: self.newest,
                next,
            });
            self.slots[self.newest].next = i;
            self.slots[next].prev = i;
            self.newest = i;
        }
    }

    pub fn len(&self) -> usize {
        self.slots.len()
    }

    fn touch(&mut self, i: usize) {
        if i == self.newest {
            return;
        }
        let oldest = self.slots[self.newest].next;
        if i != oldest {
            // 中间项先脱离原位置，再接到最新项之后。提升最旧项只需移动游标。
            let prev = self.slots[i].prev;
            let next = self.slots[i].next;
            self.slots[prev].next = next;
            self.slots[next].prev = prev;
            self.slots[i].prev = self.newest;
            self.slots[i].next = oldest;
            self.slots[self.newest].next = i;
            self.slots[oldest].prev = i;
        }
        self.newest = i;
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

    #[test]
    fn repeated_hits_and_overwrites_preserve_the_next_victim() {
        let mut c = Cache::new(3);
        for key in ["a", "b", "c"] {
            c.put(key.into(), key.into());
        }
        for _ in 0..128 {
            assert_eq!(c.get("c").as_deref(), Some("c"));
            assert_eq!(c.get("missing"), None);
        }
        c.put("b".into(), "updated".into());
        c.put("b".into(), "latest".into());
        for _ in 0..128 {
            assert_eq!(c.get("c").as_deref(), Some("c"));
            assert_eq!(c.get("b").as_deref(), Some("latest"));
        }
        c.put("d".into(), "d".into());
        assert_eq!(c.get("a"), None);
        c.put("e".into(), "e".into());
        assert_eq!(c.get("c"), None);
        assert_eq!(c.get("b").as_deref(), Some("latest"));
        assert_eq!(c.len(), 3);
    }

    #[test]
    fn mixed_access_matches_a_simple_lru() {
        for cap in [0, 1, 2, 32, 512] {
            let mut cache = Cache::new(cap);
            // 用独立的顺序表作为参照，最旧的项排在最前。
            let mut model: Vec<(String, String)> = Vec::new();
            let mut seed = 42_u32;
            for step in 0..20_000 {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let key = match step % 10 {
                    0..=2 => String::new(),
                    3..=4 => "重复".into(),
                    _ => format!("k{}", (seed as usize >> 8) % (cap * 2 + 3)),
                };
                let old = model
                    .iter()
                    .position(|(k, _)| *k == key)
                    .map(|i| model.remove(i));
                if seed & 3 == 0 {
                    let value = step.to_string();
                    cache.put(key.clone(), value.clone());
                    model.push((key, value));
                    if model.len() > cap {
                        model.remove(0);
                    }
                } else {
                    let expected = old.as_ref().map(|(_, v)| v.as_str());
                    assert_eq!(
                        cache.get(&key).as_deref(),
                        expected,
                        "cap={cap} step={step}"
                    );
                    if let Some(entry) = old {
                        model.push(entry);
                    }
                }
                assert_eq!(cache.len(), model.len(), "cap={cap} step={step}");
                if step % 97 == 0 || step == 19_999 {
                    // 检查整个环的正反链接、键值以及索引，包括尚未再次读取的项。
                    assert_eq!(cache.index.len(), model.len());
                    let mut i = cache.newest;
                    for (key, value) in model.iter().rev() {
                        let slot = &cache.slots[i];
                        assert_eq!((&slot.key, &slot.value), (key, value));
                        assert_eq!(cache.index.get(key), Some(&i));
                        assert_eq!(cache.slots[slot.prev].next, i);
                        i = slot.prev;
                    }
                    assert_eq!(i, cache.newest);
                }
            }
        }
    }
}
