//! Resolve two wordbooks without importing another device's daily totals.
//! Only the native pending slot holds the source entries. The UI returns
//! choices by stable row index, never replacement words or schedules.
use super::super::{key, RatingState};
use super::{
    Batch, Entry, Error, FileReport, HashMap, Lexicon, Pending, Source, MAX_IMPORT_ENTRIES,
};
use serde::{Deserialize, Serialize};

const PAGE: usize = 12;

#[derive(Clone, Copy, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    #[default]
    First,
    Second,
}

#[derive(Clone, Copy, Default, Deserialize)]
pub struct Policy {
    meaning: Side,
    progress: Side,
}

#[derive(Serialize, Debug)]
pub struct Version {
    gloss: String,
    definition: String,
    echoes: u32,
    #[serde(flatten)]
    rating: RatingState,
}

impl From<&Entry> for Version {
    fn from(e: &Entry) -> Self {
        Self {
            gloss: e.gloss.clone(),
            definition: e.definition.clone(),
            echoes: e.echoes,
            rating: RatingState::capture(e),
        }
    }
}

#[derive(Serialize, Debug)]
pub struct Row {
    word: String,
    meaning: bool,
    progress: bool,
    protected: bool,
    first: Version,
    second: Version,
}

struct Pair {
    first: Entry,
    second: Entry,
    protected: bool,
}

impl Pair {
    fn meaning(&self) -> bool {
        self.first.gloss != self.second.gloss || self.first.definition != self.second.definition
    }

    fn progress(&self) -> bool {
        self.first.echoes != self.second.echoes
            || RatingState::capture(&self.first) != RatingState::capture(&self.second)
    }

    fn resolve(mut self, policy: Policy) -> Entry {
        if matches!(policy.progress, Side::Second) {
            self.first.echoes = self.second.echoes;
            RatingState::capture(&self.second).restore(&mut self.first);
        }
        if matches!(policy.meaning, Side::Second) {
            self.first.gloss = self.second.gloss;
            self.first.definition = self.second.definition;
        }
        self.first
    }
}

#[derive(Serialize, Debug)]
pub struct Preview {
    pub id: u64,
    added: usize,
    duplicates: usize,
    internal: usize,
    protected: usize,
    meanings: usize,
    progress: usize,
    both: usize,
    pub rows: Vec<Row>,
}

pub struct Plan {
    revision: String,
    files_only: bool,
    additions: Vec<Entry>,
    pairs: Vec<Pair>,
    internal: usize,
    protected: usize,
}

pub struct Inputs {
    first: Option<Batch>,
    second: Batch,
}

impl Inputs {
    pub fn decode(first: Option<&str>, second: &str) -> Result<Self, Error> {
        fn book(text: &str) -> Result<Batch, Error> {
            let batch = Batch::decode(text)?;
            if !matches!(batch.source, Source::Json)
                || batch.entries.iter().any(|e| {
                    e.interval_days < 0.0
                        || e.mastered_at > 253_402_300_799
                        || e.last_forgot > 253_402_300_799
                })
            {
                return Err(Error::Invalid);
            }
            if batch.entries.is_empty() {
                return Err(Error::Empty);
            }
            Ok(batch)
        }
        if first == Some(second) {
            return Err(Error::Invalid);
        }
        Ok(Self {
            first: first.map(book).transpose()?,
            second: book(second)?,
        })
    }

    pub fn plan(self, local: &Lexicon) -> Result<Plan, Error> {
        let files_only = self.first.is_some();
        let mut internal = self.second.total - self.second.entries.len();
        let mut left = HashMap::new();
        if let Some(first) = self.first {
            internal += first.total - first.entries.len();
            left.extend(first.entries.into_iter().map(|e| (e.word.clone(), e)));
        }
        let mut protected = 0;
        let mut additions = Vec::new();
        let mut pairs = Vec::new();
        for second in self.second.entries {
            let existing = local.entries.get(&second.word);
            let locked = files_only && existing.is_some();
            let first = if files_only {
                left.remove(&second.word)
            } else {
                existing.cloned()
            };
            protected += usize::from(locked);
            if let Some(first) = first {
                pairs.push(Pair {
                    first,
                    second,
                    protected: locked,
                });
            } else if !locked {
                additions.push(second);
            }
        }
        for (k, entry) in left {
            if local.entries.contains_key(&k) {
                protected += 1;
            } else {
                additions.push(entry);
            }
        }
        let new_pairs = if files_only {
            pairs.iter().filter(|p| !p.protected).count()
        } else {
            0
        };
        if local.entries.len() + additions.len() + new_pairs > MAX_IMPORT_ENTRIES {
            return Err(Error::Limit);
        }
        pairs.sort_unstable_by(|a, b| a.second.word.cmp(&b.second.word));
        additions.sort_unstable_by(|a, b| a.word.cmp(&b.word));
        Ok(Plan {
            revision: local.backup_revision().map_err(|_| Error::Invalid)?,
            files_only,
            additions,
            pairs,
            internal,
            protected,
        })
    }
}

impl Plan {
    fn rows(&self, offset: usize) -> Vec<Row> {
        self.pairs
            .iter()
            .skip(offset)
            .take(PAGE)
            .map(|p| Row {
                word: p.second.word.clone(),
                meaning: p.meaning(),
                progress: p.progress(),
                protected: p.protected,
                first: (&p.first).into(),
                second: (&p.second).into(),
            })
            .collect()
    }

    pub fn apply(
        self,
        local: &mut Lexicon,
        policy: Policy,
        overrides: Vec<(usize, Policy)>,
    ) -> Result<FileReport, Error> {
        if local.backup_revision().map_err(|_| Error::Invalid)? != self.revision {
            return Err(Error::Expired);
        }
        let mut choices = HashMap::new();
        for (index, choice) in overrides {
            if self.pairs.get(index).is_none_or(|p| p.protected)
                || choices.insert(index, choice).is_some()
            {
                return Err(Error::Invalid);
            }
        }
        let mut writes = self.additions;
        let mut report = FileReport {
            added: writes.len(),
            skipped: self.internal + self.protected,
            merged: 0,
            invalid: 0,
        };
        for (i, pair) in self.pairs.into_iter().enumerate() {
            if pair.protected {
                continue;
            }
            let entry = pair.resolve(choices.remove(&i).unwrap_or(policy));
            if self.files_only {
                report.added += 1;
            } else if local.entries.get(&key(&entry.word)) == Some(&entry) {
                report.skipped += 1;
                continue;
            } else {
                report.merged += 1;
            }
            writes.push(entry);
        }
        if !writes.is_empty() {
            local.save_merge(report, writes)?;
        }
        Ok(report)
    }
}

impl Pending {
    pub fn finish_merge(&mut self, id: u64, plan: Plan) -> Result<Preview, Error> {
        if self.generation != id {
            return Err(Error::Expired);
        }
        let preview = Preview {
            id,
            added: plan.additions.len()
                + if plan.files_only {
                    plan.pairs.iter().filter(|p| !p.protected).count()
                } else {
                    0
                },
            duplicates: plan.pairs.len(),
            internal: plan.internal,
            protected: plan.protected,
            meanings: plan.pairs.iter().filter(|p| p.meaning()).count(),
            progress: plan.pairs.iter().filter(|p| p.progress()).count(),
            both: plan
                .pairs
                .iter()
                .filter(|p| p.meaning() && p.progress())
                .count(),
            rows: plan.rows(0),
        };
        self.merge = Some(plan);
        Ok(preview)
    }

    pub fn merge_page(&self, id: u64, offset: usize) -> Result<Vec<Row>, Error> {
        let plan = self
            .merge
            .as_ref()
            .filter(|_| self.generation == id)
            .ok_or(Error::Expired)?;
        if offset >= plan.pairs.len() {
            return Err(Error::Invalid);
        }
        Ok(plan.rows(offset))
    }

    pub fn take_merge(&mut self, id: u64) -> Result<Plan, Error> {
        if self.generation != id {
            return Err(Error::Expired);
        }
        self.merge.take().ok_or(Error::Expired)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::ReviewGrade;
    use serde_json::{json, Value};
    use std::fs;

    fn file(entries: Value) -> String {
        json!({"format":"glance-wordbook","version":1,"entries":entries}).to_string()
    }
    fn sandbox(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("merge-{}-{name}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        dir
    }
    fn incoming() -> String {
        file(json!([
            {"word":"  TaKE   Off ","gloss":"depart","definition":"leave","reviews":8,
            "due":123,"stage":3,"lapses":2,"last_grade":"again","miss_streak":2,
            "dictation_drill":true,"echoes":4,"note":"external","tags":["other"]},
            {"word":"new phrase"}, {"word":"New PHRASE","gloss":"ignored"}
        ]))
    }
    fn plan(book: &Lexicon) -> Plan {
        Inputs::decode(None, &incoming())
            .unwrap()
            .plan(book)
            .unwrap()
    }
    const SECOND: Policy = Policy {
        meaning: Side::Second,
        progress: Side::Second,
    };

    #[test]
    fn merge_and_backlog_previews_cannot_overwrite_each_other_or_create_ratings() {
        let mut book = Lexicon::default();
        for word in ["lake", "take off", "pond"] {
            book.add(word, "sample", None, "").unwrap();
            book.test_reschedule(word, 1, 1);
        }
        let before = book.entries.clone();
        let merge = plan(&book);
        let id = book.preview_backlog(1, 2).unwrap().id.unwrap();
        book.apply_backlog(&id).unwrap();
        assert_eq!(merge.apply(&mut book, SECOND, vec![]), Err(Error::Expired));
        book.undo_backlog(&id, 2).unwrap();
        assert_eq!(book.entries, before);
        let stale = book.preview_backlog(1, 2).unwrap().id.unwrap();
        plan(&book).apply(&mut book, SECOND, vec![]).unwrap();
        assert!(book.apply_backlog(&stale).is_err());
        assert_eq!(book.entries["take off"].reviews, 8);
        let undo = book.preview_import_undo(1).unwrap();
        book.undo_import(1, &undo.revision).unwrap();
        assert_eq!(book.entries, before);
        assert!(book.weekly_stats().review_events.unwrap().is_empty());
    }

    #[test]
    fn old_books_merge_one_field_and_undo_exactly_after_restart() {
        let root = sandbox("legacy");
        let e = json!({"word":"take off","definition":"lift","stage":1,"due":1,"note":"mine","tags":["sky"],"starred":true});
        for (i, data) in [
            json!([e]),
            json!({"take off":e}),
            json!({"entries":[e]}),
            json!({"schema_version":1,"entries":[e]}),
        ]
        .into_iter()
        .enumerate()
        {
            let dir = root.join(i.to_string());
            fs::create_dir(&dir).unwrap();
            let path = dir.join("lexicon.json");
            fs::write(&path, data.to_string()).unwrap();
            let mut book = Lexicon::for_test(&dir);
            let old = book.entries.clone();
            let bytes = fs::read(&path).unwrap();
            let mut pending = Pending::default();
            let id = pending.begin();
            let result = pending.finish_merge(id, plan(&book)).unwrap();
            assert_eq!(
                (
                    result.added,
                    result.duplicates,
                    result.internal,
                    result.meanings,
                    result.progress
                ),
                (1, 1, 1, 1, 1)
            );
            assert_eq!(result.rows[0].first.definition, "lift");
            assert_eq!(result.rows[0].second.rating.interval_days, 7.);
            assert_eq!(fs::read(&path).unwrap(), bytes);
            let choice = if i % 2 == 0 {
                Policy {
                    meaning: Side::First,
                    ..SECOND
                }
            } else {
                Policy {
                    progress: Side::First,
                    ..SECOND
                }
            };
            let counts = pending
                .take_merge(id)
                .unwrap()
                .apply(&mut book, Policy::default(), vec![(0, choice)])
                .unwrap();
            assert!(matches!(pending.take_merge(id), Err(Error::Expired)));
            assert_eq!((counts.added, counts.merged, counts.skipped), (1, 1, 1));
            let mut book = Lexicon::for_test(&dir);
            let merged = &book.entries["take off"];
            assert_eq!(merged.meaning(), if i % 2 == 0 { "lift" } else { "depart" });
            assert_eq!(merged.note, "mine");
            assert!(merged.starred);
            assert_eq!(merged.tags, ["sky"]);
            assert_eq!(
                (
                    merged.reviews,
                    merged.due,
                    merged.echoes,
                    merged.dictation_drill
                ),
                if i % 2 == 0 {
                    (8, 123, 4, true)
                } else {
                    (0, 1, 0, false)
                }
            );
            assert!(book.daily_counts.is_empty());
            assert_eq!(
                serde_json::to_value(book.import_history()).unwrap()[0]["source"],
                "merge"
            );
            let undo = book.preview_import_undo(1).unwrap();
            assert_eq!((undo.impact.remove, undo.impact.restore), (1, 1));
            book.undo_import(1, &undo.revision).unwrap();
            assert_eq!(Lexicon::for_test(&dir).entries, old);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn two_files_protect_local_and_keep_later_ratings_on_undo() {
        let mut book = Lexicon::default();
        book.add("mine", "original", None, "").unwrap();
        let old = book.entries["mine"].clone();
        let a = file(
            json!([{"word":"take off","gloss":"lift","stage":2},{"word":"mine"},{"word":"left only"}]),
        );
        let mut b = serde_json::from_str::<Value>(&incoming()).unwrap();
        b["entries"]
            .as_array_mut()
            .unwrap()
            .push(json!({"word":"mine","reviews":24}));
        let plan = Inputs::decode(Some(&a), &b.to_string())
            .unwrap()
            .plan(&book)
            .unwrap();
        assert_eq!(plan.protected, 1);
        assert!(plan.rows(0)[0].protected);
        let report = plan
            .apply(
                &mut book,
                Policy {
                    meaning: Side::Second,
                    ..Policy::default()
                },
                vec![],
            )
            .unwrap();
        assert_eq!((report.added, report.skipped, report.merged), (3, 2, 0));
        assert_eq!(book.entries["mine"], old);
        assert_eq!(book.entries["take off"].meaning(), "depart");
        assert_eq!(book.entries["take off"].stage, 2);
        book.review_grade("new phrase", ReviewGrade::Good).unwrap();
        let undo = book.preview_import_undo(1).unwrap();
        assert_eq!(undo.impact.remove, 2);
        book.undo_import(1, &undo.revision).unwrap();
        assert_eq!(book.entries.len(), 2);
        assert_eq!(book.entries["new phrase"].reviews, 1);
    }

    #[test]
    fn stale_invalid_and_failed_merge_do_not_publish_changes() {
        let dir = sandbox("fail");
        let mut book = Lexicon::for_test(&dir);
        book.add("take off", "lift", None, "").unwrap();
        let stale = plan(&book);
        book.review_grade("take off", ReviewGrade::Again).unwrap();
        assert_eq!(stale.apply(&mut book, SECOND, vec![]), Err(Error::Expired));
        assert_eq!(
            plan(&book).apply(&mut book, SECOND, vec![(5, SECOND)]),
            Err(Error::Invalid)
        );
        let old = book.entries.clone();
        let original = book.path.clone();
        book.path = dir.clone();
        assert_eq!(
            plan(&book).apply(&mut book, SECOND, vec![]),
            Err(Error::Save)
        );
        book.path = original;
        assert!(book.import_history().is_empty());
        assert_eq!(book.entries, old);
        assert_eq!(Lexicon::for_test(&dir).entries, old);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn pending_paging_expires_and_noop_never_hides_last_undo() {
        let mut book = Lexicon::default();
        let rows: Vec<_> = (0..15)
            .map(|n| json!({"word":format!("word {n:02}")}))
            .collect();
        let text = file(json!(rows));
        Batch::decode(&text).unwrap().apply(&mut book).unwrap();
        let mut pending = Pending::default();
        let id = pending.begin();
        let p = Inputs::decode(None, &text).unwrap().plan(&book).unwrap();
        let result = pending.finish_merge(id, p).unwrap();
        assert_eq!(
            (
                result.rows.len(),
                result.duplicates,
                result.meanings,
                result.progress
            ),
            (12, 15, 0, 0)
        );
        assert_eq!(pending.merge_page(id, 12).unwrap().len(), 3);
        let result = pending
            .take_merge(id)
            .unwrap()
            .apply(&mut book, SECOND, vec![])
            .unwrap();
        assert_eq!(result.skipped, 15);
        assert!(book.preview_import_undo(1).is_ok());
        pending.begin();
        assert!(matches!(
            pending.finish_merge(id, plan(&book)),
            Err(Error::Expired)
        ));
        assert!(matches!(pending.merge_page(id, 0), Err(Error::Expired)));
        assert!(matches!(
            Inputs::decode(None, &file(json!([]))),
            Err(Error::Empty)
        ));
        for bad in ["not json", "word,meaning\nlake,pond", "{}"] {
            assert!(matches!(Inputs::decode(None, bad), Err(Error::Invalid)));
        }
        assert!(matches!(
            Inputs::decode(Some(&text), &text),
            Err(Error::Invalid)
        ));
    }
}
