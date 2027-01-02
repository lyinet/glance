//! Labels stay in the webview. Only active wordbook cards may enter a focused round.
use super::{key, now, EchoStats, GradeError, GradeMode, Lexicon, ReviewGrade, ReviewMarker, ReviewRound};
use serde::Serialize;
use std::collections::HashSet;

#[derive(Serialize)]
pub struct Batch {
    round: ReviewRound,
    checks: Vec<ReviewMarker>,
}

impl Lexicon {
    pub fn cause_round(&self, words: Vec<String>) -> Batch {
        let t = now();
        let mut seen = HashSet::new();
        let entries = words.iter().map(|word| key(word))
            .filter(|k| seen.insert(k.clone()))
            .filter_map(|k| self.entries.get(&k))
            .filter(|e| !e.archived && !e.mastered() && !e.leech_suspended);
        let (batch, plan) = self.select_batch(entries, t);
        let checks = batch.iter().map(|e| ReviewMarker::from_entry(e)).collect();
        Batch { round: self.make_round(batch, plan, t), checks }
    }

    pub fn cause_grade(
        &mut self, word: &str, grade: ReviewGrade, check: ReviewMarker,
    ) -> Result<EchoStats, GradeError> {
        if word != check.word || !self.entries.get(&key(word)).is_some_and(|e| check.matches(e)) {
            return Err(GradeError::Stale);
        }
        // Use the same early schedule and interval previews as the wrong-answer book.
        self.apply_grade(word, grade, GradeMode::Any)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn book(name: &str) -> Lexicon {
        let path = std::env::temp_dir().join(format!("cause-{name}-{}.json", std::process::id()));
        std::fs::write(&path, b"[]").unwrap();
        let mut book = Lexicon::load_at(path);
        for word in ["orbit", "pond", "sail", "harbor"] {
            book.add_reading_word(word, "sample", "").unwrap();
        }
        book
    }

    #[test]
    fn ordered_active_subset_includes_early_cards_and_never_falls_back() {
        let mut book = book("scope");
        book.entries.get_mut("pond").unwrap().archived = true;
        book.entries.get_mut("sail").unwrap().stage = 8;
        let batch = book.cause_round(["harbor", "missing", "pond", "orbit", " HARBOR ", "sail"]
            .into_iter().map(String::from).collect());
        assert_eq!(batch.round.cards.iter().map(|c| c.word.as_str()).collect::<Vec<_>>(), ["harbor", "orbit"]);
        assert_eq!(batch.checks.len(), 2);
        assert!(book.cause_round(vec![]).round.cards.is_empty());
        assert_eq!(book.due_count(), 0);
        std::fs::remove_file(book.path).unwrap();
    }

    #[test]
    fn rejects_changed_or_swapped_marker_and_supports_undo() {
        let mut book = book("undo");
        let check = book.cause_round(vec!["pond".into()]).checks.pop().unwrap();
        let good = ReviewGrade::Good;
        assert!(matches!(book.cause_grade("orbit", good, check.clone()), Err(GradeError::Stale)));
        let result = book.cause_grade("pond", good, check.clone()).unwrap();
        assert_eq!(Lexicon::load_at(book.path.clone()).entries["pond"].reviews, 1);
        assert!(matches!(book.cause_grade("pond", good, check.clone()), Err(GradeError::Stale)));
        book.undo_grade("pond", &result.undo_id.unwrap()).unwrap();
        assert!(check.matches(&book.entries["pond"]));
        book.entries.get_mut("pond").unwrap().archived = true;
        assert!(matches!(book.cause_grade("pond", good, check), Err(GradeError::Stale)));
        std::fs::remove_file(book.path).unwrap();
    }
}
