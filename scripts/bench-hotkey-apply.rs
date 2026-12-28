// Compare only apply(). Build both sets of inputs and check every resulting
// registry, call sequence, persistence attempt and binding outside the timer.
#[rustfmt::skip]
#[allow(dead_code)]
mod current;
#[rustfmt::skip]
#[allow(dead_code)]
mod prior;

use std::{hint::black_box, time::Instant};

const BATCH: usize = 128;
const PAIRS: usize = 101;

// A letter denotes a key, case changes only its spelling. Each group of three
// letters represents the same slots, including extra live keys after failed undo.
fn layout(text: &str) -> impl Iterator<Item = (u8, u8, String)> + '_ {
    text.bytes()
        .enumerate()
        .filter(|&(_, ch)| ch != b'-')
        .map(|(i, ch)| {
            (
                (i % 3) as u8,
                ch.to_ascii_uppercase(),
                format!("Alt+{}", ch as char),
            )
        })
}

type Slots = [Option<u8>; 6];

fn slots(text: &str) -> Slots {
    let mut result = [None; 6];
    for (slot, key, _) in layout(text) {
        assert!(result[(key - b'A') as usize].replace(slot).is_none());
    }
    result
}

#[derive(Clone, Copy)]
enum Failure {
    None,
    Call(usize),
    Disk,
}

#[derive(Clone)]
struct Registry {
    slots: Slots,
    trace: [u8; 12],
    calls: usize,
    fail: Failure,
}

impl Registry {
    // Uppercase records an attempted bind, lowercase an attempted release.
    #[inline(never)]
    fn change(&mut self, slot: u8, key: u8, bind: bool) -> bool {
        self.trace[self.calls] = if bind { key } else { key.to_ascii_lowercase() };
        self.calls += 1;
        if matches!(self.fail, Failure::Call(n) if n == self.calls) {
            return false;
        }
        let live = &mut self.slots[(key - b'A') as usize];
        assert_eq!(*live, (!bind).then_some(slot));
        *live = bind.then_some(slot);
        true
    }
}

#[derive(Clone)]
struct Trial<B> {
    active: Vec<B>,
    next: Vec<B>,
    registry: Registry,
    persisted: bool,
    result: Result<(), String>,
}

struct Case<'a> {
    name: &'a str,
    live: &'a str,
    draft: &'a str,
    fail: Failure,
    trace: &'a str,
    error: Option<&'a str>,
}

impl Case<'_> {
    fn trial<B>(&self, make: impl Fn(u8, u8, String) -> B) -> Trial<B> {
        let bindings = |text| layout(text).map(|(s, k, t)| make(s, k, t)).collect();
        Trial {
            active: bindings(self.live),
            next: bindings(self.draft),
            registry: Registry {
                slots: slots(self.live),
                trace: [0; 12],
                calls: 0,
                fail: self.fail,
            },
            persisted: false,
            result: Ok(()),
        }
    }

    fn measure<B: Clone + PartialEq + std::fmt::Debug>(
        &self,
        input: &Trial<B>,
        run: impl Fn(&mut Trial<B>),
    ) -> f64 {
        let mut batch = vec![input.clone(); BATCH];
        let start = Instant::now();
        for t in &mut batch {
            run(black_box(t));
        }
        let ns = start.elapsed().as_nanos() as f64 / BATCH as f64;
        let (bindings, registered) = if self.error.is_none() {
            (&input.next, slots(self.draft))
        } else {
            (&input.active, slots(self.live))
        };
        for t in &batch {
            assert_eq!(
                t.result.as_ref().err().map(String::as_str),
                self.error,
                "{}",
                self.name
            );
            assert_eq!(t.persisted, !matches!(self.fail, Failure::Call(_)));
            assert_eq!(&t.active, bindings);
            assert_eq!(t.registry.slots, registered);
            assert_eq!(
                &t.registry.trace[..t.registry.calls],
                self.trace.as_bytes(),
                "{}",
                self.name
            );
        }
        ns
    }

    fn compare(&self) {
        let old = self.trial(|slot, key, text| prior::Binding { slot, key, text });
        let new = self.trial(|slot, key, text| current::Binding { slot, key, text });
        // Both revisions use the same mock callbacks and owned input lifetimes.
        macro_rules! measure {
            ($trial:ident, $module:ident) => {
                self.measure(&$trial, |t| {
                    let fail = t.registry.fail;
                    t.result = $module::apply(
                        &mut t.active,
                        std::mem::take(&mut t.next),
                        |b, on| t.registry.change(b.slot, b.key, on),
                        || {
                            t.persisted = true;
                            if matches!(fail, Failure::Disk) {
                                Err("disk".into())
                            } else {
                                Ok(())
                            }
                        },
                    );
                })
            };
        }
        let mut times = [Vec::with_capacity(PAIRS), Vec::with_capacity(PAIRS)];
        for pair in 0..10 + PAIRS {
            for side in [pair % 2, 1 - pair % 2] {
                let ns = if side == 0 {
                    measure!(old, prior)
                } else {
                    measure!(new, current)
                };
                if pair >= 10 {
                    times[side].push(ns);
                }
            }
        }
        print!("{}", self.name);
        for mut samples in times {
            samples.sort_by(f64::total_cmp);
            print!(
                "  {:.2}/{:.2}",
                samples[PAIRS / 2],
                samples[(PAIRS * 95).div_ceil(100) - 1]
            );
        }
        println!("  {}", self.trace.len());
    }
}

fn main() {
    println!(
        "Rust · {} → worktree / 工作区 / 工作區 · ns · p50/p95 · mock calls / 模拟调用 / 模擬呼叫",
        std::env::args().nth(1).unwrap()
    );
    use Failure::{Call, Disk, None as Pass};
    #[rustfmt::skip]
    let cases = [
        ("alias / 别名 / 別名", "ABC", "aBC", Pass, "", None),
        ("first / 改首栏 / 改首欄", "ABC", "DBC", Pass, "Da", None),
        ("last / 改末栏 / 改末欄", "ABC", "ABD", Pass, "Dc", None),
        ("swap / 互换 / 互換", "ABC", "BAC", Pass, "abBA", None),
        ("replace / 全改 / 全改", "ABC", "DEF", Pass, "DEFabc", None),
        ("clear / 清空 / 清空", "ABC", "---", Pass, "abc", None),
        ("missing / 缺键重试 / 缺鍵重試", "A-C", "ABC", Pass, "B", None),
        ("extra / 残留重试 / 殘留重試", "ABCD", "ABC", Pass, "d", None),
        ("busy / 占用 / 佔用", "ABC", "DEF", Call(2), "DEd", Some("shortcutFailed:1")),
        ("release / 释放失败 / 釋放失敗", "ABC", "DBA", Call(3), "DacAd", Some("shortcutReleaseFailed:2")),
        ("rebind / 重绑失败 / 重新綁定失敗", "ABC", "DBA", Call(4), "DacACAd", Some("shortcutFailed:2")),
        ("disk / 写盘失败 / 寫入失敗", "ABC", "DBA", Disk, "DacAaCAd", Some("disk")),
    ];
    for (name, live, draft, fail, trace, error) in cases {
        Case {
            name,
            live,
            draft,
            fail,
            trace,
            error,
        }
        .compare();
    }
}
