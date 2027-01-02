//! Writing is ungraded. Only the target's schedule crosses the webview boundary.
use super::{now, Lexicon, ReviewMarker};

impl Lexicon {
    pub fn queue_writing_miss(
        &mut self,
        marker: ReviewMarker,
    ) -> Result<ReviewMarker, &'static str> {
        let t = now();
        let entry = self.entries.get_mut(&marker.word).ok_or("writingChanged")?;
        // A retry after a lost reply is harmless when the same occurrence
        // is already due. Never bring back an archived or re-graded card.
        if entry.is_due_at(t) && marker.added == entry.added && marker.reviews == entry.reviews {
            return Ok(ReviewMarker::from_entry(entry));
        }
        if !marker.matches(entry) {
            return Err("writingChanged");
        }
        entry.due = t;
        let result = ReviewMarker::from_entry(entry);
        if self.persist_edits().is_err() {
            self.entries.get_mut(&marker.word).unwrap().due = marker.due;
            return Err("writingQueueFailed");
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> (Lexicon, ReviewMarker) {
        let path = std::env::temp_dir().join(format!("writing-{name}-{}.json", std::process::id()));
        std::fs::write(&path, b"[]").unwrap();
        let mut book = Lexicon::load_at(path);
        let word = book
            .add_reading_word("write", "put into words", "")
            .unwrap();
        (book, ReviewMarker::from_entry(&word.entry))
    }

    #[test]
    fn miss_brings_forward_only_due_date_and_retries_without_grading() {
        let (mut book, marker) = fixture("due");
        let mut expected = book.entries["write"].clone();
        assert_eq!(book.due_count(), 0);
        let receipt = book.queue_writing_miss(marker.clone()).unwrap();
        assert_eq!(book.queue_writing_miss(marker).unwrap(), receipt);
        assert_eq!(book.due_count(), 1);
        expected.due = receipt.due;
        let loaded = Lexicon::load_at(book.path.clone());
        assert_eq!(loaded.entries["write"], expected);
        let queue = loaded.today_queue();
        assert_eq!(queue.ready_count, 1);
        assert_eq!(queue.round.cards[0].word, "write");
        std::fs::remove_file(book.path).unwrap();
    }

    #[test]
    fn changed_targets_and_failed_writes_leave_the_schedule_intact() {
        let (mut book, marker) = fixture("stale");
        let original = book.entries["write"].clone();
        for i in 0..5 {
            let entry = book.entries.get_mut("write").unwrap();
            *entry = original.clone();
            match i {
                0 => entry.archived = true,
                1 => entry.stage = 8,
                2 => entry.added += 1,
                3 => entry.reviews += 1,
                _ => entry.due += 1,
            }
            let expected = entry.clone();
            assert_eq!(
                book.queue_writing_miss(marker.clone()),
                Err("writingChanged")
            );
            assert_eq!(book.entries["write"], expected);
        }
        book.entries.insert("write".into(), original.clone());
        let path = book.path.clone();
        book.path = path.join("blocked");
        assert_eq!(book.queue_writing_miss(marker), Err("writingQueueFailed"));
        assert_eq!(book.entries["write"], original);
        assert_eq!(book.due_count(), 0);
        std::fs::remove_file(path).unwrap();
    }
}
