//! Keep OS registrations and the persisted three-slot configuration in sync.
//! K is the plugin's parsed Shortcut in the app and a synthetic key in tests.
#[derive(Clone, Debug, PartialEq)]
pub struct Binding<K> {
    pub text: String,
    pub key: K,
    pub slot: u8,
}

// At launch each valid, unambiguous slot can work independently. Settings saves
// require the whole draft to pass before any registration or disk write.
pub struct Plan<K> {
    pub bindings: Vec<Binding<K>>,
    pub failures: Vec<String>,
}

impl<K> Plan<K> {
    pub fn checked(self) -> Result<Vec<Binding<K>>, String> {
        match self.failures.into_iter().next() {
            Some(error) => Err(error),
            None => Ok(self.bindings),
        }
    }
}

fn validate<K: PartialEq>(
    slot: usize,
    text: &str,
    parse: &impl Fn(&str) -> Option<K>,
    reserved: &[K],
) -> Result<K, String> {
    let invalid = || format!("invalidShortcut:{slot}");
    let key = parse(text).ok_or_else(invalid)?;
    // Never register a plain typing key, even if a caller bypasses the form.
    let mut parts = text.rsplit('+');
    let code = parts.next().unwrap_or_default().trim().to_ascii_uppercase();
    let mut mods = 0;
    for part in parts {
        let bit = match part.trim().to_ascii_uppercase().as_str() {
            "CMD" | "COMMAND" | "SUPER" | "META" | "COMMANDORCONTROL" | "CMDORCTRL"
            | "CMDORCONTROL" | "COMMANDORCTRL" => 1,
            "CTRL" | "CONTROL" => 2,
            "ALT" | "OPTION" => 4,
            "SHIFT" => 8,
            _ => return Err(invalid()),
        };
        if mods & bit != 0 {
            return Err(invalid());
        }
        mods |= bit;
    }
    if mods & 7 == 0
        && !code
            .strip_prefix('F')
            .is_some_and(|n| n.parse::<u8>().is_ok_and(|v| (1..=24).contains(&v)))
        && !code.starts_with("AUDIO")
        && !code.starts_with("MEDIA")
    {
        return Err(invalid());
    }
    if reserved.contains(&key) {
        return Err(format!("hotkeyReserved:{slot}"));
    }
    Ok(key)
}

pub fn plan<K: PartialEq>(
    values: [&str; 3],
    parse: impl Fn(&str) -> Option<K>,
    reserved: &[K],
) -> Plan<K> {
    let mut bindings: Vec<Binding<K>> = Vec::with_capacity(3);
    let mut failures = Vec::new();
    let mut ambiguous = [false; 3];
    for (slot, text) in values.iter().map(|s| s.trim()).enumerate() {
        if text.is_empty() {
            continue;
        }
        let key = match validate(slot, text, &parse, reserved) {
            Ok(key) => key,
            Err(error) => {
                failures.push(error);
                continue;
            }
        };
        if let Some(other) = bindings.iter().find(|b| b.key == key) {
            failures.push(format!("duplicateShortcut:{slot}"));
            let first = other.slot as usize;
            if !ambiguous[first] {
                ambiguous[first] = true;
                failures.push(format!("duplicateShortcut:{first}"));
            }
            continue;
        }
        bindings.push(Binding {
            text: text.into(),
            key,
            slot: slot as u8,
        });
    }
    if !failures.is_empty() {
        bindings.retain(|b| !ambiguous[b.slot as usize]);
    }
    Plan { bindings, failures }
}

// Claim genuinely new combinations first. A conflict in another app should never
// require giving up an existing key. For swaps, release both before reassignment.
pub fn apply<K: Clone + PartialEq, T>(
    active: &mut Vec<Binding<K>>,
    next: Vec<Binding<K>>,
    mut change: impl FnMut(&Binding<K>, bool) -> bool,
    persist: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    if *active == next {
        return persist();
    }
    let mut steps = Vec::with_capacity(active.len() + next.len());
    for item in &next {
        if !active.iter().any(|old| old.key == item.key) {
            steps.push((item, true));
        }
    }
    for old in active.iter() {
        if !next
            .iter()
            .any(|item| item.key == old.key && item.slot == old.slot)
        {
            steps.push((old, false));
        }
    }
    for item in &next {
        if active
            .iter()
            .any(|old| old.key == item.key && old.slot != item.slot)
        {
            steps.push((item, true));
        }
    }
    let mut done = 0;
    let result = (|| {
        for &(item, bind) in &steps {
            if !change(item, bind) {
                let cause = if bind {
                    "shortcutFailed"
                } else {
                    "shortcutReleaseFailed"
                };
                return Err(format!("{cause}:{}", item.slot));
            }
            done += 1;
        }
        persist()
    })();
    if result.is_ok() {
        *active = next;
    } else {
        // Reverse only completed calls. If macOS refuses an undo, keep the actual
        // successful bindings so a retry can repair them instead of skipping work.
        let mut recovered = None;
        for &(item, bind) in steps[..done].iter().rev() {
            if !change(item, !bind) {
                let actual = recovered.get_or_insert_with(|| active.clone());
                if bind {
                    actual.push(item.clone());
                } else {
                    actual.retain(|old| old != item);
                }
            }
        }
        if let Some(actual) = recovered {
            *active = actual;
            return Err("hotkeyRestoreFailed".into());
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(values: [&str; 3]) -> Vec<Binding<String>> {
        plan(values, |s| Some(s.to_uppercase()), &[])
            .checked()
            .unwrap()
    }

    #[test]
    fn validates_the_whole_draft_before_registration() {
        let parse = |s: &str| (s != "Alt+?").then(|| s.to_uppercase());
        for bad in [
            "Alt+?",
            "K",
            "Shift+J",
            "Cmd+Super+F",
            "Ctrl+Ctrl+A",
            "Alt++J",
        ] {
            assert_eq!(
                plan(["", bad, ""], parse, &[]).checked().unwrap_err(),
                "invalidShortcut:1"
            );
        }
        assert_eq!(
            plan(["Alt+A", "", "alt+a"], parse, &[])
                .checked()
                .unwrap_err(),
            "duplicateShortcut:2"
        );
        assert_eq!(
            plan(["Cmd+P", "", ""], parse, &["CMD+P".into()])
                .checked()
                .unwrap_err(),
            "hotkeyReserved:0"
        );
        let rows = keys([" ", " F12 ", "Ctrl+J"]);
        assert_eq!(
            (rows.len(), rows[0].slot, rows[0].text.as_str()),
            (2, 1, "F12")
        );
    }

    #[test]
    fn startup_skips_only_bad_or_ambiguous_bindings() {
        let parse = |s: &str| Some(s.to_uppercase());
        let draft = plan(["Alt+A", "alt+a", "Alt+B"], parse, &[]);
        assert_eq!(
            draft.failures,
            ["duplicateShortcut:1", "duplicateShortcut:0"]
        );
        assert_eq!(draft.bindings, keys(["", "", "Alt+B"]));
        let draft = plan(["Alt+A", "Alt+A", "alt+a"], parse, &[]);
        assert_eq!(draft.failures.len(), 3);
        assert!(draft.bindings.is_empty());
        let draft = plan(["J", "Cmd+P", "Alt+B"], parse, &["CMD+P".into()]);
        assert_eq!(draft.failures, ["invalidShortcut:0", "hotkeyReserved:1"]);
        assert_eq!(draft.bindings, keys(["", "", "Alt+B"]));
    }

    #[test]
    fn unchanged_and_equivalent_saves_skip_os_calls_but_still_persist() {
        let mut active = keys(["Alt+A", "Alt+B", "Alt+C"]);
        for new in [active.clone(), keys(["alt+a", "Alt+B", "ALT+C"])] {
            assert_eq!(
                apply(&mut active, new.clone(), |_, _| panic!(), || Ok(42)),
                Ok(42)
            );
            assert_eq!(active, new);
        }
    }

    #[test]
    fn external_conflict_does_not_release_old_bindings() {
        let mut active = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let old = active.clone();
        let mut calls = Vec::new();
        let error = apply(
            &mut active,
            keys(["Alt+D", "Alt+E", "Alt+C"]),
            |b, on| {
                calls.push((b.slot, on));
                b.slot != 1
            },
            || -> Result<(), String> { panic!() },
        );
        assert_eq!(error.unwrap_err(), "shortcutFailed:1");
        assert_eq!(calls, [(0, true), (1, true), (0, false)]);
        assert_eq!(active, old);
    }

    #[test]
    fn swaps_clears_and_failures_preserve_registry_and_disk_order() {
        let old = keys(["Alt+A", "Alt+B", "Alt+C"]);
        for next in [
            keys(["Alt+B", "Alt+A", ""]),
            keys(["", "", ""]),
            keys(["Alt+C", "Alt+D", "Alt+B"]),
        ] {
            let mut expected_calls = 0;
            for fail in [
                None,
                Some(usize::MAX),
                Some(0),
                Some(1),
                Some(2),
                Some(3),
                Some(4),
                Some(5),
            ] {
                let mut active = old.clone();
                let mut registered = active.clone();
                let mut calls = 0;
                let mut saved = false;
                let result = apply(
                    &mut active,
                    next.clone(),
                    |b, on| {
                        calls += 1;
                        if fail == Some(calls - 1) {
                            return false;
                        }
                        let exists = registered.iter().any(|r| r.key == b.key);
                        assert_ne!(exists, on, "duplicate bind or invalid release");
                        if on {
                            registered.push(b.clone());
                        } else {
                            registered.retain(|r| r.key != b.key);
                        }
                        true
                    },
                    || {
                        if fail == Some(usize::MAX) {
                            return Err("write failed".into());
                        }
                        saved = true;
                        Ok(())
                    },
                );
                if fail.is_none() {
                    expected_calls = calls;
                }
                assert_eq!(
                    saved,
                    fail.is_none_or(|i| i >= expected_calls && i != usize::MAX)
                );
                assert_eq!(result.is_ok(), saved);
                registered.sort_by_key(|b| b.slot);
                assert_eq!(active, registered);
                assert_eq!(&active, if saved { &next } else { &old });
            }
        }
    }

    #[test]
    fn every_three_slot_transition_matches_the_registry_even_on_failure() {
        let mut plans = Vec::new();
        let choices = ["", "Alt+A", "Alt+B", "Alt+C", "Alt+D"];
        for a in choices {
            for b in choices {
                for c in choices {
                    if let Ok(valid) = plan([a, b, c], |s| Some(s.to_string()), &[]).checked() {
                        plans.push(valid);
                    }
                }
            }
        }
        assert_eq!(plans.len(), 73);
        // Each transition can take at most six calls. Also fail persistence once.
        for old in &plans {
            for next in &plans {
                for fail in 0..=7 {
                    let mut active = old.clone();
                    let mut registry = old.clone();
                    let mut call = 0;
                    let result = apply(
                        &mut active,
                        next.clone(),
                        |item, bind| {
                            call += 1;
                            if fail != 7 && call == fail {
                                return false;
                            }
                            if bind {
                                assert!(!registry.iter().any(|b| b.key == item.key));
                                registry.push(item.clone());
                            } else {
                                let index = registry.iter().position(|b| b == item).unwrap();
                                registry.remove(index);
                            }
                            true
                        },
                        || {
                            if fail == 7 {
                                Err("disk".into())
                            } else {
                                Ok(())
                            }
                        },
                    );
                    registry.sort_by_key(|b| b.slot);
                    assert_eq!(registry, active);
                    assert_eq!(&active, if result.is_ok() { next } else { old });
                }
            }
        }
    }

    #[test]
    fn failed_release_during_disk_rollback_leaves_both_keys_until_retry() {
        let mut active = keys(["", "", "Alt+A"]);
        let old = active.clone();
        let mut registry = active.clone();
        let mut change = |item: &Binding<String>, bind: bool| {
            if bind {
                registry.push(item.clone());
            } else {
                registry.retain(|b| b.key != item.key);
            }
            true
        };
        let result = apply(
            &mut active,
            keys(["", "", "Alt+C"]),
            |item, bind| (bind || item.text != "Alt+C") && change(item, bind),
            || Err::<(), _>("disk".into()),
        );
        assert_eq!(result.unwrap_err(), "hotkeyRestoreFailed");
        assert_eq!(active.len(), 2);
        assert_eq!(active[0].slot, active[1].slot);
        apply(&mut active, old.clone(), &mut change, || Ok(())).unwrap();
        assert_eq!(registry, old);
        assert_eq!(active, old);
    }

    #[test]
    fn failed_rollback_tracks_live_keys_for_retry() {
        let mut active = keys(["Alt+A", "", ""]);
        let result = apply(
            &mut active,
            keys(["Alt+B", "", ""]),
            |b, on| !(on && b.text == "Alt+A"),
            || Err::<(), _>("write failed".into()),
        );
        assert_eq!(result.unwrap_err(), "hotkeyRestoreFailed");
        assert!(active.is_empty());
        let next = keys(["Alt+A", "", ""]);
        apply(&mut active, next.clone(), |_, on| on, || Ok(())).unwrap();
        assert_eq!(active, next);
    }
}
