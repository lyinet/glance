use super::*;
use crate::lexicon::TagLimits;
use std::{fs, path::PathBuf};

struct Fixture(PathBuf);

impl Fixture {
    fn new(label: &str) -> Self {
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "glance-exam-{label}-{}-{stamp}",
            std::process::id()
        ));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("lexicon.json"), b"[]").unwrap();
        Self(dir)
    }

    fn load(&self) -> Lexicon {
        Lexicon::load_at(self.0.join("lexicon.json"))
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        for file in [
            "lexicon.json",
            "exam-plan.json",
            "lexicon.json.v0.pre-migrate.bak",
        ] {
            let _ = fs::remove_file(self.0.join(file));
        }
        let _ = fs::remove_dir(&self.0);
    }
}

fn add(book: &mut Lexicon, name: &str, reviews: u32, due: u64) {
    book.entries.insert(
        name.into(),
        Entry {
            word: name.into(),
            reviews,
            due,
            added: 1,
            gloss: format!("meaning of {name}"),
            tags: vec!["unit".into()],
            ..Entry::default()
        },
    );
}

fn day(date: &str) -> u64 {
    parse(date).unwrap() as u64 * DAY
}

fn quotas(plan: &Schedule) -> Vec<(usize, usize)> {
    plan.days.iter().map(|q| (q.new_words, q.review)).collect()
}

#[test]
fn leap_day_carry_over_early_progress_and_date_edit() {
    let dir = Fixture::new("calendar");
    let mut book = dir.load();
    let t = day("2028-02-28") + DAY - 1;
    for i in 0..8 {
        add(
            &mut book,
            &format!("term{i}"),
            if i < 5 { 0 } else { 4 },
            t + i,
        );
    }
    add(&mut book, "old", 2, t);
    add(&mut book, "hidden", 0, t);
    book.entries.get_mut("old").unwrap().stage = 8;
    book.entries.get_mut("hidden").unwrap().archived = true;
    let before = book.entries.clone();
    let plan = book
        .set_exam_date(Some("2028-03-01".into()), 8, t)
        .unwrap()
        .unwrap();
    assert_eq!(book.entries, before);
    assert_eq!(plan.total, 8);
    assert_eq!(quotas(&plan), [(3, 0), (0, 3), (2, 0)]);
    assert_eq!(plan.days[1].date, "2028-02-29");
    let view = |ts| book.exam_plan(ts).unwrap().unwrap();
    let behind = view(t + 1);
    assert_eq!(behind.adjustment, -3);
    assert_eq!(quotas(&behind), [(1, 3), (4, 0)]);
    assert_eq!(quotas(&view(t + DAY + 1)), [(5, 3)]);
    let expired = view(t + 2 * DAY + 1);
    assert!(expired.days.is_empty() && expired.card.is_none());
    for word in ["term0", "term1", "term2", "term6"] {
        let entry = book.entries.get_mut(word).unwrap();
        entry.reviews += 2;
        entry.due = t + 4 * DAY;
    }
    let after = book.exam_plan(t).unwrap().unwrap();
    assert_eq!(after.completed, 4);
    assert_eq!(after.adjustment, 1);
    assert_eq!(quotas(&after), [(0, 0), (0, 2), (2, 0)]);
    assert!(after.card.is_none());
    let shorter = book.set_exam_date(Some(day_key(t)), 8, t).unwrap().unwrap();
    assert_eq!(shorter.completed, 4);
    assert_eq!(quotas(&shorter), [(2, 2)]);
    assert_eq!(book.set_exam_date(None, 8, t).unwrap(), None);
    assert_eq!(book.exam_plan(t).unwrap(), None);
}

#[test]
fn rejects_past_noncanonical_and_impossible_dates_and_preserves_saved_plan() {
    let dir = Fixture::new("dates");
    let book = dir.load();
    let t = day("2027-01-01");
    assert_eq!(book.set_exam_date(Some(day_key(t)), 0, t), Err(INVALID));
    assert_eq!(
        book.set_exam_date(Some(day_key(t)), 1_000_001, t),
        Err(INVALID)
    );
    assert_eq!(book.exam_plan(t).unwrap(), None);
    let original = book
        .set_exam_date(Some(day_key(t + 365 * DAY)), 10, t)
        .unwrap();
    assert_eq!(original.as_ref().unwrap().days.len(), 366);
    for bad in [
        "2026-12-31",
        "2027-02-29",
        "2027-04-31",
        "2027-1-1",
        "2028-01-02",
        "x",
    ] {
        assert_eq!(book.set_exam_date(Some(bad.into()), 10, t), Err(INVALID));
        assert_eq!(book.exam_plan(t).unwrap(), original);
    }
    fs::write(dir.0.join("exam-plan.json"), b"{").unwrap();
    assert_eq!(book.exam_plan(t), Err(LOAD));
    assert_eq!(book.set_exam_date(Some(day_key(t)), 10, t), Err(LOAD));
}

#[test]
fn live_grade_reload_ordinary_review_and_undo_count_each_word_once() {
    let dir = Fixture::new("ratings");
    let mut book = dir.load();
    let t = now();
    let date = day_key(t);
    add(&mut book, "apple", 0, t + DAY);
    add(&mut book, "bridge", 2, t + 2 * DAY);
    let plan = book
        .set_exam_date(Some(date.clone()), 2, t)
        .unwrap()
        .unwrap();
    let marker = plan.card.unwrap().marker;
    assert_eq!(marker.word, "apple");
    assert_eq!(
        book.grade_exam(&date, "2000-01-01", 2, marker.clone(), true)
            .unwrap_err(),
        GradeError::Stale
    );
    let stats = book
        .grade_exam(&date, &date, 2, marker.clone(), true)
        .unwrap();
    assert_eq!(book.entries["apple"].due, t + DAY);
    assert_eq!(
        book.grade_exam(&date, &date, 2, marker.clone(), true)
            .unwrap_err(),
        GradeError::Stale
    );
    let loaded = dir.load().exam_plan(t).unwrap().unwrap();
    assert_eq!(quotas(&loaded), [(0, 1)]);
    book.undo_grade("apple", &stats.undo_id.unwrap()).unwrap();
    assert_eq!(quotas(&book.exam_plan(t).unwrap().unwrap()), [(1, 1)]);
    book.grade_exam(&date, &date, 2, marker, false).unwrap();
    assert_eq!(book.today_queue().items[0].word, "apple");
    book.grade_due("apple", ReviewGrade::Good).unwrap();
    assert_eq!(book.exam_plan(t).unwrap().unwrap().completed, 1);
    book.review_grade("bridge", ReviewGrade::Good).unwrap();
    let completed = dir.load().exam_plan(t).unwrap().unwrap();
    assert_eq!((completed.completed, completed.total), (2, 2));
    assert_eq!(quotas(&completed), [(0, 0)]);
    assert!(completed.card.is_none());
}

#[test]
fn new_arrivals_archives_deletion_tag_limits_and_a_new_exam_after_expiry() {
    let dir = Fixture::new("changes");
    let mut book = dir.load();
    let t = now();
    let date = day_key(t);
    book.set_exam_date(Some(date.clone()), 1, t).unwrap();
    let added = book
        .add_reading_word("orange", "a fruit", "")
        .unwrap()
        .entry;
    let view = book.exam_plan(t).unwrap().unwrap();
    assert_eq!(quotas(&view), [(1, 0)]);
    let marker = view.card.unwrap().marker;
    book.entries.get_mut("orange").unwrap().tags = vec!["unit".into()];
    book.set_tag_plan(
        "unit".into(),
        Some(TagLimits {
            new_limit: 0,
            review_limit: 0,
        }),
    )
    .unwrap();
    assert!(book.exam_plan(t).unwrap().unwrap().card.is_none());
    assert_eq!(
        book.grade_exam(&date, &date, 1, marker, true).unwrap_err(),
        GradeError::Stale
    );
    book.entries.get_mut("orange").unwrap().archived = true;
    assert_eq!(book.exam_plan(t).unwrap().unwrap().shortfall, 1);
    book.entries.insert(added.word.clone(), added);
    book.review_grade("orange", ReviewGrade::Good).unwrap();
    let reset = book
        .set_exam_date(Some(day_key(t + DAY)), 1, t + DAY)
        .unwrap()
        .unwrap();
    assert_eq!(quotas(&reset), [(0, 1)]);
    book.remove("orange").unwrap();
    assert_eq!(book.exam_plan(t + DAY).unwrap().unwrap().shortfall, 1);
}

#[test]
fn smaller_target_preserves_all_srs_buckets_and_repeated_ratings_do_not_fill_the_goal() {
    let dir = Fixture::new("srs");
    let mut book = dir.load();
    let t = day("2028-08-08");
    for (word, due) in [
        ("late", t - DAY),
        ("due", t),
        ("next", t + DAY),
        ("later", t + 3 * DAY),
    ] {
        add(&mut book, word, 4, due);
    }
    add(&mut book, "fresh", 0, t);
    let date = day_key(t + DAY);
    let original = book.entries.clone();
    let tiny = book
        .set_exam_date(Some(date.clone()), 1, t)
        .unwrap()
        .unwrap();
    assert_eq!(quotas(&tiny), [(0, 2), (0, 1)]);
    let full = book
        .set_exam_date(Some(date.clone()), 5, t)
        .unwrap()
        .unwrap();
    assert_eq!(quotas(&full), [(1, 2), (0, 2)]);
    assert_eq!(book.entries, original);
    let late = book.entries.get_mut("late").unwrap();
    late.reviews += 3;
    late.due = t + DAY;
    let live = book.exam_plan(t).unwrap().unwrap();
    assert_eq!(live.completed, 1);
    assert_eq!(live.days[0].scheduled, 1);
    assert_eq!((live.days[1].scheduled, live.days[1].repeats), (2, 1));
    assert_eq!(
        live.days
            .iter()
            .map(|q| q.new_words + q.review)
            .sum::<usize>(),
        5
    );
    let larger = book.set_exam_date(Some(date), 8, t).unwrap().unwrap();
    assert_eq!((larger.completed, larger.shortfall), (1, 3));
    assert_eq!(
        larger
            .days
            .iter()
            .map(|q| q.new_words + q.review - q.repeats)
            .sum::<usize>(),
        7
    );
}

#[test]
fn rebalances_across_every_remaining_date_without_changing_the_goal_on_each_click() {
    let dir = Fixture::new("reflow");
    let mut book = dir.load();
    let t = day("2028-12-30");
    for i in 0..12 {
        add(&mut book, &format!("t{i}"), 0, t);
    }
    let date = day_key(t + 3 * DAY);
    let plan = book
        .set_exam_date(Some(date.clone()), 12, t)
        .unwrap()
        .unwrap();
    assert_eq!(quotas(&plan), [(3, 0); 4]);
    let next = t + DAY;
    let late = book.exam_plan(next).unwrap().unwrap();
    assert_eq!(late.adjustment, -3);
    assert_eq!(quotas(&late), [(4, 0); 3]);
    for i in 0..7 {
        let card = book.entries.get_mut(&format!("t{i}")).unwrap();
        card.reviews = 1;
        card.due = t + 5 * DAY;
        book.daily_counts.insert(day_key(next), i + 1);
        let live = book.exam_plan(next).unwrap().unwrap();
        assert_eq!(
            live.days[0].new_words,
            4usize.saturating_sub(i as usize + 1)
        );
    }
    let ahead = book.set_exam_date(Some(date), 12, next).unwrap().unwrap();
    assert_eq!(ahead.adjustment, 1);
    assert_eq!(quotas(&ahead), [(0, 0), (3, 0), (2, 0)]);
    assert_eq!(ahead.days[1].date, "2029-01-01");
}

#[test]
fn reserved_slots_never_postpone_an_available_card_beyond_today() {
    let dir = Fixture::new("reserved");
    let mut book = dir.load();
    let t = day("2028-03-01");
    add(&mut book, "oak", 1, t + 30 * DAY);
    let due = book.entries["oak"].due;
    let view = book
        .set_exam_date(Some(day_key(t + 2 * DAY)), 3, t)
        .unwrap()
        .unwrap();
    assert_eq!(view.shortfall, 2);
    assert_eq!(quotas(&view), [(0, 1), (1, 0), (1, 0)]);
    assert_eq!(view.card.unwrap().marker.word, "oak");
    assert_eq!(book.entries["oak"].due, due);
}
