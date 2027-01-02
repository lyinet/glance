//! Repair is the unresolved part of the lifetime lapse history. Old books
//! already carry lapses and last_forgot, but cannot reconstruct interval drops.
use super::{
    effective_interval, key, now, Entry, GradeError, GradeMode, Lexicon, ReviewGrade, ReviewMarker,
    ReviewRound, DEFAULT_EASE, IMPORT_NOTE_MAX, STUBBORN_MIN_LAPSES,
};
use serde::{Deserialize, Serialize};

const MIN_SETBACKS: u32 = 2;

impl Entry {
    fn needs_repair(&self) -> bool {
        self.last_forgot > 0
            && !self.mastered()
            && (!self.archived || self.leech_suspended)
            && (self.lapses >= STUBBORN_MIN_LAPSES || self.interval_setbacks >= MIN_SETBACKS)
    }

    // Use the same exclusion as all SRS selectors. An ordinary archive is
    // never listed as suspended. Unarchiving from Wordbook also resumes.
    pub(super) fn set_archive(&mut self, archived: bool) {
        if self.leech_suspended && !archived {
            self.leech_suspended = false;
            self.due = now();
        }
        self.archived = archived;
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Item {
    marker: ReviewMarker,
    gloss: String,
    note: String,
    lapses: u32,
    interval_setbacks: u32,
    last_forgot: u64,
    correct_streak: u8,
    interval_days: f32,
    suspended: bool,
}

impl Item {
    fn from_entry(e: &Entry) -> Self {
        Self {
            marker: ReviewMarker::from_entry(e),
            gloss: e.gloss.clone(),
            note: e.note.clone(),
            lapses: e.lapses,
            interval_setbacks: e.interval_setbacks,
            last_forgot: e.last_forgot,
            correct_streak: e.correct_streak,
            interval_days: effective_interval(e),
            suspended: e.leech_suspended,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Note(String),
    Relearn,
    Suspend,
    Resume,
}

impl Lexicon {
    fn repairs(&self) -> Vec<&Entry> {
        let mut rows: Vec<_> = self.entries.values().filter(|e| e.needs_repair()).collect();
        rows.sort_unstable_by(|a, b| {
            b.lapses.cmp(&a.lapses)
                .then_with(|| b.last_forgot.cmp(&a.last_forgot))
                .then_with(|| a.word.cmp(&b.word))
        });
        rows
    }

    pub fn leech_plan(&self) -> Vec<Item> {
        self.repairs().into_iter().map(Item::from_entry).collect()
    }

    pub fn leech_edit(&mut self, check: Item, action: Action) -> Result<Item, &'static str> {
        let k = key(&check.marker.word);
        let e = self.entries.get_mut(&k).ok_or("leechChanged")?;
        if !e.needs_repair() || Item::from_entry(e) != check {
            return Err("leechChanged");
        }
        let before = e.clone();
        match action {
            Action::Note(note) => {
                if note.chars().count() > IMPORT_NOTE_MAX
                    || note.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
                {
                    return Err("leechNoteInvalid");
                }
                e.note = note.trim().to_owned();
            }
            Action::Relearn if !e.leech_suspended => {
                // Preserve lifetime counters, the failed occurrence and its
                // review history. This edit must not count as another grade.
                e.stage = 0;
                e.interval_days = 0.0;
                e.ease = DEFAULT_EASE;
                e.correct_streak = 0;
                e.due = now();
            }
            Action::Suspend if !e.leech_suspended => {
                e.leech_suspended = true;
                e.set_archive(true);
            }
            Action::Resume if e.leech_suspended => e.set_archive(false),
            _ => return Err("leechChanged"),
        }
        let updated = Item::from_entry(e);
        if self.persist_edits().is_err() {
            self.entries.insert(k, before);
            return Err("leechSaveFailed");
        }
        Ok(updated)
    }

    pub fn leech_round(&self) -> ReviewRound {
        let active = self.repairs().into_iter().filter(|e| !e.archived);
        let mut round = self.round_from(active, now());
        for card in &mut round.cards {
            card.leech_check = Some(ReviewMarker::from_entry(&self.entries[&key(&card.word)]));
        }
        round
    }

    pub fn leech_grade(
        &mut self, word: &str, grade: ReviewGrade, check: ReviewMarker,
    ) -> Result<super::EchoStats, GradeError> {
        let e = self.entries.get(&key(word)).ok_or(GradeError::Stale)?;
        if !e.needs_repair() || !check.matches(e) {
            return Err(GradeError::Stale);
        }
        self.apply_grade(word, grade, GradeMode::Any)
    }
}

#[cfg(test)]
#[path = "leech/tests.rs"]
mod tests;
