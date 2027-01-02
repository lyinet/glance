//! Local achievements. The article reader sends only a content fingerprint.
//! A badge records when its milestone was first observed; the current counters
//! still follow the calendar, the active Wordbook and completed dictations.
use super::Lexicon;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::io::ErrorKind;
use std::path::Path;

const LOAD: &str = "achievementLoadFailed";
const SAVE: &str = "achievementSaveFailed";
const VERSION: u32 = 1;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "lowercase")]
enum Category {
    Streak,
    Mastery,
    Dictation,
    Reading,
}

impl Category {
    fn targets(self) -> [usize; 4] {
        match self {
            Self::Streak => [1, 3, 7, 30],
            Self::Mastery => [1, 10, 50, 100],
            Self::Dictation => [1, 5, 10, 20],
            Self::Reading => [1, 5, 10, 25],
        }
    }
}

#[derive(Serialize, Deserialize)]
struct Record {
    schema_version: u32,
    articles: BTreeSet<String>,
    unlocked: BTreeMap<Category, BTreeMap<usize, u64>>,
}

#[derive(Debug, Serialize)]
pub struct Wall {
    current_streak: u32,
    groups: [Group; 4],
}

#[derive(Debug, Serialize)]
struct Group {
    kind: Category,
    value: usize,
    badges: [Badge; 4],
}

#[derive(Debug, Serialize)]
struct Badge {
    target: usize,
    progress: usize,
    unlocked_at: Option<u64>,
    fresh: bool,
}

fn valid_article(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

impl Record {
    fn load(path: &Path) -> Result<Self, &'static str> {
        let bytes = match std::fs::read(path) {
            Ok(bytes) => bytes,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                return Ok(Self {
                    schema_version: VERSION,
                    articles: BTreeSet::new(),
                    unlocked: BTreeMap::new(),
                })
            }
            Err(_) => return Err(LOAD),
        };
        // Never silently reset an unreadable or newer ledger on a background refresh.
        let record: Self = serde_json::from_slice(&bytes).map_err(|_| LOAD)?;
        if record.schema_version != VERSION
            || !record.articles.iter().all(|id| valid_article(id))
            || record
                .unlocked
                .iter()
                .any(|(kind, times)| times.keys().any(|goal| !kind.targets().contains(goal)))
        {
            return Err(LOAD);
        }
        Ok(record)
    }

    fn group(&mut self, kind: Category, value: usize, ts: u64) -> Group {
        let times = self.unlocked.entry(kind).or_default();
        let badges = kind.targets().map(|target| {
            let fresh = value >= target && !times.contains_key(&target);
            if fresh {
                times.insert(target, ts);
            }
            let unlocked_at = times.get(&target).copied();
            Badge {
                target,
                progress: if unlocked_at.is_some() { target } else { value },
                unlocked_at,
                fresh,
            }
        });
        Group {
            kind,
            value,
            badges,
        }
    }
}

impl Lexicon {
    pub fn achievement_wall(&self, articles: Vec<String>, ts: u64) -> Result<Wall, &'static str> {
        if !articles.iter().all(|id| valid_article(id)) {
            return Err("achievementArticleFailed");
        }
        let path = self.path.with_file_name("achievements.json");
        let mut record = Record::load(&path)?;
        let before = record.articles.len();
        record.articles.extend(articles);
        let finished = record.articles.len();
        let calendar = self.check_in_calendar(None, ts).map_err(|_| LOAD)?;
        let mastered = self
            .entries
            .values()
            .filter(|e| !e.archived && e.mastered())
            .count();
        let groups = [
            record.group(Category::Streak, calendar.best as usize, ts),
            record.group(Category::Mastery, mastered, ts),
            record.group(Category::Dictation, self.best_dictation_round(ts), ts),
            record.group(Category::Reading, finished, ts),
        ];
        // Commit the article IDs and all crossed thresholds together. A failed
        // write leaves the previous ledger and the next attempt's notices intact.
        if before != finished || groups.iter().any(|g| g.badges.iter().any(|b| b.fresh)) {
            let bytes = serde_json::to_vec(&record).map_err(|_| SAVE)?;
            crate::storage::atomic_write(&path, &bytes, true).map_err(|_| SAVE)?;
        }
        Ok(Wall {
            current_streak: calendar.current,
            groups,
        })
    }
}

#[cfg(test)]
#[path = "achievements/tests.rs"]
mod tests;
