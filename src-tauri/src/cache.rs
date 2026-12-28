//! 翻译结果缓存。同一条译文被反复读取时，直接检查最近使用的槽位。

use std::collections::{hash_map::Entry, HashMap};

pub struct Cache {
    cap: usize,
    index: HashMap<u64, Bucket>,
    // 槽位只追加或原地复用，扩容不会改变下标。非空时按使用顺序连成双向环。
    slots: Vec<Slot>,
    newest: usize,
}

// A tag normally identifies one source. Allocate an extra list only if
// different sources share a tag, and always check the exact source on lookup.
enum Bucket {
    One(usize),
    Many(Vec<usize>),
}

impl Bucket {
    fn indices(&self) -> &[usize] {
        match self {
            Self::One(i) => std::slice::from_ref(i),
            Self::Many(indices) => indices,
        }
    }

    fn add(&mut self, i: usize) {
        match self {
            Self::One(first) => *self = Self::Many(vec![*first, i]),
            Self::Many(indices) => indices.push(i),
        }
    }

    fn evict(index: &mut HashMap<u64, Self>, tag: u64, i: usize) {
        if let Entry::Occupied(mut entry) = index.entry(tag) {
            match entry.get_mut() {
                Self::One(_) => {
                    entry.remove();
                }
                Self::Many(indices) => {
                    indices.retain(|&slot| slot != i);
                    if let &[remaining] = indices.as_slice() {
                        entry.insert(Self::One(remaining));
                    }
                }
            }
        }
    }
}

struct Slot {
    tag: u64,
    source: String,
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

    fn find(&self, tag: u64, source: &str) -> Option<usize> {
        self.index
            .get(&tag)?
            .indices()
            .iter()
            .copied()
            .find(|&i| self.slots[i].source == source)
    }

    pub fn get(&mut self, tag: u64, source: &str) -> Option<String> {
        let last = self.slots.get(self.newest)?;
        if last.tag == tag && last.source == source {
            return Some(last.value.clone());
        }
        let i = self.find(tag, source)?;
        self.touch(i);
        Some(self.slots[i].value.clone())
    }

    pub fn put(&mut self, tag: u64, source: String, value: String) {
        if self.cap == 0 {
            return;
        }
        if let Some(i) = self.find(tag, &source) {
            self.slots[i].value = value;
            self.touch(i);
            return;
        }
        let i = self.slots.len();
        if i == self.cap {
            // 最新项的下一项就是最旧项，覆盖它再移动游标，环的顺序无需调整。
            let oldest = self.slots[self.newest].next;
            let slot = &mut self.slots[oldest];
            Bucket::evict(&mut self.index, slot.tag, oldest);
            slot.tag = tag;
            slot.source = source;
            slot.value = value;
            self.newest = oldest;
        } else {
            // 首个槽位自成一环，后续新项插在最新项与最旧项之间。
            let next = self.slots.get(self.newest).map_or(0, |s| s.next);
            self.slots.push(Slot {
                tag,
                source,
                value,
                prev: self.newest,
                next,
            });
            self.slots[self.newest].next = i;
            self.slots[next].prev = i;
            self.newest = i;
        }
        self.index
            .entry(tag)
            .and_modify(|bucket| bucket.add(self.newest))
            .or_insert(Bucket::One(self.newest));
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
        c.put(1, "a".into(), "1".into());
        c.put(2, "b".into(), "2".into());
        c.put(3, "c".into(), "3".into());
        assert_eq!(c.get(1, "a"), None);
        assert_eq!(c.get(2, "b").as_deref(), Some("2"));
        assert_eq!(c.get(3, "c").as_deref(), Some("3"));
    }

    #[test]
    fn get_promotes_to_mru() {
        // 真正的 LRU：访问最旧的键能保护它不被淘汰
        let mut c = Cache::new(2);
        c.put(1, "a".into(), "1".into());
        c.put(2, "b".into(), "2".into());
        assert_eq!(c.get(1, "a").as_deref(), Some("1")); // a 现在比 b 新
        c.put(3, "c".into(), "3".into()); // 淘汰的应该是 b 而不是 a
        assert_eq!(c.get(1, "a").as_deref(), Some("1"));
        assert_eq!(c.get(2, "b"), None);
        assert_eq!(c.get(3, "c").as_deref(), Some("3"));
    }

    #[test]
    fn put_existing_updates_value_and_recency() {
        let mut c = Cache::new(2);
        c.put(1, "a".into(), "1".into());
        c.put(2, "b".into(), "2".into());
        c.put(1, "a".into(), "9".into()); // 更新值 + 提升 recency
        assert_eq!(c.len(), 2);
        c.put(3, "c".into(), "3".into()); // 淘汰 b
        assert_eq!(c.get(1, "a").as_deref(), Some("9"));
        assert_eq!(c.get(2, "b"), None);
    }

    #[test]
    fn cap_zero_is_safe() {
        let mut c = Cache::new(0);
        c.put(1, "a".into(), "1".into());
        assert_eq!(c.len(), 0);
        assert_eq!(c.get(1, "a"), None);
        c.put(1, "a".into(), "2".into());
        assert_eq!(c.get(1, "a"), None);
    }

    #[test]
    fn cap_one_works() {
        let mut c = Cache::new(1);
        c.put(1, "a".into(), "1".into());
        c.put(2, "b".into(), "2".into());
        assert_eq!(c.get(1, "a"), None);
        assert_eq!(c.get(2, "b").as_deref(), Some("2"));
    }

    #[test]
    fn miss_returns_none() {
        let mut c = Cache::new(4);
        assert_eq!(c.get(14, "nope"), None);
    }

    #[test]
    fn repeated_hits_and_overwrites_preserve_the_next_victim() {
        let mut c = Cache::new(3);
        for (tag, key) in [(1, "a"), (2, "b"), (3, "c")] {
            c.put(tag, key.into(), key.into());
        }
        for _ in 0..128 {
            assert_eq!(c.get(3, "c").as_deref(), Some("c"));
            assert_eq!(c.get(13, "missing"), None);
        }
        c.put(2, "b".into(), "updated".into());
        c.put(2, "b".into(), "latest".into());
        for _ in 0..128 {
            assert_eq!(c.get(3, "c").as_deref(), Some("c"));
            assert_eq!(c.get(2, "b").as_deref(), Some("latest"));
        }
        c.put(4, "d".into(), "d".into());
        assert_eq!(c.get(1, "a"), None);
        c.put(5, "e".into(), "e".into());
        assert_eq!(c.get(3, "c"), None);
        assert_eq!(c.get(2, "b").as_deref(), Some("latest"));
        assert_eq!(c.len(), 3);
    }

    #[test]
    fn same_tag_and_same_source_are_both_required() {
        let mut c = Cache::new(3);
        c.put(0, "猫".into(), "cat".into());
        c.put(0, "犬".into(), "dog".into());
        c.put(u64::MAX, "猫".into(), "chat".into());
        assert_eq!(c.get(0, "鳥"), None);
        assert_eq!(c.get(0, "猫").as_deref(), Some("cat"));
        c.put(0, "猫".into(), "kitten".into());
        c.put(1, "鳥".into(), "bird".into());
        assert_eq!(c.get(0, "犬"), None);
        assert_eq!(c.get(u64::MAX, "猫").as_deref(), Some("chat"));
        assert_eq!(c.get(0, "猫").as_deref(), Some("kitten"));
        assert_eq!(c.get(1, "鳥").as_deref(), Some("bird"));
    }

    #[test]
    fn mixed_access_matches_a_simple_lru() {
        // Force frequent collisions and eviction from multi-slot buckets.
        let tag = |key: &str| key.bytes().map(u64::from).sum::<u64>() % 13;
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
                    cache.put(tag(&key), key.clone(), value.clone());
                    model.push((key, value));
                    if model.len() > cap {
                        model.remove(0);
                    }
                } else {
                    let expected = old.as_ref().map(|(_, v)| v.as_str());
                    assert_eq!(
                        cache.get(tag(&key), &key).as_deref(),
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
                    assert_eq!(
                        cache
                            .index
                            .values()
                            .map(|b| b.indices().len())
                            .sum::<usize>(),
                        model.len()
                    );
                    let mut i = cache.newest;
                    for (key, value) in model.iter().rev() {
                        let slot = &cache.slots[i];
                        assert_eq!((&slot.source, &slot.value), (key, value));
                        assert_eq!(slot.tag, tag(key));
                        assert!(cache.index[&slot.tag].indices().contains(&i));
                        assert_eq!(cache.slots[slot.prev].next, i);
                        i = slot.prev;
                    }
                    assert_eq!(i, cache.newest);
                }
            }
        }
    }
}
