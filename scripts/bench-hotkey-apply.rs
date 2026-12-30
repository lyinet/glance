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

type Slots = [Option<u8>; 10];

fn slots(text: &str) -> Slots {
    let mut result = Slots::default();
    for (slot, key, _) in layout(text) {
        assert!(result[(key - b'A') as usize].replace(slot).is_none());
    }
    result
}

#[derive(Clone, Copy)]
enum Failure {
    None,
    Call(usize),
    // A forward call and a subsequent undo fail before reaching disk.
    CallUndo(usize, usize, &'static str),
    Disk,
    // Disk error followed by failed undo calls (one-based), then expected live layout.
    Undo(&'static [usize], &'static str),
}

#[derive(Clone)]
struct Registry {
    slots: Slots,
    trace: [u8; 24],
    calls: usize,
    failures: u32,
}

impl Registry {
    // Uppercase records an attempted bind, lowercase an attempted release.
    #[inline(never)]
    fn change(&mut self, slot: u8, key: u8, bind: bool) -> bool {
        self.trace[self.calls] = if bind { key } else { key.to_ascii_lowercase() };
        self.calls += 1;
        if self.failures & (1 << self.calls) != 0 {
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

struct Fixture<B> {
    input: Trial<B>,
    expected: Vec<B>,
    registered: Slots,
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
    fn fixture<B>(&self, make: impl Fn(u8, u8, String) -> B) -> Fixture<B> {
        let bindings = |text| layout(text).map(|(s, k, t)| make(s, k, t)).collect();
        let (failures, final_layout) = match self.fail {
            Failure::None => (0, self.draft),
            Failure::Call(i) => (1 << i, self.live),
            Failure::CallUndo(i, j, live) => ((1 << i) | (1 << j), live),
            Failure::Disk => (0, self.live),
            Failure::Undo(calls, live) => (calls.iter().fold(0, |mask, i| mask | (1 << i)), live),
        };
        let input = Trial {
            active: bindings(self.live),
            next: bindings(self.draft),
            registry: Registry {
                slots: slots(self.live),
                trace: [0; 24],
                calls: 0,
                failures,
            },
            persisted: false,
            result: Ok(()),
        };
        Fixture {
            input,
            expected: bindings(final_layout),
            registered: slots(final_layout),
        }
    }

    fn measure<B: Clone + PartialEq + std::fmt::Debug>(
        &self,
        fixture: &Fixture<B>,
        run: impl Fn(&mut Trial<B>),
    ) -> f64 {
        let mut batch = vec![fixture.input.clone(); BATCH];
        let start = Instant::now();
        for t in &mut batch {
            run(black_box(t));
        }
        let ns = start.elapsed().as_nanos() as f64 / BATCH as f64;
        for t in &batch {
            assert_eq!(
                t.result.as_ref().err().map(String::as_str),
                self.error,
                "{}",
                self.name
            );
            assert_eq!(
                t.persisted,
                !matches!(self.fail, Failure::Call(_) | Failure::CallUndo(..))
            );
            assert_eq!(t.active, fixture.expected, "{}", self.name);
            assert_eq!(t.registry.slots, fixture.registered, "{}", self.name);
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
        let old = self.fixture(|slot, key, text| prior::Binding { slot, key, text });
        let new = self.fixture(|slot, key, text| current::Binding { slot, key, text });
        // Both revisions use the same mock callbacks and owned input lifetimes.
        macro_rules! measure {
            ($trial:ident, $module:ident) => {
                self.measure(&$trial, |t| {
                    t.result = $module::apply(
                        &mut t.active,
                        std::mem::take(&mut t.next),
                        |b, on| t.registry.change(b.slot, b.key, on),
                        || {
                            t.persisted = true;
                            if matches!(self.fail, Failure::Disk | Failure::Undo(..)) {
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
    let rev = std::env::args().nth(1).unwrap();
    let tree = "worktree / 工作区 / 工作區";
    let (left, right) = if std::env::args().nth(2).as_deref() == Some("--reverse") {
        (tree, rev.as_str())
    } else {
        (rev.as_str(), tree)
    };
    println!("Rust · {left} → {right} · ns · p50/p95 · mock calls / 模拟调用 / 模擬呼叫");
    use Failure::{Call, CallUndo, Disk, None as Pass, Undo};
    let restore = Some("hotkeyRestoreFailed");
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
        ("lost / 旧键丢失 / 舊鍵遺失", "ABC", "ABD", Undo(&[3], "AB-"), "DcCd", restore),
        ("stuck / 新键残留 / 新鍵殘留", "ABC", "ABD", Undo(&[4], "ABC--D"), "DcCd", restore),
        ("partial / 部分恢复 / 部分復原", "ABC", "DEF", Undo(&[7, 9], "-B-"), "DEFabcCBAfed", restore),
        ("moved / 换槽残留 / 換欄殘留", "ABC", "DBA", Undo(&[5, 7, 8], "-BC--AD"), "DacAaCAd", restore),
        ("triple / 三键残留 / 三鍵殘留", "ABC", "DEF", Undo(&[10, 11, 12], "ABC--F-E-D"), "DEFabcCBAfed", restore),
        ("overflow / 九键回滚 / 九鍵復原", "ABCDEFGHI", "IEJ", Undo(&[12, 14, 16, 20], "ABC-EF-HJ"), "JabcdfghiIiIHGFDCBAj", restore),
        ("repair / 九键重试 / 九鍵重試", "ABCDEFGHI", "IEJ", Pass, "JabcdfghiI", None),
        ("front / 补首键 / 補首鍵", "-BC", "Abc", Pass, "A", None),
        ("remove / 清中栏 / 清中欄", "ABC", "a-c", Pass, "b", None),
        ("move-add / 补键并换槽 / 補鍵並換欄", "B-C", "ABC", Pass, "AbB", None),
        ("retry-busy / 补键占用 / 補鍵佔用", "A-C", "ABC", Call(1), "B", Some("shortcutFailed:1")),
        ("retry-release / 残留释放失败 / 殘留釋放失敗", "ABCD", "ABC", Call(1), "d", Some("shortcutReleaseFailed:0")),
        ("add-disk / 补键写盘失败 / 補鍵寫入失敗", "A-C", "abc", Disk, "Bb", Some("disk")),
        ("add-undo / 补键后残留 / 補鍵後殘留", "A-C", "abc", Undo(&[2], "A-C-b"), "Bb", restore),
        ("drop-undo / 清栏后丢失 / 清欄後遺失", "ABC", "a-c", Undo(&[2], "A-C"), "bB", restore),
        ("middle / 改中栏 / 改中欄", "ABC", "aDc", Pass, "Db", None),
        ("sparse / 空栏间替换 / 空欄間替換", "-B-", "-D-", Pass, "Db", None),
        ("move / 原键换槽 / 原鍵換欄", "A-C", "-ac", Pass, "aA", None),
        ("edit-swap / 替换并互换 / 替換並互換", "ABC", "DCB", Pass, "DabcCB", None),
        ("edit-busy / 替换占用 / 替換佔用", "ABC", "aDc", Call(1), "D", Some("shortcutFailed:1")),
        ("edit-release / 旧键释放失败 / 舊鍵釋放失敗", "ABC", "aDc", Call(2), "Dbd", Some("shortcutReleaseFailed:1")),
        ("edit-stuck / 释放失败后残留 / 釋放失敗後殘留", "ABC", "aDc", CallUndo(2, 3, "ABC-D"), "Dbd", restore),
        ("edit-disk / 替换写盘失败 / 替換寫入失敗", "ABC", "aDc", Disk, "DbBd", Some("disk")),
        ("edit-undo / 两次撤销失败 / 兩次復原失敗", "ABC", "aDc", Undo(&[3, 4], "A-C-D"), "DbBd", restore),
        ("swap-tail / 后两栏互换 / 後兩欄互換", "ABC", "acb", Pass, "bcCB", None),
        ("swap-ends / 首尾互换 / 首尾互換", "ABC", "cba", Pass, "acCA", None),
        ("swap-gap / 隔空栏互换 / 隔空欄互換", "A-C", "c-a", Pass, "acCA", None),
        ("swap-release / 互换释放失败 / 互換釋放失敗", "ABC", "bac", Call(2), "abA", Some("shortcutReleaseFailed:1")),
        ("swap-rebind / 互换重绑失败 / 互換重新綁定失敗", "ABC", "bac", Call(4), "abBAbBA", Some("shortcutFailed:1")),
        ("swap-release-undo / 互换释放与恢复失败 / 互換釋放與復原失敗", "ABC", "bac", CallUndo(2, 3, "-BC"), "abA", restore),
        ("swap-rebind-undo / 互换重绑与恢复失败 / 互換重新綁定與復原失敗", "ABC", "bac", CallUndo(4, 6, "A-C"), "abBAbBA", restore),
        ("swap-disk / 互换写盘失败 / 互換寫入失敗", "ABC", "bac", Disk, "abBAabBA", Some("disk")),
        ("swap-stuck / 互换残留一键 / 互換殘留一鍵", "ABC", "bac", Undo(&[5, 8], "-BC-a"), "abBAabBA", restore),
        ("swap-both / 互换残留两键 / 互換殘留兩鍵", "ABC", "bac", Undo(&[5, 6, 7, 8], "--C-a-b"), "abBAabBA", restore),
        ("swap-tail-undo / 后两栏互换恢复失败 / 後兩欄互換復原失敗", "ABC", "acb", Undo(&[5, 8], "A-C--b"), "bcCBbcCB", restore),
        ("swap-ends-undo / 首尾互换恢复失败 / 首尾互換復原失敗", "ABC", "cba", Undo(&[6, 7], "AB-c"), "acCAacCA", restore),
        ("retry-swap / 互换残留后重试 / 互換殘留後重試", "-BC-a", "bac", Pass, "bB", None),
        ("cycle / 三栏轮换 / 三欄輪換", "ABC", "bca", Pass, "abcBCA", None),
        ("clear-undo / 清空后恢复失败 / 清空後復原失敗", "ABC", "---", CallUndo(3, 4, "A-C"), "abcBA", restore),
        ("clear-tail-undo / 清后两栏恢复失败 / 清除後兩欄復原失敗", "ABC", "a--", Undo(&[3], "AB-"), "bcCB", restore),
        ("cycle-reverse / 反向轮换 / 反向輪換", "ABC", "cab", Pass, "abcCAB", None),
        ("cycle-release / 轮换释放失败 / 輪換釋放失敗", "ABC", "bca", Call(3), "abcBA", Some("shortcutReleaseFailed:2")),
        ("cycle-rebind / 轮换重绑失败 / 輪換重新綁定失敗", "ABC", "bca", Call(5), "abcBCbCBA", Some("shortcutFailed:1")),
        ("cycle-disk / 轮换写盘失败 / 輪換寫入失敗", "ABC", "bca", Disk, "abcBCAacbCBA", Some("disk")),
        ("cycle-undo / 轮换残留三键 / 輪換殘留三鍵", "ABC", "bca", Undo(&[7, 8, 9, 10, 11, 12], "--a-c-b"), "abcBCAacbCBA", restore),
        ("cycle-retry / 轮换残留后重试 / 輪換殘留後重試", "--a-c-b", "bca", Pass, "", None),
        ("retry-swap-disk / 互换重试写盘失败 / 互換重試寫入失敗", "-BC-a", "bac", Disk, "bBbB", Some("disk")),
        ("retry-swap-undo / 互换重试恢复失败 / 互換重試復原失敗", "-BC-a", "bac", Undo(&[3, 4], "--C-a-b"), "bBbB", restore),
        ("shared-slot / 同栏两键换槽 / 同欄兩鍵換欄", "AB--D", "dba", Pass, "adDA", None),
        ("chain / 新增并移动两键 / 新增並移動兩鍵", "ABC", "dab", Pass, "DabcAB", None),
        ("chain-undo / 移动与新增均有残留 / 移動與新增皆有殘留", "ABC", "dab", Undo(&[7, 10, 12], "A-C--bd"), "DabcABbaCBAd", restore),
        ("chain-busy / 移动前占用 / 移動前佔用", "ABC", "dab", Call(1), "D", Some("shortcutFailed:0")),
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
