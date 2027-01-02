//! Local wall-clock scheduling. A forecast bucket is never a delivery count:
//! it includes words that will only become due later in the UTC day.
use super::{key_of_day_num, Lexicon, DAY};
use crate::storage::{atomic_write, load_versioned_json_or_backup, CURRENT_SCHEMA_VERSION};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const MINUTES: u16 = 24 * 60;
const INVALID: &str = "reminderInvalid";
const WRITE_ERROR: &str = "reminderSaveFailed";

#[derive(Clone, Copy)]
pub struct Clock {
    ts: u64,
    day: i64,
    minute: u16,
}

impl Clock {
    pub fn new(ts: u64, offset: i64) -> Self {
        let local = (ts as i64).saturating_add(offset);
        Self {
            ts,
            day: local.div_euclid(DAY as i64),
            minute: (local.rem_euclid(DAY as i64) / 60) as u16,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    enabled: bool,
    minute: u16,
    quiet: bool,
    quiet_start: u16,
    quiet_end: u16,
    threshold: u16,
}

impl Default for Plan {
    fn default() -> Self {
        Self {
            enabled: false,
            minute: 9 * 60,
            quiet: true,
            quiet_start: 22 * 60,
            quiet_end: 7 * 60,
            threshold: 5,
        }
    }
}

impl Plan {
    fn validate(self) -> Result<(), &'static str> {
        if self.minute >= MINUTES
            || self.quiet_start >= MINUTES
            || self.quiet_end >= MINUTES
            || (self.quiet && self.quiet_start == self.quiet_end)
            || !(1..=9999).contains(&self.threshold)
        {
            return Err(INVALID);
        }
        Ok(())
    }

    // Half-open quiet intervals. The end minute can itself deliver a reminder.
    fn silent(self, minute: u16) -> bool {
        self.quiet
            && if self.quiet_start < self.quiet_end {
                (self.quiet_start..self.quiet_end).contains(&minute)
            } else {
                minute >= self.quiet_start || minute < self.quiet_end
            }
    }

    fn effective(self) -> u16 {
        if self.silent(self.minute) {
            self.quiet_end
        } else {
            self.minute
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Status {
    Off,
    Sent,
    Tomorrow,
    Quiet,
    Waiting,
    Below,
    Ready,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
struct Record {
    schema_version: u32,
    plan: Plan,
    first_day: i64,
    last_day: Option<i64>,
}

impl Default for Record {
    fn default() -> Self {
        Self {
            schema_version: CURRENT_SCHEMA_VERSION,
            plan: Plan::default(),
            first_day: 0,
            last_day: None,
        }
    }
}

impl Record {
    fn with_plan(self, plan: Plan, clock: Clock) -> Result<Self, &'static str> {
        plan.validate()?;
        // A new 23:00 plan deferred to 07:00 must not fire this afternoon.
        // Threshold-only edits must not postpone an already pending morning.
        let reschedule = !self.plan.enabled
            || self.plan.minute != plan.minute
            || self.plan.effective() != plan.effective();
        let first_day = if reschedule {
            clock.day + i64::from(plan.effective() < plan.minute)
        } else {
            self.first_day
        };
        Ok(Self {
            plan,
            first_day,
            ..self
        })
    }

    fn status(&self, clock: Clock, due: usize) -> Status {
        if !self.plan.enabled {
            Status::Off
        } else if self.last_day.is_some_and(|day| day >= clock.day) {
            Status::Sent
        } else if clock.day < self.first_day {
            Status::Tomorrow
        } else if self.plan.silent(clock.minute) {
            Status::Quiet
        } else if clock.minute < self.plan.effective() {
            Status::Waiting
        } else if due < usize::from(self.plan.threshold) {
            Status::Below
        } else {
            Status::Ready
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct Notice {
    pub due: usize,
    pub goal: u32,
}

#[derive(Debug, Serialize)]
pub struct Preview {
    plan: Plan,
    local_date: String,
    effective_minute: u16,
    status: Status,
    #[serde(flatten)]
    load: Notice,
}

pub struct Store {
    path: PathBuf,
    record: Record,
}

impl Store {
    pub fn load() -> Self {
        Self::load_at(super::path().with_file_name("review-reminders.json"))
    }

    pub(crate) fn load_at(path: PathBuf) -> Self {
        let (mut record, _) = load_versioned_json_or_backup(&path, |bytes| {
            let value = serde_json::from_slice::<Record>(bytes)?;
            value.plan.validate().map_err(serde::de::Error::custom)?;
            Ok(value)
        });
        // Never schedule or rewrite an unfamiliar file in the background.
        if record.schema_version != CURRENT_SCHEMA_VERSION {
            record = Record::default();
        }
        Self { path, record }
    }

    pub fn enabled(&self) -> bool {
        self.record.plan.enabled
    }

    fn write(&mut self, next: Record) -> Result<(), &'static str> {
        let bytes = serde_json::to_vec(&next).map_err(|_| WRITE_ERROR)?;
        atomic_write(&self.path, &bytes, true).map_err(|_| WRITE_ERROR)?;
        self.record = next;
        Ok(())
    }

    pub fn preview(
        &self,
        draft: Option<Plan>,
        clock: Clock,
        book: &mut Lexicon,
    ) -> Result<Preview, &'static str> {
        let record = match draft {
            Some(plan) => self.record.with_plan(plan, clock)?,
            None => self.record,
        };
        let due = book.due_count_at(clock.ts);
        Ok(Preview {
            plan: record.plan,
            local_date: key_of_day_num(clock.day),
            effective_minute: record.plan.effective(),
            status: record.status(clock, due),
            load: Notice {
                due,
                goal: book.daily_goal,
            },
        })
    }

    pub fn save(&mut self, plan: Plan, clock: Clock) -> Result<(), &'static str> {
        self.write(self.record.with_plan(plan, clock)?)
    }

    // Persist the day before publishing, including across restarts, sleep and
    // repeated wall-clock minutes during the fall daylight saving transition.
    pub fn poll(
        &mut self,
        clock: Clock,
        book: &mut Lexicon,
    ) -> Result<Option<Notice>, &'static str> {
        if self.record.status(clock, 0) != Status::Below {
            return Ok(None);
        }
        let due = book.due_count_at(clock.ts);
        if self.record.status(clock, due) != Status::Ready {
            return Ok(None);
        }
        self.write(Record {
            last_day: Some(clock.day),
            ..self.record
        })?;
        Ok(Some(Notice {
            due,
            goal: book.daily_goal,
        }))
    }
}

#[cfg(test)]
#[path = "review_reminder/tests.rs"]
mod tests;
