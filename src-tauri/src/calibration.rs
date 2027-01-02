//! Personal interval estimates from observed gaps, with a forward-only schedule.
use super::{
    key, key_of_day_num, next_schedule, now, Entry, Lexicon, ReviewGrade, DAY, INTERVAL_CAP,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[cfg(test)]
#[path = "calibration/tests.rs"]
mod tests;

const MIN: u8 = 80;
const MAX: u8 = 120;
const TARGET: i32 = 85;
const MIN_SAMPLES: usize = 20;
const BAND_MIN: usize = 5;
const DAYS: usize = 7;

pub(super) fn validated_percent(value: u8) -> u8 {
    if (MIN..=MAX).contains(&value) {
        value
    } else {
        100
    }
}

// Preserve the normal ease adjustment, early-practice rules and lapse handling.
pub(super) fn schedule(e: &Entry, grade: ReviewGrade, percent: u8) -> (f32, f32) {
    let (ease, days) = next_schedule(e, grade);
    if percent == 100 || !matches!(grade, ReviewGrade::Good | ReviewGrade::Easy) {
        return (ease, days);
    }
    (
        ease,
        (days * (f32::from(percent) / 100.0)).clamp(1.0, INTERVAL_CAP),
    )
}

#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Band {
    correct: usize,
    total: usize,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Load {
    date: String,
    current: usize,
    suggested: usize,
    reset: usize,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    current: u8,
    suggested: Option<u8>,
    bands: [Band; 5],
    days: [Load; DAYS],
}

fn observe(bands: &mut [Band; 5], gap: u64, correct: bool) {
    let index = match gap / DAY {
        0 => return, // Exclude immediate retries and first grades.
        1..=2 => 0,
        3..=6 => 1,
        7..=13 => 2,
        14..=29 => 3,
        _ => 4,
    };
    bands[index].total += 1;
    bands[index].correct += usize::from(correct);
}

fn recommend(bands: &[Band; 5]) -> Option<u8> {
    let total: usize = bands.iter().map(|b| b.total).sum();
    if total < MIN_SAMPLES || bands.iter().filter(|b| b.total >= BAND_MIN).count() < 2 {
        return None;
    }
    // Absolute adjustment around the default, never compound on repeated Apply.
    let correct: usize = bands.iter().map(|b| b.correct).sum();
    let rate = (100.0 * correct as f64 / total as f64).round() as i32;
    Some((100 + 2 * (rate - TARGET)).clamp(MIN.into(), MAX.into()) as u8)
}

impl Lexicon {
    fn retention_samples(&self, t: u64) -> [Band; 5] {
        let mut bands = Default::default();
        let mut tracked_from = u64::MAX;
        for event in self
            .review_events
            .iter()
            .flatten()
            .filter(|event| event.ts <= t)
        {
            if let Some(gap) = event.elapsed_secs {
                tracked_from = tracked_from.min(event.ts);
                if gap < event.ts {
                    observe(&mut bands, gap, event.correct);
                }
            }
        }
        // Legacy global grades have no card identity. The retained dictation
        // sessions do, so pair same-word answers only before gap tracking began.
        let mut prior = HashMap::new();
        let mut legacy: Vec<_> = self
            .dictations
            .iter()
            .flat_map(|session| session.graded_words())
            .filter(|(ts, _, _)| *ts > 0 && *ts <= t && *ts < tracked_from)
            .collect();
        legacy.sort_by_key(|row| row.0);
        for (ts, word, correct) in legacy {
            if let Some(previous) = prior.insert(key(word), ts) {
                observe(&mut bands, ts - previous, correct);
            }
        }
        bands
    }

    // Assume every due card is graded Good when due, overdue cards now.
    // Existing due dates are never moved. Simulate only schedule fields.
    fn projected_load(&self, t: u64, percent: u8) -> [usize; DAYS] {
        let mut load = [0; DAYS];
        let today = t / DAY;
        for e in self.entries.values() {
            if e.archived || e.mastered() || e.due / DAY >= today + DAYS as u64 {
                continue;
            }
            let mut card = Entry {
                reviews: e.reviews,
                ease: e.ease,
                interval_days: e.interval_days,
                stage: e.stage,
                ..Default::default()
            };
            let mut at = e.due.max(t);
            while at / DAY < today + DAYS as u64 {
                load[(at / DAY - today) as usize] += 1;
                let (ease, days) = schedule(&card, ReviewGrade::Good, percent);
                card.ease = ease;
                card.interval_days = days;
                card.reviews = card.reviews.saturating_add(1);
                card.stage = super::stage_from_interval(days);
                if card.mastered() {
                    break;
                }
                at += (days * DAY as f32) as u64;
            }
        }
        load
    }

    fn calibration_at(&self, t: u64) -> Snapshot {
        let bands = self.retention_samples(t);
        let current = self.interval_percent;
        let suggested = recommend(&bands);
        let before = self.projected_load(t, current);
        let reset = if current == 100 {
            before
        } else {
            self.projected_load(t, 100)
        };
        let after = match suggested {
            None => before,
            Some(100) => reset,
            Some(n) if n == current => before,
            Some(n) => self.projected_load(t, n),
        };
        let days = std::array::from_fn(|i| Load {
            date: key_of_day_num((t / DAY) as i64 + i as i64),
            current: before[i],
            suggested: after[i],
            reset: reset[i],
        });
        Snapshot {
            current,
            suggested,
            bands,
            days,
        }
    }

    pub fn review_calibration(&self) -> Snapshot {
        self.calibration_at(now())
    }

    pub fn set_review_calibration(
        &mut self,
        expected: Snapshot,
        reset: bool,
    ) -> Result<Snapshot, &'static str> {
        let t = now();
        let live = self.calibration_at(t);
        if live != expected {
            return Err("calibrationChanged");
        }
        let next = if reset {
            100
        } else {
            live.suggested.ok_or("calibrationInsufficient")?
        };
        if next == live.current {
            return Ok(live);
        }
        self.interval_percent = next;
        if self.save_review(None).is_err() {
            self.interval_percent = live.current;
            return Err("calibrationSaveFailed");
        }
        Ok(self.calibration_at(t))
    }
}
