use super::*;
use crate::lexicon::{ReviewEvent, ReviewGrade, KEEP_DAYS};

fn ts(date: &str) -> u64 {
    valid_day(date).unwrap() as u64 * DAY
}

fn fixture(rows: &[(&str, u32)]) -> Lexicon {
    let mut book = Lexicon::default();
    book.daily_goal = 5;
    for &(date, n) in rows {
        book.daily_counts.insert(date.to_owned(), n);
    }
    book
}

fn current(book: &Lexicon, date: &str) -> Calendar {
    book.check_in_calendar(None, ts(date)).unwrap()
}

fn patch(book: &mut Lexicon, date: &str, today: &str) -> Result<Calendar, &'static str> {
    book.make_up_check_in(date, today, ts(today))
}

#[test]
fn goal_is_inclusive_today_has_grace_and_the_echo_streak_is_separate() {
    let mut book = fixture(&[
        ("2024-02-26", 1),
        ("2024-02-27", 5),
        ("2024-02-28", 6),
        ("2024-02-29", 4),
    ]);
    let leap = current(&book, "2024-02-29");
    assert_eq!(leap.days.len(), 29);
    assert_eq!(
        (leap.current, leap.best, leap.met, leap.missed),
        (2, 2, 2, 26)
    );
    assert_eq!(leap.days[28].status, Status::Open);
    assert_eq!(book.progress_at(ts("2024-02-29")).current_streak, 4);
    let march = current(&book, "2024-03-01");
    assert_eq!((march.current, march.best), (0, 2));
    assert_eq!(march.days[1].status, Status::Future);
    let undo = book.record_review_at(ts("2024-03-01") - 1);
    let at_midnight = current(&book, "2024-03-01");
    assert_eq!((at_midnight.current, at_midnight.best), (3, 3));
    let feb = book
        .check_in_calendar(Some("2024-02"), ts("2024-03-01"))
        .unwrap();
    assert_eq!(
        (feb.met, feb.made_up, feb.missed, feb.remaining),
        (3, 0, 26, 0)
    );
    assert_eq!(feb.days[28].status, Status::Met);
    book.undo_review_day(undo);
    assert_eq!(current(&book, "2024-03-01").current, 0);
}

#[test]
fn two_makeups_bridge_gaps_reset_each_month_and_never_invent_ratings() {
    let mut book = fixture(&[
        ("2023-12-30", 7),
        ("2024-01-01", 1),
        ("2024-01-03", 5),
        ("2024-01-04", 5),
    ]);
    let counts = book.daily_counts.clone();
    let first = patch(&mut book, "2024-01-01", "2024-01-04").unwrap();
    assert_eq!((first.remaining, first.current, first.made_up), (1, 2, 1));
    let second = patch(&mut book, "2024-01-02", "2024-01-04").unwrap();
    assert_eq!(
        (
            second.current,
            second.best,
            second.remaining,
            second.met,
            second.made_up,
            second.missed
        ),
        (4, 4, 0, 2, 2, 0)
    );
    assert_eq!(second.days[0].reviewed, Some(1));
    assert_eq!(second.days[1].reviewed, Some(0));
    assert_eq!(
        patch(&mut book, "2024-01-02", "2024-01-04")
            .unwrap()
            .remaining,
        0
    );
    assert_eq!(
        patch(&mut book, "2024-01-05", "2024-01-06").unwrap_err(),
        "checkInLimit"
    );
    assert_eq!(current(&book, "2024-02-01").remaining, 2);
    assert_eq!(
        patch(&mut book, "2024-02-01", "2024-02-02")
            .unwrap()
            .remaining,
        1
    );
    assert_eq!(book.daily_counts, counts);
    assert!(book.review_events.as_ref().is_none_or(Vec::is_empty));
    assert_eq!(book.progress_at(ts("2024-01-04")).current_streak, 2);
}

#[test]
fn streak_crosses_new_year_and_leap_day_and_missed_days_only_break_it_after_midnight() {
    let mut book = fixture(&[
        ("2023-12-30", 5),
        ("2023-12-31", 5),
        ("2024-01-02", 5),
        ("2024-02-28", 7),
        ("2024-02-29", 5),
        ("2024-03-02", 7),
    ]);
    assert_eq!(
        patch(&mut book, "2024-01-01", "2024-01-02")
            .unwrap()
            .current,
        4
    );
    assert_eq!(current(&book, "2024-03-01").current, 2);
    let result = patch(&mut book, "2024-03-01", "2024-03-02").unwrap();
    assert_eq!((result.current, result.best), (4, 4));
    assert_eq!(current(&book, "2024-03-03").current, 4);
    assert_eq!(current(&book, "2024-03-04").current, 0);
    assert_eq!(current(&book, "2100-02-28").days.len(), 28);
    assert_eq!(current(&book, "2000-02-29").days.len(), 29);
}

#[test]
fn only_past_missed_canonical_dates_in_the_current_utc_month_are_eligible() {
    let mut book = fixture(&[("2024-02-01", 5), ("2024-02-30", 9), ("2024-02-29", 5)]);
    let today = "2024-02-28";
    let data = current(&book, today);
    assert_eq!((data.met, data.best, data.days[28].reviewed), (1, 1, None));
    for date in [
        "2024-02-01",
        "2024-01-31",
        today,
        "2024-02-29",
        "2024-02-30",
        "2024-02-00",
        "2024-02-2",
        "2024-2-02",
        "2024-02-+2",
        "2024-02-02x",
        "💡",
        "",
    ] {
        assert_eq!(
            patch(&mut book, date, today).unwrap_err(),
            CHANGED,
            "{date}"
        );
    }
    for month in ["2024-03", "2024-00", "2024-2", "2024-13", "2023-02-01", ""] {
        assert_eq!(
            book.check_in_calendar(Some(month), ts(today)).unwrap_err(),
            CHANGED
        );
    }
    assert_eq!(
        book.make_up_check_in("2024-02-02", today, ts("2024-02-29"))
            .unwrap_err(),
        CHANGED
    );
    assert_eq!(
        patch(&mut book, "2024-02-29", "2024-03-01").unwrap_err(),
        CHANGED
    );
    assert!(book.check_ins.is_empty());
}

#[test]
fn changing_the_goal_keeps_past_targets_and_persists_makeups_after_restart() {
    let path = std::env::temp_dir().join(format!("check-in-{}.json", std::process::id()));
    std::fs::write(
        &path,
        br#"{"schema_version":1,"daily_goal":5,"daily_counts":{"2024-02-27":5,"2024-02-29":8}}"#,
    )
    .unwrap();
    let mut book = Lexicon::load_at(path.clone());
    let today = "2024-02-29";
    assert_eq!(current(&book, today).met, 2);
    book.set_goal_at(10, ts(today)).unwrap();
    book.set_goal_at(9, ts(today) + 1).unwrap();
    assert_eq!(current(&book, today).met, 1);
    patch(&mut book, "2024-02-28", today).unwrap();
    let mut loaded = Lexicon::load_at(path.clone());
    let c = current(&loaded, today);
    assert_eq!((c.current, c.met, c.made_up, c.remaining), (2, 1, 1, 1));
    assert_eq!(c.days[26].goal, 5);
    assert_eq!(c.days[27].status, Status::Makeup);
    assert_eq!((c.days[28].goal, c.days[28].status), (9, Status::Open));
    loaded.set_goal_at(5, ts("2024-03-01")).unwrap();
    let previous = loaded
        .check_in_calendar(Some("2024-02"), ts("2024-03-01"))
        .unwrap();
    assert_eq!(
        (previous.days[28].goal, previous.days[28].status),
        (9, Status::Missed)
    );
    std::fs::remove_file(path).unwrap();
}

#[test]
fn save_failure_rolls_back_quota_goal_and_disk_and_retry_credits_once() {
    let file = std::env::temp_dir().join(format!("check-in-fail-{}.json", std::process::id()));
    std::fs::write(&file, b"[]").unwrap();
    let mut book = Lexicon::load_at(file.clone());
    // Loading a legacy array upgrades the file before either write below.
    let before = std::fs::read(&file).unwrap();
    let today = "2025-04-30";
    book.path = file.join("blocked");
    assert_eq!(
        patch(&mut book, "2025-04-29", today).unwrap_err(),
        "checkInSaveFailed"
    );
    assert!(book.set_goal_at(42, ts(today)).is_err());
    assert!(book.check_ins.is_empty());
    assert_eq!(book.daily_goal, 15);
    assert_eq!(current(&book, today).remaining, 2);
    assert_eq!(std::fs::read(&file).unwrap(), before);
    book.path = file.clone();
    patch(&mut book, "2025-04-29", today).unwrap();
    let mut loaded = Lexicon::load_at(file.clone());
    assert_eq!(
        patch(&mut loaded, "2025-04-29", today).unwrap().remaining,
        1
    );
    std::fs::remove_file(file).unwrap();
}

#[test]
fn archived_goals_survive_count_pruning_and_undo_retains_unrelated_makeups() {
    let mut book = fixture(&[]);
    let start = ts("2024-01-01");
    for day in 0..=KEEP_DAYS as u64 {
        for _ in 0..5 {
            book.record_review_at(start + day * DAY);
        }
    }
    assert_eq!(book.daily_counts.len(), 120);
    let now = start + KEEP_DAYS as u64 * DAY;
    assert_eq!(book.check_in_calendar(None, now).unwrap().current, 121);
    let january = book.check_in_calendar(Some("2024-01"), now).unwrap();
    assert_eq!(january.days[0].status, Status::Met);
    assert_eq!(january.days[0].reviewed, None);
    let undo = book.record_review_at(ts("2024-05-03"));
    patch(&mut book, "2024-05-02", "2024-05-03").unwrap();
    book.undo_review_day(undo);
    assert_eq!(book.check_ins.archived.len(), 1);
    assert_eq!(current(&book, "2024-05-03").made_up, 1);
}

#[test]
fn saved_ratings_and_undo_change_the_calendar_without_double_counting_events() {
    let mut book = fixture(&[]);
    book.add_manual("sample", "demo", "", "test").unwrap();
    let mut last = None;
    for _ in 0..5 {
        last = book
            .review_grade("sample", ReviewGrade::Again)
            .unwrap()
            .undo_id;
    }
    let now = now();
    let calendar = book.check_in_calendar(None, now).unwrap();
    let today = calendar
        .days
        .iter()
        .find(|d| d.date == calendar.today)
        .unwrap();
    assert_eq!((today.reviewed, today.status), (Some(5), Status::Met));
    book.undo_grade("sample", &last.unwrap()).unwrap();
    let calendar = book.check_in_calendar(None, now).unwrap();
    assert_eq!(calendar.met, 0);
    for _ in 0..5 {
        book.review_events.as_mut().unwrap().push(ReviewEvent {
            ts: ts("2000-02-29"),
            elapsed_secs: None,
            correct: true,
            new_word: None,
        });
    }
    assert_eq!(book.check_in_calendar(Some("2000-02"), now).unwrap().met, 1);
}
