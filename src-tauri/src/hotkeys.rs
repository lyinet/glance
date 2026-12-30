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

// Use the complete startup report as an independent oracle for save tests.
#[cfg(test)]
impl<K> Plan<K> {
    pub fn checked(self) -> Result<Vec<Binding<K>>, String> {
        match self.failures.into_iter().next() {
            Some(error) => Err(error),
            None => Ok(self.bindings),
        }
    }
}

fn modifier_bit(name: &str) -> Option<u8> {
    // Compare without allocating an uppercase copy for every modifier.
    if name.eq_ignore_ascii_case("CommandOrControl")
        || name.eq_ignore_ascii_case("Cmd")
        || name.eq_ignore_ascii_case("Command")
        || name.eq_ignore_ascii_case("Super")
        || name.eq_ignore_ascii_case("Meta")
        || name.eq_ignore_ascii_case("CmdOrCtrl")
        || name.eq_ignore_ascii_case("CmdOrControl")
        || name.eq_ignore_ascii_case("CommandOrCtrl")
    {
        Some(1)
    } else if name.eq_ignore_ascii_case("Ctrl") || name.eq_ignore_ascii_case("Control") {
        Some(2)
    } else if name.eq_ignore_ascii_case("Alt") || name.eq_ignore_ascii_case("Option") {
        Some(4)
    } else if name.eq_ignore_ascii_case("Shift") {
        Some(8)
    } else {
        None
    }
}

fn allows_unmodified(code: &str) -> bool {
    code.strip_prefix(['F', 'f'])
        .is_some_and(|n| n.parse::<u8>().is_ok_and(|v| (1..=24).contains(&v)))
        || code.get(..5).is_some_and(|prefix| {
            prefix.eq_ignore_ascii_case("Audio") || prefix.eq_ignore_ascii_case("Media")
        })
}

fn slot_error(prefix: &str, slot: usize) -> String {
    // UI slots need one ASCII digit. Preserve the full decimal spelling for
    // other slot numbers supplied by registration and rollback callers.
    if slot >= 10 {
        return format!("{prefix}{slot}");
    }
    let mut error = String::with_capacity(prefix.len() + 1);
    error.push_str(prefix);
    error.push(char::from(b'0' + slot as u8));
    error
}

fn validate<K: PartialEq>(
    slot: usize,
    text: &str,
    parse: &impl Fn(&str) -> Option<K>,
    reserved: &[K],
) -> Result<K, String> {
    let invalid = || slot_error("invalidShortcut:", slot);
    let key = parse(text).ok_or_else(invalid)?;
    // Never register a plain typing key, even if a caller bypasses the form.
    let mut code = text;
    let mut mods = 0;
    while let Some((part, rest)) = code.split_once('+') {
        code = rest;
        let bit = modifier_bit(part.trim()).ok_or_else(invalid)?;
        if mods & bit != 0 {
            return Err(invalid());
        }
        mods |= bit;
    }
    if mods & 7 == 0 && !allows_unmodified(code.trim()) {
        return Err(invalid());
    }
    if reserved.contains(&key) {
        return Err(slot_error("hotkeyReserved:", slot));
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
            failures.push(slot_error("duplicateShortcut:", slot));
            let first = other.slot as usize;
            if !ambiguous[first] {
                ambiguous[first] = true;
                failures.push(slot_error("duplicateShortcut:", first));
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

// Saves use the same parser and reserved keys as startup. Only the live, validated
// bindings can be reused. Failed startup or rollback can leave missing or extra
// bindings, even multiple keys in the same slot. Compare the entire sequence.
pub fn prepare_update<K: Clone + PartialEq>(
    active: &[Binding<K>],
    mut values: [&str; 3],
    parse: impl Fn(&str) -> Option<K>,
    reserved: &[K],
) -> Result<Option<Vec<Binding<K>>>, String> {
    // Live texts are already trimmed. Consume at most one binding per slot so
    // an extra binding left by rollback can never count as an unchanged save.
    let mut remaining = active;
    let mut changed = false;
    for (slot, text) in values.iter_mut().enumerate() {
        match remaining {
            [binding, rest @ ..] if binding.slot as usize == slot => {
                remaining = rest;
                if *text != binding.text {
                    *text = text.trim();
                    changed |= *text != binding.text;
                }
            }
            _ => {
                *text = text.trim();
                changed |= !text.is_empty();
            }
        }
    }
    if !changed && remaining.is_empty() {
        return Ok(None);
    }
    // Unlike startup, a save needs only the first error. Keep the three keys
    // on the stack until the whole draft passes, then own the requested text.
    let mut keys = [None, None, None];
    for (slot, text) in values.into_iter().enumerate() {
        if text.is_empty() {
            continue;
        }
        // Exact live spellings already passed validate, even on a swap. Every
        // key still participates in duplicate checks, including edited aliases.
        let key = match active.iter().find(|b| b.text == text) {
            Some(binding) => binding.key.clone(),
            None => validate(slot, text, &parse, reserved)?,
        };
        if keys[..slot].iter().flatten().any(|prev| *prev == key) {
            return Err(slot_error("duplicateShortcut:", slot));
        }
        keys[slot] = Some(key);
    }
    let mut bindings = Vec::with_capacity(keys.iter().flatten().count());
    for (slot, key) in keys.into_iter().enumerate() {
        if let Some(key) = key {
            bindings.push(Binding {
                text: values[slot].into(),
                key,
                slot: slot as u8,
            });
        }
    }
    Ok(Some(bindings))
}

fn change_error(slot: u8, bind: bool) -> String {
    let prefix = if bind {
        "shortcutFailed:"
    } else {
        "shortcutReleaseFailed:"
    };
    slot_error(prefix, usize::from(slot))
}

// A failed undo overrides the original error. Only allocate the change
// message once we know it will be returned.
enum ApplyError {
    Change { slot: u8, bind: bool },
    Persist(String),
}

impl ApplyError {
    fn into_message(self) -> String {
        match self {
            Self::Change { slot, bind } => change_error(slot, bind),
            Self::Persist(message) => message,
        }
    }
}

// Stop at the first error and undo only the completed prefix. Record
// every failed undo so a later retry sees the actual registrations.
// Inline both helpers so fixed plans keep their bounds through iteration.
#[inline(always)]
fn run_changes<'a, K: 'a, T, I>(
    len: usize,
    operations: impl Fn(usize) -> I,
    mut change: impl FnMut(&Binding<K>, bool) -> bool,
    persist: impl FnOnce() -> Result<T, String>,
    mut missed: impl FnMut(usize),
) -> Result<T, ApplyError>
where
    I: DoubleEndedIterator<Item = (usize, &'a Binding<K>, bool)>,
{
    let (result, end) = match operations(len).find(|&(_, item, bind)| !change(item, bind)) {
        None => (persist().map_err(ApplyError::Persist), len),
        Some((i, item, bind)) => (
            Err(ApplyError::Change {
                slot: item.slot,
                bind,
            }),
            i,
        ),
    };
    if result.is_err() {
        for (i, item, bind) in operations(end).rev() {
            if !change(item, !bind) {
                missed(i);
            }
        }
    }
    result
}

// Keep the same three phases and undo indices for both fixed and variable
// layouts. With three entries on each side the loops have known bounds.
#[inline(always)]
fn run_plan<'a, K: PartialEq, T>(
    live: &'a [Binding<K>],
    requested: &'a [Binding<K>],
    steps: &mut [Option<&'a Binding<K>>],
    change: impl FnMut(&Binding<K>, bool) -> bool,
    persist: impl FnOnce() -> Result<T, String>,
    mark: impl FnMut(usize),
) -> Result<T, ApplyError> {
    let releasing = requested.len()..requested.len() + live.len();
    let (claim, rest) = steps.split_at_mut(requested.len());
    let (release, rebind) = rest.split_at_mut(live.len());
    for (step, old) in release.iter_mut().zip(live.iter()) {
        *step = Some(old);
    }
    // Match each requested key once. A retained key cancels its release.
    // A moved one needs both a release and a later bind, even during a swap.
    for (i, item) in requested.iter().enumerate() {
        // Keep this short search explicit even in size-optimized builds.
        // The index is the live order, which need not match slot order.
        let found = match live {
            [a, b, c] => {
                if a.key == item.key {
                    Some(0)
                } else if b.key == item.key {
                    Some(1)
                } else if c.key == item.key {
                    Some(2)
                } else {
                    None
                }
            }
            _ => live.iter().position(|old| old.key == item.key),
        };
        match found {
            None => claim[i] = Some(item),
            Some(j) if live[j].slot == item.slot => release[j] = None,
            Some(_) => rebind[i] = Some(item),
        }
    }

    run_changes(
        steps.len(),
        |end| {
            steps[..end]
                .iter()
                .enumerate()
                .filter_map(|(i, step)| step.map(|item| (i, item, !releasing.contains(&i))))
        },
        change,
        persist,
        mark,
    )
}

// Claim genuinely new combinations first. A conflict in another app should never
// require giving up an existing key. For swaps, release both before reassignment.
pub fn apply<K: PartialEq, T>(
    active: &mut Vec<Binding<K>>,
    mut next: Vec<Binding<K>>,
    mut change: impl FnMut(&Binding<K>, bool) -> bool,
    persist: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    // Each parsed key is unique in both lists. Matching leading entries
    // cannot participate in later moves, even when their spellings differ.
    let same = |(a, b): (&Binding<K>, &Binding<K>)| a.slot == b.slot && a.key == b.key;
    let prefix = active
        .iter()
        .zip(&next)
        .take_while(|&pair| same(pair))
        .count();
    let live = &active[prefix..];
    let requested = &next[prefix..];
    // A single insertion, removal or replacement needs no operation list.
    // Check the whole suffix, including slot identity, before skipping it.
    let same_tail =
        |a: &[Binding<K>], b: &[Binding<K>]| a.len() == b.len() && a.iter().zip(b).all(same);
    let single = match (live, requested) {
        ([], []) => {
            // Text-only edits still need to reach disk before becoming active.
            let result = persist()?;
            *active = next;
            return Ok(result);
        }
        (rest, [added, tail @ ..]) if same_tail(rest, tail) => Some((added, true)),
        ([removed, tail @ ..], rest) if same_tail(tail, rest) => Some((removed, false)),
        // Both lists have unique keys. At the first mismatch in the same slot
        // the keys must differ, and an equal suffix rules out a swap.
        ([old, rest @ ..], [new, tail @ ..]) if old.slot == new.slot && same_tail(rest, tail) => {
            if !change(new, true) {
                return Err(change_error(new.slot, true));
            }
            let released = change(old, false);
            let error = if released {
                match persist() {
                    Ok(value) => {
                        *active = next;
                        return Ok(value);
                    }
                    Err(message) => ApplyError::Persist(message),
                }
            } else {
                ApplyError::Change {
                    slot: old.slot,
                    bind: false,
                }
            };
            // Try both undos in reverse order. As in repair, keep surviving
            // old spellings in order and append any unreleased claim.
            let lost = released && !change(old, true);
            let stuck = !change(new, false);
            if lost {
                active.remove(prefix);
            }
            if stuck {
                active.push(next.swap_remove(prefix));
            }
            if lost || stuck {
                return Err("hotkeyRestoreFailed".into());
            }
            return Err(error.into_message());
        }
        _ => None,
    };
    if let Some((item, bind)) = single {
        if !change(item, bind) {
            return Err(change_error(item.slot, bind));
        }
        let result = persist();
        if result.is_ok() {
            *active = next;
        } else if !change(item, !bind) {
            // Keep old spellings and the same order as a full repair.
            if bind {
                active.push(next.swap_remove(prefix));
            } else {
                active.remove(prefix);
            }
            return Err("hotkeyRestoreFailed".into());
        }
        return result;
    }

    // Reserve three claims, up to six releases after a failed rollback, and
    // three rebinds. Repeated undo failures may leave still more live keys.
    let len = live.len() + 2 * requested.len();
    let releasing = requested.len()..requested.len() + live.len();
    const LOCAL_STEPS: usize = 3 + 6 + 3;
    // Only allocate the overflow flags after an undo actually fails.
    let mut failed = None;
    let mut overflow_failed = Vec::new();
    let mut mark = |i: usize| {
        let local = failed.get_or_insert([false; LOCAL_STEPS]);
        if len <= LOCAL_STEPS {
            local[i] = true;
        } else {
            overflow_failed.resize(len, false);
            overflow_failed[i] = true;
        }
    };

    // A pure swap starts at the first mismatch. Only two releases and
    // two rebinds are needed if the remaining slot is untouched.
    let swap = match (live, requested) {
        ([a, b], [x, y]) => Some(([a, b, x, y], 1)),
        ([a, b, c], [x, y, z]) if same((c, z)) => Some(([a, b, x, y], 1)),
        ([a, b, c], [x, y, z]) if same((b, y)) => Some(([a, c, x, z], 2)),
        _ => None,
    };
    let result = if let Some((items, partner)) = swap.filter(|([a, b, x, y], _)| {
        a.slot == x.slot && b.slot == y.slot && a.slot != b.slot && a.key == y.key && b.key == x.key
    }) {
        // Keep the full plan indices for repair, even if we skip the middle slot.
        let release = releasing.start;
        let rebind = releasing.end;
        let indices = [release, release + partner, rebind, rebind + partner];
        run_changes(
            4,
            |end| {
                items[..end]
                    .iter()
                    .enumerate()
                    .map(|(i, &item)| (i, item, i >= 2))
            },
            change,
            persist,
            |i| mark(indices[i]),
        )
    } else if requested.is_empty() {
        // Clearing the remaining slots needs just the live release order.
        run_changes(
            live.len(),
            |end| {
                live[..end]
                    .iter()
                    .enumerate()
                    .map(|(i, item)| (i, item, false))
            },
            change,
            persist,
            mark,
        )
    } else if live.len() == 3 && requested.len() == 3 {
        // Count bindings, not distinct slots. Retries may have extra keys
        // in one slot or a different live order after a failed undo.
        run_plan(live, requested, &mut [None; 9], change, persist, mark)
    } else {
        let mut local = [None; LOCAL_STEPS];
        let mut overflow;
        let steps = if len <= local.len() {
            &mut local[..len]
        } else {
            overflow = vec![None; len];
            &mut overflow[..]
        };
        run_plan(live, requested, steps, change, persist, mark)
    };
    if result.is_ok() {
        *active = next;
    } else if let Some(failed) = failed {
        let flags = if len <= LOCAL_STEPS {
            &failed[..len]
        } else {
            &overflow_failed[..]
        };
        let (claim, rest) = flags.split_at(releasing.start);
        let (release, rebind) = rest.split_at(releasing.len());
        repair(active, next, prefix, claim, release, rebind);
        return Err("hotkeyRestoreFailed".into());
    }
    result.map_err(ApplyError::into_message)
}

// Undo has finished, so we can move the original bindings. Preserve the
// order seen by retry and the tray: surviving old keys, then failed undos
// of rebinds and finally failed undos of new claims, each in reverse order.
#[cold]
fn repair<K>(
    active: &mut Vec<Binding<K>>,
    next: Vec<Binding<K>>,
    prefix: usize,
    claim: &[bool],
    release: &[bool],
    rebind: &[bool],
) {
    let mut lost = std::iter::repeat_n(false, prefix).chain(release.iter().copied());
    active.retain(|_| !lost.next().unwrap());
    let mut first_claim = active.len();
    for (i, item) in next.into_iter().skip(prefix).enumerate().rev() {
        if rebind[i] {
            active.insert(first_claim, item);
            first_claim += 1;
        } else if claim[i] {
            active.push(item);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn change_errors_preserve_decimal_slots_for_both_operations() {
        for slot in 0..=u8::MAX {
            assert_eq!(change_error(slot, true), format!("shortcutFailed:{slot}"));
            assert_eq!(
                change_error(slot, false),
                format!("shortcutReleaseFailed:{slot}")
            );
        }
    }

    #[test]
    fn validation_errors_keep_slot_numbers_and_startup_order() {
        let parse = |s: &str| Some(s.to_ascii_uppercase());
        let reserved = ["CMD+P".to_string()];
        for slot in 0..3 {
            for (text, kind) in [("J", "invalidShortcut"), ("Cmd+P", "hotkeyReserved")] {
                let mut draft = ["", "", ""];
                draft[slot] = text;
                let expected = format!("{kind}:{slot}");
                assert_eq!(plan(draft, parse, &reserved).failures, [expected.as_str()]);
                assert_eq!(prepare_update(&[], draft, parse, &reserved), Err(expected));
            }
        }
        let draft = ["Alt+A", "alt+a", "ALT+A"];
        assert_eq!(
            plan(draft, parse, &reserved).failures,
            [
                "duplicateShortcut:1",
                "duplicateShortcut:0",
                "duplicateShortcut:2"
            ]
        );
        assert_eq!(
            prepare_update(&[], draft, parse, &reserved),
            Err("duplicateShortcut:1".into())
        );
    }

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
    fn modifier_aliases_and_standalone_keys_ignore_only_ascii_case() {
        for (bit, aliases) in [
            (
                1,
                "Cmd Command SuPeR meta CommandOrControl CMDorCTRL cmdOrControl CommandOrCtrl",
            ),
            (2, "ctrl CONTROL"),
            (4, "Alt OpTion"),
            (8, "SHIFT"),
        ] {
            for alias in aliases.split_whitespace() {
                assert_eq!(modifier_bit(alias), Some(bit));
            }
        }
        let valid = |text| plan([text, "", ""], |_| Some(()), &[]).checked().is_ok();
        for key in [
            " f1 ",
            "Shift + f24",
            "aUdIoVolumeUp",
            "MEDIAplaypause",
            "Alt + X",
        ] {
            assert!(valid(key), "{key}");
        }
        for key in [
            "F0",
            "F25",
            "F256",
            "Shift + F",
            "Shift + K",
            "Shıft+F2",
            "CmdOrCtrl + META + X",
            "AUDI",
            "medi界",
            "Alt++X",
        ] {
            assert!(!valid(key), "{key}");
        }
    }

    #[test]
    fn saves_reuse_only_live_spellings_and_keep_slot_identity() {
        let active = keys(["Alt+A", "", "Alt+B"]);
        let never = |_: &str| -> Option<String> { panic!("reparsed an active binding") };
        assert_eq!(
            prepare_update(&active, [" Alt+A ", " ", "Alt+B"], never, &[]),
            Ok(None)
        );
        assert_eq!(prepare_update(&[], ["", " ", ""], never, &[]), Ok(None));
        for draft in [["Alt+A", "Alt+B", ""], ["Alt+B", "", "Alt+A"], ["", "", ""]] {
            assert_eq!(
                prepare_update(&active, draft, never, &[]),
                Ok(Some(keys(draft)))
            );
        }
        let draft = ["Alt+A", "", "alt+b"];
        let update = prepare_update(
            &active,
            draft,
            |text| {
                assert_eq!(text, "alt+b");
                Some(text.to_uppercase())
            },
            &[],
        );
        assert_eq!(update, Ok(Some(keys(draft))));
    }

    #[test]
    fn saves_stop_at_the_first_error_but_startup_reports_all_slots() {
        let active = keys(["Alt+A", "", "Alt+C"]);
        let reserved = ["CMD+P".to_string()];
        for (draft, error, parsed) in [
            (["J", "Alt+D", "Cmd+P"], "invalidShortcut:0", Some("J")),
            (["Alt+A", "Cmd+P", "J"], "hotkeyReserved:1", Some("Cmd+P")),
            (
                ["alt+c", "Alt+C", "J"],
                "duplicateShortcut:1",
                Some("alt+c"),
            ),
            (["Alt+C", " Alt+C ", "J"], "duplicateShortcut:1", None),
        ] {
            let calls = std::cell::Cell::new(0);
            let update = prepare_update(
                &active,
                draft,
                |text| {
                    assert_eq!(Some(text), parsed);
                    calls.set(calls.get() + 1);
                    Some(text.to_uppercase())
                },
                &reserved,
            );
            assert_eq!(update.unwrap_err(), error);
            assert_eq!(calls.get(), usize::from(parsed.is_some()));
            let startup = plan(draft, |s| Some(s.to_uppercase()), &reserved);
            assert_eq!(startup.failures[0], error);
            assert!(startup.failures.len() >= 2);
        }
    }

    #[test]
    fn saves_distinguish_sparse_slots_from_leftover_or_reordered_bindings() {
        let draft = ["\u{3000}Alt+A ", "\t\u{a0}", " F24\n"];
        let active = keys(draft);
        let never = |_: &str| -> Option<String> { panic!("reparsed a live key") };
        assert_eq!(prepare_update(&active, draft, never, &[]), Ok(None));
        let mut extra = active.clone();
        extra.insert(1, keys(["Alt+B", "", ""]).remove(0));
        let mut reversed = active.clone();
        reversed.reverse();
        for live in [extra, reversed] {
            assert_eq!(
                prepare_update(&live, draft, never, &[]),
                Ok(Some(active.clone()))
            );
        }
        let moved = [" ", " Alt+A ", "F24"];
        assert_eq!(
            prepare_update(&active, moved, never, &[]),
            Ok(Some(keys(moved)))
        );
    }

    #[test]
    fn changed_drafts_match_full_validation_including_aliases_and_first_error() {
        let active = keys(["Alt+A", "Alt+B", ""]);
        let parse = |text: &str| (text != "Alt+?").then(|| text.to_uppercase());
        let reserved = ["CMD+P".to_string()];
        let choices = [
            "", "Alt+A", "alt+a", " Alt+B ", "Ctrl+K", "K", "Alt+?", "Cmd+P",
        ];
        for a in choices {
            for b in choices {
                for c in choices {
                    let draft = [a, b, c];
                    let expected = plan(draft, parse, &reserved).checked();
                    let actual = prepare_update(&active, draft, parse, &reserved)
                        .map(|update| update.unwrap_or_else(|| active.clone()));
                    assert_eq!(actual, expected, "{draft:?}");
                }
            }
        }
    }

    #[test]
    fn retry_after_incomplete_startup_reparses_only_the_missing_binding() {
        let active = keys(["Alt+A", "", "Alt+C"]);
        let draft = ["Alt+A", "Alt+B", "Alt+C"];
        let update = prepare_update(
            &active,
            draft,
            |text| {
                assert_eq!(text, "Alt+B");
                Some(text.to_uppercase())
            },
            &[],
        );
        assert_eq!(update, Ok(Some(keys(draft))));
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
    fn failed_alias_save_keeps_the_previous_spelling() {
        let mut active = keys(["Alt+A", "", "Alt+C"]);
        let old = active.clone();
        let error = apply(
            &mut active,
            keys(["alt+a", "", "ALT+C"]),
            |_, _| panic!("no registration changes"),
            || Err::<(), _>("disk".into()),
        );
        assert_eq!(error.unwrap_err(), "disk");
        assert_eq!(active, old);
    }

    #[test]
    fn retry_after_repeated_undo_failures_handles_more_than_six_live_keys() {
        let mut active = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let mut registry = active.clone();
        let mut change = |item: &Binding<String>, bind: bool| {
            if bind {
                assert!(!registry.iter().any(|b| b.key == item.key));
                registry.push(item.clone());
            } else {
                let i = registry.iter().position(|b| b == item).unwrap();
                registry.remove(i);
            }
            true
        };
        for draft in [["Alt+D", "Alt+E", "Alt+F"], ["Alt+G", "Alt+H", "Alt+I"]] {
            // Each save fails on disk. The OS then refuses to release all
            // three new keys during undo, while the previous ones are restored.
            let next = keys(draft);
            let error = apply(
                &mut active,
                next.clone(),
                |b, on| (on || !next.contains(b)) && change(b, on),
                || Err::<(), _>("disk".into()),
            );
            assert_eq!(error.unwrap_err(), "hotkeyRestoreFailed");
        }
        assert_eq!(active.len(), 9);
        // Move I, keep E in place and add J. Fail partway through the releases,
        // then retry the same draft against the fully restored registry.
        let old = active.clone();
        let next = keys(["Alt+I", "Alt+E", "Alt+J"]);
        let error = apply(
            &mut active,
            next.clone(),
            |b, on| (on || b.text != "Alt+C") && change(b, on),
            || -> Result<(), String> { panic!("release failed before persistence") },
        );
        assert_eq!(error.unwrap_err(), "shortcutReleaseFailed:2");
        assert_eq!(active, old);
        apply(&mut active, next.clone(), &mut change, || Ok(())).unwrap();
        registry.sort_by_key(|b| b.slot);
        assert_eq!(active, next);
        assert_eq!(registry, next);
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
    fn failed_claim_reports_restore_error_only_if_undo_fails() {
        let old = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let draft = keys(["alt+d", "alt+e", "alt+f"]);
        for (undo_ok, message) in [(true, "shortcutFailed:2"), (false, "hotkeyRestoreFailed")] {
            let mut active = old.clone();
            let mut calls = String::new();
            let result = apply(
                &mut active,
                draft.clone(),
                |item, bind| {
                    calls.push(operation(item, bind));
                    if bind {
                        item.slot != 2
                    } else {
                        undo_ok
                    }
                },
                || -> Result<(), String> { panic!("failed claim must not persist") },
            );
            assert_eq!(calls, "DEFed");
            assert_eq!(result.unwrap_err(), message);
            let mut expected = old.clone();
            if !undo_ok {
                expected.extend([draft[1].clone(), draft[0].clone()]);
            }
            assert_eq!(active, expected);
        }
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
    fn one_change_with_failed_undo_preserves_live_order_and_old_spellings() {
        let full = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let sparse = keys(["alt+a", "", "alt+c"]);
        let mut stuck = sparse.clone();
        stuck.push(full[1].clone());
        let lost = vec![full[0].clone(), full[2].clone()];
        for (live, draft, bind, expected) in
            [(&sparse, &full, true, stuck), (&full, &sparse, false, lost)]
        {
            let mut active = live.clone();
            let mut calls = Vec::new();
            let result = apply(
                &mut active,
                draft.clone(),
                |item, on| {
                    assert_eq!(item, &full[1]);
                    calls.push(on);
                    on == bind
                },
                || Err::<(), _>("disk".into()),
            );
            assert_eq!(result.unwrap_err(), "hotkeyRestoreFailed");
            assert_eq!(calls, [bind, !bind]);
            assert_eq!(active, expected);

            // The registry now has the desired keys, but persistence and the
            // in-memory order or spelling still need to catch up on retry.
            let saved = apply(
                &mut active,
                draft.clone(),
                |_, _| panic!("registration already correct"),
                || Ok(42),
            );
            assert_eq!(saved, Ok(42));
            assert_eq!(&active, draft);
        }
    }

    // Trace a bind in uppercase and a release in lowercase.
    fn operation(item: &Binding<String>, bind: bool) -> char {
        let key = item.key.chars().last().unwrap();
        if bind {
            key
        } else {
            key.to_ascii_lowercase()
        }
    }

    #[test]
    fn replacement_failures_preserve_spelling_and_retry_only_missing_changes() {
        let old = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let draft = ["alt+a", "alt+d", "alt+c"];
        let next = keys(draft);
        let mut extra = old.clone();
        extra.push(next[1].clone());
        let lost = vec![old[0].clone(), old[2].clone()];
        let mut both = lost.clone();
        both.push(next[1].clone());

        // Each operation occurs at most once before retry. The '|' marks the
        // write attempt, after the release and before either undo.
        let restore = "hotkeyRestoreFailed";
        for (fail, trace, error, expected, retry_trace) in [
            ("D", "D", "shortcutFailed:1", &old, "Db"),
            ("b", "Dbd", "shortcutReleaseFailed:1", &old, "Db"),
            ("bd", "Dbd", restore, &extra, "b"),
            ("", "Db|Bd", "disk", &old, "Db"),
            ("B", "Db|Bd", restore, &lost, "D"),
            ("d", "Db|Bd", restore, &extra, "b"),
            ("Bd", "Db|Bd", restore, &both, ""),
        ] {
            let mut active = old.clone();
            let events = std::cell::RefCell::new(String::new());
            let result = apply(
                &mut active,
                next.clone(),
                |item, bind| {
                    assert!(item == &old[1] || item == &next[1]);
                    let op = operation(item, bind);
                    events.borrow_mut().push(op);
                    !fail.contains(op)
                },
                || {
                    events.borrow_mut().push('|');
                    Err::<(), _>("disk".into())
                },
            );
            assert_eq!(result.unwrap_err(), error);
            assert_eq!(events.into_inner(), trace);
            assert_eq!(&active, expected);

            let retry = prepare_update(&active, draft, |s| Some(s.to_uppercase()), &[])
                .unwrap()
                .expect("the new spelling still needs to be saved");
            let mut calls = String::new();
            let saved = apply(
                &mut active,
                retry,
                |item, bind| {
                    calls.push(operation(item, bind));
                    true
                },
                || Ok(42),
            );
            assert_eq!(saved, Ok(42));
            assert_eq!(calls, retry_trace);
            assert_eq!(active, next);
        }
    }

    #[test]
    fn swap_failures_keep_the_live_spelling_and_retry_only_missing_moves() {
        let restore = "hotkeyRestoreFailed";
        // One-based failed registry calls. The middle key never changes slot;
        // a stuck rebind retains its new spelling even if the write failed.
        let cases: &[(&[usize], &str, &str, &str, &str)] = &[
            (&[1], "a", "shortcutReleaseFailed:0", "ABC", "acCA"),
            (&[2], "acA", "shortcutReleaseFailed:2", "ABC", "acCA"),
            (&[3], "acCCA", "shortcutFailed:0", "ABC", "acCA"),
            (&[4], "acCAcCA", "shortcutFailed:2", "ABC", "acCA"),
            (&[2, 3], "acA", restore, "BC", "AcC"),
            (&[4, 5, 6], "acCAcCA", restore, "ABc", "aA"),
            (&[], "acCA|acCA", "disk", "ABC", "acCA"),
            (&[5, 8], "acCA|acCA", restore, "BCa", "cC"),
            (&[6, 7], "acCA|acCA", restore, "ABc", "aA"),
            (&[7, 8], "acCA|acCA", restore, "B", "CA"),
            (&[5, 6, 7, 8], "acCA|acCA", restore, "Bac", ""),
        ];
        check_failed_permutation(["alt+c", "alt+b", "alt+a"], cases);
    }

    #[test]
    fn cycle_undo_failures_preserve_actual_order_and_retry_only_missing_moves() {
        let restore = "hotkeyRestoreFailed";
        // Failed rebind, partial rollback, then all three rebinds stuck.
        // The final retry needs only a save to restore the requested order.
        check_failed_permutation(
            ["alt+b", "alt+c", "alt+a"],
            &[
                (&[5, 6, 8], "abcBCbCBA", restore, "ACb", "acCA"),
                (&[7, 12], "abcBCA|acbCBA", restore, "BCa", "bcBC"),
                (&[7, 8, 9, 10, 11, 12], "abcBCA|acbCBA", restore, "acb", ""),
            ],
        );
    }

    fn check_failed_permutation(draft: [&str; 3], cases: &[(&[usize], &str, &str, &str, &str)]) {
        let old = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let next = keys(draft);
        for &(fail, trace, error, live, retry_trace) in cases {
            let mut active = old.clone();
            let events = std::cell::RefCell::new(String::new());
            let mut call = 0;
            let result = apply(
                &mut active,
                next.clone(),
                |item, bind| {
                    let slot = item.slot as usize;
                    assert_ne!(old[slot].key, next[slot].key);
                    assert!(item == &old[slot] || item == &next[slot]);
                    events.borrow_mut().push(operation(item, bind));
                    call += 1;
                    !fail.contains(&call)
                },
                || {
                    events.borrow_mut().push('|');
                    Err::<(), _>("disk".into())
                },
            );
            assert_eq!(result.unwrap_err(), error);
            assert_eq!(events.into_inner(), trace);
            let spelling: String = active
                .iter()
                .map(|b| b.text.chars().last().unwrap())
                .collect();
            assert_eq!(spelling, live);
            for b in &active {
                let slot = b.slot as usize;
                assert!(b == &old[slot] || b == &next[slot]);
            }
            let retry = prepare_update(&active, draft, |s| Some(s.to_uppercase()), &[])
                .unwrap()
                .unwrap();
            let mut calls = String::new();
            let saved = apply(
                &mut active,
                retry,
                |item, bind| {
                    calls.push(operation(item, bind));
                    true
                },
                || Ok(42),
            );
            assert_eq!(saved, Ok(42));
            assert_eq!(calls, retry_trace);
            assert_eq!(active, next);
        }
    }

    #[test]
    fn clearing_a_suffix_restores_only_live_keys_after_the_unchanged_prefix() {
        let mut active = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let draft = ["alt+a", "", ""];
        let mut calls = String::new();
        let result = apply(
            &mut active,
            keys(draft),
            |item, bind| {
                calls.push(operation(item, bind));
                !(bind && item.slot == 2)
            },
            || Err::<(), _>("disk".into()),
        );
        assert_eq!(result.unwrap_err(), "hotkeyRestoreFailed");
        assert_eq!(calls, "bcCB");
        assert_eq!(active, keys(["Alt+A", "Alt+B", ""]));
        calls.clear();
        apply(
            &mut active,
            keys(draft),
            |item, bind| {
                calls.push(operation(item, bind));
                true
            },
            || Ok(()),
        )
        .unwrap();
        assert_eq!(calls, "b");
        assert_eq!(active, keys(draft));
    }

    #[test]
    fn swaps_and_similar_layouts_keep_their_exact_operation_order() {
        for (old, draft, trace) in [
            (
                ["Alt+A", "Alt+B", "Alt+C"],
                ["alt+b", "alt+a", "alt+c"],
                "abBA",
            ),
            (
                ["Alt+A", "Alt+B", "Alt+C"],
                ["alt+a", "alt+c", "alt+b"],
                "bcCB",
            ),
            (["Alt+A", "", "Alt+C"], ["alt+c", "", "alt+a"], "acCA"),
            (
                ["Alt+A", "Alt+B", "Alt+C"],
                ["Alt+C", "Alt+D", "Alt+A"],
                "DabcCA",
            ),
            (
                ["Alt+A", "Alt+B", "Alt+C"],
                ["Alt+B", "Alt+C", "Alt+A"],
                "abcBCA",
            ),
            (["Alt+A", "", "Alt+C"], ["Alt+C", "Alt+A", ""], "acCA"),
            (["Alt+A", "", "Alt+C"], ["", "Alt+A", "Alt+C"], "aA"),
            (["Alt+A", "Alt+B", ""], ["Alt+D", "", "Alt+B"], "DabB"),
            (
                ["Alt+A", "Alt+B", "Alt+C"],
                ["Alt+D", "Alt+C", "Alt+B"],
                "DabcCB",
            ),
            (["Alt+B", "", "Alt+C"], ["Alt+A", "Alt+B", "Alt+C"], "AbB"),
            (["", "Alt+B", "Alt+C"], ["Alt+A", "Alt+B", "Alt+D"], "ADc"),
            (["Alt+A", "Alt+B", "Alt+C"], ["Alt+B", "", "Alt+C"], "abB"),
            (["Alt+A", "Alt+B", "Alt+C"], ["", "Alt+B", "Alt+D"], "Dac"),
        ] {
            let mut active = keys(old);
            let mut calls = String::new();
            apply(
                &mut active,
                keys(draft),
                |item, bind| {
                    calls.push(operation(item, bind));
                    true
                },
                || Ok(()),
            )
            .unwrap();
            assert_eq!(calls, trace);
            assert_eq!(active, keys(draft));
        }
    }

    #[test]
    fn three_live_bindings_can_share_a_slot_during_retry() {
        let mut active = keys(["Alt+A", "Alt+B", ""]);
        active.extend(keys(["", "Alt+D", ""]));
        let next = keys(["alt+d", "alt+b", "alt+a"]);
        let mut calls = String::new();
        let result = apply(
            &mut active,
            next.clone(),
            |item, bind| {
                calls.push(operation(item, bind));
                // The new A stays in slot 2, blocking the old A in slot 0.
                !matches!(calls.len(), 5 | 8)
            },
            || Err::<(), _>("disk".into()),
        );
        assert_eq!(result.unwrap_err(), "hotkeyRestoreFailed");
        assert_eq!(calls, "adDAadDA");
        let mut survivors = keys(["", "Alt+B", ""]);
        survivors.extend(keys(["", "Alt+D", "alt+a"]));
        assert_eq!(active, survivors);
        calls.clear();
        apply(
            &mut active,
            next.clone(),
            |item, bind| {
                calls.push(operation(item, bind));
                true
            },
            || Ok(()),
        )
        .unwrap();
        assert_eq!(calls, "dD");
        assert_eq!(active, next);
    }

    #[test]
    fn mixed_undo_failures_move_bindings_in_reverse_phase_order() {
        // No Clone implementation. The new spelling of B must survive the
        // failed rebind undo even when D and E also remain registered.
        #[derive(Debug, PartialEq)]
        struct Key(char);
        let bindings = |layout: &[(u8, char)]| {
            layout
                .iter()
                .map(|&(slot, key)| Binding {
                    text: format!("Alt+{key}"),
                    key: Key(key.to_ascii_uppercase()),
                    slot,
                })
                .collect::<Vec<_>>()
        };
        let mut active = bindings(&[(0, 'A'), (1, 'B'), (2, 'C')]);
        let mut calls = String::new();
        let result = apply(
            &mut active,
            bindings(&[(0, 'b'), (1, 'D'), (2, 'E')]),
            |item, bind| {
                let key = item.key.0;
                calls.push(if bind { key } else { key.to_ascii_lowercase() });
                // Only C can be restored after the failed save.
                calls.len() <= 6 || (bind && key == 'C')
            },
            || Err::<(), _>("disk".into()),
        );
        assert_eq!(result.unwrap_err(), "hotkeyRestoreFailed");
        assert_eq!(calls, "DEabcBbCBAed");
        assert_eq!(active, bindings(&[(2, 'C'), (0, 'b'), (2, 'E'), (1, 'D')]));
    }

    #[test]
    fn failed_rebind_and_partial_undo_leave_a_repairable_registry() {
        let mut active = keys(["Alt+A", "Alt+B", "Alt+C"]);
        let target = ["Alt+D", "Alt+B", "Alt+A"];
        let mut calls = Vec::new();
        let result = apply(
            &mut active,
            keys(target),
            |item, bind| {
                calls.push((item.slot, bind));
                // Fail binding A in slot 2, restoring C and undoing D.
                !matches!(calls.len(), 4 | 5 | 7)
            },
            || -> Result<(), String> { panic!("failed before persistence") },
        );
        assert_eq!(result.unwrap_err(), "hotkeyRestoreFailed");
        assert_eq!(
            calls,
            [
                (0, true),
                (0, false),
                (2, false),
                (2, true),
                (2, true),
                (0, true),
                (0, false)
            ]
        );
        let mut expected = keys(["Alt+A", "Alt+B", ""]);
        expected.extend(keys(["Alt+D", "", ""]));
        assert_eq!(active, expected);

        let retry = prepare_update(&active, target, |_| panic!(), &[])
            .unwrap()
            .unwrap();
        calls.clear();
        apply(
            &mut active,
            retry,
            |item, bind| {
                assert_eq!(item.key, "ALT+A");
                calls.push((item.slot, bind));
                true
            },
            || Ok(()),
        )
        .unwrap();
        assert_eq!(calls, [(0, false), (2, true)]);
        assert_eq!(active, keys(target));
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
        let retry = prepare_update(&active, ["", "", "Alt+A"], |_| panic!(), &[])
            .unwrap()
            .expect("the extra binding still needs to be removed");
        apply(&mut active, retry, &mut change, || Ok(())).unwrap();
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
