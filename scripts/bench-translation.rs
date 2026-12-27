// See bench-translation.sh. Stand-ins for Tauri state and the deserialized fields
// used by the real lookup. No file I/O, translation client, UI or network timing.
mod cache;
#[cfg_attr(not(test), allow(dead_code))]
mod translation_request;
use cache::Cache;
use config::Config;
use std::collections::VecDeque;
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

struct Record {
    source: String,
    mode: String,
    result: String,
    cache_tag: Option<u64>,
}

struct History {
    items: VecDeque<Record>,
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
    let texts: Vec<_> = (0..=COUNT)
        .map(|n| format!("Example sentence {n:04}."))
        .collect();
    let items = texts[..COUNT]
        .iter()
        .map(|source| Record {
            cache_tag: Some(Mode::Translate.cache_key(&cfg, "en", source).tag),
            source: source.clone(),
            mode: "translate".into(),
            result: "A complete response. ".repeat(6),
        })
        .collect();
    let state = AppState {
        cache: Store(std::sync::Mutex::new(Cache::new(CACHE_CAP))),
        history: Store(std::sync::Mutex::new(History { items })),
    };
    (cfg, state, texts)
}

#[test]
fn cold_replay_promotes_without_writing_history_and_clear_drops_hot_entry() {
    let (cfg, state, texts) = fixture();
    let key = Mode::Translate.cache_key(&cfg, "en", &texts[0]);
    let lookup = || state.cached_translation(&key, &texts[0], "translate");
    assert_eq!(lookup(), Some(("A complete response. ".repeat(6), true)));
    assert_eq!(lookup(), Some(("A complete response. ".repeat(6), false)));
    assert_eq!(state.history.lock().items.len(), COUNT);
    state.history.lock().items.clear();
    state.invalidate_translations();
    assert_eq!(lookup(), None);
}

#[test]
fn no_replay_with_wrong_source_mode_target_context_or_missing_metadata() {
    let (mut cfg, state, texts) = fixture();
    let source = &texts[0];
    let lookup = |cfg: &Config, mode: Mode, target: &str, source: &str, name: &str| {
        state.cached_translation(&mode.cache_key(cfg, target, source), source, name)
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
    state.history.lock().items[0].cache_tag = None;
    assert_eq!(
        lookup(&cfg, Mode::Translate, "en", source, "translate"),
        None
    );
    assert_eq!(state.cache.lock().len(), 0);
}

fn main() {
    let (cfg, state, texts) = fixture();
    println!("local lookup, 21 x {COUNT} operations, ns/op (batch means)");
    println!("path               p50        p95    hits/batch");
    for (name, index, expected) in [
        ("memory", 0, Some(false)),
        ("history", 1, Some(true)),
        ("miss", 2, None),
    ] {
        state.invalidate_translations();
        let mut samples = Vec::new();
        for batch in 0..=21 {
            let mut hits = 0;
            let start = Instant::now();
            for n in 0..COUNT {
                // A cycle larger than the LRU guarantees cold history hits.
                let text = &texts[match index {
                    0 => 0,
                    1 => n,
                    _ => COUNT,
                }];
                let key = Mode::Translate.cache_key(black_box(&cfg), "en", black_box(text));
                let hit = black_box(state.cached_translation(&key, text, "translate"));
                if batch != 0 {
                    assert_eq!(hit.as_ref().map(|(_, history)| *history), expected);
                }
                hits += usize::from(hit.is_some());
            }
            let elapsed = start.elapsed().as_nanos() as f64 / COUNT as f64;
            if batch != 0 {
                samples.push(elapsed);
            }
            if batch == 21 {
                samples.sort_unstable_by(f64::total_cmp);
                println!(
                    "{name:12} {:10.1} {:10.1}    {hits}/{COUNT}",
                    samples[10], samples[19]
                );
            }
        }
        assert!(state.cache.lock().len() <= CACHE_CAP);
    }
}
