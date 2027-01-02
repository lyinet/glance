use super::*;
use crate::lexicon::{day_num, Entry};
use serde_json::json;
use std::fs;

fn time(day: u64, hour: u64, minute: u64) -> Clock {
    let start = day_num("2024-02-28").unwrap() as u64;
    Clock::new((start + day) * DAY + hour * 3600 + minute * 60, 0)
}

fn plan() -> Plan {
    Plan {
        enabled: true,
        threshold: 2,
        ..Plan::default()
    }
}

fn book() -> Lexicon {
    let mut book = Lexicon::default();
    let now = time(0, 10, 15).ts;
    for (word, due) in [
        ("past", now - DAY),
        ("now", now),
        ("later", now + 1800),
        ("tomorrow", now + DAY),
        ("mastered", 0),
        ("archived", 0),
    ] {
        book.entries.insert(
            word.into(),
            Entry {
                word: word.into(),
                due,
                stage: if word == "mastered" { 8 } else { 0 },
                archived: word == "archived",
                ..Entry::default()
            },
        );
    }
    book
}

fn path(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "glance-reminder-{}-{name}.json",
        std::process::id()
    ))
}

#[test]
fn defaults_are_off_and_preview_cannot_write_or_fire() {
    let path = path("preview");
    let mut store = Store::load_at(path.clone());
    let mut book = book();
    let clock = time(0, 11, 0);
    let saved = store.preview(None, clock, &mut book).unwrap();
    assert_eq!(saved.status, Status::Off);
    assert_eq!(saved.plan.minute, 540);
    assert_eq!(saved.plan.threshold, 5);
    let preview = store.preview(Some(plan()), clock, &mut book).unwrap();
    assert_eq!(preview.status, Status::Ready);
    assert_eq!(preview.local_date, "2024-02-28");
    assert!(store.poll(clock, &mut book).unwrap().is_none());
    assert!(!path.exists());
}

#[test]
fn invalid_minutes_threshold_and_zero_length_quiet_hours_cannot_replace_a_plan() {
    let p = path("bounds");
    let mut store = Store::load_at(p.clone());
    let clock = time(0, 11, 0);
    store.save(plan(), clock).unwrap();
    let original = fs::read(&p).unwrap();
    for bad in [
        Plan {
            minute: 1440,
            ..plan()
        },
        Plan {
            quiet_start: 1440,
            ..plan()
        },
        Plan {
            quiet_end: 1440,
            ..plan()
        },
        Plan {
            threshold: 0,
            ..plan()
        },
        Plan {
            threshold: 10000,
            ..plan()
        },
        Plan {
            quiet_start: 420,
            ..plan()
        },
    ] {
        assert_eq!(store.save(bad, clock).unwrap_err(), INVALID);
        assert_eq!(
            store.preview(Some(bad), clock, &mut book()).unwrap_err(),
            INVALID
        );
        assert_eq!(store.record.plan, plan());
        assert_eq!(fs::read(&p).unwrap(), original);
    }
    let valid = Plan {
        quiet: false,
        quiet_start: 420,
        minute: 1439,
        threshold: 9999,
        ..plan()
    };
    store.save(valid, clock).unwrap();
    assert_eq!(Store::load_at(p.clone()).record.plan, valid);
    fs::remove_file(p).unwrap();
}

#[test]
fn forecast_includes_later_words_but_only_due_now_can_fire_and_goal_is_live() {
    let p = path("actual");
    let mut store = Store::load_at(p.clone());
    let mut book = book();
    let before = time(0, 10, 14);
    store.save(plan(), before).unwrap();
    let forecast = json!(book.review_goal_forecast(3, before.ts).unwrap());
    assert_eq!(forecast["days"][0]["due"], 3);
    assert_eq!(forecast["days"][1]["due"], 1);
    let view = store.preview(None, before, &mut book).unwrap();
    assert_eq!(view.status, Status::Below);
    assert_eq!(view.load.due, 1);
    assert!(store.poll(before, &mut book).unwrap().is_none());
    book.set_goal_at(23, before.ts).unwrap();
    let exact = time(0, 10, 15);
    let preview = store.preview(None, exact, &mut book).unwrap();
    assert_eq!(preview.status, Status::Ready);
    let notice = store.poll(exact, &mut book).unwrap().unwrap();
    assert_eq!((notice.due, notice.goal), (2, 23));
    assert_eq!(json!(preview.load), json!(notice));
    assert_eq!(
        json!(book.review_goal_forecast(3, exact.ts).unwrap())["current_goal"],
        notice.goal
    );
    assert_eq!(book.entries["now"].reviews, 0);
    assert_eq!(book.entries["now"].due, exact.ts);
    fs::remove_file(p).unwrap();
}

#[test]
fn cross_midnight_deferral_waits_for_the_following_day_end_minute_and_survives_restart() {
    let p = path("overnight");
    let mut store = Store::load_at(p.clone());
    let mut book = book();
    let late = Plan {
        minute: 23 * 60,
        ..plan()
    };
    let start = time(0, 12, 0);
    assert_eq!(
        store.preview(Some(late), start, &mut book).unwrap().status,
        Status::Tomorrow
    );
    store.save(late, start).unwrap();
    assert!(store.poll(start, &mut book).unwrap().is_none());
    assert!(store.poll(time(0, 23, 50), &mut book).unwrap().is_none());
    let mut store = Store::load_at(p.clone());
    let early = time(1, 6, 59);
    let view = store.preview(None, early, &mut book).unwrap();
    assert_eq!(view.local_date, "2024-02-29");
    assert_eq!(view.effective_minute, 420);
    assert_eq!(view.status, Status::Quiet);
    assert!(store.poll(early, &mut book).unwrap().is_none());
    store
        .save(
            Plan {
                threshold: 3,
                ..late
            },
            early,
        )
        .unwrap();
    assert_eq!(
        store.poll(time(1, 7, 0), &mut book).unwrap().unwrap().due,
        3
    );
    let mut store = Store::load_at(p.clone());
    let noon = time(1, 12, 0);
    store.save(Plan::default(), noon).unwrap();
    store.save(plan(), noon).unwrap();
    assert_eq!(
        store.preview(None, noon, &mut book).unwrap().status,
        Status::Sent
    );
    assert!(store.poll(noon, &mut book).unwrap().is_none());
    assert!(store.poll(time(2, 8, 59), &mut book).unwrap().is_none());
    assert!(store.poll(time(2, 9, 0), &mut book).unwrap().is_some());
    fs::remove_file(p).unwrap();
}

#[test]
fn daytime_quiet_interval_is_half_open_and_rechecks_threshold_on_wake() {
    let p = path("daytime");
    let mut store = Store::load_at(p.clone());
    let mut book = book();
    let midday = Plan {
        minute: 12 * 60,
        quiet_start: 12 * 60,
        quiet_end: 13 * 60,
        ..plan()
    };
    store.save(midday, time(0, 8, 0)).unwrap();
    for (hour, minute, status) in [
        (11, 59, Status::Waiting),
        (12, 0, Status::Quiet),
        (12, 59, Status::Quiet),
        (13, 0, Status::Ready),
    ] {
        let clock = time(0, hour, minute);
        let view = store.preview(None, clock, &mut book).unwrap();
        assert_eq!(view.status, status);
        assert_eq!(view.effective_minute, 780);
    }
    for word in ["past", "now"] {
        book.test_reschedule(word, 0, time(1, 0, 0).ts);
    }
    assert!(store.poll(time(0, 13, 0), &mut book).unwrap().is_none());
    book.test_reschedule("now", 0, time(0, 14, 0).ts);
    assert!(store.poll(time(0, 14, 24), &mut book).unwrap().is_some());
    fs::remove_file(p).unwrap();
}

#[test]
fn dst_gap_fold_and_clock_rollback_cannot_duplicate_a_delivery() {
    let p = path("dst");
    let mut store = Store::load_at(p.clone());
    let mut book = book();
    let at = |date: &str, hour, minute, offset| {
        Clock::new(
            day_num(date).unwrap() as u64 * DAY + hour * 3600u64 + minute * 60u64,
            offset,
        )
    };
    let before = at("2024-03-10", 6u64, 59u64, -5 * 3600);
    let after = at("2024-03-10", 7, 0, -4 * 3600);
    store
        .save(
            Plan {
                minute: 150,
                quiet: false,
                ..plan()
            },
            before,
        )
        .unwrap();
    assert!(store.poll(before, &mut book).unwrap().is_none());
    assert!(store.poll(after, &mut book).unwrap().is_some());
    let first = at("2024-11-03", 5, 30, -4 * 3600);
    let repeated = at("2024-11-03", 6, 30, -5 * 3600);
    assert_eq!(first.minute, repeated.minute);
    store
        .save(
            Plan {
                minute: 90,
                quiet: false,
                ..plan()
            },
            first,
        )
        .unwrap();
    assert!(store.poll(first, &mut book).unwrap().is_some());
    assert!(store.poll(repeated, &mut book).unwrap().is_none());
    assert!(store.poll(after, &mut book).unwrap().is_none());
    fs::remove_file(p).unwrap();
}

#[test]
fn local_day_not_utc_day_limits_one_alert_even_across_utc_midnight() {
    let p = path("west");
    let mut store = Store::load_at(p.clone());
    let mut book = book();
    let at = |day, hour| Clock::new(time(day, hour, 0).ts, -5 * 3600);
    let evening = at(0, 23);
    store
        .save(
            Plan {
                minute: 0,
                quiet: false,
                ..plan()
            },
            evening,
        )
        .unwrap();
    assert!(store.poll(evening, &mut book).unwrap().is_some());
    assert!(store.poll(at(1, 0), &mut book).unwrap().is_none());
    assert_eq!(
        store.preview(None, at(1, 4), &mut book).unwrap().local_date,
        "2024-02-28"
    );
    assert!(store.poll(at(1, 5), &mut book).unwrap().is_some());
    fs::remove_file(p).unwrap();
}

#[test]
fn failed_save_or_failed_receipt_does_not_mutate_state_or_publish() {
    let p = path("blocked");
    let mut store = Store::load_at(p.clone());
    let mut book = book();
    let clock = time(0, 11, 0);
    store.save(plan(), clock).unwrap();
    store.path = p.join("blocked");
    assert_eq!(store.save(Plan::default(), clock), Err(WRITE_ERROR));
    assert!(store.enabled());
    assert_eq!(store.poll(clock, &mut book).unwrap_err(), WRITE_ERROR);
    assert!(store.record.last_day.is_none());
    store.path = p.clone();
    assert!(store.poll(clock, &mut book).unwrap().is_some());
    assert!(store.poll(clock, &mut book).unwrap().is_none());
    fs::remove_file(p).unwrap();
}
