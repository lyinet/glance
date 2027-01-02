//! One live race per wordbook. Only completed scores and due dates go to disk.
use super::{key, now, Entry, Lexicon, ReviewMarker};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

const LIMIT: usize = 10;
const KEEP: usize = 20;
static NEXT_RACE: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Easy,
    Normal,
    Hard,
}

impl Level {
    fn seconds(self) -> u64 {
        match self {
            Self::Easy => 15,
            Self::Normal => 10,
            Self::Hard => 6,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Score {
    level: Level,
    ts: u64,
    total: usize,
    correct: usize,
    timeouts: usize,
    longest: usize,
    points: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct History {
    recent: Vec<Score>,
    best: BTreeMap<Level, Score>,
}

impl History {
    pub(super) fn is_empty(&self) -> bool {
        self.recent.is_empty() && self.best.is_empty()
    }

    fn record(&mut self, score: Score) -> bool {
        let record = self
            .best
            .get(&score.level)
            .is_none_or(|prev| score.points > prev.points);
        if record {
            self.best.insert(score.level, score.clone());
        }
        self.recent.insert(0, score);
        self.recent.truncate(KEEP);
        record
    }
}

#[derive(Debug, Serialize)]
pub struct Overview {
    available: usize,
    history: History,
}

#[derive(Debug, Clone, Serialize)]
pub struct Prompt {
    clue: String,
    letters: Option<usize>,
    initial: Option<char>,
}

#[derive(Debug, Serialize)]
pub struct Start {
    pub id: String,
    level: Level,
    total: usize,
    seconds: u64,
    pub prompt: Prompt,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Verdict {
    Correct,
    Wrong,
    Timeout,
}

#[derive(Debug, Clone, Serialize)]
pub struct Finish {
    missed: Vec<String>,
    record: bool,
    history: History,
}

#[derive(Debug, Clone, Serialize)]
pub struct Step {
    index: usize,
    word: String,
    verdict: Verdict,
    points: usize,
    streak: usize,
    pub next: Option<Prompt>,
    remaining_ms: u64,
    pub finished: Option<Finish>,
}

struct Card {
    marker: ReviewMarker,
    stage: u8,
    clue: String,
}

impl Card {
    fn new(e: &Entry) -> Option<Self> {
        if e.archived
            || e.mastered()
            || !(3..=24).contains(&e.word.len())
            || !e.word.bytes().all(|c| c.is_ascii_alphabetic())
        {
            return None;
        }
        // A dictionary definition often starts with its own headword. Never
        // reveal the answer in the prompt or accept a label with no clue.
        let word = e.word.to_ascii_lowercase();
        for source in [e.gloss.trim(), e.definition.trim()] {
            if source.is_empty() {
                continue;
            }
            let mut clue = super::truncate(source, 220);
            for (at, _) in clue.to_ascii_lowercase().rmatch_indices(&word) {
                clue.replace_range(at..at + word.len(), "…");
            }
            if clue.chars().any(char::is_alphanumeric) {
                return Some(Self {
                    marker: ReviewMarker::from_entry(e),
                    stage: e.stage,
                    clue,
                });
            }
        }
        None
    }

    fn matches(&self, book: &Lexicon) -> bool {
        book.entries.get(&key(&self.marker.word)).is_some_and(|e| {
            self.marker.matches(e)
                && self.stage == e.stage
                && Self::new(e).is_some_and(|other| other.clue == self.clue)
        })
    }

    fn prompt(&self, level: Level) -> Prompt {
        Prompt {
            clue: self.clue.clone(),
            letters: (level != Level::Hard).then_some(self.marker.word.len()),
            initial: (level == Level::Easy).then(|| self.marker.word.as_bytes()[0] as char),
        }
    }
}

pub(super) struct Run {
    id: String,
    cards: Vec<Card>,
    started: Instant,
    score: Score,
    missed: Vec<String>,
    last: Option<Step>,
}

impl Run {
    fn answer(
        &mut self,
        book: &mut Lexicon,
        index: usize,
        answer: Option<&str>,
    ) -> Result<Step, &'static str> {
        let level = self.score.level;
        let duration = Duration::from_secs(level.seconds());
        let next_index = self.last.as_ref().map_or(0, |s| s.index + 1);
        // A lost reply or a failed last write retries the same decision.
        // Never judge the spelling again against a later clock.
        if index == next_index {
            let card = self.cards.get(index).ok_or("raceChanged")?;
            let expired = self.started.elapsed() >= duration;
            if !card.matches(book) {
                return Err("raceChanged");
            }
            let word = &card.marker.word;
            let verdict = match answer.map(str::trim) {
                _ if expired => Verdict::Timeout,
                None => Verdict::Timeout,
                Some("") => return Err("raceBlank"),
                Some(text) if text.eq_ignore_ascii_case(word) => Verdict::Correct,
                _ => Verdict::Wrong,
            };
            let streak = if verdict == Verdict::Correct {
                let previous = self.last.as_ref().map_or(0, |s| s.streak);
                self.score.points += 10 + 5 * previous.min(5);
                self.score.correct += 1;
                self.score.longest = self.score.longest.max(previous + 1);
                previous + 1
            } else {
                self.score.timeouts += usize::from(verdict == Verdict::Timeout);
                self.missed.push(word.clone());
                0
            };
            self.last = Some(Step {
                index,
                word: word.clone(),
                verdict,
                streak,
                points: self.score.points,
                next: self.cards.get(index + 1).map(|c| c.prompt(level)),
                remaining_ms: 0,
                finished: None,
            });
            self.started = Instant::now();
        }
        let step = self
            .last
            .as_mut()
            .filter(|s| s.index == index)
            .ok_or("raceChanged")?;
        if step.next.is_some() {
            step.remaining_ms = duration.saturating_sub(self.started.elapsed()).as_millis() as u64;
        } else if step.finished.is_none() {
            if !self.cards.iter().all(|c| c.matches(book)) {
                return Err("raceChanged");
            }
            self.score.ts = now();
            let record = book.save_race(self.score.clone(), &self.missed)?;
            step.finished = Some(Finish {
                missed: self.missed.clone(),
                record,
                history: book.spelling_races.clone(),
            });
        }
        Ok(step.clone())
    }
}

impl Lexicon {
    pub fn spelling_race_overview(&self) -> Overview {
        Overview {
            available: self
                .entries
                .values()
                .filter_map(Card::new)
                .take(LIMIT)
                .count(),
            history: self.spelling_races.clone(),
        }
    }

    pub fn start_spelling_race(&mut self, level: Level) -> Result<Start, &'static str> {
        let mut cards: Vec<_> = self.entries.values().filter_map(Card::new).collect();
        if cards.is_empty() {
            return Err("raceEmpty");
        }
        // Hash-map traversal already varies across launches. Change the
        // starting position on repeat plays within the same wordbook too.
        let number = NEXT_RACE.fetch_add(1, Ordering::Relaxed);
        let offset = number as usize % cards.len();
        cards.rotate_left(offset);
        cards.truncate(LIMIT);
        let start = Start {
            id: number.to_string(),
            level,
            total: cards.len(),
            seconds: level.seconds(),
            prompt: cards[0].prompt(level),
        };
        self.race_run = Some(Run {
            id: start.id.clone(),
            cards,
            started: Instant::now(),
            score: Score {
                level,
                ts: 0,
                total: start.total,
                correct: 0,
                timeouts: 0,
                longest: 0,
                points: 0,
            },
            missed: vec![],
            last: None,
        });
        Ok(start)
    }

    pub fn answer_spelling_race(
        &mut self,
        id: &str,
        index: usize,
        answer: Option<&str>,
    ) -> Result<Step, &'static str> {
        let mut run = self.race_run.take().ok_or("raceChanged")?;
        let result = if run.id == id {
            run.answer(self, index, answer)
        } else {
            Err("raceChanged")
        };
        self.race_run = Some(run);
        result
    }

    // A race is not an Echo rating. Bring missed words forward without
    // fabricating review events, consuming tag quotas or delaying overdue words.
    fn save_race(&mut self, score: Score, missed: &[String]) -> Result<bool, &'static str> {
        let previous = self.spelling_races.clone();
        let t = score.ts;
        let record = self.spelling_races.record(score);
        let mut changed = Vec::new();
        for word in missed {
            let k = key(word);
            let entry = self.entries.get_mut(&k).expect("validated race card");
            if entry.due > t {
                changed.push((k, entry.due));
                entry.due = t;
            }
        }
        if self.persist_edits().is_err() {
            self.spelling_races = previous;
            for (k, due) in changed {
                self.entries.get_mut(&k).unwrap().due = due;
            }
            return Err("raceSaveFailed");
        }
        Ok(record)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::DAY;
    use std::collections::HashSet;

    fn add(book: &mut Lexicon, word: &str) {
        book.add_manual(word, &format!("{word} — sample hint"), "", "fixture")
            .unwrap();
        book.test_reschedule(word, 1, now() + DAY);
    }

    fn words(book: &Lexicon) -> Vec<String> {
        book.race_run
            .as_ref()
            .unwrap()
            .cards
            .iter()
            .map(|c| c.marker.word.clone())
            .collect()
    }

    #[test]
    fn eligible_single_words_only_and_difficulty_changes_deadlines_and_hints() {
        let mut book = Lexicon::default();
        for w in ["a", "x2x", "red fox", "cat", "fish", "moon", "hill"] {
            add(&mut book, w);
        }
        book.entries.get_mut("cat").unwrap().archived = true;
        book.entries.get_mut("fish").unwrap().stage = 8;
        book.entries.get_mut("moon").unwrap().gloss = "Moon (MOON)".into();
        book.entries.get_mut("moon").unwrap().definition.clear();
        book.entries.get_mut("hill").unwrap().gloss.clear();
        book.entries.get_mut("hill").unwrap().definition.clear();
        assert_eq!(book.spelling_race_overview().available, 0);
        assert_eq!(
            book.start_spelling_race(Level::Easy).unwrap_err(),
            "raceEmpty"
        );
        add(&mut book, "lake");
        book.entries.get_mut("lake").unwrap().gloss = "🐟 LAKE — a body of water (Lake)".into();
        for (level, seconds, letters, initial) in [
            (Level::Easy, 15, Some(4), Some('l')),
            (Level::Normal, 10, Some(4), None),
            (Level::Hard, 6, None, None),
        ] {
            let start = book.start_spelling_race(level).unwrap();
            assert_eq!((start.total, start.seconds), (1, seconds));
            assert_eq!(
                (start.prompt.letters, start.prompt.initial),
                (letters, initial)
            );
            assert_eq!(start.prompt.clue, "🐟 … — a body of water (…)");
            assert!(!serde_json::to_string(&start)
                .unwrap()
                .to_lowercase()
                .contains("lake"));
        }
    }

    #[test]
    fn streak_bonus_caps_and_wrong_or_late_answers_reset_it() {
        let mut book = Lexicon::default();
        for word in [
            "red", "blue", "gray", "white", "black", "pink", "violet", "gold", "green", "brown",
            "yellow", "purple",
        ] {
            add(&mut book, word);
        }
        let start = book.start_spelling_race(Level::Hard).unwrap();
        let order = words(&book);
        assert_eq!(order.iter().collect::<HashSet<_>>().len(), LIMIT);
        assert_eq!(
            book.answer_spelling_race(&start.id, 0, Some("  "))
                .unwrap_err(),
            "raceBlank"
        );
        let mut steps = vec![];
        for (i, w) in order.iter().enumerate() {
            let answer = if i == 7 {
                "wrong".into()
            } else {
                format!(" {} ", w.to_uppercase())
            };
            if i == 9 {
                book.race_run.as_mut().unwrap().started -= Duration::from_secs(6);
            }
            let step = book
                .answer_spelling_race(&start.id, i, Some(&answer))
                .unwrap();
            assert_eq!(step.next.is_some(), i + 1 < LIMIT);
            if i + 1 < LIMIT {
                assert!(book.spelling_races.is_empty());
                assert_eq!(book.due_count(), 0);
            }
            steps.push(step);
        }
        assert_eq!(
            steps.iter().map(|s| s.points).collect::<Vec<_>>(),
            [10, 25, 45, 70, 100, 135, 170, 170, 180, 180]
        );
        assert_eq!(steps[7].verdict, Verdict::Wrong);
        assert_eq!(steps[8].streak, 1);
        assert_eq!(steps[9].verdict, Verdict::Timeout);
        assert_eq!(steps[9].streak, 0);
        let result = steps[9].finished.as_ref().unwrap();
        assert_eq!(result.missed, [order[7].clone(), order[9].clone()]);
        let best = &result.history.best[&Level::Hard];
        assert_eq!(
            (best.longest, best.correct, best.timeouts, best.points),
            (7, 8, 1, 180)
        );
        assert_eq!(book.today_queue().ready_count, 2);
        assert_eq!(book.echo_stats().today_reviewed, 0);
        assert_eq!(book.entries[&order[0]].reviews, 0);
        assert!(book.entries[&order[0]].due > now());
    }

    #[test]
    fn old_rounds_out_of_order_and_stale_earlier_words_cannot_commit() {
        let mut book = Lexicon::default();
        add(&mut book, "lake");
        add(&mut book, "pond");
        let old = book.start_spelling_race(Level::Easy).unwrap();
        let run = book.start_spelling_race(Level::Normal).unwrap();
        assert_eq!(
            book.answer_spelling_race(&old.id, 0, None).unwrap_err(),
            "raceChanged"
        );
        assert_eq!(
            book.answer_spelling_race(&run.id, 1, None).unwrap_err(),
            "raceChanged"
        );
        let first = book.answer_spelling_race(&run.id, 0, None).unwrap();
        assert_eq!(first.verdict, Verdict::Timeout);
        let replay = book
            .answer_spelling_race(&run.id, 0, Some(&first.word))
            .unwrap();
        assert_eq!(replay.verdict, Verdict::Timeout);
        assert!(replay.remaining_ms <= first.remaining_ms);
        let original = book.entries[&first.word].clone();
        for n in 0..7 {
            let e = book.entries.get_mut(&first.word).unwrap();
            match n {
                0 => e.archived = true,
                1 => e.due += 1,
                2 => e.stage = 8,
                3 => e.reviews += 1,
                4 => e.added += 1,
                5 => e.gloss = "other hint".into(),
                _ => {
                    book.entries.remove(&first.word);
                }
            }
            assert_eq!(
                book.answer_spelling_race(&run.id, 1, None).unwrap_err(),
                "raceChanged"
            );
            assert!(book.spelling_races.is_empty());
            assert_eq!(book.due_count(), 0);
            book.entries.insert(first.word.clone(), original.clone());
        }
    }

    #[test]
    fn failed_last_write_rolls_back_and_replays_once_without_saving_typed_spelling() {
        let path = std::env::temp_dir().join(format!("race-{}.json", std::process::id()));
        std::fs::write(&path, b"[]").unwrap();
        let mut book = Lexicon::load_at(path.clone());
        for word in ["pond", "river"] {
            add(&mut book, word);
        }
        let start = book.start_spelling_race(Level::Easy).unwrap();
        let order = words(&book);
        let original = book.entries.clone();
        assert_eq!(book.due_count(), 0);
        book.answer_spelling_race(&start.id, 0, Some("fictional-miss"))
            .unwrap();
        book.path = path.join("blocked");
        assert_eq!(
            book.answer_spelling_race(&start.id, 1, Some(&order[1]))
                .unwrap_err(),
            "raceSaveFailed"
        );
        assert_eq!(book.entries, original);
        assert_eq!(book.due_count(), 0);
        assert!(book.spelling_races.is_empty());
        assert!(Lexicon::load_at(path.clone()).spelling_races.is_empty());
        book.path = path.clone();
        book.race_run.as_mut().unwrap().started -= Duration::from_secs(30);
        for _ in 0..2 {
            let saved = book.answer_spelling_race(&start.id, 1, None).unwrap();
            assert_eq!((saved.points, saved.verdict), (10, Verdict::Correct));
            assert!(saved.finished.unwrap().record);
        }
        assert_eq!(book.due_count(), 1);
        let loaded = Lexicon::load_at(path.clone());
        assert_eq!(loaded.spelling_races.recent.len(), 1);
        assert_eq!(loaded.spelling_races.best[&Level::Easy].points, 10);
        assert_eq!(loaded.today_queue().round.cards[0].word, order[0]);
        assert_eq!(loaded.entries[&order[1]].due, original[&order[1]].due);
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains("fictional-miss"));
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn best_survives_history_eviction_and_an_overdue_word_keeps_its_priority() {
        let mut book = Lexicon::default();
        add(&mut book, "pond");
        book.test_reschedule("pond", 1, 2);
        for i in 0..KEEP + 3 {
            let level = if i == 1 { Level::Hard } else { Level::Normal };
            let start = book.start_spelling_race(level).unwrap();
            let result = book
                .answer_spelling_race(&start.id, 0, (i <= 2).then_some("pond"))
                .unwrap();
            assert_eq!(result.finished.unwrap().record, i < 2);
        }
        assert_eq!(book.entries["pond"].due, 2);
        assert_eq!(book.spelling_races.recent.len(), KEEP);
        assert!(book.spelling_races.recent.iter().all(|s| s.points == 0));
        assert_eq!(book.spelling_races.best[&Level::Normal].points, 10);
        assert_eq!(book.spelling_races.best[&Level::Hard].points, 10);
    }
}
