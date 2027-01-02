//! A versioned, wordbook-only backup. The payload never includes translation
//! history, preferences, caches, file paths or the current undo receipt.
use super::super::{
    day_num, key, key_of_day_num, now, Entry, Lexicon, ReviewEvent, StreakPrefix, StudyPlans, DAY,
    GOAL_MAX, GOAL_MIN, INTERVALS, MAX_BACKUP_BYTES, MAX_IMPORT_ENTRIES, MAX_SIGHTINGS, MAX_TAGS,
    MAX_TAG_LEN,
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
    Skip,
    Overwrite,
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
    pub plan_conflicts: usize,
    pub goal: u32,
    pub local_goal: u32,
    pub skip_goal: u32,
    pub checksum: String,
    pub current: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Report {
    pub added: usize,
    pub updated: usize,
    pub skipped: usize,
    pub plans_applied: usize,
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
    fn fresh(local: &Lexicon) -> bool {
        local.entries.is_empty()
            && local.daily_counts.is_empty()
            && local.study_plans.is_empty()
            && local.daily_goal == super::super::DEFAULT_GOAL
            && local.review_events.as_ref().is_none_or(Vec::is_empty)
            && local.best_streak == 0
            && local.streak_prefix.is_none()
    }

    fn merge_progress(&mut self, local: &Lexicon, mode: Mode) {
        if Self::fresh(local) {
            return;
        }
        if mode == Mode::Skip {
            self.daily_goal = local.daily_goal;
        }
        self.best_streak = self.best_streak.max(local.best_streak);
        self.streak_prefix = self
            .streak_prefix
            .into_iter()
            .chain(local.streak_prefix)
            .max_by_key(|p| (p.through, p.days));
        for (date, &count) in &local.daily_counts {
            let saved = self.daily_counts.entry(date.clone()).or_default();
            *saved = (*saved).max(count);
        }
        // Two genuine ratings can have identical timestamps and outcomes.
        // Union by multiplicity so restoring the same file twice is idempotent.
        if let Some(events) = &local.review_events {
            let combined = self.review_events.get_or_insert_with(Vec::new);
            // Pair matching occurrences in saved order. An old backup may
            // lack classifications that are still known on this device.
            let mut copies = HashMap::<_, Vec<usize>>::new();
            for (i, event) in combined.iter().enumerate().rev() {
                copies.entry((event.ts, event.correct)).or_default().push(i);
            }
            for event in events {
                if let Some(i) = copies
                    .get_mut(&(event.ts, event.correct))
                    .and_then(Vec::pop)
                {
                    combined[i].new_word = combined[i].new_word.or(event.new_word);
                    combined[i].elapsed_secs = combined[i].elapsed_secs.or(event.elapsed_secs);
                } else {
                    combined.push(event.clone());
                }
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
        for (tag, &limits) in &local.study_plans.limits {
            if mode == Mode::Skip {
                self.study_plans.limits.insert(tag.clone(), limits);
            } else {
                self.study_plans.limits.entry(tag.clone()).or_insert(limits);
            }
        }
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
            if k.is_empty()
                || !words.insert(k)
                || e.word.chars().any(char::is_control)
                || e.stage as usize > INTERVALS.len()
                || !e.ease.is_finite()
                || !e.interval_days.is_finite()
                || e.interval_days < 0.0
                || [e.added, e.due, e.last_seen, e.mastered_at, e.last_forgot]
                    .iter()
                    .any(|&t| t > LAST_SECOND)
                || e.tags.len() > MAX_TAGS
                || e.tags.iter().any(|tag| !valid_tag(tag))
                || e.sightings.len() > MAX_SIGHTINGS
                || e.sightings.iter().any(|s| s.ts > LAST_SECOND)
            {
                return Err(Error::Invalid);
            }
        }
        if self.exported_at > LAST_SECOND
            || !(GOAL_MIN..=GOAL_MAX).contains(&self.daily_goal)
            || self
                .daily_counts
                .keys()
                .any(|date| !day_num(date).is_some_and(|n| key_of_day_num(n) == *date))
            || self
                .streak_prefix
                .is_some_and(|p| !(-120..=2_932_896).contains(&p.through) || p.days == 0)
            || self
                .review_events
                .iter()
                .flatten()
                .any(|event| event.ts > LAST_SECOND)
            || self.study_plans.day.utc_day > LAST_SECOND / DAY
            || self
                .study_plans
                .day
                .counts
                .keys()
                .any(|tag| !valid_tag(tag))
            || self
                .study_plans
                .limits
                .iter()
                .any(|(tag, cap)| !valid_tag(tag) || cap.new_limit > 999 || cap.review_limit > 999)
        {
            return Err(Error::Invalid);
        }
        Ok(())
    }

    fn encode(&self) -> Result<Vec<u8>, Error> {
        self.validate()?;
        let payload = to_raw_value(self).map_err(|_| Error::Invalid)?;
        let bytes = serde_json::to_vec(&Envelope {
            format: FORMAT,
            version: VERSION,
            checksum: checksum(payload.get().as_bytes()),
            payload: &payload,
        })
        .map_err(|_| Error::Invalid)?;
        if bytes.len() > MAX_BACKUP_BYTES {
            Err(Error::Limit)
        } else {
            Ok(bytes)
        }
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
        }
        .encode()
    }

    // This digest stays in memory for the confirmation dialog. It includes
    // edits and ratings, which do not necessarily change word_revision.
    pub(super) fn backup_revision(&self) -> Result<String, Error> {
        let data = self.snapshot(self.entries.values().collect());
        serde_json::to_vec(&data)
            .map(|bytes| checksum(&bytes))
            .map_err(|_| Error::Invalid)
    }

    pub fn preview_backup(&self, content: &str) -> Result<Preview, Error> {
        let (snapshot, checksum) = Snapshot::decode(content)?;
        let conflicts = snapshot
            .entries
            .iter()
            .filter(|e| self.entries.contains_key(&key(&e.word)))
            .count();
        if self.entries.len() + snapshot.entries.len() - conflicts > MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        Ok(Preview {
            version: VERSION,
            words: snapshot.entries.len(),
            local: self.entries.len(),
            conflicts,
            plans: snapshot.study_plans.limits.len(),
            plan_conflicts: snapshot
                .study_plans
                .limits
                .keys()
                .filter(|tag| self.study_plans.limits.contains_key(*tag))
                .count(),
            goal: snapshot.daily_goal,
            local_goal: self.daily_goal,
            skip_goal: if Snapshot::fresh(self) {
                snapshot.daily_goal
            } else {
                self.daily_goal
            },
            checksum,
            current: self.backup_revision()?,
        })
    }

    // Only a validated legacy full backup may open the separate history restore dialog.
    pub fn preview_restore(&self, content: &str) -> Result<Option<Preview>, Error> {
        match self.preview_backup(content) {
            Err(Error::Invalid) if super::super::parse_backup(content).is_ok() => Ok(None),
            result => result.map(Some),
        }
    }

    pub fn restore_backup(
        &mut self,
        content: &str,
        mode: Mode,
        expected: &str,
        current: &str,
    ) -> Result<Report, Error> {
        let (mut incoming, verified) = Snapshot::decode(content)?;
        if verified != expected || self.backup_revision()? != current {
            return Err(Error::Changed);
        }
        let mut entries = self.entries.clone();
        let mut added = 0;
        let mut updated = 0;
        let mut skipped = 0;
        for entry in incoming.entries.drain(..) {
            let k = key(&entry.word);
            if entries.contains_key(&k) {
                if mode == Mode::Skip {
                    skipped += 1;
                    continue;
                }
                updated += 1;
            } else {
                added += 1;
            }
            entries.insert(k, entry);
        }
        if entries.len() > MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        let plans_applied = incoming
            .study_plans
            .limits
            .keys()
            .filter(|tag| mode == Mode::Overwrite || !self.study_plans.limits.contains_key(*tag))
            .count();
        let report = Report {
            added,
            updated,
            skipped,
            plans_applied,
            total: entries.len(),
        };
        if added + updated + plans_applied == 0 {
            return Ok(report);
        }
        incoming.merge_progress(self, mode);
        let mut check_ins = self.check_ins.clone();
        if !Snapshot::fresh(self) {
            check_ins.change_goal(now(), self.daily_goal, incoming.daily_goal);
        }
        // Stage all derived state too. A failed atomic write leaves the old
        // in-memory book, pending encounters and undo receipt untouched.
        let mut next = Lexicon {
            entries,
            path: self.path.clone(),
            persist: self.persist,
            word_revision: self.word_revision,
            grade_revision: self.grade_revision,
            daily_goal: incoming.daily_goal,
            interval_percent: self.interval_percent,
            daily_counts: incoming.daily_counts,
            best_streak: incoming.best_streak,
            streak_prefix: incoming.streak_prefix,
            review_events: incoming.review_events,
            study_plans: incoming.study_plans,
            import_batches: self.import_batches.clone(),
            dictations: self.dictations.clone(),
            spelling_races: self.spelling_races.clone(),
            collocation_scores: self.collocation_scores.clone(),
            listening_scores: self.listening_scores.clone(),
            check_ins,
            ..Default::default()
        };
        next.close_import_undo();
        next.rebuild_index();
        let t = now();
        next.best_streak =
            next.best_streak_at((t / DAY) as i64, next.progress_at(t).current_streak);
        next.save_with(&[]).map_err(|_| Error::Save)?;
        next.last_flushed = Some(Instant::now());
        *self = next;
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::{parse_backup, ReviewGrade, TagLimits};

    fn sample(dir: &std::path::Path, tag: &str, limit: u32) -> Lexicon {
        let mut book = Lexicon::for_test(dir);
        book.add("lake", "water", Some("A blue lake"), "").unwrap();
        book.update_entry(
            "lake",
            "water",
            tag,
            &["travel".into(), tag.into()],
            true,
            false,
        )
        .unwrap();
        book.set_tag_plan(
            "travel".into(),
            Some(TagLimits {
                new_limit: limit,
                review_limit: 8,
            }),
        )
        .unwrap();
        book.test_reschedule("lake", 1, 1);
        book.grade_due("lake", ReviewGrade::Again).unwrap();
        book.set_goal(24).unwrap();
        book
    }

    fn sandbox(name: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!(
            "wordbook-{}-{}-{}",
            name,
            std::process::id(),
            now()
        ));
        std::fs::create_dir(&path).unwrap();
        path
    }

    fn encode(book: &Lexicon) -> String {
        String::from_utf8(book.backup_json().unwrap()).unwrap()
    }

    #[test]
    fn backup_disk_round_trip_preserves_schedule_metadata_plans_and_progress() {
        let dir = sandbox("round-trip");
        let mut source = sample(&dir.join("source"), "blue", 3);
        source.add("take off", "leave", None, "").unwrap();
        source
            .update_entry("take off", "leave", "demo", &[], false, true)
            .unwrap();
        let file = crate::storage::atomic_write_unique(
            &dir.join("backup.json"),
            &source.backup_json().unwrap(),
            true,
        )
        .unwrap();
        let content = std::fs::read_to_string(file).unwrap();
        let mut target = Lexicon::for_test(&dir.join("target"));
        let p = target.preview_restore(&content).unwrap().unwrap();
        assert_eq!(
            (
                p.words,
                p.local,
                p.conflicts,
                p.plans,
                p.plan_conflicts,
                p.goal
            ),
            (2, 0, 0, 1, 0, 24)
        );
        assert!(!target.path.exists());
        let r = target
            .restore_backup(&content, Mode::Skip, &p.checksum, &p.current)
            .unwrap();
        assert_eq!((r.added, r.plans_applied, r.total), (2, 1, 2));
        let reopened = Lexicon::for_test(&dir.join("target"));
        let snapshot = |b: &Lexicon| {
            // Identical last_seen timestamps leave list order up to each map.
            let mut entries = b.list();
            entries.sort_by(|a, b| a.word.cmp(&b.word));
            serde_json::to_value(b.snapshot(entries)).unwrap()
        };
        assert_eq!(snapshot(&reopened), snapshot(&source));
        assert!(reopened.phrase_index.contains_key("take"));
        assert_eq!(reopened.tag_plans()[0].usage.new_done, 1);
        assert!(reopened.last_grade.is_none());
        assert!(parse_backup(&content).is_err());
        assert!(reopened
            .preview_restore(r#"{"app":"Glance","lexicon":[]}"#)
            .unwrap()
            .is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn legacy_backup_keeps_known_new_word_flags_for_same_second_ratings() {
        let dir = sandbox("legacy-ratings");
        let mut local = sample(&dir.join("local"), "local", 2);
        let mut old = sample(&dir.join("old"), "old", 2);
        let rating = |new_word| ReviewEvent {
            ts: 123,
            elapsed_secs: None,
            correct: true,
            new_word,
        };
        local.review_events = Some(vec![rating(Some(true)), rating(Some(false))]);
        old.review_events = Some(vec![rating(None), rating(None)]);
        let content = encode(&old);
        for _ in 0..2 {
            let p = local.preview_backup(&content).unwrap();
            local
                .restore_backup(&content, Mode::Overwrite, &p.checksum, &p.current)
                .unwrap();
            let reloaded = Lexicon::load_at(local.path.clone());
            let events = reloaded.weekly_stats().review_events.unwrap();
            assert_eq!(
                events.iter().map(|e| e.new_word).collect::<Vec<_>>(),
                [Some(true), Some(false)]
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn backup_conflict_policy_preserves_local_only_items_and_is_idempotent() {
        let dir = sandbox("conflicts");
        let mut source = sample(&dir.join("source"), "blue", 2);
        source.add("forest", "green", None, "").unwrap();
        source
            .update_entry("forest", "trees", "", &["trees".into()], false, false)
            .unwrap();
        source
            .set_tag_plan(
                "trees".into(),
                Some(TagLimits {
                    new_limit: 7,
                    review_limit: 0,
                }),
            )
            .unwrap();
        let content = encode(&source);
        let mut target = sample(&dir.join("target"), "local", 6);
        let events = if target.review_events.as_ref().unwrap()[0].ts
            == source.review_events.as_ref().unwrap()[0].ts
        {
            1
        } else {
            2
        };
        target.set_goal(12).unwrap();
        target.add("sky", "high", None, "").unwrap();
        target
            .set_tag_plan(
                "local".into(),
                Some(TagLimits {
                    new_limit: 4,
                    review_limit: 4,
                }),
            )
            .unwrap();
        target.entries.get_mut("lake").unwrap().word = "LAKE".into();
        target.test_reschedule("lake", 1, 42);
        let p = target.preview_backup(&content).unwrap();
        assert_eq!((p.conflicts, p.plan_conflicts, p.local_goal), (1, 1, 12));
        let skip = target
            .restore_backup(&content, Mode::Skip, &p.checksum, &p.current)
            .unwrap();
        assert_eq!(
            skip,
            Report {
                added: 1,
                skipped: 1,
                updated: 0,
                plans_applied: 1,
                total: 3
            }
        );
        assert_eq!(target.entries["lake"].note, "local");
        assert_eq!(target.entries["lake"].due, 42);
        assert_eq!(target.daily_goal, 12);
        assert_eq!(target.study_plans.limits["travel"].new_limit, 6);
        let p = target.preview_backup(&content).unwrap();
        let before = std::fs::read(&target.path).unwrap();
        assert_eq!(
            target
                .restore_backup(&content, Mode::Skip, &p.checksum, &p.current)
                .unwrap()
                .skipped,
            2
        );
        assert_eq!(before, std::fs::read(&target.path).unwrap());
        for _ in 0..2 {
            let p = target.preview_backup(&content).unwrap();
            let r = target
                .restore_backup(&content, Mode::Overwrite, &p.checksum, &p.current)
                .unwrap();
            assert_eq!(
                r,
                Report {
                    added: 0,
                    skipped: 0,
                    updated: 2,
                    plans_applied: 2,
                    total: 3
                }
            );
            assert_eq!(target.entries["lake"].due, source.entries["lake"].due);
            assert_eq!(target.entries["lake"].note, "blue");
            assert!(target.entries.contains_key("sky"));
            assert_eq!(target.daily_goal, 24);
            assert_eq!(target.study_plans.limits["travel"].new_limit, 2);
            assert_eq!(target.study_plans.limits.len(), 3);
            assert_eq!(target.review_events.as_ref().unwrap().len(), events);
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn backup_corruption_unknown_version_empty_and_stale_previews_fail_closed() {
        let dir = sandbox("invalid");
        let mut target = Lexicon::default();
        assert_eq!(target.backup_json(), Err(Error::Empty));
        let source = sample(&dir.join("source"), "blue", 3);
        let content = encode(&source);
        for (bad, error) in [
            ("{}".into(), Error::Invalid),
            (content.replace("blue", "green"), Error::Checksum),
            (
                content.replacen("\"version\":1", "\"version\":2", 1),
                Error::Version,
            ),
            (" ".repeat(MAX_BACKUP_BYTES + 1), Error::Limit),
        ] {
            assert_eq!(target.preview_restore(&bad).unwrap_err(), error);
        }
        let (mut snapshot, _) = Snapshot::decode(&content).unwrap();
        snapshot.entries.push(snapshot.entries[0].clone());
        assert_eq!(snapshot.validate(), Err(Error::Invalid));
        snapshot.entries.clear();
        assert_eq!(snapshot.validate(), Err(Error::Empty));
        let p = target.preview_backup(&content).unwrap();
        assert_eq!(
            target.restore_backup(&content, Mode::Skip, "wrong", &p.current),
            Err(Error::Changed)
        );
        target.set_goal(42).unwrap();
        assert_eq!(
            target.restore_backup(&content, Mode::Overwrite, &p.checksum, &p.current),
            Err(Error::Changed)
        );
        assert_eq!(target.daily_goal, 42);
        assert!(target.entries.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn backup_write_failure_preserves_disk_book_pending_edits_and_rating_receipt() {
        let dir = sandbox("rollback");
        let mut source = sample(&dir.join("source"), "blue", 3);
        source.add("river", "stream", None, "").unwrap();
        let content = encode(&source);
        let mut target = sample(&dir.join("target"), "local", 6);
        let file = target.path.clone();
        let before = std::fs::read(&file).unwrap();
        target.entries.get_mut("lake").unwrap().encounters += 1;
        target.mark_dirty();
        let p = target.preview_backup(&content).unwrap();
        target.path = file.join("unwritable.json");
        assert_eq!(
            target.restore_backup(&content, Mode::Overwrite, &p.checksum, &p.current),
            Err(Error::Save)
        );
        assert_eq!(target.backup_revision().unwrap(), p.current);
        assert_eq!(std::fs::read(&file).unwrap(), before);
        assert!(target.dirty && target.last_grade.is_some());
        assert_eq!(target.entries.len(), 1);
        target.path = file;
        target
            .restore_backup(&content, Mode::Overwrite, &p.checksum, &p.current)
            .unwrap();
        assert!(target.last_grade.is_none());
        assert_eq!(Lexicon::for_test(&dir.join("target")).entries.len(), 2);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
