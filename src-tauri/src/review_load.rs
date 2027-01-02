//! UTC workload for Home and Stats. Count only the next scheduled appearance
//! of each active word. The forecast never simulates hypothetical grades.
use super::{
    day_key, now, Entry, ForecastDay, Lexicon, TagLimits, TagPlanProgress, DAY, FORECAST_DAYS,
};
use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Default)]
struct Demand {
    new: usize,
    review: usize,
}

impl Demand {
    fn add(&mut self, e: &Entry) {
        if e.is_new() {
            self.new += 1;
        } else {
            self.review += 1;
        }
    }

    fn limits(&self, goal: u32) -> TagLimits {
        // Reserve at least one review slot even in a new-only book, so
        // introducing words cannot prevent their next review.
        let reserve = self.review.div_ceil(FORECAST_DAYS).max(1);
        let new_limit = self
            .new
            .div_ceil(FORECAST_DAYS)
            .min((goal as usize).saturating_sub(reserve)) as u32;
        TagLimits {
            new_limit,
            review_limit: goal - new_limit,
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct Summary {
    overloaded: Vec<usize>,
    suggested: Option<TagLimits>,
    by_tag: BTreeMap<String, TagLimits>,
}

#[derive(Debug, Serialize)]
pub struct HomeForecast {
    total: usize,
    daily_goal: u32,
    forecast: [ForecastDay; FORECAST_DAYS],
    workload: Summary,
}

#[derive(Default)]
pub(super) struct LoadBuilder {
    today: u64,
    days: [usize; FORECAST_DAYS],
    all: Demand,
    tags: BTreeMap<String, Demand>,
}

pub(super) fn due_offset(e: &Entry, today: u64) -> Option<usize> {
    if e.archived || e.mastered() {
        return None;
    }
    let offset = (e.due / DAY).saturating_sub(today);
    (offset < FORECAST_DAYS as u64).then_some(offset as usize)
}

impl LoadBuilder {
    pub(super) fn new(t: u64) -> Self {
        Self {
            today: t / DAY,
            ..Self::default()
        }
    }

    pub(super) fn tally(&mut self, e: &Entry, normalized_tags: &[String]) {
        let Some(offset) = due_offset(e, self.today) else {
            return;
        };
        self.days[offset] += 1;
        self.all.add(e);
        for tag in normalized_tags {
            self.tags.entry(tag.clone()).or_default().add(e);
        }
    }

    pub(super) fn finish(self, total: usize, goal: u32) -> HomeForecast {
        let start = self.today * DAY;
        HomeForecast {
            total,
            daily_goal: goal,
            forecast: std::array::from_fn(|i| ForecastDay {
                date: day_key(start.saturating_add(i as u64 * DAY)),
                due: self.days[i],
            }),
            workload: Summary {
                overloaded: (0..FORECAST_DAYS)
                    .filter(|&i| self.days[i] > goal as usize)
                    .collect(),
                suggested: (self.all.new + self.all.review > 0).then(|| self.all.limits(goal)),
                by_tag: self
                    .tags
                    .into_iter()
                    .map(|(tag, demand)| (tag, demand.limits(goal)))
                    .collect(),
            },
        }
    }
}

impl HomeForecast {
    pub(super) fn into_stats(self) -> ([ForecastDay; FORECAST_DAYS], Summary) {
        (self.forecast, self.workload)
    }
}

impl Lexicon {
    pub fn review_workload(&self) -> HomeForecast {
        self.review_workload_at(now())
    }

    fn review_workload_at(&self, t: u64) -> HomeForecast {
        // Home needs neither the weak queue nor the per-tag breakdown.
        let mut load = LoadBuilder::new(t);
        for e in self.entries.values() {
            load.tally(e, &[]);
        }
        load.finish(self.entries.len(), self.daily_goal)
    }

    pub fn apply_load_suggestion(
        &mut self,
        tag: String,
        date: String,
        limits: TagLimits,
        previous: Option<TagLimits>,
    ) -> Result<Vec<TagPlanProgress>, &'static str> {
        let t = now();
        if day_key(t) != date || self.study_plans.limits.get(&tag).copied() != previous {
            return Err("loadChanged");
        }
        // Recheck under the same wordbook lock as the actual write. A plan,
        // goal or queue may have changed since Stats was opened.
        let mut demand = Demand::default();
        for e in self.entries.values() {
            if due_offset(e, t / DAY).is_some() && e.matches_queue_tag(Some(&tag)) {
                demand.add(e);
            }
        }
        if demand.new + demand.review == 0 || demand.limits(self.daily_goal) != limits {
            return Err("loadChanged");
        }
        self.set_tag_plan(tag, Some(limits))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn add(book: &mut Lexicon, n: usize, due: u64, fresh: bool, tags: &[&str]) {
        for _ in 0..n {
            let word = format!("demo {}", book.entries.len());
            book.entries.insert(
                word.clone(),
                Entry {
                    word,
                    due,
                    reviews: u32::from(!fresh),
                    tags: tags.iter().map(|t| t.to_string()).collect(),
                    ..Default::default()
                },
            );
        }
    }

    #[test]
    fn load_empty_and_inactive_have_no_recommendation_or_overload() {
        let mut book = Lexicon::default();
        let empty = book.review_workload_at(0);
        assert_eq!(empty.total, 0);
        assert!(empty.workload.suggested.is_none());
        assert_eq!(empty.forecast.map(|day| day.due), [0; 14]);
        add(&mut book, 1, 0, false, &["past"]);
        book.entries.get_mut("demo 0").unwrap().archived = true;
        add(&mut book, 1, 0, false, &["past"]);
        book.entries.get_mut("demo 1").unwrap().stage = super::super::INTERVALS.len() as u8;
        add(&mut book, 20, 14 * DAY, true, &["future"]);
        let stats = book.vocabulary_stats_at(0);
        assert!(stats.workload.overloaded.is_empty());
        assert!(stats.workload.by_tag.is_empty());
        assert_eq!(stats.workload.suggested, None);
    }

    #[test]
    fn load_boundary_peak_and_tag_advice_agree_on_home_and_stats() {
        let start = 20_000 * DAY;
        let t = start + DAY - 1;
        let mut book = Lexicon {
            daily_goal: 5,
            ..Default::default()
        };
        add(&mut book, 3, 0, false, &["travel"]);
        add(&mut book, 2, t, true, &["Water", " water ", "travel"]);
        add(&mut book, 6, t + 1, true, &["water"]);
        add(&mut book, 7, start + 14 * DAY - 1, true, &["water"]);
        add(&mut book, 15, start + 14 * DAY, true, &["water"]);
        let home = book.review_workload_at(t);
        let stats = book.vocabulary_stats_at(t);
        assert_eq!(
            home.forecast.each_ref().map(|d| d.due),
            [5, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 7]
        );
        assert_eq!(
            serde_json::to_value(&home.forecast).unwrap(),
            serde_json::to_value(&stats.forecast).unwrap()
        );
        assert_eq!(home.workload.overloaded, [1, 13]);
        assert_eq!(home.workload.overloaded, stats.workload.overloaded);
        assert_eq!(home.workload.suggested, stats.workload.suggested);
        assert_eq!(
            stats.workload.suggested,
            Some(TagLimits {
                new_limit: 2,
                review_limit: 3
            })
        );
        assert_eq!(
            stats.workload.by_tag["travel"],
            TagLimits {
                new_limit: 1,
                review_limit: 4
            }
        );
        assert_eq!(
            stats.workload.by_tag["water"],
            TagLimits {
                new_limit: 2,
                review_limit: 3
            }
        );
        assert!(home.workload.by_tag.is_empty());
        let next = book.review_workload_at(t + 1);
        assert_eq!(next.forecast[0].due, 11);
        assert_eq!(next.workload.overloaded, [0, 12, 13]);
    }

    #[test]
    fn load_advice_prioritizes_reviews_including_automatic_echoes() {
        let mut book = Lexicon {
            daily_goal: 5,
            ..Default::default()
        };
        add(&mut book, 80, 0, true, &["demo"]);
        assert_eq!(
            book.review_workload_at(0).workload.suggested,
            Some(TagLimits {
                new_limit: 4,
                review_limit: 1
            })
        );
        add(&mut book, 56, 0, false, &["demo"]);
        assert_eq!(
            book.review_workload_at(0).workload.suggested,
            Some(TagLimits {
                new_limit: 1,
                review_limit: 4
            })
        );
        book.entries.get_mut("demo 1").unwrap().echoes = 1;
        assert_eq!(
            book.review_workload_at(0).workload.suggested,
            Some(TagLimits {
                new_limit: 0,
                review_limit: 5
            })
        );
    }

    #[test]
    fn load_apply_checks_day_existing_plan_and_live_demand_then_persists_both_limits() {
        let dir = std::env::temp_dir().join(format!("load-test-{}-{}", std::process::id(), now()));
        std::fs::create_dir(&dir).unwrap();
        let mut book = Lexicon::for_test(&dir);
        add(&mut book, 1, 0, true, &["water"]);
        let date = day_key(now());
        let first = book.vocabulary_stats().workload.by_tag["water"];
        let apply = |b: &mut Lexicon, d: &str, limits, prev| {
            b.apply_load_suggestion("water".into(), d.into(), limits, prev)
        };
        assert_eq!(
            apply(&mut book, "1970-01-01", first, None).unwrap_err(),
            "loadChanged"
        );
        let original = TagLimits {
            new_limit: 7,
            review_limit: 0,
        };
        book.set_tag_plan("water".into(), Some(original)).unwrap();
        assert_eq!(
            apply(&mut book, &date, first, None).unwrap_err(),
            "loadChanged"
        );
        add(&mut book, 14, 0, true, &["water"]);
        assert_eq!(
            apply(&mut book, &date, first, Some(original)).unwrap_err(),
            "loadChanged"
        );
        let fresh = book.vocabulary_stats().workload.by_tag["water"];
        let path = book.path.clone();
        book.path = path.join("blocked.json");
        assert_eq!(
            apply(&mut book, &date, fresh, Some(original)).unwrap_err(),
            "planSaveFailed"
        );
        assert_eq!(book.tag_plans()[0].limits, original);
        book.path = path;
        let saved = apply(&mut book, &date, fresh, Some(original)).unwrap();
        assert_eq!(
            saved[0].limits,
            TagLimits {
                new_limit: 2,
                review_limit: 13
            }
        );
        assert_eq!(Lexicon::for_test(&dir).tag_plans()[0].limits, fresh);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
