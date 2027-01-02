//! Read-only mastery and risk buckets from the same UTC snapshot as review load.
use super::{key_of_day_num, Entry, DAY, REPEAT_MIN_MISSES};
use serde::Serialize;

// Both the read-only forecast and the backlog scheduler use this rule.
pub(super) fn high_risk(e: &Entry) -> bool {
    e.miss_streak >= REPEAT_MIN_MISSES || (e.reviews >= 2 && e.lapses > e.reviews / 2)
}

#[derive(Default, Debug, Serialize)]
struct RiskDay {
    date: String,
    due: usize,
    risk: usize,
}

#[derive(Default, Debug, Serialize)]
pub struct Snapshot {
    // Stages 0, 1–2, 3–5, 6–7 and mastered. Archived words are separate.
    bands: [usize; 5],
    days: [RiskDay; 30],
}

pub(super) fn mastery_band(stage: u8) -> usize {
    match stage {
        0 => 0,
        1..=2 => 1,
        3..=5 => 2,
        6..=7 => 3,
        _ => 4,
    }
}

impl Snapshot {
    pub(super) fn new(today: u64) -> Self {
        Self {
            days: std::array::from_fn(|i| RiskDay {
                date: key_of_day_num(today as i64 + i as i64),
                ..Default::default()
            }),
            ..Default::default()
        }
    }

    pub(super) fn tally(&mut self, e: &Entry, today: u64) {
        if e.archived {
            return;
        }
        self.bands[mastery_band(e.stage)] += 1;
        if e.mastered() {
            return;
        }
        let offset = (e.due / DAY).saturating_sub(today);
        if offset >= self.days.len() as u64 {
            return;
        }
        let day = &mut self.days[offset as usize];
        day.due += 1;
        // A transparent heuristic, not a calibrated probability. The historical
        // rule also works on legacy books without per-word streaks.
        day.risk += usize::from(high_risk(e));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::Lexicon;

    #[test]
    fn empty_and_legacy_history_use_only_known_evidence() {
        let mut book = Lexicon::default();
        let empty = book.vocabulary_stats_at(0).retention;
        assert_eq!(empty.bands, [0; 5]);
        assert!(empty.days.iter().all(|d| d.due == 0 && d.risk == 0));
        for (word, reviews, lapses) in [
            ("new", 0, 0),
            ("once", 1, 1),
            ("half", 4, 2),
            ("often", 3, 2),
        ] {
            let e = serde_json::from_value(serde_json::json!({
                "word": word, "reviews": reviews, "lapses": lapses
            }))
            .unwrap();
            book.entries.insert(word.into(), e);
        }
        let snap = book.vocabulary_stats_at(DAY).retention;
        assert_eq!(snap.bands, [4, 0, 0, 0, 0]);
        assert_eq!((snap.days[0].due, snap.days[0].risk), (4, 1));
    }

    #[test]
    fn bands_and_forecast_partition_once_across_windows_without_mutations() {
        let mut book = Lexicon::default();
        let start = 20_453 * DAY; // 2025-12-31 UTC
        for (i, offset) in [-5, 0, 6, 7, 13, 14, 29, 30, 1, 2].into_iter().enumerate() {
            let word = format!("word{i}");
            book.entries.insert(
                word.clone(),
                Entry {
                    word,
                    stage: i as u8,
                    archived: i == 9,
                    reviews: 12,
                    lapses: 2,
                    miss_streak: 2,
                    due: start.checked_add_signed(offset * DAY as i64).unwrap() + DAY - 1,
                    tags: vec!["a".into(), "b".into()],
                    ..Entry::default()
                },
            );
        }
        let before = book.entries.clone();
        let stats = book.vocabulary_stats_at(start + 1);
        let snap = stats.retention;
        assert_eq!(snap.bands, [1, 2, 3, 2, 1]);
        assert_eq!(snap.days[0].date, "2025-12-31");
        assert_eq!(snap.days[1].date, "2026-01-01");
        assert_eq!(snap.days[0].risk, 2);
        for (length, expected) in [(7, 3), (14, 5), (30, 7)] {
            assert_eq!(
                snap.days[..length].iter().map(|d| d.risk).sum::<usize>(),
                expected
            );
        }
        for (risk, load) in snap.days.iter().zip(stats.forecast) {
            assert_eq!((&risk.date, risk.due), (&load.date, load.due));
        }
        assert_eq!(book.entries, before);
        assert!(book.daily_counts.is_empty());
    }
}
