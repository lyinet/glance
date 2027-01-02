//! Named filters over the live due queue. Only the rules are persisted.
use super::{
    normalize_tags, now, retention::mastery_band, EchoStats, Entry, GradeError, GradeMode, Lexicon,
    ReviewGrade, ReviewMarker, ReviewRound, RoundPlan, DAY,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Due {
    Now,
    Today,
    Overdue,
    WeekLate,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Filter {
    tag: Option<String>,
    band: Option<usize>,
    due: Due,
}

impl Filter {
    fn validate(&self) -> Result<(), &'static str> {
        if self.band.is_some_and(|n| n >= 4)
            || self.tag.as_ref().is_some_and(|tag| {
                tag != " " && normalize_tags(std::slice::from_ref(tag)).first() != Some(tag)
            })
        {
            return Err("deckInvalidFilter");
        }
        Ok(())
    }

    pub(super) fn matches(&self, entry: &Entry, t: u64) -> bool {
        entry.is_due_at(t)
            && match self.due {
                Due::Now => true,
                Due::Today => entry.due / DAY == t / DAY,
                Due::Overdue => entry.due / DAY < t / DAY,
                Due::WeekLate => t - entry.due >= 7 * DAY,
            }
            && self
                .band
                .is_none_or(|band| mastery_band(entry.stage) == band)
            && entry.matches_queue_tag(self.tag.as_deref())
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Deck {
    name: String,
    pub(super) filter: Filter,
}

#[derive(Debug, Serialize)]
pub struct Counts {
    matched: usize,
    ready_count: usize,
}

#[derive(Debug, Serialize)]
pub struct Session {
    pub round: ReviewRound,
    pub checks: Vec<ReviewMarker>,
    pub ready_count: usize,
}

impl Lexicon {
    pub fn review_decks(&self) -> Vec<Deck> {
        self.review_decks.clone()
    }

    /// Compare the whole previous rule before updating, renaming or deleting.
    pub fn save_review_deck(
        &mut self,
        previous: Option<Deck>,
        deck: Option<Deck>,
    ) -> Result<Vec<Deck>, &'static str> {
        let mut next = self.review_decks();
        let index = if let Some(old) = previous {
            let i = next.iter().position(|d| d == &old).ok_or("deckChanged")?;
            next.remove(i);
            i
        } else {
            if deck.is_none() {
                return Err("deckChanged");
            }
            next.len()
        };
        if let Some(mut deck) = deck {
            deck.name = deck.name.trim().to_owned();
            if deck.name.is_empty()
                || deck.name.chars().count() > 48
                || deck.name.chars().any(char::is_control)
            {
                return Err("deckInvalidName");
            }
            deck.filter.validate()?;
            let name = deck.name.to_lowercase();
            if next.iter().any(|d| d.name.to_lowercase() == name) {
                return Err("deckDuplicate");
            }
            next.insert(index, deck);
        }
        let old = std::mem::replace(&mut self.review_decks, next);
        if self.save_review(None).is_err() {
            self.review_decks = old;
            return Err("deckSaveFailed");
        }
        Ok(self.review_decks())
    }

    // Preview and start simulate the same daily allowances, before cutting to 30 cards.
    fn deck_batch(&self, filter: &Filter, t: u64) -> (Vec<&Entry>, Option<RoundPlan>, Counts) {
        let queue = self.ranked_queue_where(t, |entry| filter.matches(entry, t));
        let matched = queue.ready_count;
        let (batch, plan) = self.select_batch(queue.ranked.into_iter().map(|(_, e, _)| e), t);
        let ready_count = plan.as_ref().map_or(matched, |p| p.eligible);
        (
            batch,
            plan,
            Counts {
                matched,
                ready_count,
            },
        )
    }

    pub fn preview_review_deck(&self, filter: Filter) -> Result<Counts, &'static str> {
        filter.validate()?;
        Ok(self.deck_batch(&filter, now()).2)
    }

    pub fn deck_session(&self, deck: &Deck) -> Result<Session, &'static str> {
        if !self.review_decks.contains(deck) {
            return Err("deckChanged");
        }
        let t = now();
        let (batch, plan, counts) = self.deck_batch(&deck.filter, t);
        let checks = batch.iter().map(|e| ReviewMarker::from_entry(e)).collect();
        Ok(Session {
            round: self.make_round(batch, plan, t),
            checks,
            ready_count: counts.ready_count,
        })
    }

    pub fn grade_deck(
        &mut self,
        word: &str,
        grade: ReviewGrade,
        deck: Deck,
        check: ReviewMarker,
    ) -> Result<EchoStats, GradeError> {
        self.apply_grade(word, grade, GradeMode::Deck(deck, check))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::TagLimits;

    fn deck(name: &str) -> Deck {
        Deck {
            name: name.into(),
            filter: Filter {
                tag: None,
                band: None,
                due: Due::Now,
            },
        }
    }

    fn add(book: &mut Lexicon, word: &str, stage: u8, due: u64, tags: &[&str]) {
        book.entries.insert(
            word.into(),
            Entry {
                word: word.into(),
                added: 1,
                due,
                stage,
                tags: tags.iter().map(|s| s.to_string()).collect(),
                ..Entry::default()
            },
        );
    }

    #[test]
    fn filters_intersect_at_the_due_second_and_utc_boundaries() {
        let mut book = Lexicon::default();
        let t = 30 * DAY + 5;
        let mut filter = Filter {
            tag: Some("water".into()),
            band: Some(1),
            due: Due::Now,
        };
        assert_eq!(book.deck_batch(&filter, t).2.matched, 0);
        for (word, stage, due) in [
            ("now", 1, t),
            ("later", 1, t + 1),
            ("midnight", 2, t - 5),
            ("yesterday", 2, t - 6),
            ("week", 1, t - 7 * DAY),
            ("almost", 2, t - 7 * DAY + 1),
            ("early", 0, 1),
            ("middle", 3, 1),
            ("late", 7, 1),
            ("mastered", 8, 1),
            ("archive", 1, 1),
        ] {
            add(&mut book, word, stage, due, &["river", " Water "]);
        }
        book.entries.get_mut("archive").unwrap().archived = true;
        add(&mut book, "plain", 1, 1, &[]);
        let words = |filter: &Filter, time| {
            book.deck_batch(filter, time)
                .0
                .into_iter()
                .map(|e| e.word.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            words(&filter, t),
            ["week", "almost", "yesterday", "midnight", "now"]
        );
        filter.due = Due::Overdue;
        assert_eq!(words(&filter, t), ["week", "almost", "yesterday"]);
        filter.due = Due::WeekLate;
        assert_eq!(words(&filter, t), ["week"]);
        assert_eq!(words(&filter, t + 1), ["week", "almost"]);
        filter.due = Due::Today;
        assert_eq!(words(&filter, t), ["midnight", "now"]);
        assert!(words(&filter, 31 * DAY).is_empty());
        filter.due = Due::Now;
        filter.tag = Some(" ".into());
        assert_eq!(words(&filter, t), ["plain"]);
        filter.tag = None;
        filter.band = None;
        assert_eq!(words(&filter, t).len(), 9);
    }

    #[test]
    fn filters_before_quota_simulation_and_batch_cutoff_without_spending() {
        let mut book = Lexicon::default();
        let mut saved = deck("Water");
        saved.filter.band = Some(2);
        for i in 0..40 {
            add(&mut book, &format!("a{i:02}"), 0, 1, &["wet"]);
            add(&mut book, &format!("b{i:02}"), 4, 2, &["wet", "other"]);
        }
        book.save_review_deck(None, Some(saved.clone())).unwrap();
        assert_eq!(book.deck_session(&saved).unwrap().ready_count, 40);
        assert_eq!(book.deck_session(&saved).unwrap().round.cards.len(), 30);
        book.set_tag_plan(
            "wet".into(),
            Some(TagLimits {
                new_limit: 2,
                review_limit: 0,
            }),
        )
        .unwrap();
        let counts = book.preview_review_deck(saved.filter.clone()).unwrap();
        assert_eq!((counts.matched, counts.ready_count), (40, 2));
        for _ in 0..2 {
            let batch = book.deck_session(&saved).unwrap();
            assert_eq!(batch.ready_count, 2);
            assert_eq!(
                batch
                    .round
                    .cards
                    .iter()
                    .map(|c| c.word.as_str())
                    .collect::<Vec<_>>(),
                ["b00", "b01"]
            );
        }
        book.set_tag_plan(
            "other".into(),
            Some(TagLimits {
                new_limit: 0,
                review_limit: 0,
            }),
        )
        .unwrap();
        let empty = book.deck_session(&saved).unwrap();
        assert!(empty.round.cards.is_empty());
        assert_eq!(empty.ready_count, 0);
        assert_eq!(
            empty.round.plan.unwrap().blocked_new.as_deref(),
            Some("other")
        );
    }

    #[test]
    fn legacy_book_round_trips_rules_and_undo_without_freezing_membership() {
        let path = std::env::temp_dir().join(format!("decks-{}.json", std::process::id()));
        std::fs::write(
            &path,
            r#"[{"word":"lake"},{"word":"hill","tags":["land"]}]"#,
        )
        .unwrap();
        let mut book = Lexicon::load_at(path.clone());
        assert!(book.review_decks().is_empty());
        let mut saved = deck("  Quiet  ");
        saved.filter.tag = Some(" ".into());
        let saved = book.save_review_deck(None, Some(saved)).unwrap().remove(0);
        assert_eq!(saved.name, "Quiet");
        let mut book = Lexicon::load_at(path.clone());
        assert_eq!(book.review_decks(), [saved.clone()]);
        let batch = book.deck_session(&saved).unwrap();
        assert_eq!(batch.round.cards.len(), 1);
        let marker = batch.checks[0].clone();
        let stats = book
            .grade_deck("lake", ReviewGrade::Good, saved.clone(), marker.clone())
            .unwrap();
        assert_eq!(stats.today_reviewed, 1);
        assert!(matches!(
            book.grade_deck("lake", ReviewGrade::Good, saved.clone(), marker),
            Err(GradeError::Stale)
        ));
        assert_eq!(
            Lexicon::load_at(path.clone())
                .deck_session(&saved)
                .unwrap()
                .ready_count,
            0
        );
        book.undo_grade("lake", &stats.undo_id.unwrap()).unwrap();
        assert_eq!(
            Lexicon::load_at(path.clone())
                .deck_session(&saved)
                .unwrap()
                .ready_count,
            1
        );
        book.save_review_deck(Some(saved), None).unwrap();
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains("review_decks"));
        assert_eq!(Lexicon::load_at(path.clone()).entries.len(), 2);
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejects_invalid_names_duplicate_renames_stale_edits_and_changed_cards() {
        let mut book = Lexicon::default();
        let mut water = deck("Water");
        water.filter.tag = Some("water".into());
        add(&mut book, "lake", 0, 1, &["water"]);
        for name in ["   ", "bad\nname", &"水".repeat(49)] {
            assert_eq!(
                book.save_review_deck(None, Some(deck(name))).unwrap_err(),
                "deckInvalidName"
            );
        }
        let mut invalid = deck("Bad");
        invalid.filter.band = Some(4);
        assert_eq!(
            book.save_review_deck(None, Some(invalid)).unwrap_err(),
            "deckInvalidFilter"
        );
        book.save_review_deck(None, Some(water.clone())).unwrap();
        book.save_review_deck(None, Some(deck("Land"))).unwrap();
        for previous in [None, Some(water.clone())] {
            assert_eq!(
                book.save_review_deck(previous, Some(deck(" LAND ")))
                    .unwrap_err(),
                "deckDuplicate"
            );
        }
        let marker = book.deck_session(&water).unwrap().checks.remove(0);
        let stale = |book: &mut Lexicon| {
            assert!(matches!(
                book.grade_deck("lake", ReviewGrade::Good, water.clone(), marker.clone()),
                Err(GradeError::Stale)
            ));
            assert!(book.review_events.as_ref().unwrap().is_empty());
        };
        book.entries.get_mut("lake").unwrap().tags.clear();
        stale(&mut book);
        book.entries
            .get_mut("lake")
            .unwrap()
            .tags
            .push("water".into());
        book.entries.get_mut("lake").unwrap().added += 1;
        stale(&mut book);
        book.entries.get_mut("lake").unwrap().added -= 1;
        book.save_review_deck(Some(water.clone()), Some(deck("River")))
            .unwrap();
        stale(&mut book);
        assert_eq!(book.deck_session(&water).unwrap_err(), "deckChanged");
        assert_eq!(
            book.save_review_deck(Some(water), None).unwrap_err(),
            "deckChanged"
        );
        assert_eq!(book.review_decks(), [deck("River"), deck("Land")]);
    }

    #[test]
    fn failed_create_edit_delete_and_rating_leave_the_original_intact() {
        let mut book = Lexicon::default();
        add(&mut book, "lake", 1, 1, &[]);
        let saved = deck("A");
        book.save_review_deck(None, Some(saved.clone())).unwrap();
        let blocked = std::env::temp_dir().join(format!("deck-blocked-{}", std::process::id()));
        std::fs::write(&blocked, b"fixture").unwrap();
        book.path = blocked.join("book.json");
        book.persist = true;
        for (before, after) in [
            (None, Some(deck("B"))),
            (Some(saved.clone()), Some(deck("B"))),
            (Some(saved.clone()), None),
        ] {
            assert_eq!(
                book.save_review_deck(before, after).unwrap_err(),
                "deckSaveFailed"
            );
            assert_eq!(book.review_decks(), [saved.clone()]);
        }
        let check = book.deck_session(&saved).unwrap().checks.remove(0);
        assert!(matches!(
            book.grade_deck("lake", ReviewGrade::Good, saved.clone(), check.clone()),
            Err(GradeError::Save)
        ));
        assert_eq!(book.deck_session(&saved).unwrap().checks, [check]);
        assert!(book.daily_counts.is_empty());
        std::fs::remove_file(blocked).unwrap();
    }
}
