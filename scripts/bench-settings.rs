//! Offline benchmark of the production settings transfer. No user files or IPC.
#![allow(dead_code)]
mod config;
mod settings;
mod storage;
mod ui_language;

use config::Config;
use settings::{Preferences, Preview};
use std::{fs, hint::black_box, time::Instant};

fn measure<T>(label: &str, mut work: impl FnMut() -> T, mut verify: impl FnMut(T)) {
    let mut samples = Vec::with_capacity(101);
    for i in 0..111 {
        let start = Instant::now();
        let result = black_box(work());
        let us = start.elapsed().as_secs_f64() * 1e6;
        verify(result);
        if i >= 10 {
            samples.push(us);
        }
    }
    report(label, &mut samples);
}

fn report(label: &str, samples: &mut [f64]) {
    samples.sort_unstable_by(f64::total_cmp);
    println!("{label:<31} {:9.2} {:9.2}", samples[50], samples[95]);
}

fn main() {
    let mut cfg = Config {
        file_path: std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("sample.json"),
        ..Config::default()
    };
    cfg.normalize();
    let source = Config {
        ui_lang: "zh-TW".into(),
        ocr_languages: config::supported_ocr_languages()[1..]
            .iter()
            .map(|s| s.to_string())
            .collect(),
        translation_style: "technical".into(),
        lens_font_size: 32,
        lens_interval_ms: 1200,
        ..Config::default()
    };
    let original = Preferences::from(&cfg);
    let incoming = Preferences::from(&source);
    let file = String::from_utf8(incoming.clone().encode().unwrap()).unwrap();
    let path = cfg.file_path.clone();
    println!(
        "µs · 101 samples / 样本 / 樣本 · {} B       p50       p95",
        file.len()
    );
    measure(
        "Encode / 导出编码 / 匯出編碼",
        || Preferences::from(black_box(&source)).encode().unwrap(),
        |bytes| assert_eq!(bytes, file.as_bytes()),
    );
    measure(
        "Preview / 导入预览 / 匯入預覽",
        || Preview {
            current: Preferences::from(black_box(&cfg)),
            incoming: Preferences::decode(black_box(&file)).unwrap(),
        },
        |p| {
            assert_eq!(p.current, original);
            assert_eq!(p.incoming, incoming);
        },
    );
    measure(
        "Reset preview / 重置预览 / 重設預覽",
        || Preview::reset(black_box(&source)),
        |p| {
            assert_eq!(p.current, incoming);
            assert_eq!(p.incoming, original);
        },
    );
    measure(
        "Export + disk / 导出 / 匯出",
        || {
            storage::atomic_write_unique(&path, &Preferences::from(&source).encode().unwrap(), true)
                .unwrap()
        },
        |saved| {
            assert_eq!(fs::read(&saved).unwrap(), file.as_bytes());
            fs::remove_file(saved).unwrap();
        },
    );
    let forward = Preview {
        current: original.clone(),
        incoming: incoming.clone(),
    };
    let backward = Preview::reset(&source);
    // Each reset starts with a real imported file. Check both writes separately.
    let mut imports = Vec::with_capacity(101);
    let mut resets = Vec::with_capacity(101);
    for i in 0..111 {
        for (preview, samples) in [(&forward, &mut imports), (&backward, &mut resets)] {
            let start = Instant::now();
            preview.apply(&mut cfg).unwrap();
            let us = start.elapsed().as_secs_f64() * 1e6;
            let disk: Config = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            assert_eq!(Preferences::from(&disk), preview.incoming);
            if i >= 10 {
                samples.push(us);
            }
        }
    }
    report("Apply + disk / 应用 / 套用", &mut imports);
    report("Reset + disk / 重置 / 重設", &mut resets);
    let same = Preview {
        current: Preferences::from(&cfg),
        incoming: Preferences::from(&cfg),
    };
    measure(
        "No change / 无变更 / 無變更",
        || same.apply(black_box(&mut cfg)),
        |result| assert_eq!(result, Ok(())),
    );
    let mut lens = cfg.lens_prefs();
    measure(
        "Lens + disk / 字幕镜 / 字幕鏡",
        || {
            let mut change = lens;
            change.show_src = !lens.show_src;
            lens = settings::save_appearance(&mut cfg, lens, change).unwrap();
            change
        },
        |expected| {
            let disk: Config = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            assert_eq!(disk.lens_prefs(), expected);
        },
    );
    fs::remove_file(path).unwrap();
}
