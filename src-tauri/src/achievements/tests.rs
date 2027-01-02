use super::*;
use crate::lexicon::{day_num, Entry, ReviewEvent, DAY};
use serde_json::json;
use std::{fs, path::PathBuf};

struct Fixture(PathBuf);

impl Fixture {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("glance-badges-{name}-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("lexicon.json"), b"[]").unwrap();
        Self(dir)
    }

    fn load(&self) -> Lexicon {
        Lexicon::load_at(self.0.join("lexicon.json"))
    }

    fn ledger(&self) -> PathBuf {
        self.0.join("achievements.json")
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        for file in ["lexicon.json", "achievements.json", "missing-link"] {
            let _ = fs::remove_file(self.0.join(file));
        }
        let _ = fs::remove_dir(&self.0);
    }
}

fn ts(day: &str) -> u64 {
    day_num(day).unwrap() as u64 * DAY
}

fn fresh(group: &Group) -> Vec<usize> {
    group
        .badges
        .iter()
        .filter(|b| b.fresh)
        .map(|b| b.target)
        .collect()
}

fn session(book: &mut Lexicon, ts: u64, good: usize) {
    let mut answers = vec![
        json!({"word":"skip","outcome":"skip"}),
        json!({"word":"wrong","outcome":"again"}),
    ];
    for i in 0..good {
        answers.push(json!({"word": format!("word{i}"), "outcome":"good"}));
    }
    book.dictations.push(
        serde_json::from_value(json!({
            "id": book.dictations.len().to_string(), "ts": ts, "answers": answers
        }))
        .unwrap(),
    );
}

#[test]
fn empty_history_is_locked_and_never_writes_an_empty_ledger() {
    let f = Fixture::new("none");
    let book = f.load();
    let wall = book.achievement_wall(vec![], ts("2024-03-01")).unwrap();
    assert_eq!(wall.current_streak, 0);
    for group in wall.groups {
        assert_eq!(group.value, 0);
        assert!(group
            .badges
            .iter()
            .all(|b| !b.fresh && b.progress == 0 && b.unlocked_at.is_none()));
    }
    assert!(!f.ledger().exists());
}

#[test]
fn check_in_targets_makeups_and_grace_match_the_calendar_not_echo() {
    let f = Fixture::new("calendar");
    let mut book = f.load();
    let t = ts("2024-02-29");
    book.daily_goal = 5;
    book.daily_counts.insert("2024-02-27".into(), 5);
    book.daily_counts.insert("2024-02-28".into(), 3);
    book.daily_counts.insert("2024-02-29".into(), 5);
    // Disjoint and overlapping representations must not be added together.
    book.review_events = Some(vec![
        ReviewEvent {
            ts: t - DAY,
            elapsed_secs: None,
            correct: true,
            new_word: None
        };
        3
    ]);
    let before = book.achievement_wall(vec![], t).unwrap();
    assert_eq!(before.groups[0].value, 1);
    assert_eq!(fresh(&before.groups[0]), [1]);
    book.make_up_check_in("2024-02-28", "2024-02-29", t)
        .unwrap();
    let wall = book.achievement_wall(vec![], t + DAY).unwrap();
    assert_eq!((wall.current_streak, wall.groups[0].value), (3, 3));
    assert_eq!(fresh(&wall.groups[0]), [3]);
    assert_eq!(wall.groups[0].badges[2].progress, 3);
    let later = f.load().achievement_wall(vec![], t + DAY * 2).unwrap();
    assert_eq!((later.current_streak, later.groups[0].value), (0, 3));
    assert!(fresh(&later.groups[0]).is_empty());
}

#[test]
fn active_mastery_crosses_multiple_thresholds_and_earned_dates_survive_a_drop() {
    let f = Fixture::new("mastery");
    let mut book = f.load();
    for i in 0..12 {
        let word = format!("fixture{i}");
        book.entries.insert(
            word.clone(),
            Entry {
                word,
                stage: if i == 0 { 7 } else { 8 },
                archived: i == 1,
                ..Default::default()
            },
        );
    }
    let wall = book.achievement_wall(vec![], 1000).unwrap();
    assert_eq!(wall.groups[1].value, 10);
    assert_eq!(fresh(&wall.groups[1]), [1, 10]);
    book.entries.get_mut("fixture2").unwrap().archived = true;
    let later = book.achievement_wall(vec![], 2000).unwrap();
    let mastery = &later.groups[1];
    assert_eq!(mastery.value, 9);
    assert_eq!(mastery.badges[1].unlocked_at, Some(1000));
    assert_eq!(mastery.badges[1].progress, 10);
    assert_eq!(mastery.badges[2].progress, 9);
    assert!(fresh(mastery).is_empty());
    let reloaded = f.load().achievement_wall(vec![], 3000).unwrap();
    assert_eq!(reloaded.groups[1].badges[1].unlocked_at, Some(1000));
    assert_eq!(reloaded.groups[1].badges[2].progress, 0);
}

#[test]
fn dictation_uses_best_completed_round_not_sum_or_attempt_count() {
    let f = Fixture::new("dictation");
    let mut book = f.load();
    session(&mut book, 10, 4);
    session(&mut book, 20, 3);
    session(&mut book, 40, 10);
    let before = book.achievement_wall(vec![], 30).unwrap();
    assert_eq!(before.groups[2].value, 4);
    assert_eq!(fresh(&before.groups[2]), [1]);
    let after = book.achievement_wall(vec![], 40).unwrap();
    assert_eq!(fresh(&after.groups[2]), [5, 10]);
    for _ in 0..50 {
        session(&mut book, 50, 0);
    }
    let evicted = book.achievement_wall(vec![], 50).unwrap();
    assert_eq!(evicted.groups[2].value, 0);
    assert_eq!(evicted.groups[2].badges[2].unlocked_at, Some(40));
    assert_eq!(evicted.groups[2].badges[3].progress, 0);
}

#[test]
fn finished_articles_are_distinct_across_restarts_and_bad_input_is_atomic() {
    let f = Fixture::new("read");
    let id = "a".repeat(64);
    let wall = f
        .load()
        .achievement_wall(vec![id.clone(), id.clone()], 100)
        .unwrap();
    assert_eq!(wall.groups[3].value, 1);
    assert_eq!(fresh(&wall.groups[3]), [1]);
    let before = fs::read(f.ledger()).unwrap();
    assert_eq!(
        f.load()
            .achievement_wall(vec!["b".repeat(64), "not article text".into()], 101)
            .unwrap_err(),
        "achievementArticleFailed"
    );
    assert_eq!(fs::read(f.ledger()).unwrap(), before);
    let ids = (0..4).map(|i| format!("{i:064x}")).chain([id]).collect();
    let later = f.load().achievement_wall(ids, 102).unwrap();
    assert_eq!(later.groups[3].value, 5);
    assert_eq!(fresh(&later.groups[3]), [5]);
    let again = f.load().achievement_wall(vec![], 220).unwrap();
    assert_eq!(again.groups[3].badges[0].unlocked_at, Some(100));
    assert_eq!(again.groups[3].badges[1].unlocked_at, Some(102));
    assert!(fresh(&again.groups[3]).is_empty());
    assert!(!serde_json::to_string(&again)
        .unwrap()
        .contains(&"a".repeat(64)));
}

#[test]
fn unreadable_or_newer_data_is_never_overwritten() {
    let f = Fixture::new("broken");
    for body in [
        "{",
        r#"{"schema_version":2,"articles":[],"unlocked":{}}"#,
        r#"{"schema_version":1,"articles":["bad"],"unlocked":{}}"#,
    ] {
        fs::write(f.ledger(), body).unwrap();
        assert_eq!(
            f.load()
                .achievement_wall(vec!["b".repeat(64)], 60)
                .unwrap_err(),
            LOAD
        );
        assert_eq!(fs::read_to_string(f.ledger()).unwrap(), body);
    }
}

#[cfg(unix)]
#[test]
fn failed_commit_never_consumes_a_new_badge() {
    let f = Fixture::new("write");
    let mut book = f.load();
    let parent = f.0.join("missing-link");
    std::os::unix::fs::symlink(f.0.join("absent"), &parent).unwrap();
    book.path = parent.join("lexicon.json");
    let ids = vec!["c".repeat(64)];
    assert_eq!(book.achievement_wall(ids.clone(), 40).unwrap_err(), SAVE);
    assert!(!f.ledger().exists());
    let retry = f.load().achievement_wall(ids, 41).unwrap();
    assert_eq!(fresh(&retry.groups[3]), [1]);
}
