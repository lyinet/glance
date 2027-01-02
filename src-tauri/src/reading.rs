//! Reading lookups are side-effect free. Saving or missing a quiz word creates a card.
use super::{
    clamp_text, cloze_matches, extract_gloss, interval, key, now, push_sighting, Entry, Lexicon,
    ReviewMarker, DEFAULT_EASE, IMPORT_DEF_MAX, IMPORT_SENTENCE_MAX,
};
use serde::{Deserialize, Serialize};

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

#[derive(Deserialize)]
pub struct QuizMiss {
    word: String,
    sentence: String,
    meaning: String,
    // None only for a fresh word with a lookup or local dictionary hit.
    marker: Option<ReviewMarker>,
}

fn new_entry(word: String, definition: &str, t: u64) -> Result<Entry, &'static str> {
    let mut definition = definition.trim().to_string();
    clamp_text(&mut definition, IMPORT_DEF_MAX);
    if definition.trim().is_empty() {
        return Err("readerSaveFailed");
    }
    let mut gloss = extract_gloss(&definition);
    if gloss.is_empty() {
        gloss = definition.chars().take(60).collect();
    }
    Ok(Entry {
        word,
        definition,
        gloss,
        added: t,
        last_seen: t,
        encounters: 1,
        due: t + interval(0),
        ease: DEFAULT_EASE,
        ..Default::default()
    })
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
        let t = now();
        let mut entry = new_entry(word.clone(), definition, t)?;
        let mut context = sentence.trim().to_string();
        clamp_text(&mut context, IMPORT_SENTENCE_MAX);
        if !context.is_empty() && !context.eq_ignore_ascii_case(&word) {
            push_sighting(&mut entry, context, "Glance", t);
        }
        self.save_reading_entry(word, entry)
    }

    /// Queue the tested term, never the selected distractor. A miss is not a
    /// review grade and cannot spend a daily allowance or create a lapse.
    pub fn queue_reading_miss(&mut self, miss: QuizMiss) -> Result<Addition, &'static str> {
        const CHANGED: &str = "quizChanged";
        let word = key(&miss.word);
        let normalized = word.replace('’', "'").replace('‑', "-");
        term(&normalized).map_err(|_| CHANGED)?;
        let mut sentence = miss.sentence.trim().to_owned();
        clamp_text(&mut sentence, IMPORT_SENTENCE_MAX);
        if sentence != miss.sentence
            || miss.meaning.trim().is_empty()
            || cloze_matches(&sentence.replace('‑', "-"), &normalized).is_empty()
        {
            return Err(CHANGED);
        }
        let t = now();
        let mut entry = match (self.entries.get(&word), &miss.marker) {
            (Some(e), Some(marker)) if marker.matches(e) && e.meaning() == miss.meaning => {
                e.clone()
            }
            (None, None) if word == normalized => new_entry(word.clone(), &miss.meaning, t)?,
            // A lost IPC reply may cause a retry after the first write committed.
            (Some(e), marker)
                if e.reading_quiz
                    && e.is_due_at(t)
                    && e.sightings.last().is_some_and(|s| s.sentence == sentence)
                    && match marker {
                        Some(m) => {
                            m.word == e.word
                                && m.added == e.added
                                && m.reviews == e.reviews
                                && e.meaning() == miss.meaning
                        }
                        None => e.reviews == 0 && e.definition == miss.meaning,
                    } =>
            {
                return Ok(Addition {
                    entry: e.clone(),
                    added: false,
                })
            }
            _ => return Err(CHANGED),
        };
        entry.due = entry.due.min(t);
        entry.reading_quiz = true;
        push_sighting(&mut entry, sentence, "Glance", t);
        self.save_reading_entry(word, entry)
    }

    fn save_reading_entry(&mut self, word: String, entry: Entry) -> Result<Addition, &'static str> {
        let previous = self.entries.insert(word.clone(), entry.clone());
        let added = previous.is_none();
        if self.persist_edits().is_err() {
            if let Some(old) = previous {
                self.entries.insert(word, old);
            } else {
                self.entries.remove(&word);
            }
            return Err("readerSaveFailed");
        }
        if added {
            self.index_add(&word);
        }
        Ok(Addition { entry, added })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::ReviewGrade;

    fn quiz_book(name: &str) -> Lexicon {
        let file =
            std::env::temp_dir().join(format!("glance-quiz-{name}-{}.json", std::process::id()));
        std::fs::write(&file, b"[]").unwrap();
        Lexicon::load_at(file)
    }

    fn miss(entry: Option<&Entry>) -> QuizMiss {
        QuizMiss {
            word: "lantern".into(),
            sentence: "Two lanterns lit the path.".into(),
            meaning: "a portable light".into(),
            marker: entry.map(ReviewMarker::from_entry),
        }
    }

    #[test]
    fn quiz_miss_marks_existing_word_and_survives_reload_grade_and_undo() {
        let mut book = quiz_book("schedule");
        let original = book
            .add_reading_word("lantern", "a portable light", "")
            .unwrap()
            .entry;
        let revision = book.word_revision;
        assert_eq!(book.due_count(), 0);
        let first = book.queue_reading_miss(miss(Some(&original))).unwrap();
        assert!(!first.added);
        let retry = book.queue_reading_miss(miss(Some(&original))).unwrap();
        assert_eq!(retry.entry, first.entry);
        assert_eq!(book.word_revision, revision);
        assert_eq!(book.due_count(), 1);
        let mut loaded = Lexicon::load_at(book.path.clone());
        let queue = loaded.today_queue();
        assert_eq!(queue.ready_count, 1);
        assert!(queue.items[0].reading_quiz && queue.round.cards[0].reading_quiz);
        assert_eq!(
            queue.round.cards[0].sightings[0].sentence,
            "Two lanterns lit the path."
        );
        let e = &loaded.entries["lantern"];
        assert_eq!((e.reviews, e.lapses, e.stage, e.encounters), (0, 0, 0, 1));
        assert!(e.due <= now() && e.due < original.due);
        let undo = loaded
            .grade_due("lantern", ReviewGrade::Good)
            .unwrap()
            .undo_id
            .unwrap();
        assert!(!Lexicon::load_at(book.path.clone()).entries["lantern"].reading_quiz);
        assert!(loaded.queue_reading_miss(miss(Some(&original))).is_err());
        loaded.undo_grade("lantern", &undo).unwrap();
        assert!(Lexicon::load_at(book.path.clone()).today_queue().items[0].reading_quiz);
        std::fs::remove_file(book.path).unwrap();
    }

    #[test]
    fn quiz_fresh_miss_creates_one_card_and_never_postpones_an_overdue_word() {
        let mut book = quiz_book("fresh");
        let revision = book.word_revision;
        let first = book.queue_reading_miss(miss(None)).unwrap();
        assert!(first.added && first.entry.reading_quiz);
        assert_eq!(first.entry.gloss, "a portable light");
        assert!(!book.queue_reading_miss(miss(None)).unwrap().added);
        assert_eq!(book.word_revision, revision + 1);
        let entry = book.entries.get_mut("lantern").unwrap();
        entry.due = 7;
        entry.tags.push("keep".into());
        entry.reviews = 5;
        let request = miss(Some(entry));
        book.queue_reading_miss(request).unwrap();
        let loaded = Lexicon::load_at(book.path.clone());
        let e = &loaded.entries["lantern"];
        assert_eq!((e.due, e.reviews, e.sightings.len()), (7, 5, 1));
        assert_eq!(e.tags, ["keep"]);
        assert_eq!(loaded.today_queue().items[0].word, "lantern");
        std::fs::remove_file(book.path).unwrap();
    }

    #[test]
    fn quiz_rejects_unrelated_text_and_changed_ineligible_or_removed_cards() {
        let mut book = quiz_book("stale");
        for sentence in [
            "A lanternfish swims.",
            "No match.",
            "",
            &format!("lantern {}", "x".repeat(220)),
        ] {
            assert!(book
                .queue_reading_miss(QuizMiss {
                    sentence: sentence.into(),
                    ..miss(None)
                })
                .is_err());
        }
        let original = book
            .add_reading_word("lantern", "a portable light", "")
            .unwrap()
            .entry;
        for changed in [
            Entry {
                archived: true,
                ..original.clone()
            },
            Entry {
                stage: 8,
                ..original.clone()
            },
            Entry {
                due: 10,
                ..original.clone()
            },
            Entry {
                gloss: "changed".into(),
                ..original.clone()
            },
        ] {
            book.entries.insert("lantern".into(), changed.clone());
            assert!(matches!(
                book.queue_reading_miss(miss(Some(&original))),
                Err("quizChanged")
            ));
            assert_eq!(book.entries["lantern"], changed);
        }
        book.remove("lantern").unwrap();
        assert!(book.queue_reading_miss(miss(Some(&original))).is_err());
        assert_eq!(book.due_count(), 0);
        std::fs::remove_file(book.path).unwrap();
    }

    #[test]
    fn quiz_failed_write_restores_source_schedule_and_word_index() {
        let mut book = quiz_book("failure");
        let path = book.path.clone();
        book.path = path.join("blocked");
        let revision = book.word_revision;
        assert!(book.queue_reading_miss(miss(None)).is_err());
        assert!(book.entries.is_empty());
        assert_eq!(book.word_revision, revision);
        book.path = path.clone();
        let original = book
            .add_reading_word("lantern", "a portable light", "")
            .unwrap()
            .entry;
        book.path = path.join("blocked");
        assert!(matches!(
            book.queue_reading_miss(miss(Some(&original))),
            Err("readerSaveFailed")
        ));
        assert_eq!(book.entries["lantern"], original);
        assert_eq!(book.due_count(), 0);
        std::fs::remove_file(path).unwrap();
    }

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
