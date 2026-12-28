//! Identity of a translation request, shared by the HTTP client and both caches.
use super::cache::Cache;
use crate::config::Config;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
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

struct TranslationPrefix {
    config: Weak<Config>,
    target: &'static str,
    hash: DefaultHasher,
}

impl TranslationPrefix {
    fn matches(&self, cfg: &Arc<Config>, target: &str) -> bool {
        // Weak keeps the allocation identity unique without keeping old
        // settings alive. Arc::make_mut detaches it even on a sole owner.
        std::ptr::eq(self.config.as_ptr(), Arc::as_ptr(cfg)) && self.target == target
    }
}

/// Only plain translations reuse a prefix. Contextual requests keep their
/// full tag calculation and never leave context strings in this state.
pub struct TranslationCache {
    entries: Cache,
    // Auto target selection can alternate between two languages.
    prefixes: [Option<TranslationPrefix>; 2],
    active: usize,
    // Tags of the newest two verified hits for the active prefix, in LRU
    // order. A change of prefix or any other LRU operation forgets both.
    recent: [Option<u64>; 2],
}

impl TranslationCache {
    pub fn new(cap: usize) -> Self {
        Self {
            entries: Cache::new(cap),
            prefixes: [None, None],
            active: 0,
            recent: [None, None],
        }
    }

    fn switch_prefix(&mut self, cfg: &Arc<Config>, target: &'static str) -> DefaultHasher {
        self.recent = [None, None];
        self.active ^= 1;
        let other = &mut self.prefixes[self.active];
        if let Some(p) = other {
            if p.matches(cfg, target) {
                return p.hash.clone();
            }
        }
        let hash = Mode::Translate.prefix(cfg, target);
        *other = Some(TranslationPrefix {
            config: Arc::downgrade(cfg),
            target,
            hash: hash.clone(),
        });
        hash
    }

    pub fn lookup_translation(
        &mut self,
        cfg: &Arc<Config>,
        target: &'static str,
        text: &str,
    ) -> (u64, Option<String>) {
        let prefix = match &self.prefixes[self.active] {
            Some(p) if p.matches(cfg, target) => {
                if let Some(tag) = self.recent[0] {
                    if let Some(hit) = self.entries.get_latest(tag, text) {
                        return (tag, Some(hit));
                    }
                }
                if let Some(tag) = self.recent[1] {
                    if let Some(hit) = self.entries.get_previous(tag, text) {
                        self.recent.swap(0, 1);
                        return (tag, Some(hit));
                    }
                }
                p.hash.clone()
            }
            _ => self.switch_prefix(cfg, target),
        };
        let tag = finish_tag(prefix, text);
        let hit = self.entries.get(tag, text);
        if hit.is_some() {
            self.recent = [Some(tag), self.recent[0]];
        }
        (tag, hit)
    }

    pub fn get(&mut self, tag: u64, source: &str) -> Option<String> {
        self.recent = [None, None];
        self.entries.get(tag, source)
    }

    pub fn put(&mut self, tag: u64, source: String, value: String) {
        self.recent = [None, None];
        self.entries.put(tag, source, value);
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
