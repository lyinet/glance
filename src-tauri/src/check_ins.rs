//! UTC goal check-ins. Echo's one-rating streak and its daily counts stay
//! independent: a make-up never creates a rating or alters a card.
use super::{
    civil_from_days, day_key, day_num, days_from_civil, key_of_day_num, now, EchoStats, Lexicon,
    DAY, GOAL_MAX, GOAL_MIN,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MONTHLY_LIMIT: u32 = 2;
const CHANGED: &str = "checkInChanged";
pub(super) type GoalDays = BTreeSet<i64>;

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub(super) struct Ledger {
    // Changes are effective for the entire UTC day, including earlier ratings.
    goals: BTreeMap<i64, u32>,
    makeups: BTreeSet<i64>,
    // Preserve only the fact of completion when old daily counts expire.
    pub(super) archived: GoalDays,
}

impl Ledger {
    pub(super) fn is_empty(&self) -> bool {
        self.goals.is_empty() && self.makeups.is_empty() && self.archived.is_empty()
    }

    pub(super) fn change_goal(&mut self, ts: u64, old: u32, new: u32) {
        if old != new {
            self.goals.entry(0).or_insert(old);
            self.goals.insert((ts / DAY) as i64, new);
        }
    }

    fn goal(&self, day: i64, fallback: u32) -> u32 {
        self.goals
            .range(..=day)
            .next_back()
            .map_or(fallback, |(_, &goal)| goal.clamp(GOAL_MIN, GOAL_MAX))
    }

    pub(super) fn archive(&mut self, date: &str, day: i64, count: u32, goal: u32) {
        if day >= 0 && count >= self.goal(day, goal) && key_of_day_num(day) == date {
            self.archived.insert(day);
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Status {
    Met,
    Makeup,
    Missed,
    Open,
    Future,
}

#[derive(Debug, Serialize)]
struct CheckInDay {
    date: String,
    reviewed: Option<u32>,
    goal: u32,
    status: Status,
}

#[derive(Debug, Serialize)]
pub struct Calendar {
    today: String,
    month: String,
    days: Vec<CheckInDay>,
    pub(super) current: u32,
    pub(super) best: u32,
    met: u32,
    made_up: u32,
    missed: u32,
    limit: u32,
    remaining: u32,
}

fn valid_day(date: &str) -> Option<i64> {
    // days_from_civil normalizes overflow (e.g. Feb 30), so round-trip.
    let day = day_num(date)?;
    (day >= 0 && date.len() == 10 && key_of_day_num(day) == date).then_some(day)
}

fn streaks(completed: &GoalDays, today: i64) -> (u32, u32) {
    let mut previous = None;
    let mut run = 0;
    let mut best = 0;
    for &day in completed.range(0..=today) {
        run = if previous == Some(day - 1) {
            run + 1
        } else {
            1
        };
        best = best.max(run);
        previous = Some(day);
    }
    // Today is still in progress. Only a gap through yesterday ends a run.
    let current = if previous.is_some_and(|day| day >= today - 1) {
        run
    } else {
        0
    };
    (current, best)
}

impl Lexicon {
    pub(super) fn set_goal_at(&mut self, goal: u32, ts: u64) -> std::io::Result<EchoStats> {
        let old = self.daily_goal;
        let history = self.check_ins.goals.clone();
        self.daily_goal = goal.clamp(GOAL_MIN, GOAL_MAX);
        self.check_ins.change_goal(ts, old, self.daily_goal);
        if let Err(err) = self.save_review(None) {
            self.daily_goal = old;
            self.check_ins.goals = history;
            return Err(err);
        }
        Ok(self.saved_stats_at(now()))
    }

    fn check_in_counts(&self, today: i64) -> BTreeMap<i64, u32> {
        // The log can reach further back than daily_counts. Never sum the
        // two representations of the same ratings, including after a restore.
        let mut counts = BTreeMap::new();
        for event in self.review_events.iter().flatten() {
            let day = (event.ts / DAY) as i64;
            if day <= today {
                let n = counts.entry(day).or_insert(0u32);
                *n = n.saturating_add(1);
            }
        }
        for (date, &n) in &self.daily_counts {
            if let Some(day) = valid_day(date).filter(|&d| d <= today) {
                let total = counts.entry(day).or_default();
                *total = (*total).max(n);
            }
        }
        counts
    }

    pub fn check_in_calendar(
        &self,
        month: Option<&str>,
        ts: u64,
    ) -> Result<Calendar, &'static str> {
        let today = (ts / DAY) as i64;
        let date = day_key(ts);
        let current_month = date.get(..7).ok_or(CHANGED)?;
        let month = month.unwrap_or(current_month);
        let start = valid_day(&format!("{month}-01"))
            .filter(|&day| day <= today)
            .ok_or(CHANGED)?;
        let (y, m, _) = civil_from_days(start);
        let end = if m == 12 {
            days_from_civil(y + 1, 1, 1)
        } else {
            days_from_civil(y, m + 1, 1)
        };
        let counts = self.check_in_counts(today);
        let ledger = &self.check_ins;
        let goal = |d| {
            if d >= today {
                self.daily_goal
            } else {
                ledger.goal(d, self.daily_goal)
            }
        };
        let mut completed = ledger.archived.clone();
        completed.extend(
            counts
                .iter()
                .filter_map(|(&d, &n)| (n >= goal(d)).then_some(d)),
        );
        let mut credited = completed.clone();
        credited.extend(ledger.makeups.range(0..today).copied());
        let (current, best) = streaks(&credited, today);
        let (mut met, mut made_up, mut missed) = (0, 0, 0);
        let mut days = Vec::new();
        for d in start..end {
            let n = counts.get(&d).copied().unwrap_or(0);
            let target = goal(d);
            let status = if d > today {
                Status::Future
            } else if completed.contains(&d) {
                met += 1;
                Status::Met
            } else if d == today {
                Status::Open
            } else if ledger.makeups.contains(&d) {
                made_up += 1;
                Status::Makeup
            } else {
                missed += 1;
                Status::Missed
            };
            days.push(CheckInDay {
                date: key_of_day_num(d),
                // A legacy archived check-in need not have a surviving exact count.
                reviewed: (status != Status::Future && !(status == Status::Met && n < target))
                    .then_some(n),
                goal: target,
                status,
            });
        }
        let remaining = if month == current_month {
            let used = ledger.makeups.range(start..today).count() as u32;
            MONTHLY_LIMIT.saturating_sub(used)
        } else {
            0
        };
        Ok(Calendar {
            today: date.clone(),
            month: month.to_owned(),
            days,
            current,
            best,
            met,
            made_up,
            missed,
            limit: MONTHLY_LIMIT,
            remaining,
        })
    }

    pub fn make_up_check_in(
        &mut self,
        date: &str,
        expected_today: &str,
        ts: u64,
    ) -> Result<Calendar, &'static str> {
        let day = valid_day(date).ok_or(CHANGED)?;
        let today = day_key(ts);
        if expected_today != today || date >= today.as_str() || date[..7] != today[..7] {
            return Err(CHANGED);
        }
        let calendar = self.check_in_calendar(None, ts)?;
        let row = calendar
            .days
            .iter()
            .find(|d| d.date == date)
            .ok_or(CHANGED)?;
        match row.status {
            Status::Makeup => return Ok(calendar), // Lost response, same credit.
            Status::Missed => {}
            _ => return Err(CHANGED),
        }
        if calendar.remaining == 0 {
            return Err("checkInLimit");
        }
        self.check_ins.makeups.insert(day);
        if self.save_review(None).is_err() {
            self.check_ins.makeups.remove(&day);
            return Err("checkInSaveFailed");
        }
        self.check_in_calendar(None, ts)
    }
}

#[cfg(test)]
#[path = "check_ins/tests.rs"]
mod tests;
