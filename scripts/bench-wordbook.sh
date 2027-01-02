#!/usr/bin/env bash
# Standalone wordbook and storage tests, then a short offline benchmark.
set -euo pipefail
cd "$(dirname "$0")/.."
usage() {
  echo 'Usage / 用法 / 用法  ./scripts/bench-wordbook.sh [--compare [--eleven|--twelve] | --self [--eleven|--twelve] | --ten | --eleven | --twelve]' >&2
  exit 2
}
rounds=0
case ${1-} in
  --compare|--self) (( $# == 1 )) || [[ $# == 2 && ( $2 == --eleven || $2 == --twelve ) ]] || usage ;;
  --ten) rounds=10 ;;
  --eleven) rounds=11 ;;
  --twelve) rounds=12 ;;
  *) (( $# == 0 )) || usage ;;
esac
if (( rounds && $# != 1 )); then usage; fi
mkdir -p src-tauri/target
tmp=$(mktemp -d "$PWD/src-tauri/target/wordbook.XXXXXXXX")
cleanup() {
  # Legacy migration/storage tests leave a synthetic backup and an empty folder.
  rm -f "$tmp"/glance-lex-test-*-v1file.json.v0.pre-migrate.bak
  for dir in "$tmp"/glance-storage-test-*-create; do
    if [[ -d "$dir" ]]; then rmdir "$dir"; fi
  done
  rm -f "$tmp"/{Cargo.toml,Cargo.lock,main.rs,lexicon.rs,wordbook.rs,wordbook_backup.rs,prior.rs,compare.rs,storage.rs,history.rs,textproc.rs,words.json,words.csv}
  rm -f "$tmp/compare" "$tmp/self"
  rmdir "$tmp"
}
trap cleanup EXIT
if (( rounds )); then
  # Compile each layout once. Keep the raw measurements for independent checks.
  raw=$(mktemp "$PWD/src-tauri/target/wordbook-${1#--}.XXXXXXXX")
  # Only focused runs forward their flag to the single-round commands.
  if [[ $1 == --ten ]]; then shift; fi
  printf 'Raw data / 原始数据 / 原始資料  %s\n' "$raw"
  for ((round=1; round<=rounds; round++)); do
    for mode in compare self; do
      echo "round $round $mode"
      if (( round == 1 )); then
        bash scripts/bench-wordbook.sh "--$mode" "$@"
        cp src-tauri/target/bench-wordbook/release/glance-wordbook-bench "$tmp/$mode"
      else
        "$tmp/$mode" "$tmp" "$round" "$@"
        rm -f "$tmp/words.csv"
      fi
    done
  done > "$raw"
  LC_ALL=C awk -v rounds="$rounds" -f scripts/bench-wordbook-summary.awk "$raw"
  exit
fi
cp src-tauri/src/{wordbook,wordbook_backup,storage}.rs "$tmp/"
cp scripts/bench-wordbook.rs "$tmp/main.rs"
# Expose the real path-taking loader only in this disposable benchmark crate.
sed 's/^    fn load_at(/    pub(crate) fn load_at(/' src-tauri/src/lexicon.rs > "$tmp/lexicon.rs"
sed -n '/^use serde::/p; /^#\[derive(Debug, Clone, Serialize, Deserialize, Default)\]/,/^}/p' src-tauri/src/history.rs > "$tmp/history.rs"
sed -n '/^pub fn looks_like_term(/,/^}/p' src-tauri/src/textproc.rs > "$tmp/textproc.rs"
cat > "$tmp/Cargo.toml" <<'TOML'
[workspace]
[package]
name = "glance-wordbook-bench"
version = "0.0.0"
edition = "2021"
[[bin]]
name = "glance-wordbook-bench"
path = "main.rs"
[features]
compare = []
[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = { version = "1", features = ["raw_value"] }
log = "0.4"
[profile.release]
opt-level = "s"
codegen-units = 1
TOML
export TMPDIR="$tmp"
args=(--offline --quiet --release -j 1 --target-dir src-tauri/target/bench-wordbook --manifest-path "$tmp/Cargo.toml")
if (( $# )); then
  export GIT_NO_LAZY_FETCH=1
  base=f3dbc0f5c01b
  if [[ ${2-} == --eleven ]]; then base=a0cff1ce5354; fi
  if [[ ${2-} == --twelve ]]; then base=3cc2c63e0f93; fi
  if [[ $1 == --self ]]; then base=working-tree; fi
  printf '%s → working tree / 工作区 / 工作區 | %s | %s\n' "$base" "$(rustc --version)" "$(uname -sm)"
  printf '%s\n' \
    'CSV-6 plain  · unquoted / 无引号 / 無引號' \
    'CSV-6 quotes · frequent escaped quotes / 密集转义引号 / 密集跳脫引號' \
    'CSV-6 long   · long definitions / 长释义 / 長釋義' \
    'CSV-2 mixed  · Japanese and ASCII capitals / 日文与大写英文字母 / 日文與大寫英文字母' \
    'CSV-2 spaces · mixed whitespace / 混合空白 / 混合空白' \
    'CSV-2 case   · Unicode lowercase mappings / Unicode 小写映射 / Unicode 小寫映射' \
    'CSV-2 CRLF   · Windows line endings / Windows 换行 / Windows 換行' \
    'CSV-2 quoted · quoted meanings / 带引号的释义 / 含引號的釋義' \
    'CSV-2 desc   · dense in reverse order / 密集逆序 / 密集逆序' \
    'CSV-2 stride · one insertion per ten phrases / 每十条短语插入一条 / 每十筆片語插入一筆' \
    'CSV-2 dense  · alternate in the last thousand / 末千条逐条交错 / 末千筆逐筆交錯' \
    'CSV-2 sparse · three phrases and 997 single words / 三条短语和 997 个单词 / 三筆片語和 997 個單字'
  if [[ $1 == --self ]]; then
    echo 'pub(crate) use self::wordbook as prior;' >> "$tmp/lexicon.rs"
  else
    # Share the book and storage. Omit conflicting export methods and keep
    # the baseline's index update and ordering code together.
    git show "$base:src-tauri/src/wordbook.rs" |
      sed -e '/^impl Lexicon {/,/^}/d' -e 's/book.index_import(/book.prior_index_import(/' > "$tmp/prior.rs"
    grep -q 'book\.prior_index_import(' "$tmp/prior.rs"
    cat >> "$tmp/lexicon.rs" <<'RS'

#[allow(unused_imports)]
#[path = "prior.rs"]
pub mod prior;

impl Lexicon {
RS
    git show "$base:src-tauri/src/lexicon.rs" |
      sed -n -e '/^    fn phrase_order(/,/^    }$/p' -e '/^    fn sort_phrases(/,/^    }$/p' \
        -e '/^    fn merge_import(/,/^    }$/p' -e '/^    fn index_import(/,/^    }$/p' |
      sed -e 's/phrase_order(/prior_phrase_order(/g' -e 's/sort_phrases(/prior_sort_phrases(/g' \
        -e 's/merge_import(/prior_merge_import(/g' -e 's/fn index_import(/fn prior_index_import(/' >> "$tmp/lexicon.rs"
    echo '}' >> "$tmp/lexicon.rs"
  fi
  cat >> "$tmp/lexicon.rs" <<'RS'

impl Lexicon {
    pub(crate) fn check_import_index(&mut self) -> &HashMap<String, Entry> {
        let actual = std::mem::take(&mut self.phrase_index);
        self.rebuild_index();
        assert_eq!(actual, self.phrase_index);
        &self.entries
    }
}
RS
  cp scripts/bench-wordbook-compare.rs "$tmp/compare.rs"
  cargo run "${args[@]}" --features compare -- "$tmp" 1 "${@:2}"
  exit
fi
cargo test "${args[@]}" -- --test-threads=1
cargo run "${args[@]}" -- "$tmp"
