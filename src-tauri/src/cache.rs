//! 翻译结果缓存。只要没有写入，LRU 调序不会改变已有的槽位编号。

pub struct Cache {
    cap: usize,
    index: TagIndex,
    // 槽位只追加或原地复用，扩容不会改变下标。非空时按使用顺序连成双向环。
    slots: Vec<Slot>,
    newest: usize,
}

/// Request tags are already hashes. A bucket points to the last inserted
/// position, with one link per slot or history row. Callers still compare the
/// full tag and source since different requests can land in the same bucket.
#[derive(Default)]
pub(crate) struct TagIndex {
    heads: Vec<usize>,
    links: Vec<usize>,
}

impl TagIndex {
    const END: usize = usize::MAX;

    pub(crate) fn reset(&mut self, len: usize) {
        self.heads.clear();
        if len != 0 {
            self.heads.resize(len.next_power_of_two(), Self::END);
        }
        // Old links are unreachable until insert overwrites them.
        self.links.resize(len, Self::END);
    }

    fn bucket(&self, tag: u64) -> usize {
        tag as usize & (self.heads.len() - 1)
    }

    pub(crate) fn insert(&mut self, tag: u64, i: usize) {
        let bucket = self.bucket(tag);
        self.links[i] = std::mem::replace(&mut self.heads[bucket], i);
    }

    fn remove(&mut self, tag: u64, i: usize) {
        let bucket = self.bucket(tag);
        let next = self.links[i];
        let mut previous = Self::END;
        let mut current = self.heads[bucket];
        while current != i {
            previous = current;
            current = self.links[current];
        }
        if previous == Self::END {
            self.heads[bucket] = next;
        } else {
            self.links[previous] = next;
        }
    }

    pub(crate) fn candidates(&self, tag: u64) -> impl Iterator<Item = usize> + '_ {
        let mut pos = if self.heads.is_empty() {
            Self::END
        } else {
            self.heads[self.bucket(tag)]
        };
        std::iter::from_fn(move || {
            let current = pos;
            pos = *self.links.get(current)?;
            Some(current)
        })
    }
}

// Neither string grows in place. Keep only its pointer and length in
// each slot, including when a translation is replaced without eviction.
struct Slot {
    tag: u64,
    source: Box<str>,
    value: Box<str>,
    prev: usize,
    next: usize,
}

/// Identifies an exact hit until the next write. Never follow a tag into
/// another slot: different sources can have the same tag.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct HitSlot {
    index: usize,
    tag: u64,
}

impl HitSlot {
    pub(crate) const LONG_TEXT_BYTES: usize = 128;

    // Long hints pack this index beside their byte offsets. Large caches
    // can still use the full index for normal lookups.
    pub(crate) fn compact_index(self) -> Option<u16> {
        self.index.try_into().ok()
    }

    pub(crate) fn from_compact(index: u16, tag: u64) -> Self {
        Self {
            index: usize::from(index),
            tag,
        }
    }

    pub(crate) fn tag(self) -> u64 {
        self.tag
    }
}

impl Slot {
    #[inline]
    fn matches(&self, tag: u64, source: &str) -> bool {
        self.tag == tag && self.source.as_ref() == source
    }
}

// Shrinking an overallocated String can cost more than copying a short
// replacement. An equal-length box already owns exactly the storage we need.
// bench-cache.sh --round12 also measures small shrinks and long copies.
#[inline(always)]
fn replace_text(dst: &mut Box<str>, src: String) {
    const MAX_COPY_BYTES: usize = 256;
    const MIN_SPARE_BYTES: usize = 16;
    if src.capacity() - src.len() >= MIN_SPARE_BYTES
        && src.len() <= MAX_COPY_BYTES
        && src.len() == dst.len()
    {
        copy_into_box(dst, &src);
    } else {
        *dst = src.into_boxed_str();
    }
}

// Only equal byte lengths can reuse an exact-size allocation.
#[inline(never)]
fn copy_into_box(dst: &mut Box<str>, src: &str) {
    debug_assert_eq!(dst.len(), src.len());
    let mut buf = String::from(std::mem::take(dst));
    src.clone_into(&mut buf);
    *dst = buf.into_boxed_str();
}

#[inline]
fn replace_borrowed(dst: &mut Box<str>, src: &str) {
    if dst.len() == src.len() {
        copy_into_box(dst, src);
    } else {
        *dst = src.into();
    }
}

impl Cache {
    pub fn new(cap: usize) -> Self {
        Self {
            cap,
            index: TagIndex::default(),
            slots: Vec::new(),
            newest: 0,
        }
    }

    fn find(&self, tag: u64, source: &str) -> Option<usize> {
        self.index
            .candidates(tag)
            .find(|&i| self.slots[i].matches(tag, source))
    }

    /// A successful lookup promotes this exact slot to newest.
    #[inline(always)]
    pub(crate) fn get_with_slot(&mut self, tag: u64, source: &str) -> Option<(HitSlot, String)> {
        let value = self.get(tag, source)?;
        Some((
            HitSlot {
                index: self.newest,
                tag,
            },
            value,
        ))
    }

    // Borrow a comparison reference without changing the eviction order.
    pub(crate) fn source_at(&self, hit: HitSlot) -> Option<&str> {
        let slot = self.slots.get(hit.index)?;
        (slot.tag == hit.tag).then_some(&slot.source)
    }

    #[inline(always)]
    pub(crate) fn get_at(&mut self, hit: HitSlot, source: &str) -> Option<String> {
        let slot = self.slots.get(hit.index)?;
        if slot.tag != hit.tag || slot.source.len() != source.len() {
            return None;
        }
        // Reject common-prefix edits cheaply. The sampled bytes are only
        // filters: the full source must match, including unsampled bytes.
        if source.len() >= 8 {
            let tail = source.len() - 8;
            if slot.source.as_bytes()[tail..] != source.as_bytes()[tail..] {
                return None;
            }
        }
        if source.len() >= HitSlot::LONG_TEXT_BYTES {
            let mid = source.len() / 2;
            if slot.source.as_bytes()[mid - 4..mid + 4] != source.as_bytes()[mid - 4..mid + 4] {
                return None;
            }
        }
        if slot.source.as_ref() != source {
            return None;
        }
        let value = slot.value.as_ref().to_owned();
        if self.newest != hit.index {
            self.touch(hit.index);
        }
        Some(value)
    }

    pub fn get(&mut self, tag: u64, source: &str) -> Option<String> {
        let last = self.slots.get(self.newest)?;
        if last.matches(tag, source) {
            return Some(last.value.as_ref().to_owned());
        }
        let i = self.find(tag, source)?;
        self.touch(i);
        Some(self.slots[i].value.as_ref().to_owned())
    }

    pub fn put(&mut self, tag: u64, source: String, value: String) {
        if self.cap == 0 {
            return;
        }
        if let Some(i) = self.find(tag, &source) {
            replace_text(&mut self.slots[i].value, value);
            self.touch(i);
            return;
        }
        if self.slots.len() == self.cap {
            let slot = self.evict_oldest(tag);
            replace_text(&mut slot.source, source);
            replace_text(&mut slot.value, value);
        } else {
            self.insert_new(tag, source.into_boxed_str(), value.into_boxed_str());
        }
    }

    pub(crate) fn put_borrowed(&mut self, tag: u64, source: &str, value: &str) {
        if self.cap == 0 {
            return;
        }
        if let Some(i) = self.find(tag, source) {
            replace_borrowed(&mut self.slots[i].value, value);
            self.touch(i);
        } else if self.slots.len() == self.cap {
            let slot = self.evict_oldest(tag);
            replace_borrowed(&mut slot.source, source);
            replace_borrowed(&mut slot.value, value);
        } else {
            self.insert_new(tag, source.into(), value.into());
        }
    }

    // The successor of the newest slot is the oldest. Reuse it without
    // relinking the ring. Both write paths install the same index entry.
    #[inline(always)]
    fn evict_oldest(&mut self, tag: u64) -> &mut Slot {
        let oldest = self.slots[self.newest].next;
        let slot = &mut self.slots[oldest];
        self.index.remove(slot.tag, oldest);
        slot.tag = tag;
        self.newest = oldest;
        self.index.insert(tag, oldest);
        slot
    }

    fn insert_new(&mut self, tag: u64, source: Box<str>, value: Box<str>) {
        let i = self.slots.len();
        if i == 0 {
            self.index.reset(self.cap);
        }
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
        self.index.insert(tag, i);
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

    #[cfg(target_pointer_width = "64")]
    #[test]
    fn slot_stores_no_spare_string_capacities() {
        assert_eq!(std::mem::size_of::<Slot>(), 56);
    }

    #[test]
    fn spare_capacity_and_slot_reuse_preserve_exact_source_checks() {
        let mut cache = Cache::new(1);
        for len in [0, 7, 8, 9, 127, 128, 129, 4096] {
            let mut source = String::with_capacity(len + 256);
            if len != 0 {
                source.push_str("猫\0");
                source.push_str(&"x".repeat(len - source.len()));
            }
            let expected = source.clone();
            cache.put(7, source, len.to_string());
            let (slot, _) = cache.get_with_slot(7, &expected).unwrap();
            assert_eq!(cache.source_at(slot), Some(expected.as_str()));
            for pos in [3, len / 2, len.saturating_sub(1)] {
                if pos >= len {
                    continue;
                }
                let mut edited = expected.clone();
                edited.replace_range(pos..=pos, "y");
                assert_eq!(cache.get_at(slot, &edited), None);
            }
            let mut replacement = String::with_capacity(256);
            replacement.push_str("updated");
            cache.put(7, expected.clone(), replacement);
            let (updated, value) = cache.get_with_slot(7, &expected).unwrap();
            assert_eq!(value, "updated");
            assert_eq!(cache.get_at(updated, &expected).as_deref(), Some("updated"));
        }
    }

    #[test]
    fn equal_length_updates_and_evictions_reuse_short_buffers() {
        let spare = |text: &str, extra| {
            let mut s = String::with_capacity(text.len() + extra);
            s.push_str(text);
            s
        };
        for len in [4, 127, 128, 255, 256, 257, 4096] {
            let tail = "x".repeat(len - 4);
            let (a, b, c) = (
                format!("猫\0{tail}"),
                format!("🦀{tail}"),
                format!("abcd{tail}"),
            );
            let mut cache = Cache::new(1);
            cache.put(7, a.clone(), b.clone());
            let (hit, _) = cache.get_with_slot(7, &a).unwrap();
            let source = cache.slots[0].source.as_ptr();
            let value = cache.slots[0].value.as_ptr();

            cache.put(7, spare(&a, 8), spare(&c, 16));
            assert_eq!(cache.get_at(hit, &a).as_ref(), Some(&c));
            assert_eq!(cache.slots[0].source.as_ptr(), source);
            if len <= 256 {
                assert_eq!(cache.slots[0].value.as_ptr(), value);
            }

            cache.put(7, spare(&b, 16), spare(&a, 256));
            assert_eq!(cache.get_at(hit, &a), None);
            assert_eq!(cache.get(7, &b).as_ref(), Some(&a));
            if len <= 256 {
                assert_eq!(cache.slots[0].source.as_ptr(), source);
                assert_eq!(cache.slots[0].value.as_ptr(), value);
            }

            cache.put(7, spare(&a, 15), spare(&c, 8));
            assert_eq!(cache.get(7, &a).as_ref(), Some(&c));

            // Exact inputs can transfer their own allocations without a copy.
            let (key, translation) = (c.clone(), b.clone());
            let transferred = (key.as_ptr(), translation.as_ptr());
            cache.put(7, key, translation);
            let slot = &cache.slots[0];
            assert_eq!((slot.source.as_ptr(), slot.value.as_ptr()), transferred);
            assert_eq!(cache.get(7, &c).as_ref(), Some(&b));
        }
    }

    #[test]
    fn borrowed_replacements_reuse_each_equal_length_box_independently() {
        for len in [4, 127, 128, 256, 257, 4096] {
            let tail = "x".repeat(len - 4);
            let (a, b) = (format!("猫\0{tail}"), format!("🦀{tail}"));
            let mut cache = Cache::new(1);
            cache.put_borrowed(7, &a, &b);
            let (hit, _) = cache.get_with_slot(7, &a).unwrap();
            let source = cache.slots[0].source.as_ptr();
            let value = cache.slots[0].value.as_ptr();

            cache.put_borrowed(7, &a, &a);
            assert_eq!(cache.get(7, &a).as_ref(), Some(&a));
            assert_eq!(cache.slots[0].value.as_ptr(), value);
            cache.put_borrowed(7, &b, "");
            assert_eq!(cache.get_at(hit, &a), None);
            assert_eq!(cache.get(7, &b).as_deref(), Some(""));
            assert_eq!(cache.slots[0].source.as_ptr(), source);
            cache.put_borrowed(7, &b, &a);
            let value = cache.slots[0].value.as_ptr();
            cache.put_borrowed(8, "", &b);
            assert_eq!(cache.get(8, "").as_ref(), Some(&b));
            assert_eq!(cache.slots[0].value.as_ptr(), value);
        }
    }

    #[test]
    fn compact_indices_never_alias_larger_slots() {
        let mut slot = HitSlot {
            index: usize::from(u16::MAX),
            tag: u64::MAX,
        };
        assert!(HitSlot::from_compact(slot.compact_index().unwrap(), slot.tag()) == slot);
        slot.index += 1;
        assert_eq!(slot.compact_index(), None);
    }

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
    fn different_tags_in_one_bucket_keep_independent_lru_positions() {
        let mut c = Cache::new(3);
        for tag in [0, 4, 8] {
            c.put(tag, "same".into(), tag.to_string());
        }
        assert_eq!(c.get(12, "same"), None);
        assert_eq!(c.get(0, "same").as_deref(), Some("0"));
        c.put(12, "same".into(), "12".into()); // unlink the middle of the chain
        assert_eq!(c.get(4, "same"), None);
        c.put(8, "same".into(), "updated".into());
        assert_eq!(c.get(0, "same").as_deref(), Some("0"));
        c.put(1, "other".into(), "1".into()); // unlink the head into another bucket
        assert_eq!(c.get(12, "same"), None);
        assert_eq!(c.get(8, "same").as_deref(), Some("updated"));
        assert_eq!(c.get(0, "same").as_deref(), Some("0"));
    }

    #[test]
    fn mixed_access_matches_a_simple_lru() {
        // Force frequent collisions and eviction from multi-slot buckets.
        let tag = |key: &str| key.bytes().map(u64::from).sum::<u64>() % 13;
        for cap in [0, 1, 2, 7, 32, 512] {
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
                    let mut input = key.clone();
                    let mut output = value.clone();
                    if seed & 4 != 0 {
                        input.reserve(256);
                    }
                    if seed & 8 != 0 {
                        output.reserve(256);
                    }
                    if seed & 16 == 0 {
                        cache.put(tag(&key), input, output);
                    } else {
                        cache.put_borrowed(tag(&key), &input, &output);
                    }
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
                    let mut seen = vec![false; cache.len()];
                    for bucket in 0..cache.index.heads.len() {
                        for i in cache.index.candidates(bucket as u64) {
                            assert!(!seen[i]);
                            seen[i] = true;
                            assert_eq!(cache.index.bucket(cache.slots[i].tag), bucket);
                        }
                    }
                    assert!(seen.into_iter().all(|v| v));
                    let mut i = cache.newest;
                    for (key, value) in model.iter().rev() {
                        let slot = &cache.slots[i];
                        assert_eq!(
                            (slot.source.as_ref(), slot.value.as_ref()),
                            (key.as_str(), value.as_str())
                        );
                        assert_eq!(slot.tag, tag(key));
                        assert_eq!(cache.find(slot.tag, key), Some(i));
                        assert_eq!(cache.slots[slot.prev].next, i);
                        i = slot.prev;
                    }
                    assert_eq!(i, cache.newest);
                }
            }
        }
    }
}
