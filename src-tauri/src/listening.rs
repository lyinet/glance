//! Listening comprehension uses the local wordbook and the existing speech
//! queue. Only the requested question's recording text crosses the play API.
use super::{cloze_matches, now, Entry, Lexicon, ReviewMarker};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    hash::{BuildHasher, RandomState},
    sync::atomic::{AtomicU64, Ordering},
};

#[path = "listening/material.rs"]
mod material;
use material::{examples, gap, Term};

const LIMIT: usize = 10;
const CHANGED: &str = "listeningChanged";
static NEXT: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Copy, Clone, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Meaning,
    Missing,
}

#[derive(Debug, Copy, Clone, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Speed {
    Slow,
    Normal,
    Fast,
}

#[derive(Debug, Serialize)]
pub struct Playback {
    text: String,
    rate: f64,
}

#[derive(Debug, Copy, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Score {
    correct: u32,
    total: u32,
}

pub(super) type Scores = BTreeMap<Mode, Score>;

#[derive(Debug, Serialize)]
struct Question {
    cue: String,
    choices: [String; 3],
}

#[derive(Debug, Serialize)]
pub struct Round {
    pub id: String,
    mode: Mode,
    score: Score,
    questions: Vec<Question>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Receipt {
    index: usize,
    choice: usize,
    expected: usize,
    pub correct: bool,
    word: String,
    meaning: String,
    score: Score,
}

struct Card {
    source: ReviewMarker,
    sentence: String,
    terms: [Term; 3],
    expected: usize,
}

impl Card {
    fn matches(&self, book: &Lexicon) -> bool {
        let Some(entry) = book.entries.get(&self.terms[self.expected].word) else {
            return false;
        };
        self.source.matches(entry)
            && examples(entry).any(|s| s == self.sentence)
            && self.terms.iter().all(|term| {
                book.entries
                    .get(&term.word)
                    .and_then(Term::from_entry)
                    .as_ref()
                    == Some(term)
            })
    }
}

pub(super) struct Run {
    id: String,
    mode: Mode,
    cards: Vec<Card>,
    played: bool,
    last: Option<Receipt>,
}

impl Run {
    fn current(&self, book: &Lexicon, index: usize) -> Result<&Card, &'static str> {
        if index != self.last.as_ref().map_or(0, |last| last.index + 1) {
            return Err(CHANGED);
        }
        self.cards
            .get(index)
            .filter(|c| c.matches(book))
            .ok_or(CHANGED)
    }
}

fn make_card(
    mode: Mode,
    entry: &Entry,
    target: &Term,
    pool: &[&Term],
    random: &RandomState,
    used: &HashSet<String>,
) -> Option<(Card, Question)> {
    if pool.len() < 3 {
        return None;
    }
    let offset = random.hash_one(&target.word) as usize % pool.len();
    for sentence in examples(entry) {
        let Some((a, b)) = gap(sentence, &target.word) else {
            continue;
        };
        if used.contains(sentence) {
            continue;
        }
        let others = pool[offset..]
            .iter()
            .chain(&pool[..offset])
            .copied()
            .filter(|t| !target.overlaps(t) && cloze_matches(sentence, &t.word).is_empty());
        let Some([first, second]) = material::distractors(others) else {
            continue;
        };
        let mut terms = [target, first, second];
        terms.sort_unstable_by_key(|t| random.hash_one((sentence, &t.word)));
        let expected = terms.iter().position(|t| t.word == target.word).unwrap();
        let question = Question {
            cue: match mode {
                Mode::Meaning => target.word.clone(),
                Mode::Missing => format!("{}____{}", &sentence[..a], &sentence[b..]),
            },
            choices: terms.map(|t| t.label(mode).to_owned()),
        };
        let card = Card {
            source: ReviewMarker::from_entry(entry),
            sentence: sentence.into(),
            terms: terms.map(Clone::clone),
            expected,
        };
        return Some((card, question));
    }
    None
}

impl Lexicon {
    pub fn listening_round(&mut self, mode: Mode) -> Round {
        let random = RandomState::new();
        let t = now();
        let mut entries: Vec<_> = self
            .entries
            .values()
            .filter_map(|e| Term::from_entry(e).map(|term| (e, term)))
            .collect();
        entries.sort_unstable_by_key(|(e, term)| (e.due > t, random.hash_one(&term.word)));
        let mut pools = HashMap::new();
        for (_, term) in &entries {
            pools.entry(term.part).or_insert_with(Vec::new).push(term);
        }
        let mut used = HashSet::new();
        let mut cards = Vec::new();
        let mut questions = Vec::new();
        for (entry, term) in &entries {
            if let Some((card, q)) =
                make_card(mode, entry, term, &pools[&term.part], &random, &used)
            {
                used.insert(card.sentence.clone());
                cards.push(card);
                questions.push(q);
                if cards.len() == LIMIT {
                    break;
                }
            }
        }
        let id = NEXT.fetch_add(1, Ordering::Relaxed).to_string();
        self.listening_run = Some(Run {
            id: id.clone(),
            mode,
            cards,
            played: false,
            last: None,
        });
        Round {
            id,
            mode,
            score: self
                .listening_scores
                .get(&mode)
                .copied()
                .unwrap_or_default(),
            questions,
        }
    }

    // Replays can change speed without discarding a partially answered round.
    pub fn listening_playback(
        &mut self,
        id: &str,
        index: usize,
        speed: Speed,
    ) -> Result<Playback, &'static str> {
        let run = self
            .listening_run
            .as_ref()
            .filter(|r| r.id == id)
            .ok_or(CHANGED)?;
        let text = run.current(self, index)?.sentence.clone();
        let rate = match speed {
            Speed::Slow => 0.75,
            Speed::Normal => 1.0,
            Speed::Fast => 1.25,
        };
        self.listening_run.as_mut().unwrap().played = true;
        Ok(Playback { text, rate })
    }

    pub fn answer_listening(
        &mut self,
        id: &str,
        index: usize,
        choice: usize,
    ) -> Result<Receipt, &'static str> {
        let run = self
            .listening_run
            .as_ref()
            .filter(|r| r.id == id)
            .ok_or(CHANGED)?;
        if let Some(last) = &run.last {
            if last.index == index && last.choice == choice {
                return Ok(last.clone());
            }
        }
        if choice >= 3 || !run.played {
            return Err(CHANGED);
        }
        let card = run.current(self, index)?;
        let mode = run.mode;
        let correct = choice == card.expected;
        let term = &card.terms[card.expected];
        let previous = self.listening_scores.get(&mode).copied();
        let mut score = previous.unwrap_or_default();
        score.total = score.total.saturating_add(1);
        score.correct = score.correct.saturating_add(u32::from(correct));
        let receipt = Receipt {
            index,
            choice,
            expected: card.expected,
            correct,
            word: term.word.clone(),
            meaning: term.meaning.clone(),
            score,
        };
        // This is a separate practice score, never an Echo grade. Preserve
        // the order of already overdue words and save both changes together.
        let due = card.source.due;
        self.listening_scores.insert(mode, score);
        if !correct {
            self.entries.get_mut(&receipt.word).unwrap().due = due.min(now());
        }
        if self.persist_edits().is_err() {
            self.entries.get_mut(&receipt.word).unwrap().due = due;
            if let Some(old) = previous {
                self.listening_scores.insert(mode, old);
            } else {
                self.listening_scores.remove(&mode);
            }
            return Err("listeningSaveFailed");
        }
        let run = self.listening_run.as_mut().unwrap();
        run.played = false;
        run.last = Some(receipt.clone());
        Ok(receipt)
    }
}

#[cfg(test)]
#[path = "listening/tests.rs"]
mod tests;
