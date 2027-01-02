use super::*;
use crate::lexicon::{ReviewFocus, ReviewGrade::*};
use std::fs;

fn fixture(label: &str) -> Lexicon {
    let path = std::env::temp_dir().join(format!("leech-{label}-{}.json", std::process::id()));
    // Legacy data deliberately has no suspension flag or interval log.
    fs::write(&path, br#"[{"word":"river","gloss":"flow","due":1,"added":1,"reviews":6,
        "lapses":3,"last_forgot":99,"correct_streak":1,"stage":2,"interval_days":4}]"#).unwrap();
    Lexicon::load_at(path)
}

fn current(book: &Lexicon) -> Item {
    let mut list = book.leech_plan();
    assert_eq!(list.len(), 1);
    list.remove(0)
}

fn rate(book: &mut Lexicon, grade: ReviewGrade) -> String {
    let card = book.leech_round().cards.remove(0);
    book.leech_grade(&card.word, grade, card.leech_check.unwrap()).unwrap().undo_id.unwrap()
}

#[test]
fn legacy_threshold_orders_only_unresolved_active_words() {
    let mut book = fixture("threshold");
    let row = current(&book);
    assert_eq!((row.lapses, row.last_forgot, row.interval_setbacks), (3, 99, 0));
    for (word, lapses, last_forgot) in [
        ("two", 2, 200), ("older", 3, 80), ("many", 6, 50), ("newer", 3, 100),
        ("cleared", 8, 0), ("archived", 7, 7), ("mastered", 9, 500),
    ] {
        book.entries.insert(word.into(), Entry {
            word: word.into(), lapses, last_forgot, archived: word == "archived",
            stage: if word == "mastered" { 8 } else { 0 }, ..Entry::default()
        });
    }
    let words: Vec<_> = book.leech_plan().into_iter().map(|r| r.marker.word).collect();
    assert_eq!(words, ["many", "newer", "river", "older"]);
    assert_eq!(book.leech_round().cards.len(), 4);
    fs::remove_file(book.path).unwrap();
}

#[test]
fn real_interval_drops_qualify_before_three_lapses_and_undo_restores_evidence() {
    let mut book = fixture("drops");
    let e = book.entries.get_mut("river").unwrap();
    e.lapses = 0;
    e.last_forgot = 0;
    e.correct_streak = 0;
    book.grade_due("river", Again).unwrap();
    assert_eq!(book.entries["river"].interval_setbacks, 1);
    assert!(book.leech_plan().is_empty());
    book.grade_focused(ReviewFocus::Wrong, "river", Good).unwrap();
    let reply = book.grade_focused(ReviewFocus::Wrong, "river", Again).unwrap();
    let row = current(&Lexicon::load_at(book.path.clone()));
    assert_eq!((row.lapses, row.interval_setbacks), (2, 2));
    book.undo_grade("river", &reply.undo_id.unwrap()).unwrap();
    assert!(Lexicon::load_at(book.path.clone()).leech_plan().is_empty());
    assert_eq!(book.entries["river"].interval_setbacks, 1);
    let mut copy = book.entries["river"].clone();
    Lexicon::rate_entry(&mut copy, Again, now(), true, 100);
    assert_eq!(copy.interval_setbacks, 1);
    copy.interval_days = 1.0;
    Lexicon::rate_entry(&mut copy, Again, now(), false, 100);
    assert_eq!(copy.interval_setbacks, 1);
    fs::remove_file(book.path).unwrap();
}

#[test]
fn note_and_relearn_persist_without_forging_another_review() {
    let mut book = fixture("relearn");
    let before = current(&book);
    let action = serde_json::from_str(r#"{"note":"  picture a bend  "}"#).unwrap();
    let noted = book.leech_edit(before.clone(), action).unwrap();
    assert_eq!(noted.note, "picture a bend");
    assert_eq!(book.leech_edit(before, Action::Suspend), Err("leechChanged"));
    let reset = book.leech_edit(noted, Action::Relearn).unwrap();
    let reopened = Lexicon::load_at(book.path.clone());
    assert_eq!(current(&reopened), reset);
    let e = &reopened.entries["river"];
    assert_eq!((e.stage, e.interval_days, e.ease, e.correct_streak), (0, 0.0, DEFAULT_EASE, 0));
    assert_eq!((e.lapses, e.reviews, e.last_forgot), (3, 6, 99));
    assert_eq!(e.note, "picture a bend");
    assert_eq!(reopened.today_queue().ready_count, 1);
    assert_eq!(reopened.leech_round().cards[0].preview.good, 1.0);
    assert!(!serde_json::to_string(&reopened.leech_round()).unwrap().contains("picture a bend"));
    fs::remove_file(book.path).unwrap();
}

#[test]
fn suspended_survives_reload_blocks_grades_and_encounters_then_resumes_due_now() {
    let mut book = fixture("pause");
    let before = current(&book);
    assert_eq!(book.due_count(), 1);
    let paused = book.leech_edit(before.clone(), Action::Suspend).unwrap();
    assert_eq!(book.due_count(), 0);
    let mut book = Lexicon::load_at(book.path.clone());
    assert_eq!(current(&book), paused);
    assert!(paused.suspended);
    assert!(book.leech_round().cards.is_empty());
    assert!(book.today_queue().items.is_empty());
    assert!(book.focused_book(ReviewFocus::Stubborn).is_empty());
    assert_eq!(book.grade_due("river", Good).unwrap_err(), GradeError::Stale);
    assert_eq!(book.leech_grade("river", Good, before.marker).unwrap_err(), GradeError::Stale);
    assert!(book.review_grade("river", Again).is_none());
    book.scan("A river bends.", "Test");
    assert_eq!(current(&book), paused);
    assert_eq!(book.leech_edit(paused.clone(), Action::Relearn), Err("leechChanged"));
    let t = now();
    let resumed = book.leech_edit(paused, Action::Resume).unwrap();
    assert!((t..=now()).contains(&resumed.marker.due));
    assert!(!resumed.suspended);
    assert_eq!(resumed.interval_days, 4.0);
    assert_eq!(book.due_count(), 1);
    let reopened = Lexicon::load_at(book.path.clone());
    assert_eq!(reopened.today_queue().round.cards[0].word, "river");
    assert_eq!(current(&reopened), resumed);
    fs::remove_file(book.path).unwrap();
}

#[test]
fn graduation_uses_all_review_paths_hard_breaks_streak_undo_reopens_plan() {
    let mut book = fixture("graduate");
    book.leech_edit(current(&book), Action::Relearn).unwrap();
    let stale = current(&book);
    book.grade_due("river", Good).unwrap();
    assert_eq!(current(&book).correct_streak, 1);
    assert_eq!(book.leech_grade("river", Good, stale.marker).unwrap_err(), GradeError::Stale);
    rate(&mut book, Hard);
    assert_eq!(current(&book).correct_streak, 0);
    rate(&mut book, Good);
    rate(&mut book, Easy);
    let prior = current(&book);
    assert_eq!(prior.correct_streak, 2);
    let undo = rate(&mut book, Good);
    assert!(book.leech_plan().is_empty());
    assert!(Lexicon::load_at(book.path.clone()).leech_plan().is_empty());
    assert_eq!(book.focused_book(ReviewFocus::Stubborn).len(), 1);
    book.undo_grade("river", &undo).unwrap();
    assert_eq!(current(&Lexicon::load_at(book.path.clone())), prior);
    rate(&mut book, Again);
    assert_eq!((current(&book).correct_streak, current(&book).lapses), (0, 4));
    fs::remove_file(book.path).unwrap();
}

#[test]
fn edits_fail_atomically_and_unarchive_is_an_explicit_resume() {
    let mut book = fixture("write");
    let row = current(&book);
    assert_eq!(book.leech_edit(row.clone(), Action::Note("x".repeat(501))), Err("leechNoteInvalid"));
    let path = book.path.clone();
    book.path = path.join("blocked");
    for action in [Action::Suspend, Action::Note("draft".into()), Action::Relearn] {
        assert_eq!(book.leech_edit(row.clone(), action), Err("leechSaveFailed"));
        assert_eq!(current(&book), row);
        assert_eq!(book.due_count(), 1);
    }
    book.path = path;
    book.leech_edit(row, Action::Suspend).unwrap();
    let t = now();
    let resumed = book.toggle_archive("river").unwrap();
    assert!(!resumed.archived && !resumed.leech_suspended && resumed.due >= t);
    assert_eq!(Lexicon::load_at(book.path.clone()).today_queue().ready_count, 1);
    fs::remove_file(book.path).unwrap();
}
