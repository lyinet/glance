use super::*;
use crate::lexicon::ReviewEvent;
use serde_json::json;

const T: u64 = 20_000 * DAY + DAY / 2;

fn evidence(correct: usize) -> Vec<ReviewEvent> {
    (0..20)
        .map(|i| ReviewEvent {
            ts: T - (20 - i) * DAY,
            correct: (i as usize) < correct,
            new_word: Some(false),
            elapsed_secs: Some(if i % 2 == 0 { DAY } else { 8 * DAY }),
        })
        .collect()
}

fn book(correct: usize) -> Lexicon {
    let mut book = Lexicon::default();
    book.review_events = Some(evidence(correct));
    book.entries.insert(
        "oak".into(),
        Entry {
            word: "oak".into(),
            reviews: 1,
            due: T - DAY,
            interval_days: 1.0,
            last_reviewed: T - 2 * DAY,
            ..Default::default()
        },
    );
    book
}

#[test]
fn calibration_pairs_legacy_dictations_but_never_adjacent_anonymous_grades() {
    let mut b = Lexicon::default();
    let session = |ts: u64, word: &str, outcome: &str| {
        serde_json::from_value(json!({
            "id": ts.to_string(), "ts": ts, "answers": [{"word": word, "outcome": outcome}]
        }))
        .unwrap()
    };
    b.dictations = vec![
        session(T - 6 * DAY, "pine", "again"),
        session(T - 9 * DAY, "Pine", "good"),
        session(T - 7 * DAY, "pine", "skip"),
        session(T - 5 * DAY, "birch", "good"),
        session(T - DAY, "pine", "good"),
    ];
    let mut events = vec![
        ReviewEvent {
            ts: T - 9 * DAY,
            correct: true,
            new_word: None,
            elapsed_secs: None
        };
        50
    ];
    events.push(ReviewEvent {
        ts: T - DAY,
        correct: true,
        new_word: None,
        elapsed_secs: Some(5 * DAY),
    });
    b.review_events = Some(events);
    let s = b.calibration_at(T);
    assert_eq!(
        s.bands[1],
        Band {
            correct: 1,
            total: 2
        }
    );
    assert_eq!(s.bands.iter().map(|b| b.total).sum::<usize>(), 2);
    assert_eq!(s.suggested, None);
}

#[test]
fn calibration_buckets_use_elapsed_seconds_skip_retries_future_and_impossible_samples() {
    let mut b = Lexicon::default();
    let mut events: Vec<_> = [
        0,
        DAY - 1,
        DAY,
        3 * DAY - 1,
        3 * DAY,
        7 * DAY,
        14 * DAY,
        30 * DAY,
        T + 1,
    ]
    .into_iter()
    .map(|gap| ReviewEvent {
        ts: T,
        correct: true,
        new_word: None,
        elapsed_secs: Some(gap),
    })
    .collect();
    events.push(ReviewEvent {
        ts: T + 1,
        correct: false,
        new_word: None,
        elapsed_secs: Some(DAY),
    });
    b.review_events = Some(events);
    assert_eq!(b.retention_samples(T).map(|row| row.total), [2, 1, 1, 1, 1]);
}

#[test]
fn calibration_limits_and_insufficient_history_cannot_be_bypassed() {
    for (correct, expected) in [(0, 80), (16, 90), (17, 100), (18, 110), (20, 120)] {
        assert_eq!(book(correct).calibration_at(T).suggested, Some(expected));
    }
    let mut b = book(20);
    b.review_events.as_mut().unwrap().pop();
    assert_eq!(b.review_calibration().suggested, None);
    for event in b.review_events.as_mut().unwrap() {
        event.elapsed_secs = Some(DAY);
    }
    b.review_events
        .as_mut()
        .unwrap()
        .extend(evidence(20).into_iter().take(6));
    let thin = b.review_calibration();
    assert_eq!(thin.suggested, None);
    assert_eq!(
        b.set_review_calibration(thin, false),
        Err("calibrationInsufficient")
    );
    let mut forged = b.review_calibration();
    forged.suggested = Some(150);
    assert_eq!(
        b.set_review_calibration(forged, false),
        Err("calibrationChanged")
    );
    assert_eq!(b.interval_percent, 100);
    b.interval_percent = 90;
    let s = b
        .set_review_calibration(b.review_calibration(), true)
        .unwrap();
    assert_eq!((s.current, s.suggested), (100, None));
}

#[test]
fn calibration_forecast_replays_due_good_reviews_without_moving_cards() {
    let mut b = book(20);
    for (name, archived, stage, due) in [
        ("closed", true, 0, T),
        ("mastered", false, 8, T),
        ("later", false, 1, T + 7 * DAY),
    ] {
        b.entries.insert(
            name.into(),
            Entry {
                word: name.into(),
                archived,
                stage,
                due,
                ..Default::default()
            },
        );
    }
    let original = b.entries.clone();
    let s = b.calibration_at(T);
    assert_eq!(s.days.each_ref().map(|d| d.current), [1, 0, 0, 1, 0, 0, 0]);
    assert_eq!(
        s.days.each_ref().map(|d| d.suggested),
        [1, 0, 0, 0, 1, 0, 0]
    );
    b.interval_percent = 120;
    assert_eq!(
        b.calibration_at(T).days.each_ref().map(|d| d.reset),
        [1, 0, 0, 1, 0, 0, 0]
    );
    assert_eq!(b.entries, original);
}

#[test]
fn calibration_persists_previews_and_grades_match_after_reopen_and_reset() {
    let path = std::env::temp_dir().join(format!("glance-curve-{}.json", std::process::id()));
    let mut b = book(20);
    b.persist = true;
    b.path = path.clone();
    b.entries.get_mut("oak").unwrap().last_reviewed = now() - 2 * DAY;
    let before = b.entries.clone();
    let saved = b
        .set_review_calibration(b.review_calibration(), false)
        .unwrap();
    assert_eq!(saved.current, 120);
    assert_eq!(b.entries, before);
    let mut b = Lexicon::load_at(path.clone());
    assert_eq!(b.interval_percent, 120);
    assert_eq!(b.preview("oak").unwrap().good, 4.0);
    assert_eq!(b.review_round().cards[0].preview.good, 4.0);
    b.grade_due("oak", ReviewGrade::Good).unwrap();
    let b = Lexicon::load_at(path.clone());
    let e = &b.entries["oak"];
    assert!((e.interval_days - 3.6).abs() < 0.001);
    assert_eq!(
        e.due - e.last_reviewed,
        (e.interval_days * DAY as f32) as u64
    );
    assert_eq!(b.retention_samples(now())[0].total, 11);
    let due = e.due;
    let mut b = b;
    b.set_review_calibration(b.review_calibration(), true)
        .unwrap();
    let b = Lexicon::load_at(path.clone());
    assert_eq!(b.interval_percent, 100);
    assert_eq!(b.entries["oak"].due, due);
    assert_eq!(b.preview("oak").unwrap().good, 9.0);
    std::fs::remove_file(path).unwrap();
}

#[test]
fn calibration_write_failure_or_stale_preview_keeps_the_previous_setting() {
    let mut b = book(0);
    let preview = b.review_calibration();
    b.entries.get_mut("oak").unwrap().archived = true;
    assert_eq!(
        b.set_review_calibration(preview, false),
        Err("calibrationChanged")
    );
    b.persist = true;
    b.path = std::env::temp_dir().join(format!("glance-curve-blocked-{}", std::process::id()));
    std::fs::create_dir(&b.path).unwrap();
    assert_eq!(
        b.set_review_calibration(b.review_calibration(), false),
        Err("calibrationSaveFailed")
    );
    assert_eq!(b.interval_percent, 100);
    std::fs::remove_dir(b.path).unwrap();
}

#[test]
fn calibration_keeps_again_hard_early_practice_and_interval_bounds() {
    let mut e = Entry {
        reviews: 3,
        interval_days: 2.0,
        ..Default::default()
    };
    for grade in [ReviewGrade::Again, ReviewGrade::Hard] {
        assert_eq!(schedule(&e, grade, 120), next_schedule(&e, grade));
    }
    let event = Lexicon::rate_entry(&mut e, ReviewGrade::Good, T, true, 120);
    assert_eq!(e.interval_days, 2.0);
    assert_eq!(event.elapsed_secs, Some(0));
    let event = Lexicon::rate_entry(&mut e, ReviewGrade::Again, T + 3 * DAY, false, 80);
    assert_eq!((event.elapsed_secs, event.correct), (Some(3 * DAY), false));
    assert_eq!(schedule(&Entry::default(), ReviewGrade::Good, 80).1, 1.0);
    e.interval_days = 119.0;
    assert_eq!(schedule(&e, ReviewGrade::Easy, 120).1, INTERVAL_CAP);
}
