// See bench-translation.sh. Stand-ins for Tauri state and the deserialized fields
// used by the real lookup. No file I/O, translation client, UI or network timing.
mod cache;
#[cfg_attr(not(test), allow(dead_code))]
mod translation_request;
use cache::Cache;
use config::Config;
use std::collections::{HashMap, VecDeque};
use std::hint::black_box;
use std::time::Instant;
use translation_request::Mode;

mod config {
    #[derive(Default, Clone)]
    pub struct Config {
        pub active_profile_id: String,
        pub base_url: String,
        pub model: String,
        pub temperature: f32,
        pub translation_style: String,
        pub extra_prompt: String,
        pub custom_prompt: String,
    }
}

#[derive(Clone)]
struct Record {
    source: String,
    mode: String,
    result: String,
    cache_tag: Option<u64>,
}

struct History {
    items: VecDeque<Record>,
    by_tag: HashMap<u64, usize>,
}

struct Store<T>(std::sync::Mutex<T>);
impl<T> Store<T> {
    fn lock(&self) -> std::sync::MutexGuard<'_, T> {
        self.0.lock().unwrap()
    }
}

struct AppState {
    cache: Store<Cache>,
    history: Store<History>,
}

include!("lookup.rs");

const COUNT: usize = 1000;
fn fixture() -> (Config, AppState, Vec<String>) {
    let cfg = Config {
        active_profile_id: "default".into(),
        base_url: "https://example.invalid/v1".into(),
        model: "example-model".into(),
        temperature: 0.2,
        translation_style: "balanced".into(),
        ..Config::default()
    };
    let mut texts: Vec<_> = (0..=COUNT)
        .map(|n| format!("Example sentence {n:04}."))
        .collect();
    texts[COUNT - 1] = "例文. ".repeat(512);
    let items = texts[..COUNT]
        .iter()
        .enumerate()
        .map(|(i, source)| Record {
            cache_tag: Some(Mode::Translate.cache_tag(&cfg, "en", source)),
            source: source.clone(),
            mode: "translate".into(),
            result: response(i),
        })
        .collect();
    let mut history = History {
        items,
        by_tag: HashMap::new(),
    };
    history.index_translations();
    let state = AppState {
        cache: Store(std::sync::Mutex::new(Cache::new(CACHE_CAP))),
        history: Store(std::sync::Mutex::new(history)),
    };
    (cfg, state, texts)
}

#[test]
fn cold_replay_promotes_without_writing_history_and_clear_drops_hot_entry() {
    let (cfg, state, texts) = fixture();
    let tag = Mode::Translate.cache_tag(&cfg, "en", &texts[0]);
    let lookup = || state.cached_translation(tag, &texts[0], "translate");
    assert_eq!(lookup(), Some((response(0), true)));
    assert_eq!(lookup(), Some((response(0), false)));
    assert_eq!(state.history.lock().items.len(), COUNT);
    {
        let mut history = state.history.lock();
        history.items.clear();
        history.index_translations();
    }
    state.invalidate_translations();
    assert_eq!(lookup(), None);
}

#[test]
fn no_replay_with_wrong_source_mode_target_context_or_missing_metadata() {
    let (mut cfg, state, texts) = fixture();
    let source = &texts[0];
    let lookup = |cfg: &Config, mode: Mode, target: &str, source: &str, name: &str| {
        state.cached_translation(mode.cache_tag(cfg, target, source), source, name)
    };
    assert_eq!(
        lookup(&cfg, Mode::Translate, "en", &texts[COUNT], "translate"),
        None
    );
    assert_eq!(
        lookup(&cfg, Mode::Translate, "ja", source, "translate"),
        None
    );
    assert_eq!(lookup(&cfg, Mode::Translate, "en", source, "dict"), None);
    assert_eq!(
        lookup(
            &cfg,
            Mode::Dictionary {
                context: Some("another".into())
            },
            "en",
            source,
            "dict"
        ),
        None
    );
    cfg.active_profile_id.push('x');
    assert_eq!(
        lookup(&cfg, Mode::Translate, "en", source, "translate"),
        None
    );
    cfg.active_profile_id.pop();
    {
        let mut history = state.history.lock();
        history.items[0].cache_tag = None;
        history.index_translations();
    }
    assert_eq!(
        lookup(&cfg, Mode::Translate, "en", source, "translate"),
        None
    );
    assert_eq!(state.cache.lock().len(), 0);
}

fn response(i: usize) -> String {
    format!("{i:04} {}", "A complete response. ".repeat(6))
}

type Hit = Option<(String, bool)>;

impl AppState {
    fn lookup(&self, cfg: &Config, text: &str) -> Hit {
        let tag = Mode::Translate.cache_tag(cfg, "en", text);
        self.cached_translation(tag, text, "translate")
    }
}

// Both versions use the same stand-in mutex and records. A pre-index revision
// builds a String key, so its adapter must do that work inside the timed loop.
#[cfg(compare)]
mod baseline {
    use super::{Config, Hit, Record, Store, VecDeque};
    mod cache;
    #[allow(dead_code)]
    mod translation_request;
    use cache::Cache;
    use translation_request::Mode;

    struct History {
        items: VecDeque<Record>,
        #[cfg(tagged_baseline)]
        by_tag: std::collections::HashMap<u64, usize>,
    }

    pub(super) struct AppState {
        cache: Store<Cache>,
        history: Store<History>,
    }

    include!("baseline/lookup.rs");

    impl AppState {
        pub(super) fn new(items: VecDeque<Record>) -> Self {
            assert_eq!(CACHE_CAP, super::CACHE_CAP);
            #[cfg(not(tagged_baseline))]
            let history = History { items };
            #[cfg(tagged_baseline)]
            let history = {
                let mut h = History {
                    items,
                    by_tag: Default::default(),
                };
                h.index_translations();
                h
            };
            Self {
                cache: Store(std::sync::Mutex::new(Cache::new(CACHE_CAP))),
                history: Store(std::sync::Mutex::new(history)),
            }
        }

        pub(super) fn reset(&self) {
            self.invalidate_translations();
            assert_eq!(self.cache.lock().len(), 0);
        }

        pub(super) fn lookup(&self, cfg: &Config, text: &str) -> Hit {
            #[cfg(not(tagged_baseline))]
            let key = &Mode::Translate.cache_key(cfg, "en", text);
            #[cfg(tagged_baseline)]
            let key = Mode::Translate.cache_tag(cfg, "en", text);
            self.cached_translation(key, text, "translate")
        }
    }
}

const SAMPLES: usize = 21;
const WARMUP: usize = 2;

fn percentiles(mut samples: Vec<f64>) -> (f64, f64) {
    samples.sort_unstable_by(f64::total_cmp);
    (
        samples[SAMPLES / 2],
        samples[(SAMPLES * 95).div_ceil(100) - 1],
    )
}

// Validate the complete response and tier outside the timed region.
fn verify(trace: &[usize], from_history: Option<bool>, lookup: impl Fn(usize) -> Hit) {
    for &i in trace {
        assert_eq!(lookup(i), from_history.map(|tier| (response(i), tier)));
    }
}

fn batch(trace: &[usize], lookup: impl Fn(usize) -> Hit) -> f64 {
    let start = Instant::now();
    for &i in trace {
        black_box(lookup(black_box(i)));
    }
    start.elapsed().as_nanos() as f64 / trace.len() as f64
}

fn main() {
    let (cfg, state, texts) = fixture();
    #[cfg(compare)]
    let old = baseline::AppState::new(state.history.lock().items.clone());
    let lookup = |i: usize| state.lookup(black_box(&cfg), black_box(&texts[i]));
    #[cfg(compare)]
    let baseline = |i: usize| old.lookup(black_box(&cfg), black_box(&texts[i]));

    println!("{COUNT} rows / 条 / 筆 | {WARMUP} warmups / 预热 / 預熱 + {SAMPLES} × {COUNT} | p50/p95 ns/op (batch means / 批均值 / 批次平均)");
    println!("memory / 内存 / 記憶體 · history / 历史 / 歷史 · miss / 未命中 / 未命中");
    #[cfg(compare)]
    println!("path                 A p50     A p95     B p50     B p95    p50    p95");
    for (name, width, first, tier) in [
        ("memory", 1, 0, Some(false)),
        ("memory-256", 256, 0, Some(false)),
        ("memory-4KiB", 1, COUNT - 1, Some(false)),
        ("history", COUNT, 0, Some(true)),
        ("miss", 1, COUNT, None),
    ] {
        let trace: Vec<_> = (0..COUNT).map(|n| first + n % width).collect();
        state.invalidate_translations();
        #[cfg(compare)]
        old.reset();
        // A miss should probe a populated memory cache, not the empty fast path.
        if tier.is_none() {
            for i in 0..CACHE_CAP {
                assert_eq!(lookup(i), Some((response(i), true)));
                #[cfg(compare)]
                assert_eq!(baseline(i), Some((response(i), true)));
            }
        }
        let mut after = Vec::new();
        #[cfg(compare)]
        let mut before = Vec::new();
        for n in 0..WARMUP + SAMPLES {
            #[cfg(compare)]
            let a = if n % 2 == 0 {
                Some(batch(&trace, baseline))
            } else {
                None
            };
            let b = batch(&trace, lookup);
            #[cfg(compare)]
            let a = a.unwrap_or_else(|| batch(&trace, baseline));
            if n >= WARMUP {
                after.push(b);
                #[cfg(compare)]
                before.push(a);
            }
        }
        verify(&trace, tier, lookup);
        #[cfg(compare)]
        verify(&trace, tier, baseline);
        assert!(state.cache.lock().len() <= CACHE_CAP);
        let (p50, p95) = percentiles(after);
        #[cfg(compare)]
        {
            let (a, b) = percentiles(before);
            println!(
                "{name:16} {a:9.1} {b:9.1} {p50:9.1} {p95:9.1}  {:5.2}x {:5.2}x",
                a / p50,
                b / p95
            );
        }
        #[cfg(not(compare))]
        println!("{name:16} {p50:9.1} {p95:9.1}");
    }

    let mut history = state.history.lock();
    let mut times = Vec::new();
    for n in 0..WARMUP + SAMPLES {
        let start = Instant::now();
        black_box(&mut *history).index_translations();
        let elapsed = start.elapsed().as_secs_f64() * 1e6;
        if n >= WARMUP {
            times.push(elapsed);
        }
    }
    let (p50, p95) = percentiles(times);
    println!("index rebuild / 重建索引 / 重建索引 ({COUNT}, µs)  {p50:.2} {p95:.2}");
}
