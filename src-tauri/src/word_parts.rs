//! A word may illustrate several parts. Only the word's Echo state is persisted.
use super::{
    cloze_forms, cloze_matches, key, now, EchoStats, Entry, GradeError, GradeMode, Lexicon,
    ReviewGrade,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::sync::OnceLock;

// Short strings are especially ambiguous. Match known headwords and their
// regular forms instead of finding "port" in "sport" or "re-" in "read".
const FAMILIES: &[(&str, &str)] = &[
    (
        "port",
        "export exportation exporter import importation importer passport port portability
        portable portfolio report reporter support supporter transport transportable
        transportation transporter",
    ),
    (
        "spect",
        "aspect disrespect disrespectful inspect inspectable inspection inspector perspective
        prospect prospective respect respectful retrospect retrospective spectacle
        spectacles spectacular spectator suspect",
    ),
    (
        "dict",
        "addict addiction contradict contradiction contradictory dictate dictation dictator
        diction dictionary predict predictability predictable prediction predictor
        unpredictable verdict",
    ),
    (
        "scrib",
        "ascribe describe inscribe prescribe scribble scribe subscribe subscriber transcribe",
    ),
    (
        "script",
        "description descriptive inscription manuscript postscript prescription script
        subscription transcript transcription",
    ),
    (
        "tract",
        "attract attraction attractive contract contraction contractor distract distraction
        extract extraction retract subtract subtraction traction tractor unattractive",
    ),
    (
        "struct",
        "construct construction constructive destruction infrastructure instruct instruction
        instructor reconstruct reconstruction restructure restructuring structural structure",
    ),
    (
        "form",
        "deform form formal format formation inform informal information informative perform
        performance performer reform reformer reformulate transform transformation uniform",
    ),
    (
        "graph",
        "autobiography autograph biography geography graph graphic graphics infographic
        paragraph phonograph photograph photographer photography telegraph typography",
    ),
    (
        "phon",
        "earphone headphone homophone microphone phone phonetic phonics phonograph smartphone
        symphony telephone",
    ),
    (
        "bio",
        "antibiotic autobiography biochemistry biodegradable biodiversity biographical
        biography biological biologist biology biosphere biotechnology microbiology",
    ),
    (
        "ject",
        "adjective eject ejection inject injection interject object objection project
        projection projector reject rejection subject",
    ),
    (
        "vis",
        "invisible revise revision supervise supervisor television visibility visible vision
        visit visitor visual visualize",
    ),
    (
        "aud",
        "audible audience audio audiovisual audit audition auditorium auditory inaudible",
    ),
    (
        "cred",
        "credential credibility credible credit creditor discredit incredible",
    ),
    (
        "un-",
        "unable unacceptable unavailable unaware unbearable unbelievable uncertain
        uncertainty unclear uncomfortable uncommon unconscious uncover undo undone
        unemployed unemployment uneven unexpected unfair unfairness unfamiliar unfinished
        unfold unforgettable unfortunate unfriendly unhappiness unhappy unhealthy unhelpful
        unimportant uninstall unkind unkindness unknown unlike unlikely unlimited unload
        unlock unlucky unnatural unnecessary unpack unpaid unpleasant unplug unpopular
        unpredictable unread unreadable unreal unrealistic unrelated unreliable unsafe
        unseen unstable unsuccessful unsuitable untidy untie untied untrue unused unusual
        unwanted unwell unwilling unwrap unwritten",
    ),
    (
        "re-",
        "react reaction reappear rearrange rebuild rebuilt recall recharge reconnect
        reconnectable reconstruct reconstruction recover recreate recycle redesign
        rediscover redo redone refill reform refresh refuel refund regain reinforce rejoin
        relearn remade remake rematch rename renew renewal reopen reorganize repaint repair
        repay repayment repeat replace replay replayable reproduce reproduction reread
        rereading rerecord reschedule resell resend reset reshape restart restore
        restructure retell rethink retold retry return reunite reusable reuse review revisit
        rewind rewrite rewritten rewrote",
    ),
    (
        "dis-",
        "disable disadvantage disagree disagreement disallow disappear disappearance
        disappoint disappointment disapprove discomfort disconnect disconnection discourage
        discover dishonest dishonesty dislike dismiss disobey disorder displace disrespect
        disrespectful dissatisfied dissimilar distrust",
    ),
    (
        "mis-",
        "misbehave misfortune misinformation misinterpret misjudge mislead misled mismatch
        misplace misprint mispronounce misread misspell misspelled misspelling mistake
        misunderstand misunderstanding misunderstood misuse",
    ),
    (
        "pre-",
        "precondition predate predict predictable prediction preface prefix preheat
        prehistoric premature preorder prepaid preparation prepare prepay preposition
        presale preschool pretest prevent prevention preview previous prewar",
    ),
    (
        "-er",
        "baker beginner builder buyer cleaner computer cooker dancer designer developer
        driver employer explorer exporter farmer gardener helper importer lawyer leader
        learner listener maker manager owner painter performer photographer player printer
        programmer reader reporter researcher runner seller singer skier speaker supporter
        swimmer teacher trainer transporter traveler traveller user waiter winner worker
        writer",
    ),
];

fn known_parts() -> &'static HashMap<&'static str, Vec<&'static str>> {
    static INDEX: OnceLock<HashMap<&str, Vec<&str>>> = OnceLock::new();
    INDEX.get_or_init(|| {
        let mut map = HashMap::<_, Vec<_>>::new();
        for &(part, words) in FAMILIES {
            for word in words.split_ascii_whitespace() {
                map.entry(word).or_default().push(part);
            }
        }
        map
    })
}

fn parts(word: &str) -> Vec<&'static str> {
    let word = word.trim().to_ascii_lowercase();
    if !word.bytes().all(|b| b.is_ascii_lowercase()) || word.len() < 4 {
        return vec![];
    }
    let mut found = Vec::new();
    for form in cloze_forms(&word) {
        if let Some(ids) = known_parts().get(form.as_str()) {
            for &id in ids {
                if id == "-er" && !(word.ends_with("er") || word.ends_with("ers")) {
                    continue;
                }
                if !found.contains(&id) && word.contains(id.trim_matches('-')) {
                    found.push(id);
                }
            }
        }
    }
    // Productive affixes need a stem. Keep common lookalikes out of the
    // lessons. These are spelling hints, not an exhaustive etymology.
    for (id, exceptions) in [
        ("over-", "overall"),
        ("under-", "understand understanding understands understood understandable understandably"),
        ("inter-", "interest interested interesting interests internal internet"),
        ("non-", ""),
        ("tele-", ""),
        ("anti-", "antique antiques"),
        ("-ness", "business witness"),
        ("-less", "unless"),
        ("-ful", ""),
        ("-ment", "element moment comment document instrument"),
        ("-able", "vegetable probable stable cable table unable disable enable unstable syllable"),
        ("-tion", "nation station question"),
        ("-ist", "exist resist assist insist consist persist twist wrist list mist waist moist"),
        ("-ous", ""),
        ("-ly", "family early only reply apply supply ally ugly holy july belly lovely friendly lonely likely unfriendly unlikely butterfly lily"),
    ] {
        let base = if matches!(id, "-ness" | "-ment" | "-tion" | "-ist") && !word.ends_with("ss") {
            word.strip_suffix('s').unwrap_or(&word)
        } else {
            &word
        };
        let matches = if let Some(suffix) = id.strip_prefix('-') {
            base.ends_with(suffix)
        } else {
            base.starts_with(&id[..id.len() - 1])
        };
        if matches && base.len() > id.len() && !exceptions.split_ascii_whitespace().any(|w| w == base) {
            found.push(id);
        }
    }
    found
}

#[derive(Debug, Default, Serialize)]
pub struct Counts {
    total: usize,
    mastered: usize,
}

impl Counts {
    fn include(&mut self, entry: &Entry) {
        self.total += 1;
        self.mastered += usize::from(entry.mastered());
    }
}

#[derive(Debug, Default, Serialize)]
pub struct Overview {
    matched: Counts,
    groups: BTreeMap<&'static str, Counts>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Card {
    word: String,
    meaning: String,
    example: Option<String>,
    stage: u8,
    // Keep full-width timestamps intact when the webview returns the card.
    added: String,
    due: String,
    reviews: u32,
}

impl Card {
    fn new(e: &Entry) -> Self {
        let example = e
            .sightings
            .iter()
            .rev()
            .map(|s| s.sentence.trim())
            .find(|s| {
                cloze_matches(s, &e.word).iter().any(|&(a, b, _)| {
                    s[..a]
                        .chars()
                        .chain(s[b..].chars())
                        .any(char::is_alphanumeric)
                })
            });
        Self {
            word: e.word.clone(),
            meaning: e.meaning().to_owned(),
            example: example.map(str::to_owned),
            stage: e.stage,
            added: e.added.to_string(),
            due: e.due.to_string(),
            reviews: e.reviews,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Detail {
    part: String,
    pub cards: Vec<Card>,
    // Indices into the same immutable detail snapshot. Preview spends no quota.
    pub practice: Vec<usize>,
}

impl Lexicon {
    pub fn word_parts(&self) -> Overview {
        let mut overview = Overview::default();
        for entry in self.entries.values().filter(|e| !e.archived) {
            let ids = parts(&entry.word);
            if !ids.is_empty() {
                overview.matched.include(entry);
                for id in ids {
                    overview.groups.entry(id).or_default().include(entry);
                }
            }
        }
        overview
    }

    pub fn word_part_detail(&self, part: &str) -> Option<Detail> {
        let t = now();
        let mut entries: Vec<_> = self
            .entries
            .values()
            .filter(|e| !e.archived && parts(&e.word).contains(&part))
            .collect();
        if entries.is_empty() {
            return None;
        }
        // Due first, then the least practised early cards. Mastered words
        // remain visible in details but never consume a practice slot.
        entries.sort_unstable_by_key(|e| {
            (
                e.mastered(),
                e.due > t,
                if e.due > t { e.reviews } else { 0 },
                e.due,
                &e.word,
            )
        });
        let (batch, _) = self.select_batch(entries.iter().copied().filter(|e| !e.mastered()), t);
        let mut selected = batch.into_iter().peekable();
        let mut practice = Vec::new();
        let cards = entries
            .iter()
            .enumerate()
            .map(|(index, entry)| {
                if selected.peek().is_some_and(|next| next.word == entry.word) {
                    practice.push(index);
                    selected.next();
                }
                Card::new(entry)
            })
            .collect();
        Some(Detail {
            part: part.to_owned(),
            cards,
            practice,
        })
    }

    pub fn grade_word_part(
        &mut self,
        part: &str,
        card: Card,
        remembered: bool,
    ) -> Result<EchoStats, GradeError> {
        let entry = self
            .entries
            .get(&key(&card.word))
            .ok_or(GradeError::Stale)?;
        if entry.archived
            || entry.mastered()
            || !parts(&entry.word).contains(&part)
            || Card::new(entry) != card
        {
            return Err(GradeError::Stale);
        }
        let grade = if remembered {
            ReviewGrade::Good
        } else {
            ReviewGrade::Again
        };
        self.apply_grade(&card.word, grade, GradeMode::Practice)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lexicon::{TagLimits, DAY, ROUND_LIMIT};
    use std::collections::HashSet;

    fn add(book: &mut Lexicon, word: &str, due: u64) {
        book.add_manual(
            word,
            "sample meaning",
            &format!("We learned {word} today."),
            "fixture",
        )
        .unwrap();
        book.test_reschedule(word, 1, due);
    }

    #[test]
    fn matches_whole_words_inflections_and_overlaps_without_substring_noise() {
        for &(id, members) in FAMILIES {
            for word in members.split_ascii_whitespace() {
                let ids = parts(word);
                assert!(ids.contains(&id), "{word} lacks {id}");
                assert_eq!(ids.len(), ids.iter().collect::<HashSet<_>>().len());
            }
        }
        for (word, part) in [
            ("TranSported", "port"),
            ("inspecting", "spect"),
            ("REWRITING", "re-"),
            ("unhappiness", "un-"),
            ("unhappiness", "-ness"),
            ("teachers", "-er"),
            ("careless", "-less"),
            ("useful", "-ful"),
            ("readable", "-able"),
            ("improvements", "-ment"),
            ("Inventions", "-tion"),
            ("scientists", "-ist"),
            ("dangerous", "-ous"),
            ("slowly", "-ly"),
            ("overcook", "over-"),
            ("underpay", "under-"),
            ("interact", "inter-"),
            ("nonfiction", "non-"),
            ("telephone", "tele-"),
            ("antivirus", "anti-"),
        ] {
            assert!(parts(word).contains(&part), "{word} lacks {part}");
        }
        for word in [
            "sport",
            "important",
            "airport",
            "uncle",
            "understand",
            "unique",
            "read",
            "pretty",
            "table",
            "red",
            "flower",
            "reply",
            "business",
            "two words",
            "unhappy!",
            "中文",
            "",
        ] {
            assert!(parts(word).is_empty(), "{word}");
        }
    }

    #[test]
    fn keeps_affix_lookalikes_out_and_includes_common_derived_forms() {
        for (word, right, wrong) in [
            ("unable", "un-", "-able"),
            ("disable", "dis-", "-able"),
            ("unfriendly", "un-", "-ly"),
            ("unlikely", "un-", "-ly"),
            ("understandable", "-able", "under-"),
        ] {
            let ids = parts(word);
            assert!(
                ids.contains(&right) && !ids.contains(&wrong),
                "{word}: {ids:?}"
            );
        }
        for (word, id) in [
            ("rewritten", "re-"),
            ("transportable", "port"),
            ("misunderstood", "mis-"),
            ("inspectors", "spect"),
        ] {
            assert!(parts(word).contains(&id), "{word} lacks {id}");
        }
    }

    #[test]
    fn overview_counts_distinct_words_and_detail_uses_recent_valid_examples() {
        let mut book = Lexicon::default();
        assert_eq!(book.word_parts().matched.total, 0);
        assert!(book.word_part_detail("unknown").is_none());
        for word in ["predict", "prediction", "preview", "dictionary", "cat"] {
            add(&mut book, word, 1);
        }
        book.entries.get_mut("dictionary").unwrap().archived = true;
        book.entries.get_mut("prediction").unwrap().stage = 8;
        let e = book.entries.get_mut("predict").unwrap();
        for example in ["We predicted rain.", "An unpredictable day.", "Predict!"] {
            e.sightings.push(super::super::Sighting {
                sentence: example.into(),
                app: "fixture".into(),
                ts: 2,
            });
        }
        let e = book.entries.get_mut("preview").unwrap();
        e.sightings.clear();
        e.gloss.clear();
        e.definition = "a first look".into();
        let overview = book.word_parts();
        assert_eq!((overview.matched.total, overview.matched.mastered), (3, 1));
        assert_eq!(overview.groups["dict"].total, 2);
        assert_eq!(overview.groups["pre-"].total, 3);
        assert_eq!(overview.groups["-tion"].mastered, 1);
        let detail = book.word_part_detail("pre-").unwrap();
        assert_eq!(detail.practice, [0, 1]);
        assert_eq!(
            detail.cards[0].example.as_deref(),
            Some("We predicted rain.")
        );
        assert_eq!(detail.cards[1].meaning, "a first look");
        assert!(detail.cards[1].example.is_none());
        assert_eq!(detail.cards[2].word, "prediction");
        assert!(book.word_part_detail("-tion").unwrap().practice.is_empty());
    }

    #[test]
    fn rejects_changed_or_out_of_group_cards_without_writing() {
        let mut book = Lexicon::default();
        add(&mut book, "portable", 1);
        let card = book.word_part_detail("port").unwrap().cards.remove(0);
        assert_eq!(
            book.grade_word_part("dict", card.clone(), true)
                .unwrap_err(),
            GradeError::Stale
        );
        let original = book.entries["portable"].clone();
        for change in 0..9 {
            let e = book.entries.get_mut("portable").unwrap();
            match change {
                0 => e.archived = true,
                1 => e.stage = 8,
                2 => e.stage = 2,
                3 => e.added += 1,
                4 => e.due += 1,
                5 => e.reviews += 1,
                6 => e.gloss = "edited".into(),
                7 => e.sightings.clear(),
                _ => {
                    book.entries.remove("portable");
                }
            }
            assert_eq!(
                book.grade_word_part("port", card.clone(), false)
                    .unwrap_err(),
                GradeError::Stale
            );
            assert_eq!(book.echo_stats().today_reviewed, 0);
            book.entries.insert("portable".into(), original.clone());
        }
    }

    #[test]
    fn rating_persists_mastery_in_every_group_and_undo_restores_it() {
        let path = std::env::temp_dir().join(format!("parts-mastery-{}.json", std::process::id()));
        std::fs::write(&path, b"[]").unwrap();
        let mut book = Lexicon::load_at(path.clone());
        add(&mut book, "portable", 1);
        let e = book.entries.get_mut("portable").unwrap();
        e.reviews = 4;
        e.interval_days = 60.0;
        e.stage = 7;
        let card = book.word_part_detail("port").unwrap().cards.remove(0);
        let stats = book.grade_word_part("port", card.clone(), true).unwrap();
        assert_eq!(stats.today_reviewed, 1);
        assert_eq!(
            book.grade_word_part("-able", card, true).unwrap_err(),
            GradeError::Stale
        );
        let saved = Lexicon::load_at(path.clone());
        assert_eq!(saved.word_parts().matched.mastered, 1);
        assert_eq!(saved.word_parts().groups["-able"].mastered, 1);
        assert!(saved.word_part_detail("port").unwrap().practice.is_empty());
        book.undo_grade("portable", &stats.undo_id.unwrap())
            .unwrap();
        assert_eq!(
            Lexicon::load_at(path.clone()).word_parts().matched.mastered,
            0
        );
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn preview_obeys_tag_limits_and_batch_size_and_rechecks_at_rating() {
        let mut book = Lexicon::default();
        for word in known_parts()
            .iter()
            .filter(|(_, ids)| ids.contains(&"un-"))
            .map(|(&w, _)| w)
        {
            add(&mut book, word, 1);
            book.entries.get_mut(word).unwrap().tags = vec!["blue".into()];
        }
        add(&mut book, "cat", 0);
        let all = book.word_part_detail("un-").unwrap();
        assert!(all.cards.len() > ROUND_LIMIT);
        assert_eq!(all.practice.len(), ROUND_LIMIT);
        let set = |book: &mut Lexicon, n| {
            book.set_tag_plan(
                "blue".into(),
                Some(TagLimits {
                    new_limit: n,
                    review_limit: 0,
                }),
            )
            .unwrap()
        };
        set(&mut book, 1);
        book.entries.get_mut("unhappy").unwrap().tags.clear();
        let limited = book.word_part_detail("un-").unwrap();
        assert_eq!(limited.practice.len(), 2);
        assert_eq!(limited.cards[limited.practice[1]].word, "unhappy");
        let card = limited.cards[0].clone();
        set(&mut book, 0);
        assert_eq!(
            book.grade_word_part("un-", card.clone(), true).unwrap_err(),
            GradeError::NewLimit
        );
        set(&mut book, 1);
        assert_eq!(book.word_part_detail("un-").unwrap().practice.len(), 2);
        book.grade_word_part("un-", card, true).unwrap();
        assert_eq!(book.word_part_detail("un-").unwrap().practice.len(), 1);
    }

    #[test]
    fn early_practice_and_save_failure_preserve_the_schedule_and_retry_once() {
        let mut book = Lexicon::default();
        let due = now() + DAY;
        add(&mut book, "replay", due);
        let first = book.word_part_detail("re-").unwrap().cards.remove(0);
        book.grade_word_part("re-", first, true).unwrap();
        assert_eq!(book.entries["replay"].due, due);
        let original = book.entries["replay"].clone();
        let card = book.word_part_detail("re-").unwrap().cards.remove(0);
        let blocked = std::env::temp_dir().join(format!("parts-blocked-{}", std::process::id()));
        std::fs::write(&blocked, b"fixture").unwrap();
        book.persist = true;
        book.path = blocked.join("book.json");
        assert_eq!(
            book.grade_word_part("re-", card.clone(), false)
                .unwrap_err(),
            GradeError::Save
        );
        assert_eq!(book.entries["replay"], original);
        assert_eq!(book.echo_stats().today_reviewed, 1);
        book.persist = false;
        let result = book.grade_word_part("re-", card, false).unwrap();
        assert_eq!((result.today_reviewed, result.due_count), (2, 1));
        assert_eq!(book.today_queue().round.cards[0].word, "replay");
        std::fs::remove_file(blocked).unwrap();
    }
}
