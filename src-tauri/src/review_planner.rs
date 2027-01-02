//! Compare the current daily goal with a time budget. Use the same next-due
//! buckets as Home and Stats, without changing cards or guessing future grades.
use super::{
    key_of_day_num, retention::high_risk, review_load::due_offset, EchoStats, Lexicon, DAY,
    FORECAST_DAYS, GOAL_MAX, GOAL_MIN,
};
use serde::{Deserialize, Serialize};

// Same estimate as the home due banner (0.15 minutes per rating).
const SECONDS_PER_REVIEW: u32 = 9;
const CHANGED: &str = "plannerChanged";

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
struct Day {
    date: String,
    due: usize,
    high_risk: usize,
    current_backlog: usize,
    suggested_backlog: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Forecast {
    minutes: u32,
    seconds_per_review: u32,
    capacity: u32,
    current_goal: u32,
    suggested_goal: Option<u32>,
    today_reviewed: u32,
    overdue: usize,
    days: [Day; FORECAST_DAYS],
}

// Carry only unserved work. Spare slots cannot be banked for future dates.
fn remaining(carried: usize, due: usize, goal: u32, done: u32) -> usize {
    (carried + due).saturating_sub(goal.saturating_sub(done) as usize)
}

impl Lexicon {
    pub fn review_goal_forecast(&self, minutes: u32, ts: u64) -> Result<Forecast, &'static str> {
        if !(1..=24 * 60).contains(&minutes) {
            return Err("plannerInvalid");
        }
        let today = ts / DAY;
        let mut days: [Day; FORECAST_DAYS] = std::array::from_fn(|i| Day {
            date: key_of_day_num(today as i64 + i as i64),
            ..Day::default()
        });
        let mut overdue = 0;
        for entry in self.entries.values() {
            let Some(offset) = due_offset(entry, today) else {
                continue;
            };
            days[offset].due += 1;
            days[offset].high_risk += usize::from(high_risk(entry));
            overdue += usize::from(entry.due / DAY < today);
        }

        let today_reviewed = self.progress_at(ts).today_reviewed;
        let capacity = minutes * 60 / SECONDS_PER_REVIEW;
        // Aim for the smallest fixed goal that would avoid any overnight
        // backlog, subject to the time budget and the app's goal bounds.
        // Today's completed ratings consume slots only if work remains.
        let peak = days
            .iter()
            .enumerate()
            .map(|(i, day)| {
                let done = if i == 0 && day.due > 0 {
                    today_reviewed
                } else {
                    0
                };
                day.due.saturating_add(done as usize)
            })
            .max()
            .unwrap_or_default();
        let suggested_goal = (peak > 0)
            .then(|| peak.clamp(GOAL_MIN as usize, GOAL_MAX.min(capacity) as usize) as u32);

        let (mut current, mut suggested) = (0, 0);
        for (i, day) in days.iter_mut().enumerate() {
            let done = if i == 0 { today_reviewed } else { 0 };
            current = remaining(current, day.due, self.daily_goal, done);
            suggested = remaining(
                suggested,
                day.due,
                suggested_goal.unwrap_or(self.daily_goal),
                done,
            );
            day.current_backlog = current;
            day.suggested_backlog = suggested;
        }
        Ok(Forecast {
            minutes,
            seconds_per_review: SECONDS_PER_REVIEW,
            capacity,
            current_goal: self.daily_goal,
            suggested_goal,
            today_reviewed,
            overdue,
            days,
        })
    }

    pub fn apply_review_goal(
        &mut self,
        preview: &Forecast,
        ts: u64,
    ) -> Result<EchoStats, &'static str> {
        // Compare everything the learner saw under the same lock as the
        // write, including today's progress, the UTC date and all 14 buckets.
        let live = self.review_goal_forecast(preview.minutes, ts)?;
        if live != *preview {
            return Err(CHANGED);
        }
        let goal = live
            .suggested_goal
            .filter(|&goal| goal != self.daily_goal)
            .ok_or(CHANGED)?;
        self.set_goal_at(goal, ts).map_err(|_| "reviewGoalFailed")
    }
}

#[cfg(test)]
#[path = "review_planner/tests.rs"]
mod tests;
