//! Focus sessions reuse the due queue and its simulated tag allowances.
//! Only the unfinished order survives a restart. Timers belong to the view.
use super::{key, now, Entry, Lexicon, ReviewRound, ROUND_LIMIT};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(super) struct Pending {
    word: String,
    added: u64,
    due: u64,
    reviews: u32,
}

impl Pending {
    fn from_entry(entry: &Entry) -> Self {
        Self {
            word: entry.word.clone(),
            added: entry.added,
            due: entry.due,
            reviews: entry.reviews,
        }
    }

    fn matches(&self, entry: &Entry) -> bool {
        !entry.archived
            && !entry.mastered()
            && entry.word == self.word
            && entry.added == self.added
            && entry.due == self.due
            && entry.reviews == self.reviews
    }
}

#[derive(Debug, Serialize)]
pub struct Session {
    pub as_of: u64,
    pub carried: usize,
    pub round: ReviewRound,
}

impl Lexicon {
    // Filter against the same entries used in the atomic grade/undo snapshot.
    // Keeping the original markers in memory lets undo restore priority too.
    pub(super) fn pending_focus_words(&self) -> Vec<Pending> {
        let mut seen = HashSet::new();
        self.focus_pending
            .iter()
            .take(ROUND_LIMIT)
            .filter(|item| {
                self.entries
                    .get(&key(&item.word))
                    .is_some_and(|e| item.matches(e))
                    && seen.insert(item.word.as_str())
            })
            .cloned()
            .collect()
    }

    pub fn focus_session(&mut self, start: bool) -> Result<Session, &'static str> {
        self.focus_session_at(now(), start)
    }

    fn focus_session_at(&mut self, t: u64, start: bool) -> Result<Session, &'static str> {
        let pending = self.pending_focus_words();
        let prior: HashSet<_> = pending.iter().map(|item| item.word.as_str()).collect();
        let queue = self.ranked_queue_at(t, None);
        // Promote before simulating quotas and taking the first 30. A new
        // high-risk batch must not crowd yesterday's unfinished cards out.
        let resumed = pending
            .iter()
            .filter(|item| item.due <= t)
            .filter_map(|item| self.entries.get(&key(&item.word)));
        let fresh = queue
            .ranked
            .into_iter()
            .take(queue.ready_count)
            .map(|(_, entry, _)| entry)
            .filter(|entry| !prior.contains(entry.word.as_str()));
        let mut round = self.round_from(resumed.chain(fresh), t);
        let left = round
            .progress
            .daily_goal
            .saturating_sub(round.progress.today_reviewed);
        round
            .cards
            .truncate(if left == 0 { 5 } else { left as usize });
        let carried = round
            .cards
            .iter()
            .filter(|c| prior.contains(c.word.as_str()))
            .count();
        if start && !round.cards.is_empty() {
            let selected: HashSet<_> = round.cards.iter().map(|c| c.word.as_str()).collect();
            // A smaller goal or a spent allowance can postpone part of a batch.
            let next: Vec<_> = round
                .cards
                .iter()
                .map(|c| Pending::from_entry(&self.entries[&key(&c.word)]))
                .chain(
                    pending
                        .into_iter()
                        .filter(|p| !selected.contains(p.word.as_str())),
                )
                .take(ROUND_LIMIT)
                .collect();
            if next != self.focus_pending {
                let previous = std::mem::replace(&mut self.focus_pending, next);
                if self.save_review(None).is_err() {
                    self.focus_pending = previous;
                    return Err("focusSaveFailed");
                }
            }
        }
        Ok(Session {
            as_of: t,
            carried,
            round,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::{day_key, ReviewGrade, TagLimits, DAY};

    fn add(book: &mut Lexicon, word: &str, due: u64) {
        book.entries.insert(
            word.into(),
            Entry {
                word: word.into(),
                due,
                ..Entry::default()
            },
        );
    }

    #[test]
    fn focus_uses_utc_progress_risk_order_and_only_playable_cards() {
        let mut book = Lexicon::default();
        let t = 10 * DAY;
        assert!(book
            .focus_session_at(t, true)
            .unwrap()
            .round
            .cards
            .is_empty());
        for word in ["old", "recent", "blocked", "archived", "mastered", "later"] {
            add(&mut book, word, t - 2 * DAY);
        }
        book.entries.get_mut("later").unwrap().due = t + 1;
        book.entries.get_mut("archived").unwrap().archived = true;
        book.entries.get_mut("mastered").unwrap().stage = 255;
        book.entries.get_mut("old").unwrap().interval_days = 10.0;
        book.entries.get_mut("recent").unwrap().due = t - DAY;
        book.entries.get_mut("blocked").unwrap().tags = vec!["water".into()];
        book.set_tag_plan(
            "water".into(),
            Some(TagLimits {
                new_limit: 0,
                review_limit: 1,
            }),
        )
        .unwrap();
        book.daily_counts.insert(day_key(t), 14);
        let preview = book.focus_session_at(t, false).unwrap();
        assert_eq!(preview.round.cards.len(), 1);
        assert_eq!(preview.round.cards[0].word, "recent");
        assert!(book.focus_pending.is_empty());
        let plan = book.focus_session_at(t, true).unwrap();
        assert_eq!(plan.round.progress.today_reviewed, 14);
        assert_eq!(book.entries["recent"].due, t - DAY);
        assert!(book.review_events.as_ref().unwrap().is_empty());
        let next = book.focus_session_at(t + DAY, false).unwrap();
        assert_eq!(next.round.cards.len(), 3);
        assert_eq!(next.carried, 1);
        assert_eq!(next.round.progress.today_reviewed, 0);
    }

    #[test]
    fn focus_carries_before_cutoff_revalidates_and_keeps_smaller_batches() {
        let mut book = Lexicon::default();
        let t = 50 * DAY;
        for i in 0..12 {
            add(&mut book, &format!("z{i:02}"), t);
        }
        book.focus_session_at(t, true).unwrap();
        for i in 0..40 {
            add(&mut book, &format!("a{i:02}"), 1);
        }
        book.entries.remove("z00");
        book.entries.get_mut("z01").unwrap().archived = true;
        book.entries.get_mut("z02").unwrap().due += 1;
        book.entries.get_mut("z03").unwrap().reviews += 1;
        book.entries.get_mut("z04").unwrap().tags = vec!["lake".into()];
        book.set_tag_plan(
            "lake".into(),
            Some(TagLimits {
                new_limit: 0,
                review_limit: 0,
            }),
        )
        .unwrap();
        book.daily_counts.insert(day_key(t), 15);
        let extra = book.focus_session_at(t, true).unwrap();
        assert_eq!((extra.round.cards.len(), extra.carried), (5, 5));
        assert_eq!(extra.round.cards[0].word, "z05");
        book.daily_goal = 100;
        let next = book.focus_session_at(t, false).unwrap();
        assert_eq!((next.round.cards.len(), next.carried), (30, 7));
        assert_eq!(next.round.cards[7].word, "a00");
        assert_eq!(book.today_queue_at(t).round.cards[0].word, "a00");
    }

    #[test]
    fn focus_legacy_disk_grade_and_undo_share_one_pending_snapshot() {
        let path = std::env::temp_dir().join(format!("focus-{}.json", std::process::id()));
        std::fs::write(&path, r#"[{"word":"alpha"},{"word":"beta"}]"#).unwrap();
        let mut book = Lexicon::load_at(path.clone());
        let reopen = || {
            Lexicon::load_at(path.clone())
                .focus_session(false)
                .unwrap()
                .carried
        };
        assert_eq!(reopen(), 0);
        assert_eq!(book.focus_session(true).unwrap().round.cards.len(), 2);
        assert_eq!(reopen(), 2);
        let undo = book
            .grade_due("alpha", ReviewGrade::Again)
            .unwrap()
            .undo_id
            .unwrap();
        assert_eq!(reopen(), 1);
        book.undo_grade("alpha", &undo).unwrap();
        assert_eq!(reopen(), 2);
        book.grade_due("alpha", ReviewGrade::Good).unwrap();
        book.grade_due("beta", ReviewGrade::Easy).unwrap();
        assert_eq!(reopen(), 0);
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains("focus_pending"));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn focus_start_write_failure_preserves_previous_batch() {
        let mut book = Lexicon::default();
        add(&mut book, "alpha", 1);
        book.focus_session(true).unwrap();
        add(&mut book, "beta", 1);
        book.persist = true;
        book.path = std::env::temp_dir()
            .join(format!("focus-parent-{}", std::process::id()))
            .join("book.json");
        // A regular file cannot serve as a directory even if storage creates parents.
        std::fs::write(book.path.parent().unwrap(), b"fixture").unwrap();
        assert_eq!(book.focus_session(true).unwrap_err(), "focusSaveFailed");
        assert_eq!(book.focus_session(false).unwrap().carried, 1);
        std::fs::remove_file(book.path.parent().unwrap()).unwrap();
    }
}
