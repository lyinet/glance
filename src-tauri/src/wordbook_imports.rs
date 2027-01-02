//! Local import journal. Persist each receipt in the same atomic snapshot as
//! its words. Previews and exports never contain file paths or pasted input.
use super::super::{key, now, Entry, Lexicon};
use super::{Error, FileReport, Source};
use serde::{Deserialize, Serialize};
use std::time::Instant;

const PAGE_SIZE: usize = 20;

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Info {
    id: u64,
    time: u64,
    source: Source,
    #[serde(flatten)]
    counts: FileReport,
    words: usize,
    closed: bool,
    undone: Option<Impact>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Record {
    info: Info,
    changes: Vec<Change>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
struct Change {
    after: Entry,
    // A legacy table edit only replaced the gloss. A merge may replace
    // the definition and schedule too. Neither field means an addition.
    previous_gloss: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    previous_entry: Option<Box<Entry>>,
}

#[derive(Debug, Serialize)]
pub struct Details {
    pub offset: usize,
    pub total: usize,
    items: Vec<Item>,
}

#[derive(Debug, Serialize)]
struct Item {
    word: String,
    before: Option<String>,
    after: String,
    action: Option<Action>,
    #[serde(skip_serializing_if = "Option::is_none")]
    versions: Option<[super::merge::Version; 2]>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Remove,
    Restore,
    Reviewed,
    Edited,
    Missing,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
pub struct Impact {
    pub remove: usize,
    pub restore: usize,
    reviewed: usize,
    edited: usize,
    missing: usize,
}

#[derive(Debug, Serialize)]
pub struct UndoPreview {
    pub id: u64,
    pub revision: String,
    #[serde(flatten)]
    pub impact: Impact,
}

impl Change {
    fn action(&self, book: &Lexicon) -> Action {
        let Some(current) = book.entries.get(&key(&self.after.word)) else {
            return Action::Missing;
        };
        if current.reviews != self.after.reviews || current.echoes != self.after.echoes {
            return Action::Reviewed;
        }
        // A new note, encounter, star or schedule is user data too.
        if current != &self.after {
            return Action::Edited;
        }
        if self.previous_gloss.is_some() || self.previous_entry.is_some() {
            Action::Restore
        } else {
            Action::Remove
        }
    }
}

impl Lexicon {
    pub(super) fn save_import(
        &mut self,
        source: Source,
        counts: FileReport,
        additions: &[Entry],
        previous: &[(String, String)],
    ) -> Result<(), Error> {
        let mut changes = Vec::with_capacity(additions.len() + previous.len());
        changes.extend(additions.iter().cloned().map(|after| Change {
            after,
            previous_gloss: None,
            previous_entry: None,
        }));
        let mut merged: Vec<_> = previous.iter().collect();
        merged.sort_by(|a, b| a.0.cmp(&b.0));
        for (word, gloss) in merged {
            changes.push(Change {
                after: self.entries[word].clone(),
                previous_gloss: Some(gloss.clone()),
                previous_entry: None,
            });
        }
        self.write_receipt(source, counts, &mut changes, additions)
    }

    pub(super) fn save_merge(
        &mut self,
        counts: FileReport,
        entries: Vec<Entry>,
    ) -> Result<(), Error> {
        let mut changes: Vec<_> = entries
            .into_iter()
            .map(|after| {
                let previous_entry = self
                    .entries
                    .insert(key(&after.word), after.clone())
                    .map(Box::new);
                Change {
                    after,
                    previous_entry,
                    previous_gloss: None,
                }
            })
            .collect();
        // Keep the original entries until the snapshot and receipt are durable.
        if let Err(error) = self.write_receipt(Source::Merge, counts, &mut changes, &[]) {
            for change in changes {
                let k = key(&change.after.word);
                if let Some(before) = change.previous_entry {
                    self.entries.insert(k, *before);
                } else {
                    self.entries.remove(&k);
                }
            }
            return Err(error);
        }
        self.rebuild_index();
        self.dirty = false;
        self.last_flushed = Some(Instant::now());
        Ok(())
    }

    fn write_receipt(
        &mut self,
        source: Source,
        counts: FileReport,
        changes: &mut Vec<Change>,
        additions: &[Entry],
    ) -> Result<(), Error> {
        let id = self
            .import_batches
            .last()
            .map_or(0, |r| r.info.id)
            .checked_add(1)
            .ok_or(Error::Limit)?;
        let info = Info {
            id,
            time: now(),
            source,
            counts,
            words: changes.len(),
            closed: false,
            undone: None,
        };
        self.import_batches.push(Record {
            info,
            changes: std::mem::take(changes),
        });
        if self.save_with(additions).is_err() {
            *changes = self.import_batches.pop().unwrap().changes;
            return Err(Error::Save);
        }
        Ok(())
    }

    // Whole-book restores must not let an old receipt remove restored data.
    pub(crate) fn close_import_undo(&mut self) {
        if let Some(last) = self.import_batches.last_mut() {
            last.info.closed = true;
        }
    }

    pub fn import_history(&self) -> Vec<Info> {
        self.import_batches
            .iter()
            .rev()
            .map(|record| record.info.clone())
            .collect()
    }

    fn latest_import(&self, id: u64) -> Result<&Record, Error> {
        self.import_batches
            .last()
            .filter(|r| r.info.id == id && !r.info.closed && r.info.undone.is_none())
            .ok_or(Error::Expired)
    }

    pub fn import_details(&self, id: u64, offset: usize) -> Result<Details, Error> {
        let record = self
            .import_batches
            .iter()
            .rev()
            .find(|r| r.info.id == id)
            .ok_or(Error::Expired)?;
        let total = record.changes.len();
        if offset >= total {
            return Err(Error::Invalid);
        }
        let active = self.latest_import(id).is_ok();
        let items = record.changes[offset..]
            .iter()
            .take(PAGE_SIZE)
            .map(|change| {
                let after = &change.after;
                let before = change
                    .previous_entry
                    .as_ref()
                    .map(|e| e.meaning().to_owned())
                    .or_else(|| {
                        change.previous_gloss.as_ref().map(|gloss| {
                            if gloss.trim().is_empty() {
                                after.definition.trim().to_owned()
                            } else {
                                gloss.clone()
                            }
                        })
                    });
                Item {
                    word: after.word.clone(),
                    before,
                    after: after.meaning().to_owned(),
                    versions: change
                        .previous_entry
                        .as_deref()
                        .map(|e| [e.into(), after.into()]),
                    action: active.then(|| change.action(self)),
                }
            })
            .collect();
        Ok(Details {
            offset,
            total,
            items,
        })
    }

    pub fn preview_import_undo(&self, id: u64) -> Result<UndoPreview, Error> {
        let mut impact = Impact::default();
        for change in &self.latest_import(id)?.changes {
            match change.action(self) {
                Action::Remove => impact.remove += 1,
                Action::Restore => impact.restore += 1,
                Action::Reviewed => impact.reviewed += 1,
                Action::Edited => impact.edited += 1,
                Action::Missing => impact.missing += 1,
            }
        }
        let revision = self.backup_revision().map_err(|_| Error::Invalid)?;
        Ok(UndoPreview {
            id,
            revision,
            impact,
        })
    }

    pub fn undo_import(&mut self, id: u64, revision: &str) -> Result<Impact, Error> {
        let preview = self.preview_import_undo(id)?;
        if preview.revision != revision {
            return Err(Error::Expired);
        }
        let impact = preview.impact;
        if impact.remove + impact.restore == 0 {
            return Err(Error::Empty);
        }
        let mut next = self.entries.clone();
        for change in &self.latest_import(id)?.changes {
            let word = key(&change.after.word);
            match change.action(self) {
                Action::Remove => {
                    next.remove(&word);
                }
                Action::Restore => {
                    if let Some(before) = &change.previous_entry {
                        next.insert(word, (**before).clone());
                    } else if let (Some(entry), Some(gloss)) =
                        (next.get_mut(&word), &change.previous_gloss)
                    {
                        entry.gloss.clone_from(gloss);
                    }
                }
                _ => {}
            }
        }
        let old = std::mem::replace(&mut self.entries, next);
        self.import_batches.last_mut().unwrap().info.undone = Some(impact);
        if self.save_with(&[]).is_err() {
            self.import_batches.last_mut().unwrap().info.undone = None;
            self.entries = old;
            return Err(Error::Save);
        }
        self.rebuild_index();
        self.dirty = false;
        self.last_flushed = Some(Instant::now());
        Ok(impact)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::{
        wordbook::{Batch, ParsedTable, Paste, Pending},
        ReviewGrade,
    };
    use std::fs;

    fn sandbox(name: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("imports-{}-{}-{name}", std::process::id(), now()));
        fs::create_dir(&dir).unwrap();
        dir
    }

    fn mixed(book: &mut Lexicon) -> Result<FileReport, Error> {
        ParsedTable::parse("word,meaning\nriver,stream\nriver,water\ntake off,leave\ntake off,depart\ntake off,leave\nbad")?
            .plan(book).apply(book, true)
    }

    #[test]
    fn import_history_mixed_batch_restores_exact_empty_gloss_and_persists_undo() {
        let dir = sandbox("mixed");
        let mut book = Lexicon::for_test(&dir);
        assert!(book.import_history().is_empty());
        assert_eq!(book.preview_import_undo(1).unwrap_err(), Error::Expired);
        book.add("river", "flow", None, "").unwrap();
        book.update_entry("river", "", "local", &["water".into()], true, false)
            .unwrap();
        let before = book.entries["river"].clone();
        let report = mixed(&mut book).unwrap();
        assert_eq!(
            report,
            FileReport {
                added: 1,
                merged: 3,
                skipped: 1,
                invalid: 1
            }
        );
        let mut book = Lexicon::for_test(&dir);
        let rows = book.import_history();
        assert_eq!(rows.len(), 1);
        assert!(rows[0].time > 0 && matches!(rows[0].source, Source::Csv));
        assert_eq!(rows[0].counts, report);
        assert_eq!(rows[0].words, 2);
        let details = book.import_details(1, 0).unwrap();
        assert_eq!(details.items[1].before.as_deref(), Some("flow"));
        assert_eq!(details.items[1].after, "flow · stream · water");
        let prior = fs::read(&book.path).unwrap();
        let p = book.preview_import_undo(1).unwrap();
        assert_eq!((p.impact.remove, p.impact.restore), (1, 1));
        assert_eq!(prior, fs::read(&book.path).unwrap());
        book.undo_import(1, &p.revision).unwrap();
        assert!(!book.phrase_index.contains_key("take"));
        assert_eq!(book.entries["river"], before);
        let mut reopened = Lexicon::for_test(&dir);
        assert_eq!(reopened.entries.len(), 1);
        assert_eq!(reopened.entries["river"], before);
        assert_eq!(reopened.import_history()[0].undone, Some(p.impact));
        assert_eq!(reopened.undo_import(1, &p.revision), Err(Error::Expired));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn import_history_sources_paging_and_only_the_latest_batch_can_be_undone() {
        let dir = sandbox("sources");
        let mut book = Lexicon::for_test(&dir);
        let mut pending = Pending::default();
        let id = pending.begin();
        let mut paste = Paste::parse("first,one\nFIRST,duplicate\nincomplete").unwrap();
        paste.exclude_existing(&book);
        paste.finish(&mut pending, id).unwrap();
        assert!(book.import_history().is_empty());
        let result = pending
            .take_import(id)
            .unwrap()
            .apply(&mut book, false)
            .unwrap();
        assert_eq!(result.invalid, 1);
        assert_eq!(book.import_history()[0].counts, result);
        let old = book.preview_import_undo(1).unwrap();
        let json = r#"{"format":"glance-wordbook","version":1,"entries":[{"word":"second","gloss":"two"}]}"#;
        Batch::decode(json).unwrap().apply(&mut book).unwrap();
        assert_eq!(book.undo_import(1, &old.revision), Err(Error::Expired));
        let mut tsv = String::from("word\tmeaning\n");
        for n in 0..23 {
            tsv.push_str(&format!("demo{n}\tmeaning\n"));
        }
        ParsedTable::parse(&tsv)
            .unwrap()
            .plan(&book)
            .apply(&mut book, false)
            .unwrap();
        let mut book = Lexicon::for_test(&dir);
        let rows = serde_json::to_value(book.import_history()).unwrap();
        assert_eq!(rows[0]["source"], "tsv");
        assert_eq!(rows[1]["source"], "json");
        assert_eq!(rows[2]["source"], "paste");
        assert_eq!(rows[2]["invalid"], 1);
        assert_eq!(rows[2]["skipped"], 1);
        assert_eq!(book.import_details(3, 0).unwrap().items.len(), 20);
        assert_eq!(book.import_details(3, 20).unwrap().items.len(), 3);
        assert_eq!(book.import_details(3, 23).unwrap_err(), Error::Invalid);
        assert!(book.import_details(1, 0).unwrap().items[0].action.is_none());
        let undo = book.preview_import_undo(3).unwrap();
        book.undo_import(3, &undo.revision).unwrap();
        assert_eq!(book.entries.len(), 2);
        assert_eq!(book.preview_import_undo(2).unwrap_err(), Error::Expired);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn legacy_envelopes_keep_schedule_and_counts_through_backup_forecast_and_import_undo() {
        let root = sandbox("legacy-flow");
        for versioned in [false, true] {
            let dir = root.join(if versioned { "v1" } else { "v0" });
            fs::create_dir(&dir).unwrap();
            let mut data = serde_json::json!({
                "entries": [{
                    "word": "river", "gloss": "flow", "tags": ["water"],
                    "stage": 2, "due": 1, "reviews": 3, "note": "original"
                }],
                "daily_goal": 12, "daily_counts": {"2025-01-02": 3}, "best_streak": 1
            });
            if versioned {
                data["schema_version"] = serde_json::json!(1);
            }
            fs::write(dir.join("lexicon.json"), data.to_string()).unwrap();
            let legacy = Lexicon::for_test(&dir);
            assert!(legacy.import_history().is_empty());
            assert!(legacy.tag_plans().is_empty());
            let original = legacy.entries["river"].clone();
            assert_eq!(original.interval_days, 4.0);
            let backup = String::from_utf8(legacy.backup_json().unwrap()).unwrap();
            let restored_dir = dir.join("restored");
            let mut restored = Lexicon::for_test(&restored_dir);
            let p = restored.preview_restore(&backup).unwrap().unwrap();
            restored
                .restore_backup(
                    &backup,
                    super::super::backup::Mode::Skip,
                    &p.checksum,
                    &p.current,
                )
                .unwrap();
            let stats = serde_json::to_value(restored.vocabulary_stats()).unwrap();
            assert_eq!(stats["forecast"][0]["due"], 1);
            assert_eq!(
                stats["workload"]["by_tag"]["water"],
                serde_json::json!({
                    "new_limit": 0, "review_limit": 12
                })
            );
            mixed(&mut restored).unwrap();
            let mut reopened = Lexicon::for_test(&restored_dir);
            let preview = reopened.preview_import_undo(1).unwrap();
            assert_eq!((preview.impact.remove, preview.impact.restore), (1, 1));
            reopened.undo_import(1, &preview.revision).unwrap();
            let saved = Lexicon::for_test(&restored_dir);
            assert_eq!(saved.entries.len(), 1);
            assert_eq!(saved.entries["river"], original);
            assert_eq!(saved.daily_counts, legacy.daily_counts);
            assert_eq!(saved.daily_goal, 12);
            assert_eq!(saved.best_streak, 1);
            assert!(saved.review_events.is_none());
            assert_eq!(saved.import_history()[0].undone, Some(preview.impact));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn import_history_respects_later_learning_edits_deletion_and_stale_preview() {
        let dir = sandbox("protected");
        let mut book = Lexicon::for_test(&dir);
        book.add("river", "flow", None, "").unwrap();
        let table = ParsedTable::parse(
            "word,meaning\nriver,stream\nlake,pond\nsky,blue\nsea,water\nforest,trees\npath,trail",
        )
        .unwrap()
        .plan(&book);
        table.apply(&mut book, true).unwrap();
        let stale = book.preview_import_undo(1).unwrap();
        book.review_grade("river", ReviewGrade::Good).unwrap();
        book.review_grade("lake", ReviewGrade::Again).unwrap();
        book.entries.get_mut("sea").unwrap().echoes += 1;
        book.update_entry("sky", "blue", "edited", &[], false, false)
            .unwrap();
        book.remove("forest").unwrap();
        assert_eq!(book.undo_import(1, &stale.revision), Err(Error::Expired));
        let mut book = Lexicon::for_test(&dir);
        let reviewed = book.daily_counts.clone();
        let p = book.preview_import_undo(1).unwrap();
        assert_eq!(
            p.impact,
            Impact {
                remove: 1,
                restore: 0,
                reviewed: 3,
                edited: 1,
                missing: 1
            }
        );
        book.undo_import(1, &p.revision).unwrap();
        let saved = Lexicon::for_test(&dir);
        assert_eq!(saved.entries.len(), 4);
        assert_eq!(saved.entries["river"].gloss, "flow · stream");
        assert_eq!(saved.entries["sky"].note, "edited");
        assert_eq!(saved.entries["lake"].reviews, 1);
        assert_eq!(saved.daily_counts, reviewed);
        assert!(!saved.entries.contains_key("path"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn import_undo_preserves_latest_grade_and_tag_usage_on_a_protected_word() {
        let dir = sandbox("grade-receipt");
        let mut book = Lexicon::for_test(&dir);
        let json = r#"{"format":"glance-wordbook","version":1,"entries":[
            {"word":"lake","gloss":"pond","due":1,"tags":["water"]},
            {"word":"take off","gloss":"leave","due":1}
        ]}"#;
        let batch = Batch::decode(json).unwrap();
        let mut pending = Pending::default();
        let id = pending.begin();
        let report = batch.preview(&book);
        pending.finish(id, batch, report).unwrap();
        pending
            .take_import(id)
            .unwrap()
            .apply(&mut book, false)
            .unwrap();
        let limits = crate::lexicon::TagLimits {
            new_limit: 1,
            review_limit: 3,
        };
        book.set_tag_plan("water".into(), Some(limits)).unwrap();
        let before = book.entries["lake"].clone();
        let receipt = book
            .grade_due("lake", ReviewGrade::Good)
            .unwrap()
            .undo_id
            .unwrap();
        let rated = book.entries["lake"].clone();
        let preview = book.preview_import_undo(1).unwrap();
        assert_eq!((preview.impact.reviewed, preview.impact.remove), (1, 1));
        book.undo_import(1, &preview.revision).unwrap();
        assert_eq!(book.entries["lake"], rated);
        assert!(!book.phrase_index.contains_key("take"));
        assert_eq!(book.tag_plans()[0].usage.new_done, 1);

        let stats = book
            .undo_grade("lake", &receipt)
            .expect("unchanged graded word still has its receipt");
        assert_eq!(stats.today_reviewed, 0);
        assert!(book.undo_grade("lake", &receipt).is_err());
        let saved = Lexicon::for_test(&dir);
        assert_eq!(saved.entries.len(), 1);
        assert_eq!(saved.entries["lake"], before);
        assert_eq!(saved.tag_plans()[0].usage.new_done, 0);
        assert_eq!(saved.tag_plans()[0].limits, limits);
        assert!(saved.review_events.as_ref().unwrap().is_empty());
        assert_eq!(saved.import_history()[0].undone, Some(preview.impact));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn full_backup_restore_expires_grade_even_when_the_same_word_survives() {
        for merge in [false, true] {
            let mut book = Lexicon::default();
            book.add_manual("lake", "pond", "", "").unwrap();
            let receipt = book
                .review_grade("lake", ReviewGrade::Good)
                .unwrap()
                .undo_id
                .unwrap();
            let words = book.list();
            book.import_entries(words, merge);
            assert_eq!(
                book.undo_grade("lake", &receipt).unwrap_err(),
                crate::lexicon::GradeError::Stale
            );
            assert_eq!(book.entries["lake"].reviews, 1);
        }
    }

    #[test]
    fn import_history_no_eligible_words_and_backup_restore_are_safe() {
        let mut book = Lexicon::default();
        Batch::decode("word,meaning\nlake,pond")
            .unwrap()
            .apply(&mut book)
            .unwrap();
        book.review_grade("lake", ReviewGrade::Good).unwrap();
        let p = book.preview_import_undo(1).unwrap();
        assert_eq!(p.impact.reviewed, 1);
        assert_eq!(book.undo_import(1, &p.revision), Err(Error::Empty));
        let json = String::from_utf8(book.backup_json().unwrap()).unwrap();
        assert!(!json.contains("import_batches"));
        let restore = book.preview_backup(&json).unwrap();
        book.restore_backup(
            &json,
            super::super::backup::Mode::Overwrite,
            &restore.checksum,
            &restore.current,
        )
        .unwrap();
        assert!(book.import_history()[0].closed);
        assert!(matches!(book.preview_import_undo(1), Err(Error::Expired)));
    }

    #[test]
    fn import_history_failed_import_or_undo_never_publishes_partial_state() {
        let dir = sandbox("rollback");
        let mut book = Lexicon::for_test(&dir);
        book.add("river", "flow", None, "").unwrap();
        let path = book.path.clone();
        book.path = path.join("blocked.json");
        assert_eq!(mixed(&mut book), Err(Error::Save));
        assert!(book.import_history().is_empty());
        assert_eq!(book.entries.len(), 1);
        assert_eq!(book.entries["river"].meaning(), "flow");
        book.path = path.clone();
        mixed(&mut book).unwrap();
        let before = fs::read(&path).unwrap();
        let p = book.preview_import_undo(1).unwrap();
        book.path = path.join("blocked.json");
        assert_eq!(book.undo_import(1, &p.revision), Err(Error::Save));
        assert_eq!(book.preview_import_undo(1).unwrap().revision, p.revision);
        assert!(book.phrase_index.contains_key("take"));
        assert_eq!(fs::read(&path).unwrap(), before);
        book.path = path;
        assert_eq!(book.undo_import(1, &p.revision), Ok(p.impact));
        fs::remove_dir_all(dir).unwrap();
    }
}
