//! A pair can go stale on either side while the question is on screen.
use super::{Lexicon, ReviewMarker};
use serde::Deserialize;

#[derive(Deserialize)]
pub struct Word {
    marker: ReviewMarker,
    meaning: String,
}

impl Lexicon {
    pub fn queue_confusion_miss(
        &mut self,
        target: Word,
        other: Word,
    ) -> Result<[ReviewMarker; 2], &'static str> {
        const CHANGED: &str = "confusionChanged";
        if target.marker.word == other.marker.word || target.meaning == other.meaning {
            return Err(CHANGED);
        }
        let time = super::now();
        let words = [&target, &other];
        let mut receipt = [target.marker.clone(), other.marker.clone()];
        let mut already_due = true;
        for (slot, word) in receipt.iter_mut().zip(words) {
            let e = self.entries.get(&word.marker.word).ok_or(CHANGED)?;
            if word.meaning.is_empty()
                || word.meaning != e.meaning()
                || e.archived
                || e.mastered()
                || word.marker.added != e.added
                || word.marker.reviews != e.reviews
                || e.due > word.marker.due
            {
                return Err(CHANGED);
            }
            already_due &= e.is_due_at(time);
            *slot = ReviewMarker::from_entry(e);
        }
        // Lost IPC response: the same two cards are already in the queue.
        if already_due {
            return Ok(receipt);
        }
        if receipt != [target.marker.clone(), other.marker.clone()] {
            return Err(CHANGED);
        }
        for m in &mut receipt {
            m.due = m.due.min(time);
            self.entries.get_mut(&m.word).unwrap().due = m.due;
        }
        // Publish both dates with a single atomic save. Never grade either card.
        if self.persist_edits().is_err() {
            for word in words {
                self.entries.get_mut(&word.marker.word).unwrap().due = word.marker.due;
            }
            return Err("quizFailed");
        }
        Ok(receipt)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> Lexicon {
        let path = std::env::temp_dir().join(format!("pair-{name}-{}.json", std::process::id()));
        std::fs::write(&path, b"[]").unwrap();
        let mut book = Lexicon::load_at(path);
        book.add_reading_word("flour", "ground grain", "").unwrap();
        book.add_reading_word("flower", "a bloom", "").unwrap();
        book
    }

    fn snapshot(book: &Lexicon, word: &str) -> Word {
        let entry = &book.entries[word];
        Word {
            marker: ReviewMarker::from_entry(entry),
            meaning: entry.meaning().to_owned(),
        }
    }

    #[test]
    fn pair_becomes_due_once_and_survives_reopening() {
        let mut book = fixture("retry");
        let mut expected = book.entries.clone();
        let request = serde_json::json!({
            "marker": ReviewMarker::from_entry(&expected["flour"]),
            "meaning": "ground grain",
        });
        assert_eq!(book.due_count(), 0);
        let second = snapshot(&book, "flower");
        for _ in 0..2 {
            let other = Word {
                marker: second.marker.clone(),
                meaning: second.meaning.clone(),
            };
            let answer = serde_json::from_value(request.clone()).unwrap();
            let receipt = book.queue_confusion_miss(answer, other).unwrap();
            assert_eq!(receipt[0].word, "flour");
            assert_eq!(receipt[1].word, "flower");
            for m in receipt {
                expected.get_mut(&m.word).unwrap().due = m.due;
            }
            assert_eq!(book.entries, expected);
            assert_eq!(book.due_count(), 2);
        }
        let loaded = Lexicon::load_at(book.path.clone());
        assert_eq!(loaded.entries, expected);
        let queue = loaded.today_queue();
        assert_eq!(queue.ready_count, 2);
        assert_eq!(queue.round.progress.today_reviewed, 0);
        std::fs::remove_file(book.path).unwrap();
    }

    #[test]
    fn stale_pair_and_write_failure_leave_both_schedules_untouched() {
        let mut book = fixture("stale");
        let original = book.entries.clone();
        for word in ["flower", "flour"] {
            for i in 0..7 {
                book.entries = original.clone();
                let answer = snapshot(&book, "flour");
                let other = snapshot(&book, "flower");
                let entry = book.entries.get_mut(word).unwrap();
                match i {
                    0 => entry.stage = 8,
                    1 => entry.archived = true,
                    2 => entry.reviews += 1,
                    3 => entry.due += 1,
                    4 => entry.added += 1,
                    5 => entry.gloss = "changed".into(),
                    _ => {
                        book.entries.remove(word);
                    }
                }
                let before = book.entries.clone();
                assert_eq!(
                    book.queue_confusion_miss(answer, other),
                    Err("confusionChanged")
                );
                assert_eq!(book.entries, before);
            }
        }
        book.entries = original.clone();
        let answer = snapshot(&book, "flour");
        let other = snapshot(&book, "flower");
        let path = book.path.clone();
        book.path = path.join("blocked");
        assert_eq!(book.queue_confusion_miss(answer, other), Err("quizFailed"));
        assert_eq!(book.entries, original);
        std::fs::remove_file(path).unwrap();
    }
}
