//! Typed sentence practice. Rebuild the example under the wordbook lock when
//! grading, so neither the client nor a stale card can choose the rating.
use super::{
    cloze_key, cloze_matches, key, now, EchoStats, Entry, GradeMode, Lexicon, ReviewGrade,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Check {
    word: String,
    // Preserve full-width timestamps through the webview.
    added: String,
    due: String,
    reviews: u32,
    sentence: String,
}

#[derive(Debug, Serialize)]
pub struct Question {
    pub check: Check,
    // Only these fragments, never the check, are rendered before grading.
    fragments: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Round {
    pub questions: Vec<Question>,
    pub matched: usize,
}

#[derive(Debug, Serialize)]
pub struct Receipt {
    pub correct: bool,
    pub expected: String,
    pub stats: EchoStats,
}

struct Example<'a> {
    sentence: &'a str,
    expected: &'a str,
    fragments: Vec<&'a str>,
}

fn example(entry: &Entry) -> Option<Example<'_>> {
    if entry.archived || entry.mastered() {
        return None;
    }
    entry.sightings.iter().rev().find_map(|sighting| {
        let sentence = sighting.sentence.trim();
        let spans = cloze_matches(sentence, &entry.word);
        let &(a, b, _) = spans.first()?;
        let expected = &sentence[a..b];
        let mut fragments = Vec::with_capacity(spans.len() + 1);
        let mut end = 0;
        for (a, b, _) in spans {
            // Hide every repetition. Different answers or overlapping phrases
            // would make one input ambiguous, so try an older sighting instead.
            if a < end || (end != 0 && cloze_key(&sentence[a..b]) != cloze_key(expected)) {
                return None;
            }
            fragments.push(&sentence[end..a]);
            end = b;
        }
        fragments.push(&sentence[end..]);
        if !fragments
            .iter()
            .any(|s| s.chars().any(char::is_alphanumeric))
        {
            return None;
        }
        Some(Example {
            sentence,
            expected,
            fragments,
        })
    })
}

impl Check {
    fn new(entry: &Entry, sentence: &str) -> Self {
        Self {
            word: entry.word.clone(),
            added: entry.added.to_string(),
            due: entry.due.to_string(),
            reviews: entry.reviews,
            sentence: sentence.to_owned(),
        }
    }
}

impl Lexicon {
    pub fn sentence_round(&self) -> Round {
        let t = now();
        let mut entries: Vec<_> = self
            .entries
            .values()
            .filter(|e| example(e).is_some())
            .collect();
        // Due words first. Among early words, rotate towards the least practised.
        entries.sort_unstable_by_key(|e| {
            (
                e.due > t,
                if e.due > t { e.reviews } else { 0 },
                e.due,
                &e.word,
            )
        });
        let matched = entries.len();
        let (batch, _) = self.select_batch(entries.into_iter(), t);
        let questions = batch
            .into_iter()
            .map(|e| {
                let prompt = example(e).expect("filtered from the same immutable snapshot");
                Question {
                    check: Check::new(e, prompt.sentence),
                    fragments: prompt.fragments.into_iter().map(str::to_owned).collect(),
                }
            })
            .collect();
        Round { questions, matched }
    }

    pub fn answer_sentence(&mut self, check: Check, answer: &str) -> Result<Receipt, &'static str> {
        let typed = cloze_key(answer);
        if typed.is_empty() {
            return Err("sentenceBlank");
        }
        let entry = self
            .entries
            .get(&key(&check.word))
            .ok_or("sentenceChanged")?;
        let prompt = example(entry).ok_or("sentenceChanged")?;
        if check != Check::new(entry, prompt.sentence) {
            return Err("sentenceChanged");
        }
        let expected = prompt.expected.to_owned();
        let correct = typed == cloze_key(&expected);
        let grade = if correct {
            ReviewGrade::Good
        } else {
            ReviewGrade::Again
        };
        let stats = self
            .apply_grade(&check.word, grade, GradeMode::Practice)
            .map_err(|err| match err {
                super::GradeError::Stale => "sentenceChanged",
                super::GradeError::Save => "sentenceSaveFailed",
                super::GradeError::NewLimit => "planNewReached",
                super::GradeError::ReviewLimit => "planReviewReached",
            })?;
        Ok(Receipt {
            correct,
            expected,
            stats,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::{TagLimits, DAY, ROUND_LIMIT};

    fn add(book: &mut Lexicon, word: &str, sentence: &str, due: u64) {
        book.add_manual(word, "sample meaning", sentence, "fixture")
            .unwrap();
        book.test_reschedule(word, 1, due);
    }

    fn next(book: &Lexicon) -> Check {
        book.sentence_round().questions.remove(0).check
    }

    #[test]
    fn masks_repetitions_and_chooses_the_latest_unambiguous_whole_word() {
        let mut book = Lexicon::default();
        assert_eq!(book.sentence_round().matched, 0);
        for sentence in [
            "A cat sleeps.",
            "🐈 ‘CAT’ and cat!",
            "A cat and cats.",
            "A caterpillar.",
            "cat-like _cat cat2.",
            "CAT!",
        ] {
            add(&mut book, "cat", sentence, 1);
        }
        add(&mut book, "win", "Cold wind.", 1);
        add(&mut book, "for", "The forest.", 1);
        add(&mut book, "go go", "We go go go.", 1);
        add(&mut book, "lake", "The lake is calm.", 1);
        add(&mut book, "hill", "A hill is steep.", 1);
        book.entries.get_mut("lake").unwrap().archived = true;
        book.entries.get_mut("hill").unwrap().stage = 8;
        let round = book.sentence_round();
        assert_eq!((round.matched, round.questions.len()), (1, 1));
        assert_eq!(round.questions[0].fragments, ["🐈 ‘", "’ and ", "!"]);
        assert_eq!(round.questions[0].check.sentence, "🐈 ‘CAT’ and cat!");
        assert!(book.answer_sentence(next(&book), "cAt").unwrap().correct);
    }

    #[test]
    fn grades_the_original_form_phrases_and_apostrophes_without_changing_early_due_dates() {
        for (word, sentence, answer, expected) in [
            ("try", "We tried once.", "TRIED", "tried"),
            ("run", "The dog is running.", " Running ", "running"),
            ("big", "The biggest apple.", "biggest", "biggest"),
            (
                "take off",
                "Planes take  off here.",
                "TAKE\toff",
                "take  off",
            ),
            ("he's", "They say He’s happy.", "he's", "He’s"),
        ] {
            let mut book = Lexicon::default();
            add(&mut book, word, sentence, u64::MAX);
            let check = next(&book);
            assert_eq!(check.due, u64::MAX.to_string());
            assert_eq!(
                book.answer_sentence(check.clone(), " \n ").unwrap_err(),
                "sentenceBlank"
            );
            assert_eq!(book.entries[word].reviews, 0);
            let receipt = book.answer_sentence(check.clone(), answer).unwrap();
            assert!(receipt.correct, "{word}");
            assert_eq!(receipt.expected, expected);
            assert_eq!(receipt.stats.today_reviewed, 1);
            assert_eq!(book.entries[word].due, u64::MAX);
            assert_eq!(book.entries[word].reviews, 1);
            assert_eq!(
                book.answer_sentence(check, answer).unwrap_err(),
                "sentenceChanged"
            );
            assert_eq!(book.entries[word].reviews, 1);
        }
    }

    #[test]
    fn wrong_form_returns_to_today_and_wrong_book_on_disk_and_can_be_reviewed() {
        let path = std::env::temp_dir().join(format!("sentence-{}.json", std::process::id()));
        std::fs::write(&path, b"[]").unwrap();
        let mut book = Lexicon::load_at(path.clone());
        add(&mut book, "run", "He was running.", now() + 5 * DAY);
        assert_eq!(book.due_count(), 0);
        let check = next(&book);
        let wrong = book.answer_sentence(check.clone(), "run").unwrap();
        assert!(!wrong.correct);
        assert_eq!(wrong.expected, "running");
        assert_eq!(wrong.stats.due_count, 1);
        assert_eq!(book.due_count(), 1);
        let mut book = Lexicon::load_at(path.clone());
        assert_eq!(
            book.answer_sentence(check, "running").unwrap_err(),
            "sentenceChanged"
        );
        assert_eq!(book.today_queue().round.cards[0].word, "run");
        let entry = &book.entries["run"];
        assert_eq!((entry.lapses, entry.miss_streak, entry.reviews), (1, 1, 1));
        assert!(entry.last_forgot > 0);
        assert!(super::super::ReviewFocus::Wrong.includes(entry));
        assert_eq!(book.echo_stats().today_reviewed, 1);
        assert!(!book.review_events.as_ref().unwrap()[0].correct);
        let good = book.answer_sentence(next(&book), "running").unwrap();
        assert_eq!(good.stats.due_count, 0);
        assert!(book.entries["run"].due > now());
        assert_eq!(book.entries["run"].miss_streak, 0);
        assert_eq!(book.entries["run"].last_grade, "good");
        assert_eq!(book.echo_stats().today_reviewed, 2);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn early_miss_and_undo_restore_the_same_schedule_and_do_not_store_input() {
        let path = std::env::temp_dir().join(format!("sentence-undo-{}.json", std::process::id()));
        std::fs::write(&path, b"[]").unwrap();
        let mut book = Lexicon::load_at(path.clone());
        add(&mut book, "lake", "Near a lake.", now() + DAY);
        let original = book.entries["lake"].clone();
        let result = book
            .answer_sentence(next(&book), "synthetic-wrong-spelling")
            .unwrap();
        assert_eq!(book.due_count(), 1);
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains("synthetic-wrong-spelling"));
        book.undo_grade("lake", &result.stats.undo_id.unwrap())
            .unwrap();
        assert_eq!(book.entries["lake"], original);
        assert_eq!(book.due_count(), 0);
        assert_eq!(book.echo_stats().today_reviewed, 0);
        assert_eq!(Lexicon::load_at(path.clone()).entries["lake"], original);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn filters_before_limit_respects_shared_tag_allowances_and_rechecks_on_submit() {
        let mut book = Lexicon::default();
        for i in 0..40 {
            add(&mut book, &format!("a{i}"), "Nothing here.", 1);
            add(&mut book, &format!("b{i}"), &format!("Here is b{i}."), 2);
            book.entries.get_mut(&format!("b{i}")).unwrap().tags =
                vec!["water".into(), "blue".into()];
        }
        add(&mut book, "pond", "A pond.", now() + DAY);
        assert_eq!(book.sentence_round().matched, 41);
        assert_eq!(book.sentence_round().questions.len(), ROUND_LIMIT);
        let limits = |n| {
            Some(TagLimits {
                new_limit: n,
                review_limit: 0,
            })
        };
        book.set_tag_plan("blue".into(), limits(1)).unwrap();
        let batch = book.sentence_round();
        assert_eq!(batch.questions.len(), 2);
        assert_eq!(batch.questions[1].check.word, "pond");
        let check = next(&book);
        book.set_tag_plan("water".into(), limits(0)).unwrap();
        assert_eq!(
            book.answer_sentence(check.clone(), "x").unwrap_err(),
            "planNewReached"
        );
        assert_eq!(book.echo_stats().today_reviewed, 0);
        book.set_tag_plan("water".into(), limits(2)).unwrap();
        book.answer_sentence(check, "x").unwrap();
        assert_eq!(book.sentence_round().questions.len(), 1);
        book.entries.remove("pond");
        assert!(book.sentence_round().questions.is_empty());
        assert_eq!(book.sentence_round().matched, 40);
    }

    #[test]
    fn changed_context_archive_and_readded_words_cannot_receive_a_stale_answer() {
        let mut book = Lexicon::default();
        add(&mut book, "lake", "A quiet lake.", 1);
        let check = next(&book);
        for mutation in [
            "sentence",
            "archived",
            "mastered",
            "readded",
            "rescheduled",
            "removed",
        ] {
            let original = book.entries["lake"].clone();
            let e = book.entries.get_mut("lake").unwrap();
            match mutation {
                "sentence" => e.sightings[0].sentence = "A deep lake.".into(),
                "archived" => e.archived = true,
                "mastered" => e.stage = 8,
                "readded" => e.added += 1,
                "rescheduled" => e.due += 1,
                _ => {
                    book.entries.remove("lake");
                }
            }
            assert_eq!(
                book.answer_sentence(check.clone(), "lake").unwrap_err(),
                "sentenceChanged"
            );
            assert_eq!(book.echo_stats().today_reviewed, 0);
            book.entries.insert("lake".into(), original);
        }
    }

    #[test]
    fn failed_save_rolls_back_miss_and_allowance_then_retries_once() {
        let mut book = Lexicon::default();
        add(&mut book, "lake", "The lake froze.", now() + DAY);
        book.entries.get_mut("lake").unwrap().tags = vec!["blue".into()];
        book.set_tag_plan(
            "blue".into(),
            Some(TagLimits {
                new_limit: 1,
                review_limit: 0,
            }),
        )
        .unwrap();
        let check = next(&book);
        let original = book.entries["lake"].clone();
        let blocked = std::env::temp_dir().join(format!("sentence-blocked-{}", std::process::id()));
        std::fs::write(&blocked, b"fixture").unwrap();
        book.persist = true;
        book.path = blocked.join("book.json");
        assert_eq!(
            book.answer_sentence(check.clone(), "x").unwrap_err(),
            "sentenceSaveFailed"
        );
        assert_eq!(book.entries["lake"], original);
        assert!(book.review_events.as_ref().unwrap().is_empty());
        assert_eq!(book.due_count(), 0);
        assert_eq!(next(&book), check);
        book.persist = false;
        let saved = book.answer_sentence(check, "x").unwrap();
        assert_eq!((saved.stats.today_reviewed, saved.stats.due_count), (1, 1));
        std::fs::remove_file(blocked).unwrap();
    }
}
