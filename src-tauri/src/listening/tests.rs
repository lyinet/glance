use super::*;
use crate::lexicon::DAY;
use serde_json::json;

fn add(book: &mut Lexicon, word: &str, gloss: &str, sentence: &str) {
    book.add_manual(word, gloss, sentence, "fixture").unwrap();
    book.test_reschedule(word, 1, now() + DAY);
}

const SENTENCE: &str = "At dawn, we reached the harbor.";

fn fixture(book: &mut Lexicon) {
    add(book, "harbor", "n. sheltered port", SENTENCE);
    add(book, "lantern", "noun. portable light", "");
    add(book, "blanket", "n. warm cover", "");
    add(book, "open", "adj. accessible", "");
    add(book, "carry", "v. transport", "");
}

fn choice(q: &Question, wanted: &str) -> usize {
    q.choices.iter().position(|s| s == wanted).unwrap()
}

#[test]
fn two_modes_hide_transcript_and_require_playback_before_a_choice() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    for (mode, cue, labels) in [
        (
            Mode::Meaning,
            "harbor",
            ["portable light", "sheltered port", "warm cover"],
        ),
        (
            Mode::Missing,
            "At dawn, we reached the ____.",
            ["blanket", "harbor", "lantern"],
        ),
    ] {
        let round = book.listening_round(mode);
        assert_eq!(round.score, Score::default());
        assert_eq!(round.questions.len(), 1);
        let q = &round.questions[0];
        assert_eq!(q.cue, cue);
        let mut options = q.choices.clone();
        options.sort();
        assert_eq!(options, labels);
        assert_eq!(json!(q), json!({"cue":cue, "choices":q.choices}));
        assert!(!json!(round).to_string().contains(SENTENCE));
        let expected = choice(q, labels[1]);
        assert_eq!(
            book.answer_listening(&round.id, 0, expected).unwrap_err(),
            CHANGED
        );
        for (speed, rate) in [("normal", 1.0), ("slow", 0.75), ("fast", 1.25)] {
            let speed = serde_json::from_value(json!(speed)).unwrap();
            let clip = book.listening_playback(&round.id, 0, speed).unwrap();
            assert_eq!(json!(clip), json!({"text":SENTENCE,"rate":rate}));
        }
        let result = book.answer_listening(&round.id, 0, expected).unwrap();
        assert!(result.correct);
        assert_eq!(result.word, "harbor");
        assert_eq!(result.meaning, "sheltered port");
        assert_eq!(
            result.score,
            Score {
                correct: 1,
                total: 1
            }
        );
        assert_eq!(book.due_count(), 0);
    }
    assert!(serde_json::from_str::<Speed>(r#""turbo""#).is_err());
}

#[test]
fn no_ambiguous_parts_repetitions_visible_words_or_shared_senses() {
    let mut book = Lexicon::default();
    add(
        &mut book,
        "harbor",
        "n. sheltered port",
        "We saw the harbor at dawn.",
    );
    for (word, gloss) in [
        ("dawn", "n. daybreak"),
        ("port", "n. depot；Sheltered Port"),
        ("cross", "v. go across"),
        ("hold", "n./v. grasp"),
        ("run", "n/v. race"),
        ("cloud", "a white shape"),
        ("boat", "n. small ship"),
        ("moon", "n. satellite"),
        ("lamp", "n. light"),
        ("lantern", "n. Light"),
    ] {
        add(&mut book, word, gloss, "");
    }
    book.entries.get_mut("moon").unwrap().archived = true;
    book.entries.get_mut("boat").unwrap().stage = 8;
    for mode in [Mode::Meaning, Mode::Missing] {
        assert!(book.listening_round(mode).questions.is_empty());
    }
    for s in [
        "Harbor!",
        "We reached Harborside.",
        "A harbor-town.",
        "A harbor or ‘harbor’?",
        "She saw the harbor and harbors.",
    ] {
        assert_eq!(gap(s, "harbor"), None, "{s}");
    }
    add(&mut book, "coat", "n. jacket", "");
    let q = book.listening_round(Mode::Missing).questions.pop().unwrap();
    assert!(q.choices.contains(&"coat".into()));
    assert!(q.choices.contains(&"harbor".into()));
    assert!(q.choices.iter().any(|s| s == "lamp" || s == "lantern"));
}

#[test]
fn a_multi_sense_distractor_cannot_block_a_valid_pair() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    add(&mut book, "shade", "n. portable light；warm cover", "");
    let entry = &book.entries["harbor"];
    let target = Term::from_entry(entry).unwrap();
    let terms = ["shade", "lantern", "blanket", "harbor"]
        .map(|word| Term::from_entry(&book.entries[word]).unwrap());
    let mut pool = terms.each_ref();
    let random = RandomState::new();
    // Start the randomized scan at the only candidate that conflicts
    // with both others. The remaining two form an unambiguous pair.
    let offset = random.hash_one(&target.word) as usize % pool.len();
    pool.rotate_right(offset);
    let (_, q) = make_card(
        Mode::Missing,
        entry,
        &target,
        &pool,
        &random,
        &HashSet::new(),
    )
    .expect("lantern and blanket are valid together");
    assert!(!q.choices.contains(&"shade".into()));
}

#[test]
fn punctuation_and_mixed_part_labels_cannot_supply_a_missing_distractor() {
    let mut book = Lexicon::default();
    add(&mut book, "harbor", "n. sheltered port", SENTENCE);
    add(&mut book, "lamp", "n. light", "");
    add(&mut book, "---", "n. punctuation", "");
    add(&mut book, "hold", "n. / v. grasp", "");
    assert!(book.listening_round(Mode::Missing).questions.is_empty());
}

#[test]
fn dictionary_examples_use_original_lines_and_sightings_take_priority() {
    let mut book = Lexicon::default();
    add(&mut book, "carry", "搬运", "");
    add(&mut book, "smile", "vi. 微笑", "");
    add(&mut book, "bring", "vt. 带来", "");
    book.entries.get_mut("carry").unwrap().definition =
        "carry  /test/\n【语境】搬运\nv. 搬运；携带\n\nNo match here.\n译文 carry 译文\nThey carry boxes.\n他们搬箱子。\n💡 We carry bags.".into();
    let q = book.listening_round(Mode::Missing).questions.pop().unwrap();
    assert_eq!(q.cue, "They ____ boxes.");
    add(&mut book, "carry", "搬运", "「Carry」 this gently.");
    add(
        &mut book,
        "carry",
        "搬运",
        "They carry bags and carry boxes.",
    );
    let round = book.listening_round(Mode::Meaning);
    assert_eq!(round.questions.len(), 1);
    assert!(round.questions[0].choices.contains(&"搬运".into()));
    let played = book.listening_playback(&round.id, 0, Speed::Slow).unwrap();
    assert_eq!(played.text, "「Carry」 this gently.");
    book.entries.get_mut("carry").unwrap().sightings.clear();
    assert_eq!(book.answer_listening(&round.id, 0, 0).unwrap_err(), CHANGED);
}

#[test]
fn caps_rounds_prefers_due_words_and_does_not_repeat_a_sentence() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    for word in [
        "fence", "market", "garden", "bell", "flower", "road", "bridge", "tree", "station",
        "village", "house",
    ] {
        add(
            &mut book,
            word,
            &format!("n. definition of {word}"),
            &format!("We passed the {word}."),
        );
    }
    add(&mut book, "dawn", "n. daybreak", SENTENCE);
    book.test_reschedule("harbor", 1, 1);
    book.test_reschedule("dawn", 1, 2);
    let round = book.listening_round(Mode::Meaning);
    assert_eq!(round.questions.len(), 10);
    assert!(matches!(round.questions[0].cue.as_str(), "harbor" | "dawn"));
    assert_eq!(
        round
            .questions
            .iter()
            .filter(|q| matches!(q.cue.as_str(), "harbor" | "dawn"))
            .count(),
        1
    );
}

#[test]
fn wrong_word_and_per_mode_scores_survive_restart_without_echo_grades() {
    let file = std::env::temp_dir().join(format!("listen-{}.json", std::process::id()));
    std::fs::write(&file, b"[]").unwrap();
    let mut book = Lexicon::load_at(file.clone());
    fixture(&mut book);
    add(
        &mut book,
        "garden",
        "n. plot of land",
        "We planted a garden.",
    );
    let round = book.listening_round(Mode::Missing);
    let mut missed = String::new();
    for (i, q) in round.questions.iter().enumerate() {
        assert_eq!(book.answer_listening(&round.id, i, 0).unwrap_err(), CHANGED);
        let clip = book
            .listening_playback(&round.id, i, Speed::Normal)
            .unwrap();
        let word = if clip.text == SENTENCE {
            "harbor"
        } else {
            "garden"
        };
        let pick = (choice(q, word) + i) % 3;
        let result = book.answer_listening(&round.id, i, pick).unwrap();
        assert_eq!(result.correct, i == 0);
        assert_eq!(book.answer_listening(&round.id, i, pick).unwrap(), result);
        assert_eq!(
            book.answer_listening(&round.id, i, (pick + 1) % 3)
                .unwrap_err(),
            CHANGED
        );
        if !result.correct {
            missed = word.into();
        }
    }
    let mut loaded = Lexicon::load_at(file.clone());
    assert_eq!(
        loaded.answer_listening(&round.id, 1, 0).unwrap_err(),
        CHANGED
    );
    assert_eq!(loaded.today_queue().round.cards[0].word, missed);
    assert_eq!(loaded.due_count(), 1);
    assert_eq!(loaded.entries[&missed].lapses, 0);
    assert_eq!(loaded.echo_stats().today_reviewed, 0);
    assert_eq!(
        loaded.listening_round(Mode::Missing).score,
        Score {
            correct: 1,
            total: 2
        }
    );
    loaded.test_reschedule(&missed, 1, 1);
    let other = loaded.listening_round(Mode::Meaning);
    assert_eq!(other.score, Score::default());
    assert_eq!(other.questions[0].cue, missed);
    loaded
        .listening_playback(&other.id, 0, Speed::Fast)
        .unwrap();
    let wrong = choice(&other.questions[0], &loaded.entries[&missed].gloss[3..]);
    loaded
        .answer_listening(&other.id, 0, (wrong + 1) % 3)
        .unwrap();
    assert_eq!(loaded.entries[&missed].due, 1);
    std::fs::remove_file(file).unwrap();
}

#[test]
fn rejects_replaced_round_changed_terms_and_out_of_order_requests() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    let old = book.listening_round(Mode::Missing);
    let round = book.listening_round(Mode::Meaning);
    assert!(book.listening_playback(&old.id, 0, Speed::Normal).is_err());
    assert!(book
        .listening_playback(&round.id, 1, Speed::Normal)
        .is_err());
    book.listening_playback(&round.id, 0, Speed::Normal)
        .unwrap();
    assert_eq!(book.answer_listening(&round.id, 0, 3).unwrap_err(), CHANGED);
    assert_eq!(book.answer_listening(&round.id, 1, 0).unwrap_err(), CHANGED);
    book.entries.get_mut("lantern").unwrap().gloss = "n. changed".into();
    assert_eq!(book.answer_listening(&round.id, 0, 0).unwrap_err(), CHANGED);
    assert!(book.listening_scores.is_empty());
    assert_eq!(book.due_count(), 0);
}

#[test]
fn failed_write_keeps_old_score_and_due_then_retries_once() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    let old = Score {
        correct: 1,
        total: 2,
    };
    book.listening_scores.insert(Mode::Missing, old);
    let round = book.listening_round(Mode::Missing);
    let due = book.entries["harbor"].due;
    let pick = choice(&round.questions[0], "blanket");
    let file = std::env::temp_dir().join(format!("listen-blocked-{}.json", std::process::id()));
    std::fs::write(&file, b"[]").unwrap();
    book.persist = true;
    book.path = file.join("blocked");
    book.listening_playback(&round.id, 0, Speed::Fast).unwrap();
    assert_eq!(
        book.answer_listening(&round.id, 0, pick).unwrap_err(),
        "listeningSaveFailed"
    );
    assert_eq!(book.entries["harbor"].due, due);
    assert_eq!(book.listening_scores[&Mode::Missing], old);
    book.path = file.clone();
    book.answer_listening(&round.id, 0, pick).unwrap();
    let mut loaded = Lexicon::load_at(file.clone());
    assert_eq!(
        loaded.listening_scores[&Mode::Missing],
        Score {
            correct: 1,
            total: 3
        }
    );
    assert_eq!(loaded.due_count(), 1);
    std::fs::remove_file(file).unwrap();
}
