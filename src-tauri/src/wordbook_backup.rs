//! A versioned, wordbook-only backup. The payload never includes translation
//! history, preferences, caches, file paths or the current undo receipt.
use super::super::{
    day_num, key, key_of_day_num, merge_entry, now, Entry, Lexicon, RatingState,
    ReviewEvent, StreakPrefix, StudyPlans, DAY, GOAL_MAX, GOAL_MIN, INTERVALS,
    MAX_BACKUP_BYTES, MAX_IMPORT_ENTRIES, MAX_SIGHTINGS, MAX_TAGS, MAX_TAG_LEN,
};
use serde::{Deserialize, Serialize};
use serde_json::value::{to_raw_value, RawValue};
use std::collections::{HashMap, HashSet};
use std::time::Instant;

const FORMAT: &str = "glance-wordbook-backup";
const VERSION: u32 = 1;
const LAST_SECOND: u64 = 253_402_300_799;

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Empty,
    Invalid,
    Version,
    Checksum,
    Limit,
    Changed,
    Save,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Merge,
    Replace,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope<'a> {
    format: &'a str,
    version: u32,
    checksum: String,
    #[serde(borrow)]
    payload: &'a RawValue,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    schema_version: u32,
    exported_at: u64,
    entries: Vec<Entry>,
    daily_goal: u32,
    daily_counts: HashMap<String, u32>,
    streak_prefix: Option<StreakPrefix>,
    best_streak: u32,
    review_events: Option<Vec<ReviewEvent>>,
    study_plans: StudyPlans,
}

#[derive(Debug, Serialize)]
pub struct Preview {
    pub version: u32,
    pub words: usize,
    pub local: usize,
    pub conflicts: usize,
    pub plans: usize,
    pub checksum: String,
    pub current: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Report {
    pub added: usize,
    pub updated: usize,
    pub removed: usize,
    pub total: usize,
}

// CRC-32/ISO-HDLC detects accidental damage to the exact UTF-8 payload.
// RawValue avoids reordering maps or rounding numbers before checking it.
fn checksum(bytes: &[u8]) -> String {
    let mut crc = u32::MAX;
    for byte in bytes {
        crc ^= u32::from(*byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xedb8_8320 & 0u32.wrapping_sub(crc & 1));
        }
    }
    format!("{:08x}", !crc)
}

impl Snapshot {
    fn merge_progress(&mut self, local: &Lexicon) {
        if local.entries.is_empty() && local.daily_counts.is_empty()
            && local.study_plans.is_empty() && local.daily_goal == super::super::DEFAULT_GOAL
            && local.review_events.as_ref().is_none_or(Vec::is_empty)
        {
            return;
        }
        self.daily_goal = local.daily_goal;
        self.best_streak = self.best_streak.max(local.best_streak);
        self.streak_prefix = self.streak_prefix.into_iter().chain(local.streak_prefix)
            .max_by_key(|p| (p.through, p.days));
        for (date, &count) in &local.daily_counts {
            let saved = self.daily_counts.entry(date.clone()).or_default();
            *saved = (*saved).max(count);
        }
        // Two genuine ratings can have identical timestamps and outcomes.
        // Union by multiplicity so restoring the same file twice is idempotent.
        if let Some(events) = &local.review_events {
            let combined = self.review_events.get_or_insert_with(Vec::new);
            let mut copies = HashMap::new();
            for event in combined.iter() {
                *copies.entry((event.ts, event.correct)).or_insert(0usize) += 1;
            }
            for event in events {
                let count = copies.entry((event.ts, event.correct)).or_default();
                if *count > 0 { *count -= 1; } else { combined.push(event.clone()); }
            }
            combined.sort_by_key(|event| event.ts);
            let mut per_day = HashMap::new();
            for event in combined {
                *per_day.entry(event.ts / DAY).or_insert(0u32) += 1;
            }
            for (date, count) in &mut self.daily_counts {
                if let Some(n) = day_num(date).and_then(|d| per_day.get(&(d as u64))) {
                    *count = (*count).max(*n);
                }
            }
        }
        self.study_plans.limits.extend(local.study_plans.limits.clone());
        let today = now() / DAY;
        let day = &mut self.study_plans.day;
        if day.utc_day != today {
            *day = local.study_plans.day.clone();
        } else if local.study_plans.day.utc_day == today {
            for (tag, usage) in &local.study_plans.day.counts {
                let saved = day.counts.entry(tag.clone()).or_default();
                saved.new_done = saved.new_done.max(usage.new_done);
                saved.review_done = saved.review_done.max(usage.review_done);
            }
        }
    }

    fn validate(&self) -> Result<(), Error> {
        if self.schema_version != crate::storage::CURRENT_SCHEMA_VERSION {
            return Err(Error::Version);
        }
        if self.entries.is_empty() {
            return Err(Error::Empty);
        }
        if self.entries.len() > MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        let valid_tag = |tag: &str| !tag.trim().is_empty() && tag.chars().count() <= MAX_TAG_LEN;
        let mut words = HashSet::with_capacity(self.entries.len());
        for e in &self.entries {
            let k = key(&e.word);
            if k.is_empty() || !words.insert(k) || e.word.chars().any(char::is_control)
                || e.stage as usize > INTERVALS.len()
                || !e.ease.is_finite() || !e.interval_days.is_finite() || e.interval_days < 0.0
                || [e.added, e.due, e.last_seen, e.mastered_at, e.last_forgot]
                    .iter().any(|&t| t > LAST_SECOND)
                || e.tags.len() > MAX_TAGS || e.tags.iter().any(|tag| !valid_tag(tag))
                || e.sightings.len() > MAX_SIGHTINGS || e.sightings.iter().any(|s| s.ts > LAST_SECOND)
            {
                return Err(Error::Invalid);
            }
        }
        if self.exported_at > LAST_SECOND || !(GOAL_MIN..=GOAL_MAX).contains(&self.daily_goal)
            || self.daily_counts.keys().any(|date| !day_num(date).is_some_and(|n| key_of_day_num(n) == *date))
            || self.streak_prefix.is_some_and(|p| !(-120..=2_932_896).contains(&p.through) || p.days == 0)
            || self.review_events.iter().flatten().any(|event| event.ts > LAST_SECOND)
            || self.study_plans.day.utc_day > LAST_SECOND / DAY
            || self.study_plans.day.counts.keys().any(|tag| !valid_tag(tag))
            || self.study_plans.limits.iter().any(|(tag, cap)| {
                !valid_tag(tag) || cap.new_limit > 999 || cap.review_limit > 999
            })
        {
            return Err(Error::Invalid);
        }
        Ok(())
    }

    fn encode(&self) -> Result<Vec<u8>, Error> {
        self.validate()?;
        let payload = to_raw_value(self).map_err(|_| Error::Invalid)?;
        let bytes = serde_json::to_vec(&Envelope {
            format: FORMAT, version: VERSION, checksum: checksum(payload.get().as_bytes()), payload: &payload,
        }).map_err(|_| Error::Invalid)?;
        if bytes.len() > MAX_BACKUP_BYTES { Err(Error::Limit) } else { Ok(bytes) }
    }

    fn decode(content: &str) -> Result<(Self, String), Error> {
        if content.len() > MAX_BACKUP_BYTES {
            return Err(Error::Limit);
        }
        let envelope: Envelope = serde_json::from_str(content).map_err(|_| Error::Invalid)?;
        if envelope.format != FORMAT {
            return Err(Error::Invalid);
        }
        if envelope.version != VERSION {
            return Err(Error::Version);
        }
        let payload = envelope.payload.get();
        if checksum(payload.as_bytes()) != envelope.checksum {
            return Err(Error::Checksum);
        }
        let snapshot: Self = serde_json::from_str(payload).map_err(|_| Error::Invalid)?;
        snapshot.validate()?;
        Ok((snapshot, envelope.checksum))
    }
}

impl Lexicon {
    pub fn backup_json(&self) -> Result<Vec<u8>, Error> {
        Snapshot {
            schema_version: crate::storage::CURRENT_SCHEMA_VERSION,
            exported_at: now(),
            entries: self.list(),
            daily_goal: self.daily_goal,
            daily_counts: self.daily_counts.clone(),
            best_streak: self.best_streak,
            streak_prefix: self.streak_prefix,
            review_events: self.review_events.clone(),
            study_plans: self.study_plans.clone(),
        }.encode()
    }

    // This digest stays in memory for the confirmation dialog. It includes
    // edits and ratings, which do not necessarily change word_revision.
    fn backup_revision(&self) -> Result<String, Error> {
        let data = self.snapshot(self.entries.values().collect());
        serde_json::to_vec(&data).map(|bytes| checksum(&bytes)).map_err(|_| Error::Invalid)
    }

    pub fn preview_backup(&self, content: &str) -> Result<Preview, Error> {
        let (snapshot, checksum) = Snapshot::decode(content)?;
        Ok(Preview {
            version: VERSION,
            words: snapshot.entries.len(),
            local: self.entries.len(),
            conflicts: snapshot.entries.iter().filter(|e| self.entries.contains_key(&key(&e.word))).count(),
            plans: snapshot.study_plans.limits.len(),
            checksum,
            current: self.backup_revision()?,
        })
    }

    pub fn restore_backup(
        &mut self, content: &str, mode: Mode, expected: &str, current: &str,
    ) -> Result<Report, Error> {
        let (mut incoming, verified) = Snapshot::decode(content)?;
        if verified != expected || self.backup_revision()? != current {
            return Err(Error::Changed);
        }
        let merge = mode == Mode::Merge;
        let mut entries = if merge { self.entries.clone() } else { HashMap::new() };
        let mut added = 0;
        let mut updated = 0;
        for entry in incoming.entries.drain(..) {
            let k = key(&entry.word);
            if self.entries.contains_key(&k) { updated += 1; } else { added += 1; }
            if let Some(local) = entries.get_mut(&k) {
                // Keep the full rating state together, including wrong-book
                // counters. Local scheduling wins a tie.
                let rating = RatingState::capture(if entry.reviews > local.reviews { &entry } else { local });
                merge_entry(local, entry);
                rating.restore(local);
            } else {
                entries.insert(k, entry);
            }
        }
        if entries.len() > MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        if merge {
            incoming.merge_progress(self);
        }
        // Stage all derived state too. A failed atomic write leaves the old
        // in-memory book, pending encounters and undo receipt untouched.
        let mut next = Lexicon {
            entries, path: self.path.clone(), persist: self.persist,
            word_revision: self.word_revision, grade_revision: self.grade_revision,
            daily_goal: incoming.daily_goal, daily_counts: incoming.daily_counts,
            best_streak: incoming.best_streak, streak_prefix: incoming.streak_prefix,
            review_events: incoming.review_events, study_plans: incoming.study_plans,
            ..Default::default()
        };
        next.rebuild_index();
        if merge {
            let t = now();
            next.best_streak = next.best_streak_at((t / DAY) as i64, next.progress_at(t).current_streak);
        }
        let report = Report {
            added, updated, total: next.entries.len(),
            removed: if merge { 0 } else { self.entries.len() - updated },
        };
        next.save_with(&[]).map_err(|_| Error::Save)?;
        next.last_flushed = Some(Instant::now());
        *self = next;
        Ok(report)
    }
}
