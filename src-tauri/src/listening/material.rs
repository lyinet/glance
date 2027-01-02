//! Match the actual headword in an example. A definition, a translated
//! example or a spelling variant must never stand in for the spoken word.
use super::Mode;
use crate::lexicon::{cloze_matches, key, Entry};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) enum Part {
    Noun,
    Verb,
    Adjective,
    Adverb,
    Preposition,
    Pronoun,
    Conjunction,
}

fn part(label: &str) -> Option<Part> {
    Some(match label.to_ascii_lowercase().as_str() {
        "n" | "noun" => Part::Noun,
        "v" | "vt" | "vi" | "verb" => Part::Verb,
        "adj" | "adjective" => Part::Adjective,
        "adv" | "adverb" => Part::Adverb,
        "prep" | "preposition" => Part::Preposition,
        "pron" | "pronoun" => Part::Pronoun,
        "conj" | "conjunction" => Part::Conjunction,
        _ => return None,
    })
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct Term {
    pub word: String,
    pub meaning: String,
    pub part: Part,
    senses: Vec<String>,
}

impl Term {
    pub fn from_entry(entry: &Entry) -> Option<Self> {
        let word = key(&entry.word);
        if entry.archived
            || entry.mastered()
            || !word.starts_with(char::is_alphabetic)
            || !word.ends_with(char::is_alphabetic)
            || word.len() > 64
            || !word
                .chars()
                .all(|c| c.is_alphabetic() || matches!(c, '-' | '\'' | '’'))
        {
            return None;
        }
        // The short gloss may be a user edit or the dictionary's context
        // line. Only accept a single, explicit grammatical category.
        let mut category = None;
        let mut meaning = None;
        let header = entry
            .definition
            .lines()
            .take_while(|s| !s.trim().is_empty());
        for line in entry.gloss.lines().take(1).chain(header) {
            let line = line.trim();
            let Some((prefix, rest)) = line.split_once('.') else {
                continue;
            };
            if prefix.len() > 18 {
                continue;
            }
            let mut labels = prefix.split('/');
            let Some(first) = labels.next().and_then(part) else {
                continue;
            };
            if labels.any(|s| part(s) != Some(first))
                || rest.trim_start().starts_with(['/', '&'])
                || category.is_some_and(|p| p != first)
            {
                return None;
            }
            category = Some(first);
            if !rest.trim().is_empty() {
                meaning.get_or_insert(rest.trim());
            }
        }
        let gloss = entry.gloss.lines().next().unwrap_or_default().trim();
        let labelled = gloss
            .split_once('.')
            .is_some_and(|(s, _)| part(s.split('/').next().unwrap_or_default()).is_some());
        let meaning = if gloss.is_empty() || labelled {
            meaning?
        } else {
            gloss
        };
        let part = category?;
        if meaning.len() > 512 || !meaning.chars().any(char::is_alphabetic) {
            return None;
        }
        let senses: Vec<_> = meaning
            .split([';', '；'])
            .map(key)
            .filter(|s| !s.is_empty())
            .collect();
        if senses.contains(&word) {
            return None;
        }
        Some(Self {
            word,
            meaning: meaning.into(),
            part,
            senses,
        })
    }

    pub fn label(&self, mode: Mode) -> &str {
        match mode {
            Mode::Meaning => &self.meaning,
            Mode::Missing => &self.word,
        }
    }

    pub fn overlaps(&self, other: &Self) -> bool {
        self.word == other.word || self.senses.iter().any(|s| other.senses.contains(s))
    }
}

// If the first candidate shares a different sense with each of two
// later candidates, those later words can still be paired with each other.
pub(super) fn distractors<'a>(options: impl Iterator<Item = &'a Term>) -> Option<[&'a Term; 2]> {
    let mut previous = Vec::<&Term>::new();
    for option in options {
        if let Some(&other) = previous.iter().find(|t| !t.overlaps(option)) {
            return Some([other, option]);
        }
        if !previous.iter().any(|t| t.senses == option.senses) {
            previous.push(option);
        }
    }
    None
}

pub(super) fn examples(entry: &Entry) -> impl Iterator<Item = &str> {
    // The dictionary format alternates original and translation after
    // the blank line. Even an untranslated headword can occur in both.
    let originals = entry
        .definition
        .lines()
        .skip_while(|s| !s.trim().is_empty())
        .skip(1)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take_while(|s| !s.starts_with('💡'))
        .step_by(2);
    entry
        .sightings
        .iter()
        .rev()
        .map(|s| s.sentence.trim())
        .chain(originals)
        .filter(|s| !s.is_empty() && s.len() <= 1024)
}

pub(super) fn gap(sentence: &str, word: &str) -> Option<(usize, usize)> {
    // A single exact token keeps the three choices in the same form as
    // the recording. Also reject repetitions inside quotation marks.
    let matches = cloze_matches(sentence, word);
    let &[(start, end, true)] = matches.as_slice() else {
        return None;
    };
    if !sentence[..start]
        .chars()
        .chain(sentence[end..].chars())
        .any(char::is_alphabetic)
    {
        return None;
    }
    Some((start, end))
}
