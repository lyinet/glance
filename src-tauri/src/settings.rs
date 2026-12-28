//! Only closed-set preferences cross devices. Never serialize Config into a transfer file.
use crate::config::{self, Config, LensPrefs};
use serde::{Deserialize, Serialize};

pub const MAX_BYTES: usize = 16 * 1024;
// The wordbook importer rejects a nonempty app other than "Glance".
const APP: &str = "Glance.settings";
const VERSION: u32 = 1;
const INVALID: &str = "settingsInvalid";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct File {
    app: String,
    version: u32,
    #[serde(deserialize_with = "preferences_object")]
    settings: Preferences,
}

// Derived struct deserializers also accept positional arrays. Require named
// fields and keep Serde's duplicate-field checks (no intermediate JSON map).
fn preferences_object<'de, D: serde::Deserializer<'de>>(de: D) -> Result<Preferences, D::Error> {
    struct Object;
    impl<'de> serde::de::Visitor<'de> for Object {
        type Value = Preferences;

        fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            f.write_str("a settings object")
        }

        fn visit_map<M: serde::de::MapAccess<'de>>(self, map: M) -> Result<Preferences, M::Error> {
            Preferences::deserialize(serde::de::value::MapAccessDeserializer::new(map))
        }
    }
    de.deserialize_map(Object)
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Preferences {
    ui_lang: String,
    target_lang: String,
    ocr_languages: Vec<String>,
    translation_style: String,
    dictionary_mode: bool,
    offline_dictionary_only: bool,
    auto_collect: bool,
    auto_copy: bool,
    hide_on_blur: bool,
    lens_font_size: u16,
    lens_show_src: bool,
    lens_interval_ms: u64,
    lens_opacity: f32,
}

impl From<&Config> for Preferences {
    fn from(c: &Config) -> Self {
        Self {
            ui_lang: c.ui_lang.clone(),
            target_lang: c.target_lang.clone(),
            ocr_languages: c.ocr_languages.clone(),
            translation_style: c.translation_style.clone(),
            dictionary_mode: c.dictionary_mode,
            offline_dictionary_only: c.offline_dictionary_only,
            auto_collect: c.auto_collect,
            auto_copy: c.auto_copy,
            hide_on_blur: c.hide_on_blur,
            lens_font_size: c.lens_font_size,
            lens_show_src: c.lens_show_src,
            lens_interval_ms: c.lens_interval_ms,
            lens_opacity: c.lens_opacity,
        }
    }
}

impl Preferences {
    fn validate(&self) -> Result<(), &'static str> {
        if !matches!(self.ui_lang.as_str(), "en" | "zh-CN" | "zh-TW")
            || !config::supported_target_languages().contains(&self.target_lang.as_str())
            || !config::supported_translation_styles().contains(&self.translation_style.as_str())
            || self.ocr_languages.len() > config::supported_ocr_languages().len()
            || self.ocr_languages != config::normalize_ocr_languages(&self.ocr_languages)
            || !(config::LENS_FONT_SIZE_MIN..=config::LENS_FONT_SIZE_MAX)
                .contains(&self.lens_font_size)
            || !(config::LENS_INTERVAL_MIN..=config::LENS_INTERVAL_MAX)
                .contains(&self.lens_interval_ms)
            || !(config::LENS_OPACITY_MIN..=config::LENS_OPACITY_MAX).contains(&self.lens_opacity)
        {
            return Err(INVALID);
        }
        Ok(())
    }

    pub fn encode(self) -> Result<Vec<u8>, &'static str> {
        self.validate()?;
        serde_json::to_vec_pretty(&File {
            app: APP.into(),
            version: VERSION,
            settings: self,
        })
        .map_err(|_| "settingsExportFailed")
    }

    pub fn decode(json: &str) -> Result<Self, &'static str> {
        if json.len() > MAX_BYTES {
            return Err("settingsTooLarge");
        }
        if !json.trim_start().starts_with('{') {
            return Err(INVALID);
        }
        let file: File = serde_json::from_str(json).map_err(|_| INVALID)?;
        if file.app != APP || file.version != VERSION {
            return Err(INVALID);
        }
        file.settings.validate()?;
        Ok(file.settings)
    }

    fn write_to(&self, c: &mut Config) {
        c.ui_lang.clone_from(&self.ui_lang);
        c.target_lang.clone_from(&self.target_lang);
        c.ocr_languages.clone_from(&self.ocr_languages);
        c.translation_style.clone_from(&self.translation_style);
        c.dictionary_mode = self.dictionary_mode;
        c.offline_dictionary_only = self.offline_dictionary_only;
        c.auto_collect = self.auto_collect;
        c.auto_copy = self.auto_copy;
        c.hide_on_blur = self.hide_on_blur;
        c.lens_font_size = self.lens_font_size;
        c.lens_show_src = self.lens_show_src;
        c.lens_interval_ms = self.lens_interval_ms;
        c.lens_opacity = self.lens_opacity;
    }
}

/// The preview is also the precondition for confirmation. The caller holds the config lock.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preview {
    pub current: Preferences,
    pub incoming: Preferences,
}

impl Preview {
    /// Project both sides through the same allowlist as settings imports.
    pub fn reset(cfg: &Config) -> Self {
        Self {
            current: Preferences::from(cfg),
            incoming: Preferences::from(&Config::default()),
        }
    }

    pub fn apply(&self, cfg: &mut Config) -> Result<(), &'static str> {
        self.incoming.validate()?;
        if self.current != Preferences::from(&*cfg) {
            return Err("settingsConflict");
        }
        if self.current == self.incoming {
            return Ok(());
        }
        self.incoming.write_to(cfg);
        if cfg.save_preferences().is_err() {
            self.current.write_to(cfg);
            return Err("settingsSaveFailed");
        }
        Ok(())
    }
}

pub fn preserve_appearance(form: &mut Config, current: &Config) {
    let mut prefs = current.lens_prefs();
    prefs.interval_ms = form.lens_interval_ms;
    form.set_lens_prefs(&prefs);
}

/// The form owns the interval, while the floating window owns appearance.
/// A delayed edit from before an import must not undo the imported appearance.
pub fn save_appearance(
    cfg: &mut Config,
    mut expected: LensPrefs,
    mut next: LensPrefs,
) -> Result<LensPrefs, &'static str> {
    let current = cfg.lens_prefs();
    expected.interval_ms = current.interval_ms;
    next.interval_ms = current.interval_ms;
    if expected != current || next == current {
        return Ok(current);
    }
    cfg.set_lens_prefs(&next);
    if cfg.save_preferences().is_err() {
        cfg.set_lens_prefs(&current);
        return Err("settingsSaveFailed");
    }
    Ok(cfg.lens_prefs())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::fs;

    fn fixture(name: &str) -> Config {
        let dir =
            std::env::temp_dir().join(format!("glance-transfer-{}-{name}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let mut cfg = Config {
            file_path: dir.join("sample.json"),
            custom_prompt: "local note".into(),
            extra_prompt: "local context".into(),
            history_limit: 750,
            allow_insecure_http: true,
            launch_at_login: true,
            ..Config::default()
        };
        cfg.normalize();
        cfg
    }

    #[test]
    fn reset_only_restores_portable_defaults_after_confirmation() {
        let mut cfg = fixture("reset");
        let original = serde_json::to_value(&cfg).unwrap();
        changed().write_to(&mut cfg);
        let preview = Preview::reset(&cfg);
        assert_eq!(preview.current, changed());
        assert_eq!(preview.incoming, Preferences::from(&Config::default()));
        assert_eq!(preview.incoming.ui_lang, "en");
        assert!(!cfg.file_path.exists());

        cfg.auto_copy = !cfg.auto_copy;
        assert_eq!(preview.apply(&mut cfg), Err("settingsConflict"));
        assert!(!cfg.file_path.exists());
        cfg.auto_copy = !cfg.auto_copy;
        preview.apply(&mut cfg).unwrap();
        let disk: Config = serde_json::from_slice(&fs::read(&cfg.file_path).unwrap()).unwrap();
        assert_eq!(serde_json::to_value(&disk).unwrap(), original);
        assert_eq!(serde_json::to_value(&cfg).unwrap(), original);

        fs::remove_file(&cfg.file_path).unwrap();
        Preview::reset(&cfg).apply(&mut cfg).unwrap();
        assert!(!cfg.file_path.exists());
        fs::remove_dir_all(cfg.file_path.parent().unwrap()).unwrap();
    }

    fn changed() -> Preferences {
        Preferences::from(&Config {
            ui_lang: "zh-TW".into(),
            target_lang: "auto".into(),
            ocr_languages: vec!["fr-FR".into(), "zh-Hant".into()],
            translation_style: "literal".into(),
            dictionary_mode: false,
            offline_dictionary_only: true,
            auto_collect: false,
            auto_copy: true,
            hide_on_blur: false,
            lens_font_size: 36,
            lens_show_src: false,
            lens_interval_ms: 300,
            lens_opacity: 0.45,
            ..Config::default()
        })
    }

    #[test]
    fn private_unique_exports_round_trip_only_the_allowlist() {
        let cfg = fixture("export");
        let dir = cfg.file_path.parent().unwrap();
        let data = Preferences::from(&cfg).encode().unwrap();
        let value: Value = serde_json::from_slice(&data).unwrap();
        assert_ne!(value["app"], "Glance");
        assert_eq!(value.as_object().unwrap().len(), 3);
        let fields = value["settings"].as_object().unwrap();
        let allowed = [
            "ui_lang",
            "target_lang",
            "ocr_languages",
            "translation_style",
            "dictionary_mode",
            "offline_dictionary_only",
            "auto_collect",
            "auto_copy",
            "hide_on_blur",
            "lens_font_size",
            "lens_show_src",
            "lens_interval_ms",
            "lens_opacity",
        ];
        assert_eq!(fields.len(), allowed.len());
        assert!(allowed.iter().all(|key| fields.contains_key(*key)));
        let first = crate::storage::atomic_write_unique(&cfg.file_path, &data, true).unwrap();
        let second =
            crate::storage::atomic_write_unique(&cfg.file_path, &changed().encode().unwrap(), true)
                .unwrap();
        assert_ne!(first, second);
        for (path, expected) in [(first, Preferences::from(&cfg)), (second, changed())] {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                assert_eq!(
                    fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                    0o600
                );
            }
            assert_eq!(
                Preferences::decode(&fs::read_to_string(path).unwrap()),
                Ok(expected)
            );
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reject_malformed_oversize_mixed_or_incomplete_files() {
        let json = String::from_utf8(changed().encode().unwrap()).unwrap();
        let max = format!("{json:width$}", width = MAX_BYTES);
        assert_eq!(Preferences::decode(&max), Ok(changed()));
        assert_eq!(Preferences::decode(&(max + " ")), Err("settingsTooLarge"));
        for bad in [
            String::new(),
            "{}".into(),
            "null".into(),
            "{".into(),
            json.replace(APP, "Glance"),
            json.replace(APP, "Other"),
            json.replace("\"version\": 1", "\"version\": 2"),
            json.replace("\"version\": 1", "\"version\": 1, \"version\": 1"),
            json.replace("\"version\": 1", "\"version\": 1, \"history\": []"),
            json.replace("\"auto_copy\": true,", ""),
            json.replace(
                "\"auto_copy\": true,",
                "\"auto_copy\": false, \"auto_copy\": true,",
            ),
        ] {
            assert_eq!(Preferences::decode(&bad), Err(INVALID));
        }
        let valid: Value = serde_json::from_str(&json).unwrap();
        let array = json!([APP, VERSION, valid["settings"]]);
        assert_eq!(Preferences::decode(&array.to_string()), Err(INVALID));
        let fields = json!([
            "en",
            "auto",
            ["auto"],
            "balanced",
            true,
            false,
            true,
            false,
            true,
            22,
            true,
            800,
            0.9
        ]);
        let positional = json!({"app": APP, "version": VERSION, "settings": fields});
        assert_eq!(Preferences::decode(&positional.to_string()), Err(INVALID));
        for (key, val) in [
            ("profiles", json!([])),
            ("api_key", Value::Null),
            ("base_url", Value::Null),
            ("custom_prompt", json!("")),
            ("allow_insecure_http", json!(true)),
            ("__proto__", json!({})),
            ("ui_lang", json!("fr")),
            ("target_lang", json!("zh")),
            ("translation_style", json!("auto")),
            ("auto_copy", json!(1)),
            ("ocr_languages", json!([])),
            ("ocr_languages", json!(["en-US", "en-US"])),
            ("ocr_languages", json!(["auto", "ja-JP"])),
            ("ocr_languages", json!(["xx"])),
            ("lens_interval_ms", json!(299)),
            ("lens_interval_ms", json!(3001)),
            ("lens_font_size", json!(13)),
            ("lens_font_size", json!(37)),
            ("lens_opacity", json!(0.44)),
            ("lens_opacity", json!(1.1)),
        ] {
            let mut invalid = valid.clone();
            invalid["settings"][key] = val;
            assert_eq!(
                Preferences::decode(&invalid.to_string()),
                Err(INVALID),
                "{key}"
            );
        }
    }

    #[test]
    fn apply_persists_only_previewed_preferences_and_rejects_stale_edits() {
        let mut cfg = fixture("apply");
        let initial = serde_json::to_value(&cfg).unwrap();
        let preview = Preview {
            current: Preferences::from(&cfg),
            incoming: changed(),
        };
        let old = cfg.lens_prefs();
        assert!(!cfg.file_path.exists());
        preview.apply(&mut cfg).unwrap();
        let disk: Config = serde_json::from_slice(&fs::read(&cfg.file_path).unwrap()).unwrap();
        assert_eq!(Preferences::from(&disk), changed());
        assert_eq!(Preferences::from(&cfg), changed());
        let mut expected = initial;
        for (key, value) in serde_json::to_value(changed())
            .unwrap()
            .as_object()
            .unwrap()
        {
            expected[key] = value.clone();
        }
        assert_eq!(serde_json::to_value(&disk).unwrap(), expected);
        assert_eq!(preview.apply(&mut cfg), Err("settingsConflict"));
        let imported = cfg.lens_prefs();
        assert_eq!(save_appearance(&mut cfg, old, old), Ok(imported));
        assert_eq!(cfg.lens_prefs(), imported);
        fs::remove_dir_all(cfg.file_path.parent().unwrap()).unwrap();
    }

    #[test]
    fn preview_revalidates_and_failed_writes_restore_memory() {
        let mut cfg = fixture("rollback");
        fs::create_dir(&cfg.file_path).unwrap(); // force rename to fail, even as root
        let initial = Preferences::from(&cfg);
        let mut preview = Preview {
            current: initial.clone(),
            incoming: changed(),
        };
        assert_eq!(preview.apply(&mut cfg), Err("settingsSaveFailed"));
        assert_eq!(Preferences::from(&cfg), initial);
        preview.incoming.lens_opacity = f32::NAN;
        assert_eq!(preview.apply(&mut cfg), Err(INVALID));
        preview.incoming = initial.clone();
        assert_eq!(preview.apply(&mut cfg), Ok(()));
        let old = cfg.lens_prefs();
        let next = LensPrefs {
            font_size: 24,
            ..old
        };
        assert_eq!(
            save_appearance(&mut cfg, old, next),
            Err("settingsSaveFailed")
        );
        assert_eq!(Preferences::from(&cfg), initial);
        fs::remove_dir_all(cfg.file_path.parent().unwrap()).unwrap();
    }

    #[test]
    fn form_and_lens_edits_commute_without_resetting_each_other() {
        let mut cfg = fixture("sync");
        let old = cfg.lens_prefs();
        let edit = LensPrefs {
            font_size: 30,
            show_src: false,
            opacity: 0.6,
            ..old
        };
        let mut form = Config {
            lens_interval_ms: 1250,
            ..Config::default()
        };
        cfg.lens_interval_ms = 1250;
        let actual = save_appearance(&mut cfg, old, edit).unwrap();
        assert_eq!(
            actual,
            LensPrefs {
                interval_ms: 1250,
                ..edit
            }
        );
        preserve_appearance(&mut form, &cfg);
        assert_eq!(form.lens_prefs(), actual);
        fs::remove_dir_all(cfg.file_path.parent().unwrap()).unwrap();
    }
}
