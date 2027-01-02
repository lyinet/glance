use super::*;
use crate::lexicon::DAY;

fn add(book: &mut Lexicon, word: &str, gloss: &str, sentence: &str) {
    book.add_manual(word, gloss, sentence, "fixture").unwrap();
    book.test_reschedule(word, 1, now() + 3 * DAY);
}

fn fixture(book: &mut Lexicon) {
    add(
        book,
        "attention",
        "n. focus",
        "Please pay attention to the map.",
    );
    add(book, "repair", "vt. fix", "");
    add(book, "swim", "vi. move in water", "");
}

fn index(q: &Question, word: &str) -> usize {
    q.choices.iter().position(|s| s == word).unwrap()
}

#[test]
fn requires_an_attested_pair_and_two_distinct_same_part_distractors() {
    let mut book = Lexicon::default();
    for s in [
        "We made a decision in May.",
        "A decision was necessary.",
        "A handmade decision.",
        "They remade a decision.",
        "Make-a-decision!",
        "Make, a decision.",
        "Make a decision to make a change.",
        "They made a decision-maker.",
        "She can make a decision2.",
    ] {
        add(&mut book, "decision", "n. choice", s);
    }
    // Also test the filters directly, independently of the sighting cap.
    for s in [
        "We make. A decision!",
        "They make a decision_maker.",
        "We make a decision and made tea.",
        "They make a difference.",
    ] {
        assert!(extract("decision", s).is_none(), "{s}");
    }
    add(
        &mut book,
        "decision",
        "n. choice",
        "📌 We MADE  a decision in May.",
    );
    add(
        &mut book,
        "decision",
        "n. choice",
        "A decision was necessary.",
    );
    for (word, gloss) in [
        ("make", "v. create"),
        ("take", "v. take"),
        ("reach", "v. arrive"),
        ("quiet", "adj. silent"),
        ("book", "n. volume"),
        ("glow", "unknown"),
        ("run away", "v. flee"),
        ("pay", "n. wages"),
        ("print", "n./v. copy"),
        ("open", "v. unlock"),
        ("study", "v. learn"),
    ] {
        add(&mut book, word, gloss, "");
    }
    book.entries.get_mut("open").unwrap().archived = true;
    book.entries.get_mut("study").unwrap().stage = 8;
    assert!(book.collocation_round(Level::Normal).questions.is_empty());
    add(&mut book, "swim", "vi. swim", "");
    let round = book.collocation_round(Level::Normal);
    assert_eq!(round.questions.len(), 1);
    let q = &round.questions[0];
    assert_eq!(q.before, "📌 We ");
    assert_eq!(
        (&*q.bridge, &*q.anchor, &*q.after),
        ("  a ", "decision", " in May.")
    );
    let mut choices = q.choices.clone();
    choices.sort();
    assert_eq!(choices, ["make", "print", "swim"]);
    let public = serde_json::to_value(q).unwrap();
    assert!(public.get("expected").is_none() && !public.to_string().contains("MADE"));
    let receipt = book
        .answer_collocation(&round.id, 0, index(q, "make"))
        .unwrap();
    assert!(receipt.correct);
    assert_eq!(receipt.surface, "MADE");
    assert_eq!(receipt.word, "decision");
}

#[test]
fn dictionary_block_and_sightings_support_three_relationships_and_deduplicate_pairs() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    add(&mut book, "pay", "v. spend", "I paid attention.");
    add(&mut book, "rain", "n. water", "");
    book.entries.get_mut("rain").unwrap().definition =
        "rain  /test/\nn. heavy rain\n\nExpect heavy rain later.\n💡 heavy rain".into();
    add(&mut book, "bright", "adj. vivid", "");
    add(&mut book, "close", "adj. near", "");
    add(
        &mut book,
        "widely known",
        "familiar",
        "It is widely known here.",
    );
    add(&mut book, "silently", "adv. quietly", "");
    add(&mut book, "quickly", "adv. fast", "");
    add(&mut book, "danger", "n. heavy rain and danger", "");
    let round = book.collocation_round(Level::Normal);
    assert_eq!(round.questions.len(), 3);
    for (cue, part, answer) in [
        ("attention", Part::Verb, "pay"),
        ("rain", Part::Adjective, "heavy"),
        ("known", Part::Adverb, "widely"),
    ] {
        let q = round.questions.iter().find(|q| q.anchor == cue).unwrap();
        assert_eq!(q.part, Some(part));
        index(q, answer);
        if cue == "rain" {
            assert_eq!(q.before, "Expect ");
        }
    }
    book.entries.get_mut("rain").unwrap().archived = true;
    book.entries.get_mut("widely known").unwrap().stage = 8;
    assert_eq!(book.collocation_round(Level::Easy).questions.len(), 1);
}

#[test]
fn difficulty_changes_hints_and_distractor_preference() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    for word in ["put", "pin", "photograph"] {
        add(&mut book, word, "v. example", "");
    }
    for level in [Level::Easy, Level::Normal, Level::Hard] {
        let q = book.collocation_round(level).questions.remove(0);
        assert_eq!(q.part, (level != Level::Hard).then_some(Part::Verb));
        assert_eq!(q.initial, (level == Level::Easy).then_some('p'));
        let mut choices = q.choices;
        choices.sort();
        if level == Level::Easy {
            assert_eq!(choices, ["pay", "repair", "swim"]);
        }
        if level == Level::Hard {
            assert_eq!(choices, ["pay", "pin", "put"]);
        }
    }
}

#[test]
fn scores_survive_restart_per_level_and_misses_return_immediately_without_an_echo_grade() {
    let path = std::env::temp_dir().join(format!("collocation-{}.json", std::process::id()));
    std::fs::write(&path, b"[]").unwrap();
    let mut book = Lexicon::load_at(path.clone());
    fixture(&mut book);
    let due = book.entries["attention"].due;
    let first = book.collocation_round(Level::Normal);
    assert_eq!(first.score, Score::default());
    let correct = index(&first.questions[0], "pay");
    book.answer_collocation(&first.id, 0, correct).unwrap();
    assert_eq!(book.entries["attention"].due, due);
    assert_eq!(book.due_count(), 0);
    add(&mut book, "decision", "n. choice", "We make a decision.");
    let round = book.collocation_round(Level::Normal);
    assert_eq!(round.questions.len(), 2);
    let q = &round.questions[0];
    let wrong = index(q, "swim");
    let miss = book.answer_collocation(&round.id, 0, wrong).unwrap();
    assert!(!miss.correct);
    assert_eq!(miss.word, q.anchor);
    assert_eq!(book.answer_collocation(&round.id, 0, wrong).unwrap(), miss);
    assert_eq!(
        book.answer_collocation(&round.id, 0, (wrong + 1) % 3)
            .unwrap_err(),
        CHANGED
    );
    assert_eq!(book.due_count(), 1);
    let mut loaded = Lexicon::load_at(path.clone());
    assert_eq!(loaded.today_queue().round.cards[0].word, miss.word);
    assert_eq!(loaded.echo_stats().today_reviewed, 0);
    assert_eq!(loaded.entries[&miss.word].lapses, 0);
    assert_eq!(
        loaded.answer_collocation(&round.id, 0, wrong).unwrap_err(),
        CHANGED
    );
    assert_eq!(
        loaded.collocation_round(Level::Hard).score,
        Score::default()
    );
    assert_eq!(
        loaded.collocation_round(Level::Normal).score,
        Score {
            correct: 1,
            total: 2
        }
    );
    loaded.test_reschedule(&miss.word, 1, 1);
    let again = loaded.collocation_round(Level::Easy);
    assert_eq!(again.questions[0].anchor, miss.word);
    loaded
        .answer_collocation(&again.id, 0, index(&again.questions[0], "swim"))
        .unwrap();
    assert_eq!(loaded.entries[&miss.word].due, 1);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn rejects_stale_source_options_and_out_of_order_requests() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    let old = book.collocation_round(Level::Normal);
    let id = book.collocation_round(Level::Hard).id;
    for (run, i, choice) in [(&old.id, 0, 0), (&id, 0, 3), (&id, 1, 0)] {
        assert_eq!(
            book.answer_collocation(run, i, choice).unwrap_err(),
            CHANGED
        );
    }
    book.entries.get_mut("swim").unwrap().archived = true;
    assert_eq!(book.answer_collocation(&id, 0, 0).unwrap_err(), CHANGED);
    book.entries.get_mut("swim").unwrap().archived = false;
    book.entries.get_mut("attention").unwrap().sightings.clear();
    assert_eq!(book.answer_collocation(&id, 0, 0).unwrap_err(), CHANGED);
    assert!(book.collocation_scores.is_empty());
    assert_eq!(book.due_count(), 0);
}

#[test]
fn failed_atomic_write_restores_score_and_queue_then_allows_the_same_answer() {
    let mut book = Lexicon::default();
    fixture(&mut book);
    let round = book.collocation_round(Level::Normal);
    let wrong = index(&round.questions[0], "repair");
    let due = book.entries["attention"].due;
    let file = std::env::temp_dir().join(format!("collocation-blocked-{}", std::process::id()));
    std::fs::write(&file, b"[]").unwrap();
    book.persist = true;
    book.path = file.join("blocked");
    assert_eq!(
        book.answer_collocation(&round.id, 0, wrong).unwrap_err(),
        "collocationSaveFailed"
    );
    assert!(book.collocation_scores.is_empty());
    assert_eq!(book.entries["attention"].due, due);
    book.path = file.clone();
    book.answer_collocation(&round.id, 0, wrong).unwrap();
    let mut loaded = Lexicon::load_at(file.clone());
    assert_eq!(loaded.due_count(), 1);
    assert_eq!(
        loaded.collocation_scores[&Level::Normal],
        Score {
            correct: 0,
            total: 1
        }
    );
    std::fs::remove_file(file).unwrap();
}

#[test]
fn quoted_words_do_not_leak_the_answer_or_hide_a_valid_cue() {
    assert!(extract("attention", "Please pay attention to the word ‘pay’.").is_none());
    assert!(extract("attention", "I paid attention to 'pay'.").is_none());
    for sentence in ["She said ‘pay attention’.", "He said 'pay attention'."] {
        let found = extract("attention", sentence).unwrap();
        assert_eq!(&sentence[found.gap.0..found.gap.1], "pay");
        assert_eq!(&sentence[found.cue.0..found.cue.1], "attention");
    }
    for sentence in [
        "We re-pay attention.",
        "Please pay attention's price.",
        "They pre‑pay attention.",
    ] {
        assert!(extract("attention", sentence).is_none());
    }
}
