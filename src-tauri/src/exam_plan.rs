//! Exam coverage and the live SRS workload. Compare live rating counters to a
//! baseline so reviews from every exercise and their undos work without a
//! second progress log. Reading the plan never brings a card forward.
use super::{
    day_key, day_num, key_of_day_num, normalize_tags, now, EchoStats, Entry, GradeError, GradeMode,
    Lexicon, ReviewGrade, ReviewMarker, DAY,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, io::ErrorKind};

const LOAD: &str = "examLoadFailed";
const SAVE: &str = "examSaveFailed";
const INVALID: &str = "examInvalid";

#[derive(Serialize, Deserialize)]
struct Baseline {
    added: u64,
    reviews: u32,
}

#[derive(Serialize, Deserialize)]
struct Plan {
    version: u8,
    started: u64,
    date: String,
    target: usize,
    // End-of-day coverage targets from the last explicit plan edit.
    anchor: i64,
    initial_done: usize,
    initial_ratings: u32,
    pace: Vec<usize>,
    words: BTreeMap<String, Baseline>,
}

#[derive(Serialize, Debug, PartialEq)]
struct Quota {
    date: String,
    new_words: usize,
    review: usize,
    scheduled: usize,
    repeats: usize,
}

#[derive(Serialize, Debug, PartialEq)]
struct Card {
    marker: ReviewMarker,
    meaning: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Schedule {
    date: String,
    today: String,
    total: usize,
    completed: usize,
    shortfall: usize,
    adjustment: i64,
    days: Vec<Quota>,
    card: Option<Card>,
}

fn parse(date: &str) -> Option<i64> {
    let day = day_num(date)?;
    (date.len() == 10 && day >= 0 && key_of_day_num(day) == date).then_some(day)
}

// Fill the lightest days first, keeping every SRS item on its live date.
// Search for the largest common load that fits, then assign rounding slots
// in date order. Work is bounded by the calendar even for a large target.
fn spread(load: &[usize], mut slots: usize) -> Vec<usize> {
    let (mut low, mut high) = (0, slots + load.iter().copied().min().unwrap_or(0));
    while low < high {
        let level = low + (high - low).div_ceil(2);
        let need: usize = load.iter().map(|n| level.saturating_sub(*n)).sum();
        if need <= slots {
            low = level;
        } else {
            high = level - 1;
        }
    }
    let mut add: Vec<_> = load.iter().map(|n| low.saturating_sub(*n)).collect();
    slots -= add.iter().sum::<usize>();
    for (n, extra) in load.iter().zip(&mut add) {
        if slots > 0 && *n <= low {
            *extra += 1;
            slots -= 1;
        }
    }
    add
}

fn consider<'a>(book: &Lexicon, ts: u64, slot: &mut Option<&'a Entry>, e: &'a Entry) {
    if slot.is_none_or(|other| (e.due, &e.word) < (other.due, &other.word))
        && book
            .study_plans
            .blocked(&normalize_tags(&e.tags), e.is_new(), ts)
            .is_none()
    {
        *slot = Some(e);
    }
}

impl Plan {
    fn schedule(&self, book: &Lexicon, ts: u64) -> Result<Schedule, &'static str> {
        let today = (ts / DAY) as i64;
        let end = parse(&self.date).ok_or(LOAD)?;
        if self.version != 1
            || !(1..=1_000_000).contains(&self.target)
            || self.anchor < (self.started / DAY) as i64
            || self.anchor > today
            || end < self.anchor
            || end > self.anchor + 365
        {
            return Err(LOAD);
        }
        let mut days: Vec<_> = (today..=end)
            .map(|day| Quota {
                date: key_of_day_num(day),
                new_words: 0,
                review: 0,
                scheduled: 0,
                repeats: 0,
            })
            .collect();
        let (mut completed, mut scheduled, mut fresh, mut early) = (0, 0, 0, 0);
        let (mut due_card, mut fresh_card, mut early_card) = (None, None, None);
        for e in book.entries.values().filter(|e| !e.archived) {
            let covered = match self.words.get(&e.word) {
                Some(base) if base.added == e.added => e.reviews > base.reviews || e.mastered(),
                _ if e.added >= self.started => e.reviews > 0,
                _ => false,
            };
            if covered {
                completed += 1;
            }
            if e.mastered() {
                continue;
            }
            let offset = (e.due / DAY).saturating_sub(ts / DAY) as usize;
            if !e.is_new() && offset < days.len() {
                let day = &mut days[offset];
                day.review += 1;
                day.scheduled += 1;
                if covered {
                    // A repeat still needs its scheduled review but cannot
                    // earn a second word of coverage.
                    day.repeats += 1;
                } else {
                    scheduled += 1;
                    if offset == 0 {
                        consider(book, ts, &mut due_card, e);
                    }
                }
            } else if !covered {
                if e.is_new() {
                    fresh += 1;
                    consider(book, ts, &mut fresh_card, e);
                } else {
                    early += 1;
                    consider(book, ts, &mut early_card, e);
                }
            }
        }
        completed = completed.min(self.target);
        let remaining = self.target.saturating_sub(completed + scheduled);
        let shortfall = remaining.saturating_sub(fresh + early);
        let mut new_slots = remaining.min(fresh);
        let mut early_slots = remaining - new_slots - shortfall;
        let index = (today - self.anchor) as usize;
        let mut adjustment = 0;
        if !days.is_empty() {
            let mut load: Vec<_> = days.iter().map(|day| day.scheduled).collect();
            let spent = book
                .progress_at(ts)
                .today_reviewed
                .saturating_sub(if index == 0 { self.initial_ratings } else { 0 });
            load[0] += spent as usize;
            if let Some(&expected) = self.pace.get(index) {
                let prior = if index == 0 {
                    self.initial_done
                } else {
                    self.pace[index - 1]
                };
                // During the day a learner is on track anywhere between
                // yesterday's closing goal and today's closing goal.
                adjustment =
                    completed as i64 - completed.clamp(prior.min(expected), expected) as i64;
                if adjustment > 0 && days.len() > 1 {
                    load[0] += remaining;
                }
            }
            for (day, extra) in days.iter_mut().zip(spread(&load, remaining)) {
                // Offer available cards before reserving slots for words
                // the learner still needs to add to the wordbook.
                let new = extra.min(new_slots);
                let advance = (extra - new).min(early_slots);
                new_slots -= new;
                early_slots -= advance;
                day.review += advance;
                day.new_words = extra - advance;
            }
        }
        let card = days.first().and_then(|quota| {
            [
                due_card,
                fresh_card.filter(|_| quota.new_words > 0),
                early_card.filter(|_| quota.review > quota.scheduled),
            ]
            .into_iter()
            .flatten()
            .min_by_key(|e| (e.due, &e.word))
            .map(|e| Card {
                marker: ReviewMarker::from_entry(e),
                meaning: e.meaning().to_owned(),
            })
        });
        Ok(Schedule {
            date: self.date.clone(),
            today: day_key(ts),
            total: self.target,
            completed,
            shortfall,
            adjustment,
            days,
            card,
        })
    }
}

impl Lexicon {
    fn read_exam(&self) -> Result<Option<Plan>, &'static str> {
        match std::fs::read(self.path.with_file_name("exam-plan.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| LOAD),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
            Err(_) => Err(LOAD),
        }
    }

    pub fn exam_plan(&self, ts: u64) -> Result<Option<Schedule>, &'static str> {
        self.read_exam()?.map(|p| p.schedule(self, ts)).transpose()
    }

    pub fn set_exam_date(
        &self,
        date: Option<String>,
        target: usize,
        ts: u64,
    ) -> Result<Option<Schedule>, &'static str> {
        let today = (ts / DAY) as i64;
        let plan = if let Some(date) = date {
            let end = parse(&date).ok_or(INVALID)?;
            if !(today..=today + 365).contains(&end) || !(1..=1_000_000).contains(&target) {
                return Err(INVALID);
            }
            let mut plan = match self.read_exam()? {
                Some(existing) if parse(&existing.date).ok_or(LOAD)? >= today => existing,
                _ => Plan {
                    version: 1,
                    started: ts,
                    target,
                    anchor: today,
                    initial_done: 0,
                    initial_ratings: 0,
                    pace: Vec::new(),
                    date: String::new(),
                    words: self
                        .entries
                        .values()
                        .filter(|e| !e.archived && !e.mastered())
                        .map(|e| {
                            (
                                e.word.clone(),
                                Baseline {
                                    added: e.added,
                                    reviews: e.reviews,
                                },
                            )
                        })
                        .collect(),
                },
            };
            if plan.date != date || plan.target != target {
                plan.date = date;
                plan.target = target;
                plan.anchor = today;
                plan.initial_ratings = self.progress_at(ts).today_reviewed;
                plan.pace.clear();
                let schedule = plan.schedule(self, ts)?;
                plan.initial_done = schedule.completed;
                let mut expected = schedule.completed;
                for day in schedule.days {
                    expected = target.min(expected + day.new_words + day.review - day.repeats);
                    plan.pace.push(expected);
                }
            }
            Some(plan)
        } else {
            None
        };
        let schedule = plan.as_ref().map(|p| p.schedule(self, ts)).transpose()?;
        let bytes = serde_json::to_vec(&plan).map_err(|_| SAVE)?;
        crate::storage::atomic_write(&self.path.with_file_name("exam-plan.json"), &bytes, true)
            .map_err(|_| SAVE)?;
        Ok(schedule)
    }

    pub fn grade_exam(
        &mut self,
        date: &str,
        today: &str,
        target: usize,
        marker: ReviewMarker,
        remembered: bool,
    ) -> Result<EchoStats, GradeError> {
        let schedule = self
            .exam_plan(now())
            .map_err(|_| GradeError::Stale)?
            .ok_or(GradeError::Stale)?;
        if schedule.today != today
            || schedule.total != target
            || schedule.date != date
            || schedule.card.as_ref().map(|c| &c.marker) != Some(&marker)
        {
            return Err(GradeError::Stale);
        }
        let grade = if remembered {
            ReviewGrade::Good
        } else {
            ReviewGrade::Again
        };
        self.apply_grade(&marker.word, grade, GradeMode::Practice)
    }
}

#[cfg(test)]
#[path = "exam_plan/tests.rs"]
mod tests;
