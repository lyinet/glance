//! Identity of a translation request, shared by the HTTP client and both caches.
use crate::config::Config;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

#[derive(Hash)]
pub enum Mode {
    Translate,
    Dictionary { context: Option<String> },
    Subtitle { previous: Vec<String> },
    Explain,
}

#[derive(Debug, Eq, PartialEq)]
pub struct CacheKey {
    pub memory: String,
    pub tag: u64,
}

impl Mode {
    pub fn temperature(&self, cfg: &Config) -> f32 {
        match self {
            Self::Explain => cfg.temperature.max(0.5),
            _ => cfg.temperature,
        }
    }

    pub fn cache_key(&self, cfg: &Config, target: &str, text: &str) -> CacheKey {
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
            // Reject unrelated records with one integer comparison even when
            // the entire history shares a profile and long common prefixes.
            text,
        )
            .hash(&mut hash);
        let tag = hash.finish();
        CacheKey {
            memory: format!("{tag:016x}{text}"),
            tag,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cache_key_separates_every_request_setting() {
        let cfg = Config::default();
        let key = |cfg: &Config| Mode::Translate.cache_key(cfg, "en", "同一句");
        let original = key(&cfg);
        assert_eq!(original, key(&cfg));
        assert_ne!(original, Mode::Translate.cache_key(&cfg, "ja", "同一句"));
        assert_ne!(original, Mode::Translate.cache_key(&cfg, "en", "其他"));
        assert_ne!(original, Mode::Explain.cache_key(&cfg, "en", "同一句"));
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
            assert_ne!(original.tag, key(&changed).tag);
        }
    }

    #[test]
    fn context_is_part_of_identity_without_delimiter_collisions() {
        let cfg = Config::default();
        let word = |text, context| Mode::Dictionary { context }.cache_key(&cfg, "en", text);
        assert_ne!(word("bank", None), word("bank", Some("river".into())));
        assert_ne!(
            word("a\u{2}b", Some("c".into())),
            word("a", Some("b\u{2}c".into()))
        );
        let line = |previous| Mode::Subtitle { previous }.cache_key(&cfg, "ja", "OK");
        assert_ne!(line(vec![]), line(vec!["Wait".into()]));
        assert_ne!(
            line(vec!["a".into(), "b".into()]),
            line(vec!["b".into(), "a".into()])
        );
    }

    #[test]
    fn key_uses_effective_temperature_and_omits_private_fields() {
        let mut cfg = Config {
            custom_prompt: "custom instructions".into(),
            extra_prompt: "more instructions".into(),
            temperature: 0.1,
            ..Config::default()
        };
        let first = Mode::Explain.cache_key(&cfg, "zh-CN", "Hello");
        cfg.temperature = 0.4;
        assert_eq!(first, Mode::Explain.cache_key(&cfg, "zh-CN", "Hello"));
        assert_eq!(&first.memory[16..], "Hello");
        assert!(!first.memory.contains("instructions"));
    }
}
