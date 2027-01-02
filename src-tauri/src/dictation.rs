//! Completed spelling rounds. Keep only the target words and outcomes locally.
use super::{key, now, EchoStats, GradeError, Lexicon, ReviewFocus, ReviewGrade, ROUND_LIMIT};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

const HISTORY_LIMIT: usize = 50;
const TOP_WORDS: usize = 10;

#[path = "dictation_training.rs"]
pub mod training;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Outcome {
    Good,
    Again,
    Skip,
}

impl Outcome {
    fn grade(self) -> Option<ReviewGrade> {
        match self {
            Self::Good => Some(ReviewGrade::Good),
            Self::Again => Some(ReviewGrade::Again),
            Self::Skip => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Answer {
    word: String,
    outcome: Outcome,
    /// First differing character, counted from 1. Never store the typed answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    position: Option<u32>,
}

#[derive(Debug, Deserialize)]
pub struct Completion {
    id: String,
    answers: Vec<Answer>,
    prior: Option<String>,
    duration_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct Session {
    id: String,
    ts: u64,
    answers: Vec<Answer>,
    #[serde(default)]
    duration_ms: Option<u64>,
}

impl Session {
    // Only graded answers have a retention outcome. Never pair unrelated global events.
    pub(super) fn graded_words(&self) -> impl Iterator<Item = (u64, &str, bool)> {
        self.answers.iter().filter_map(move |answer| {
            let grade = answer.outcome.grade()?;
            Some((self.ts, answer.word.as_str(), grade != ReviewGrade::Again))
        })
    }
}

#[derive(Debug, Default, Serialize)]
struct Counts {
    correct: usize,
    wrong: usize,
    skipped: usize,
}

impl Counts {
    fn add(&mut self, outcome: Outcome) {
        match outcome {
            Outcome::Good => self.correct += 1,
            Outcome::Again => self.wrong += 1,
            Outcome::Skip => self.skipped += 1,
        }
    }
}

#[derive(Debug, Serialize)]
struct Score {
    ts: u64,
    duration_ms: Option<u64>,
    words: usize,
    counts: Counts,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Candidate {
    word: String,
    added: String,
    reviews: u32,
}

#[derive(Debug, Serialize)]
struct WeakWord {
    word: String,
    counts: Counts,
    #[serde(skip)]
    training_counts: Counts,
    #[serde(skip)]
    latest_training: Option<Outcome>,
    queued: bool,
    candidate: Option<Candidate>,
}

#[derive(Debug, Serialize)]
struct Trend {
    rounds: usize,
    recent: usize,
    previous: usize,
}

impl Trend {
    fn compare(scores: &[Score]) -> Option<Self> {
        // Compare equally sized, disjoint windows. Weight by questions, not rounds.
        let rounds = (scores.len() / 2).min(5);
        let rate = |slice: &[Score]| {
            let questions = slice.iter().map(|s| s.words).sum::<usize>();
            let correct = slice.iter().map(|s| s.counts.correct).sum::<usize>();
            (100 * correct + questions / 2).checked_div(questions)
        };
        Some(Self {
            rounds,
            recent: rate(&scores[..rounds])?,
            previous: rate(&scores[rounds..rounds * 2])?,
        })
    }
}

#[derive(Debug, Serialize)]
struct Position {
    position: u32,
    count: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct Report {
    scores: Vec<Score>,
    weak: Vec<WeakWord>,
    latest: Option<String>,
    trend: Option<Trend>,
    positions: Vec<Position>,
    training: training::Summary,
}

#[derive(Default)]
struct Evidence {
    scores: Vec<Score>,
    words: HashMap<String, WeakWord>,
    frequencies: HashMap<u32, usize>,
}

// Let the UI bucket by local midnight, including DST transitions. Send only
// the completion time, normalized target words and outcomes for each round.
#[derive(Debug, Clone, Serialize)]
pub struct WeeklyRound {
    ts: u64,
    answers: Vec<WeeklyAnswer>,
}

#[derive(Debug, Clone, Serialize)]
struct WeeklyAnswer {
    word: String,
    outcome: Outcome,
}

impl Lexicon {
    /// Same completed sessions as dictation history, including training.
    /// Partial drafts, wrong answers and skips never contribute correct words.
    pub(super) fn best_dictation_round(&self, ts: u64) -> usize {
        self.dictations
            .iter()
            .rev()
            .take(HISTORY_LIMIT)
            .filter(|s| s.ts <= ts && s.answers.len() <= ROUND_LIMIT)
            .map(|s| s.answers.iter().filter(|a| a.outcome == Outcome::Good).count())
            .max()
            .unwrap_or(0)
    }

    pub(super) fn weekly_dictations(&self) -> Vec<WeeklyRound> {
        self.dictations
            .iter()
            .rev()
            .take(HISTORY_LIMIT)
            .map(|session| WeeklyRound {
                ts: session.ts,
                answers: session
                    .answers
                    .iter()
                    .map(|a| WeeklyAnswer {
                        word: key(&a.word),
                        outcome: a.outcome,
                    })
                    .collect(),
            })
            .collect()
    }

    // Newest first, including on timestamp ties. History keeps the full
    // window. Practice only uses attempts since the current entry was added.
    fn dictation_evidence(&self) -> Evidence {
        let mut evidence = Evidence::default();
        for session in self.dictations.iter().rev().take(HISTORY_LIMIT) {
            let mut counts = Counts::default();
            for a in &session.answers {
                counts.add(a.outcome);
                if let (Outcome::Again, Some(position)) = (a.outcome, a.position) {
                    *evidence.frequencies.entry(position).or_default() += 1;
                }
                let k = key(&a.word);
                let current = self
                    .entries
                    .get(&k)
                    .is_some_and(|e| session.ts == 0 || e.added <= session.ts);
                let word = evidence.words.entry(k).or_insert_with(|| WeakWord {
                    word: a.word.clone(),
                    counts: Counts::default(),
                    training_counts: Counts::default(),
                    latest_training: None,
                    queued: false,
                    candidate: None,
                });
                word.counts.add(a.outcome);
                if current {
                    word.latest_training.get_or_insert(a.outcome);
                    word.training_counts.add(a.outcome);
                }
            }
            evidence.scores.push(Score {
                ts: session.ts,
                duration_ms: session.duration_ms,
                words: session.answers.len(),
                counts,
            });
        }
        evidence
    }

    pub(super) fn dictation_report(&self) -> Report {
        let Evidence {
            scores,
            words,
            frequencies,
        } = self.dictation_evidence();
        let training = self.training_summary(&words);
        let mut weak: Vec<_> = words
            .into_values()
            .filter(|w| w.counts.wrong + w.counts.skipped > 0)
            .collect();
        weak.sort_unstable_by(|a, b| {
            b.counts
                .wrong
                .cmp(&a.counts.wrong)
                .then_with(|| b.counts.skipped.cmp(&a.counts.skipped))
                .then_with(|| a.word.cmp(&b.word))
        });
        weak.truncate(TOP_WORDS);
        for item in &mut weak {
            if let Some(e) = self
                .entries
                .get(&key(&item.word))
                .filter(|e| !e.archived && !e.mastered())
            {
                item.queued = ReviewFocus::Repeat.includes(e);
                if !item.queued {
                    item.candidate = Some(Candidate {
                        word: e.word.clone(),
                        added: e.added.to_string(),
                        reviews: e.reviews,
                    });
                }
            }
        }
        let mut positions = frequencies
            .into_iter()
            .map(|(position, count)| Position { position, count })
            .collect::<Vec<_>>();
        positions.sort_unstable_by_key(|p| (std::cmp::Reverse(p.count), p.position));
        positions.truncate(5);
        let trend = Trend::compare(&scores);
        let latest = self.dictations.last().map(|s| s.id.clone());
        Report {
            scores,
            weak,
            latest,
            trend,
            positions,
            training,
        }
    }

    pub fn queue_dictation_words(
        &mut self,
        latest: &str,
        words: &[Candidate],
    ) -> Result<Report, GradeError> {
        if words.is_empty()
            || words.len() > TOP_WORDS
            || self.dictations.last().map(|s| s.id.as_str()) != Some(latest)
        {
            return Err(GradeError::Stale);
        }
        let report = self.dictation_report();
        let mut keys = HashSet::new();
        for word in words {
            if !keys.insert(key(&word.word))
                || !report
                    .weak
                    .iter()
                    .any(|w| w.candidate.as_ref() == Some(word))
            {
                return Err(GradeError::Stale);
            }
        }
        // All candidates are active and not queued. Publish the whole selection or none.
        for k in &keys {
            self.entries.get_mut(k).unwrap().dictation_drill = true;
        }
        if self.persist_edits().is_err() {
            for k in &keys {
                self.entries.get_mut(k).unwrap().dictation_drill = false;
            }
            return Err(GradeError::Save);
        }
        Ok(self.dictation_report())
    }

    fn validate_dictation(&self, input: &Completion) -> Result<(), GradeError> {
        let Completion { id, answers, .. } = input;
        if id.is_empty()
            || id.len() > 64
            || !id.bytes().all(|b| b.is_ascii_digit() || b == b'-')
            || answers.is_empty()
            || answers.len() > ROUND_LIMIT
            || self.dictations.iter().any(|s| &s.id == id)
        {
            return Err(GradeError::Stale);
        }
        let mut seen = HashSet::new();
        for answer in answers {
            let k = key(&answer.word);
            let e = self.entries.get(&k).ok_or(GradeError::Stale)?;
            if e.word != answer.word || !seen.insert(k) {
                return Err(GradeError::Stale);
            }
            if answer.position.is_some_and(|p| {
                answer.outcome != Outcome::Again
                    || p == 0
                    || p as usize > answer.word.to_lowercase().chars().count() + 1
            }) {
                return Err(GradeError::Stale);
            }
        }
        Ok(())
    }

    // Validate the latest grade receipt even when one or more skips followed it.
    // This prevents a late completion from undoing or duplicating a newer result.
    fn stage_dictation(
        &mut self,
        input: Completion,
        last: Option<(&str, ReviewGrade)>,
    ) -> Result<Vec<Session>, GradeError> {
        self.validate_dictation(&input)?;
        let mut prior_key = None;
        for (i, answer) in input.answers.iter().enumerate() {
            if i + 1 == input.answers.len() {
                if answer.outcome.grade().map(|g| (answer.word.as_str(), g)) != last {
                    return Err(GradeError::Stale);
                }
            } else if let Some(grade) = answer.outcome.grade() {
                let k = key(&answer.word);
                if self.entries[&k].last_grade != grade.as_str() {
                    return Err(GradeError::Stale);
                }
                prior_key = Some(k);
            }
        }
        match (prior_key, input.prior.as_ref(), self.last_grade.as_ref()) {
            (Some(k), Some(id), Some(undo))
                if undo.key == k
                    && undo.dictations_before.is_none()
                    && *id == self.grade_revision.to_string() => {}
            // Undo consumes the only receipt. Earlier answers still belong to
            // the reopened round and were checked against their saved grades.
            (Some(_), None, None) | (None, None, _) => {}
            _ => return Err(GradeError::Stale),
        }
        Ok(self.append_dictation(input, now()))
    }

    fn append_dictation(&mut self, input: Completion, ts: u64) -> Vec<Session> {
        let previous = self.dictations.clone();
        self.dictations.push(Session {
            id: input.id,
            ts,
            answers: input.answers,
            duration_ms: input.duration_ms,
        });
        let excess = self.dictations.len().saturating_sub(HISTORY_LIMIT);
        self.dictations.drain(..excess);
        previous
    }

    /// The last grade and the session use one atomic write and one undo receipt.
    pub fn grade_dictation(
        &mut self,
        word: &str,
        grade: ReviewGrade,
        wrong_book: bool,
        input: Completion,
    ) -> Result<EchoStats, GradeError> {
        let previous = self.stage_dictation(input, Some((word, grade)))?;
        let result = if wrong_book {
            self.grade_focused(ReviewFocus::Wrong, word, grade)
        } else {
            self.grade_due(word, grade)
        };
        if result.is_err() {
            self.dictations = previous;
        } else if let Some(undo) = self.last_grade.as_mut() {
            undo.dictations_before = Some(previous);
        }
        result
    }

    /// A final skip saves only history, without rating the skipped word.
    pub fn finish_skipped_dictation(&mut self, input: Completion) -> Result<(), GradeError> {
        let rated = input.prior.is_some();
        let previous = self.stage_dictation(input, None)?;
        if self.save_review(None).is_err() {
            self.dictations = previous;
            return Err(GradeError::Save);
        }
        if rated {
            if let Some(undo) = self.last_grade.as_mut() {
                undo.dictations_before = Some(previous);
            }
        } else {
            // An all-skip round has no receipt of its own.
            self.last_grade = None;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::Outcome::*;
    use super::*;
    use crate::lexicon::Entry;
    use std::path::PathBuf;

    fn legacy(name: &str) -> (Lexicon, PathBuf) {
        let path =
            std::env::temp_dir().join(format!("dictation-{}-{name}.json", std::process::id()));
        std::fs::write(
            &path,
            r#"{"schema_version":1,"entries":[{"word":"Lake"},{"word":"pond"},{"word":"bay"}]}"#,
        )
        .unwrap();
        (Lexicon::load_at(path.clone()), path)
    }

    fn input(id: &str, outcomes: &[(&str, Outcome)], prior: Option<String>) -> Completion {
        let answers = outcomes
            .iter()
            .map(|&(word, outcome)| Answer {
                word: word.into(),
                outcome,
                position: (outcome == Again).then_some(2),
            })
            .collect();
        Completion {
            id: id.into(),
            answers,
            prior,
            duration_ms: Some(12_345),
        }
    }

    #[test]
    fn legacy_books_link_dictation_streaks_and_read_only_risk_across_restarts() {
        use super::super::DAY;
        use serde_json::json;

        let entries = json!([
            {"word":"Lake", "stage":3, "due":0, "reviews":4, "lapses":1, "last_grade":"again"},
            {"word":"pond", "stage":2, "due":0, "reviews":4, "lapses":3},
            {"word":"bay", "stage":8, "due":0},
            {"word":"shore", "stage":6, "due":0, "archived":true}
        ]);
        let mut map = serde_json::Map::new();
        for row in entries.as_array().unwrap() {
            let mut value = row.clone();
            let word = value.as_object_mut().unwrap().remove("word").unwrap();
            map.insert(word.as_str().unwrap().into(), value);
        }
        let formats = [
            entries.clone(),
            serde_json::Value::Object(map),
            json!({"entries": entries}),
            json!({"schema_version": 1, "entries": entries}),
        ];
        for (i, data) in formats.into_iter().enumerate() {
            let path = std::env::temp_dir()
                .join(format!("training-legacy-{}-{i}.json", std::process::id()));
            std::fs::write(&path, serde_json::to_vec(&data).unwrap()).unwrap();
            let mut book = Lexicon::load_at(path.clone());
            let initial = json!(book.vocabulary_stats());
            assert_eq!(initial["retention"]["bands"], json!([0, 1, 1, 0, 1]));
            assert_eq!(initial["retention"]["days"][0]["due"], 2);
            assert_eq!(initial["retention"]["days"][0]["risk"], 1);
            assert_eq!(initial["dictation"]["scores"], json!([]));
            assert!(book.focused_book(ReviewFocus::Repeat).is_empty());

            for n in 1..=2 {
                let round = input(&n.to_string(), &[("Lake", Again)], None);
                book.grade_dictation("Lake", ReviewGrade::Again, n == 2, round)
                    .unwrap();
                book = Lexicon::load_at(path.clone());
                assert_eq!(book.focused_book(ReviewFocus::Repeat).len(), n - 1);
            }
            // At exactly 3/6 lifetime lapses only the consecutive rule flags Lake.
            let due = book.entries["lake"].due;
            let saved = std::fs::read(&path).unwrap();
            let report = json!(book.vocabulary_stats_at(due - DAY));
            assert_eq!(report["retention"]["bands"], json!([0, 2, 0, 0, 1]));
            assert_eq!(report["retention"]["days"][1]["risk"], 1);
            assert_eq!(report["dictation"]["weak"][0]["counts"]["wrong"], 2);
            assert_eq!(report["dictation"]["weak"][0]["queued"], true);
            assert_eq!(
                report["dictation"]["positions"],
                json!([{"position":2,"count":2}])
            );
            assert_eq!(report["dictation"]["scores"][0]["duration_ms"], 12_345);
            assert_eq!(std::fs::read(&path).unwrap(), saved);

            let mut round = book.focused_round(ReviewFocus::Repeat);
            let check = round.cards.pop().unwrap().repeat.unwrap();
            let rating = book.grade_repeat("Lake", ReviewGrade::Hard, check).unwrap();
            let after = json!(book.vocabulary_stats_at(due - DAY));
            assert_eq!(after["retention"]["days"][1]["risk"], 0);
            assert_eq!(after["retention"]["days"][1]["due"], 1);
            assert_eq!(after["dictation"]["weak"][0]["queued"], false);
            assert_eq!(after["dictation"]["scores"], report["dictation"]["scores"]);
            assert!(book.focused_book(ReviewFocus::Repeat).is_empty());
            book.undo_grade("Lake", &rating.undo_id.unwrap()).unwrap();
            let reopened = Lexicon::load_at(path.clone());
            assert_eq!(reopened.focused_book(ReviewFocus::Repeat)[0].miss_streak, 2);
            assert_eq!(
                json!(reopened.vocabulary_stats_at(due - DAY))["retention"],
                report["retention"]
            );
            std::fs::remove_file(path).unwrap();
        }
    }

    #[test]
    fn legacy_book_completed_scores_weak_words_and_undo_survive_restart() {
        let (mut book, path) = legacy("grades");
        assert!(book.vocabulary_stats().dictation.scores.is_empty());
        let prior = book.grade_due("Lake", ReviewGrade::Again).unwrap().undo_id;
        assert!(book.dictation_report().scores.is_empty());
        let round = input(
            "1",
            &[("Lake", Again), ("pond", Skip), ("bay", Good)],
            prior,
        );
        let stats = book
            .grade_dictation("bay", ReviewGrade::Good, false, round)
            .unwrap();
        assert_eq!(stats.today_reviewed, 2);
        let saved = Lexicon::load_at(path.clone()).vocabulary_stats().dictation;
        let counts = &saved.scores[0].counts;
        assert_eq!(saved.scores[0].duration_ms, Some(12_345));
        assert_eq!(saved.scores[0].words, 3);
        assert!(saved.scores[0].ts > 0);
        assert!(saved.trend.is_none());
        assert_eq!(saved.positions[0].position, 2);
        assert_eq!((counts.correct, counts.wrong, counts.skipped), (1, 1, 1));
        assert_eq!(
            saved
                .weak
                .iter()
                .map(|w| w.word.as_str())
                .collect::<Vec<_>>(),
            ["Lake", "pond"]
        );
        let again = || input("2", &[("Lake", Again)], None);
        let reply = book
            .grade_dictation("Lake", ReviewGrade::Again, true, again())
            .unwrap();
        assert_eq!(book.entries["lake"].miss_streak, 2);
        assert_eq!(book.dictation_report().weak[0].counts.wrong, 2);
        let trend = book.dictation_report().trend.unwrap();
        assert_eq!((trend.rounds, trend.recent, trend.previous), (1, 0, 33));
        assert_eq!(book.dictation_report().positions[0].count, 2);
        assert_eq!(
            book.grade_dictation("Lake", ReviewGrade::Again, true, again())
                .unwrap_err(),
            GradeError::Stale
        );
        let undo = reply.undo_id.unwrap();
        book.path = path.join("bad.json");
        assert_eq!(
            book.undo_grade("Lake", &undo).unwrap_err(),
            GradeError::Save
        );
        assert_eq!(book.dictation_report().scores.len(), 2);
        book.path = path.clone();
        book.undo_grade("Lake", &undo).unwrap();
        assert_eq!(book.entries["lake"].miss_streak, 1);
        let loaded = Lexicon::load_at(path.clone());
        assert_eq!(loaded.dictation_report().scores.len(), 1);
        assert_eq!(loaded.dictation_report().weak[0].counts.wrong, 1);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn queue_top_words_validates_entire_selection_and_rolls_back_before_retry() {
        let (mut book, path) = legacy("queue");
        let prior = book.grade_due("Lake", ReviewGrade::Again).unwrap().undo_id;
        let inputs = input(
            "10",
            &[("Lake", Again), ("bay", Skip), ("pond", Skip)],
            prior,
        );
        book.finish_skipped_dictation(inputs).unwrap();
        let report = book.dictation_report();
        let selected: Vec<_> = report
            .weak
            .into_iter()
            .map(|w| w.candidate.unwrap())
            .collect();
        let original = book.entries.clone();
        assert_eq!(
            book.queue_dictation_words("0", &selected).unwrap_err(),
            GradeError::Stale
        );
        let duplicates = [selected[0].clone(), selected[0].clone()];
        assert_eq!(
            book.queue_dictation_words("10", &duplicates).unwrap_err(),
            GradeError::Stale
        );
        book.entries.get_mut("pond").unwrap().archived = true;
        assert_eq!(
            book.queue_dictation_words("10", &selected).unwrap_err(),
            GradeError::Stale
        );
        book.entries.get_mut("pond").unwrap().archived = false;
        assert_eq!(book.entries, original);
        book.path = path.join("bad.json");
        assert_eq!(
            book.queue_dictation_words("10", &selected).unwrap_err(),
            GradeError::Save
        );
        assert_eq!(book.entries, original);
        assert!(Lexicon::load_at(path.clone())
            .focused_book(ReviewFocus::Repeat)
            .is_empty());
        book.path = path.clone();
        let queued = book.queue_dictation_words("10", &selected).unwrap();
        assert!(queued
            .weak
            .iter()
            .all(|w| w.queued && w.candidate.is_none()));
        assert_eq!(
            book.queue_dictation_words("10", &selected).unwrap_err(),
            GradeError::Stale
        );
        let mut book = Lexicon::load_at(path.clone());
        let list = book.focused_book(ReviewFocus::Repeat);
        assert_eq!(list.len(), 3);
        assert_eq!((list[0].word.as_str(), list[0].miss_streak), ("Lake", 1));
        assert_eq!(list[1].miss_streak, 0);
        for (k, mut e) in original {
            e.dictation_drill = true;
            assert_eq!(book.entries[&k], e);
        }
        let card = book.focused_round(ReviewFocus::Repeat).cards.remove(0);
        let check = card.repeat.unwrap();
        let before = book.entries["lake"].clone();
        let graded = book.grade_repeat("Lake", ReviewGrade::Good, check).unwrap();
        assert_eq!(book.entries["lake"].due, before.due);
        assert_eq!(book.focused_book(ReviewFocus::Repeat).len(), 2);
        book.undo_grade("Lake", &graded.undo_id.unwrap()).unwrap();
        assert_eq!(Lexicon::load_at(path.clone()).entries["lake"], before);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn regrade_after_undo_keeps_earlier_answers_without_reusing_the_consumed_receipt() {
        let (mut book, path) = legacy("regrade");
        let prior = book.grade_due("Lake", ReviewGrade::Again).unwrap().undo_id;
        let round = input("30", &[("Lake", Again), ("bay", Again)], prior);
        let stats = book
            .grade_dictation("bay", ReviewGrade::Again, false, round)
            .unwrap();
        book.undo_grade("bay", &stats.undo_id.unwrap()).unwrap();
        let correction = input("30", &[("Lake", Again), ("bay", Good)], None);
        book.grade_dictation("bay", ReviewGrade::Good, false, correction)
            .unwrap();
        let report = Lexicon::load_at(path.clone()).dictation_report();
        assert_eq!(report.scores.len(), 1);
        assert_eq!(report.scores[0].counts.correct, 1);
        assert_eq!(report.weak.len(), 1);
        assert_eq!(report.positions[0].count, 1);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn legacy_sessions_without_position_or_duration_and_malformed_positions() {
        let (mut book, path) = legacy("older");
        let old: Session = serde_json::from_str(
            r#"{"id":"8","ts":120,"answers":[{"word":"gone","outcome":"again"}]}"#,
        )
        .unwrap();
        book.dictations.push(old);
        let report = book.dictation_report();
        assert!(report.scores[0].duration_ms.is_none());
        assert!(report.positions.is_empty());
        assert!(report.weak[0].candidate.is_none());
        let mut invalid = input("9", &[("bay", Again)], None);
        invalid.answers[0].position = Some(5);
        assert_eq!(
            book.grade_dictation("bay", ReviewGrade::Again, false, invalid)
                .unwrap_err(),
            GradeError::Stale
        );
        assert_eq!(book.dictations.len(), 1);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn top_lists_are_bounded_and_trend_is_weighted_by_word_count() {
        let mut book = Lexicon::default();
        for i in 0..12 {
            let name = format!("word-{i:02}");
            let mut round = input(&i.to_string(), &[(&name, Again)], None);
            round.answers[0].position = Some(i % 6 + 1);
            if i == 11 {
                round.answers.push(Answer {
                    word: "word-01".into(),
                    outcome: Again,
                    position: Some(1),
                });
                for j in 0..3 {
                    round.answers.push(Answer {
                        word: format!("known-{j}"),
                        outcome: Good,
                        position: None,
                    });
                }
            }
            book.dictations.push(Session {
                id: round.id,
                ts: 120,
                answers: round.answers,
                duration_ms: None,
            });
        }
        let report = book.dictation_report();
        assert_eq!(report.weak.len(), 10);
        assert_eq!(report.weak[0].word, "word-01");
        assert_eq!(report.positions.len(), 5);
        assert_eq!(
            (report.positions[0].position, report.positions[0].count),
            (1, 3)
        );
        let trend = report.trend.unwrap();
        assert_eq!((trend.rounds, trend.recent, trend.previous), (5, 33, 0));
    }

    #[test]
    fn final_skip_rejects_stale_receipt_retries_and_undo_removes_whole_round() {
        let (mut book, path) = legacy("skip");
        let before = book.entries.clone();
        let prior = book
            .grade_due("pond", ReviewGrade::Good)
            .unwrap()
            .undo_id
            .unwrap();
        let round = |id| input("10", &[("pond", Good), ("bay", Skip)], Some(id));
        assert_eq!(
            book.finish_skipped_dictation(round("0".into()))
                .unwrap_err(),
            GradeError::Stale
        );
        book.path = path.join("bad.json");
        assert_eq!(
            book.finish_skipped_dictation(round(prior.clone()))
                .unwrap_err(),
            GradeError::Save
        );
        assert!(book.dictation_report().scores.is_empty());
        book.path = path.clone();
        book.finish_skipped_dictation(round(prior.clone())).unwrap();
        assert_eq!(book.entries["bay"], before["bay"]);
        assert_eq!(book.echo_stats().today_reviewed, 1);
        assert_eq!(
            Lexicon::load_at(path.clone()).dictation_report().weak[0].word,
            "bay"
        );
        book.undo_grade("pond", &prior).unwrap();
        let reopened = Lexicon::load_at(path.clone());
        assert!(reopened.dictation_report().scores.is_empty());
        assert_eq!(reopened.entries, before);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn failed_grade_duplicate_words_and_invalid_results_publish_nothing() {
        let (mut book, path) = legacy("failure");
        let before = book.entries.clone();
        for answers in [
            vec![],
            vec![("pond", Again)],
            vec![("pond", Skip), ("pond", Good)],
        ] {
            let result =
                book.grade_dictation("pond", ReviewGrade::Good, false, input("9", &answers, None));
            assert_eq!(result.unwrap_err(), GradeError::Stale);
        }
        let grade = |book: &mut Lexicon| {
            book.grade_dictation(
                "pond",
                ReviewGrade::Good,
                false,
                input("9", &[("pond", Good)], None),
            )
        };
        book.path = path.join("bad.json");
        assert_eq!(grade(&mut book).unwrap_err(), GradeError::Save);
        assert!(book.dictation_report().scores.is_empty());
        assert_eq!(book.entries, before);
        assert_eq!(book.echo_stats().today_reviewed, 0);
        book.path = path.clone();
        grade(&mut book).unwrap();
        assert!(book.dictation_report().weak.is_empty());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn weekly_report_preserves_unknown_markers_and_only_exposes_round_evidence() {
        let (mut book, path) = legacy("weekly");
        let old = serde_json::from_str(r#"{"ts":123,"correct":true}"#).unwrap();
        book.review_events = Some(vec![old]);
        book.set_goal(21).unwrap();
        let before = std::fs::read(&path).unwrap();
        assert!(book.weekly_stats().dictation_rounds.is_empty());
        assert_eq!(std::fs::read(&path).unwrap(), before);
        let first = book.grade_due("pond", ReviewGrade::Again).unwrap();
        book.finish_skipped_dictation(input(
            "21",
            &[("pond", Again), ("bay", Skip)],
            first.undo_id.clone(),
        ))
        .unwrap();
        let snapshot = Lexicon::load_at(path.clone()).weekly_stats();
        assert_eq!(snapshot.daily_goal, 21);
        let events = snapshot.review_events.unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!((events[0].new_word, events[1].new_word), (None, Some(true)));
        let rounds = serde_json::to_value(snapshot.dictation_rounds).unwrap();
        assert_eq!(rounds[0].as_object().unwrap().len(), 2);
        assert_eq!(
            rounds[0]["answers"],
            serde_json::json!([
                {"word":"pond","outcome":"again"}, {"word":"bay","outcome":"skip"}
            ])
        );
        book.undo_grade("pond", &first.undo_id.unwrap()).unwrap();
        let after = Lexicon::load_at(path.clone()).weekly_stats();
        assert!(after.dictation_rounds.is_empty());
        assert_eq!(after.review_events.unwrap().len(), 1);
        book.review_grade("pond", ReviewGrade::Good).unwrap();
        book.review_grade("pond", ReviewGrade::Hard).unwrap();
        book.entries.get_mut("bay").unwrap().echoes = 1;
        book.review_grade("bay", ReviewGrade::Good).unwrap();
        let loaded = Lexicon::load_at(path.clone());
        let saved = loaded.weekly_stats().review_events.unwrap();
        assert_eq!(
            saved.iter().map(|e| e.new_word).collect::<Vec<_>>(),
            [None, Some(true), Some(false), Some(false)]
        );
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn all_skipped_rounds_are_bounded_and_eviction_is_reversible() {
        let mut book = Lexicon::default();
        book.entries.insert(
            "lake".into(),
            Entry {
                word: "lake".into(),
                ..Entry::default()
            },
        );
        for i in 0..=HISTORY_LIMIT {
            book.finish_skipped_dictation(input(&i.to_string(), &[("lake", Skip)], None))
                .unwrap();
        }
        assert_eq!(book.echo_stats().today_reviewed, 0);
        assert_eq!(book.weekly_stats().dictation_rounds.len(), HISTORY_LIMIT);
        assert_eq!(
            book.dictation_report().weak[0].counts.skipped,
            HISTORY_LIMIT
        );
        let graded = book
            .grade_dictation(
                "lake",
                ReviewGrade::Good,
                false,
                input("99", &[("lake", Good)], None),
            )
            .unwrap();
        assert_eq!(book.dictations[0].id, "2");
        assert_eq!(book.dictation_report().scores[0].counts.correct, 1);
        book.undo_grade("lake", &graded.undo_id.unwrap()).unwrap();
        assert_eq!(book.dictations[0].id, "1");
        assert_eq!(book.dictations.len(), HISTORY_LIMIT);
    }
}
