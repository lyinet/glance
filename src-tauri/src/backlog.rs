//! Preview and move only the overflow of the active, due-now queue.
//! Queues, the load forecast and this planner share UTC calendar boundaries.
use super::{day_key, effective_interval, now, retention::high_risk, Lexicon, DAY};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Error {
    Invalid,
    Stale,
    Save,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Day {
    date: String,
    // Before/after include words already scheduled, even later today.
    before: usize,
    batch: usize,
    high: usize,
    after: usize,
    examples: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Preview {
    pub id: Option<String>,
    ready: usize,
    limit: usize,
    moved: usize,
    days: Vec<Day>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Change {
    key: String,
    added: u64,
    reviews: u32,
    echoes: u32,
    before: u64,
    after: u64,
}

impl Change {
    fn eligible(&self, book: &Lexicon) -> bool {
        book.entries.get(&self.key).is_some_and(|e| {
            e.added == self.added
                && e.reviews == self.reviews
                && e.echoes == self.echoes
                && e.due == self.after
                && !e.archived
                && !e.mastered()
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub(super) struct Receipt {
    id: String,
    changes: Vec<Change>,
}

#[derive(Debug, Serialize)]
pub struct UndoSummary {
    pub id: String,
    pub restore: usize,
    pub protected: usize,
}

#[derive(Debug, PartialEq)]
struct Plan {
    ready: usize,
    days: Vec<Day>,
    changes: Vec<Change>,
}

pub(super) struct Pending {
    id: String,
    limit: usize,
    goal: u32,
    plan: Plan,
}

impl Lexicon {
    fn backlog_plan(&self, t: u64, limit: usize, horizon: usize) -> Result<Plan, Error> {
        if !(1..=999).contains(&limit) || !(2..=14).contains(&horizon) {
            return Err(Error::Invalid);
        }
        let today = t / DAY;
        let mut days: Vec<_> = (0..=horizon)
            .map(|offset| Day {
                date: day_key((today + offset as u64) * DAY),
                before: 0,
                batch: 0,
                high: 0,
                after: 0,
                examples: Vec::new(),
            })
            .collect();
        let mut queue = Vec::new();
        for (key, e) in &self.entries {
            if e.archived || e.mastered() {
                continue;
            }
            let offset = (e.due / DAY).saturating_sub(today);
            if offset <= horizon as u64 {
                days[offset as usize].before += 1;
            }
            if e.due <= t {
                // Same relative lateness as today's queue, within each risk tier.
                let late = (t - e.due) as f64 / f64::from(effective_interval(e).max(1.0));
                queue.push((high_risk(e), late, key, e));
            }
        }
        queue.sort_unstable_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| b.1.total_cmp(&a.1))
                .then_with(|| a.3.due.cmp(&b.3.due))
                .then_with(|| a.2.cmp(b.2))
        });
        let ready = queue.len();
        let overflow = ready.saturating_sub(limit);
        days[0].batch = ready - overflow;
        days[0].after = days[0].before - overflow;
        // Balance total load first, breaking ties in favor of earlier dates.
        // Then fill those slots in risk order, not in allocation order.
        for day in &mut days[1..] {
            day.after = day.before;
        }
        for _ in 0..overflow {
            let day = days[1..].iter_mut().min_by_key(|d| d.after).unwrap();
            day.batch += 1;
            day.after += 1;
        }
        let mut changes = Vec::with_capacity(overflow);
        let mut ranked = queue.into_iter();
        for (i, day) in days.iter_mut().enumerate() {
            for (high, _, key, e) in ranked.by_ref().take(day.batch) {
                day.high += usize::from(high);
                if day.examples.len() < 3 {
                    day.examples.push(e.word.clone());
                }
                if i > 0 {
                    changes.push(Change {
                        key: key.clone(),
                        added: e.added,
                        reviews: e.reviews,
                        echoes: e.echoes,
                        before: e.due,
                        after: (today + i as u64) * DAY,
                    });
                }
            }
        }
        Ok(Plan {
            ready,
            days,
            changes,
        })
    }

    pub fn preview_backlog(&mut self, limit: usize, days: usize) -> Result<Preview, Error> {
        self.preview_backlog_at(now(), limit, days)
    }

    fn preview_backlog_at(&mut self, t: u64, limit: usize, days: usize) -> Result<Preview, Error> {
        self.backlog_preview = None;
        let plan = self.backlog_plan(t, limit, days)?;
        let mut preview = Preview {
            id: None,
            ready: plan.ready,
            limit,
            moved: plan.changes.len(),
            days: plan.days.clone(),
        };
        if preview.moved > 0 {
            let id = format!("{}-{}", t, NEXT_ID.fetch_add(1, Ordering::Relaxed));
            preview.id = Some(id.clone());
            self.backlog_preview = Some(Pending {
                id,
                plan,
                limit,
                goal: self.daily_goal,
            });
        }
        Ok(preview)
    }

    pub fn discard_backlog(&mut self, id: &str) {
        if self.backlog_preview.as_ref().is_some_and(|p| p.id == id) {
            self.backlog_preview = None;
        }
    }

    pub(super) fn backlog_summary(&self) -> Option<UndoSummary> {
        let receipt = self.backlog_undo.as_ref()?;
        let restore = receipt.changes.iter().filter(|c| c.eligible(self)).count();
        Some(UndoSummary {
            id: receipt.id.clone(),
            restore,
            protected: receipt.changes.len() - restore,
        })
    }

    pub fn apply_backlog(&mut self, id: &str) -> Result<usize, Error> {
        self.apply_backlog_at(id, now())
    }

    fn apply_backlog_at(&mut self, id: &str, t: u64) -> Result<usize, Error> {
        let p = self
            .backlog_preview
            .as_ref()
            .filter(|p| p.id == id)
            .ok_or(Error::Stale)?;
        // Validate the actual dates, membership, risk order and load again.
        // The WebView cannot supply replacement due dates or word identities.
        if p.goal != self.daily_goal
            || self.backlog_plan(t, p.limit, p.plan.days.len() - 1)? != p.plan
        {
            self.backlog_preview = None;
            return Err(Error::Stale);
        }
        let pending = self.backlog_preview.take().unwrap();
        let changes = pending.plan.changes;
        let moved = changes.len();
        for change in &changes {
            self.entries.get_mut(&change.key).unwrap().due = change.after;
        }
        let previous = self.backlog_undo.replace(Receipt {
            id: pending.id,
            changes,
        });
        if self.persist_edits().is_err() {
            let failed = self.backlog_undo.take().unwrap();
            for change in failed.changes {
                self.entries.get_mut(&change.key).unwrap().due = change.before;
            }
            self.backlog_undo = previous;
            return Err(Error::Save);
        }
        Ok(moved)
    }

    pub fn undo_backlog(&mut self, id: &str, expected: usize) -> Result<UndoSummary, Error> {
        let summary = self
            .backlog_summary()
            .filter(|s| s.id == id && s.restore > 0 && s.restore == expected)
            .ok_or(Error::Stale)?;
        let receipt = self.backlog_undo.take().unwrap();
        let mut restored = Vec::with_capacity(summary.restore);
        for change in &receipt.changes {
            if change.eligible(self) {
                self.entries.get_mut(&change.key).unwrap().due = change.before;
                restored.push(change);
            }
        }
        if self.persist_edits().is_err() {
            for change in restored {
                self.entries.get_mut(&change.key).unwrap().due = change.after;
            }
            self.backlog_undo = Some(receipt);
            return Err(Error::Save);
        }
        self.backlog_preview = None;
        Ok(summary)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::{Entry, ReviewGrade};
    use serde_json::json;
    use std::fs;

    const START: u64 = 20_453 * DAY; // 2025-12-31 UTC
    const T: u64 = START + 5;

    fn add(book: &mut Lexicon, word: &str, due: u64) {
        book.entries.insert(
            word.into(),
            Entry {
                word: word.into(),
                due,
                added: 8,
                ease: 2.5,
                ..Default::default()
            },
        );
    }
    fn batch(n: usize) -> Lexicon {
        let mut book = Lexicon::default();
        for i in 0..n {
            add(&mut book, &format!("word{i:03}"), 1);
        }
        book
    }
    fn root(test: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("backlog-{}-{test}", std::process::id()));
        fs::create_dir(&path).unwrap();
        path
    }

    #[test]
    fn balanced_risk_order_protects_today_and_counts_existing_demand() {
        let mut book = Lexicon::default();
        for (word, late, interval) in [
            ("streak", 0, 30.),
            ("legacy", 1, 1.),
            ("recent", 2, 1.),
            ("old", 8, 20.),
            ("alpha", 1, 1.),
            ("beta", 1, 1.),
            ("now", 0, 1.),
        ] {
            add(&mut book, word, T - late * DAY);
            let entry = book.entries.get_mut(word).unwrap();
            entry.interval_days = interval;
            if word == "streak" {
                entry.miss_streak = 2;
            }
            if word == "legacy" {
                entry.reviews = 3;
                entry.lapses = 2;
            }
        }
        add(&mut book, "later", T + 4);
        for i in 0..3 {
            add(&mut book, &format!("tomorrow{i}"), START + DAY + 30);
        }
        add(&mut book, "archived", 0);
        book.entries.get_mut("archived").unwrap().archived = true;
        add(&mut book, "mastered", 0);
        book.entries.get_mut("mastered").unwrap().stage = 8;
        let old = book.entries.clone();
        let p = book.preview_backlog_at(T, 2, 3).unwrap();
        assert_eq!(book.entries, old);
        assert_eq!((p.ready, p.moved), (7, 5));
        assert_eq!(p.days[0].date, "2025-12-31");
        assert_eq!(p.days[1].date, "2026-01-01");
        assert_eq!(p.days[0].high, 2);
        assert_eq!(p.days[0].examples, ["legacy", "streak"]);
        assert_eq!(p.days[2].examples, ["recent", "alpha", "beta"]);
        assert_eq!(p.days[3].examples, ["old", "now"]);
        assert_eq!(
            p.days
                .iter()
                .map(|d| (d.before, d.batch, d.after))
                .collect::<Vec<_>>(),
            [(8, 2, 3), (3, 0, 3), (0, 3, 3), (0, 2, 2)]
        );
        let id = p.id.unwrap();
        assert_eq!(book.apply_backlog_at(&id, T), Ok(5));
        assert_eq!(book.apply_backlog_at(&id, T), Err(Error::Stale));
        let stats = book.vocabulary_stats_at(T);
        assert_eq!(stats.due, 2);
        for (day, forecast) in p.days.iter().zip(stats.forecast) {
            assert_eq!(
                (day.date.as_str(), day.after),
                (forecast.date.as_str(), forecast.due)
            );
        }
        for (word, entry) in &book.entries {
            let mut before = old[word].clone();
            if ["recent", "alpha", "beta"].contains(&word.as_str()) {
                before.due = START + 2 * DAY;
            }
            if ["old", "now"].contains(&word.as_str()) {
                before.due = START + 3 * DAY;
            }
            assert_eq!(entry, &before);
        }
        assert_eq!(book.undo_backlog(&id, 5).unwrap().restore, 5);
        assert_eq!(book.entries, old);
        assert!(book.daily_counts.is_empty());
        assert!(book.review_events.unwrap().is_empty());
    }

    #[test]
    fn threshold_validation_cancel_and_expired_previews_never_write() {
        let mut book = batch(3);
        for (limit, days) in [(0, 5), (1000, 5), (1, 1), (1, 15)] {
            assert_eq!(
                book.preview_backlog_at(T, limit, days).unwrap_err(),
                Error::Invalid
            );
        }
        assert!(book.preview_backlog_at(T, 3, 5).unwrap().id.is_none());
        let first = book.preview_backlog_at(T, 1, 5).unwrap().id.unwrap();
        let newer = book.preview_backlog_at(T, 2, 5).unwrap().id.unwrap();
        book.discard_backlog(&first);
        assert_eq!(book.apply_backlog_at(&first, T), Err(Error::Stale));
        book.discard_backlog(&newer);
        assert_eq!(book.apply_backlog_at(&newer, T), Err(Error::Stale));
        let id = book.preview_backlog_at(T, 1, 2).unwrap().id.unwrap();
        assert_eq!(book.apply_backlog_at(&id, START + DAY), Err(Error::Stale));
        add(&mut book, "later", T + 1);
        let id = book.preview_backlog_at(T, 1, 2).unwrap().id.unwrap();
        assert_eq!(book.apply_backlog_at(&id, T + 1), Err(Error::Stale));
        let id = book.preview_backlog_at(T, 1, 2).unwrap().id.unwrap();
        book.entries.get_mut("word002").unwrap().miss_streak = 3;
        assert_eq!(book.apply_backlog_at(&id, T), Err(Error::Stale));
        assert!(book.backlog_summary().is_none());
        assert!(book.entries.values().all(|e| e.due <= T + 1));
        assert!(Lexicon::default()
            .preview_backlog_at(T, 1, 2)
            .unwrap()
            .id
            .is_none());
    }

    #[test]
    fn legacy_books_round_trip_receipt_caches_and_atomic_rollback() {
        let base = root("legacy");
        let list =
            json!([{"word":"a","stage":2,"due":1},{"word":"b","due":2},{"word":"c","due":3}]);
        for (i, data) in [
            list.clone(),
            json!({"a":list[0],"b":list[1],"c":list[2]}),
            json!({"entries":list}),
            json!({"schema_version":1,"entries":list}),
        ]
        .into_iter()
        .enumerate()
        {
            let dir = base.join(i.to_string());
            fs::create_dir(&dir).unwrap();
            let path = dir.join("lexicon.json");
            fs::write(&path, data.to_string()).unwrap();
            let mut book = Lexicon::for_test(&dir);
            let before = book.entries.clone();
            let bytes = fs::read(&path).unwrap();
            assert_eq!(book.due_count(), 3);
            let p = book.preview_backlog(1, 2).unwrap();
            assert_eq!(fs::read(&path).unwrap(), bytes);
            book.path = dir.clone();
            assert_eq!(book.apply_backlog(&p.id.unwrap()), Err(Error::Save));
            assert_eq!(book.entries, before);
            assert_eq!(book.due_count(), 3);
            assert!(book.backlog_summary().is_none());
            assert_eq!(fs::read(&path).unwrap(), bytes);
            book.path = path.clone();
            let id = book.preview_backlog(1, 2).unwrap().id.unwrap();
            assert_eq!(book.apply_backlog(&id), Ok(2));
            assert_eq!(book.due_count(), 1);
            let mut book = Lexicon::for_test(&dir);
            assert_eq!(book.vocabulary_stats().backlog_undo.unwrap().restore, 2);
            let after = book.entries.clone();
            let saved = fs::read(&path).unwrap();
            book.path = dir.clone();
            assert_eq!(book.undo_backlog(&id, 2).unwrap_err(), Error::Save);
            assert_eq!(book.entries, after);
            assert_eq!(fs::read(&path).unwrap(), saved);
            assert_eq!(book.backlog_summary().unwrap().id, id);
            book.path = path;
            book.undo_backlog(&id, 2).unwrap();
            assert_eq!(book.due_count(), 3);
            let mut book = Lexicon::for_test(&dir);
            assert_eq!(book.entries, before);
            assert!(book.backlog_summary().is_none());
            assert_eq!(book.undo_backlog(&id, 2).unwrap_err(), Error::Stale);
            assert!(book.review_events.is_none());
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn undo_keeps_reviews_deletions_archives_and_reschedules_but_restores_edited_notes() {
        let mut book = batch(7);
        let id = book.preview_backlog(1, 3).unwrap().id.unwrap();
        book.apply_backlog(&id).unwrap();
        book.review_grade("word001", ReviewGrade::Good).unwrap();
        book.remove("word002").unwrap();
        book.entries.get_mut("word003").unwrap().archived = true;
        book.entries.get_mut("word004").unwrap().due += 1;
        book.entries.get_mut("word005").unwrap().note = "edited".to_string();
        book.entries.get_mut("word006").unwrap().echoes += 1;
        let mut expected = book.entries.clone();
        expected.get_mut("word005").unwrap().due = 1;
        assert_eq!(book.undo_backlog(&id, 6).unwrap_err(), Error::Stale);
        assert_eq!(book.backlog_summary().unwrap().restore, 1);
        assert_eq!(book.undo_backlog(&id, 1).unwrap().protected, 5);
        assert_eq!(book.entries, expected);
        assert_eq!(book.review_events.unwrap().len(), 1);
    }

    #[test]
    fn large_queue_does_not_stop_at_round_limit_and_only_latest_plan_is_undoable() {
        let mut book = batch(105);
        let first = book.preview_backlog(35, 14).unwrap();
        let id = first.id.unwrap();
        assert_eq!(first.moved, 70);
        assert!(first.days[1..]
            .iter()
            .all(|d| d.batch == 5 && d.examples.len() == 3));
        book.apply_backlog(&id).unwrap();
        let before = book.entries.clone();
        let newer = book.preview_backlog(5, 7).unwrap().id.unwrap();
        book.apply_backlog(&newer).unwrap();
        assert_eq!(book.undo_backlog(&id, 70).unwrap_err(), Error::Stale);
        book.undo_backlog(&newer, 30).unwrap();
        assert_eq!(book.entries, before);
    }
}
