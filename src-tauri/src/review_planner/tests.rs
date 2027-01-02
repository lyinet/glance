use super::*;
use crate::lexicon::{day_key, day_num, Entry, INTERVALS};
use serde_json::json;

fn midnight(date: &str) -> u64 {
    day_num(date).unwrap() as u64 * DAY
}

fn schedule(book: &mut Lexicon, due: u64, count: usize) {
    for _ in 0..count {
        let word = format!("fixture-{}", book.entries.len());
        book.entries.insert(
            word.clone(),
            Entry {
                word,
                due,
                ..Entry::default()
            },
        );
    }
}

#[test]
fn leap_day_and_month_boundary_match_the_existing_srs_forecast() {
    let mut book = Lexicon::default();
    let start = midnight("2024-02-28");
    let ts = start + DAY - 1;
    schedule(&mut book, start - 1, 2);
    schedule(&mut book, ts, 1);
    schedule(&mut book, ts + 1, 3);
    schedule(&mut book, start + 2 * DAY, 4);
    schedule(&mut book, start + 14 * DAY - 1, 5);
    schedule(&mut book, start + 14 * DAY, 6);
    book.entries.get_mut("fixture-0").unwrap().miss_streak = 2;
    let often = book.entries.get_mut("fixture-3").unwrap();
    often.reviews = 5;
    often.lapses = 3;
    let preview = book.review_goal_forecast(5, ts).unwrap();
    assert_eq!(preview.overdue, 2);
    assert_eq!(preview.days[0].date, "2024-02-28");
    assert_eq!(preview.days[1].date, "2024-02-29");
    assert_eq!(preview.days[2].date, "2024-03-01");
    assert_eq!(preview.days[13].date, "2024-03-12");
    assert_eq!(preview.days[0].high_risk, 1);
    assert_eq!(preview.days[1].high_risk, 1);
    assert_eq!(
        preview.days.each_ref().map(|d| d.due),
        [3, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5]
    );
    for (day, other) in preview
        .days
        .iter()
        .zip(book.vocabulary_stats_at(ts).forecast)
    {
        assert_eq!((&day.date, day.due), (&other.date, other.due));
    }
    let next = book.review_goal_forecast(5, ts + 1).unwrap();
    assert_eq!(
        (next.overdue, next.days[0].due, next.days[13].due),
        (3, 6, 6)
    );
    assert_eq!(next.days[0].date, "2024-02-29");
}

#[test]
fn ordinary_february_and_new_year_have_no_gaps() {
    let book = Lexicon::default();
    for (date, tomorrow, end) in [
        ("2023-02-28", "2023-03-01", "2023-03-13"),
        ("2026-12-31", "2027-01-01", "2027-01-13"),
        ("2027-04-30", "2027-05-01", "2027-05-13"),
    ] {
        let days = book.review_goal_forecast(10, midnight(date)).unwrap().days;
        assert_eq!(days[1].date, tomorrow);
        assert_eq!(days[13].date, end);
    }
}

#[test]
fn inactive_distant_and_empty_schedules_never_offer_a_write() {
    let ts = midnight("2024-02-29");
    let mut book = Lexicon::default();
    assert_eq!(
        book.review_goal_forecast(1, ts).unwrap().suggested_goal,
        None
    );
    schedule(&mut book, 0, 2);
    schedule(&mut book, ts + 14 * DAY, 2);
    book.entries.get_mut("fixture-0").unwrap().archived = true;
    book.entries.get_mut("fixture-1").unwrap().stage = INTERVALS.len() as u8;
    book.daily_counts.insert(day_key(ts), 80);
    let empty = book.review_goal_forecast(1, ts).unwrap();
    assert_eq!((empty.suggested_goal, empty.overdue), (None, 0));
    assert!(empty
        .days
        .iter()
        .all(|d| d.due == 0 && d.current_backlog == 0));
    assert_eq!(book.apply_review_goal(&empty, ts).unwrap_err(), CHANGED);
    assert_eq!(book.daily_goal, 15);
}

#[test]
fn current_and_suggested_backlogs_carry_but_spare_slots_do_not() {
    let ts = midnight("2024-02-28");
    let mut book = Lexicon {
        daily_goal: 5,
        ..Lexicon::default()
    };
    book.daily_counts.insert(day_key(ts), 3);
    schedule(&mut book, ts - DAY, 4);
    schedule(&mut book, ts + DAY - 1, 5);
    schedule(&mut book, ts + DAY, 7);
    schedule(&mut book, ts + DAY * 5, 10);
    let preview = book.review_goal_forecast(1, ts).unwrap();
    assert_eq!(preview.capacity, 6);
    assert_eq!(preview.suggested_goal, Some(6));
    assert_eq!(
        preview.days.each_ref().map(|d| d.current_backlog),
        [7, 9, 4, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0]
    );
    assert_eq!(
        preview.days.each_ref().map(|d| d.suggested_backlog),
        [6, 7, 1, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0]
    );
    let enough = book.review_goal_forecast(2, ts).unwrap();
    assert_eq!(enough.capacity, 13);
    assert_eq!(enough.suggested_goal, Some(12));
    assert!(enough.days.iter().all(|d| d.suggested_backlog == 0));
    assert_eq!(book.daily_goal, 5);
    assert_eq!(book.entries["fixture-0"].due, ts - DAY);
    assert!(book.check_ins.is_empty());
}

#[test]
fn budget_and_app_bounds_do_not_turn_completed_ratings_into_new_demand() {
    let ts = midnight("2027-01-01");
    let mut book = Lexicon::default();
    for invalid in [0, 1441, u32::MAX] {
        assert_eq!(
            book.review_goal_forecast(invalid, ts).unwrap_err(),
            "plannerInvalid"
        );
    }
    book.daily_counts.insert(day_key(ts), u32::MAX);
    schedule(&mut book, ts + DAY, 1);
    assert_eq!(
        book.review_goal_forecast(5, ts).unwrap().suggested_goal,
        Some(5)
    );
    schedule(&mut book, ts, 2);
    let capped = book.review_goal_forecast(1440, ts).unwrap();
    assert_eq!(capped.suggested_goal, Some(100));
    assert_eq!(capped.days[0].suggested_backlog, 2);
    assert_eq!(capped.days[1].suggested_backlog, 0);
    schedule(&mut book, ts + 13 * DAY, 150);
    let short = book.review_goal_forecast(5, ts).unwrap();
    assert_eq!((short.capacity, short.suggested_goal), (33, Some(33)));
    assert_eq!(short.days[13].suggested_backlog, 117);
}

#[test]
fn apply_rechecks_date_progress_goal_and_schedule_even_when_peak_is_unchanged() {
    let ts = midnight("2024-02-29");
    let mut book = Lexicon::default();
    schedule(&mut book, ts + 7 * DAY, 12);
    let preview = book.review_goal_forecast(5, ts).unwrap();
    let mut changed = preview.clone();
    changed.suggested_goal = Some(99);
    assert_eq!(book.apply_review_goal(&changed, ts).unwrap_err(), CHANGED);
    assert_eq!(
        book.apply_review_goal(&preview, ts + DAY).unwrap_err(),
        CHANGED
    );
    book.daily_counts.insert(day_key(ts), 1);
    assert_eq!(book.apply_review_goal(&preview, ts).unwrap_err(), CHANGED);
    book.daily_counts.clear();
    book.daily_goal = 20;
    assert_eq!(book.apply_review_goal(&preview, ts).unwrap_err(), CHANGED);
    book.daily_goal = 15;
    schedule(&mut book, ts + DAY, 1);
    assert_eq!(
        book.review_goal_forecast(5, ts).unwrap().suggested_goal,
        preview.suggested_goal
    );
    assert_eq!(book.apply_review_goal(&preview, ts).unwrap_err(), CHANGED);
    assert!(book.check_ins.is_empty());
}

#[test]
fn applying_once_changes_the_saved_goal_and_calendar_without_rescheduling_cards() {
    let ts = midnight("2024-02-29");
    let file = std::env::temp_dir().join(format!("review-plan-{}.json", std::process::id()));
    std::fs::write(&file, b"[]").unwrap();
    let mut book = Lexicon::load_at(file.clone());
    schedule(&mut book, ts + DAY, 29);
    let preview = book.review_goal_forecast(3, ts).unwrap();
    let payload = serde_json::from_value(json!(preview)).unwrap();
    assert_eq!(book.apply_review_goal(&payload, ts).unwrap().daily_goal, 20);
    assert_eq!(book.apply_review_goal(&payload, ts).unwrap_err(), CHANGED);
    let reopened = Lexicon::load_at(file.clone());
    assert_eq!(reopened.echo_stats().daily_goal, 20);
    assert_eq!(reopened.entries.len(), 29);
    assert!(reopened
        .entries
        .values()
        .all(|e| e.due == ts + DAY && e.reviews == 0));
    assert!(reopened.daily_counts.is_empty());
    let calendar = json!(reopened.check_in_calendar(None, ts).unwrap());
    assert_eq!(calendar["days"][27]["goal"], 15);
    assert_eq!(calendar["days"][28]["goal"], 20);
    let same = book.review_goal_forecast(3, ts).unwrap();
    assert_eq!(book.apply_review_goal(&same, ts).unwrap_err(), CHANGED);
    std::fs::remove_file(file).unwrap();
}

#[test]
fn write_failure_rolls_back_the_goal_and_ledger_and_allows_retry() {
    let ts = midnight("2024-02-28");
    let mut book = Lexicon::default();
    schedule(&mut book, ts, 10);
    let preview = book.review_goal_forecast(3, ts).unwrap();
    let file =
        std::env::temp_dir().join(format!("review-plan-blocked-{}.json", std::process::id()));
    std::fs::write(&file, b"[]").unwrap();
    book.path = file.join("blocked");
    book.persist = true;
    assert_eq!(
        book.apply_review_goal(&preview, ts).unwrap_err(),
        "reviewGoalFailed"
    );
    assert_eq!(book.daily_goal, 15);
    assert!(book.check_ins.is_empty());
    assert_eq!(std::fs::read(&file).unwrap(), b"[]");
    book.path = file.clone();
    assert_eq!(book.apply_review_goal(&preview, ts).unwrap().daily_goal, 10);
    assert_eq!(Lexicon::load_at(file.clone()).daily_goal, 10);
    std::fs::remove_file(file).unwrap();
}
