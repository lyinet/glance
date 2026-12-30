//! Identity of a translation request, shared by the HTTP client and both caches.
use super::cache::{Cache, HitSlot};
use crate::config::Config;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::ops::Range;
use std::sync::{Arc, Weak};

#[derive(Hash)]
pub enum Mode {
    Translate,
    Dictionary { context: Option<String> },
    Subtitle { previous: Vec<String> },
    Explain,
}

impl Mode {
    pub fn temperature(&self, cfg: &Config) -> f32 {
        match self {
            Self::Explain => cfg.temperature.max(0.5),
            _ => cfg.temperature,
        }
    }

    fn prefix(&self, cfg: &Config, target: &str) -> DefaultHasher {
        // Bump the revision when the built-in prompts change. Hash typed fields
        // separately so arbitrary characters in OCR text cannot shift a boundary.
        // Only this tag accompanies existing history, never the prompts or context.
        let mut hash = DefaultHasher::new();
        (
            "glance-translation-v1",
            &cfg.active_profile_id,
            cfg.base_url.trim().trim_end_matches('/'),
            &cfg.model,
            self.temperature(cfg).to_bits(),
            target,
            &cfg.translation_style,
            cfg.extra_prompt.trim(),
            cfg.custom_prompt.trim(),
            self,
        )
            .hash(&mut hash);
        hash
    }

    pub fn cache_tag(&self, cfg: &Config, target: &str, text: &str) -> u64 {
        finish_tag(self.prefix(cfg, target), text)
    }
}

// Keep the v1 field order and typed string boundary for saved history.
fn finish_tag(mut prefix: DefaultHasher, text: &str) -> u64 {
    text.hash(&mut prefix);
    prefix.finish()
}

// Cover a complete rotation of the app's 512 entries. A larger test or
// library cache must still have a fixed upper bound on auxiliary storage.
const LONG_SLOTS: usize = 512;
const MAX_SAMPLE_COLLISIONS: usize = 16;
// Small tables are cheaper to scan directly.
const RANGE_THRESHOLD: usize = 32;

// Only a rejection filter. A matching sample still needs the exact slot's
// tag and the entire source, even for edits outside the sampled window.
#[derive(Clone, Copy, PartialEq, Eq)]
struct LongHint {
    tag: u64,
    index: u16,
    offsets: [u16; 2],
    sample: [u8; 2],
}

impl LongHint {
    fn slot(&self) -> HitSlot {
        HitSlot::from_compact(self.index, self.tag)
    }

    fn new(index: u16, tag: u64, text: &str, offsets: [u16; 2]) -> Self {
        Self {
            index,
            tag,
            offsets,
            sample: offsets.map(|offset| text.as_bytes()[offset as usize]),
        }
    }

    fn edges(text: &str) -> [u16; 2] {
        [0, (text.len() - 1).min(u16::MAX as usize) as u16]
    }

    // Compare against one resident passage, not all previous candidates.
    // The two outermost edits can distinguish passages with identical ends
    // even when the reference itself has an edit at a different position.
    fn offsets(text: &str, other: &str) -> [u16; 2] {
        const BLOCK: usize = 128;
        let end = text.len().min(u16::MAX as usize + 1);
        let mut changes = text.as_bytes()[..end]
            .chunks(BLOCK)
            .zip(other.as_bytes()[..end].chunks(BLOCK))
            .enumerate()
            .filter(|(_, (a, b))| a != b);
        let Some(left) = changes.next() else {
            return Self::edges(text);
        };
        let (j, (c, d)) = changes.next_back().unwrap_or(left);
        let (i, (a, b)) = left;
        let first = a.iter().zip(b).position(|(x, y)| x != y).unwrap_or(0);
        let last = c.iter().zip(d).rposition(|(x, y)| x != y).unwrap_or(0);
        [(i * BLOCK + first) as u16, (j * BLOCK + last) as u16]
    }

    #[inline]
    fn matches(&self, text: &str) -> bool {
        let bytes = text.as_bytes();
        bytes.get(self.offsets[1] as usize) == Some(&self.sample[1])
            && bytes.get(self.offsets[0] as usize) == Some(&self.sample[0])
    }
}

#[derive(Default, Clone, Copy, Debug, PartialEq, Eq)]
enum LongProbe {
    #[default]
    Full,
    OneMiss,
    PredictionOnly,
}

#[derive(Default)]
struct LongHits {
    // Allocate only after a long memory hit. Retain capacity across writes.
    hints: Vec<LongHint>,
    // Same indices as hints. Scan one byte per candidate before loading
    // offsets or following the slot into the main cache.
    checks: Vec<u8>,
    // Bound the reverse scan for large mixed tables. Each range includes
    // every occurrence of one check byte, possibly with gaps.
    check_ranges: Vec<Range<u16>>,
    probe: usize,
    window: Option<u16>,
    mode: LongProbe,
    // Once checks diverge, keep using the index until the next clear.
    // A replacement need not rescan the whole table to prove uniformity.
    mixed_checks: bool,
    // Keep probe pointing to the successor for replacement and miss recovery.
    repeated: bool,
}

impl LongHits {
    // The window is shared by the whole table. A shorter query may not
    // reach it, in which case its length and tail still participate.
    fn check(&self, text: &str) -> u8 {
        let bytes = text.as_bytes();
        let mut sample = u64::from_be_bytes(*bytes.last_chunk().unwrap());
        if let Some(start) = self.window {
            if let Some(word) = bytes.get(start as usize..).and_then(<[u8]>::first_chunk) {
                sample ^= u64::from_be_bytes(*word).rotate_left(17);
            }
        }
        let bits = sample ^ (sample >> 32) ^ text.len() as u64;
        (bits.wrapping_mul(0x9e37_79b9_7f4a_7c15) >> 56) as u8
    }

    fn clear(&mut self) {
        self.hints.clear();
        self.checks.clear();
        self.check_ranges.clear();
        self.probe = 0;
        self.window = None;
        self.mode = LongProbe::Full;
        self.mixed_checks = false;
        self.repeated = false;
    }

    #[inline]
    fn advance(&mut self, i: usize) {
        let next = if i + 1 == self.hints.len() { 0 } else { i + 1 };
        self.repeated = self.mode == LongProbe::Full && next == self.probe;
        self.probe = next;
        self.mode = LongProbe::Full;
    }

    #[inline]
    fn prediction(&self) -> usize {
        if !self.repeated || self.mode != LongProbe::Full {
            return self.probe;
        }
        // Only a confirmed hit in a nonempty table can arm a repeat.
        if self.probe == 0 {
            self.hints.len() - 1
        } else {
            self.probe - 1
        }
    }

    // Read big-endian words so the last byte in memory is the least
    // significant one. Borrow across lanes can only mark earlier bytes,
    // never change the rightmost match.
    #[inline(always)]
    fn last_check(mut checks: &[u8], check: u8) -> Option<usize> {
        const ONES: u64 = u64::from_ne_bytes([1; 8]);
        const HIGH: u64 = u64::from_ne_bytes([0x80; 8]);
        if checks.last() == Some(&check) {
            return Some(checks.len() - 1);
        }
        let repeated = u64::from_ne_bytes([check; 8]);
        while let Some((rest, word)) = checks.split_last_chunk::<8>() {
            let diff = u64::from_be_bytes(*word) ^ repeated;
            let matches = diff.wrapping_sub(ONES) & !diff & HIGH;
            if matches != 0 {
                return Some(checks.len() - 1 - matches.trailing_zeros() as usize / 8);
            }
            checks = rest;
        }
        checks.iter().rposition(|&byte| byte == check)
    }

    #[inline(always)]
    fn get(&mut self, entries: &mut Cache, text: &str) -> Option<(u64, String)> {
        // After consecutive hits on one passage, predict it again. A miss
        // restores the usual next-slot prediction. Two consecutive misses
        // suspend the scan without discarding any hints.
        let probe = self.prediction();
        let predicted = self.hints.get(probe)?;
        let mut collisions = 0;
        if predicted.matches(text) {
            let slot = predicted.slot();
            if let Some(hit) = entries.get_at(slot, text) {
                self.advance(probe);
                return Some((slot.tag(), hit));
            }
            collisions = 1;
        }
        if self.mode == LongProbe::PredictionOnly || self.hints.len() == 1 {
            return None;
        }
        // Skip the index for small or uniform sets unless the slot
        // immediately before the prediction might match. The indexed
        // scan checks that slot first, even if the table is very large.
        let small = self.hints.len() <= MAX_SAMPLE_COLLISIONS;
        if self.window.is_none()
            && (small || !self.mixed_checks)
            && (probe == 0 || !self.hints[probe - 1].matches(text))
        {
            if !small && self.check(text) != self.checks[0] {
                return None;
            }
            for (i, hint) in self.hints.iter().enumerate().rev() {
                if hint.matches(text) && i != probe {
                    let slot = hint.slot();
                    if let Some(hit) = entries.get_at(slot, text) {
                        self.advance(i);
                        return Some((slot.tag(), hit));
                    }
                    collisions += 1;
                    if collisions == MAX_SAMPLE_COLLISIONS {
                        self.mode = LongProbe::PredictionOnly;
                        return None;
                    }
                }
            }
            return None;
        }
        self.get_indexed(entries, text, probe, collisions)
    }

    fn get_indexed(
        &mut self,
        entries: &mut Cache,
        text: &str,
        probe: usize,
        mut collisions: usize,
    ) -> Option<(u64, String)> {
        // Search backwards from the prediction, wrapping once. Shrink the
        // slice past each matching byte so no slot is compared twice.
        let check = self.check(text);
        let (start, end) = if let Some(range) = self.check_ranges.get(check as usize) {
            (range.start as usize, range.end as usize)
        } else {
            (0, self.checks.len())
        };
        // Either intersection can be empty when the prediction lies
        // outside the bucket or the byte has never occurred.
        for range in [start..probe.min(end), (probe + 1).max(start)..end] {
            if range.is_empty() {
                continue;
            }
            let start = range.start;
            let mut checks = &self.checks[range];
            while let Some(offset) = Self::last_check(checks, check) {
                checks = &checks[..offset];
                let i = start + offset;
                let hint = &self.hints[i];
                if !hint.matches(text) {
                    continue;
                }
                let slot = hint.slot();
                if let Some(hit) = entries.get_at(slot, text) {
                    self.advance(i);
                    return Some((slot.tag(), hit));
                }
                // Even the whole sampling window can be identical. Bound
                // full comparisons and let remember reuse any skipped slot.
                collisions += 1;
                if collisions == MAX_SAMPLE_COLLISIONS {
                    self.mode = LongProbe::PredictionOnly;
                    return None;
                }
            }
        }
        None
    }

    fn index_check(&mut self, i: usize) {
        if !self.mixed_checks || self.checks.len() < RANGE_THRESHOLD {
            return;
        }
        // On first use backfill earlier checks, then update one range
        // per hit inserted. Replacing a slot can leave a loose bound,
        // but last_check still verifies the actual check byte.
        let indices = if self.check_ranges.is_empty() {
            self.check_ranges.resize(256, 0..0);
            0..self.checks.len()
        } else {
            i..i + 1
        };
        for j in indices {
            let range = &mut self.check_ranges[self.checks[j] as usize];
            if range.end == 0 || j < range.start as usize {
                range.start = j as u16;
            }
            range.end = range.end.max(j as u16 + 1);
        }
    }

    fn remember(&mut self, slot: HitSlot, entries: &Cache, text: &str) {
        let Some(index) = slot.compact_index() else {
            // A confirmed hit can still be returned without saving a hint.
            self.mode = LongProbe::Full;
            return;
        };
        // A shortened scan may have skipped this exact slot.
        if self.mode == LongProbe::PredictionOnly {
            if let Some(i) = self.hints.iter().position(|h| h.slot() == slot) {
                self.advance(i);
                return;
            }
        }

        // Search from the back so a single outlier at the front doesn't
        // give a whole family of similar passages identical samples.
        let edges = LongHint::edges(text);
        let mut offsets = edges;
        for anchor in self.hints.iter_mut().rev() {
            if let Some(other) = entries
                .source_at(anchor.slot())
                .filter(|s| s.len() == text.len())
            {
                offsets = LongHint::offsets(text, other);
                if anchor.offsets == edges {
                    *anchor = LongHint::new(anchor.index, anchor.tag, other, offsets);
                }
                // A common suffix can hide a varying field. Learn one window
                // only if it covers all edits in the first pair. This needs
                // just one old check to be recomputed, even in a large table.
                if self.checks.len() == 1
                    && offsets[1] - offsets[0] < 8
                    && self.checks[0] == self.check(text)
                {
                    self.window = Some(offsets[1].saturating_sub(7));
                    self.checks[0] = self.check(other);
                }
                break;
            }
        }
        let hint = LongHint::new(index, slot.tag(), text, offsets);
        let check = self.check(text);
        if let Some(&first) = self.checks.first() {
            self.mixed_checks |= check != first;
        }
        let i = if self.hints.len() < LONG_SLOTS {
            self.checks.push(check);
            self.hints.push(hint);
            self.hints.len() - 1
        } else {
            // Spread replacements by tag, excluding the previous hit.
            // Only the main LRU decides which translation is evicted.
            let offset = slot.tag() as usize % (LONG_SLOTS - 1);
            let i = (self.probe + offset) % LONG_SLOTS;
            self.checks[i] = check;
            self.hints[i] = hint;
            i
        };
        self.index_check(i);
        self.advance(i);
        // Two different appends can both wrap the successor to zero.
        self.repeated = false;
    }
}

const SHORT_SETS: usize = 8;

// Two candidates per set keep alternating texts hot even when they collide.
// This selector never contributes to a saved tag.
#[inline]
fn short_key(text: &str) -> (usize, u8) {
    let bytes = text.as_bytes();
    if let Some(last) = bytes.last_chunk::<8>() {
        // Include interior edits in otherwise identical templates. Leave
        // the last byte out of the loop so the final word is read once
        // for aligned lengths and overlaps the previous word otherwise.
        let mut rest = &bytes[..bytes.len() - 1];
        let mut sample = bytes.len() as u64;
        while let Some((chunk, next)) = rest.split_first_chunk::<8>() {
            sample = sample
                .rotate_left(17)
                .wrapping_add(u64::from_le_bytes(*chunk));
            rest = next;
        }
        sample = sample
            .rotate_left(17)
            .wrapping_add(u64::from_be_bytes(*last));
        // Fold high bits down before taking the high bits of the product.
        let mixed = (sample ^ (sample >> 32)).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        return short_parts((mixed >> 32) as u32);
    }
    let sample = match (bytes.first_chunk::<4>(), bytes.last_chunk::<4>()) {
        (Some(head), Some(tail)) => {
            u32::from_le_bytes(*head).rotate_left(13) ^ u32::from_be_bytes(*tail)
        }
        _ => match bytes {
            [] => 0,
            [first, ..] => u32::from(*first) << 8 | u32::from(bytes[bytes.len() - 1]),
        },
    };
    // Fibonacci hashing spreads small differences over the high bits.
    let mixed = (sample ^ bytes.len() as u32).wrapping_mul(0x9e37_79b9);
    short_parts(mixed)
}

#[inline]
fn short_parts(mixed: u32) -> (usize, u8) {
    // Separate bits select the set and cheaply reject unrelated candidates.
    // Reserve zero for empty slots. A match still requires get_at's full check.
    let set = (mixed >> (u32::BITS - SHORT_SETS.ilog2())) as usize;
    (set, (mixed >> 16) as u8 | 1)
}

#[derive(Default)]
struct TranslationPrefix {
    config: Weak<Config>,
    target: &'static str,
    hash: DefaultHasher,
    // Short requests shouldn't evict long hits or scan all their slots.
    short: [[HitSlot; 2]; SHORT_SETS],
    short_checks: [[u8; 2]; SHORT_SETS],
    long: LongHits,
}

impl TranslationPrefix {
    fn matches(&self, cfg: &Arc<Config>, target: &str) -> bool {
        // Weak keeps the allocation identity unique without keeping old
        // settings alive. Arc::make_mut detaches it even on a sole owner.
        std::ptr::eq(self.config.as_ptr(), Arc::as_ptr(cfg))
            && (std::ptr::eq(self.target, target) || self.target == target)
    }

    fn clear_hits(&mut self) {
        self.short_checks.fill([0; 2]);
        self.long.clear();
    }

    #[inline(always)]
    fn lookup_short(&mut self, entries: &mut Cache, text: &str) -> (u64, Option<String>) {
        // After a write there are no hints. Defer grouping until a hit
        // actually needs recording, so cold misses only compute the v1 tag.
        let key = (self.short_checks != [[0; 2]; SHORT_SETS]).then(|| short_key(text));
        if let Some((i, check)) = key {
            for j in 0..2 {
                if self.short_checks[i][j] == check {
                    let slot = self.short[i][j];
                    if let Some(hit) = entries.get_at(slot, text) {
                        return (slot.tag(), Some(hit));
                    }
                }
            }
        }
        let tag = finish_tag(self.hash.clone(), text);
        let Some((slot, hit)) = entries.get_with_slot(tag, text) else {
            return (tag, None);
        };
        let (i, check) = key.unwrap_or_else(|| short_key(text));
        self.short[i] = [slot, self.short[i][0]];
        self.short_checks[i] = [check, self.short_checks[i][0]];
        (tag, Some(hit))
    }

    fn lookup_long(&mut self, entries: &mut Cache, text: &str) -> (u64, Option<String>) {
        if let Some((tag, hit)) = self.long.get(entries, text) {
            return (tag, Some(hit));
        }
        let tag = finish_tag(self.hash.clone(), text);
        let Some((slot, hit)) = entries.get_with_slot(tag, text) else {
            self.long.mode = match self.long.mode {
                LongProbe::Full => LongProbe::OneMiss,
                _ => LongProbe::PredictionOnly,
            };
            return (tag, None);
        };
        self.long.remember(slot, entries, text);
        (tag, Some(hit))
    }
}

/// Only plain translations reuse a prefix. Contextual requests keep their
/// full tag calculation and never leave context strings in this state.
pub struct TranslationCache {
    entries: Cache,
    // Auto target selection can alternate between two languages.
    prefixes: [TranslationPrefix; 2],
    active: usize,
}

impl TranslationCache {
    pub fn new(cap: usize) -> Self {
        Self {
            entries: Cache::new(cap),
            prefixes: Default::default(),
            active: 0,
        }
    }

    fn switch_prefix(&mut self, cfg: &Arc<Config>, target: &'static str) {
        self.active ^= 1;
        let other = &mut self.prefixes[self.active];
        if !other.matches(cfg, target) {
            other.config = Arc::downgrade(cfg);
            other.target = target;
            other.hash = Mode::Translate.prefix(cfg, target);
            other.clear_hits();
        }
    }

    pub fn lookup_translation(
        &mut self,
        cfg: &Arc<Config>,
        target: &'static str,
        text: &str,
    ) -> (u64, Option<String>) {
        if !self.prefixes[self.active].matches(cfg, target) {
            self.switch_prefix(cfg, target);
        }
        let prefix = &mut self.prefixes[self.active];
        if text.len() < HitSlot::LONG_TEXT_BYTES {
            prefix.lookup_short(&mut self.entries, text)
        } else {
            prefix.lookup_long(&mut self.entries, text)
        }
    }

    pub fn get(&mut self, tag: u64, source: &str) -> Option<String> {
        self.entries.get(tag, source)
    }

    fn clear_hits(&mut self) {
        // Reads only reorder the LRU. Writes can reuse a slot even for a
        // different source with the same tag, invalidating both prefixes.
        for prefix in &mut self.prefixes {
            prefix.clear_hits();
        }
    }

    pub fn put(&mut self, tag: u64, source: String, value: String) {
        self.clear_hits();
        self.entries.put(tag, source, value);
    }

    // Keep history promotion out of the memory-hit path.
    #[inline(never)]
    pub fn put_borrowed(&mut self, tag: u64, source: &str, value: &str) {
        self.clear_hits();
        self.entries.put_borrowed(tag, source, value);
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefix_reuse_preserves_v1_history_tags() {
        let cfg = Config {
            base_url: " https://example.invalid/v1/// ".into(),
            custom_prompt: " custom ".into(),
            extra_prompt: "  extra\n".into(),
            temperature: 0.2,
            ..Config::default()
        };
        for mode in [
            Mode::Translate,
            Mode::Explain,
            Mode::Dictionary {
                context: Some("river".into()),
            },
            Mode::Subtitle {
                previous: vec!["one".into(), "two".into()],
            },
        ] {
            for text in ["", "猫\0a", "e\u{301}", "a\u{2}b"] {
                let mut old = DefaultHasher::new();
                (
                    "glance-translation-v1",
                    &cfg.active_profile_id,
                    "https://example.invalid/v1",
                    &cfg.model,
                    mode.temperature(&cfg).to_bits(),
                    "en",
                    &cfg.translation_style,
                    "extra",
                    "custom",
                    &mode,
                    text,
                )
                    .hash(&mut old);
                assert_eq!(mode.cache_tag(&cfg, "en", text), old.finish());
            }
        }
    }

    #[test]
    fn config_edits_detach_prefixes_with_or_without_inflight_requests() {
        let mut cache = TranslationCache::new(4);
        let mut cfg = Arc::new(Config::default());
        let mut lookup = |cfg: &Arc<Config>, target, value: &str| {
            let tag = Mode::Translate.cache_tag(cfg, target, "same");
            let (actual, hit) = cache.lookup_translation(cfg, target, "same");
            assert_eq!(actual, tag);
            if let Some(hit) = hit {
                assert_eq!(hit, value);
            } else {
                cache.put(tag, "same".into(), value.into());
            }
            for _ in 0..2 {
                assert_eq!(
                    cache.lookup_translation(cfg, target, "same"),
                    (tag, Some(value.into()))
                );
            }
        };
        lookup(&cfg, "en", "first");
        assert_eq!(Arc::strong_count(&cfg), 1);
        Arc::make_mut(&mut cfg).model.push('x');
        lookup(&cfg, "en", "second");
        let in_flight = Arc::clone(&cfg);
        Arc::make_mut(&mut cfg).translation_style.push('y');
        lookup(&cfg, "en", "third");
        lookup(&in_flight, "en", "second");
        lookup(&cfg, "ja", "fourth");
        lookup(&cfg, "en", "third");
        lookup(&cfg, "ja", "fourth");
        let old = Arc::downgrade(&cfg);
        drop(cfg);
        assert!(old.upgrade().is_none());
    }

    #[test]
    fn unrelated_lru_activity_cannot_reassign_a_recent_tag() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(3);
        let tag = Mode::Translate.cache_tag(&cfg, "en", "a");
        let other = Mode::Translate.cache_tag(&cfg, "en", "b");
        assert_ne!(tag, other);
        cache.put(tag, "a".into(), "first".into());
        let read =
            |cache: &mut TranslationCache, text: &str| cache.lookup_translation(&cfg, "en", text);
        assert_eq!(read(&mut cache, "a"), (tag, Some("first".into())));
        // A different request can have the same tag and a different source.
        cache.put(tag, "b".into(), "unrelated".into());
        assert_eq!(read(&mut cache, "b"), (other, None));
        assert_eq!(read(&mut cache, "a"), (tag, Some("first".into())));
        assert_eq!(cache.get(tag, "b").as_deref(), Some("unrelated"));
        assert_eq!(read(&mut cache, "b"), (other, None));
    }

    #[test]
    fn short_sets_spread_interior_edits_across_word_boundaries() {
        // Cycle eight variants of a template. Only sets with at most two
        // variants can keep every hit on the fast path after warmup.
        let mut retained = 0;
        let mut total = 0;
        for len in 9..HitSlot::LONG_TEXT_BYTES {
            let mut text = vec![b'x'; len];
            for pos in 4..len - 4 {
                let mut sizes = [0; SHORT_SETS];
                for digit in b'0'..=b'7' {
                    text[pos] = digit;
                    sizes[short_key(std::str::from_utf8(&text).unwrap()).0] += 1;
                }
                text[pos] = b'x';
                retained += sizes.into_iter().filter(|&n| n <= 2).sum::<usize>();
                total += 8;
            }
        }
        assert!(retained * 4 >= total * 3, "retained {retained}/{total}");
    }

    // Find a real three-way collision even if the selector changes. Vary
    // only one three-byte character, keeping the final eight bytes equal.
    fn colliding_short_texts() -> [String; 3] {
        let mut groups = std::collections::BTreeMap::new();
        for ch in '一'..='龥' {
            let text = format!("word {ch} identical");
            let group = groups.entry(short_key(&text)).or_insert_with(Vec::new);
            group.push(text);
            if group.len() == 3 {
                return std::mem::take(group).try_into().unwrap();
            }
        }
        unreachable!()
    }

    #[test]
    fn reusing_a_slot_with_the_same_tag_invalidates_the_inactive_prefix_too() {
        check_recycled_slot(
            format!("a{}", "猫".repeat(64)),
            format!("b{}", "猫".repeat(64)),
        );
        let [a, b, _] = colliding_short_texts();
        check_recycled_slot(a, b);
    }

    fn check_recycled_slot(a: String, b: String) {
        for borrowed in [false, true] {
            check_recycled_write(&a, &b, borrowed);
        }
    }

    fn check_recycled_write(a: &str, b: &str, borrowed: bool) {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(2);
        let en = Mode::Translate.cache_tag(&cfg, "en", a);
        let ja = Mode::Translate.cache_tag(&cfg, "ja", a);
        let other = Mode::Translate.cache_tag(&cfg, "en", b);
        assert_ne!(en, other);
        cache.put(en, a.into(), "english".into());
        cache.put(ja, a.into(), "japanese".into());
        for _ in 0..2 {
            for (target, tag, value) in [("en", en, "english"), ("ja", ja, "japanese")] {
                assert_eq!(
                    cache.lookup_translation(&cfg, target, a),
                    (tag, Some(value.into()))
                );
            }
        }
        // Recycle the English slot while Japanese is active. Checking only
        // the old tag and the *new* source at this position would be wrong.
        if borrowed {
            cache.put_borrowed(en, b, "unrelated");
        } else {
            cache.put(en, b.into(), "unrelated".into());
        }
        assert_eq!(cache.lookup_translation(&cfg, "en", b), (other, None));
        assert_eq!(cache.lookup_translation(&cfg, "en", a), (en, None));
        assert_eq!(cache.get(en, b).as_deref(), Some("unrelated"));
        assert_eq!(
            cache.lookup_translation(&cfg, "ja", a),
            (ja, Some("japanese".into()))
        );
    }

    #[test]
    fn colliding_short_hints_check_the_full_source_and_promote_the_second_hit() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(2);
        let texts = colliding_short_texts();
        let [a, b, c] = texts.each_ref().map(String::as_str);
        let tag = |s| Mode::Translate.cache_tag(&cfg, "en", s);
        assert_eq!(short_key(a), short_key(b));
        assert_eq!(short_key(a), short_key(c));
        for s in [a, b] {
            cache.put(tag(s), s.into(), s.into());
        }
        for s in [a, b, a] {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", s),
                (tag(s), Some(s.into()))
            );
        }
        // A is the second hint, but the most recent hit in the main LRU.
        assert_eq!(cache.lookup_translation(&cfg, "en", c), (tag(c), None));
        let (set, check) = short_key(a);
        assert_ne!(check, 0);
        assert_eq!(cache.prefixes[cache.active].short_checks[set], [check; 2]);
        cache.put(tag(c), c.into(), c.into());
        assert_eq!(cache.get(tag(b), b), None);
        assert_eq!(cache.get(tag(a), a).as_deref(), Some(a));
    }

    #[test]
    fn short_sets_fill_independently_and_writes_clear_both_targets() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(512);
        let texts: Vec<_> = (0..256).map(|i| format!("word {i:03}")).collect();
        for target in ["en", "ja"] {
            for s in &texts {
                let tag = Mode::Translate.cache_tag(&cfg, target, s);
                cache.put(tag, s.clone(), target.into());
            }
        }
        for s in &texts {
            for target in ["en", "ja"] {
                let tag = Mode::Translate.cache_tag(&cfg, target, s);
                assert_eq!(
                    cache.lookup_translation(&cfg, target, s),
                    (tag, Some(target.into()))
                );
            }
        }
        for prefix in &cache.prefixes {
            assert!(prefix
                .short_checks
                .iter()
                .flatten()
                .all(|&check| check != 0));
        }
        let tag = Mode::Translate.cache_tag(&cfg, "en", &texts[0]);
        cache.put(tag, texts[0].clone(), "edited".into());
        for prefix in &cache.prefixes {
            assert_eq!(prefix.short_checks, [[0; 2]; SHORT_SETS]);
        }
        assert_eq!(
            cache.lookup_translation(&cfg, "en", &texts[0]),
            (tag, Some("edited".into()))
        );
    }

    #[test]
    fn reverse_checks_find_the_last_byte_across_words_and_borrows() {
        for check in [0u8, 1, 0x7f, 0x80, 0xfe, 0xff] {
            // XOR with the needle leaves a run of ones. Borrow from a
            // matching zero can set the high bit in all preceding lanes.
            let mut bytes = [check ^ 1; 41];
            for len in 0..=bytes.len() {
                assert_eq!(LongHits::last_check(&bytes[..len], check), None);
                for i in 0..len {
                    bytes[i] = check;
                    assert_eq!(LongHits::last_check(&bytes[..len], check), Some(i));
                    bytes[i] = check ^ 1;
                }
                bytes[..len].fill(check);
                let mut rest = &bytes[..len];
                for i in (0..len).rev() {
                    assert_eq!(LongHits::last_check(rest, check), Some(i));
                    rest = &rest[..i];
                }
                bytes.fill(check ^ 1);
            }
        }
    }

    #[test]
    fn repeated_long_hits_predict_the_same_slot_until_a_miss_or_write() {
        let cfg = Arc::new(Config::default());
        let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
        let texts: Vec<_> = (0..17)
            .map(|i| format!("{}{i:02}", "a".repeat(128)))
            .collect();
        let mut cache = TranslationCache::new(texts.len());
        for s in &texts {
            cache.put(tag(s), s.clone(), s.clone());
        }
        let read = |cache: &mut TranslationCache, i: usize| {
            let s = &texts[i];
            assert_eq!(
                cache.lookup_translation(&cfg, "en", s),
                (tag(s), Some(s.clone()))
            );
        };
        let prediction = |cache: &TranslationCache| cache.prefixes[cache.active].long.prediction();
        for i in 0..texts.len() {
            read(&mut cache, i);
            assert_eq!(prediction(&cache), 0);
        }
        for i in [16, 0, 8] {
            read(&mut cache, i);
            read(&mut cache, i);
            assert_eq!(prediction(&cache), i);
            read(&mut cache, i);
            assert_eq!(prediction(&cache), i);
            let next = (i + 1) % texts.len();
            for _ in 0..2 {
                assert_eq!(
                    cache.lookup_translation(&cfg, "en", &"x".repeat(130)).1,
                    None
                );
                assert_eq!(prediction(&cache), next);
            }
            read(&mut cache, next);
            assert_eq!(prediction(&cache), (next + 1) % texts.len());
        }
        read(&mut cache, 8);
        read(&mut cache, 8);
        assert_eq!(prediction(&cache), 8);
        cache.put(tag(&texts[8]), texts[8].clone(), "new".into());
        assert_eq!(prediction(&cache), 0);
        assert_eq!(
            cache.lookup_translation(&cfg, "en", &texts[8]).1.as_deref(),
            Some("new")
        );
    }

    #[test]
    fn check_ranges_backfill_widen_on_replacement_and_reset_on_clear() {
        let mut hits = LongHits::default();
        for i in 0..RANGE_THRESHOLD {
            hits.checks.push((i % 2) as u8);
            hits.mixed_checks = i > 0;
            assert_eq!(hits.check_ranges.capacity(), 0);
            hits.index_check(i);
        }
        assert_eq!(hits.check_ranges.len(), 256);
        assert_eq!(hits.check_ranges[0], 0..RANGE_THRESHOLD as u16 - 1);
        assert_eq!(hits.check_ranges[1], 1..RANGE_THRESHOLD as u16);
        assert_eq!(hits.check_ranges[255], 0..0);

        // Reuse both endpoints and a middle slot. An old bucket may
        // include stale bytes, but cannot lose a surviving occurrence.
        for i in [12, 0, RANGE_THRESHOLD - 1] {
            hits.checks[i] = 255;
            hits.index_check(i);
            for (j, &byte) in hits.checks.iter().enumerate() {
                assert!(hits.check_ranges[byte as usize].contains(&(j as u16)));
            }
        }
        assert_eq!(hits.check_ranges[255], 0..RANGE_THRESHOLD as u16);

        let capacity = hits.check_ranges.capacity();
        hits.clear();
        assert!(hits.check_ranges.is_empty());
        assert_eq!(hits.check_ranges.capacity(), capacity);
        hits.checks.resize(RANGE_THRESHOLD, 7);
        hits.index_check(RANGE_THRESHOLD - 1);
        assert!(hits.check_ranges.is_empty());
        hits.checks.push(9);
        hits.mixed_checks = true;
        hits.index_check(RANGE_THRESHOLD);
        assert_eq!(hits.check_ranges[7], 0..RANGE_THRESHOLD as u16);
        assert_eq!(hits.check_ranges[255], 0..0);
    }

    #[test]
    fn long_hint_capacity_is_lazy_and_bounded() {
        assert_eq!(std::mem::size_of::<LongHint>(), 16);
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(LONG_SLOTS);
        let texts: Vec<_> = (0..LONG_SLOTS)
            .map(|i| format!("{}{i:03}", "界".repeat(42)))
            .collect();
        for text in &texts {
            cache.put(
                Mode::Translate.cache_tag(&cfg, "en", text),
                text.clone(),
                text.clone(),
            );
        }
        assert!(cache
            .prefixes
            .iter()
            .all(|p| p.long.hints.capacity() == 0 && p.long.checks.capacity() == 0));
        for text in &texts {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", text).1.as_ref(),
                Some(text)
            );
        }
        let hits = &cache.prefixes[cache.active].long;
        assert_eq!(hits.hints.len(), LONG_SLOTS);
        assert_eq!(hits.checks.len(), LONG_SLOTS);
        assert_eq!(hits.check_ranges.len(), 256);
        assert_eq!(hits.probe, 0);
        for (i, text) in texts.iter().enumerate() {
            let hint = hits.hints[i];
            assert_eq!(hits.checks[i], hits.check(text));
            assert!(hits.check_ranges[hits.checks[i] as usize].contains(&(i as u16)));
            assert_eq!(cache.entries.source_at(hint.slot()), Some(text.as_str()));
            assert_eq!(hint.tag, Mode::Translate.cache_tag(&cfg, "en", text));
        }
        assert_eq!(cache.prefixes[cache.active ^ 1].long.hints.capacity(), 0);

        // Exercise both slices, full blocks and remainders without allowing
        // a normal tag lookup to hide a skipped candidate.
        let hits = &mut cache.prefixes[cache.active].long;
        for probe in [0, 1, 31, 32, 33, 255, 479, 480, 481, LONG_SLOTS - 1] {
            for (i, text) in texts.iter().enumerate() {
                hits.probe = probe;
                hits.repeated = false;
                let expected = (hits.hints[i].tag, text.clone());
                assert_eq!(hits.get(&mut cache.entries, text), Some(expected));
                assert_eq!(hits.probe, (i + 1) % LONG_SLOTS);
            }
        }
    }

    #[test]
    fn shared_window_rechecks_the_first_hint_and_handles_shorter_texts() {
        let cfg = Arc::new(Config::default());
        for (start, edit, window) in [
            (0, 0, Some(0)),
            (250, 257, Some(250)),
            (249, 257, None),
            (65_535, 65_535, Some(65_528)),
        ] {
            let mut cache = TranslationCache::new(3);
            let first = "x".repeat(edit + 256);
            let mut second = first.clone();
            second.replace_range(start..=start, "y");
            second.replace_range(edit..=edit, "y");
            let texts = [first, second, "z".repeat(128)];
            let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
            for (i, text) in texts.iter().enumerate() {
                cache.put(tag(text), text.clone(), i.to_string());
            }
            for (i, text) in texts.iter().enumerate() {
                assert_eq!(
                    cache.lookup_translation(&cfg, "en", text).1,
                    Some(i.to_string())
                );
            }
            let hits = &mut cache.prefixes[cache.active].long;
            assert_eq!(hits.window, window);
            assert_eq!(hits.checks[0] != hits.checks[1], window.is_some());
            for i in [2, 1, 0] {
                let text = &texts[i];
                assert_eq!(hits.checks[i], hits.check(text));
                assert_eq!(
                    hits.get(&mut cache.entries, text),
                    Some((tag(text), i.to_string()))
                );
            }
            cache.put(tag(&texts[1]), texts[1].clone(), "updated".into());
            assert!(cache.prefixes.iter().all(|p| p.long.window.is_none()));
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &texts[1]).1.as_deref(),
                Some("updated")
            );
        }
    }

    #[test]
    fn long_samples_distinguish_near_duplicates_after_an_outlier() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(3);
        let texts =
            ["a0a", "b1b", "b2b"].map(|part| format!("{}{part}{}", "x".repeat(96), "y".repeat(32)));
        for text in &texts {
            cache.put(
                Mode::Translate.cache_tag(&cfg, "en", text),
                text.clone(),
                text.clone(),
            );
        }
        for text in &texts {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", text).1.as_ref(),
                Some(text)
            );
        }
        let hints = &cache.prefixes[cache.active].long.hints;
        assert!(hints[1].matches(&texts[2]));
        assert!(!hints[2].matches(&texts[1]));
        assert!(hints[2].matches(&texts[2]));
    }

    #[test]
    fn small_long_sets_find_every_slot_across_the_scan_boundary() {
        let cfg = Arc::new(Config::default());
        let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
        let texts: Vec<_> = (0..=MAX_SAMPLE_COLLISIONS)
            .map(|i| {
                let mut text = "猫".repeat(128);
                text.replace_range(i * 12..i * 12 + 3, "狗");
                text
            })
            .collect();
        let mut cache = TranslationCache::new(texts.len());
        for (i, s) in texts.iter().enumerate() {
            cache.put(tag(s), s.clone(), i.to_string());
        }
        for (i, s) in texts.iter().enumerate() {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", s).1,
                Some(i.to_string())
            );
            let long = &mut cache.prefixes[cache.active].long;
            let len = i + 1;
            assert_eq!(long.hints.len(), len);
            assert_eq!(long.checks.len(), len);
            assert_eq!(long.window, None);
            // Check the hint path directly so the tag lookup cannot hide a miss.
            for probe in 0..len {
                for (j, source) in texts[..len].iter().enumerate() {
                    long.probe = probe;
                    long.mode = LongProbe::OneMiss;
                    assert_eq!(
                        long.get(&mut cache.entries, source),
                        Some((tag(source), j.to_string()))
                    );
                    assert_eq!(long.probe, (j + 1) % len);
                    assert_eq!(long.mode, LongProbe::Full);
                }
            }
        }
    }

    #[test]
    fn small_long_sets_count_a_colliding_prediction_only_once() {
        let cfg = Arc::new(Config::default());
        let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
        // All samples match. Only the full source beyond 64 KiB differs.
        let prefix = "x".repeat(65_536);
        let text = |i: usize| format!("{prefix}{i:03}same-end");
        let miss = text(MAX_SAMPLE_COLLISIONS);
        for (len, expected) in [
            (MAX_SAMPLE_COLLISIONS - 1, LongProbe::OneMiss),
            (MAX_SAMPLE_COLLISIONS, LongProbe::PredictionOnly),
        ] {
            let mut cache = TranslationCache::new(len);
            for i in 0..len {
                cache.put(tag(&text(i)), text(i), i.to_string());
            }
            for i in 0..len {
                assert_eq!(
                    cache.lookup_translation(&cfg, "en", &text(i)).1,
                    Some(i.to_string())
                );
            }
            let long = &mut cache.prefixes[cache.active].long;
            assert_eq!(long.window, None);
            assert!(long.hints.iter().all(|hint| hint.matches(&miss)));
            // Make the last possible comparison a hit, then exhaust the scan.
            long.probe = len / 2;
            let first = text(0);
            assert_eq!(
                long.get(&mut cache.entries, &first),
                Some((tag(&first), "0".into()))
            );
            let hints = long.hints.clone();
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &miss),
                (tag(&miss), None)
            );
            assert_eq!(cache.prefixes[cache.active].long.mode, expected);
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &first),
                (tag(&first), Some("0".into()))
            );
            let long = &cache.prefixes[cache.active].long;
            assert!(long.hints == hints);
            assert_eq!(long.mode, LongProbe::Full);
            assert_eq!(long.probe, 1);
        }
    }

    #[test]
    fn long_collision_limit_resumes_from_the_exact_slot_without_duplicates() {
        let cfg = Arc::new(Config::default());
        let cap = MAX_SAMPLE_COLLISIONS + 32 + 2;
        let mut cache = TranslationCache::new(cap);
        // Only bytes beyond the sample window differ. The middle and tail
        // probes in get_at also match, forcing full source comparisons.
        let text = |i| format!("{}{i:03}same-end", "x".repeat(65_536));
        let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
        let read = |cache: &mut TranslationCache, i: usize| {
            let source = text(i);
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &source),
                (tag(&source), Some(i.to_string()))
            );
        };
        for i in 0..cap {
            let source = text(i);
            cache.put(tag(&source), source, i.to_string());
        }
        for i in 0..cap {
            read(&mut cache, i);
        }
        let long = &mut cache.prefixes[cache.active].long;
        let hints = long.hints.clone();
        assert_eq!(hints.len(), cap);
        assert_eq!(long.window, None);
        assert!(!long.mixed_checks);
        // All hints match, but the last byte changes the shared check.
        // Reject it without exhausting the comparison budget.
        let different = text(0).replace("same-end", "same-enD");
        assert!(hints.iter().all(|hint| hint.matches(&different)));
        assert_ne!(long.check(&different), long.checks[0]);
        assert_eq!(long.get(&mut cache.entries, &different), None);
        assert_eq!(long.mode, LongProbe::Full);

        // Revisiting the first slot must not fall past the limit.
        long.probe = 1;
        assert_eq!(
            long.get(&mut cache.entries, &text(0)),
            Some((tag(&text(0)), "0".into()))
        );
        // Repeating slot zero makes it the prediction despite probe == 1.
        // Its full comparison counts as one. Allow exactly 15 more.
        assert_eq!(long.probe, 1);
        assert_eq!(long.prediction(), 0);
        let last = cap + 1 - MAX_SAMPLE_COLLISIONS;
        assert_eq!(
            long.get(&mut cache.entries, &text(last)),
            Some((tag(&text(last)), last.to_string()))
        );
        long.probe = 0;
        assert_eq!(long.get(&mut cache.entries, &text(last - 1)), None);
        assert_eq!(long.mode, LongProbe::PredictionOnly);
        long.mode = LongProbe::Full;
        // Starting at 0 and scanning backwards stops before reaching 1.
        assert_eq!(long.get(&mut cache.entries, &text(1)), None);
        assert_eq!(long.mode, LongProbe::PredictionOnly);
        read(&mut cache, 1);
        read(&mut cache, 4);
        let long = &cache.prefixes[cache.active].long;
        assert!(long.hints == hints);
        assert_eq!(long.probe, 5);
        assert_eq!(long.mode, LongProbe::Full);

        let added = text(cap);
        cache.put(tag(&added), added, "new".into());
        assert!(cache
            .prefixes
            .iter()
            .all(|p| p.long.hints.is_empty() && p.long.checks.is_empty()));
        // The direct hit on 0 and the fallback on 1 both promoted their
        // slots, so 2 is now the oldest entry.
        assert_eq!(cache.get(tag(&text(2)), &text(2)), None);
        read(&mut cache, 0);
        read(&mut cache, 1);
    }

    #[test]
    fn long_samples_cover_block_edges_and_never_index_a_shorter_query() {
        for len in [128, 129, 255, 256, 257, 4096, 65_535, 65_536, 65_537] {
            let source = "a".repeat(len);
            for (first, last) in [(0, 0), (126, 127), (127, 128), (128, 254), (1, len - 1)] {
                if last >= len {
                    continue;
                }
                let mut changed = source.clone();
                changed.replace_range(first..=first, "X");
                changed.replace_range(last..=last, "Y");
                let offsets = LongHint::offsets(&changed, &source);
                let visible = if last > u16::MAX as usize {
                    first
                } else {
                    last
                };
                assert_eq!(offsets, [first as u16, visible as u16]);
                let hint = LongHint::new(0, 0, &changed, offsets);
                assert!(hint.matches(&changed));
                assert!(!hint.matches(&source));
                assert!(!hint.matches(&changed[..visible]));
            }
        }
    }

    #[test]
    fn long_samples_use_a_reference_of_the_same_length() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(4);
        let mut texts = [128, 257, 128, 257].map(|len| "a".repeat(len));
        texts[2].replace_range(23..24, "x");
        texts[3].replace_range(203..204, "y");
        let tag = |text: &str| Mode::Translate.cache_tag(&cfg, "en", text);
        for text in &texts {
            cache.put(tag(text), text.clone(), text.clone());
        }
        for text in &texts {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", text),
                (tag(text), Some(text.clone()))
            );
        }
        let hints = &cache.prefixes[cache.active].long.hints;
        for (i, hint) in hints.iter().enumerate() {
            assert!(hint.matches(&texts[i]));
            assert!(!hint.matches(&texts[i ^ 2]));
        }
    }

    #[test]
    fn long_samples_reject_sparse_edits_but_collisions_still_compare_every_byte() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(4);
        let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
        // Equal-length UTF-8 edits, including one beyond the u16 sample window.
        let edit = |offset| {
            let mut text = "猫".repeat(22_000);
            text.replace_range(offset..offset + 3, "狗");
            text
        };
        let texts = [edit(126), edit(384), edit(65_538), edit(65_541)];
        for (i, text) in texts.iter().enumerate() {
            cache.put(tag(text), text.clone(), i.to_string());
        }
        for (i, text) in texts.iter().enumerate() {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", text),
                (tag(text), Some(i.to_string()))
            );
        }
        let hints = &cache.prefixes[cache.active].long.hints;
        assert_eq!(hints.len(), texts.len());
        assert!(!hints[0].matches(&texts[1]));
        assert!(!hints[1].matches(&texts[0]));
        assert!(hints[2].matches(&texts[3]));
        let miss = edit(65_544);
        assert!(hints[2].matches(&miss));
        assert_eq!(
            cache.lookup_translation(&cfg, "en", &miss),
            (tag(&miss), None)
        );
        for i in [3, 2, 3, 0] {
            let text = &texts[i];
            assert_eq!(
                cache.lookup_translation(&cfg, "en", text),
                (tag(text), Some(i.to_string()))
            );
        }
        // A collision must not promote its neighbor or change the eviction.
        cache.put(tag(&miss), miss, "new".into());
        assert!(cache
            .prefixes
            .iter()
            .all(|p| p.long.hints.is_empty() && p.long.checks.is_empty()));
        assert_eq!(cache.get(tag(&texts[1]), &texts[1]), None);
        assert_eq!(cache.get(tag(&texts[2]), &texts[2]).as_deref(), Some("2"));
    }

    #[test]
    fn long_hits_promote_the_exact_slot_and_check_the_entire_source() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(LONG_SLOTS);
        // The suffix starts inside a UTF-8 character. Both ends are identical.
        let text = |n| format!("{}{n:02}{}", "a".repeat(30), "貓".repeat(32));
        let tag = |n| Mode::Translate.cache_tag(&cfg, "en", &text(n));
        for i in 0..LONG_SLOTS {
            cache.put(tag(i), text(i), i.to_string());
        }
        for i in (0..LONG_SLOTS).chain([0]) {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &text(i)),
                (tag(i), Some(i.to_string()))
            );
        }
        assert_eq!(
            cache.lookup_translation(&cfg, "en", &text(LONG_SLOTS)),
            (tag(LONG_SLOTS), None)
        );
        cache.put(tag(LONG_SLOTS), text(LONG_SLOTS), "new".into());
        assert_eq!(cache.get(tag(1), &text(1)), None);
        assert_eq!(cache.get(tag(0), &text(0)).as_deref(), Some("0"));
    }

    #[test]
    fn long_misses_keep_the_short_pair_and_restore_skipped_hints_without_duplicates() {
        let cfg = Arc::new(Config::default());
        let mut cache = TranslationCache::new(LONG_SLOTS + 2);
        let long = |i| format!("{i:02}{}", "猫".repeat(42));
        let short = |i| format!("{i}{}", "猫".repeat(42));
        let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
        for s in (0..LONG_SLOTS).map(long).chain((0..2).map(short)) {
            cache.put(tag(&s), s.clone(), s);
        }
        let read = |cache: &mut TranslationCache, s: String| {
            assert_eq!(cache.lookup_translation(&cfg, "en", &s), (tag(&s), Some(s)));
        };
        // Interleave 128-byte and 127-byte sources right at the boundary.
        for i in 0..LONG_SLOTS {
            read(&mut cache, long(i));
            read(&mut cache, short(i % 2));
        }
        let prefix = &cache.prefixes[cache.active];
        assert_eq!(
            prefix
                .short_checks
                .iter()
                .flatten()
                .filter(|&&check| check != 0)
                .count(),
            2
        );
        assert_eq!(prefix.long.hints.len(), LONG_SLOTS);
        let hints = prefix.long.hints.clone();
        let miss = long(LONG_SLOTS);
        assert_eq!(
            cache.lookup_translation(&cfg, "en", &miss),
            (tag(&miss), None)
        );
        let hits = &mut cache.prefixes[cache.active].long;
        assert_eq!(hits.mode, LongProbe::OneMiss);
        let last = long(LONG_SLOTS - 1);
        assert_eq!(
            hits.get(&mut cache.entries, &last),
            Some((tag(&last), last))
        );
        assert_eq!(hits.mode, LongProbe::Full);
        for _ in 0..2 {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &miss),
                (tag(&miss), None)
            );
        }
        read(&mut cache, short(0));
        assert_eq!(
            cache.prefixes[cache.active].long.mode,
            LongProbe::PredictionOnly
        );
        // The prediction is slot 0. A full-tag hit at slot 7 must not evict
        // another hint, and the next lookup should start at slot 8.
        read(&mut cache, long(7));
        let hits = &cache.prefixes[cache.active].long;
        assert_eq!(hits.mode, LongProbe::Full);
        assert_eq!(hits.probe, 8);
        assert!(hits.hints == hints);
    }

    #[test]
    fn replacing_a_uniform_long_hint_enables_the_index_until_clear() {
        let cfg = Arc::new(Config::default());
        let tag = |s: &str| Mode::Translate.cache_tag(&cfg, "en", s);
        let mut cache = TranslationCache::new(LONG_SLOTS + 1);
        // Two separated edits prevent learning a shared window.
        let text = |i| format!("{i:03}{}{i:03}same-end", "a".repeat(128));
        let different = text(LONG_SLOTS).replace("same-end", "same-enD");
        for i in 0..LONG_SLOTS {
            cache.put(tag(&text(i)), text(i), i.to_string());
        }
        cache.put(tag(&different), different.clone(), "other".into());
        for i in 0..LONG_SLOTS {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &text(i)).1,
                Some(i.to_string())
            );
        }
        let long = &cache.prefixes[cache.active].long;
        assert_eq!(long.window, None);
        assert_eq!(long.hints.len(), LONG_SLOTS);
        assert!(!long.mixed_checks);
        assert_eq!(long.check_ranges.capacity(), 0);
        assert_ne!(long.check(&different), long.checks[0]);
        let expected = (tag(&different), "other".to_string());
        assert_eq!(
            cache.lookup_translation(&cfg, "en", &different),
            (expected.0, Some(expected.1.clone()))
        );
        let long = &mut cache.prefixes[cache.active].long;
        assert!(long.mixed_checks);
        assert_eq!(long.check_ranges.len(), 256);
        // The prediction is now the slot after the replacement.
        assert_eq!(long.get(&mut cache.entries, &different), Some(expected));
        cache.put(tag(&different), different, "updated".into());
        assert!(!cache.prefixes[cache.active].long.mixed_checks);
    }

    #[test]
    fn overflowing_long_hints_preserves_full_tags_and_lru_order() {
        let cfg = Arc::new(Config::default());
        let cap = LONG_SLOTS + 1;
        let mut cache = TranslationCache::new(cap);
        let texts: Vec<_> = (0..=cap)
            .map(|i| format!("{}{i:03}{}{i:03}", "a".repeat(200), "界".repeat(20)))
            .collect();
        let tag = |i: usize| Mode::Translate.cache_tag(&cfg, "en", &texts[i]);
        for (i, text) in texts.iter().take(cap).enumerate() {
            cache.put(tag(i), text.clone(), i.to_string());
        }
        for i in (0..cap).cycle().take(8 * cap).chain([0, 2, 0]) {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", &texts[i]),
                (tag(i), Some(i.to_string()))
            );
        }
        let long = &cache.prefixes[cache.active].long;
        assert_eq!(long.checks.len(), LONG_SLOTS);
        assert_eq!(long.hints.len(), LONG_SLOTS);
        for (hint, check) in long.hints.iter().zip(&long.checks) {
            let source = cache.entries.source_at(hint.slot()).unwrap();
            assert_eq!(*check, long.check(source));
        }
        // Only the main LRU decides which source is displaced by a write.
        cache.put(tag(cap), texts[cap].clone(), cap.to_string());
        for (i, text) in texts.iter().enumerate() {
            assert_eq!(
                cache.lookup_translation(&cfg, "en", text),
                (tag(i), (i != 1).then(|| i.to_string()))
            );
        }
    }

    #[test]
    fn rotating_sources_and_replacing_prefixes_match_full_v1_lookup() {
        let cfg = Arc::new(Config::default());
        let other = Arc::new(Config {
            model: "other".into(),
            ..Config::default()
        });
        let contexts = [(&cfg, "en"), (&cfg, "ja"), (&other, "en")];
        let mut texts = [
            "",
            "a",
            "é",
            "猫",
            "🦀",
            "猫ab",
            "你好",
            "1234567",
            "12345678",
            "123456789",
        ]
        .into_iter()
        .map(String::from)
        .collect::<Vec<_>>();
        texts.extend([127, 128, 129].map(|n| "x".repeat(n)));
        texts.extend((0..12).map(|i| format!("{}{:02}{}", "猫".repeat(32), i, "a".repeat(64))));
        let mut cache = TranslationCache::new(contexts.len() * texts.len());
        for (i, (cfg, target)) in contexts.iter().enumerate() {
            for (j, source) in texts.iter().enumerate() {
                cache.put(
                    Mode::Translate.cache_tag(cfg, target, source),
                    source.clone(),
                    format!("{i}-{j}"),
                );
            }
        }
        for step in 0..3000 {
            let i = [0, 1, 0, 2, 1][(step / 33) % 5];
            let (cfg, target) = contexts[i];
            let j = (step * 7) % texts.len();
            let source = &texts[j];
            let tag = Mode::Translate.cache_tag(cfg, target, source);
            if step % 17 == 0 {
                let mode = Mode::Subtitle {
                    previous: vec![source.clone()],
                };
                assert_eq!(cache.get(mode.cache_tag(cfg, target, source), source), None);
            }
            assert_eq!(
                cache.lookup_translation(cfg, target, source),
                (tag, Some(format!("{i}-{j}")))
            );
        }
    }

    #[test]
    fn recent_translations_track_the_lru_across_modes_and_evictions() {
        let cfg = Arc::new(Config::default());
        let texts = ["", "a", "b", "a\0", "貓", "猫"];
        for cap in [0, 1, 2, 5] {
            let mut cache = TranslationCache::new(cap);
            let mut reference = Cache::new(cap);
            let mut seed = 42u32;
            for step in 0..4000 {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                let text = texts[(seed >> 16) as usize % texts.len()];
                let target = if step % 79 < 70 { "en" } else { "ja" };
                let mode = match step % 37 {
                    0 => Mode::Explain,
                    1 => Mode::Dictionary {
                        context: Some(step.to_string()),
                    },
                    2 => Mode::Subtitle {
                        previous: vec![text.into()],
                    },
                    _ => Mode::Translate,
                };
                let tag = mode.cache_tag(&cfg, target, text);
                let expected = reference.get(tag, text);
                let actual = match mode {
                    Mode::Translate => cache.lookup_translation(&cfg, target, text),
                    _ => (tag, cache.get(tag, text)),
                };
                let insert = expected.is_none() || step % 23 == 0;
                assert_eq!(actual, (tag, expected), "cap={cap}, step={step}");
                if insert {
                    reference.put(tag, text.into(), step.to_string());
                    cache.put(tag, text.into(), step.to_string());
                }
                assert_eq!(cache.len(), reference.len());
            }
        }
    }

    #[test]
    fn cache_tag_separates_every_request_setting() {
        let cfg = Config::default();
        let key = |cfg: &Config| Mode::Translate.cache_tag(cfg, "en", "同一句");
        let original = key(&cfg);
        assert_eq!(original, key(&cfg));
        assert_ne!(original, Mode::Translate.cache_tag(&cfg, "ja", "同一句"));
        assert_ne!(original, Mode::Translate.cache_tag(&cfg, "en", "其他"));
        assert_ne!(original, Mode::Explain.cache_tag(&cfg, "en", "同一句"));
        for change in [
            |c: &mut Config| c.active_profile_id.push('x'),
            |c: &mut Config| c.base_url.push_str("/other"),
            |c: &mut Config| c.model.push('x'),
            |c: &mut Config| c.temperature += 0.15,
            |c: &mut Config| c.translation_style.push('x'),
            |c: &mut Config| c.extra_prompt.push('x'),
            |c: &mut Config| c.custom_prompt.push('x'),
        ] {
            let mut changed = cfg.clone();
            change(&mut changed);
            assert_ne!(original, key(&changed));
        }
    }

    #[test]
    fn context_is_part_of_identity_without_delimiter_collisions() {
        let cfg = Config::default();
        let word = |text, context| Mode::Dictionary { context }.cache_tag(&cfg, "en", text);
        assert_ne!(word("bank", None), word("bank", Some("river".into())));
        assert_ne!(
            word("a\u{2}b", Some("c".into())),
            word("a", Some("b\u{2}c".into()))
        );
        let line = |previous| Mode::Subtitle { previous }.cache_tag(&cfg, "ja", "OK");
        assert_ne!(line(vec![]), line(vec!["Wait".into()]));
        assert_ne!(
            line(vec!["a".into(), "b".into()]),
            line(vec!["b".into(), "a".into()])
        );
    }

    #[test]
    fn tag_uses_effective_temperature_and_trimmed_instructions() {
        let mut cfg = Config {
            custom_prompt: "custom instructions".into(),
            extra_prompt: "more instructions".into(),
            temperature: 0.1,
            ..Config::default()
        };
        let first = Mode::Explain.cache_tag(&cfg, "zh-CN", "Hello");
        cfg.temperature = 0.4;
        assert_eq!(first, Mode::Explain.cache_tag(&cfg, "zh-CN", "Hello"));
        cfg.extra_prompt.push(' ');
        cfg.custom_prompt.insert(0, ' ');
        assert_eq!(first, Mode::Explain.cache_tag(&cfg, "zh-CN", "Hello"));
    }
}
