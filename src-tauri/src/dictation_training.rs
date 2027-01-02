//! Train unresolved spelling mistakes from the whole retained history.
//! Answers remain a draft in the webview until the final card is submitted.
use super::{Completion, Outcome, WeakWord};
use crate::lexicon::{
    key, normalize_tags, now, retention::high_risk, DailyUndo, EchoStats, Entry, GradeError,
    Lexicon, RatingState, ReviewGrade, ReviewRound, DAY,
};
use serde::{Deserialize, Serialize};
use std::cmp::Reverse;
use std::collections::HashMap;

#[derive(Debug, Default, Serialize)]
pub struct Summary {
    total: usize,
    high_risk: usize,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
struct Item {
    word: String,
    // String timestamps preserve the full width of legacy schedules in JS.
    added: String,
    due: String,
    reviews: u32,
    wrong: usize,
    skipped: usize,
    high_risk: bool,
}

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Check {
    latest: Option<String>,
    items: Vec<Item>,
}

#[derive(Debug, Serialize)]
pub struct Round {
    pub round: ReviewRound,
    pub check: Check,
}

#[derive(Debug, Serialize)]
pub struct Receipt {
    pub stats: EchoStats,
    rescheduled: usize,
    preserved: usize,
    remaining: usize,
}

impl Lexicon {
    fn training_entries<'a>(
        &'a self,
        words: &'a HashMap<String, WeakWord>,
    ) -> impl Iterator<Item = (&'a Entry, &'a WeakWord)> {
        words.iter().filter_map(|(k, w)| {
            let entry = self.entries.get(k)?;
            if w.latest_training? == Outcome::Good || entry.archived || entry.mastered() {
                return None;
            }
            Some((entry, w))
        })
    }

    pub(super) fn training_summary(&self, words: &HashMap<String, WeakWord>) -> Summary {
        let mut summary = Summary::default();
        for (entry, _) in self.training_entries(words) {
            summary.total += 1;
            summary.high_risk += usize::from(high_risk(entry));
        }
        summary
    }

    pub fn dictation_training_round(&self) -> Round {
        self.training_round_at(now())
    }

    fn training_round_at(&self, t: u64) -> Round {
        let words = self.dictation_evidence().words;
        let mut ranked: Vec<_> = self.training_entries(&words).collect();
        ranked.sort_unstable_by_key(|&(e, w)| {
            (
                Reverse(high_risk(e)),
                Reverse(w.training_counts.wrong),
                Reverse(w.training_counts.skipped),
                e.due,
                &e.word,
            )
        });
        // Reserve tag quotas in risk order before taking the playable batch.
        let round = self.round_from(ranked.into_iter().map(|(e, _)| e), t);
        let items = round
            .cards
            .iter()
            .map(|card| {
                let k = key(&card.word);
                let e = &self.entries[&k];
                let counts = &words[&k].training_counts;
                Item {
                    word: card.word.clone(),
                    added: e.added.to_string(),
                    due: e.due.to_string(),
                    reviews: e.reviews,
                    wrong: counts.wrong,
                    skipped: counts.skipped,
                    high_risk: high_risk(e),
                }
            })
            .collect();
        let latest = self.dictations.last().map(|s| s.id.clone());
        Round {
            round,
            check: Check { latest, items },
        }
    }

    pub fn finish_dictation_training(
        &mut self,
        check: Check,
        input: Completion,
    ) -> Result<Receipt, GradeError> {
        self.validate_dictation(&input)?;
        let t = now();
        // Recompute under the lexicon lock. A changed history, membership,
        // schedule, order or allowance must never produce a partial commit.
        if input.prior.is_some()
            || !input
                .answers
                .iter()
                .map(|a| &a.word)
                .eq(check.items.iter().map(|c| &c.word))
            || check != self.training_round_at(t).check
        {
            return Err(GradeError::Stale);
        }
        let counts = DailyUndo::History(
            self.daily_counts.clone(),
            self.best_streak,
            self.streak_prefix,
        );
        let plan = self.study_plans.day.clone();
        let events = self.review_events.as_ref().map(Vec::len);
        let mut before = Vec::new();
        let mut rescheduled = 0;
        for answer in &input.answers {
            let Some(grade) = answer.outcome.grade() else {
                continue;
            };
            let k = key(&answer.word);
            let e = self.entries.get_mut(&k).expect("validated training word");
            before.push((k, RatingState::capture(e)));
            self.study_plans
                .record(normalize_tags(&e.tags), e.is_new(), t);
            // Early practice cannot postpone an existing review. A miss
            // brings a distant review forward to the usual one-day interval.
            let keep = e.due > t && (grade == ReviewGrade::Good || e.due <= t.saturating_add(DAY));
            rescheduled += usize::from(!keep);
            let event = Self::rate_entry(e, grade, t, keep);
            self.review_events.get_or_insert_with(Vec::new).push(event);
            self.record_review_at(t);
        }
        let previous = self.append_dictation(input, t);
        if self.persist_edits().is_err() {
            for (k, state) in before {
                state.restore(self.entries.get_mut(&k).unwrap());
            }
            self.dictations = previous;
            self.study_plans.day = plan;
            self.undo_review_day(counts);
            if let Some(len) = events {
                self.review_events.as_mut().unwrap().truncate(len);
            } else {
                self.review_events = None;
            }
            return Err(GradeError::Save);
        }
        // A whole round cannot be undone using a previous single-card receipt.
        self.last_grade = None;
        self.grade_revision += 1;
        Ok(Receipt {
            stats: self.saved_stats_at(now()),
            rescheduled,
            preserved: before.len() - rescheduled,
            remaining: self
                .training_summary(&self.dictation_evidence().words)
                .total,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::TagLimits;
    use serde_json::json;

    fn add(book: &mut Lexicon, word: &str, due: u64) {
        book.entries.insert(
            key(word),
            Entry {
                word: word.into(),
                due,
                ..Entry::default()
            },
        );
    }

    fn history(book: &mut Lexicon, words: &[(&str, &str)]) {
        let answers: Vec<_> = words
            .iter()
            .map(|&(word, outcome)| json!({ "word": word, "outcome": outcome }))
            .collect();
        // Older sessions have no duration or error position.
        book.dictations.push(
            serde_json::from_value(json!({
                "id": book.dictations.len().to_string(), "ts": 100, "answers": answers
            }))
            .unwrap(),
        );
    }

    fn submit(book: &mut Lexicon, values: &[(&str, &str)]) -> Result<Receipt, GradeError> {
        let round = book.dictation_training_round();
        let answers: Vec<_> = values
            .iter()
            .map(|&(word, outcome)| json!({ "word": word, "outcome": outcome }))
            .collect();
        let input =
            serde_json::from_value(json!({"id": "90-1", "answers": answers, "duration_ms": 1200}))
                .unwrap();
        book.finish_dictation_training(round.check, input)
    }

    fn names(book: &Lexicon) -> Vec<String> {
        book.dictation_training_round()
            .round
            .cards
            .into_iter()
            .map(|card| card.word)
            .collect()
    }

    #[test]
    fn training_uses_last_outcome_and_active_entries_across_the_full_window() {
        let mut book = Lexicon::default();
        assert!(names(&book).is_empty());
        for w in [
            "Lake", "river", "bay", "pond", "gone", "found", "sea", "ice",
        ] {
            add(&mut book, w, 1);
        }
        book.entries.get_mut("sea").unwrap().archived = true;
        book.entries.get_mut("ice").unwrap().stage = 8;
        book.entries.get_mut("found").unwrap().added = 101;
        book.entries.get_mut("pond").unwrap().reviews = 4;
        book.entries.get_mut("pond").unwrap().lapses = 3;
        history(&mut book, &[("gone", "again")]);
        for _ in 0..48 {
            history(&mut book, &[("lake", "again")]);
        }
        history(
            &mut book,
            &[("LAKE", "again"), ("river", "again"), ("bay", "skip")],
        );
        history(
            &mut book,
            &[
                ("bay", "good"),
                ("pond", "skip"),
                ("sea", "again"),
                ("ice", "again"),
                ("found", "again"),
                ("missing", "again"),
            ],
        );
        assert_eq!(names(&book), ["pond", "Lake", "river"]);
        let round = book.dictation_training_round();
        assert_eq!(round.check.items[1].wrong, 49);
        assert_eq!(round.check.items[0].skipped, 1);
        let report = book.dictation_report();
        assert_eq!((report.training.total, report.training.high_risk), (3, 1));
        assert!(report.weak.iter().any(|w| w.word == "bay"));
        assert!(book.entries.values().all(|e| !e.dictation_drill));
    }

    #[test]
    fn training_readded_word_does_not_inherit_old_mistakes_or_priority() {
        let mut book = Lexicon::default();
        add(&mut book, "lake", 1);
        add(&mut book, "pond", 1);
        history(&mut book, &[("Lake", "again"), ("pond", "again")]);
        history(&mut book, &[("lake", "again")]);
        history(&mut book, &[("lake", "skip")]);
        book.remove("lake").unwrap();
        book.add("lake", "water", None, "").unwrap();
        book.test_reschedule("lake", 200, 1);
        assert_eq!(names(&book), ["pond"]);

        // A new attempt in the same second as re-adding the word counts.
        history(&mut book, &[("lake", "skip")]);
        book.dictations.last_mut().unwrap().ts = 200;
        assert_eq!(names(&book), ["pond", "lake"]);
        let batch = book.dictation_training_round();
        let current = &batch.check.items[1];
        assert_eq!((current.wrong, current.skipped), (0, 1));

        // The history table still covers all attempts in its 50-round window.
        let report = book.dictation_report();
        assert_eq!(report.training.total, 2);
        assert_eq!(report.weak[0].word, "lake");
        let all = &report.weak[0].counts;
        assert_eq!((all.wrong, all.skipped), (2, 2));
        assert_eq!(report.scores.len(), 4);
    }

    #[test]
    fn training_ranks_before_top_ten_and_round_caps_and_reserves_shared_tag_limits() {
        let mut book = Lexicon::default();
        for n in 0..36 {
            let word = format!("word{n:02}");
            add(&mut book, &word, 0);
            history(&mut book, &[(&word, "again")]);
        }
        book.entries.get_mut("word35").unwrap().miss_streak = 2;
        assert_eq!(book.dictation_report().weak.len(), 10);
        assert_eq!(names(&book).len(), 30);
        assert_eq!(names(&book)[0], "word35");
        for e in book.entries.values_mut() {
            e.tags = vec!["a".into(), "b".into()];
        }
        book.set_tag_plan(
            "b".into(),
            Some(TagLimits {
                new_limit: 1,
                review_limit: 0,
            }),
        )
        .unwrap();
        assert_eq!(names(&book), ["word35"]);
        assert_eq!(book.tag_plans()[0].usage.new_done, 0);
        submit(&mut book, &[("word35", "good")]).unwrap();
        assert_eq!(book.tag_plans()[0].usage.new_done, 1);
        assert!(names(&book).is_empty());
        assert_eq!(
            book.dictation_training_round()
                .round
                .plan
                .unwrap()
                .blocked_new
                .as_deref(),
            Some("b")
        );
    }

    #[test]
    fn training_commits_history_schedule_and_counts_once_across_restart() {
        let path = std::env::temp_dir().join(format!("training-save-{}.json", std::process::id()));
        std::fs::write(
            &path,
            r#"[{"word":"due"},{"word":"near"},{"word":"far"},{"word":"known"},{"word":"skip"}]"#,
        )
        .unwrap();
        let mut book = Lexicon::load_at(path.clone());
        assert!(names(&book).is_empty());
        let t = now();
        for (w, due) in [
            ("near", t + 3600),
            ("far", t + 2 * DAY),
            ("known", t + 3 * DAY),
            ("skip", t + 4 * DAY),
        ] {
            book.entries.get_mut(w).unwrap().due = due;
        }
        history(
            &mut book,
            &[
                ("near", "skip"),
                ("far", "skip"),
                ("known", "skip"),
                ("due", "skip"),
                ("skip", "skip"),
            ],
        );
        let skip = book.entries["skip"].clone();
        let values = [
            ("due", "good"),
            ("near", "again"),
            ("far", "again"),
            ("known", "good"),
            ("skip", "skip"),
        ];
        let result = submit(&mut book, &values).unwrap();
        assert_eq!(
            (result.rescheduled, result.preserved, result.remaining),
            (2, 2, 3)
        );
        assert_eq!(result.stats.today_reviewed, 4);
        assert!(result.stats.undo_id.is_none());
        assert_eq!(submit(&mut book, &values).unwrap_err(), GradeError::Stale);
        let loaded = Lexicon::load_at(path.clone());
        let saved_at = loaded.dictations.last().unwrap().ts;
        assert_eq!(loaded.entries["due"].due, saved_at + DAY);
        assert_eq!(loaded.entries["near"].due, t + 3600);
        assert_eq!(loaded.entries["far"].due, saved_at + DAY);
        assert_eq!(loaded.entries["known"].due, t + 3 * DAY);
        assert_eq!(loaded.entries["skip"], skip);
        assert_eq!(loaded.entries["far"].miss_streak, 1);
        assert_eq!(loaded.review_events.as_ref().unwrap().len(), 4);
        assert_eq!(loaded.dictations.len(), 2);
        assert_eq!(names(&loaded), ["near", "far", "skip"]);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn training_refuses_changed_due_order_incomplete_results_and_intervening_history() {
        let mut book = Lexicon::default();
        for w in ["a", "b"] {
            add(&mut book, w, 1);
        }
        history(&mut book, &[("a", "skip"), ("b", "skip")]);
        assert_eq!(
            submit(&mut book, &[("b", "good"), ("a", "skip")]).unwrap_err(),
            GradeError::Stale
        );
        assert_eq!(
            submit(&mut book, &[("a", "good")]).unwrap_err(),
            GradeError::Stale
        );
        let input = || {
            serde_json::from_value(json!({"id":"4","answers":[
                {"word":"a","outcome":"good"},{"word":"b","outcome":"skip"}
            ]}))
            .unwrap()
        };
        let first = book.dictation_training_round();
        book.entries.get_mut("b").unwrap().due += 1;
        assert_eq!(
            book.finish_dictation_training(first.check, input())
                .unwrap_err(),
            GradeError::Stale
        );
        let second = book.dictation_training_round();
        history(&mut book, &[("other", "good")]);
        assert_eq!(
            book.finish_dictation_training(second.check, input())
                .unwrap_err(),
            GradeError::Stale
        );
        assert_eq!(book.echo_stats().today_reviewed, 0);
        assert_eq!(book.dictations.len(), 2);
        let skipped = submit(&mut book, &[("a", "skip"), ("b", "skip")]).unwrap();
        assert_eq!(
            (
                skipped.stats.today_reviewed,
                skipped.remaining,
                skipped.rescheduled
            ),
            (0, 2, 0)
        );
        assert_eq!(book.dictations.len(), 3);
    }

    #[test]
    fn training_write_failure_restores_entries_quota_history_and_previous_undo() {
        let mut book = Lexicon::default();
        for w in ["lake", "bay", "sea"] {
            add(&mut book, w, 0);
        }
        let id = book
            .grade_due("sea", ReviewGrade::Good)
            .unwrap()
            .undo_id
            .unwrap();
        book.entries.get_mut("bay").unwrap().tags = vec!["water".into()];
        history(&mut book, &[("lake", "again"), ("bay", "again")]);
        let original = book.entries.clone();
        let path = std::env::temp_dir().join(format!("training-parent-{}", std::process::id()));
        std::fs::write(&path, b"fixture").unwrap();
        book.persist = true;
        book.path = path.join("invalid.json");
        let values = [("bay", "again"), ("lake", "good")];
        assert_eq!(submit(&mut book, &values).unwrap_err(), GradeError::Save);
        assert_eq!(book.entries, original);
        assert_eq!(book.dictations.len(), 1);
        assert_eq!(book.echo_stats().today_reviewed, 1);
        assert_eq!(book.review_events.as_ref().unwrap().len(), 1);
        assert_eq!(book.study_plans.usage("water", now()).new_done, 0);
        book.persist = false;
        book.undo_grade("sea", &id).unwrap();
        assert_eq!(submit(&mut book, &values).unwrap().stats.today_reviewed, 2);
        std::fs::remove_file(path).unwrap();
    }
}
