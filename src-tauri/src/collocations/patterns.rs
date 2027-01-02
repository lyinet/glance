//! A rule licenses a relationship, never a replacement sentence. The first
//! form is the dictionary headword shown alongside the other two choices.
use super::{Entry, Part, Part::*};

pub(super) struct Rule {
    pub part: Part,
    forms: &'static str,
    anchors: &'static str,
}

impl Rule {
    pub fn lemma(&self) -> &'static str {
        self.forms.split_ascii_whitespace().next().unwrap()
    }

    pub fn matches_form(&self, word: &str) -> bool {
        contains(self.forms, word)
    }

    fn accepts(&self, anchor: &str) -> bool {
        contains(self.anchors, anchor)
    }
}

fn contains(list: &str, word: &str) -> bool {
    list.split_ascii_whitespace().any(|s| s == word)
}

const fn rule(part: Part, forms: &'static str, anchors: &'static str) -> Rule {
    Rule {
        part,
        forms,
        anchors,
    }
}

const RULES: &[Rule] = &[
    rule(Verb, "pay pays paying paid", "attention tribute respect respects"),
    rule(Verb, "make makes making made", "decision decisions mistake mistakes effort efforts progress promise promises difference choice choices appointment appointments suggestion suggestions"),
    rule(Verb, "take takes taking took taken", "break breaks risk risks responsibility action notes place advantage care decision decisions photo photos step steps"),
    rule(Verb, "do does doing did done", "homework research business harm damage chores favor favour"),
    rule(Verb, "keep keeps keeping kept", "promise promises secret secrets pace track record records"),
    rule(Verb, "break breaks breaking broke broken", "promise promises silence news record records law rules habit habits"),
    rule(Verb, "catch catches catching caught", "cold bus train flight glimpse attention"),
    rule(Verb, "draw draws drawing drew drawn", "attention conclusion conclusions distinction line lines"),
    rule(Verb, "give gives giving gave given", "advice speech presentation permission priority notice"),
    rule(Verb, "meet meets meeting met", "deadline deadlines demand needs expectations requirements standards"),
    rule(Verb, "raise raises raising raised", "awareness question questions concern concerns funds money"),
    rule(Verb, "reach reaches reaching reached", "decision decisions agreement conclusion conclusions goal goals consensus"),
    rule(Verb, "achieve achieves achieving achieved", "goal goals success results"),
    rule(Verb, "pose poses posing posed", "threat threats risk risks challenge challenges question questions"),
    rule(Verb, "conduct conducts conducting conducted", "research experiment experiments study studies survey surveys"),
    rule(Verb, "solve solves solving solved", "problem problems puzzle puzzles mystery mysteries"),
    rule(Verb, "save saves saving saved", "time money energy space lives"),
    rule(Verb, "waste wastes wasting wasted", "time money energy space"),
    rule(Verb, "set sets setting", "goal goals record records example deadline deadlines standard standards"),
    rule(Verb, "play plays playing played", "role roles part music"),
    rule(Adjective, "heavy", "rain traffic snow rainfall burden losses smoker smokers"),
    rule(Adjective, "strong", "coffee tea wind winds evidence support argument arguments accent"),
    rule(Adjective, "deep", "sleep breath voice concern respect regret water"),
    rule(Adjective, "high", "quality demand pressure risk expectations priority standards"),
    rule(Adjective, "close", "friend friends attention contact relationship relationships"),
    rule(Adjective, "strict", "rules limits control deadline deadlines"),
    rule(Adjective, "common", "mistake mistakes sense ground practice knowledge"),
    rule(Adjective, "bright", "future idea ideas light colors colours"),
    rule(Adjective, "bitter", "disappointment experience cold rival rivals"),
    rule(Adjective, "fast", "food car cars pace learner learners"),
    rule(Adverb, "highly", "likely unlikely effective successful recommended skilled qualified competitive"),
    rule(Adverb, "deeply", "concerned disappointed grateful sorry affected moved rooted"),
    rule(Adverb, "widely", "known used accepted available recognized recognised"),
    rule(Adverb, "strongly", "recommended opposed linked associated"),
    rule(Adverb, "perfectly", "clear normal safe reasonable acceptable"),
    rule(Adverb, "fully", "aware prepared equipped responsible booked"),
    rule(Adverb, "closely", "related linked connected associated"),
    rule(Adverb, "bitterly", "cold disappointed opposed"),
];

pub(super) fn find(form: &str, anchor: &str, article: bool) -> Option<&'static Rule> {
    RULES
        .iter()
        .find(|r| (!article || r.part == Verb) && r.matches_form(form) && r.accepts(anchor))
}

// Do not offer another known reading of the cue as a wrong answer. Include
// ordinary alternatives that aren't productive prompts in their own right.
pub(super) fn alternative(part: Part, anchor: &str, word: &str) -> bool {
    if RULES
        .iter()
        .any(|r| r.part == part && r.accepts(anchor) && r.matches_form(word))
    {
        return true;
    }
    let other = match (part, anchor) {
        (Verb, "attention") => "give attract get receive seek need demand require focus grab hold lose deserve call turn bring",
        (Verb, "decision" | "decisions") => "announce reverse change accept delay support regret question review",
        (Verb, "progress") => "show track monitor report measure see expect slow",
        (Verb, "homework") => "finish complete assign check start submit",
        (Verb, "responsibility") => "assume accept share bear have",
        (Verb, "break" | "breaks") => "have need want get deserve",
        (Adjective, "rain" | "rainfall" | "snow") => "light constant steady cold hard driving torrential freezing",
        (Adjective, "tea" | "coffee") => "hot cold weak iced green black fresh sweet",
        (Adjective, "traffic") => "light slow busy local",
        (Adverb, _) => "very extremely really quite particularly especially fairly rather more less most",
        _ => "",
    };
    contains(other, word)
}

// Dictionary responses have one labelled line per sense. Manual entries
// can carry the same label in their gloss. Explicit labels take priority
// over the built-in knowledge of unlabelled headwords.
pub(super) fn supports(entry: &Entry, word: &str, part: Part) -> bool {
    let mut labelled = false;
    for line in entry.definition.lines().chain(entry.gloss.lines()) {
        // Accept both "n/v." and "n./v." without treating a dot in the
        // definition itself as a part-of-speech label.
        let prefix = line
            .trim_start()
            .split(|c: char| !c.is_ascii_alphabetic() && !matches!(c, '/' | '.'))
            .next()
            .unwrap_or_default();
        if !prefix.ends_with('.') || prefix.len() > 16 {
            continue;
        }
        for label in prefix.split('/') {
            let found = match label.trim_end_matches('.').to_ascii_lowercase().as_str() {
                "v" | "vi" | "vt" | "verb" => Some(Verb),
                "adj" | "adjective" => Some(Adjective),
                "adv" | "adverb" => Some(Adverb),
                "n" | "noun" | "pron" | "prep" | "conj" | "det" | "aux" | "num" => None,
                _ => continue,
            };
            labelled = true;
            if found == Some(part) {
                return true;
            }
        }
    }
    !labelled && RULES.iter().any(|r| r.part == part && r.lemma() == word)
}
