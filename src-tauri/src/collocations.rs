//! Practise a word's partner in an attested phrase. Only the source entry
//! is rescheduled on a miss. This is independent of Echo ratings.
use super::{cloze_word_spans, key, now, Entry, Lexicon, ReviewMarker};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    hash::{BuildHasher, RandomState},
    sync::atomic::{AtomicU64, Ordering},
};

#[path = "collocations/patterns.rs"]
mod patterns;

const LIMIT: usize = 10;
const CHANGED: &str = "collocationChanged";
static NEXT: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Copy, Clone, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Easy,
    Normal,
    Hard,
}

#[derive(Debug, Copy, Clone, Eq, PartialEq, Ord, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
enum Part {
    Verb,
    Adjective,
    Adverb,
}

#[derive(Debug, Copy, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Score {
    correct: u32,
    total: u32,
}

pub(super) type Scores = BTreeMap<Level, Score>;

#[derive(Debug, Serialize)]
struct Question {
    before: String,
    bridge: String,
    anchor: String,
    after: String,
    choices: [String; 3],
    part: Option<Part>,
    initial: Option<char>,
}

#[derive(Debug, Serialize)]
pub struct Round {
    pub id: String,
    level: Level,
    score: Score,
    questions: Vec<Question>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Receipt {
    index: usize,
    choice: usize,
    pub correct: bool,
    expected: usize,
    surface: String,
    word: String,
    score: Score,
}

struct Example<'a> {
    sentence: &'a str,
    // UTF-8 byte offsets of the missing partner and the visible cue.
    gap: (usize, usize),
    cue: (usize, usize),
    rule: &'static patterns::Rule,
}

fn examples(entry: &Entry) -> impl Iterator<Item = &str> {
    // The dictionary's example block follows a blank line. Never mine
    // headwords, definitions, translations of the meaning, or usage tips.
    let block = entry
        .definition
        .lines()
        .skip_while(|l| !l.trim().is_empty())
        .skip(1)
        .filter(|l| !l.trim_start().starts_with('💡'));
    entry
        .sightings
        .iter()
        .rev()
        .map(|s| s.sentence.as_str())
        .chain(block)
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 1024)
}

fn extract<'a>(word: &str, sentence: &'a str) -> Option<Example<'a>> {
    let lower = sentence.to_ascii_lowercase();
    let spans = cloze_word_spans(&lower);
    let token = |&(a, b): &(usize, usize)| &lower[a..b];
    for (i, &(a, b)) in spans.iter().enumerate() {
        let next = token(spans.get(i + 1)?);
        let article = matches!(next, "a" | "an" | "the");
        let &(c, d) = spans.get(i + 1 + usize::from(article))?;
        let form = &lower[a..b];
        let anchor = &lower[c..d];
        let bridge = &lower[b..c];
        if bridge.contains(['\r', '\n']) || bridge.trim() != (if article { next } else { "" }) {
            continue;
        }
        let Some(rule) = patterns::find(form, anchor, article) else {
            continue;
        };
        if word != anchor && word != form && word != rule.lemma() && word != key(&lower[a..d]) {
            continue;
        }
        // Another occurrence, even an irregular form, would give away the answer.
        if spans
            .iter()
            .any(|span| span.0 != a && rule.matches_form(token(span)))
        {
            continue;
        }
        return Some(Example {
            sentence,
            gap: (a, b),
            cue: (c, d),
            rule,
        });
    }
    None
}

fn eligible(entry: &Entry) -> bool {
    !entry.archived && !entry.mastered()
}

struct Card {
    source: ReviewMarker,
    sentence: String,
    choices: [String; 3],
    expected: usize,
    surface: String,
    part: Part,
}

impl Card {
    fn matches(&self, book: &Lexicon) -> bool {
        let Some(source) = book.entries.get(&key(&self.source.word)) else {
            return false;
        };
        self.source.matches(source)
            && examples(source).any(|s| s == self.sentence)
            && self.choices.iter().enumerate().all(|(i, word)| {
                i == self.expected
                    || book
                        .entries
                        .get(word)
                        .is_some_and(|e| eligible(e) && patterns::supports(e, word, self.part))
            })
    }
}

pub(super) struct Run {
    id: String,
    level: Level,
    cards: Vec<Card>,
    last: Option<Receipt>,
}

fn options(
    ex: &Example,
    pool: &[&str],
    level: Level,
    random: &RandomState,
) -> Option<([String; 3], usize)> {
    let answer = ex.rule.lemma();
    let anchor = ex.sentence[ex.cue.0..ex.cue.1].to_ascii_lowercase();
    let visible: HashSet<_> = cloze_word_spans(ex.sentence)
        .into_iter()
        .map(|(a, b)| ex.sentence[a..b].to_ascii_lowercase())
        .collect();
    let mut wrong: Vec<_> = pool
        .iter()
        .copied()
        .filter(|&word| {
            !visible.contains(word) && !patterns::alternative(ex.rule.part, &anchor, word)
        })
        .collect();
    if wrong.len() < 2 {
        return None;
    }
    // Easy favours a distinctive initial. Expert favours similar spellings.
    wrong.sort_unstable_by_key(|&word| {
        let shared = word.as_bytes()[0] == answer.as_bytes()[0];
        let bias = match level {
            Level::Easy => (shared, 0),
            Level::Normal => (false, 0),
            Level::Hard => (!shared, word.len().abs_diff(answer.len())),
        };
        (bias, random.hash_one((anchor.as_str(), word)))
    });
    let mut choices = [answer, wrong[0], wrong[1]];
    choices.sort_unstable_by_key(|word| random.hash_one((word, anchor.as_str())));
    let expected = choices.iter().position(|&w| w == answer).unwrap();
    Some((choices.map(str::to_owned), expected))
}

impl Lexicon {
    pub fn collocation_round(&mut self, level: Level) -> Round {
        let random = RandomState::new();
        let id = NEXT.fetch_add(1, Ordering::Relaxed).to_string();
        let mut entries: Vec<_> = self.entries.iter().filter(|(_, e)| eligible(e)).collect();
        let t = now();
        entries.sort_unstable_by_key(|(word, e)| (e.due > t, random.hash_one(word)));
        let pools = BTreeMap::from([Part::Verb, Part::Adjective, Part::Adverb].map(|part| {
            let pool = entries
                .iter()
                .filter_map(|(word, e)| {
                    ((2..=32).contains(&word.len())
                        && word.bytes().all(|b| b.is_ascii_lowercase())
                        && patterns::supports(e, word, part))
                    .then_some(word.as_str())
                })
                .collect::<Vec<_>>();
            (part, pool)
        }));
        let mut cards = vec![];
        let mut questions = vec![];
        let mut used = HashSet::new();
        for (word, entry) in entries {
            for ex in examples(entry).filter_map(|s| extract(word, s)) {
                let (a, b) = ex.gap;
                let (c, d) = ex.cue;
                let anchor = &ex.sentence[c..d];
                let pair = (ex.rule.lemma(), anchor.to_ascii_lowercase());
                if used.contains(&pair) {
                    continue;
                }
                let part = ex.rule.part;
                let Some((choices, expected)) = options(&ex, &pools[&part], level, &random) else {
                    continue;
                };
                used.insert(pair);
                questions.push(Question {
                    before: ex.sentence[..a].into(),
                    bridge: ex.sentence[b..c].into(),
                    anchor: anchor.into(),
                    after: ex.sentence[d..].into(),
                    choices: choices.clone(),
                    part: (level != Level::Hard).then_some(part),
                    initial: (level == Level::Easy).then(|| ex.rule.lemma().as_bytes()[0] as char),
                });
                cards.push(Card {
                    source: ReviewMarker::from_entry(entry),
                    sentence: ex.sentence.into(),
                    choices,
                    expected,
                    surface: ex.sentence[a..b].into(),
                    part,
                });
                break;
            }
            if cards.len() == LIMIT {
                break;
            }
        }
        self.collocation_run = Some(Run {
            id: id.clone(),
            level,
            cards,
            last: None,
        });
        Round {
            id,
            level,
            score: self
                .collocation_scores
                .get(&level)
                .copied()
                .unwrap_or_default(),
            questions,
        }
    }

    pub fn answer_collocation(
        &mut self,
        id: &str,
        index: usize,
        choice: usize,
    ) -> Result<Receipt, &'static str> {
        let run = self
            .collocation_run
            .as_ref()
            .filter(|run| run.id == id)
            .ok_or(CHANGED)?;
        if let Some(last) = &run.last {
            // An identical retry after a lost reply cannot double count.
            if last.index == index && last.choice == choice {
                return Ok(last.clone());
            }
        }
        if choice >= 3 || index != run.last.as_ref().map_or(0, |r| r.index + 1) {
            return Err(CHANGED);
        }
        let card = run
            .cards
            .get(index)
            .filter(|c| c.matches(self))
            .ok_or(CHANGED)?;
        let level = run.level;
        let correct = card.expected == choice;
        let previous = self.collocation_scores.get(&level).copied();
        let mut score = previous.unwrap_or_default();
        score.total = score.total.saturating_add(1);
        score.correct = score.correct.saturating_add(u32::from(correct));
        let receipt = Receipt {
            index,
            choice,
            correct,
            expected: card.expected,
            surface: card.surface.clone(),
            word: card.source.word.clone(),
            score,
        };
        let k = key(&receipt.word);
        let due = card.source.due;
        self.collocation_scores.insert(level, score);
        if !correct {
            self.entries.get_mut(&k).unwrap().due = due.min(now());
        }
        if self.persist_edits().is_err() {
            self.entries.get_mut(&k).unwrap().due = due;
            if let Some(old) = previous {
                self.collocation_scores.insert(level, old);
            } else {
                self.collocation_scores.remove(&level);
            }
            return Err("collocationSaveFailed");
        }
        self.collocation_run.as_mut().unwrap().last = Some(receipt.clone());
        Ok(receipt)
    }
}

#[cfg(test)]
#[path = "collocations/tests.rs"]
mod tests;
