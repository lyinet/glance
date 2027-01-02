//! Reading lookups are side-effect free. Only an explicit save may create a card.
use super::{
    clamp_text, extract_gloss, interval, now, push_sighting, Entry, Lexicon, DEFAULT_EASE,
    IMPORT_DEF_MAX, IMPORT_SENTENCE_MAX,
};
use serde::Serialize;

// Keep this boundary even when a caller bypasses the article tokenizer.
pub fn term(word: &str) -> Result<String, &'static str> {
    if word.len() > 80
        || word
            .split(['\'', '-'])
            .any(|part| part.is_empty() || !part.bytes().all(|b| b.is_ascii_alphabetic()))
    {
        return Err("readerInvalidWord");
    }
    Ok(word.to_ascii_lowercase())
}

#[derive(Serialize)]
pub struct Addition {
    pub entry: Entry,
    pub added: bool,
}

impl Lexicon {
    pub fn add_reading_word(
        &mut self,
        word: &str,
        definition: &str,
        sentence: &str,
    ) -> Result<Addition, &'static str> {
        let word = term(word)?;
        // A retry or another window may have saved the word since the lookup.
        if let Some(entry) = self.entries.get(&word) {
            return Ok(Addition {
                entry: entry.clone(),
                added: false,
            });
        }
        let mut definition = definition.trim().to_string();
        clamp_text(&mut definition, IMPORT_DEF_MAX);
        if definition.trim().is_empty() {
            return Err("readerSaveFailed");
        }
        let mut gloss = extract_gloss(&definition);
        if gloss.is_empty() {
            gloss = definition.chars().take(60).collect();
        }
        let t = now();
        let mut entry = Entry {
            word: word.clone(),
            definition,
            gloss,
            added: t,
            last_seen: t,
            encounters: 1,
            due: t + interval(0),
            ease: DEFAULT_EASE,
            ..Default::default()
        };
        let mut context = sentence.trim().to_string();
        clamp_text(&mut context, IMPORT_SENTENCE_MAX);
        if !context.is_empty() && !context.eq_ignore_ascii_case(&word) {
            push_sighting(&mut entry, context, "Glance", t);
        }
        self.entries.insert(word.clone(), entry.clone());
        if self.persist_edits().is_err() {
            self.entries.remove(&word);
            return Err("readerSaveFailed");
        }
        self.index_add(&word);
        Ok(Addition { entry, added: true })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_single_english_tokens_can_reach_the_dictionary() {
        assert_eq!(term("DON'T").unwrap(), "don't");
        assert_eq!(term("Well-read").unwrap(), "well-read");
        for bad in [
            "",
            "two words",
            "go\nnow",
            "a--b",
            "x-",
            "'go",
            "abc1",
            "字",
            &"a".repeat(81),
        ] {
            assert!(term(bad).is_err());
        }
    }

    #[test]
    fn save_is_durable_contextual_and_preserves_a_duplicate() {
        let file = std::env::temp_dir().join(format!("glance-reading-{}.json", std::process::id()));
        std::fs::write(&file, b"[]").unwrap();
        let mut book = Lexicon::load_at(file.clone());
        let before = book.word_revision;
        let saved = book
            .add_reading_word(
                "Lantern",
                "lantern\nn. a portable light",
                "A lantern glows.",
            )
            .unwrap();
        assert!(saved.added);
        assert_eq!(book.word_revision, before + 1);
        let mut loaded = Lexicon::load_at(file.clone());
        let item = &loaded.entries["lantern"];
        assert_eq!(item.gloss, "a portable light");
        assert_eq!(item.sightings[0].sentence, "A lantern glows.");
        assert_eq!(item.due, item.added + interval(0));
        assert_eq!(item.stage, 0);
        loaded.entries.get_mut("lantern").unwrap().stage = 8;
        let duplicate = loaded
            .add_reading_word("LANTERN", "replacement", "Changed.")
            .unwrap();
        assert!(!duplicate.added);
        assert!(duplicate.entry.mastered());
        assert_eq!(duplicate.entry.definition, "lantern\nn. a portable light");
        assert_eq!(duplicate.entry.encounters, 1);
        assert_eq!(duplicate.entry.sightings.len(), 1);
        std::fs::remove_file(file).unwrap();
    }

    #[test]
    fn invalid_or_failed_save_publishes_no_card_or_revision() {
        let file =
            std::env::temp_dir().join(format!("glance-reading-blocked-{}", std::process::id()));
        std::fs::write(&file, b"[]").unwrap();
        let mut book = Lexicon::load_at(file.clone());
        book.path = file.join("blocked");
        let before = book.word_revision;
        assert!(book.add_reading_word("moon", "light", "").is_err());
        assert!(book.words().is_empty());
        assert_eq!(book.word_revision, before);
        book.path = file.clone();
        assert!(book.add_reading_word("moon", "\n\0", "").is_err());
        let saved = book
            .add_reading_word("moon", "satellite", &"x".repeat(300))
            .unwrap();
        assert!(saved.added);
        assert_eq!(saved.entry.gloss, "satellite");
        assert_eq!(saved.entry.sightings[0].sentence.len(), IMPORT_SENTENCE_MAX);
        std::fs::remove_file(file).unwrap();
    }
}
