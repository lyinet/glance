// See bench-translation.sh. Stand-ins for Tauri state and the deserialized fields
// used by the real lookup. No file I/O, translation client, UI or network timing.
mod cache;
#[cfg_attr(not(test), allow(dead_code))]
mod translation_request;
use config::Config;
use std::collections::VecDeque;
use std::hint::black_box;
use std::sync::Arc;
use std::time::Instant;
use translation_request::{Mode, TranslationCache};

#[cfg(clipboard)]
#[macro_use]
mod clipboard;

mod config {
    #[cfg(clipboard)]
    include!("languages.rs");

    #[derive(Default, Clone)]
    pub struct Config {
        #[cfg(clipboard)]
        pub dictionary_mode: bool,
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

struct Store<T>(std::sync::Mutex<T>);
impl<T> Store<T> {
    fn lock(&self) -> std::sync::MutexGuard<'_, T> {
        self.0.lock().unwrap()
    }
}

struct AppState {
    cache: Store<TranslationCache>,
    history: Store<History>,
}

include!("lookup.rs");
#[cfg(clipboard)]
clipboard_input!();

const COUNT: usize = 1000;
const LONG_START: usize = COUNT - 8;
const INNER_START: usize = LONG_START - 8;
const OVERFLOW: usize = INNER_START - 1;
const SECOND_LONG: usize = OVERFLOW - 1;
const SECOND_MODEL: usize = SECOND_LONG - 1;
const SHORT_INNER: usize = SECOND_MODEL - 8;
const SHORT_WORDS: usize = SHORT_INNER - 8;
const SHORT_EDGE: usize = SHORT_WORDS - 8;
const EXTRA_LONG: usize = SHORT_EDGE - 48;
const EXTRA_INNER: usize = EXTRA_LONG - 56;
const WIDE_START: usize = EXTRA_INNER - 8;
const LARGE_START: usize = WIDE_START - (512 - 128);
const CLASH_START: usize = LARGE_START - 128;
const LONG_MISS: usize = COUNT + 1;
const SHORT_MISS: usize = COUNT + 2;

fn uses_other_model(i: usize) -> bool {
    matches!(i, SECOND_MODEL | SECOND_LONG)
}

fn other_model(cfg: &Config) -> Arc<Config> {
    Arc::new(Config {
        model: "other-model".into(),
        ..cfg.clone()
    })
}

#[derive(Clone, Copy)]
enum Corpus {
    Standard,
    Extended,
    Replay {
        vary_source: bool,
        vary_result: bool,
    },
    #[cfg(any(round9, round10))]
    Compact,
}

impl Corpus {
    fn result(self, i: usize) -> String {
        if matches!(
            self,
            Self::Replay {
                vary_result: true,
                ..
            }
        ) {
            format!("{i:04} {}", "A complete response. ".repeat(5 + i % 3))
        } else {
            response(i)
        }
    }
}

fn fixture(corpus: Corpus) -> (Arc<Config>, AppState, Vec<String>) {
    let cfg = Config {
        active_profile_id: "default".into(),
        base_url: "https://example.invalid/v1".into(),
        model: "example-model".into(),
        temperature: 0.2,
        translation_style: "balanced".into(),
        ..Config::default()
    };
    let mut texts: Vec<_> = (0..=SHORT_MISS)
        .map(|n| format!("Example sentence {n:04}."))
        .collect();
    let other = other_model(&cfg);
    texts[SECOND_MODEL] = texts[0].clone();
    for (text, ch) in texts[SHORT_WORDS..SHORT_INNER]
        .iter_mut()
        .zip("一二三四五六七八".chars())
    {
        *text = format!("第{ch}");
        assert_eq!(text.len(), 6);
    }
    // Move a three-byte edit across word boundaries just below the long cutoff.
    for (i, text) in texts[SHORT_EDGE..SHORT_WORDS].iter_mut().enumerate() {
        *text = format!("{}.", "例".repeat(42));
        let offset = (3 + i * 5) * 3;
        text.replace_range(offset..offset + 3, "文");
        assert_eq!(text.len(), 127);
    }
    // Keep the beginning, middle, end and byte length identical, even for the miss.
    let sentence = |mark| format!("Example {mark} with a common middle and ending.");
    for (text, mark) in texts[SHORT_INNER..SECOND_MODEL]
        .iter_mut()
        .zip("01234567".chars())
    {
        *text = sentence(mark);
    }
    texts[SHORT_MISS] = sentence('?');
    // Each 4 KiB text differs only in the penultimate byte.
    let common = "例文. ".repeat(511);
    for (text, mark) in texts[LONG_START..COUNT].iter_mut().zip("abcdef!.".chars()) {
        *text = format!("{common}例文{mark} ");
        assert_eq!(text.len(), 4096);
    }
    // Move the edit through the body. The middle and suffix samples are
    // identical, so the fixed samples cannot distinguish these eight sources.
    for (i, text) in texts[INNER_START..LONG_START].iter_mut().enumerate() {
        *text = "例文. ".repeat(512);
        let offset = (i + 1) * 56 * 8 + 6;
        text.replace_range(offset..offset + 1, "?");
        assert_eq!(text.len(), 4096);
    }
    texts[OVERFLOW] = format!("{common}例文# ");
    // Preserve the original 1,000-row history and full-cache miss workloads.
    #[cfg(any(round9, round10))]
    if matches!(corpus, Corpus::Compact) {
        for (i, text) in texts[..512].iter_mut().enumerate() {
            *text = format!("{}{i:03}", "v".repeat(125));
        }
        for (i, text) in texts[512..768].iter_mut().enumerate() {
            *text = format!("{}!", "v".repeat(127 + i));
        }
    }
    if matches!(corpus, Corpus::Extended) {
        if cfg!(any(round8, round9, round10)) {
            for (i, text) in texts[WIDE_START..EXTRA_INNER].iter_mut().enumerate() {
                *text = format!("{common}例文w{i}");
                assert_eq!(text.len(), 4096);
            }
        }
        if cfg!(any(round9, round10)) {
            for (i, text) in texts[LARGE_START..WIDE_START].iter_mut().enumerate() {
                *text = format!("{common}{i:08}");
            }
            // The first reference differs at both ends of the variable region.
            // All other passages share those two bytes, the middle and the tail.
            for (i, text) in texts[CLASH_START..LARGE_START].iter_mut().enumerate() {
                let edge = if i == 0 { 'a' } else { 'b' };
                *text = format!("{}{edge}{i:06}{edge}{}", "a".repeat(4000), "z".repeat(88));
            }
        }
        // Stress replacement with edits away from the middle and suffix.
        for (i, text) in texts[EXTRA_INNER..EXTRA_LONG].iter_mut().enumerate() {
            *text = "例文. ".repeat(512);
            let offset = (i + 1) * 9 * 8 + 6;
            text.replace_range(offset..offset + 1, "!");
        }
        for (i, text) in texts[EXTRA_LONG..SHORT_EDGE].iter_mut().enumerate() {
            *text = format!("{common}例文{i:02}");
            assert_eq!(text.len(), 4096);
        }
    }
    // An absent source with the same length, middle and suffix as the inner set.
    texts[LONG_MISS] = format!("{}例文? 例文. ", "例文. ".repeat(510));
    #[cfg(round12)]
    if matches!(corpus, Corpus::Compact) {
        // Same prefix and length as the hits, just outside the 000..511 pool.
        texts[LONG_MISS] = format!("{}512", "v".repeat(125));
    }
    texts[SECOND_LONG] = texts[COUNT - 1].clone();
    if let Corpus::Replay { vary_source, .. } = corpus {
        // A three-row cycle changes length across both the 512-slot eviction
        // distance and the 488-row wrap. Center the sizes on 32 bytes.
        for (i, text) in texts[..COUNT].iter_mut().enumerate() {
            let count = if vary_source { 8 + i % 3 } else { 9 };
            *text = format!("{i:04} {}", "例".repeat(count));
        }
    }
    let items = texts[..COUNT]
        .iter()
        .enumerate()
        .map(|(i, source)| Record {
            cache_tag: Some(Mode::Translate.cache_tag(
                if uses_other_model(i) { &other } else { &cfg },
                "en",
                source,
            )),
            source: source.clone(),
            mode: "translate".into(),
            result: corpus.result(i),
        })
        .collect();
    let mut history = History {
        items,
        ..History::default()
    };
    history.index_translations();
    let state = AppState {
        cache: Store(std::sync::Mutex::new(TranslationCache::new(CACHE_CAP))),
        history: Store(std::sync::Mutex::new(history)),
    };
    (Arc::new(cfg), state, texts)
}

#[cfg(any(round8, round9, round10))]
#[test]
fn wide_traces_have_distinct_long_sources_in_one_model() {
    let (_, _, texts) = fixture(Corpus::Extended);
    let start = if cfg!(any(round9, round10)) {
        LARGE_START
    } else {
        WIDE_START
    };
    let indices = (INNER_START..COUNT).chain(start..SHORT_EDGE);
    let mut seen = std::collections::HashSet::new();
    for i in indices {
        assert!(!uses_other_model(i));
        assert_eq!(texts[i].len(), 4096);
        assert!(seen.insert(&texts[i]));
    }
    assert_eq!(
        seen.len(),
        if cfg!(any(round9, round10)) { 512 } else { 128 }
    );
    if cfg!(any(round9, round10)) {
        for text in &texts[CLASH_START..LARGE_START] {
            assert_eq!(text.len(), 4096);
            assert!(seen.insert(text));
        }
    }
}

#[test]
#[cfg(any(round9, round10))]
fn compact_traces_have_distinct_sources_at_and_above_the_cutoff() {
    let (_, _, texts) = fixture(Corpus::Compact);
    let mut seen = std::collections::HashSet::new();
    for (i, text) in texts[..768].iter().enumerate() {
        assert!(!uses_other_model(i));
        assert_eq!(text.len(), 128 + i.saturating_sub(512));
        assert!(seen.insert(text));
    }
}

#[test]
fn short_variants_promote_individually_and_a_near_miss_stays_absent() {
    let (cfg, state, texts) = fixture(Corpus::Standard);
    let lookup = |i: usize| state.lookup(&cfg, &texts[i]);
    assert_eq!(lookup(SHORT_MISS), None);
    for i in (SHORT_INNER..SECOND_MODEL).chain(SHORT_EDGE..SHORT_WORDS) {
        assert_eq!(lookup(i), Some((response(i), true)));
        assert_eq!(lookup(i), Some((response(i), false)));
    }
    for _ in 0..2 {
        assert_eq!(lookup(SHORT_MISS), None);
        for i in (SHORT_EDGE..SHORT_WORDS).chain(SHORT_INNER..SECOND_MODEL) {
            assert_eq!(lookup(i), Some((response(i), false)));
        }
    }
    assert_eq!(state.cache.lock().len(), 16);
}

#[test]
fn cold_replay_promotes_without_writing_history_and_clear_drops_hot_entry() {
    let (cfg, state, texts) = fixture(Corpus::Standard);
    let lookup = || state.lookup(&cfg, &texts[0]);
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
    let (mut cfg, state, texts) = fixture(Corpus::Standard);
    let source = &texts[0];
    let lookup = |cfg: &Arc<Config>, mode: Mode, target: &'static str, source: &str, name: &str| {
        state.cached_translation(cfg, &mode, target, source, name).1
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
    Arc::make_mut(&mut cfg).active_profile_id.push('x');
    assert_eq!(
        lookup(&cfg, Mode::Translate, "en", source, "translate"),
        None
    );
    Arc::make_mut(&mut cfg).active_profile_id.pop();
    {
        let mut history = state.history.lock();
        history.items[0].cache_tag = None;
        history.index_translations();
    }
    assert_eq!(
        lookup(&cfg, Mode::Translate, "en", source, "translate"),
        None
    );
    assert!(state.cache.lock().is_empty());
}

#[test]
fn reloading_history_discards_both_models_long_hits() {
    let (cfg, state, texts) = fixture(Corpus::Standard);
    let other = other_model(&cfg);
    let source = &texts[COUNT - 1];
    assert_eq!(&texts[SECOND_LONG], source);
    for from_history in [true, false, false] {
        assert_eq!(
            state.lookup(&cfg, source),
            Some((response(COUNT - 1), from_history))
        );
        assert_eq!(
            state.lookup(&other, source),
            Some((response(SECOND_LONG), from_history))
        );
    }
    {
        let mut history = state.history.lock();
        history.items[SECOND_LONG].result = "updated".into();
        history.items.pop_back();
        history.index_translations();
    }
    state.invalidate_translations();
    assert_eq!(state.lookup(&cfg, source), None);
    assert_eq!(state.lookup(&other, source), Some(("updated".into(), true)));
    assert_eq!(
        state.lookup(&other, source),
        Some(("updated".into(), false))
    );
}

fn response(i: usize) -> String {
    format!("{i:04} {}", "A complete response. ".repeat(6))
}

type Hit = Option<(String, bool)>;

impl AppState {
    fn lookup(&self, cfg: &Arc<Config>, text: &str) -> Hit {
        self.cached_translation(cfg, &Mode::Translate, "en", text, "translate")
            .1
    }
}

// Both versions use the same stand-in mutex and records. A pre-index revision
// builds a String key, so its adapter must do that work inside the timed loop.
#[cfg(compare)]
mod baseline {
    use super::{Arc, Config, Hit, Record, Store, VecDeque};
    mod cache;
    #[allow(dead_code)]
    mod translation_request;
    #[cfg(not(prefix_baseline))]
    use cache::Cache;
    #[cfg(not(prefix_baseline))]
    type TranslationCache = Cache;
    use translation_request::Mode;
    #[cfg(prefix_baseline)]
    use translation_request::TranslationCache;

    pub(super) struct AppState {
        cache: Store<TranslationCache>,
        history: Store<History>,
    }

    include!("baseline/lookup.rs");
    #[cfg(clipboard)]
    clipboard_input!();

    impl AppState {
        pub(super) fn new(items: VecDeque<Record>) -> Self {
            assert_eq!(CACHE_CAP, super::CACHE_CAP);
            #[cfg(not(tagged_baseline))]
            let history = History { items };
            #[cfg(tagged_baseline)]
            let history = {
                let mut h = History {
                    items,
                    ..History::default()
                };
                h.index_translations();
                h
            };
            Self {
                cache: Store(std::sync::Mutex::new(TranslationCache::new(CACHE_CAP))),
                history: Store(std::sync::Mutex::new(history)),
            }
        }

        pub(super) fn reset(&self) {
            self.invalidate_translations();
            assert_eq!(self.cache.lock().len(), 0);
        }

        #[cfg(not(prefix_baseline))]
        pub(super) fn lookup(&self, cfg: &Arc<Config>, text: &str) -> Hit {
            #[cfg(not(tagged_baseline))]
            let key = &Mode::Translate.cache_key(cfg, "en", text);
            #[cfg(tagged_baseline)]
            let key = Mode::Translate.cache_tag(cfg, "en", text);
            self.cached_translation(key, text, "translate")
        }

        #[cfg(prefix_baseline)]
        pub(super) fn lookup(&self, cfg: &Arc<Config>, text: &str) -> Hit {
            self.cached_translation(cfg, &Mode::Translate, "en", text, "translate")
                .1
        }
    }
}

const ROUNDS: usize = if cfg!(round13) || cfg!(clipboard) {
    13
} else if cfg!(round12) {
    12
} else if cfg!(round11) {
    11
} else if cfg!(round10) {
    10
} else if cfg!(round9) {
    9
} else if cfg!(round8) {
    8
} else {
    1
};
const SAMPLES: usize = 21;
const WARMUP: usize = 2;

fn percentiles(mut samples: Vec<f64>) -> (f64, f64) {
    samples.sort_unstable_by(f64::total_cmp);
    (
        samples[SAMPLES / 2],
        samples[(SAMPLES * 95).div_ceil(100) - 1],
    )
}

// Each round contributes one p50 and one p95. Never pool the batches.
fn median(values: &mut [f64]) -> f64 {
    values.sort_unstable_by(f64::total_cmp);
    let mid = values.len() / 2;
    (values[(values.len() - 1) / 2] + values[mid]) * 0.5
}

fn summarize(rounds: &[(f64, f64)]) -> (f64, f64) {
    let (mut p50, mut p95): (Vec<_>, Vec<_>) = rounds.iter().copied().unzip();
    (median(&mut p50), median(&mut p95))
}

#[cfg(compare)]
fn decreases(a: &[(f64, f64)], b: &[(f64, f64)]) -> (usize, usize) {
    assert_eq!(a.len(), b.len());
    a.iter().zip(b).fold((0, 0), |(x, y), (old, new)| {
        (
            x + usize::from(new.0 < old.0),
            y + usize::from(new.1 < old.1),
        )
    })
}

#[test]
#[cfg(compare)]
fn paired_rounds_keep_ties_and_percentiles_separate() {
    let a = [(1.01, 3.0), (2.0, 6.0), (1.0, 9.0), (3.0, 4.0)];
    let b = [(1.0, 4.0), (2.0, 5.0), (5.0, 9.0), (0.5, 2.0)];
    assert_eq!(summarize(&a), (1.505, 5.0));
    assert_eq!(summarize(&b[..1]), b[0]);
    assert_eq!(decreases(&a, &b), (2, 2));
    let mut eight = [8., 4., 3., 6., 7., 1., 5., 2.];
    assert_eq!(median(&mut eight), 4.5);
    let mut nine = [8., 4., 3., 9., 6., 7., 1., 5., 2.];
    assert_eq!(median(&mut nine), 5.0);
    let mut ten = [8., 4., 3., 9., 6., 7., 1., 5., 2., 10.];
    assert_eq!(median(&mut ten), 5.5);
    let mut eleven = [8., 4., 3., 9., 11., 6., 7., 1., 5., 2., 10.];
    assert_eq!(median(&mut eleven), 6.0);
}

// Validate the complete response and tier outside the timed region.
fn verify(
    corpus: Corpus,
    trace: &[usize],
    from_history: Option<bool>,
    lookup: impl Fn(usize) -> Hit,
) {
    for &i in trace {
        let expected = from_history
            .filter(|_| i < COUNT)
            .map(|tier| (corpus.result(i), tier));
        assert_eq!(lookup(i), expected, "record {i}");
    }
}

#[cfg(any(round9, round10))]
fn with_long_misses(hits: &[usize]) -> Vec<usize> {
    let (groups, _) = hits.as_chunks::<8>();
    groups
        .iter()
        .flat_map(|group| group.iter().copied().chain([LONG_MISS]))
        .take(COUNT)
        .collect()
}

#[cfg(any(round9, round10))]
#[test]
fn intermittent_misses_preserve_hit_order_and_batch_size() {
    let hits: Vec<_> = (0..COUNT).collect();
    let trace = with_long_misses(&hits);
    assert_eq!(trace.len(), COUNT);
    for (n, &index) in trace.iter().enumerate() {
        assert_eq!(index, if n % 9 == 8 { LONG_MISS } else { n - n / 9 });
    }
}

fn batch(trace: &[usize], lookup: impl Fn(usize) -> Hit) -> f64 {
    let start = Instant::now();
    for &i in trace {
        black_box(lookup(black_box(i)));
    }
    start.elapsed().as_nanos() as f64 / trace.len() as f64
}

fn measure(corpus: Corpus, cases: &[(&str, Vec<usize>, Option<bool>)]) -> AppState {
    let (cfg, state, texts) = fixture(corpus);
    let other = other_model(&cfg);
    let settings = |i| if uses_other_model(i) { &other } else { &cfg };
    #[cfg(compare)]
    let old = baseline::AppState::new(state.history.lock().items.clone());
    let lookup = |i: usize| state.lookup(black_box(settings(i)), black_box(&texts[i]));
    #[cfg(compare)]
    let baseline = |i: usize| old.lookup(black_box(settings(i)), black_box(&texts[i]));

    for &(name, ref trace, tier) in cases {
        assert_eq!(trace.len(), COUNT, "{name}");
        let mut current = Vec::with_capacity(ROUNDS);
        #[cfg(compare)]
        let mut reference = Vec::with_capacity(ROUNDS);
        for round in 0..ROUNDS {
            state.invalidate_translations();
            #[cfg(compare)]
            old.reset();
            // A miss should probe a populated memory cache, not the empty fast path.
            if tier.is_none() {
                let long = trace[0] == LONG_MISS;
                let first = if long { COUNT - CACHE_CAP } else { 0 };
                for i in first..first + CACHE_CAP {
                    assert_eq!(lookup(i), Some((corpus.result(i), true)));
                    #[cfg(compare)]
                    assert_eq!(baseline(i), Some((corpus.result(i), true)));
                }
                // Writes invalidate hints. Prime them with reads before a long miss.
                if long {
                    for i in INNER_START..COUNT {
                        assert_eq!(lookup(i), Some((corpus.result(i), false)));
                        #[cfg(compare)]
                        assert_eq!(baseline(i), Some((corpus.result(i), false)));
                    }
                }
            }
            let mut after = Vec::new();
            #[cfg(compare)]
            let mut before = Vec::new();
            // Alternate the first version across both batches and rounds.
            for n in 0..WARMUP + SAMPLES {
                #[cfg(compare)]
                let a = if (round + n) % 2 == 0 {
                    Some(batch(trace, baseline))
                } else {
                    None
                };
                let b = batch(trace, lookup);
                #[cfg(compare)]
                let a = a.unwrap_or_else(|| batch(trace, baseline));
                if n >= WARMUP {
                    after.push(b);
                    #[cfg(compare)]
                    before.push(a);
                }
            }
            verify(corpus, trace, tier, lookup);
            #[cfg(compare)]
            verify(corpus, trace, tier, baseline);
            assert!(state.cache.lock().len() <= CACHE_CAP);
            debug_assert_eq!(current.len(), round);
            current.push(percentiles(after));
            #[cfg(compare)]
            reference.push(percentiles(before));
        }
        let (p50, p95) = summarize(&current);
        #[cfg(compare)]
        {
            let (a, b) = summarize(&reference);
            let (digits, wins) = if ROUNDS > 1 {
                let (x, y) = decreases(&reference, &current);
                (2, format!("  {x}/{y}"))
            } else {
                (1, String::new())
            };
            println!(
                "{name:18} {a:9.digits$} {b:9.digits$} {p50:9.digits$} {p95:9.digits$}  {:5.2}x {:5.2}x{wins}",
                a / p50,
                b / p95
            );
        }
        #[cfg(not(compare))]
        println!("{name:18} {p50:9.1} {p95:9.1}");
    }

    state
}

fn random_indices(shift: u32) -> Vec<usize> {
    let mut seed = 42u32;
    (0..COUNT)
        .map(|_| {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> shift) as usize
        })
        .collect::<Vec<_>>()
}

#[cfg(round10)]
fn shuffled(first: usize, width: usize) -> Vec<usize> {
    // Use high bits for powers of two and the same seed at the 16/17 boundary.
    random_indices(0)
        .into_iter()
        .map(|n| first + ((n as u64 * width as u64) >> 32) as usize)
        .collect()
}

#[cfg(round10)]
fn repeated_passage(first: usize, width: usize, offset: usize) -> Vec<usize> {
    // Prime in order, then keep reading one slot, including across batches.
    assert!(offset < width && width < COUNT);
    (first..first + width)
        .chain(std::iter::repeat(first + offset))
        .take(COUNT)
        .collect()
}

#[cfg(round12)]
#[test]
fn compact_gaps_use_an_absent_equal_length_source_and_reach_the_threshold() {
    let (cfg, state, texts) = fixture(Corpus::Compact);
    assert_eq!(texts[LONG_MISS].len(), 128);
    assert_eq!(state.lookup(&cfg, &texts[LONG_MISS]), None);
    for width in [31, 32, 33, 128, 512] {
        let trace = with_long_misses(&shuffled(0, width));
        let mut seen = vec![false; width];
        for i in trace.into_iter().filter(|&i| i != LONG_MISS) {
            assert_eq!(texts[i].len(), 128);
            seen[i] = true;
        }
        if width <= 128 {
            assert!(seen.into_iter().all(|v| v));
        }
    }
}

#[cfg(round11)]
#[test]
fn repeat_traces_prime_the_pool_before_reusing_one_slot() {
    for (first, width, offset) in [
        (EXTRA_INNER, 16, 0),
        (EXTRA_INNER, 17, 0),
        (EXTRA_INNER, 56, 0),
        (EXTRA_INNER, 56, 28),
        (EXTRA_INNER, 56, 55),
        (EXTRA_LONG, 32, 0),
        (0, 512, 0),
    ] {
        let trace = repeated_passage(first, width, offset);
        assert_eq!(trace.len(), COUNT);
        assert!(trace[..width].iter().copied().eq(first..first + width));
        assert!(trace[width..].iter().all(|&i| i == first + offset));
    }
}

#[cfg(round10)]
#[test]
fn shuffled_passages_cover_the_requested_pool() {
    let (_, _, texts) = fixture(Corpus::Extended);
    for (first, width) in [
        (EXTRA_INNER, 4),
        (EXTRA_INNER, 16),
        (EXTRA_INNER, 17),
        (EXTRA_INNER, 32),
        (EXTRA_INNER, 56),
        (EXTRA_LONG, 8),
        (EXTRA_LONG, 16),
        (EXTRA_LONG, 17),
        (EXTRA_LONG, 32),
        (EXTRA_LONG - 16, 32),
        (CLASH_START, 16),
    ] {
        let trace = shuffled(first, width);
        assert_eq!(trace.len(), COUNT);
        let mut seen = std::collections::HashSet::new();
        for i in trace {
            assert!((first..first + width).contains(&i));
            assert!(!uses_other_model(i));
            assert_eq!(texts[i].len(), 4096);
            seen.insert(&texts[i]);
        }
        assert_eq!(seen.len(), width);
    }
}

fn main() {
    #[cfg(clipboard)]
    clipboard::run();
    #[cfg(not(clipboard))]
    run_lookup();
}

// Each replay visits more distinct keys than fit in the cache.
const REPLAYS: [(&str, bool, bool); 4] = [
    ("history-fixed", false, false),
    ("history-var-src", true, false),
    ("history-var-out", false, true),
    ("history-var-both", true, true),
];

#[cfg(round13)]
#[test]
fn replays_control_length_changes_across_evictions_and_wraparound() {
    for (_, vary_source, vary_result) in REPLAYS {
        let corpus = Corpus::Replay {
            vary_source,
            vary_result,
        };
        let (cfg, state, texts) = fixture(corpus);
        let other = other_model(&cfg);
        for i in (0..COUNT).cycle().take(COUNT * 2) {
            let evicted = (i + COUNT - CACHE_CAP) % COUNT;
            let src_len = if vary_source { [29, 32, 35][i % 3] } else { 32 };
            let out_len = if vary_result {
                [110, 131, 152][i % 3]
            } else {
                131
            };
            assert_eq!(texts[i].len(), src_len);
            assert_eq!(corpus.result(i).len(), out_len);
            assert_eq!(texts[i].len() != texts[evicted].len(), vary_source);
            assert_eq!(
                corpus.result(i).len() != corpus.result(evicted).len(),
                vary_result
            );
            let settings = if uses_other_model(i) { &other } else { &cfg };
            assert_eq!(
                state.lookup(settings, &texts[i]),
                Some((corpus.result(i), true))
            );
        }
    }
}

fn run_replays() {
    println!("# {ROUNDS} rounds, median and faster rounds p50/p95 / 各轮中位数和下降轮数 / 各輪中位數和下降輪數");
    println!("# switch · alternate models / 交替模型 / 交替模型");
    println!(
        "# fixed · 32 / 131 B · var-src / var-out / var-both · varying source / result / both"
    );
    println!("# 固定 32 / 131 字节 · 原文 / 译文 / 两者长度变化");
    println!("# 固定 32 / 131 位元組 · 原文 / 譯文 / 兩者長度變化");
    println!("path                   A p50     A p95     B p50     B p95    p50    p95");
    measure(
        Corpus::Standard,
        &[
            ("memory", vec![0; COUNT], Some(false)),
            (
                "memory-switch",
                [0, SECOND_MODEL].into_iter().cycle().take(COUNT).collect(),
                Some(false),
            ),
            ("memory-4KiB", vec![COUNT - 1; COUNT], Some(false)),
            ("history", (0..COUNT).collect(), Some(true)),
            ("miss", vec![COUNT; COUNT], None),
            ("miss-4KiB", vec![LONG_MISS; COUNT], None),
        ],
    );
    for (name, vary_source, vary_result) in REPLAYS {
        measure(
            Corpus::Replay {
                vary_source,
                vary_result,
            },
            &[(name, (0..COUNT).collect(), Some(true))],
        );
    }
}

#[cfg_attr(clipboard, allow(dead_code))]
fn run_lookup() {
    println!("{COUNT} rows / 条 / 筆 | {WARMUP} warmups / 预热 / 預熱 + {SAMPLES} × {COUNT} | p50/p95 ns/op (batch means / 批均值 / 批次平均)");
    println!("memory / 内存 / 記憶體 · history / 历史 / 歷史 · miss / 未命中 / 未命中");
    if cfg!(round13) {
        return run_replays();
    }
    println!("# pair, 4, 8, 16, 17, 32, 33, 64 · cycle texts / 轮换原文 / 輪替原文 | switch · alternate models / 交替模型 / 交替模型");
    println!(
        "# inner, inner-64 · 8 or 64 interior edits / 8 或 64 段正文改字 / 8 或 64 段內文改字"
    );
    println!("# inner-rand, random, rand32 · 8, 16 or 32 in random order / 8、16 或 32 段乱序 / 8、16 或 32 段亂序");
    println!("# mixed · 16 long + 2 short / 16 长 2 短 / 16 長 2 短");
    println!("# 4KiB-gap · 8 inner hits + 1 miss / 8 段命中后 1 次未命中 / 8 段命中後 1 次未命中");
    println!("# short · 3 or 8 in rotation, 8 in random order / 3 或 8 句轮换、8 句乱序 / 3 或 8 句輪替、8 句亂序");
    println!("# words · 8 two-character words / 8 个双字词 / 8 個雙字詞 | same · 8 sentences with identical ends / 8 句首尾相同 / 8 句首尾相同");
    println!("# same-rand, same-gap · shuffled or 1 miss per 8 hits / 乱序或每 8 次命中后 1 次未命中 / 亂序或每 8 次命中後 1 次未命中");
    println!("# short-127 · 8 texts with one character changed / 8 句各改一字 / 8 句各改一字 (127 bytes / 字节 / 位元組)");
    if ROUNDS > 1 {
        println!("# {ROUNDS} rounds, median and faster rounds p50/p95 / 各轮中位数和下降轮数 / 各輪中位數和下降輪數");
        println!("# rand64 · 64 shuffled / 64 段乱序 / 64 段亂序 | 65, 128 · cycle / 轮换 / 輪替");
    }
    if cfg!(any(round9, round10)) {
        println!("# 256, 512 · cycle / 轮换 / 輪替 | rand128, rand512 · random draws / 随机抽取 / 隨機抽取");
        println!("# clash128 · 128 similar passages / 128 段近似原文 / 128 段近似原文");
        println!("# rand512-gap, clash-gap · 1 miss per 8 hits / 每命中 8 次后未命中 1 次 / 每命中 8 次後未命中 1 次");
        println!("# 128B · 128 bytes / 128 字节 / 128 位元組 | len-rand256 · 128–383 bytes / 128–383 字节 / 128–383 位元組");
    }
    #[cfg(round10)]
    println!("# inner, tail, clash · shuffled body edits, suffix edits, similar passages / 正文改动、末尾改动、近似原文乱序 / 正文改動、末尾改動、近似原文亂序");
    #[cfg(round11)]
    println!("# hot, mid, end · repeat first, middle or last after a cycle / 轮换后重复首段、中间段或末段 / 輪替後重複首段、中間段或末段");
    #[cfg(round12)]
    println!("# 128B · 31/32/33 near index threshold, gap uses a 128-byte miss every 8 hits / 索引阈值附近 31/32/33 段，gap 每命中 8 次插入一次 128 字节未命中 / 索引門檻附近 31/32/33 段，gap 每命中 8 次插入一次 128 位元組未命中");
    #[cfg(compare)]
    println!("path                   A p50     A p95     B p50     B p95    p50    p95");
    let cycle = |first, width| {
        (first..first + width)
            .cycle()
            .take(COUNT)
            .collect::<Vec<usize>>()
    };
    let pair = |a, b| [a, b].into_iter().cycle().take(COUNT).collect::<Vec<_>>();
    let random = random_indices(27);
    // Keep the high four bits for the original traces.
    let short_random = random.iter().map(|i| (i >> 1) % 8).collect();
    let same_random = random.iter().map(|i| SHORT_INNER + (i >> 1) % 8).collect();
    let inner_random = random.iter().map(|i| INNER_START + (i >> 1) % 8).collect();
    let long_random = random.iter().map(|i| INNER_START + (i >> 1)).collect();
    let extended = |start| (start..COUNT).chain(EXTRA_LONG..EXTRA_LONG + 16);
    let long32 = extended(INNER_START).collect::<Vec<_>>();
    let random32 = random.iter().map(|&i| long32[i]).collect();
    let wide_cycle = |start| extended(start).cycle().take(COUNT).collect();
    let mixed = (INNER_START..COUNT)
        .flat_map(|i| [i, i % 2])
        .cycle()
        .take(COUNT)
        .collect();
    let gap = |first, miss| {
        (first..first + 8)
            .chain([miss])
            .cycle()
            .take(COUNT)
            .collect()
    };
    let cases = [
        ("memory", cycle(0, 1), Some(false)),
        ("memory-pair", cycle(0, 2), Some(false)),
        ("memory-short-3", cycle(0, 3), Some(false)),
        ("memory-short-8", cycle(0, 8), Some(false)),
        ("memory-short-rand", short_random, Some(false)),
        ("memory-short-words", cycle(SHORT_WORDS, 8), Some(false)),
        ("memory-short-same", cycle(SHORT_INNER, 8), Some(false)),
        ("memory-same-rand", same_random, Some(false)),
        ("memory-same-gap", gap(SHORT_INNER, SHORT_MISS), Some(false)),
        ("memory-short-127", cycle(SHORT_EDGE, 8), Some(false)),
        ("memory-256", cycle(0, 256), Some(false)),
        ("memory-4KiB", cycle(COUNT - 1, 1), Some(false)),
        ("memory-4KiB-pair", cycle(COUNT - 2, 2), Some(false)),
        ("memory-4KiB-4", cycle(COUNT - 4, 4), Some(false)),
        ("memory-4KiB-8", cycle(LONG_START, 8), Some(false)),
        ("memory-4KiB-inner", cycle(INNER_START, 8), Some(false)),
        ("memory-inner-rand", inner_random, Some(false)),
        ("memory-4KiB-16", cycle(INNER_START, 16), Some(false)),
        ("memory-4KiB-random", long_random, Some(false)),
        ("memory-mixed", mixed, Some(false)),
        ("memory-4KiB-17", cycle(OVERFLOW, 17), Some(false)),
        ("memory-4KiB-gap", gap(INNER_START, LONG_MISS), Some(false)),
        (
            "memory-4KiB-switch",
            pair(SECOND_LONG, COUNT - 1),
            Some(false),
        ),
        ("memory-switch", pair(0, SECOND_MODEL), Some(false)),
        ("history", cycle(0, COUNT), Some(true)),
        ("miss", cycle(COUNT, 1), None),
        ("miss-4KiB", cycle(LONG_MISS, 1), None),
    ];
    let state = measure(Corpus::Standard, &cases);
    let long64 = (INNER_START..COUNT)
        .chain(EXTRA_LONG..SHORT_EDGE)
        .collect::<Vec<_>>();
    #[cfg(any(round9, round10))]
    let large = (INNER_START..COUNT)
        .chain(WIDE_START..SHORT_EDGE)
        .chain(LARGE_START..WIDE_START)
        .collect::<Vec<_>>();
    // Fill the cache in order so the first hint after the final write is
    // the common reference. Then revisit its near-duplicates out of order.
    #[cfg(any(round9, round10))]
    let clashes: Vec<_> = (CLASH_START..LARGE_START)
        .chain([CLASH_START])
        .chain(random_indices(25).into_iter().map(|i| CLASH_START + i))
        .take(COUNT)
        .collect();
    #[cfg(any(round9, round10))]
    let random512: Vec<_> = random_indices(23).into_iter().map(|i| large[i]).collect();
    #[cfg(any(round9, round10))]
    let random_gap = with_long_misses(&random512);
    #[cfg(any(round9, round10))]
    let clash_gap = with_long_misses(&clashes);
    let extended_cases = [
        ("memory-4KiB-32", wide_cycle(INNER_START), Some(false)),
        ("memory-4KiB-rand32", random32, Some(false)),
        ("memory-4KiB-33", wide_cycle(OVERFLOW), Some(false)),
        (
            "memory-4KiB-64",
            long64.iter().copied().cycle().take(COUNT).collect(),
            Some(false),
        ),
        (
            "memory-inner-64",
            (INNER_START..LONG_START)
                .chain(EXTRA_INNER..EXTRA_LONG)
                .cycle()
                .take(COUNT)
                .collect(),
            Some(false),
        ),
        #[cfg(any(round8, round9, round10))]
        (
            "memory-4KiB-rand64",
            random_indices(26).into_iter().map(|i| long64[i]).collect(),
            Some(false),
        ),
        #[cfg(any(round8, round9, round10))]
        (
            "memory-4KiB-65",
            (OVERFLOW..COUNT)
                .chain(EXTRA_LONG..SHORT_EDGE)
                .cycle()
                .take(COUNT)
                .collect(),
            Some(false),
        ),
        #[cfg(any(round8, round9, round10))]
        (
            "memory-4KiB-128",
            (INNER_START..COUNT)
                .chain(WIDE_START..SHORT_EDGE)
                .cycle()
                .take(COUNT)
                .collect(),
            Some(false),
        ),
        #[cfg(any(round9, round10))]
        (
            "memory-4KiB-rand128",
            random_indices(25).into_iter().map(|i| large[i]).collect(),
            Some(false),
        ),
        #[cfg(any(round9, round10))]
        (
            "memory-4KiB-256",
            large[..256].iter().copied().cycle().take(COUNT).collect(),
            Some(false),
        ),
        #[cfg(any(round9, round10))]
        (
            "memory-4KiB-512",
            large.iter().copied().cycle().take(COUNT).collect(),
            Some(false),
        ),
        #[cfg(any(round9, round10))]
        ("memory-4KiB-rand512", random512, Some(false)),
        #[cfg(any(round9, round10))]
        ("memory-clash128", clashes, Some(false)),
        #[cfg(any(round9, round10))]
        ("memory-rand512-gap", random_gap, Some(false)),
        #[cfg(any(round9, round10))]
        ("memory-clash-gap", clash_gap, Some(false)),
        #[cfg(round10)]
        ("memory-inner-4r", shuffled(EXTRA_INNER, 4), Some(false)),
        #[cfg(round10)]
        ("memory-inner-16r", shuffled(EXTRA_INNER, 16), Some(false)),
        #[cfg(round10)]
        ("memory-inner-17r", shuffled(EXTRA_INNER, 17), Some(false)),
        #[cfg(round10)]
        ("memory-inner-32r", shuffled(EXTRA_INNER, 32), Some(false)),
        #[cfg(round10)]
        ("memory-inner-56r", shuffled(EXTRA_INNER, 56), Some(false)),
        #[cfg(round10)]
        (
            "memory-inner-56hot",
            repeated_passage(EXTRA_INNER, 56, 0),
            Some(false),
        ),
        #[cfg(round10)]
        (
            "memory-inner-32gap",
            with_long_misses(&shuffled(EXTRA_INNER, 32)),
            Some(false),
        ),
        #[cfg(round10)]
        ("memory-tail-17r", shuffled(EXTRA_LONG, 17), Some(false)),
        #[cfg(round10)]
        ("memory-tail-32r", shuffled(EXTRA_LONG, 32), Some(false)),
        #[cfg(round10)]
        (
            "memory-mixed-32r",
            shuffled(EXTRA_LONG - 16, 32),
            Some(false),
        ),
        #[cfg(round10)]
        (
            "memory-inner-16gap",
            with_long_misses(&shuffled(EXTRA_INNER, 16)),
            Some(false),
        ),
        #[cfg(round10)]
        ("memory-tail-8r", shuffled(EXTRA_LONG, 8), Some(false)),
        #[cfg(round10)]
        ("memory-tail-16r", shuffled(EXTRA_LONG, 16), Some(false)),
        #[cfg(round10)]
        ("memory-clash-16r", shuffled(CLASH_START, 16), Some(false)),
        #[cfg(round11)]
        (
            "memory-inner-16hot",
            repeated_passage(EXTRA_INNER, 16, 0),
            Some(false),
        ),
        #[cfg(round11)]
        (
            "memory-inner-17hot",
            repeated_passage(EXTRA_INNER, 17, 0),
            Some(false),
        ),
        #[cfg(round11)]
        (
            "memory-inner-56mid",
            repeated_passage(EXTRA_INNER, 56, 28),
            Some(false),
        ),
        #[cfg(round11)]
        (
            "memory-inner-56end",
            repeated_passage(EXTRA_INNER, 56, 55),
            Some(false),
        ),
        #[cfg(round11)]
        (
            "memory-tail-32hot",
            repeated_passage(EXTRA_LONG, 32, 0),
            Some(false),
        ),
    ];
    measure(Corpus::Extended, &extended_cases);
    #[cfg(any(round9, round10))]
    measure(
        Corpus::Compact,
        &[
            ("memory-128B", cycle(0, 128), Some(false)),
            #[cfg(round12)]
            ("memory-128B-rand31", shuffled(0, 31), Some(false)),
            #[cfg(round12)]
            ("memory-128B-rand32", shuffled(0, 32), Some(false)),
            #[cfg(round12)]
            ("memory-128B-rand33", shuffled(0, 33), Some(false)),
            #[cfg(round12)]
            (
                "memory-128B-gap32",
                with_long_misses(&shuffled(0, 32)),
                Some(false),
            ),
            #[cfg(round12)]
            (
                "memory-128B-gap128",
                with_long_misses(&shuffled(0, 128)),
                Some(false),
            ),
            #[cfg(round12)]
            (
                "memory-128B-gap512",
                with_long_misses(&shuffled(0, 512)),
                Some(false),
            ),
            ("memory-128B-rand512", random_indices(23), Some(false)),
            #[cfg(round11)]
            (
                "memory-128B-512hot",
                repeated_passage(0, 512, 0),
                Some(false),
            ),
            #[cfg(round11)]
            ("memory-128B-rand64", random_indices(26), Some(false)),
            #[cfg(round11)]
            ("memory-128B-rand128", random_indices(25), Some(false)),
            #[cfg(round11)]
            ("memory-128B-rand256", random_indices(24), Some(false)),
            (
                "memory-len-rand256",
                random_indices(24).into_iter().map(|i| 512 + i).collect(),
                Some(false),
            ),
        ],
    );

    let mut history = state.history.lock();
    let mut rounds = Vec::with_capacity(ROUNDS);
    for _ in 0..ROUNDS {
        let mut times = Vec::new();
        for n in 0..WARMUP + SAMPLES {
            let start = Instant::now();
            black_box(&mut *history).index_translations();
            let elapsed = start.elapsed().as_secs_f64() * 1e6;
            if n >= WARMUP {
                times.push(elapsed);
            }
        }
        rounds.push(percentiles(times));
    }
    let (p50, p95) = summarize(&rounds);
    println!("index rebuild / 重建索引 / 重建索引 ({COUNT}, µs)  {p50:.2} {p95:.2}");
}
