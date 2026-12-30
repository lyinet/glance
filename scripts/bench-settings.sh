#!/usr/bin/env bash
# Run the actual settings codec, merge and atomic writer on synthetic data only.
set -euo pipefail
cd "$(dirname "$0")/.."
if (( $# )); then
  bench=(node --single-threaded scripts/bench-settings-sync.js)
  usage() {
    echo 'Usage / 用法 / 用法  ./scripts/bench-settings.sh [--compare [--reverse] [COMMIT] | --self | (--nine | --ten | --eleven | --twelve | --font-size) [COMMIT | --reverse [COMMIT] | --self]]' >&2
    exit 2
  }
  mode=$1
  shift
  count=0
  case $mode in
    --self)
      (( $# == 0 )) || usage
      exec "${bench[@]}" --self ;;
    --compare) default=8e7fc62926f6 ;;
    --nine|--ten|--eleven|--twelve)
      bench+=("$mode")
      case $mode in
        --nine) count=9; default=9266ced06e42 ;;
        --ten) count=10; default=7f1436409d6e ;;
        --eleven) count=11; default=542dbd6cf45a ;;
        --twelve) count=12; default=cea3888d28ff ;;
      esac ;;
    --font-size)
      bench+=(--font-size)
      if [[ ${1-} == --self && $# == 1 ]]; then exec "${bench[@]}" --self; fi
      default=9a90b7d86453 ;;
    *) usage ;;
  esac
  if (( count )) && [[ ${1-} == --self && $# == 1 ]]; then
    base=--self
  else
    if [[ ${1-} == --reverse ]]; then
      bench+=(--reverse)
      shift
    fi
    (( $# <= 1 )) || usage
    base=${1-$default}
    [[ $base =~ ^[0-9a-fA-F]{7,40}$ ]] || usage
    export GIT_NO_LAZY_FETCH=1
    git rev-parse --verify --quiet "$base^{commit}" >/dev/null || exit 2
  fi
  if [[ $mode == --font-size ]]; then
    git show "$base:ui/lens.js" | "${bench[@]}" "$base"
    exit
  fi
  measure() {
    if [[ $base == --self ]]; then
      "${bench[@]}" --self
    else
      {
        git show "$base:ui/main.js"
        printf '\0'
        git show "$base:ui/lens.js"
        printf '\0'
        git show "$base:ui/lib/i18n.js"
      } | "${bench[@]}" "$base"
    fi
  }
  if (( count )); then
    # Start each round with two cold VMs in a fresh Node process.
    rounds=()
    for ((i=0; i<count; i++)); do
      sample=$(measure)
      rounds+=("$sample")
    done
    printf '%s\n' "${rounds[@]}" | node --single-threaded scripts/bench-settings-sync.js "$mode" --summarize
  else
    measure
  fi
  exit
fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/settings.XXXXXXXX")
trap 'rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,settings.rs,ui_language.rs,storage.rs,config.rs,sample.json}; rmdir "$tmp"' EXIT
cp src-tauri/src/{settings,ui_language}.rs "$tmp/"
cp scripts/bench-settings.rs "$tmp/main.rs"
sed -n '1,/^pub const CURRENT_SCHEMA_VERSION:/p' src-tauri/src/storage.rs > "$tmp/storage.rs"
# No endpoint, app config loading, logs or Keychain. Keep the actual normalization,
# disk serialization and atomic writes. A live path or credential write is a test failure.
src=src-tauri/src/config.rs
{
  sed -n '1,/^pub fn sanitize_custom_prompt(/p; /^pub fn sanitize_custom_prompt(/,/^}/ { /^pub fn/!p; }' "$src"
  echo 'fn path() -> PathBuf { panic!("unexpected user path") }'
  sed -n '/^fn deserialize_ui_lang/,/^}/p' "$src"
  echo 'impl Config {'
  sed -n '
    /^    pub fn normalize(/,/^    }/p
    /^    fn bootstrap_profiles(/,/^    }/p
    /^    pub fn sync_active_profile(/,/^    }/p
    /^    fn clamp_lens_prefs(/,/^    }/p
    /^    pub fn lens_prefs(/,/^    }/p
    /^    pub fn set_lens_prefs(/,/^    }/p
    /^    pub fn save_preferences(/,/^    }/p
    /^    fn save_inner(/,/^    }/p
  ' "$src"
  echo '}'
} | sed -e 's/{Path, PathBuf}/PathBuf/' -e 's/anyhow::Result<()>/std::io::Result<()>/g' \
  -e '/^        if update_keys {/,/^        }/c\
        assert!(!update_keys);' > "$tmp/config.rs"
cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-settings-bench"
version = "0.0.0"
edition = "2021"
publish = false
[[bin]]
name = "bench-settings"
path = "main.rs"
[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-settings --manifest-path "$tmp/Cargo.toml")
export TMPDIR="$tmp"
cargo test "${args[@]}" -- settings::tests --test-threads=1
cargo run "${args[@]}"
